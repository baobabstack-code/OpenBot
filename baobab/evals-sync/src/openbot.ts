/**
 * Reads what the evals worker needs from OpenBot's public API, as the person whose API key it holds.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml, so a server that
 * answers something the spec doesn't describe stops the pass with the operation named, rather than
 * sending Langfuse a run built from fields that aren't there.
 */
import type { z } from "zod";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  ListConversationMessagesResponse,
  ListConversationsResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";

export type Conversation = z.infer<
  typeof ListConversationsResponse
>["conversations"][number];
export type Message = z.infer<
  typeof ListConversationMessagesResponse
>["messages"][number];

export class OpenBotError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
    body: string,
  ) {
    super(`${operation} answered ${status}: ${body.slice(0, 300)}`);
  }
}

/** How far back one exchange is read when no message on a page carries a time. */
const MAX_PAGES = 50;

export class OpenBot {
  readonly #base: string;

  constructor(
    baseUrl: string,
    private readonly apiKey: string,
    organization = "default",
    private readonly timeoutMs = 30_000,
  ) {
    this.#base = `${baseUrl.replace(/\/+$/, "")}/api/v2/organizations/${encodeURIComponent(organization)}`;
  }

  async #get<S extends z.ZodType>(
    operation: string,
    path: string,
    query: Record<string, string | undefined>,
    schema: S,
  ): Promise<z.infer<S>> {
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(query))
      if (v !== undefined) url.searchParams.set(k, v);
    const res = await fetch(url, {
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        accept: "application/json",
        // Without it, a shared conversation with one Bot isn't listed at all, and one with more is
        // answered as a group.
        "openbot-capabilities": "shared-conversations",
      },
      // A request the server accepts and never answers would otherwise hold the worker forever.
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok)
      throw new OpenBotError(operation, res.status, await res.text());
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `${operation} answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  /** Every conversation the key's person can see, shared ones included, most recently used first. */
  async *conversations(): AsyncGenerator<Conversation> {
    let cursor: string | undefined;
    do {
      const page = await this.#get(
        "listConversations",
        "/conversations",
        { limit: "200", cursor },
        ListConversationsResponse,
      );
      yield* page.conversations;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  /**
   * The messages of one exchange, newest first, back to the first page that reaches before
   * `since`. That page is kept whole, so a reply just inside the window keeps the question asked
   * just before it; the caller drops replies older than `since`.
   */
  async messages(
    conversationId: string,
    options: { botId?: string; since: Date },
  ): Promise<Message[]> {
    const out: Message[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const page = await this.#get(
        "listConversationMessages",
        `/conversations/${encodeURIComponent(conversationId)}/messages`,
        { botId: options.botId, limit: "200", cursor },
        ListConversationMessagesResponse,
      );
      out.push(...page.messages);
      const reachesBack = page.messages.some(
        (m) => m.createdAt !== null && new Date(m.createdAt) < options.since,
      );
      cursor = page.nextCursor ?? undefined;
      if (reachesBack || !cursor) break;
    }
    return out;
  }

  /** Bot names by id, for the Bots the key's person can see. */
  async botNames(): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    let cursor: string | undefined;
    do {
      const page = await this.#get(
        "listBots",
        "/bots",
        { limit: "100", cursor },
        ListBotsResponse,
      );
      for (const bot of page.bots) names.set(bot.id, bot.name);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return names;
  }
}
