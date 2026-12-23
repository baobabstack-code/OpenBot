/**
 * What the first-plan worker reads and writes in OpenBot, as the person whose API key it holds.
 * Reading the Bots they own is baobab/fleet's (the owner now, hidden ones included); the rest is
 * here: whether a Bot has standing work yet, and the conversation and message that ask it to plan.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml. Every write
 * carries an Idempotency-Key derived from the Bot, so a retry is the same write, never a second.
 */
import type { z } from "zod";
import { ListCheckInsResponse } from "../../../app/src/lib/api/generated/check-ins/check-ins.zod";
import {
  CreateConversationResponse,
  SendConversationMessageResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";
import { ListRoutinesResponse } from "../../../app/src/lib/api/generated/routines/routines.zod";
import { OpenBot as Reader } from "../../fleet/src/openbot";

export { OpenBotError } from "../../fleet/src/openbot";

import { OpenBotError } from "../../fleet/src/openbot";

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

  async #call<S extends z.ZodType>(
    operation: string,
    method: "GET" | "POST",
    path: string,
    schema: S,
    options: {
      query?: Record<string, string | undefined>;
      body?: unknown;
      idempotencyKey?: string;
    } = {},
  ): Promise<z.infer<S>> {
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
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `${operation} answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  /** Whether the Bot already has standing work: a routine or goal run, or a proactive check. */
  async hasStandingWork(botId: string): Promise<boolean> {
    const routines = await this.#call(
      "listRoutines",
      "GET",
      "/routines",
      ListRoutinesResponse,
      { query: { botId, limit: "1" } },
    );
    // A server from before botId answers every routine, so each is checked.
    if (routines.routines.some((r) => r.botId === botId)) return true;
    let cursor: string | undefined;
    do {
      const page = await this.#call(
        "listCheckIns",
        "GET",
        "/check-ins",
        ListCheckInsResponse,
        { query: { limit: "100", cursor } },
      );
      if (page.checkIns.some((c) => c.botId === botId)) return true;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return false;
  }

  /** A conversation of the person's with the Bot, made once however often it is asked for. */
  async startConversation(botId: string): Promise<string> {
    const made = await this.#call(
      "createConversation",
      "POST",
      "/conversations",
      CreateConversationResponse,
      { body: { botIds: [botId] }, idempotencyKey: `first-plan:${botId}` },
    );
    return made.conversation.id;
  }

  /** The person's message to the Bot, sent once however often it is asked for. */
  async ask(conversationId: string, botId: string, text: string) {
    return this.#call(
      "sendConversationMessage",
      "POST",
      `/conversations/${encodeURIComponent(conversationId)}/messages`,
      SendConversationMessageResponse,
      {
        body: { id: `first-plan:${botId}`, text, botId },
        idempotencyKey: `first-plan-message:${botId}`,
      },
    );
  }
}
