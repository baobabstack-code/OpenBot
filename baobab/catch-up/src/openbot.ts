/**
 * What the catch-up page reads from OpenBot, as the person whose API key it holds: their
 * conversations with what they last read in each, what was said since, who they are, and their Bots'
 * names. It reads only: it never marks a conversation read.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml.
 */
import type { z } from "zod";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  ListConversationMessagesResponse,
  ListConversationsResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";
import { GetPersonResponse } from "../../../app/src/lib/api/generated/people/people.zod";
import { OpenBotError } from "../../fleet/src/openbot";

export { OpenBotError };

export type Conversation = z.infer<
  typeof ListConversationsResponse
>["conversations"][number];
export type Message = z.infer<
  typeof ListConversationMessagesResponse
>["messages"][number];

const MAX_PAGES = 20;
/** Most messages one catch-up covers, counting only what people and Bots wrote: the newest. */
export const MAX_MESSAGES = 300;

/** A reply in one of these won't change. */
const FINAL = new Set(["completed", "failed", "stopped"]);

/** What a catch-up is made from: something a person or a Bot wrote, or sent as files. */
const worthReading = (m: Message) =>
  (m.role === "person" || m.role === "bot") &&
  FINAL.has(m.status) &&
  (m.text.trim() !== "" || (m.files?.length ?? 0) > 0);

export class OpenBot {
  readonly #base: string;

  constructor(
    baseUrl: string,
    private readonly key: string,
    organization = "default",
    private readonly timeout = 20_000,
  ) {
    this.#base = `${baseUrl.replace(/\/+$/, "")}/api/v2/organizations/${encodeURIComponent(organization)}`;
  }

  async #read<S extends z.ZodType>(
    operation: string,
    path: string,
    schema: S,
    query: Record<string, string | undefined> = {},
  ): Promise<z.infer<S>> {
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(query))
      if (v !== undefined && v !== "") url.searchParams.set(k, v);
    const res = await fetch(url, {
      headers: {
        authorization: `Bearer ${this.key}`,
        accept: "application/json",
        // Without it, a shared conversation with one Bot isn't listed at all.
        "openbot-capabilities": "shared-conversations",
      },
      signal: AbortSignal.timeout(this.timeout),
    });
    if (!res.ok) {
      const text = await res.text();
      let code: string | undefined;
      try {
        code = JSON.parse(text).code;
      } catch {}
      throw new OpenBotError(operation, res.status, code, text);
    }
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `${operation} answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  /** The key's person's id. */
  async myId(): Promise<string> {
    const { person } = await this.#read(
      "getPerson",
      "/people/me",
      GetPersonResponse,
    );
    return person.id;
  }

  /** Every conversation the person can see, shared ones included. */
  async conversations(): Promise<{ items: Conversation[]; complete: boolean }> {
    const items: Conversation[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#read(
        "listConversations",
        "/conversations",
        ListConversationsResponse,
        { limit: "200", cursor },
      );
      items.push(...page.conversations);
      if (!page.nextCursor) return { items, complete: true };
      cursor = page.nextCursor;
    }
    return { items, complete: false };
  }

  /** The names of the Bots the person can see, shown and hidden. */
  async botNames(): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const hidden of ["false", "true"]) {
      try {
        let cursor: string | undefined;
        for (let n = 0; n < MAX_PAGES; n++) {
          const page = await this.#read("listBots", "/bots", ListBotsResponse, {
            hidden,
            limit: "100",
            cursor,
          });
          for (const b of page.bots) names.set(b.id, b.name);
          if (!page.nextCursor) break;
          cursor = page.nextCursor;
        }
      } catch {}
    }
    return names;
  }

  /**
   * One exchange's messages, newest first, page by page, until `stop` says a message is read or the
   * history ends. A shared conversation, or one with several Bots, is read whole, without a botId;
   * if OpenBot refuses that for one with several Bots, each Bot's exchange is read and merged.
   */
  async #newest(
    c: Conversation,
    stop: (m: Message) => boolean,
  ): Promise<{ newestFirst: Message[]; reachedRead: boolean }> {
    const readOne = async (botId: string | undefined) => {
      const out: Message[] = [];
      let cursor: string | undefined;
      let kept = 0;
      for (let n = 0; n < MAX_PAGES; n++) {
        const page = await this.#read(
          "listConversationMessages",
          `/conversations/${encodeURIComponent(c.id)}/messages`,
          ListConversationMessagesResponse,
          { botId, limit: "100", cursor },
        );
        for (const m of page.messages) {
          if (stop(m)) return { out, reachedRead: true };
          out.push(m);
          if (worthReading(m)) kept++;
        }
        if (!page.nextCursor) return { out, reachedRead: true };
        // Enough of what people and Bots wrote; older messages wouldn't be covered.
        if (kept >= MAX_MESSAGES) return { out, reachedRead: false };
        cursor = page.nextCursor;
      }
      return { out, reachedRead: false };
    };
    const whole = c.shared === true || c.botIds.length > 1;
    if (!whole) {
      const r = await readOne(c.botIds[0]);
      return { newestFirst: r.out, reachedRead: r.reachedRead };
    }
    try {
      const r = await readOne(undefined);
      return { newestFirst: r.out, reachedRead: r.reachedRead };
    } catch (e) {
      if (c.shared === true || !(e instanceof OpenBotError && e.status === 400))
        throw e;
    }
    const parts = await Promise.all(c.botIds.map((id) => readOne(id)));
    const merged = parts
      .flatMap((p) => p.out)
      .filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i)
      .sort(
        (a, b) => Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? ""),
      );
    return {
      newestFirst: merged,
      reachedRead: parts.every((p) => p.reachedRead),
    };
  }

  /**
   * What was said in a conversation since the person last read it, oldest first: up to
   * MAX_MESSAGES of the newest messages people and Bots wrote (or sent files in), finished replies
   * only. `signature` changes whenever any of that changes, a reply finishing included.
   *
   * The read boundary is the last message the person read, by id, when OpenBot names one. Only
   * without it is it their last-read time: then a message at that very time counts as unread, and
   * one with no time can't be placed, so it is left out and the catch-up is marked partial.
   */
  async sinceLastRead(c: Conversation): Promise<{
    messages: Message[];
    complete: boolean;
    signature: string;
  }> {
    const byId = c.lastReadMessageId ?? null;
    const lastRead = c.lastReadAt ? new Date(c.lastReadAt) : null;
    let unplaceable = false;
    const stop = (m: Message) => {
      if (byId) return m.id === byId;
      if (!lastRead) return false;
      if (!m.createdAt) return false;
      return new Date(m.createdAt) < lastRead;
    };
    const { newestFirst, reachedRead } = await this.#newest(c, stop);
    const unread = newestFirst.filter((m) => {
      if (!byId && lastRead && !m.createdAt) {
        unplaceable = true;
        return false;
      }
      return true;
    });
    const kept = unread.filter(worthReading);
    const covered = kept.slice(0, MAX_MESSAGES).reverse();
    const signature = unread
      .map(
        (m) => `${m.id}:${m.status}:${m.text.length}:${m.files?.length ?? 0}`,
      )
      .join(",");
    return {
      messages: covered,
      complete: reachedRead && !unplaceable && kept.length <= MAX_MESSAGES,
      signature,
    };
  }
}
