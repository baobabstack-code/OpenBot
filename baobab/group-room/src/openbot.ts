/**
 * What the group room reads from OpenBot and sends to it, as the person whose API key it holds: their
 * shared conversations, who is in each, the newest messages, their Bots' roles, and their own
 * messages, sent naming the Bots that should answer.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml, and every message
 * sent is checked against the request validator before it leaves.
 */
import type { z } from "zod";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  GetConversationResponse,
  ListConversationMembersResponse,
  ListConversationMessagesResponse,
  ListConversationsResponse,
  SendConversationMessageBody,
  SendConversationMessageResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";
import { GetPersonResponse } from "../../../app/src/lib/api/generated/people/people.zod";
import { OpenBotError } from "../../fleet/src/openbot";

export { OpenBotError };

export type Conversation = z.infer<
  typeof ListConversationsResponse
>["conversations"][number];
export type Room = z.infer<typeof GetConversationResponse>["conversation"];

/**
 * Whether the person may write in a shared conversation. OpenBot names their access only where it
 * offers read-only members, and a value it adds later reads as read only, as its spec says.
 */
export const canWrite = (c: { access?: string }) =>
  c.access === undefined || c.access === "read_reply";
export type Message = z.infer<
  typeof ListConversationMessagesResponse
>["messages"][number];
export type Member = z.infer<
  typeof ListConversationMembersResponse
>["members"][number];
export type Send = z.infer<typeof SendConversationMessageBody>;

const MAX_PAGES = 20;

/** A reply in one of these won't change. */
export const FINAL = new Set(["completed", "failed", "stopped"]);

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

  async #call<S extends z.ZodType>(
    operation: string,
    path: string,
    schema: S,
    init: {
      query?: Record<string, string | undefined>;
      body?: unknown;
      idempotencyKey?: string;
    } = {},
  ): Promise<z.infer<S>> {
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(init.query ?? {}))
      if (v !== undefined && v !== "") url.searchParams.set(k, v);
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.key}`,
      accept: "application/json",
      // Without it, a shared conversation with one Bot isn't listed, and can't be sent to.
      "openbot-capabilities": "shared-conversations",
    };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (init.idempotencyKey) headers["idempotency-key"] = init.idempotencyKey;
    const res = await fetch(url, {
      method: init.body === undefined ? "GET" : "POST",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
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
    const { person } = await this.#call(
      "getPerson",
      "/people/me",
      GetPersonResponse,
    );
    return person.id;
  }

  /** The person's shared conversations, the only ones where the Bots that answer can be named. */
  async rooms(): Promise<{ items: Conversation[]; complete: boolean }> {
    const items: Conversation[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#call(
        "listConversations",
        "/conversations",
        ListConversationsResponse,
        { query: { limit: "200", cursor } },
      );
      items.push(...page.conversations.filter((c) => c.shared === true));
      if (!page.nextCursor) return { items, complete: true };
      cursor = page.nextCursor;
    }
    return { items, complete: false };
  }

  /**
   * One of the person's shared conversations, read on its own, or undefined when it isn't one: not
   * found, or not shared.
   */
  async room(conversationId: string): Promise<Room | undefined> {
    try {
      const { conversation } = await this.#call(
        "getConversation",
        `/conversations/${encodeURIComponent(conversationId)}`,
        GetConversationResponse,
      );
      return conversation.shared === true ? conversation : undefined;
    } catch (e) {
      if (e instanceof OpenBotError && e.status === 404) return undefined;
      throw e;
    }
  }

  /** The people and Bots in a conversation, every page of them. */
  async members(conversationId: string): Promise<Member[]> {
    const all: Member[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#call(
        "listConversationMembers",
        `/conversations/${encodeURIComponent(conversationId)}/members`,
        ListConversationMembersResponse,
        { query: { limit: "100", cursor } },
      );
      all.push(...page.members);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return all;
  }

  /** Each Bot the person can see, by id, with its name and what it is for: shown and hidden. */
  async bots(): Promise<Map<string, { name: string; role: string }>> {
    const bots = new Map<string, { name: string; role: string }>();
    for (const hidden of ["false", "true"]) {
      let cursor: string | undefined;
      for (let n = 0; n < MAX_PAGES; n++) {
        const page = await this.#call("listBots", "/bots", ListBotsResponse, {
          query: { hidden, limit: "100", cursor },
        });
        for (const b of page.bots)
          bots.set(b.id, { name: b.name, role: b.roleDescription ?? "" });
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
    }
    return bots;
  }

  /**
   * The newest messages people and Bots wrote in a shared conversation, oldest first, at most
   * `count` of them. A shared conversation is read whole, without a botId.
   */
  async recent(conversationId: string, count: number): Promise<Message[]> {
    const newestFirst: Message[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES && newestFirst.length < count; n++) {
      const page = await this.#call(
        "listConversationMessages",
        `/conversations/${encodeURIComponent(conversationId)}/messages`,
        ListConversationMessagesResponse,
        { query: { limit: "100", cursor } },
      );
      for (const m of page.messages)
        if (m.role === "person" || m.role === "bot") newestFirst.push(m);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return newestFirst.slice(0, count).reverse();
  }

  /**
   * What people and Bots wrote after one message, oldest first, read back page by page until that
   * message is found however far back it is, within MAX_PAGES. `found` is false when it isn't.
   */
  async after(
    conversationId: string,
    messageId: string,
  ): Promise<{ found: boolean; messages: Message[] }> {
    const newestFirst: Message[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#call(
        "listConversationMessages",
        `/conversations/${encodeURIComponent(conversationId)}/messages`,
        ListConversationMessagesResponse,
        { query: { limit: "100", cursor } },
      );
      for (const m of page.messages) {
        if (m.id === messageId)
          return { found: true, messages: newestFirst.reverse() };
        if (m.role === "person" || m.role === "bot") newestFirst.push(m);
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return { found: false, messages: [] };
  }

  /**
   * Sends the person's message, naming the Bots that answer. The id is the person's own, so sending
   * the same id again is the same message. With no Bots named, it is for the people only.
   */
  async send(
    conversationId: string,
    message: { id: string; text: string; botIds: string[] },
  ): Promise<{ queued: boolean }> {
    const body = SendConversationMessageBody.parse({
      id: message.id,
      text: message.text,
      ...(message.botIds.length ? { botIds: message.botIds } : {}),
    });
    const sent = await this.#call(
      "sendConversationMessage",
      `/conversations/${encodeURIComponent(conversationId)}/messages`,
      SendConversationMessageResponse,
      { body, idempotencyKey: message.id },
    );
    return { queued: sent.queued === true };
  }
}
