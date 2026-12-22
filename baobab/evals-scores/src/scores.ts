/**
 * Reads a Bot's grades from Langfuse: the scores its evaluators gave the runs baobab/evals-sync
 * sent, which carry the tag `bot:<the Bot's id>`.
 *
 * Two reads, both paged to the end:
 *  1. Observations API v2: the Bot's runs in the period, by its tag (a stable id, so a renamed Bot
 *     keeps its history and two Bots with the same name stay apart) and environment.
 *  2. Scores API v3: every score on those runs' traces.
 *
 * Each run counts once per evaluator, with its latest grade, so an evaluator run again on the same
 * reply doesn't count it twice.
 */

export type LangfuseConfig = {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  /** Langfuse's environment the worker sends to. Langfuse calls an unnamed one "default". */
  environment?: string;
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
  /** For labels: how many runs got each. */
  labels?: Record<string, number>;
  /** Runs that passed (PASS, or true) and failed (FAIL, or false). Other labels are neither. */
  passed?: number;
  failed?: number;
  /** passed / (passed + failed), 0 to 1. Absent when nothing passed or failed. */
  passRate?: number;
  /** For numbers: the average. */
  average?: number;
};

/** Replies, each counted once whatever number of evaluators graded it. */
export type Replies = {
  /** Replies with at least one grade of any kind. */
  graded: number;
  /** Replies with a pass or fail: failed if any evaluator failed it, else passed. */
  passed: number;
  failed: number;
};

export type Grades = {
  grades: Grade[];
  replies: Replies;
  /** How many of the Bot's runs the period holds. */
  runs: number;
  /** False when there were more runs or scores than one answer reads; the figures then cover only part. */
  complete: boolean;
};

/** Most runs one answer reads, and pages of scores. Past these, the answer says it is partial. */
const MAX_RUNS = 5000;
const MAX_SCORE_PAGES = 200;
/** Trace ids per scores request, kept well inside an address's length. */
const TRACE_BATCH = 40;

type Score = {
  id: string;
  name: string;
  dataType: string;
  value: unknown;
  timestamp: string;
  subject?: { kind: string; id: string; traceId?: string | null };
};

async function get<T>(
  config: LangfuseConfig,
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const url = new URL(`${config.baseUrl.replace(/\/+$/, "")}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    headers: {
      authorization: `Basic ${btoa(`${config.publicKey}:${config.secretKey}`)}`,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(config.timeoutMs ?? 20_000),
  });
  if (!res.ok)
    throw new Error(
      `Langfuse answered ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`,
    );
  return (await res.json()) as T;
}

/** The trace ids of the Bot's runs in the period. */
async function runsOf(
  config: LangfuseConfig,
  botId: string,
  period: Period,
): Promise<{ traceIds: string[]; complete: boolean }> {
  const traceIds = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await get<{
      data: { traceId: string }[];
      meta: { cursor?: string | null };
    }>(config, "/api/public/v2/observations", {
      fields: "core",
      limit: "1000",
      environment: config.environment ?? "default",
      filter: JSON.stringify([
        {
          type: "arrayOptions",
          column: "tags",
          operator: "any of",
          value: [`bot:${botId}`],
        },
        {
          type: "datetime",
          column: "startTime",
          operator: ">=",
          value: period.from.toISOString(),
        },
        {
          type: "datetime",
          column: "startTime",
          operator: "<",
          value: period.to.toISOString(),
        },
      ]),
      ...(cursor ? { cursor } : {}),
    });
    for (const o of page.data) traceIds.add(o.traceId);
    if (traceIds.size >= MAX_RUNS)
      return { traceIds: [...traceIds].slice(0, MAX_RUNS), complete: false };
    cursor = page.meta.cursor ?? undefined;
  } while (cursor);
  return { traceIds: [...traceIds], complete: true };
}

/** Every score on the given traces, and whether all of them were read. */
async function scoresOn(
  config: LangfuseConfig,
  traceIds: string[],
): Promise<{ scores: Score[]; complete: boolean }> {
  const scores: Score[] = [];
  let pages = 0;
  for (let i = 0; i < traceIds.length; i += TRACE_BATCH) {
    let cursor: string | undefined;
    do {
      if (++pages > MAX_SCORE_PAGES) return { scores, complete: false };
      const page = await get<{
        data: Score[];
        meta: { cursor?: string | null };
      }>(config, "/api/public/v3/scores", {
        traceId: traceIds.slice(i, i + TRACE_BATCH).join(","),
        environment: config.environment ?? "default",
        fields: "subject",
        limit: "100",
        ...(cursor ? { cursor } : {}),
      });
      scores.push(...page.data);
      cursor = page.meta.cursor ?? undefined;
    } while (cursor);
  }
  return { scores, complete: true };
}

const traceOf = (s: Score) =>
  s.subject?.kind === "observation"
    ? (s.subject.traceId ?? null)
    : s.subject?.kind === "trace"
      ? s.subject.id
      : null;

const KIND: Record<string, Grade["kind"]> = {
  CATEGORICAL: "label",
  BOOLEAN: "boolean",
  NUMERIC: "number",
};

/** Every evaluator's grades of the Bot with this id in `period`. */
export async function grades(
  config: LangfuseConfig,
  botId: string,
  period: Period,
): Promise<Grades> {
  const runs = await runsOf(config, botId, period);
  const read = await scoresOn(config, runs.traceIds);

  // Each run once per evaluator: its latest grade.
  const latest = new Map<string, Score>();
  for (const s of read.scores) {
    const trace = traceOf(s);
    if (!trace || !KIND[s.dataType]) continue;
    const key = `${trace}|${s.dataType}|${s.name}`;
    const held = latest.get(key);
    if (!held || held.timestamp < s.timestamp) latest.set(key, s);
  }

  // Each reply once: failed if any evaluator failed it, passed if one passed it and none failed.
  const byReply = new Map<string, "passed" | "failed" | "neither">();
  for (const [key, s] of latest) {
    const trace = key.slice(0, key.indexOf("|"));
    const outcome =
      s.dataType === "BOOLEAN"
        ? s.value === true || s.value === 1 || s.value === "true"
          ? "passed"
          : "failed"
        : s.dataType === "CATEGORICAL" &&
            String(s.value).toUpperCase() === "PASS"
          ? "passed"
          : s.dataType === "CATEGORICAL" &&
              String(s.value).toUpperCase() === "FAIL"
            ? "failed"
            : "neither";
    const held = byReply.get(trace);
    if (held === "failed") continue;
    if (outcome === "failed" || held === undefined || held === "neither")
      byReply.set(trace, outcome === "neither" && held ? held : outcome);
  }
  const replies: Replies = { graded: byReply.size, passed: 0, failed: 0 };
  for (const o of byReply.values()) if (o !== "neither") replies[o]++;

  // Keyed by kind and name, so two kinds of score with one name stay apart.
  const out = new Map<string, Grade & { sum: number }>();
  for (const s of latest.values()) {
    const kind = KIND[s.dataType] as Grade["kind"];
    const key = `${kind}|${s.name}`;
    const g = out.get(key) ?? { name: s.name, kind, graded: 0, sum: 0 };
    g.graded++;
    if (kind === "label") {
      const label = String(s.value);
      g.labels = { ...g.labels, [label]: (g.labels?.[label] ?? 0) + 1 };
      if (label.toUpperCase() === "PASS") g.passed = (g.passed ?? 0) + 1;
      if (label.toUpperCase() === "FAIL") g.failed = (g.failed ?? 0) + 1;
    } else if (kind === "boolean") {
      const yes = s.value === true || s.value === 1 || s.value === "true";
      if (yes) g.passed = (g.passed ?? 0) + 1;
      else g.failed = (g.failed ?? 0) + 1;
    } else {
      g.sum += Number(s.value);
    }
    out.set(key, g);
  }

  const result: Grade[] = [];
  for (const { sum, ...g } of out.values()) {
    if (g.kind === "number") g.average = sum / g.graded;
    const decided = (g.passed ?? 0) + (g.failed ?? 0);
    if (g.kind !== "number" && decided > 0) {
      g.passed ??= 0;
      g.failed ??= 0;
      g.passRate = g.passed / decided;
    }
    result.push(g);
  }
  result.sort(
    (a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind),
  );
  return {
    grades: result,
    replies,
    runs: runs.traceIds.length,
    complete: runs.complete && read.complete,
  };
}
