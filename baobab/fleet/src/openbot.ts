/**
 * Reads what the fleet page needs from OpenBot's public API, as the person whose API key it holds:
 * their Bots, each Bot's usage, the approvals waiting on them, and what their Chief of Staff sees
 * stalled or failed.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml.
 */
import type { z } from "zod";
import { ListApprovalsResponse } from "../../../app/src/lib/api/generated/approvals/approvals.zod";
import { GetBotUsageResponse } from "../../../app/src/lib/api/generated/bot-admin-usage/bot-admin-usage.zod";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import { ListChiefOfStaffInFlightResponse } from "../../../app/src/lib/api/generated/chief-of-staff/chief-of-staff.zod";

export type Bot = z.infer<typeof ListBotsResponse>["bots"][number];
export type Usage = z.infer<typeof GetBotUsageResponse>;
export type Approval = z.infer<
  typeof ListApprovalsResponse
>["approvals"][number];
export type Fact = z.infer<
  typeof ListChiefOfStaffInFlightResponse
>["facts"][number];

export class OpenBotError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
    readonly code: string | undefined,
    body: string,
  ) {
    super(
      `${operation} answered ${status}${code ? ` ${code}` : ""}: ${body.slice(0, 200)}`,
    );
  }
}

/** Most pages one list is read to. Past it the page says the list is cut short. */
const MAX_PAGES = 20;

export class OpenBot {
  readonly #base: string;

  constructor(
    baseUrl: string,
    private readonly apiKey: string,
    organization = "default",
    private readonly timeoutMs = 20_000,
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
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const body = await res.text();
      let code: string | undefined;
      try {
        code = JSON.parse(body).code;
      } catch {}
      throw new OpenBotError(operation, res.status, code, body);
    }
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `${operation} answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  async #all<T, S extends z.ZodType>(
    operation: string,
    path: string,
    schema: S,
    pick: (page: z.infer<S>) => { items: T[]; next: string | null },
  ): Promise<{ items: T[]; complete: boolean }> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const page = await this.#get(
        operation,
        path,
        { limit: "100", cursor },
        schema,
      );
      const { items: got, next } = pick(page);
      items.push(...got);
      if (!next) return { items, complete: true };
      cursor = next;
    }
    return { items, complete: false };
  }

  /** The Bots the key's person owns. */
  async myBots(): Promise<Bot[]> {
    const { items } = await this.#all(
      "listBots",
      "/bots",
      ListBotsResponse,
      (p) => ({
        items: p.bots,
        next: p.nextCursor,
      }),
    );
    return items.filter((b) => b.mine);
  }

  /**
   * One Bot's usage over the last `days`, or why it can't be read: Bot Admin isn't offered to the
   * organization (BOT_ADMIN_OFF), or the key may not read it (PERMISSION_DENIED).
   */
  async usage(
    botId: string,
    days: 7 | 30 | 90,
  ): Promise<{ usage: Usage } | { unavailable: string }> {
    try {
      return {
        usage: await this.#get(
          "getBotUsage",
          `/bots/${encodeURIComponent(botId)}/usage`,
          { days: String(days) },
          GetBotUsageResponse,
        ),
      };
    } catch (e) {
      if (e instanceof OpenBotError && e.status === 403)
        return { unavailable: e.code ?? "PERMISSION_DENIED" };
      throw e;
    }
  }

  /** The approvals still waiting on the key's person. */
  async waitingApprovals(): Promise<{ items: Approval[]; complete: boolean }> {
    const all = await this.#all(
      "listApprovals",
      "/people/me/approvals",
      ListApprovalsResponse,
      (p) => ({ items: p.approvals, next: p.nextCursor }),
    );
    return { ...all, items: all.items.filter((a) => a.status === "pending") };
  }

  /** What the person's Chief of Staff sees in flight: failed, stalled and waiting work. */
  async inFlight(): Promise<{ items: Fact[]; complete: boolean }> {
    return this.#all(
      "listChiefOfStaffInFlight",
      "/people/me/chief-of-staff/in-flight",
      ListChiefOfStaffInFlightResponse,
      (p) => ({ items: p.facts, next: p.nextCursor }),
    );
  }
}
