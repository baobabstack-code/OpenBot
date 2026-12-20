import { afterAll, beforeAll, expect, test } from "bun:test";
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
import { loadState, saveState, syncOnce } from "../src/sync";

// The worker end to end, through the path it takes in production: OpenBot's REST API in, Langfuse's
// own SDK and OTLP exporter out. Both ends are local servers. OpenBot's answers are built from the
// examples in api/openapi.yaml and checked with the validators generated from it before they are
// sent, so the fake can't say anything the real server's spec doesn't. Langfuse's end receives what
// the real exporter sends and is read as OTLP/JSON.

const root = fileURLToPath(new URL("../../..", import.meta.url));
const examples = parse(await Bun.file(join(root, "api/openapi.yaml")).text())
  .components.examples;

const KEY = "obk_test_key";
const conversation = {
  ...examples.ConversationPageExample.value.conversations[0],
  id: "c1",
  botIds: ["estimator"],
  lastMessageAt: new Date().toISOString(),
};
const bots = {
  ...examples.BotPageLast.value,
  bots: [
    {
      ...examples.BotPageLast.value.bots[0],
      id: "estimator",
      name: "Estimator",
    },
  ],
};
const at = (s: number) =>
  new Date(Date.now() - 60_000 + s * 1000).toISOString();
const msg = (id: string, role: string, text: string, status = "completed") => ({
  ...examples.ConversationMessagePageExample.value.messages[0],
  id,
  role,
  text,
  status,
  botId: role === "person" ? null : "estimator",
  createdAt: at(Number(id.slice(1))),
});
// Oldest first here; the server answers newest first.
let transcript = [
  msg("m1", "person", "Quote 40 m² of paving, see photos."),
  msg("m2", "tool", "read Prices sheet"),
  msg(
    "m3",
    "bot",
    "Draft quote: 40 m² paving at $55/m² = $2,200. Edging: no price on the list.",
  ),
  msg("m4", "person", "Add the edging at $12/m."),
  msg("m5", "bot", "", "running"),
];

let openbot: ReturnType<typeof Bun.serve>;
let langfuse: ReturnType<typeof Bun.serve>;
const received: Record<string, unknown>[] = [];
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "evals-sync-"));
  openbot = Bun.serve({
    port: 0,
    fetch(req) {
      if (req.headers.get("authorization") !== `Bearer ${KEY}`)
        return new Response("unauthorized", { status: 401 });
      const url = new URL(req.url);
      const base = "/api/v2/organizations/default";
      if (url.pathname === `${base}/bots`)
        return Response.json(ListBotsResponse.parse(bots));
      if (url.pathname === `${base}/conversations`)
        return Response.json(
          ListConversationsResponse.parse({
            conversations: [conversation],
            nextCursor: null,
          }),
        );
      if (url.pathname === `${base}/conversations/c1/messages`) {
        if (url.searchParams.get("botId") !== "estimator")
          return new Response("botId", { status: 400 });
        const after = url.searchParams.get("after");
        let list = transcript;
        if (after) {
          const i = transcript.findIndex((m) => m.id === after);
          if (i < 0) return new Response("unknown after", { status: 400 });
          list = transcript.slice(i + 1);
        }
        return Response.json(
          ListConversationMessagesResponse.parse({
            messages: [...list].reverse(),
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
        req.method === "POST" &&
        url.pathname === "/api/public/otel/v1/traces"
      ) {
        expect(req.headers.get("authorization")).toBe(
          `Basic ${btoa("pk-lf-test:sk-lf-test")}`,
        );
        // The OTLP exporter sends JSON, gzipped, as Langfuse's endpoint accepts it.
        const raw = new Uint8Array(await req.arrayBuffer());
        const body =
          req.headers.get("content-encoding") === "gzip"
            ? Bun.gunzipSync(raw)
            : raw;
        for (const rs of JSON.parse(new TextDecoder().decode(body))
          .resourceSpans ?? [])
          for (const ss of rs.scopeSpans ?? [])
            received.push(...(ss.spans ?? []));
        return Response.json({});
      }
      return new Response("not found", { status: 404 });
    },
  });
});

afterAll(async () => {
  openbot.stop(true);
  langfuse.stop(true);
  await rm(dir, { recursive: true, force: true });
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

test("each finished reply reaches Langfuse once, as a trace named for its Bot, with what it answered", async () => {
  const client = new OpenBot(`http://127.0.0.1:${openbot.port}`, KEY);
  const sink = new LangfuseSink({
    baseUrl: `http://127.0.0.1:${langfuse.port}`,
    publicKey: "pk-lf-test",
    secretKey: "sk-lf-test",
  });
  const statePath = join(dir, "state.json");
  const since = new Date(Date.now() - 24 * 3600 * 1000);

  // First pass: the quote is finished; the reply after it is still being written.
  let state = await loadState(statePath);
  expect((await syncOnce(client, sink, state, { since })).sent).toBe(1);
  await saveState(statePath, state);
  expect(received).toHaveLength(1);
  const first = received[0] as Record<string, unknown>;
  expect(attr(first, "langfuse.trace.name")).toBe("Estimator");
  expect(attr(first, "session.id")).toBe("c1");
  expect(attr(first, "langfuse.trace.tags")).toEqual(["bot:estimator"]);
  expect(attr(first, "langfuse.observation.input")).toContain(
    "40 m² of paving",
  );
  expect(attr(first, "langfuse.observation.output")).toContain(
    "Edging: no price",
  );
  expect(attr(first, "langfuse.observation.metadata.steps")).toContain(
    "read Prices sheet",
  );

  // Second pass, nothing new: the running reply is not sent, and the quote is not sent again.
  state = await loadState(statePath);
  expect((await syncOnce(client, sink, state, { since })).sent).toBe(0);
  await saveState(statePath, state);
  expect(received).toHaveLength(1);

  // The reply finishes without the conversation's lastMessageAt moving. A pass after a restart
  // (state read back from disk) still sends it, once, with the person's message it answered.
  transcript = transcript.map((m) =>
    m.id === "m5"
      ? {
          ...m,
          status: "completed",
          text: "Updated: edging 30 m at $12/m = $360. Total $2,560.",
        }
      : m,
  );
  state = await loadState(statePath);
  expect((await syncOnce(client, sink, state, { since })).sent).toBe(1);
  await saveState(statePath, state);
  expect(received).toHaveLength(2);
  const second = received[1] as Record<string, unknown>;
  expect(attr(second, "langfuse.observation.input")).toBe(
    "Add the edging at $12/m.",
  );
  expect(attr(second, "langfuse.observation.output")).toContain("Total $2,560");
  // Each run has a trace of its own, and the same run always lands on the same one.
  expect(second.traceId).not.toBe(first.traceId);

  state = await loadState(statePath);
  expect((await syncOnce(client, sink, state, { since })).sent).toBe(0);
  expect(received).toHaveLength(2);
  await sink.shutdown();
});
