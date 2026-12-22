import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { parseBots, scoresEndpoint } from "../src/server";

// The tool end to end, as OpenBot reaches it: a real MCP client over HTTP, with the key OpenBot
// stores for the server, calls get_bot_scores; the server reads a fake Langfuse that answers the
// two endpoints it uses as Langfuse documents them:
//  - GET /api/public/v2/observations: Basic auth, `filter` JSON (tags arrayOptions, startTime
//    datetime), `environment`, `limit` at most 1000, cursor paging in `meta.cursor`, where a page
//    may hold fewer than `limit` items while a cursor is present.
//  - GET /api/public/v3/scores: `traceId` comma separated (OR), `environment`, `fields=subject`,
//    `limit` at most 100, cursor paging; each score with its subject (trace or observation).
// Pages here are 3 items long, so every read has to page.

const KEY = "evals-scores-test-key-0123456789";
const NOW = new Date("2026-12-22T12:00:00Z");
const DAY = 24 * 3600 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const PAGE = 3;

type Obs = {
  id: string;
  traceId: string;
  tags: string[];
  startTime: Date;
  environment: string;
};
type Score = {
  id: string;
  traceId: string;
  name: string;
  dataType: "CATEGORICAL" | "BOOLEAN" | "NUMERIC";
  value: string | boolean | number;
  timestamp: Date;
  environment: string;
  onObservation?: boolean;
};
const observations: Obs[] = [];
const scores: Score[] = [];
let n = 0;

/** A run of a Bot (by tag), and the grades given it. */
function run(
  tag: string,
  daysAgo: number,
  grades: Omit<Score, "id" | "traceId" | "timestamp" | "environment">[],
  environment = "default",
) {
  const traceId = `t${++n}`;
  observations.push({
    id: `o${n}`,
    traceId,
    tags: [tag],
    startTime: ago(daysAgo),
    environment,
  });
  for (const [i, g] of grades.entries())
    scores.push({
      id: `s${n}-${i}`,
      traceId,
      timestamp: new Date(ago(daysAgo).getTime() + (i + 1) * 60_000),
      environment,
      ...g,
    });
}
const pass = {
  name: "rubric",
  dataType: "CATEGORICAL" as const,
  value: "PASS",
};
const fail = {
  name: "rubric",
  dataType: "CATEGORICAL" as const,
  value: "FAIL",
};

// This week, the Estimator: 8 runs that pass, 1 that fails, 1 the rubric couldn't judge (N/A).
for (let i = 0; i < 8; i++) run("bot:estimator", 1 + i * 0.5, [pass]);
run("bot:estimator", 2, [fail]);
run("bot:estimator", 2.5, [{ ...pass, value: "N/A" }]);
// An evaluator run again on one reply: FAIL first, then PASS. It counts once, as its latest: PASS.
run("bot:estimator", 3, [fail, { ...pass, onObservation: true }]);
// A true-or-false score with the same name as the rubric stays apart from it.
run("bot:estimator", 3.5, [
  { name: "rubric", dataType: "BOOLEAN", value: false },
]);
// The week before: 2 of 4 pass.
run("bot:estimator", 8, [pass]);
run("bot:estimator", 9, [pass]);
run("bot:estimator", 10, [fail]);
run("bot:estimator", 11, [fail]);
// None of these count for the Estimator: another environment, another Bot with the same name (its
// own id), and a Bot not on the server's list.
run("bot:estimator", 1, [fail, fail], "staging");
run("bot:estimator-2", 1, [fail]);
run("bot:lead-finder", 1, [fail]);

function page<T>(items: T[], cursor: string | null) {
  const start = cursor ? Number(atob(cursor)) : 0;
  const next = start + PAGE < items.length ? btoa(String(start + PAGE)) : null;
  return {
    data: items.slice(start, start + PAGE),
    meta: next ? { cursor: next } : {},
  };
}

function langfuseFetch(req: Request): Response {
  if (
    req.headers.get("authorization") !==
    `Basic ${btoa("pk-lf-test:sk-lf-test")}`
  )
    return new Response("unauthorized", { status: 401 });
  const url = new URL(req.url);
  const q = url.searchParams;
  if (url.pathname === "/api/public/v2/observations") {
    if (Number(q.get("limit") ?? 50) > 1000)
      return new Response("limit", { status: 400 });
    const filters = JSON.parse(q.get("filter") ?? "[]") as {
      type: string;
      column: string;
      operator: string;
      value: unknown;
    }[];
    const envs = q.getAll("environment");
    const items = observations.filter(
      (o) =>
        (!envs.length || envs.includes(o.environment)) &&
        filters.every((f) => {
          if (f.column === "tags" && f.operator === "any of")
            return (f.value as string[]).some((t) => o.tags.includes(t));
          if (f.column === "startTime") {
            const v = new Date(f.value as string);
            if (f.operator === ">=") return o.startTime >= v;
            if (f.operator === "<") return o.startTime < v;
          }
          throw new Error(`fake doesn't know filter ${JSON.stringify(f)}`);
        }),
    );
    return Response.json(
      page(
        items.map(({ id, traceId }) => ({ id, traceId })),
        q.get("cursor"),
      ),
    );
  }
  if (url.pathname === "/api/public/v3/scores") {
    if (Number(q.get("limit") ?? 50) > 100)
      return new Response("limit", { status: 400 });
    const traceIds = (q.get("traceId") ?? "").split(",").filter(Boolean);
    const envs = (q.get("environment") ?? "").split(",").filter(Boolean);
    const withSubject = (q.get("fields") ?? "").split(",").includes("subject");
    const items = scores
      .filter(
        (s) =>
          (!traceIds.length || traceIds.includes(s.traceId)) &&
          (!envs.length || envs.includes(s.environment)),
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
        dataType: s.dataType,
        value: s.value,
        timestamp: s.timestamp.toISOString(),
        environment: s.environment,
        ...(withSubject
          ? {
              subject: s.onObservation
                ? {
                    kind: "observation",
                    id: `o-${s.traceId}`,
                    traceId: s.traceId,
                  }
                : { kind: "trace", id: s.traceId },
            }
          : {}),
      }));
    return Response.json(page(items, q.get("cursor")));
  }
  return new Response("not found", { status: 404 });
}

let langfuse: ReturnType<typeof Bun.serve>;
let mcp: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  langfuse = Bun.serve({ port: 0, fetch: langfuseFetch });
  const endpoint = scoresEndpoint(
    {
      baseUrl: `http://127.0.0.1:${langfuse.port}`,
      publicKey: "pk-lf-test",
      secretKey: "sk-lf-test",
    },
    parseBots("estimator=Estimator, web-editor=Web Editor"),
    KEY,
    () => NOW,
  );
  mcp = Bun.serve({ port: 0, fetch: endpoint });
});

afterAll(() => {
  langfuse.stop(true);
  mcp.stop(true);
});

async function connect(key = KEY) {
  const client = new Client({ name: "openbot-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${mcp.port}/`),
      {
        requestInit: { headers: { authorization: `Bearer ${key}` } },
      },
    ),
  );
  return client;
}

type Result = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: {
    runs: number;
    complete: boolean;
    grades: Record<string, unknown>[];
  };
};
const call = async (client: Client, args: Record<string, unknown>) =>
  (await client.callTool({
    name: "get_bot_scores",
    arguments: args,
  })) as Result;

test("a Bot asking how it is scoring gets each rubric's pass rate from each run's latest grade, against the week before", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  expect(
    tools.find((t) => t.name === "get_bot_scores")?.annotations?.readOnlyHint,
  ).toBe(true);

  // Asked by name, in any case.
  const result = await call(client, { bot: "estimator" });
  const text = result.content[0]?.text ?? "";
  expect(text).toContain("Estimator, the last 7 days (12 runs):");
  // 8 PASS, the rerun's latest PASS, 1 FAIL; the N/A is neither.
  expect(text).toContain(
    "rubric: 90% passed (9 of 10), and 1 graded neither (N/A 1); up 40 points from 50% the period before.",
  );
  expect(text).toContain(
    "rubric (true or false): 0% passed (0 of 1); nothing graded the period before.",
  );

  const label = result.structuredContent?.grades.find(
    (g) => g.kind === "label",
  );
  expect(label).toMatchObject({
    graded: 11,
    passed: 9,
    failed: 1,
    passRate: 0.9,
    labels: { PASS: 9, FAIL: 1, "N/A": 1 },
    before: { graded: 4, passed: 2, passRate: 0.5 },
  });
  expect(result.structuredContent?.complete).toBe(true);
  await client.close();
});

test("a Bot not on the server's list is refused, whatever name it is asked by", async () => {
  const client = await connect();
  for (const bot of ["Lead Finder", "lead-finder", "estimator-2"]) {
    const result = await call(client, { bot });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(result.content[0]?.text).toContain(
      "answers only for: Estimator, Web Editor",
    );
  }
  await client.close();
});

test("a Bot with nothing graded is told why, rather than given a score", async () => {
  const client = await connect();
  const result = await call(client, { bot: "Web Editor", days: 30 });
  expect(result.structuredContent?.grades).toEqual([]);
  expect(result.structuredContent?.runs).toBe(0);
  expect(result.content[0]?.text).toContain(
    "Nothing Web Editor did in the last 30 days has reached Langfuse",
  );
  await client.close();
});

test("without its key the server answers 401, so OpenBot asks for the key", async () => {
  const res = await fetch(`http://127.0.0.1:${mcp.port}/`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toBeNull();
  await expect(connect("wrong-key")).rejects.toThrow();
});
