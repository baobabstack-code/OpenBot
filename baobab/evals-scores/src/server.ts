/**
 * The MCP server a Bot asks "how am I scoring?". One tool, get_bot_scores, read-only: a Bot's
 * grades from Langfuse over the last few days, against the same span before.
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

function line(now: Grade, before: Grade | undefined): string {
  let text: string;
  if (now.passRate !== undefined) {
    const passed = Math.round(now.passRate * now.graded);
    text = `${now.name}: ${pct(now.passRate)} passed (${passed} of ${now.graded} graded)`;
  } else if (now.average !== undefined) {
    text = `${now.name}: average ${now.average.toFixed(2)} over ${now.graded} graded`;
  } else {
    const labels = Object.entries(now.labels ?? {})
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
    text = `${now.name}: ${labels}`;
  }
  if (before?.passRate !== undefined && now.passRate !== undefined) {
    const change = Math.round((now.passRate - before.passRate) * 100);
    text += `, ${change === 0 ? "the same as" : change > 0 ? `up ${change} points from` : `down ${-change} points from`} ${pct(before.passRate)} the period before`;
  } else if (before?.average !== undefined && now.average !== undefined) {
    text += `, against ${before.average.toFixed(2)} the period before`;
  } else if (!before) {
    text += ", with nothing graded the period before";
  }
  return `${text}.`;
}

export function scoresServer(config: LangfuseConfig, now = () => new Date()) {
  return () => {
    const server = new McpServer({
      name: "baobab-evals-scores",
      version: "0.1.0",
    });
    server.registerTool(
      "get_bot_scores",
      {
        title: "How a Bot is scoring",
        description:
          "How a Bot's recent work has been graded against its rubrics: for each rubric, the share of its replies that passed, how many were graded, and the change from the period before. Use it when someone asks how a Bot is doing, scoring or performing, or before changing a Bot's instructions. Name the Bot as OpenBot shows it, such as Estimator; to ask about yourself, use your own name.",
        inputSchema: z.object({
          bot: z
            .string()
            .min(1)
            .max(200)
            .describe("The Bot's name as OpenBot shows it, such as Estimator."),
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
        const to = now();
        const from = new Date(to.getTime() - days * DAY);
        const earlier = new Date(from.getTime() - days * DAY);
        const [current, previous] = await Promise.all([
          grades(config, bot, { from, to }),
          grades(config, bot, { from: earlier, to: from }),
        ]);
        const before = new Map(previous.map((g) => [g.name, g]));
        const text = current.length
          ? [
              `${bot}, the last ${days} days:`,
              ...current.map((g) => `- ${line(g, before.get(g.name))}`),
            ].join("\n")
          : `Nothing ${bot} did in the last ${days} days has been graded. Runs are graded in Langfuse once the evals worker has sent them and an evaluator is set up for this Bot's name; if ${bot} has been working, one of those two isn't running yet.`;
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            bot,
            days,
            from: from.toISOString(),
            to: to.toISOString(),
            grades: current.map((g) => ({
              ...g,
              before: before.get(g.name) ?? null,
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
  key: string,
  now?: () => Date,
): (req: Request) => Promise<Response> {
  const handler = createMcpHandler(scoresServer(config, now));
  return async (req) => {
    if (req.headers.get("authorization") !== `Bearer ${key}`)
      return new Response("A key is needed.", { status: 401 });
    return handler.fetch(req);
  };
}
