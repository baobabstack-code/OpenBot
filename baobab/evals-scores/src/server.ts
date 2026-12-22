/**
 * The MCP server a Bot asks "how am I scoring?". One tool, get_bot_scores, read-only: a Bot's
 * grades from Langfuse over the last few days, against the same span before.
 *
 * It answers only for the Bots it is configured with, by their stable OpenBot id, so a Bot given
 * the tool can't read the grades of a Bot that isn't on its list, whatever name it asks with.
 *
 * OpenBot adds it with "Add custom MCP" and gives its tool to Bots like any app's, so a Bot
 * connected over AG-UI gets it exactly as a built-in one does. It answers 401 without its key, which
 * is how OpenBot knows to ask the admin for one.
 */
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { type Grade, grades, type LangfuseConfig } from "./scores";

const DAY = 24 * 3600 * 1000;

const pct = (r: number) => `${Math.round(r * 100)}%`;

const kindLabel = (g: Grade) =>
  g.kind === "label"
    ? ""
    : g.kind === "boolean"
      ? " (true or false)"
      : " (score)";

function line(now: Grade, before: Grade | undefined): string {
  let text = `${now.name}${kindLabel(now)}: `;
  if (now.passRate !== undefined) {
    const decided = (now.passed ?? 0) + (now.failed ?? 0);
    text += `${pct(now.passRate)} passed (${now.passed} of ${decided})`;
    const other = now.graded - decided;
    if (other > 0) {
      const labels = Object.entries(now.labels ?? {})
        .filter(([k]) => !["PASS", "FAIL"].includes(k.toUpperCase()))
        .map(([k, v]) => `${k} ${v}`)
        .join(", ");
      text += `, and ${other} graded neither (${labels})`;
    }
  } else if (now.average !== undefined) {
    text += `average ${now.average.toFixed(2)} over ${now.graded} graded`;
  } else {
    text += Object.entries(now.labels ?? {})
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
  }
  if (before?.passRate !== undefined && now.passRate !== undefined) {
    const change = Math.round((now.passRate - before.passRate) * 100);
    text += `; ${change === 0 ? "the same as" : change > 0 ? `up ${change} points from` : `down ${-change} points from`} ${pct(before.passRate)} the period before`;
  } else if (before?.average !== undefined && now.average !== undefined) {
    text += `; ${before.average.toFixed(2)} the period before`;
  } else if (!before) {
    text += "; nothing graded the period before";
  }
  return `${text}.`;
}

/** The Bots the server answers for: their OpenBot id → the name OpenBot shows. */
export type Bots = ReadonlyMap<string, string>;

/** `estimator=Estimator,lead-finder=Lead Finder` → a map of id to name. */
export function parseBots(spec: string): Bots {
  const bots = new Map<string, string>();
  for (const part of spec.split(",")) {
    const [id, name] = part.split("=").map((s) => s.trim());
    if (!id) continue;
    bots.set(id, name || id);
  }
  return bots;
}

function resolve(bots: Bots, asked: string): [string, string] | undefined {
  const wanted = asked.trim().toLowerCase();
  for (const [id, name] of bots)
    if (id.toLowerCase() === wanted || name.toLowerCase() === wanted)
      return [id, name];
  return undefined;
}

export function scoresServer(
  config: LangfuseConfig,
  bots: Bots,
  now = () => new Date(),
) {
  return () => {
    const server = new McpServer({
      name: "baobab-evals-scores",
      version: "0.1.0",
    });
    server.registerTool(
      "get_bot_scores",
      {
        title: "How a Bot is scoring",
        description: `How a Bot's recent work has been graded against its rubrics: for each rubric, the share of its replies that passed, how many were graded, and the change from the period before. Use it when someone asks how a Bot is doing, scoring or performing, or before changing a Bot's instructions. It answers for these Bots only: ${[...bots.values()].join(", ")}. To ask about yourself, use your own name.`,
        inputSchema: z.object({
          bot: z
            .string()
            .min(1)
            .max(200)
            .describe(
              "The Bot's name as OpenBot shows it, such as Estimator, or its id.",
            ),
          days: z
            .number()
            .int()
            .min(1)
            .max(90)
            .default(7)
            .describe("How many days back to look. 7 unless asked otherwise."),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ bot, days }) => {
        const found = resolve(bots, bot);
        if (!found)
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `I can't report on ${bot}. This tool answers only for: ${[...bots.values()].join(", ")}.`,
              },
            ],
          };
        const [id, name] = found;
        const to = now();
        const from = new Date(to.getTime() - days * DAY);
        const earlier = new Date(from.getTime() - days * DAY);
        const [current, previous] = await Promise.all([
          grades(config, id, { from, to }),
          grades(config, id, { from: earlier, to: from }),
        ]);
        const before = new Map(
          previous.grades.map((g) => [`${g.kind}|${g.name}`, g]),
        );
        const partial = current.complete
          ? ""
          : `\nThis covers only part of ${name}'s ${current.runs} runs: there were more than one answer reads.`;
        const text = current.grades.length
          ? [
              `${name}, the last ${days} days (${current.runs} runs):`,
              ...current.grades.map(
                (g) => `- ${line(g, before.get(`${g.kind}|${g.name}`))}`,
              ),
            ].join("\n") + partial
          : current.runs
            ? `${name} did ${current.runs} runs in the last ${days} days, and none has been graded. Set up an evaluator for ${name} in Langfuse, or check that the one there is running.${partial}`
            : `Nothing ${name} did in the last ${days} days has reached Langfuse. Check that the evals worker is running and reads the conversations ${name} works in.`;
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            bot: { id, name },
            days,
            from: from.toISOString(),
            to: to.toISOString(),
            runs: current.runs,
            complete: current.complete,
            grades: current.grades.map((g) => ({
              ...g,
              before: before.get(`${g.kind}|${g.name}`) ?? null,
            })),
          },
        };
      },
    );
    return server;
  };
}

/** The HTTP endpoint: the MCP handler behind a bearer key. */
export function scoresEndpoint(
  config: LangfuseConfig,
  bots: Bots,
  key: string,
  now?: () => Date,
): (req: Request) => Promise<Response> {
  const handler = createMcpHandler(scoresServer(config, bots, now));
  return async (req) => {
    if (req.headers.get("authorization") !== `Bearer ${key}`)
      return new Response("A key is needed.", { status: 401 });
    return handler.fetch(req);
  };
}
