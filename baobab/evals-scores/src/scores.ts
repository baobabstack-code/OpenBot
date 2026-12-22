/**
 * Reads a Bot's grades from Langfuse's metrics API (v2), the scores its evaluators gave the runs
 * baobab/evals-sync sent, which are traces named for the Bot.
 *
 * Grades come in three kinds, each its own view: labels (scores-categorical, such as PASS and
 * FAIL, which the rubrics in baobab/evals-sync use), true or false (scores-boolean), and numbers
 * (scores-numeric).
 */

export type LangfuseConfig = {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  timeoutMs?: number;
};

export type Period = { from: Date; to: Date };

/** One evaluator's grades of one Bot over one period. */
export type Grade = {
  /** The evaluator's score name in Langfuse. */
  name: string;
  kind: "label" | "boolean" | "number";
  /** How many runs it graded. */
  graded: number;
  /** For labels: how many got each. */
  labels?: Record<string, number>;
  /** Share that passed (PASS, or true), 0 to 1. Absent for numbers, and for labels with no PASS or FAIL. */
  passRate?: number;
  /** For numbers: the average. */
  average?: number;
};

type Row = Record<string, unknown>;

async function query(
  config: LangfuseConfig,
  body: Record<string, unknown>,
): Promise<Row[]> {
  const url = new URL(
    `${config.baseUrl.replace(/\/+$/, "")}/api/public/v2/metrics`,
  );
  url.searchParams.set("query", JSON.stringify(body));
  const res = await fetch(url, {
    headers: {
      authorization: `Basic ${btoa(`${config.publicKey}:${config.secretKey}`)}`,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(config.timeoutMs ?? 20_000),
  });
  if (!res.ok)
    throw new Error(
      `Langfuse answered ${res.status} for ${body.view}: ${(await res.text()).slice(0, 200)}`,
    );
  const json = (await res.json()) as { data?: Row[] };
  return Array.isArray(json.data) ? json.data : [];
}

const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0));

/** Every evaluator's grades of `bot` (its trace name) in `period`, by score name. */
export async function grades(
  config: LangfuseConfig,
  bot: string,
  period: Period,
): Promise<Grade[]> {
  const common = {
    filters: [
      { column: "traceName", operator: "=", value: bot, type: "string" },
    ],
    fromTimestamp: period.from.toISOString(),
    toTimestamp: period.to.toISOString(),
    config: { row_limit: 1000 },
  };
  const [labels, booleans, numbers] = await Promise.all([
    query(config, {
      ...common,
      view: "scores-categorical",
      dimensions: [{ field: "name" }, { field: "stringValue" }],
      metrics: [{ measure: "count", aggregation: "count" }],
    }),
    query(config, {
      ...common,
      view: "scores-boolean",
      dimensions: [{ field: "name" }],
      metrics: [
        { measure: "count", aggregation: "count" },
        { measure: "value", aggregation: "avg" },
      ],
    }),
    query(config, {
      ...common,
      view: "scores-numeric",
      dimensions: [{ field: "name" }, { field: "dataType" }],
      metrics: [
        { measure: "count", aggregation: "count" },
        { measure: "value", aggregation: "avg" },
      ],
    }),
  ]);

  const out = new Map<string, Grade>();
  for (const row of labels) {
    const name = String(row.name);
    const grade = out.get(name) ?? {
      name,
      kind: "label" as const,
      graded: 0,
      labels: {},
    };
    const count = num(row.count_count);
    const label = String(row.stringValue);
    grade.labels = { ...grade.labels, [label]: count };
    grade.graded += count;
    out.set(name, grade);
  }
  for (const grade of out.values()) {
    const passed = grade.labels?.PASS ?? grade.labels?.pass ?? 0;
    const failed = grade.labels?.FAIL ?? grade.labels?.fail ?? 0;
    if (passed + failed > 0) grade.passRate = passed / (passed + failed);
  }
  for (const row of booleans)
    out.set(String(row.name), {
      name: String(row.name),
      kind: "boolean",
      graded: num(row.count_count),
      passRate: num(row.avg_value),
    });
  // scores-numeric holds boolean scores too; those are read from scores-boolean above.
  for (const row of numbers)
    if (row.dataType !== "BOOLEAN")
      out.set(String(row.name), {
        name: String(row.name),
        kind: "number",
        graded: num(row.count_count),
        average: num(row.avg_value),
      });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
