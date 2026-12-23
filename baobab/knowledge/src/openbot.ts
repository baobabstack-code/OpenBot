/**
 * What the knowledge page reads and changes in OpenBot, as the person whose API key it holds: their
 * memories (what their Bots recall about them and their work), the skills they can see (how jobs are
 * done), and the names of their Bots.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml. Every write
 * carries an Idempotency-Key.
 */
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import {
  ListMemoriesResponse,
  UpdateMemoryResponse,
} from "../../../app/src/lib/api/generated/memory/memory.zod";
import { ListSkillsResponse } from "../../../app/src/lib/api/generated/skills/skills.zod";
import { OpenBotError, OpenBot as Reader } from "../../fleet/src/openbot";

export { OpenBotError };

export type Memory = z.infer<typeof ListMemoriesResponse>["memories"][number];
export type Skill = z.infer<typeof ListSkillsResponse>["skills"][number];

const MAX_PAGES = 50;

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

  async #send(
    operation: string,
    method: "GET" | "PATCH" | "DELETE",
    path: string,
    options: {
      query?: Record<string, string | undefined>;
      body?: unknown;
    } = {},
  ): Promise<Response> {
    const url = new URL(this.#base + path);
    for (const [k, v] of Object.entries(options.query ?? {}))
      if (v !== undefined && v !== "") url.searchParams.set(k, v);
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${this.key}`,
        accept: "application/json",
        ...(method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
        ...(options.body !== undefined
          ? { "content-type": "application/json" }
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

  async #read<S extends z.ZodType>(
    operation: string,
    path: string,
    schema: S,
    query: Record<string, string | undefined>,
  ): Promise<z.infer<S>> {
    const res = await this.#send(operation, "GET", path, { query });
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `${operation} answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  /** Every memory of the person's, paused ones included, most recently changed first. */
  async memories(
    search?: string,
  ): Promise<{ items: Memory[]; complete: boolean }> {
    const items: Memory[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#read(
        "listMemories",
        "/people/me/memories",
        ListMemoriesResponse,
        { search: search?.trim() || undefined, limit: "100", cursor },
      );
      items.push(...page.memories);
      if (!page.nextCursor) return { items, complete: true };
      cursor = page.nextCursor;
    }
    return { items, complete: false };
  }

  /** Every skill the person can see: theirs, their teams', and the organization's. */
  async skills(): Promise<{ items: Skill[]; complete: boolean }> {
    const items: Skill[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await this.#read(
        "listSkills",
        "/skills",
        ListSkillsResponse,
        {
          limit: "100",
          cursor,
        },
      );
      items.push(...page.skills);
      if (!page.nextCursor) return { items, complete: true };
      cursor = page.nextCursor;
    }
    return { items, complete: false };
  }

  /** Change a memory: its words, paused or not, or accept one a Bot formed or a source read in. */
  async updateMemory(
    id: string,
    change: {
      content?: string;
      enabled?: boolean;
      reviewState?: "confirmed" | "edited";
    },
  ): Promise<Memory> {
    const res = await this.#send(
      "updateMemory",
      "PATCH",
      `/people/me/memories/${encodeURIComponent(id)}`,
      { body: change },
    );
    const parsed = UpdateMemoryResponse.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `updateMemory answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  /** Forget a memory: no Bot recalls it again. */
  async forgetMemory(id: string): Promise<void> {
    const res = await this.#send(
      "deleteMemory",
      "DELETE",
      `/people/me/memories/${encodeURIComponent(id)}`,
    );
    await res.body?.cancel();
  }
}
