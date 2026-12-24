/**
 * The group room over HTTP, behind a password. Writing to a room is a form post with the page's
 * token, from the page's own origin: the Bots the person ticked or named with @ answer, or else the
 * chooser decides which should, and the message is sent naming them. If it can't be decided or sent,
 * the page comes back with what the person wrote still in the box.
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LanguageModel } from "ai";
import {
  askForPassword,
  passwordOk,
  SECURITY,
  sameSite,
} from "../../catch-up/src/web";
import {
  choose,
  type Decision,
  namedBots,
  type RoomBot,
  type Said,
  transcript,
} from "./choose";
import {
  canWrite,
  FINAL,
  type Member,
  type Message,
  type OpenBot,
  OpenBotError,
  type Room,
} from "./openbot";
import {
  CALL_SCRIPT,
  renderCall,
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
/** The most Bots one message may name: OpenBot's limit for botIds. */
export const MAX_NAMED = 20;
/** Messages remembered after they are sent, newest last. */
const KEPT_SENT = 500;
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
/** The call page runs its one script, from this origin, which talks only to this origin. */
const CALL_CSP = SECURITY["content-security-policy"].replace(
  "default-src 'none';",
  "default-src 'none'; script-src 'self'; connect-src 'self';",
);

/** The call page's script, compiled from TypeScript once, when the page starts. */
const callScript = new Bun.Transpiler({
  loader: "ts",
  target: "browser",
}).transformSync(readFileSync(join(import.meta.dir, "call-client.ts"), "utf8"));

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

/**
 * The page's form token, the same on every replica that shares the password, and only for those: a
 * form drawn by one replica is accepted by another, and changing the password changes it.
 */
export const formTokenFor = (password: string) =>
  createHmac("sha256", password).update("baobab group-room form").digest("hex");

type Bots = Map<string, { name: string; role: string }>;
type Sent = { decision: Decision; botIds: string[] };

/** A decision as the call page shows and says it: who was asked and why, or why nobody was. */
export function spoken(d: Decision): {
  asked: { id: string; name: string; why?: string }[];
  because?: string;
  yours: boolean;
} {
  if (d.kind === "none") return { asked: [], because: d.because, yours: false };
  if (d.kind === "yours")
    return {
      asked: d.asked.map((b) => ({ id: b.id, name: b.name })),
      yours: true,
    };
  return {
    asked: d.asked.map((a) => ({ id: a.bot.id, name: a.bot.name, why: a.why })),
    yours: false,
  };
}

/**
 * The answers to one message, for the call page: for each Bot it asked, that Bot's first turn after
 * it, finished or not. A shared conversation runs each Bot's turns one at a time, queued in the order
 * messages arrive, so a Bot's first turn after the message is its answer to it, even when other
 * people's messages, and other Bots' answers to them, come in between. More may come while a Bot
 * asked has no turn yet, or one not finished, or the message isn't listed yet.
 */
export function answersTo(
  after: { found: boolean; messages: Message[] },
  asked: string[],
  members: Member[],
): {
  answers: {
    id: string;
    botId: string | null;
    name: string;
    text: string;
    final: boolean;
    failed: boolean;
  }[];
  pending: boolean;
} {
  if (!after.found) return { answers: [], pending: asked.length > 0 };
  const names = new Map(members.map((m) => [m.id, m.name]));
  const answers = asked.flatMap((botId) => {
    const m = after.messages.find((x) => x.role === "bot" && x.botId === botId);
    return m
      ? [
          {
            id: m.id,
            botId,
            name: names.get(botId) ?? "A Bot",
            text: m.text,
            final: FINAL.has(m.status),
            failed: m.status === "failed",
          },
        ]
      : [];
  });
  return {
    answers,
    pending: answers.length < asked.length || answers.some((a) => !a.final),
  };
}

const NOT_A_ROOM =
  "This isn't one of your shared conversations. It may have been deleted, or you may have left it.";

export function groupRoomHandler(config: GroupRoomConfig) {
  const csrf = formTokenFor(config.password);
  // What each message this replica sent was sent with, so a second press of the same form is the
  // same message: its first payload and decision, not a new choice.
  const sent = new Map<string, Sent>();
  const remember = (id: string, s: Sent) => {
    sent.delete(id);
    sent.set(id, s);
    while (sent.size > KEPT_SENT)
      sent.delete(sent.keys().next().value as string);
  };

  const roomBots = (members: Member[], bots: Bots): RoomBot[] =>
    members
      .filter((m) => m.kind === "bot")
      .map((m) => ({
        id: m.id,
        name: m.name ?? bots.get(m.id)?.name ?? m.id,
        role: bots.get(m.id)?.role ?? "",
      }));

  const landing = (room: Room, id: string, botIds: string[]) =>
    new Response(null, {
      status: 303,
      headers: {
        // `wait` only when a Bot was asked: a message for the people has no answer to wait for.
        location: `${roomPath(room.id)}?sent=${encodeURIComponent(id)}${botIds.length ? "&wait=1" : ""}`,
        ...SECURITY,
      },
    });

  /** The room page. Drawn even when OpenBot can't say who's in the room, so a draft is never lost. */
  async function roomPage(
    room: Room,
    extra: {
      sent?: string;
      wait?: boolean;
      decision?: Decision;
      notice?: string;
      draft?: { text: string; bots: string[] };
      nextId?: string;
    },
    status = 200,
  ): Promise<Response> {
    const [members, bots] = await Promise.all([
      config.openbot.members(room.id).catch((e) => {
        console.error(`group-room: reading members failed: ${describe(e)}`);
        return undefined;
      }),
      config.openbot.bots().catch((): Bots => new Map()),
    ]);
    const notice =
      members === undefined
        ? [
            extra.notice,
            "Couldn't read who's in this conversation from OpenBot.",
          ]
            .filter(Boolean)
            .join(" ")
        : extra.notice;
    return html(
      renderRoom(
        {
          conversation: room,
          members: members ?? [],
          roles: new Map([...bots].map(([id, b]) => [id, b.role])),
          ...extra,
          notice,
          writable: canWrite(room),
          nextId: extra.nextId ?? randomUUID(),
        },
        csrf,
        config.openbotUrl,
      ),
      status,
      ROOM_CSP,
    );
  }

  /** What the chooser reads: who wrote each message, by name, and the newest message apart. */
  async function context(
    room: Room,
    members: Member[],
    text: string,
  ): Promise<{ earlier: Said[]; newest: Said }> {
    const [me, recent] = await Promise.all([
      config.openbot.myId().catch(() => null),
      config.openbot.recent(room.id, CONTEXT_MESSAGES),
    ]);
    const names = new Map(members.map((x) => [x.id, x.name]));
    const person = (id: string | null) =>
      (id && names.get(id)) || (id && id === me ? "The writer" : "A person");
    const from = (x: Message) =>
      x.role === "bot"
        ? `${names.get(x.botId ?? "") ?? "A Bot"} (Bot)`
        : person(x.personId);
    return {
      earlier: recent
        .filter((x) => x.text.trim())
        .map((x) => ({ from: from(x), text: x.text })),
      newest: { from: person(me), text },
    };
  }

  type Delivered =
    | {
        kind: "sent";
        room: Room;
        id: string;
        decision: Decision;
        botIds: string[];
      }
    /** Nothing was sent and there is no room page to come back to. */
    | { kind: "problem"; status: number; notice: string }
    /** Nothing was sent; the room page comes back with the draft, under `nextId`. */
    | {
        kind: "again";
        room: Room;
        status: number;
        notice: string;
        nextId: string;
      };

  /**
   * Sends one message to a room: to the Bots the person ticked or named with @, or else to the ones
   * the chooser picks. Typed and spoken messages both go this way.
   */
  async function deliver(
    roomId: string,
    { id, text, ticked }: { id: string; text: string; ticked: string[] },
  ): Promise<Delivered> {
    let room: Room | undefined;
    try {
      room = await config.openbot.room(roomId);
    } catch (e) {
      console.error(`group-room: reading the room failed: ${describe(e)}`);
      return {
        kind: "problem",
        status: 502,
        notice:
          "Couldn't read this conversation from OpenBot, so nothing was sent. Go back and try again.",
      };
    }
    if (!room) return { kind: "problem", status: 404, notice: NOT_A_ROOM };
    if (!canWrite(room))
      return {
        kind: "problem",
        status: 403,
        notice: "You can read this conversation but not write in it.",
      };

    // The same form pressed again: the message already went, as it was first sent.
    const before = sent.get(id);
    if (before) return { kind: "sent", room, id, ...before };

    const again = (notice: string, status: number, nextId = id): Delivered => ({
      kind: "again",
      room: room as Room,
      status,
      notice,
      nextId,
    });
    if (!text) return again("Write something first.", 400);
    if (text.length > MAX_TEXT)
      return again(
        `That's more than ${MAX_TEXT} characters. Make it shorter.`,
        400,
      );

    let decision: Decision;
    try {
      const members = await config.openbot.members(room.id);
      const inRoom = members.filter((x) => x.kind === "bot");
      const yours = [
        ...new Set([
          ...ticked.filter((b) => inRoom.some((x) => x.id === b)),
          ...namedBots(
            text,
            inRoom.map((x) => ({ id: x.id, name: x.name ?? x.id, role: "" })),
          ).map((b) => b.id),
        ]),
      ];
      if (yours.length) {
        decision = {
          kind: "yours",
          asked: inRoom
            .filter((x) => yours.includes(x.id))
            .map((x) => ({ id: x.id, name: x.name ?? x.id, role: "" })),
        };
      } else if (!inRoom.length) {
        decision = {
          kind: "none",
          because: "No Bots are in this conversation.",
        };
      } else {
        // The chooser decides from each Bot's role, so without the roles it doesn't guess.
        const bots = roomBots(members, await config.openbot.bots());
        const { earlier, newest } = await context(room, members, text);
        decision = await choose(
          config.model,
          { name: room.name, bots, transcript: transcript(earlier) },
          newest,
        );
      }
    } catch (e) {
      console.error(`group-room: deciding who answers failed: ${describe(e)}`);
      return again(
        "Couldn't decide which Bots should answer, so nothing was sent. Tick the Bots to ask, or try again.",
        502,
      );
    }

    const botIds =
      decision.kind === "none"
        ? []
        : decision.kind === "asked"
          ? decision.asked.map((a) => a.bot.id)
          : decision.asked.map((b) => b.id);
    if (botIds.length > MAX_NAMED)
      return again(`Ask at most ${MAX_NAMED} Bots at once.`, 400);
    try {
      await config.openbot.send(room.id, { id, text, botIds });
    } catch (e) {
      console.error(`group-room: sending failed: ${describe(e)}`);
      if (e instanceof OpenBotError && e.status === 409)
        // Sent before with other words or Bots: this one goes as a new message, if sent again.
        return again(
          "A message from this form was already sent, with different words or Bots. Send again to post this as a new message.",
          409,
          randomUUID(),
        );
      return again(
        "OpenBot didn't take the message, so nothing was sent. Try again.",
        502,
      );
    }
    remember(id, { decision, botIds });
    return { kind: "sent", room, id, decision, botIds };
  }

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return new Response("ok");
    if (!passwordOk(req, config.password)) return askForPassword("Group rooms");

    if (url.pathname === CALL_SCRIPT && req.method === "GET")
      return new Response(callScript, {
        headers: {
          "content-type": "text/javascript; charset=utf-8",
          ...SECURITY,
        },
      });

    if (url.pathname === "/" && req.method === "GET") {
      try {
        const [rooms, bots] = await Promise.all([
          config.openbot.rooms(),
          config.openbot.bots().catch((): Bots => new Map()),
        ]);
        return html(
          renderRooms({
            rooms: rooms.items,
            complete: rooms.complete,
            botNames: new Map([...bots].map(([id, b]) => [id, b.name])),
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

    const m = url.pathname.match(
      /^\/r\/([^/]+)(\/messages|\/send|\/say|\/call|\/answers)?$/,
    );
    if (!m) return new Response("Not found", { status: 404 });
    const roomId = decodeURIComponent(m[1] as string);
    const part = m[2];

    if ((part === "/send" || part === "/say") && req.method === "POST") {
      const form = await req.formData();
      if (!sameSite(req, form, csrf, config.publicUrl))
        return part === "/say"
          ? Response.json(
              { ok: false, notice: "Refused: reload the page and try again." },
              { status: 403, headers: SECURITY },
            )
          : new Response("Refused: reload the page and try again.", {
              status: 403,
            });
      const text = String(form.get("text") ?? "").trim();
      const given = String(form.get("id") ?? "");
      const id = MESSAGE_ID.test(given) ? given : randomUUID();
      const ticked = form.getAll("bot").map(String);
      const done = await deliver(roomId, { id, text, ticked });

      // Spoken: the page's script reads the answer as JSON.
      if (part === "/say") {
        if (done.kind === "sent")
          return Response.json(
            {
              ok: true,
              id: done.id,
              wait: done.botIds.length > 0,
              bots: done.botIds,
              decision: spoken(done.decision),
            },
            { headers: SECURITY },
          );
        return Response.json(
          { ok: false, notice: done.notice },
          { status: done.status, headers: SECURITY },
        );
      }

      if (done.kind === "sent") return landing(done.room, done.id, done.botIds);
      if (done.kind === "problem")
        return html(renderProblem(done.notice, { draft: text }), done.status);
      return roomPage(
        done.room,
        {
          notice: done.notice,
          draft: { text, bots: ticked },
          nextId: done.nextId,
        },
        done.status,
      );
    }

    if (req.method !== "GET") return new Response("Not found", { status: 404 });

    const frame = part === "/messages";
    let room: Room | undefined;
    try {
      room = await config.openbot.room(roomId);
    } catch (e) {
      console.error(`group-room: reading the room failed: ${describe(e)}`);
      return html(
        renderProblem(
          "Couldn't read this conversation from OpenBot. Reload to try again.",
          { frame },
        ),
        502,
        frame ? FRAME_CSP : undefined,
      );
    }
    if (!room)
      return html(
        renderProblem(NOT_A_ROOM, { frame }),
        404,
        frame ? FRAME_CSP : undefined,
      );
    const sentId = url.searchParams.get("sent") ?? undefined;
    const wait = url.searchParams.get("wait") === "1";

    if (part === "/call") {
      if (!canWrite(room))
        return html(
          renderProblem("You can read this conversation but not talk in it."),
          403,
        );
      try {
        const members = await config.openbot.members(room.id);
        return html(
          renderCall(
            {
              conversation: room,
              bots: members
                .filter((x) => x.kind === "bot")
                .map((x) => ({ id: x.id, name: x.name ?? x.id })),
            },
            csrf,
          ),
          200,
          CALL_CSP,
        );
      } catch (e) {
        console.error(`group-room: reading members failed: ${describe(e)}`);
        return html(
          renderProblem(
            "Couldn't read who's in this conversation from OpenBot. Reload to try again.",
          ),
          502,
        );
      }
    }

    if (part === "/answers") {
      if (!sentId)
        return Response.json(
          { error: "Which message?" },
          { status: 400, headers: SECURITY },
        );
      try {
        const members = await config.openbot.members(room.id);
        // Only Bots in the room, each once: the ones the message asked.
        const inRoom = new Set(
          members.filter((x) => x.kind === "bot").map((x) => x.id),
        );
        const asked = [
          ...new Set(
            (url.searchParams.get("bots") ?? "")
              .split(",")
              .filter((b) => inRoom.has(b)),
          ),
        ];
        const after = await config.openbot.after(room.id, sentId);
        return Response.json(answersTo(after, asked, members), {
          headers: SECURITY,
        });
      } catch (e) {
        console.error(`group-room: reading answers failed: ${describe(e)}`);
        return Response.json(
          { error: "Couldn't read the messages from OpenBot." },
          { status: 502, headers: SECURITY },
        );
      }
    }

    if (frame) {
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
            sent: wait ? sentId : undefined,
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

    return roomPage(room, {
      sent: sentId,
      wait,
      decision: sentId ? sent.get(sentId)?.decision : undefined,
    });
  };
}
