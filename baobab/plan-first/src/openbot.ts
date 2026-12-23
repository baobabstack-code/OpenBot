/**
 * What the plan-first page reads and changes in OpenBot, as the person whose API key it holds: the
 * Bots they own (baobab/fleet's rule), the standing instructions each runs on, and their own
 * `/plan-first` skill.
 *
 * A Bot's standing instructions live in one of two places. Where Bot Admin is on and its
 * INSTRUCTIONS.md has been edited, the Bot follows that file. Otherwise it runs on its description
 * (or, for the starter Bot, its own instructions), and writing INSTRUCTIONS.md would switch it over,
 * so the switch writes where the Bot already reads.
 *
 * Every answer is checked against the validators generated from api/openapi.yaml.
 */
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import {
  GetBotDeterminedResponse,
  ReplaceBotInstructionsResponse,
} from "../../../app/src/lib/api/generated/bot-instructions-and-skills/bot-instructions-and-skills.zod";
import {
  GetBotResponse,
  UpdateBotResponse,
} from "../../../app/src/lib/api/generated/bots/bots.zod";
import { GetPersonResponse } from "../../../app/src/lib/api/generated/people/people.zod";
import {
  GetSkillResponse,
  ReplaceSkillResponse,
} from "../../../app/src/lib/api/generated/skills/skills.zod";
import { OpenBotError, OpenBot as Reader } from "../../fleet/src/openbot";

export { OpenBotError };

/** Where a Bot's standing instructions are, and what they say. */
export type Instructions = {
  where: "file" | "instructions" | "description";
  text: string;
  maxLength: number;
};

const DESCRIPTION_MAX = 5000;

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
    method: "GET" | "PUT" | "PATCH",
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<z.infer<S>> {
    const res = await fetch(this.#base + path, {
      method,
      headers: {
        authorization: `Bearer ${this.key}`,
        accept: "application/json",
        ...(method !== "GET"
          ? {
              "idempotency-key": randomUUID(),
              "content-type": "application/json",
            }
          : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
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
      "GET",
      "/people/me",
      GetPersonResponse,
    );
    return person.id;
  }

  /** Where the Bot's standing instructions are now, and what they say. */
  async instructions(botId: string): Promise<Instructions> {
    const id = encodeURIComponent(botId);
    try {
      const d = await this.#call(
        "getBotDetermined",
        "GET",
        `/bots/${id}/determined`,
        GetBotDeterminedResponse,
      );
      if (d.instructions.supported && d.instructions.edited)
        return {
          where: "file",
          text: d.instructions.text,
          maxLength: d.instructions.maxLength,
        };
    } catch (e) {
      // Bot Admin isn't on, or this key can't read the folder: the Bot reads its own fields.
      if (
        !(e instanceof OpenBotError && (e.status === 403 || e.status === 404))
      )
        throw e;
    }
    const { bot } = await this.#call(
      "getBot",
      "GET",
      `/bots/${id}`,
      GetBotResponse,
    );
    return bot.instructions !== undefined
      ? {
          where: "instructions",
          text: bot.instructions,
          maxLength: DESCRIPTION_MAX,
        }
      : {
          where: "description",
          text: bot.roleDescription,
          maxLength: DESCRIPTION_MAX,
        };
  }

  /** Write the Bot's standing instructions where it reads them. */
  async writeInstructions(
    botId: string,
    where: Instructions["where"],
    text: string,
  ): Promise<void> {
    const id = encodeURIComponent(botId);
    if (where === "file")
      await this.#call(
        "replaceBotInstructions",
        "PUT",
        `/bots/${id}/determined/instructions`,
        ReplaceBotInstructionsResponse,
        { text },
      );
    else
      await this.#call(
        "updateBot",
        "PATCH",
        `/bots/${id}`,
        UpdateBotResponse,
        where === "instructions"
          ? { instructions: text }
          : { roleDescription: text },
      );
  }

  /** The person's skill with this slug, or null when they have none. */
  async skill(slug: string) {
    try {
      return await this.#call(
        "getSkill",
        "GET",
        `/skills/${encodeURIComponent(slug)}`,
        GetSkillResponse,
      );
    } catch (e) {
      if (e instanceof OpenBotError && e.status === 404) return null;
      throw e;
    }
  }

  /** Write the person's own skill under its slug. */
  async writeSkill(skill: {
    slug: string;
    title: string;
    summary: string;
    instructions: string;
  }): Promise<void> {
    await this.#call(
      "replaceSkill",
      "PUT",
      `/skills/${encodeURIComponent(skill.slug)}`,
      ReplaceSkillResponse,
      {
        title: skill.title,
        summary: skill.summary,
        instructions: skill.instructions,
        tools: [],
      },
    );
  }
}
