/**
 * What the first-plan worker reads and writes in OpenBot, as the person whose API key it holds.
 * Reading the Bots they own is baobab/fleet's (the owner now, hidden ones included); the rest is
 * here: whether a Bot has standing work, the conversation and message that ask it to plan, and the
 * guard that pauses anything it set up before the person chose.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml. Every write
 * carries an Idempotency-Key derived from the Bot, bounded in length whatever the Bot's id.
 */
import { createHash } from "node:crypto";
import type { z } from "zod";
import { ListBotRoutinesAndTriggersResponse } from "../../../app/src/lib/api/generated/bot-routines-and-triggers/bot-routines-and-triggers.zod";
import {
  ListCheckInsResponse,
  UpdateCheckInResponse,
} from "../../../app/src/lib/api/generated/check-ins/check-ins.zod";
import {
  CreateConversationResponse,
  ListConversationMessagesResponse,
  ListConversationsResponse,
  SendConversationMessageResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";
import {
  ListGoalsResponse,
  PauseGoalResponse,
} from "../../../app/src/lib/api/generated/goals/goals.zod";
import {
  ListRoutinesResponse,
  PauseRoutineResponse,
} from "../../../app/src/lib/api/generated/routines/routines.zod";
import { OpenBotError, OpenBot as Reader } from "../../fleet/src/openbot";

export { OpenBotError };

/** A short, stable stand-in for a Bot's id, so keys and message ids stay inside their limits. */
export const tag = (botId: string) =>
  createHash("sha256").update(botId).digest("hex").slice(0, 32);

/** The id of the person's planning message to a Bot. */
export const messageId = (botId: string) => `first-plan-${tag(botId)}`;

/** Something a Bot set up that starts it on its own, in one conversation. */
export type SetUp = {
  kind: "routine" | "goal" | "check-in";
  id: string;
  createdAt: string;
  enabled: boolean;
};

const MAX_PAGES = 20;

type CallOptions = {
  query?: Record<string, string | undefined>;
  body?: unknown;
  idempotencyKey?: string;
};

export class OpenBot extends Reader {
  readonly #base: string;

  constructor(
    baseUrl: string,
    private readonly key: string,
    organization = "default",
    private readonly timeout = 20_000,
  ) {
    super(baseUrl, key, organization, timeout);
    this.#base = `${baseUrl.replace(/\/+$/, "")}/api/v2/organizations/${encodeURIComponent(organization)}`;
  }

  async #fetch(
    operation: string,
    method: "GET" | "POST" | "PATCH",
    path: string,
    options: CallOptions = {},
  ): Promise<Response> {
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(options.query ?? {}))
      if (v !== undefined) url.searchParams.set(k, v);
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${this.key}`,
        accept: "application/json",
        ...(options.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
        ...(options.idempotencyKey
          ? { "idempotency-key": options.idempotencyKey }
          : {}),
      },
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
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
    return res;
  }

  async #call<S extends z.ZodType>(
    operation: string,
    method: "GET" | "POST" | "PATCH",
    path: string,
    schema: S,
    options: CallOptions = {},
  ): Promise<z.infer<S>> {
    const res = await this.#fetch(operation, method, path, options);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `${operation} answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  async #pages<T, S extends z.ZodType>(
    operation: string,
    path: string,
    query: Record<string, string>,
    schema: S,
    pick: (page: z.infer<S>) => { items: T[]; next: string | null },
  ): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#call(operation, "GET", path, schema, {
        query: { ...query, cursor },
      });
      const { items: got, next } = pick(page);
      items.push(...got);
      if (!next) return items;
      cursor = next;
    }
    throw new Error(`${operation} has more than ${MAX_PAGES} pages`);
  }

  /** OpenBot's own clock, from its Date header, so Bots' times aren't compared with ours. */
  async serverNow(): Promise<Date> {
    const res = await this.#fetch("listBots", "GET", "/bots", {
      query: { limit: "1" },
    });
    await res.body?.cancel();
    const date = new Date(res.headers.get("date") ?? "");
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }

  /**
   * Whether anything starts the Bot on its own already, set up by anyone. Bot Admin's list holds
   * every routine, goal, check-in, goal trigger and event wake-up of the Bot, whoever set it up.
   * Where Bot Admin isn't offered, the person's own routines, goals and check-ins are read (goal
   * triggers belong to goals and event wake-ups to check-ins), every page, each checked by its Bot.
   */
  async hasStandingWork(botId: string): Promise<boolean> {
    try {
      const all = await this.#call(
        "listBotRoutinesAndTriggers",
        "GET",
        `/bots/${encodeURIComponent(botId)}/routines-and-triggers`,
        ListBotRoutinesAndTriggersResponse,
        { query: { limit: "1" } },
      );
      return all.items.length > 0;
    } catch (e) {
      if (!(e instanceof OpenBotError && e.status === 403)) throw e;
    }
    return (await this.#ownSetUp(botId)).length > 0;
  }

  /** The person's own routines, goals and check-ins of the Bot. */
  async #ownSetUp(
    botId: string,
  ): Promise<(SetUp & { conversationId: string | null })[]> {
    const [routines, goals, checkIns] = await Promise.all([
      this.#pages(
        "listRoutines",
        "/routines",
        { botId, limit: "100" },
        ListRoutinesResponse,
        (p) => ({ items: p.routines, next: p.nextCursor }),
      ),
      this.#pages(
        "listGoals",
        "/goals",
        { limit: "100" },
        ListGoalsResponse,
        (p) => ({ items: p.goals, next: p.nextCursor }),
      ),
      this.#pages(
        "listCheckIns",
        "/check-ins",
        { limit: "100" },
        ListCheckInsResponse,
        (p) => ({ items: p.checkIns, next: p.nextCursor }),
      ),
    ]);
    // A server from before listRoutines' botId answers every routine, so each is checked.
    return [
      ...routines
        .filter((r) => r.botId === botId)
        .map((r) => ({
          kind: "routine" as const,
          id: r.id,
          createdAt: r.createdAt,
          enabled: r.enabled,
          conversationId: r.conversation?.id ?? null,
        })),
      ...goals
        .filter((g) => g.botId === botId)
        .map((g) => ({
          kind: "goal" as const,
          id: g.id,
          createdAt: g.createdAt,
          enabled: g.status !== "paused" && g.status !== "completed",
          conversationId: g.conversationId,
        })),
      ...checkIns
        .filter((c) => c.botId === botId)
        .map((c) => ({
          kind: "check-in" as const,
          id: c.id,
          createdAt: c.createdAt,
          enabled: c.enabled,
          conversationId: c.conversationId,
        })),
    ];
  }

  /** What the person's routines, goals and check-ins of the Bot hold in one conversation. */
  async setUpIn(botId: string, conversationId: string): Promise<SetUp[]> {
    return (await this.#ownSetUp(botId))
      .filter((s) => s.conversationId === conversationId)
      .map(({ conversationId: _, ...s }) => s);
  }

  /** Switch one off. It keeps everything and can be switched back on from its page. */
  async pause(s: SetUp): Promise<void> {
    const key = `first-plan-pause-${tag(`${s.kind}:${s.id}`)}`;
    if (s.kind === "routine")
      await this.#call(
        "pauseRoutine",
        "POST",
        `/routines/${encodeURIComponent(s.id)}/pause`,
        PauseRoutineResponse,
        { idempotencyKey: key },
      );
    else if (s.kind === "goal")
      await this.#call(
        "pauseGoal",
        "POST",
        `/goals/${encodeURIComponent(s.id)}/pause`,
        PauseGoalResponse,
        { idempotencyKey: key },
      );
    else
      await this.#call(
        "updateCheckIn",
        "PATCH",
        `/check-ins/${encodeURIComponent(s.id)}`,
        UpdateCheckInResponse,
        { body: { enabled: false }, idempotencyKey: key },
      );
  }

  /**
   * A conversation of the person's with the Bot that nothing has been said in, if there is one: one
   * this worker made whose answer never came back, found again past the idempotency window.
   */
  async emptyConversation(botId: string): Promise<string | null> {
    const page = await this.#call(
      "listConversations",
      "GET",
      "/conversations",
      ListConversationsResponse,
      { query: { botId, limit: "50" } },
    );
    return (
      page.conversations.find(
        (c) =>
          c.lastMessageAt === null &&
          c.botIds.length === 1 &&
          c.botIds[0] === botId &&
          !c.task,
      )?.id ?? null
    );
  }

  /** A conversation of the person's with the Bot, made once for as long as the key is honoured. */
  async startConversation(botId: string): Promise<string> {
    const made = await this.#call(
      "createConversation",
      "POST",
      "/conversations",
      CreateConversationResponse,
      {
        body: { botIds: [botId] },
        idempotencyKey: `first-plan-conversation-${tag(botId)}`,
      },
    );
    return made.conversation.id;
  }

  /** The conversation's messages with the Bot, oldest first. */
  async #messages(conversationId: string, botId: string) {
    const page = await this.#call(
      "listConversationMessages",
      "GET",
      `/conversations/${encodeURIComponent(conversationId)}/messages`,
      ListConversationMessagesResponse,
      { query: { botId, limit: "200" } },
    );
    return [...page.messages].reverse();
  }

  /** Whether the planning message is in the conversation already. */
  async asked(conversationId: string, botId: string): Promise<boolean> {
    return (await this.#messages(conversationId, botId)).some(
      (m) => m.id === messageId(botId),
    );
  }

  /** When the person first answered the planning message, or null while they haven't. */
  async firstReply(
    conversationId: string,
    botId: string,
  ): Promise<Date | null> {
    const reply = (await this.#messages(conversationId, botId)).find(
      (m) => m.role === "person" && m.id !== messageId(botId),
    );
    return reply?.createdAt ? new Date(reply.createdAt) : null;
  }

  /** The person's message to the Bot. The same message id is the same message, however late. */
  async ask(conversationId: string, botId: string, text: string) {
    return this.#call(
      "sendConversationMessage",
      "POST",
      `/conversations/${encodeURIComponent(conversationId)}/messages`,
      SendConversationMessageResponse,
      {
        body: { id: messageId(botId), text, botId },
        idempotencyKey: `first-plan-message-${tag(botId)}`,
      },
    );
  }
}
