import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { scoresEndpoint } from "../src/server";

// The tool end to end, as OpenBot reaches it: a real MCP client over HTTP, with the key OpenBot
// stores for the server, calls get_bot_scores; the server reads a fake Langfuse that answers the
// v2 metrics API from stored scores the way Langfuse does (Basic auth, a `query` JSON with view,
// metrics, timestamps and filters; rows keyed by dimension and `${aggregation}_${measure}`; high-
// cardinality dimensions refused).

const KEY = "evals-scores-test-key-0123456789";
const NOW = new Date("2026-12-22T12:00:00Z");
const DAY = 24 * 3600 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

type Score = {
  traceName: string;
  name: string;
  dataType: "CATEGORICAL" | "BOOLEAN" | "NUMERIC";
  stringValue?: string;
  value?: number;
  timestamp: Date;
};
const scores: Score[] = [];
const label = (bot: string, value: string, daysAgo: number) =>
  scores.push({
    traceName: bot,
    name: "rubric",
    dataType: "CATEGORICAL",
    stringValue: value,
    timestamp: ago(daysAgo),
  });
// This week: 9 of 10 pass. The week before: 4 of 8.
for (let i = 0; i < 9; i++) label("Estimator", "PASS", 1 + i * 0.5);
label("Estimator", "FAIL", 2);
for (let i = 0; i < 4; i++) label("Estimator", "PASS", 8 + i);
for (let i = 0; i < 4; i++) label("Estimator", "FAIL", 9 + i);
// Another Bot's grades never count for the Estimator.
for (let i = 0; i < 5; i++) label("Lead Finder", "FAIL", 1);
scores.push(
  {
    traceName: "Estimator",
    name: "sent-unasked",
    dataType: "BOOLEAN",
    value: 1,
    timestamp: ago(1),
  },
  {
    traceName: "Estimator",
    name: "sent-unasked",
    dataType: "BOOLEAN",
    value: 0,
    timestamp: ago(2),
  },
  {
    traceName: "Estimator",
    name: "helpfulness",
    dataType: "NUMERIC",
    value: 4,
    timestamp: ago(1),
  },
  {
    traceName: "Estimator",
    name: "helpfulness",
    dataType: "NUMERIC",
    value: 3,
    timestamp: ago(3),
  },
);

const VIEWS: Record<string, Score["dataType"][]> = {
  "scores-categorical": ["CATEGORICAL"],
  "scores-boolean": ["BOOLEAN"],
  "scores-numeric": ["NUMERIC", "BOOLEAN"],
};
const HIGH_CARDINALITY = [
  "id",
  "traceId",
  "userId",
  "sessionId",
  "observationId",
];

function metrics(url: URL): Response {
  const q = JSON.parse(url.searchParams.get("query") ?? "null");
  const types = VIEWS[q?.view];
  if (!types || !q.metrics?.length || !q.fromTimestamp || !q.toTimestamp)
    return new Response("invalid query", { status: 400 });
  const from = new Date(q.fromTimestamp);
  const to = new Date(q.toTimestamp);
  if (!(to > from))
    return new Response("toTimestamp must be after fromTimestamp", {
      status: 400,
    });
  const dims: string[] = (q.dimensions ?? []).map(
    (d: { field: string }) => d.field,
  );
  if (dims.some((d) => HIGH_CARDINALITY.includes(d)))
    return new Response("high cardinality dimension", { status: 400 });

  const rows = scores.filter(
    (s) =>
      types.includes(s.dataType) &&
      s.timestamp >= from &&
      s.timestamp < to &&
      (q.filters ?? []).every(
        (f: { column: string; operator: string; value: unknown }) =>
          f.operator === "=" &&
          (s as Record<string, unknown>)[f.column] === f.value,
      ),
  );
  const groups = new Map<string, Score[]>();
  for (const s of rows) {
    const k = JSON.stringify(
      dims.map((d) => (s as Record<string, unknown>)[d]),
    );
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const data = [...groups.entries()].map(([k, group]) => {
    const row: Record<string, unknown> = {};
    JSON.parse(k).forEach((v: unknown, i: number) => {
      row[dims[i] as string] = v;
    });
    for (const m of q.metrics as { measure: string; aggregation: string }[]) {
      const values = group.map((s) => s.value ?? 0);
      row[`${m.aggregation}_${m.measure}`] =
        m.aggregation === "count"
          ? group.length
          : values.reduce((a, b) => a + b, 0) / values.length;
    }
    return row;
  });
  return Response.json({ data });
}

let langfuse: ReturnType<typeof Bun.serve>;
let mcp: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  langfuse = Bun.serve({
    port: 0,
    fetch(req) {
      if (
        req.headers.get("authorization") !==
        `Basic ${btoa("pk-lf-test:sk-lf-test")}`
      )
        return new Response("unauthorized", { status: 401 });
      const url = new URL(req.url);
      if (req.method === "GET" && url.pathname === "/api/public/v2/metrics")
        return metrics(url);
      return new Response("not found", { status: 404 });
    },
  });
  const endpoint = scoresEndpoint(
    {
      baseUrl: `http://127.0.0.1:${langfuse.port}`,
      publicKey: "pk-lf-test",
      secretKey: "sk-lf-test",
    },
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
  content: { type: string; text: string }[];
  structuredContent?: { grades: Record<string, unknown>[] };
};

test("a Bot asking how it is scoring gets each rubric's pass rate, how many were graded, and the change from the week before", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  const tool = tools.find((t) => t.name === "get_bot_scores");
  expect(tool?.annotations?.readOnlyHint).toBe(true);

  const result = (await client.callTool({
    name: "get_bot_scores",
    arguments: { bot: "Estimator" },
  })) as Result;
  const text = result.content[0]?.text ?? "";
  expect(text).toContain(
    "rubric: 90% passed (9 of 10 graded), up 40 points from 50% the period before",
  );
  expect(text).toContain("sent-unasked: 50% passed (1 of 2 graded)");
  expect(text).toContain("helpfulness: average 3.50 over 2 graded");

  const rubric = result.structuredContent?.grades.find(
    (g) => g.name === "rubric",
  );
  expect(rubric).toMatchObject({
    kind: "label",
    graded: 10,
    passRate: 0.9,
    labels: { PASS: 9, FAIL: 1 },
    before: { graded: 8, passRate: 0.5 },
  });
  await client.close();
});

test("a Bot nothing has graded is told why, rather than given a score", async () => {
  const client = await connect();
  const result = (await client.callTool({
    name: "get_bot_scores",
    arguments: { bot: "Web Editor", days: 30 },
  })) as Result;
  expect(result.structuredContent?.grades).toEqual([]);
  expect(result.content[0]?.text).toContain(
    "Nothing Web Editor did in the last 30 days has been graded",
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
