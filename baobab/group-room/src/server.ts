/**
 * The group room over HTTP, behind a password. Writing to a room is a form post with the page's
 * token, from the page's own origin: the Bots the person ticked or named with @ answer, or else the
 * chooser decides which should, and the message is sent naming them. If it can't be decided or sent,
 * the page comes back with what the person wrote still in the box.
 */
import { randomUUID } from "node:crypto";
import type { LanguageModel } from "ai";
import {
  askForPassword,
  formToken,
  passwordOk,
  SECURITY,
  sameSite,
} from "../../catch-up/src/web";
import {
  choose,
  type Decision,
  namedBots,
  type RoomBot,
  transcript,
} from "./choose";
import type { Conversation, Member, Message, OpenBot } from "./openbot";
import {
  renderMessages,
  renderProblem,
  renderRoom,
  renderRooms,
  roomPath,
} from "./page";

export type GroupRoomConfig = {
  openbot: OpenBot;
  model: LanguageModel;
  password: string;
  openbotUrl?: string;
  /** Where people open this page, when a proxy forwards to it from another address. */
  publicUrl?: string;
};

/** Messages the chooser reads before the new one. */
export const CONTEXT_MESSAGES = 20;
/** Messages the frame shows. */
export const SHOWN_MESSAGES = 30;
/** Decisions kept to show after the redirect, newest last. */
const KEPT_DECISIONS = 500;
const MAX_TEXT = 16_000;
/** A message id the form may carry: also its Idempotency-Key, which takes at most 128 characters. */
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The room page frames its messages; the messages frame is framed only by the room page. */
const ROOM_CSP = SECURITY["content-security-policy"].replace(
  "default-src 'none';",
  "default-src 'none'; frame-src 'self';",
);
const FRAME_CSP = SECURITY["content-security-policy"].replace(
  "frame-ancestors 'none'",
  "frame-ancestors 'self'",
);

const html = (body: string, status = 200, csp?: string) =>
  new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      ...SECURITY,
      ...(csp ? { "content-security-policy": csp } : {}),
    },
  });

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function groupRoomHandler(config: GroupRoomConfig) {
  const csrf = formToken();
  const decisions = new Map<string, Decision>();
  const keep = (id: string, d: Decision) => {
    decisions.delete(id);
    decisions.set(id, d);
    while (decisions.size > KEPT_DECISIONS)
      decisions.delete(decisions.keys().next().value as string);
  };

  /** The room, only when it is one of the person's shared conversations. */
  const findRoom = async (id: string): Promise<Conversation | undefined> =>
    (await config.openbot.rooms()).items.find((c) => c.id === id);

  type Bots = Map<string, { name: string; role: string }>;
  const roomBots = (members: Member[], bots: Bots): RoomBot[] =>
    members
      .filter((m) => m.kind === "bot")
      .map((m) => ({
        id: m.id,
        name: m.name ?? bots.get(m.id)?.name ?? m.id,
        role: bots.get(m.id)?.role ?? "",
      }));

  async function roomPage(
    room: Conversation,
    extra: {
      sent?: string;
      decision?: Decision;
      notice?: string;
      draft?: { text: string; bots: string[] };
      nextId?: string;
    },
    status = 200,
  ): Promise<Response> {
    const [members, roles] = await Promise.all([
      config.openbot.members(room.id),
      config.openbot
        .bots()
        .catch(() => new Map<string, { name: string; role: string }>()),
    ]);
    return html(
      renderRoom(
        {
          conversation: room,
          members,
          roles: new Map([...roles].map(([id, b]) => [id, b.role])),
          ...extra,
          nextId: extra.nextId ?? randomUUID(),
        },
        csrf,
        config.openbotUrl,
      ),
      status,
      ROOM_CSP,
    );
  }

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return new Response("ok");
    if (!passwordOk(req, config.password)) return askForPassword("Group rooms");

    if (url.pathname === "/" && req.method === "GET") {
      try {
        const [rooms, bots] = await Promise.all([
          config.openbot.rooms(),
          config.openbot
            .bots()
            .catch(() => new Map<string, { name: string; role: string }>()),
        ]);
        const names = new Map([...bots].map(([id, b]) => [id, b.name]));
        return html(
          renderRooms({
            rooms: rooms.items,
            complete: rooms.complete,
            botNames: names,
          }),
        );
      } catch (e) {
        console.error(`group-room: reading rooms failed: ${describe(e)}`);
        return html(
          renderRooms({
            rooms: [],
            complete: true,
            botNames: new Map(),
            error:
              "Couldn't read your conversations from OpenBot. Reload to try again.",
          }),
          502,
        );
      }
    }

    const m = url.pathname.match(/^\/r\/([^/]+)(\/messages|\/send)?$/);
    if (!m) return new Response("Not found", { status: 404 });
    const roomId = decodeURIComponent(m[1] as string);
    const part = m[2];

    if (part === "/send" && req.method === "POST") {
      const form = await req.formData();
      if (!sameSite(req, form, csrf, config.publicUrl))
        return new Response("Refused: reload the page and try again.", {
          status: 403,
        });
      let room: Conversation | undefined;
      try {
        room = await findRoom(roomId);
      } catch (e) {
        console.error(`group-room: reading rooms failed: ${describe(e)}`);
        return html(
          renderProblem(
            "Couldn't read your conversations from OpenBot, so nothing was sent. Go back and try again.",
            { draft: String(form.get("text") ?? "").trim() },
          ),
          502,
        );
      }
      if (!room)
        return html(
          renderProblem(
            "This isn't one of your shared conversations. It may have been deleted, or you may have left it.",
          ),
          404,
        );

      const text = String(form.get("text") ?? "").trim();
      const given = String(form.get("id") ?? "");
      const id = MESSAGE_ID.test(given) ? given : randomUUID();
      const ticked = form.getAll("bot").map(String);
      const draft = { text, bots: ticked };
      if (!text)
        return roomPage(
          room,
          { notice: "Write something first.", draft, nextId: id },
          400,
        );
      if (text.length > MAX_TEXT)
        return roomPage(
          room,
          {
            notice: `That's more than ${MAX_TEXT} characters. Make it shorter.`,
            draft,
            nextId: id,
          },
          400,
        );

      let decision: Decision;
      try {
        const [members, roles] = await Promise.all([
          config.openbot.members(room.id),
          config.openbot
            .bots()
            .catch(() => new Map<string, { name: string; role: string }>()),
        ]);
        const bots = roomBots(members, roles);
        const picked = bots.filter((b) => ticked.includes(b.id));
        const named = namedBots(text, bots);
        if (picked.length) decision = { kind: "picked", asked: picked };
        else if (named.length) decision = { kind: "named", asked: named };
        else if (!bots.length)
          decision = {
            kind: "none",
            because: "No Bots are in this conversation.",
          };
        else {
          const me = await config.openbot.myId().catch(() => null);
          const names = new Map(members.map((x) => [x.id, x.name]));
          const label = (x: Message) =>
            x.role === "bot"
              ? `${names.get(x.botId ?? "") ?? "A Bot"} (Bot)`
              : x.personId === me
                ? "The writer of the newest message"
                : (names.get(x.personId ?? "") ?? "A person");
          const recent = await config.openbot.recent(room.id, CONTEXT_MESSAGES);
          decision = await choose(
            config.model,
            {
              name: room.summary ?? room.name,
              bots,
              transcript: transcript(
                recent
                  .filter((x) => x.text.trim())
                  .map((x) => `${label(x)}:\n${x.text}`),
              ),
            },
            text,
          );
        }
      } catch (e) {
        console.error(
          `group-room: deciding who answers failed: ${describe(e)}`,
        );
        return roomPage(
          room,
          {
            notice:
              "Couldn't decide which Bots should answer, so nothing was sent. Tick the Bots to ask, or try again.",
            draft,
            nextId: id,
          },
          502,
        );
      }

      const botIds =
        decision.kind === "none"
          ? []
          : decision.kind === "asked"
            ? decision.asked.map((a) => a.bot.id)
            : decision.asked.map((b) => b.id);
      try {
        await config.openbot.send(room.id, { id, text, botIds });
      } catch (e) {
        console.error(`group-room: sending failed: ${describe(e)}`);
        return roomPage(
          room,
          {
            notice:
              "OpenBot didn't take the message, so nothing was sent. Try again.",
            draft,
            nextId: id,
          },
          502,
        );
      }
      keep(id, decision);
      return new Response(null, {
        status: 303,
        headers: {
          location: `${roomPath(room.id)}?sent=${encodeURIComponent(id)}`,
          ...SECURITY,
        },
      });
    }

    if (req.method !== "GET") return new Response("Not found", { status: 404 });

    let room: Conversation | undefined;
    try {
      room = await findRoom(roomId);
    } catch (e) {
      console.error(`group-room: reading rooms failed: ${describe(e)}`);
      return html(
        renderProblem(
          "Couldn't read your conversations from OpenBot. Reload to try again.",
          { frame: part === "/messages" },
        ),
        502,
        part ? FRAME_CSP : undefined,
      );
    }
    if (!room)
      return html(
        renderProblem(
          "This isn't one of your shared conversations. It may have been deleted, or you may have left it.",
        ),
        404,
      );
    const sent = url.searchParams.get("sent") ?? undefined;

    if (part === "/messages") {
      const reloads = Math.max(0, Number(url.searchParams.get("reloads")) || 0);
      try {
        const [members, messages, me] = await Promise.all([
          config.openbot.members(room.id),
          config.openbot.recent(room.id, SHOWN_MESSAGES),
          config.openbot.myId().catch(() => null),
        ]);
        return html(
          renderMessages({
            conversationId: room.id,
            members,
            messages,
            me,
            sent,
            reloads,
          }),
          200,
          FRAME_CSP,
        );
      } catch (e) {
        console.error(`group-room: reading messages failed: ${describe(e)}`);
        return html(
          renderMessages({
            conversationId: room.id,
            members: [],
            messages: [],
            me: null,
            reloads,
            error:
              "Couldn't read the messages from OpenBot. Reload to try again.",
          }),
          502,
          FRAME_CSP,
        );
      }
    }

    try {
      return await roomPage(room, {
        sent,
        decision: sent ? decisions.get(sent) : undefined,
      });
    } catch (e) {
      console.error(`group-room: reading the room failed: ${describe(e)}`);
      return html(
        renderProblem(
          "Couldn't read this conversation from OpenBot. Reload to try again.",
        ),
        502,
      );
    }
  };
}
