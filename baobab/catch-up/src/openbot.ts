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
/** Most messages one catch-up reads: past this it covers the newest and says so. */
export const MAX_MESSAGES = 300;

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
   * What was said in a conversation since the person last read it, oldest first, up to
   * MAX_MESSAGES of the newest. A conversation they never read gives its newest messages.
   */
  async sinceLastRead(
    c: Conversation,
  ): Promise<{ messages: Message[]; complete: boolean }> {
    // A shared conversation, or one with several Bots, answers its whole transcript without a
    // botId; any other answers the person's exchange with its one Bot.
    const botId =
      c.shared === true || c.botIds.length > 1 ? undefined : c.botIds[0];
    const lastRead = c.lastReadAt ? new Date(c.lastReadAt) : null;
    const newestFirst: Message[] = [];
    let cursor: string | undefined;
    let complete = false;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#read(
        "listConversationMessages",
        `/conversations/${encodeURIComponent(c.id)}/messages`,
        ListConversationMessagesResponse,
        { botId, limit: "100", cursor },
      );
      for (const m of page.messages) {
        const at = m.createdAt ? new Date(m.createdAt) : null;
        if (
          m.id === c.lastReadMessageId ||
          (lastRead && at && at <= lastRead)
        ) {
          complete = true;
          break;
        }
        newestFirst.push(m);
      }
      if (complete || !page.nextCursor) {
        complete = complete || !page.nextCursor;
        break;
      }
      if (newestFirst.length >= MAX_MESSAGES) break;
      cursor = page.nextCursor;
    }
    const kept = newestFirst
      .filter((m) => (m.role === "person" || m.role === "bot") && m.text.trim())
      .slice(0, MAX_MESSAGES)
      .reverse();
    return {
      messages: kept,
      complete: complete && newestFirst.length <= MAX_MESSAGES,
    };
  }
}
