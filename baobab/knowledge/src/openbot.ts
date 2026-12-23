/**
 * What the knowledge page reads and changes in OpenBot, as the person whose API key it holds: their
 * memories (what their Bots recall about them and their work), the skills they can see (how jobs are
 * done), the names of the Bots they can see, and who they are.
 *
 * `me` is the API's own word for the caller in `personId` ("me for the caller, or a person's id").
 * Every answer is checked against the validators generated from api/openapi.yaml.
 */
import { createHash } from "node:crypto";
import type { z } from "zod";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  ListMemoriesResponse,
  UpdateMemoryResponse,
} from "../../../app/src/lib/api/generated/memory/memory.zod";
import { GetPersonResponse } from "../../../app/src/lib/api/generated/people/people.zod";
import { ListSkillsResponse } from "../../../app/src/lib/api/generated/skills/skills.zod";
import { OpenBotError } from "../../fleet/src/openbot";

export { OpenBotError };

export type Memory = z.infer<typeof ListMemoriesResponse>["memories"][number];
export type Skill = z.infer<typeof ListSkillsResponse>["skills"][number];
export type Me = { id: string; admin: boolean };

const MAX_PAGES = 50;

/** An Idempotency-Key from what identifies one write, bounded to the API's 128 characters. */
export const writeKey = (...parts: string[]) =>
  `knowledge-${createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 48)}`;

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

  async #send(
    operation: string,
    method: "GET" | "PATCH" | "DELETE",
    path: string,
    options: {
      query?: Record<string, string | undefined>;
      body?: unknown;
      idempotencyKey?: string;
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
        ...(options.idempotencyKey
          ? { "idempotency-key": options.idempotencyKey }
          : {}),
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
    query: Record<string, string | undefined> = {},
  ): Promise<z.infer<S>> {
    const res = await this.#send(operation, "GET", path, { query });
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `${operation} answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  /** Who the key's person is, and whether they're an administrator. */
  async me(): Promise<Me> {
    const { person } = await this.#read(
      "getPerson",
      "/people/me",
      GetPersonResponse,
    );
    return { id: person.id, admin: person.role === "admin" };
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

  /** One memory as it stands now, or null when it's gone. */
  async memory(id: string): Promise<Memory | null> {
    const { items } = await this.memories();
    return items.find((m) => m.id === id) ?? null;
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

  /**
   * The names of the Bots the person can see, shown and hidden: two list reads, never one per Bot.
   * What was read before a failure is kept, so a Bot whose name couldn't be read shows its id.
   */
  async botNames(): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const hidden of ["false", "true"]) {
      let cursor: string | undefined;
      try {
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

  /** Change a memory: its words, paused or not, or accept one a Bot formed or a source read in. */
  async updateMemory(
    id: string,
    change: {
      content?: string;
      enabled?: boolean;
      reviewState?: "confirmed" | "edited";
    },
    idempotencyKey: string,
  ): Promise<Memory> {
    const res = await this.#send(
      "updateMemory",
      "PATCH",
      `/people/me/memories/${encodeURIComponent(id)}`,
      { body: change, idempotencyKey },
    );
    const parsed = UpdateMemoryResponse.safeParse(await res.json());
    if (!parsed.success)
      throw new Error(
        `updateMemory answered outside the spec: ${parsed.error.message}`,
      );
    return parsed.data;
  }

  /** Forget a memory: no Bot recalls it again. One already gone is forgotten too. */
  async forgetMemory(id: string, idempotencyKey: string): Promise<void> {
    try {
      const res = await this.#send(
        "deleteMemory",
        "DELETE",
        `/people/me/memories/${encodeURIComponent(id)}`,
        { idempotencyKey },
      );
      await res.body?.cancel();
    } catch (e) {
      if (e instanceof OpenBotError && e.status === 404) return;
      throw e;
    }
  }
}
