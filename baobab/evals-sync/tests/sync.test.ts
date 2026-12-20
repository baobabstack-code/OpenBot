import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { ListBotsResponse } from "../../../app/src/lib/api/generated/bots/bots.zod";
import {
  ListConversationMessagesResponse,
  ListConversationsResponse,
} from "../../../app/src/lib/api/generated/conversations/conversations.zod";
import { LangfuseSink } from "../src/langfuse";
import { OpenBot } from "../src/openbot";
import { loadState, type State, saveState, syncOnce } from "../src/sync";

// The worker end to end, through the path it takes in production: OpenBot's REST API in, Langfuse's
// own SDK and OTLP exporter out. Both ends are local servers.
//
// OpenBot's answers are built from the examples in api/openapi.yaml and checked with the validators
// generated from it before they are sent, so the fake can't say anything the real server's spec
// doesn't. It keeps the spec's rules the worker depends on: a shared conversation is listed only to
// a request naming the shared-conversations capability, a shared conversation or group is read
// without botId (a botId is refused), and a one-Bot conversation with one.
//
// Langfuse's end receives what the real exporter sends (gzipped OTLP/JSON) and can be made to fail.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const examples = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;

const KEY = "obk_test_key";
const ANA = "usr_ana";
const BEN = "usr_ben";

type Fixture = {
  summary: Record<string, unknown>;
  transcript: Record<string, unknown>[];
};
let fixtures: Record<string, Fixture> = {};

const at = (s: number) =>
  new Date(Date.now() - 600_000 + s * 1000).toISOString();
const conv = (id: string, botIds: string[], shared = false) => ({
  ...examples.ConversationPageExample.value.conversations[0],
  id,
  botIds,
  lastMessageAt: at(500),
  ...(shared ? { shared: true } : {}),
});
let n = 0;
const msg = (
  role: string,
  text: string,
  extra: Record<string, unknown> = {},
) => ({
  ...examples.ConversationMessagePageExample.value.messages[0],
  id: `m${++n}`,
  role,
  text,
  status: "completed",
  personId: ANA,
  botId: role === "person" || role === "system" ? null : "estimator",
  createdAt: at(n),
  ...extra,
});

let openbot: ReturnType<typeof Bun.serve>;
let langfuse: ReturnType<typeof Bun.serve>;
/** Every span Langfuse was sent, accepted or not. */
let received: Record<string, unknown>[] = [];
let langfuseDown = false;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "evals-sync-"));
  openbot = Bun.serve({
    port: 0,
    fetch(req) {
      if (req.headers.get("authorization") !== `Bearer ${KEY}`)
        return new Response("unauthorized", { status: 401 });
      const capable = (req.headers.get("openbot-capabilities") ?? "")
        .split(" ")
        .includes("shared-conversations");
      const url = new URL(req.url);
      const base = "/api/v2/organizations/default";
      if (url.pathname === `${base}/bots`)
        return Response.json(
          ListBotsResponse.parse({
            ...examples.BotPageLast.value,
            bots: [
              {
                ...examples.BotPageLast.value.bots[0],
                id: "estimator",
                name: "Estimator",
              },
            ],
          }),
        );
      if (url.pathname === `${base}/conversations`)
        return Response.json(
          ListConversationsResponse.parse({
            conversations: Object.values(fixtures)
              .map((f) => f.summary)
              // Without the capability, a shared conversation with one Bot isn't listed.
              .filter(
                (c) =>
                  capable || !(c.shared && (c.botIds as string[]).length < 2),
              ),
            nextCursor: null,
          }),
        );
      const m = url.pathname.match(/\/conversations\/([^/]+)\/messages$/);
      const f = m && fixtures[m[1] as string];
      if (f) {
        const whole =
          f.summary.shared === true ||
          (f.summary.botIds as string[]).length > 1;
        const botId = url.searchParams.get("botId");
        if (whole ? botId : !botId)
          return new Response("botId", { status: 400 });
        return Response.json(
          ListConversationMessagesResponse.parse({
            messages: [...f.transcript].reverse(),
            nextCursor: null,
          }),
        );
      }
      return new Response("not found", { status: 404 });
    },
  });
  langfuse = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (
        req.method !== "POST" ||
        url.pathname !== "/api/public/otel/v1/traces"
      )
        return new Response("not found", { status: 404 });
      expect(req.headers.get("authorization")).toBe(
        `Basic ${btoa("pk-lf-test:sk-lf-test")}`,
      );
      const raw = new Uint8Array(await req.arrayBuffer());
      const body =
        req.headers.get("content-encoding") === "gzip"
          ? Bun.gunzipSync(raw)
          : raw;
      const spans: Record<string, unknown>[] = [];
      for (const rs of JSON.parse(new TextDecoder().decode(body))
        .resourceSpans ?? [])
        for (const ss of rs.scopeSpans ?? []) spans.push(...(ss.spans ?? []));
      if (langfuseDown) return new Response("down", { status: 400 });
      received.push(...spans);
      return Response.json({});
    },
  });
});

afterAll(async () => {
  openbot.stop(true);
  langfuse.stop(true);
  await rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  fixtures = {};
  received = [];
  langfuseDown = false;
});

type Attr = { key: string; value: Record<string, unknown> };
const attr = (span: Record<string, unknown>, key: string) => {
  const v = (span.attributes as Attr[]).find((a) => a.key === key)?.value;
  if (!v) return undefined;
  if ("arrayValue" in v)
    return (
      (v.arrayValue as { values: { stringValue: string }[] }).values ?? []
    ).map((x) => x.stringValue);
  return Object.values(v)[0];
};
const input = (s: Record<string, unknown>) =>
  attr(s, "langfuse.observation.input");
const output = (s: Record<string, unknown>) =>
  attr(s, "langfuse.observation.output");

function worker() {
  return {
    client: new OpenBot(`http://127.0.0.1:${openbot.port}`, KEY),
    sink: new LangfuseSink({
      baseUrl: `http://127.0.0.1:${langfuse.port}`,
      publicKey: "pk-lf-test",
      secretKey: "sk-lf-test",
    }),
  };
}
const since = () => new Date(Date.now() - 24 * 3600 * 1000);
async function pass(w: ReturnType<typeof worker>, statePath: string) {
  const state = await loadState(statePath);
  const result = await syncOnce(w.client, w.sink, state, { since: since() });
  await saveState(statePath, state);
  return result.sent;
}

test("each finished reply reaches Langfuse once, as a trace named for its Bot, with its own question", async () => {
  const running = msg("bot", "", { status: "running" });
  fixtures.c1 = {
    summary: conv("c1", ["estimator"]),
    transcript: [
      msg("person", "Quote 40 m² of paving, see photos."),
      msg("tool", "read Prices sheet"),
      msg(
        "bot",
        "Draft quote: 40 m² at $55/m² = $2,200. Edging: no price on the list.",
      ),
      msg("person", "Add the edging at $12/m."),
      running,
    ],
  };
  const w = worker();
  const statePath = join(dir, "one.json");

  expect(await pass(w, statePath)).toBe(1);
  const [first] = received as [Record<string, unknown>];
  expect(attr(first, "langfuse.trace.name")).toBe("Estimator");
  expect(attr(first, "session.id")).toBe("c1");
  expect(attr(first, "langfuse.trace.tags")).toEqual(["bot:estimator"]);
  expect(input(first)).toContain("40 m² of paving");
  expect(output(first)).toContain("Edging: no price");
  expect(attr(first, "langfuse.observation.metadata.steps")).toContain(
    "read Prices sheet",
  );

  // Nothing new: the running reply isn't sent, and the quote isn't sent again.
  expect(await pass(w, statePath)).toBe(0);

  // The reply finishes without the conversation's lastMessageAt moving. A pass after a restart
  // (state read back from disk) sends it once, with the question it answered.
  Object.assign(running, {
    status: "completed",
    text: "Updated: edging $360. Total $2,560.",
  });
  expect(await pass(w, statePath)).toBe(1);
  const second = received[1] as Record<string, unknown>;
  expect(input(second)).toBe("Add the edging at $12/m.");
  expect(second.traceId).not.toBe(first.traceId);
  expect(await pass(w, statePath)).toBe(0);
  expect(received).toHaveLength(2);
  await w.sink.shutdown();
});

test("in a shared conversation a reply is graded against the question of the person it answered, and a routine's turn against its routine", async () => {
  const held = msg("bot", "", {
    personId: BEN,
    private: { personId: BEN, state: "held" },
  });
  fixtures.s1 = {
    summary: conv("s1", ["estimator"], true),
    transcript: [
      msg("person", "Ana: price the patio job.", { personId: ANA }),
      msg("person", "Ben: and the driveway?", { personId: BEN }),
      msg("bot", "Patio: $1,800.", {
        personId: ANA,
        steps: [{ name: "read_sheet", result: "Prices" }],
      }),
      // A turn waiting on Ben doesn't hold back the finished replies after it.
      msg("bot", "", {
        personId: BEN,
        status: "waiting",
        reason: "Waiting for Ben to sign in.",
      }),
      msg("system", "Weekly quotes ran", {
        origin: { kind: "routine", title: "Weekly quotes" },
      }),
      msg("bot", "3 quotes are waiting for prices.", { personId: ANA }),
      held,
      msg("bot", "Kept to Ben.", {
        personId: BEN,
        private: { personId: BEN, state: "kept" },
      }),
    ],
  };
  const w = worker();
  const statePath = join(dir, "shared.json");

  expect(await pass(w, statePath)).toBe(2);
  const [patio, routine] = received as [
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  expect(input(patio)).toBe("Ana: price the patio job.");
  expect(attr(patio, "user.id")).toBe(ANA);
  expect(attr(patio, "langfuse.observation.metadata.steps")).toContain(
    "read_sheet",
  );
  expect(input(routine)).toContain("routine: Weekly quotes");
  expect(input(routine)).not.toContain("Ana:");

  // A private answer is sent once its person shares it, with Ben's question; one kept never is.
  Object.assign(held, {
    text: "Driveway: $2,400.",
    private: { personId: BEN, state: "shared" },
  });
  expect(await pass(w, statePath)).toBe(1);
  expect(input(received[2] as Record<string, unknown>)).toBe(
    "Ben: and the driveway?",
  );
  expect(received.map(output)).not.toContain("Kept to Ben.");
  await w.sink.shutdown();
});

test("a pass Langfuse refuses records nothing, and the retry lands on the same observation", async () => {
  fixtures.c2 = {
    summary: conv("c2", ["estimator"]),
    transcript: [msg("person", "Quote a fence."), msg("bot", "Fence: $900.")],
  };
  const w = worker();
  const statePath = join(dir, "down.json");

  langfuseDown = true;
  const state: State = await loadState(statePath);
  await expect(
    syncOnce(w.client, w.sink, state, { since: since() }),
  ).rejects.toThrow();
  expect(state.sent).toEqual({});

  langfuseDown = false;
  expect(await pass(w, statePath)).toBe(1);
  const delivered = received[0] as Record<string, unknown>;

  // A worker that lost its state sends the reply again, onto the same trace and observation.
  const again = worker();
  expect(await pass(again, join(dir, "lost.json"))).toBe(1);
  const resent = received[1] as Record<string, unknown>;
  expect(resent.traceId).toBe(delivered.traceId);
  expect(resent.spanId).toBe(delivered.spanId);
  await w.sink.shutdown();
  await again.sink.shutdown();
});
