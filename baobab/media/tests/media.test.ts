import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Window } from "happy-dom";
import { speechModel, videoModel } from "../src/models";
import { inWords, type Limits, mediaService } from "../src/server";
import { MediaStore, STALE_MS } from "../src/store";

// The media tools end to end, as OpenBot reaches them: a real MCP client over HTTP with the key
// OpenBot stores calls generate_video, generate_speech and media_status, and the AI SDK's own
// Google and OpenAI providers make the media against local servers that answer as those APIs do:
//  - Veo (Gemini API): POST /v1beta/models/<model>:predictLongRunning with x-goog-api-key answers an
//    operation name; GET /v1beta/<operation> answers {done:false} until the video is made, then
//    {done:true, response.generateVideoResponse.generatedSamples[].video.uri}, or {done:true,
//    error}; the video downloads from that uri only with ?key=<the API key>.
//  - OpenAI speech: POST /v1/audio/speech with a bearer key and {model, input, voice,
//    response_format:"mp3", instructions} answers the audio's bytes as audio/mpeg.
// The links are then opened as a browser opens them.

const KEY = "media-test-key-123456789012345";
const GOOGLE_KEY = "goog-test-key";
const VIDEO_BYTES = new Uint8Array(4096).map((_, i) => i % 251);
const AUDIO_BYTES = new Uint8Array(1024).map((_, i) => (i * 7) % 256);

let veoRequests: Record<string, unknown>[];
let speechRequests: Record<string, unknown>[];
let operationDone: boolean;
let operationError: string | null;
let speechFails: boolean;
let speechDelayMs: number;
let downloads: number;

beforeEach(() => {
  veoRequests = [];
  speechRequests = [];
  operationDone = false;
  operationError = null;
  speechFails = false;
  speechDelayMs = 0;
  downloads = 0;
});

let google: ReturnType<typeof Bun.serve>;
let openai: ReturnType<typeof Bun.serve>;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "baobab-media-"));
  google = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const start = url.pathname.match(
        /^\/v1beta\/models\/([^/:]+):predictLongRunning$/,
      );
      if (start && req.method === "POST") {
        if (req.headers.get("x-goog-api-key") !== GOOGLE_KEY)
          return Response.json(
            { error: { code: 403, message: "API key not valid" } },
            { status: 403 },
          );
        veoRequests.push({ model: start[1], ...(await req.json()) });
        return Response.json({ name: `operations/op-${veoRequests.length}` });
      }
      const op = url.pathname.match(/^\/v1beta\/(operations\/op-\d+)$/);
      if (op) {
        if (req.headers.get("x-goog-api-key") !== GOOGLE_KEY)
          return new Response("forbidden", { status: 403 });
        if (!operationDone) return Response.json({ name: op[1], done: false });
        if (operationError)
          return Response.json({
            name: op[1],
            done: true,
            error: { code: 400, message: operationError },
          });
        return Response.json({
          name: op[1],
          done: true,
          response: {
            generateVideoResponse: {
              generatedSamples: [
                {
                  video: {
                    uri: `${google.url}v1beta/files/${op[1].slice(11)}:download?alt=media`,
                  },
                },
              ],
            },
          },
        });
      }
      if (url.pathname.startsWith("/v1beta/files/")) {
        if (url.searchParams.get("key") !== GOOGLE_KEY)
          return new Response("forbidden", { status: 403 });
        downloads++;
        return new Response(VIDEO_BYTES, {
          headers: { "content-type": "video/mp4" },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  openai = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (
        url.pathname !== "/v1/audio/speech" ||
        req.headers.get("authorization") !== "Bearer sk-test"
      )
        return new Response("not found", { status: 404 });
      speechRequests.push(await req.json());
      if (speechDelayMs) await Bun.sleep(speechDelayMs);
      if (speechFails)
        return Response.json(
          {
            error: {
              message: "Your input violates our usage policies",
              type: "invalid_request_error",
            },
          },
          { status: 400 },
        );
      return new Response(AUDIO_BYTES, {
        headers: { "content-type": "audio/mpeg" },
      });
    },
  });
});
afterAll(async () => {
  google.stop(true);
  openai.stop(true);
  await rm(dir, { recursive: true, force: true });
});

const LIMITS: Limits = {
  maxVideoSeconds: 8,
  dailyVideoSeconds: 20,
  maxMaking: 2,
  maxSpeechChars: 500,
  dailySpeechChars: 1000,
  maxSpeaking: 4,
};

/** A fresh service, with its own store and clock, served over HTTP. */
async function service(
  opts: {
    limits?: Partial<Limits>;
    now?: () => Date;
    guarded?: boolean;
    publicUrl?: string;
    /** Another replica's folder, shared. */
    dir?: string;
  } = {},
) {
  const store = new MediaStore(
    opts.dir ?? (await mkdtemp(join(dir, "s-"))),
    7 * 86_400_000,
    opts.now,
  );
  await store.init();
  const media = mediaService({
    store,
    publicUrl: opts.publicUrl ?? "https://media.example.com/",
    key: KEY,
    video: videoModel("google:veo-3.1-fast-generate-preview", {
      baseURL: `${google.url}v1beta`,
      apiKey: GOOGLE_KEY,
    }),
    speech: speechModel("openai:gpt-4o-mini-tts", {
      baseURL: `${openai.url}v1`,
      apiKey: "sk-test",
    }),
    defaultVoice: "alloy",
    limits: { ...LIMITS, ...opts.limits },
    pollMs: 5,
    // The fake Veo is on this machine, which the AI SDK's own download refuses, as it should.
    download: opts.guarded
      ? undefined
      : async ({ url }) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`download failed: ${res.status}`);
          return {
            data: new Uint8Array(await res.arrayBuffer()),
            mediaType: res.headers.get("content-type") ?? undefined,
          };
        },
  });
  const http = Bun.serve({ port: 0, fetch: media.fetch });
  const client = new Client({ name: "openbot-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${http.port}/mcp`),
      {
        requestInit: { headers: { authorization: `Bearer ${KEY}` } },
      },
    ),
  );
  type Result = {
    isError?: boolean;
    content: { type: string; text: string }[];
    structuredContent?: {
      id: string;
      url: string;
      status: string;
      error?: string | null;
    };
  };
  return {
    store,
    media,
    client,
    http,
    call: async (name: string, args: Record<string, unknown>) =>
      (await client.callTool({ name, arguments: args })) as Result,
    /** A link as the person's browser opens it: the public address, served by this service. */
    open: (link: string, init?: RequestInit) =>
      media.fetch(
        new Request(
          link.replace(
            new URL(opts.publicUrl ?? "https://media.example.com").origin,
            `http://127.0.0.1:${http.port}`,
          ),
          init,
        ),
      ),
    async done() {
      await Promise.all([...media.jobs]);
      await client.close();
      http.stop(true);
    },
  };
}

const parse = (html: string) =>
  new new Window().DOMParser().parseFromString(html, "text/html");

async function until(ok: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 400; i++) {
    if (await ok()) return;
    await Bun.sleep(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}

test("only OpenBot, with its key, reaches the tools; each tool says what it does to the world", async () => {
  const s = await service();
  const { tools } = await s.client.listTools();
  const by = Object.fromEntries(tools.map((t) => [t.name, t]));
  expect(Object.keys(by).sort()).toEqual([
    "generate_speech",
    "generate_video",
    "media_status",
  ]);
  expect(by.generate_video?.annotations?.readOnlyHint).toBe(false);
  expect(by.generate_speech?.annotations?.readOnlyHint).toBe(false);
  expect(by.media_status?.annotations?.readOnlyHint).toBe(true);
  // What the Bot is told: the link is open to whoever has it, and expires.
  expect(by.generate_video?.description).toContain(
    "Anyone who has the link can open it",
  );
  expect(by.generate_video?.description).toContain("7 days");
  const res = await fetch(`http://127.0.0.1:${s.http.port}/mcp`, {
    method: "POST",
    body: "{}",
  });
  expect(res.status).toBe(401);
  await s.done();
});

test("a video is made in the background: the link comes at once, its page says it's being made, then plays it", async () => {
  const s = await service();
  const r = await s.call("generate_video", {
    prompt: "A <b>paving crew</b> laying a driveway at sunrise, upbeat music",
    seconds: 6,
    aspect: "portrait",
  });
  expect(r.isError).toBeFalsy();
  const { url, status } = r.structuredContent ?? { url: "", status: "" };
  expect(status).toBe("making");
  expect(url).toMatch(/^https:\/\/media\.example\.com\/m\/[A-Za-z0-9_-]{43}$/);
  expect(r.content[0]?.text).toContain(url);

  // What reached Veo: the prompt, the length and the shape asked for.
  await until(() => veoRequests.length === 1, "the request to reach Veo");
  const sent = veoRequests[0] as {
    model: string;
    instances: { prompt: string }[];
    parameters: { durationSeconds: number; aspectRatio: string };
  };
  expect(sent.model).toBe("veo-3.1-fast-generate-preview");
  expect(sent.instances[0]?.prompt).toBe(
    "A <b>paving crew</b> laying a driveway at sunrise, upbeat music",
  );
  expect(sent.parameters.durationSeconds).toBe(6);
  expect(sent.parameters.aspectRatio).toBe("9:16");

  // While it's being made: the page says so and looks again; the Bot hears "still being made".
  let res = await s.open(url);
  let doc = parse(await res.text());
  expect(res.status).toBe(200);
  expect(doc.querySelector('[role="status"]')?.textContent).toContain(
    "being made",
  );
  expect(doc.querySelector('meta[http-equiv="refresh"]')).not.toBeNull();
  expect(doc.querySelector("video")).toBeNull();
  expect(
    (await s.call("media_status", { link: url })).structuredContent?.status,
  ).toBe("making");

  operationDone = true;
  await until(
    async () =>
      (await s.store.get(url.split("/").pop() as string))?.status === "ready",
    "the video",
  );
  expect(downloads).toBe(1);

  res = await s.open(url);
  doc = parse(await res.text());
  const src = doc.querySelector("video")?.getAttribute("src") as string;
  // Relative to the page, so it opens under whatever path the service is served at.
  expect(new URL(src, url).toString()).toBe(`${url}/file`);
  expect(doc.querySelector('meta[http-equiv="refresh"]')).toBeNull();
  // What was asked is shown, escaped.
  expect(doc.querySelector(".asked")?.textContent).toBe(
    "A <b>paving crew</b> laying a driveway at sunrise, upbeat music",
  );
  expect(doc.querySelector(".asked b")).toBeNull();
  const status2 = await s.call("media_status", { link: url });
  expect(status2.structuredContent?.status).toBe("ready");
  expect(status2.content[0]?.text).toContain(url);

  // The file plays and seeks: whole, by range, and as a download.
  const file = await s.open(new URL(src, url).toString());
  expect(file.headers.get("content-type")).toBe("video/mp4");
  expect(file.headers.get("accept-ranges")).toBe("bytes");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(VIDEO_BYTES);
  const part = await s.open(new URL(src, url).toString(), {
    headers: { range: "bytes=100-199" },
  });
  expect(part.status).toBe(206);
  expect(part.headers.get("content-range")).toBe(
    `bytes 100-199/${VIDEO_BYTES.length}`,
  );
  expect(new Uint8Array(await part.arrayBuffer())).toEqual(
    VIDEO_BYTES.slice(100, 200),
  );
  const tail = await s.open(new URL(src, url).toString(), {
    headers: { range: "bytes=-10" },
  });
  expect(new Uint8Array(await tail.arrayBuffer())).toEqual(
    VIDEO_BYTES.slice(-10),
  );
  expect(
    (
      await s.open(new URL(src, url).toString(), {
        headers: { range: "bytes=99999-" },
      })
    ).status,
  ).toBe(416);
  const down = await s.open(`${new URL(src, url)}?download`);
  expect(down.headers.get("content-disposition")).toStartWith("attachment;");
  await s.done();
});

test("a video the provider refuses says why on its page and to the Bot, without the provider key", async () => {
  operationError =
    "The prompt was blocked by safety filters. key=goog-test-key";
  operationDone = true;
  const s = await service();
  const r = await s.call("generate_video", { prompt: "Something not allowed" });
  const url = r.structuredContent?.url as string;
  await until(
    async () =>
      (await s.store.get(url.split("/").pop() as string))?.status === "failed",
    "the failure",
  );
  const status = await s.call("media_status", { link: url });
  expect(status.isError).toBe(true);
  expect(status.structuredContent?.status).toBe("failed");
  expect(status.content[0]?.text).toContain("blocked by safety filters");
  const page = await (await s.open(url)).text();
  expect(page).toContain("blocked by safety filters");
  expect(page).not.toContain(GOOGLE_KEY);
  expect(JSON.stringify(status)).not.toContain(GOOGLE_KEY);
  expect((await s.open(`${url}/file`)).status).toBe(404);
  await s.done();
});

test("video is held to its limits: length per video, seconds per day, and how many at once, even when asked at the same moment", async () => {
  // Longer than a video may be: refused before anything is made.
  let s = await service();
  const long = await s.call("generate_video", { prompt: "x", seconds: 9 });
  expect(long.isError).toBe(true);
  expect(veoRequests).toHaveLength(0);
  await s.done();

  // Three asked at once, with room for two by the day's seconds (20): two made, one refused.
  s = await service({ limits: { maxMaking: 5 } });
  const results = await Promise.all(
    [1, 2, 3].map((n) =>
      s.call("generate_video", { prompt: `A cat, take ${n}`, seconds: 8 }),
    ),
  );
  expect(results.filter((r) => !r.isError)).toHaveLength(2);
  const refused = results.find((r) => r.isError);
  expect(refused?.content[0]?.text).toContain("today's limit of 20 seconds");
  await until(() => veoRequests.length === 2, "two videos");
  operationDone = true;
  await s.done();

  // Already making as many as allowed at once: refused until one is done.
  operationDone = false;
  veoRequests = [];
  s = await service({ limits: { maxMaking: 1, dailyVideoSeconds: 100 } });
  expect(
    (await s.call("generate_video", { prompt: "One" })).isError,
  ).toBeFalsy();
  const busy = await s.call("generate_video", { prompt: "Two" });
  expect(busy.isError).toBe(true);
  expect(busy.content[0]?.text).toContain("already being made");
  operationDone = true;
  await s.done();
});

test("spoken audio is made at once, in the usual voice unless named, and opens with a player", async () => {
  const s = await service();
  const r = await s.call("generate_speech", {
    text: "Your quote for the Riverside fence is ready.",
    style: "warm and unhurried",
  });
  expect(r.isError).toBeFalsy();
  expect(r.structuredContent?.status).toBe("ready");
  expect(speechRequests[0]).toMatchObject({
    model: "gpt-4o-mini-tts",
    input: "Your quote for the Riverside fence is ready.",
    voice: "alloy",
    instructions: "warm and unhurried",
  });
  const doc = parse(
    await (await s.open(r.structuredContent?.url as string)).text(),
  );
  const src = doc.querySelector("audio")?.getAttribute("src") as string;
  expect(doc.querySelector(".asked")?.textContent).toBe(
    "Your quote for the Riverside fence is ready.",
  );
  const file = await s.open(
    new URL(src, r.structuredContent?.url as string).toString(),
  );
  expect(file.headers.get("content-type")).toBe("audio/mpeg");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(AUDIO_BYTES);

  // A voice the person names is the one used.
  await s.call("generate_speech", { text: "Hello.", voice: "nova" });
  expect(speechRequests[1]).toMatchObject({ voice: "nova" });
  await s.done();
});

test("speech is held to the day's characters, and a provider refusal says why with nothing to open", async () => {
  const s = await service({ limits: { dailySpeechChars: 120 } });
  expect(
    (await s.call("generate_speech", { text: "a".repeat(100) })).isError,
  ).toBeFalsy();
  const over = await s.call("generate_speech", { text: "b".repeat(30) });
  expect(over.isError).toBe(true);
  expect(over.content[0]?.text).toContain("today's limit of 120 characters");
  expect(speechRequests).toHaveLength(1);

  speechFails = true;
  const refused = await s.call("generate_speech", { text: "c".repeat(10) });
  expect(refused.isError).toBe(true);
  expect(refused.content[0]?.text).toContain("usage policies");
  await s.done();
});

test("a link is the only way in: unknown, malformed and expired links open nothing, and expired files are deleted", async () => {
  let clock = Date.parse("2026-12-24T09:00:00Z");
  const s = await service({ now: () => new Date(clock) });
  const r = await s.call("generate_speech", { text: "Short-lived." });
  const url = r.structuredContent?.url as string;
  const id = url.split("/").pop() as string;
  expect((await s.open(url)).status).toBe(200);

  for (const bad of [
    `https://media.example.com/m/${"A".repeat(43)}`,
    "https://media.example.com/m/..%2f..%2fetc",
    `https://media.example.com/m/${id}x`,
  ]) {
    const res = await s.open(bad);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("This link has expired");
  }

  // Eight days on: gone, and the sweep removes its files.
  clock += 8 * 86_400_000;
  expect((await s.open(url)).status).toBe(404);
  expect((await s.open(`${url}/file`)).status).toBe(404);
  expect(await s.store.sweep()).toBe(1);
  expect((await readdir(s.store.dir)).filter((n) => n.startsWith(id))).toEqual(
    [],
  );
  await s.done();
});

test("a video lost to a restart reads as failed, not forever being made, and doesn't hold a place", async () => {
  let clock = Date.parse("2026-12-24T09:00:00Z");
  const s = await service({
    now: () => new Date(clock),
    limits: { maxMaking: 1, dailyVideoSeconds: 100 },
  });
  const m = await s.store.create("video", "Lost", 8);
  clock += STALE_MS + 1000;
  expect((await s.store.get(m.id))?.status).toBe("failed");
  expect(await s.store.making("video")).toBe(0);
  expect(
    (await s.call("generate_video", { prompt: "Next" })).isError,
  ).toBeFalsy();
  operationDone = true;
  await s.done();
});

test("pages and files are served so they can't run script or be indexed", async () => {
  const s = await service();
  const r = await s.call("generate_speech", { text: "Safe." });
  const page = await s.open(r.structuredContent?.url as string);
  expect(page.headers.get("content-security-policy")).toContain(
    "default-src 'none'",
  );
  expect(page.headers.get("content-security-policy")).toContain(
    "media-src 'self'",
  );
  expect(page.headers.get("x-robots-tag")).toContain("noindex");
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");
  expect(parse(await page.text()).querySelectorAll("script")).toHaveLength(0);
  const file = await s.open(`${r.structuredContent?.url}/file`);
  expect(file.headers.get("content-security-policy")).toContain("sandbox");
  expect(file.headers.get("x-content-type-options")).toBe("nosniff");

  // A stored type that isn't audio or video is only ever a download.
  const m = await s.store.create("speech", "odd", 1);
  await s.store.ready(
    m.id,
    new TextEncoder().encode("<script>alert(1)</script>"),
    "text/html",
  );
  const odd = await s.open(`https://media.example.com/m/${m.id}/file`);
  expect(odd.headers.get("content-type")).toBe("application/octet-stream");
  expect(odd.headers.get("content-disposition")).toStartWith("attachment;");
  await s.done();
});

test("a provider's error is told without anything that looks like a key", () => {
  expect(
    inWords(
      new Error("GET https://x.example/v?alt=media&key=SECRET123 failed: 403"),
    ),
  ).toBe("GET https://x.example/v?alt=media&key=… failed: 403");
  expect(inWords("blocked. key=abc api_key: def, Bearer ghi token=jkl")).toBe(
    "blocked. key=… api_key: …, Bearer … token=…",
  );
  expect(inWords("x".repeat(400))).toHaveLength(301);
});

test("left to itself, the download refuses a provider that points it at this network", async () => {
  operationDone = true;
  const s = await service({ guarded: true });
  const r = await s.call("generate_video", { prompt: "A cat" });
  const id = (r.structuredContent?.url ?? "").split("/").pop() as string;
  await until(
    async () => (await s.store.get(id))?.status === "failed",
    "the refusal",
  );
  expect((await s.store.get(id))?.error).toContain("not allowed");
  expect(downloads).toBe(0);
  await s.done();
});

test("the same ask again, as when an answer is lost and retried, gets the same media and costs nothing more", async () => {
  const s = await service();
  const first = await s.call("generate_video", {
    prompt: "A paving crew",
    seconds: 6,
  });
  const again = await s.call("generate_video", {
    prompt: "A paving crew",
    seconds: 6,
  });
  expect(again.structuredContent?.url).toBe(first.structuredContent?.url);
  await until(() => veoRequests.length === 1, "one video");
  // Asked differently, it's a new video.
  const other = await s.call("generate_video", {
    prompt: "A paving crew",
    seconds: 4,
  });
  expect(other.structuredContent?.url).not.toBe(first.structuredContent?.url);
  expect(await s.store.usedToday("video")).toBe(10);

  const a = await s.call("generate_speech", { text: "Your quote is ready." });
  const b = await s.call("generate_speech", { text: "Your quote is ready." });
  expect(b.structuredContent?.url).toBe(a.structuredContent?.url);
  expect(speechRequests).toHaveLength(1);
  operationDone = true;
  await s.done();
});

test("only so much speech is made at once, so a burst of small asks can't swamp the provider", async () => {
  speechDelayMs = 150;
  const s = await service({ limits: { maxSpeaking: 1 } });
  const [one, two] = await Promise.all([
    s.call("generate_speech", { text: "First." }),
    (async () => {
      await until(() => speechRequests.length === 1, "the first to start");
      return s.call("generate_speech", { text: "Second." });
    })(),
  ]);
  expect(one.isError).toBeFalsy();
  expect(two.isError).toBe(true);
  expect(two.content[0]?.text).toContain("busy");
  expect(speechRequests).toHaveLength(1);
  await s.done();
});

test("replicas sharing the folder take turns on the limits, so together they stay within them", async () => {
  const shared = await mkdtemp(join(dir, "shared-"));
  // Room for exactly one 8-second video today, and four replicas asked at the same moment.
  const replicas = await Promise.all(
    [1, 2, 3, 4].map(() =>
      service({ dir: shared, limits: { maxMaking: 5, dailyVideoSeconds: 8 } }),
    ),
  );
  const results = await Promise.all(
    replicas.map((r, n) =>
      r.call("generate_video", { prompt: `From replica ${n}`, seconds: 8 }),
    ),
  );
  expect(results.filter((r) => !r.isError)).toHaveLength(1);
  // The link made by one opens on another.
  const made = results.find((r) => !r.isError)?.structuredContent
    ?.url as string;
  expect(
    (await (replicas[3] as (typeof replicas)[number]).open(made)).status,
  ).toBe(200);
  operationDone = true;
  for (const r of replicas) await r.done();
});

test("when a record can't be read, nothing is made rather than the limits read as unused", async () => {
  const s = await service();
  // A record the disk won't give back (here a folder where its file should be): reading it fails,
  // though listing the folder and writing to it still work.
  await mkdir(join(s.store.dir, `${"D".repeat(43)}.json`));
  const r = await s.call("generate_video", { prompt: "Anything" });
  expect(r.isError).toBe(true);
  expect(r.content[0]?.text).toContain("couldn't check today's limits");
  const sp = await s.call("generate_speech", { text: "Anything." });
  expect(sp.isError).toBe(true);
  expect(veoRequests).toHaveLength(0);
  expect(speechRequests).toHaveLength(0);
  await s.done();
});

test("a file finished just before a crash is found with its record, and files a stopped process left are swept", async () => {
  const s = await service();
  // Stopped after the file was in place, before the record said so.
  const m = await s.store.create("speech", "Recovered.", 10);
  await writeFile(join(s.store.dir, `${m.id}.bin`), AUDIO_BYTES);
  await writeFile(
    join(s.store.dir, `${m.id}.next`),
    JSON.stringify({
      ...m,
      status: "ready",
      mediaType: "audio/mpeg",
      sizeBytes: AUDIO_BYTES.length,
    }),
  );
  const got = await s.store.get(m.id);
  expect(got?.status).toBe("ready");
  const file = await s.open(`https://media.example.com/m/${m.id}/file`);
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(AUDIO_BYTES);

  // A half-written file from an hour ago is swept; one being written now is left alone.
  const old = join(s.store.dir, `${"B".repeat(43)}.bin.abc123.part`);
  const fresh = join(s.store.dir, `${"C".repeat(43)}.bin.def456.part`);
  await writeFile(old, "x");
  await writeFile(fresh, "y");
  const hourAgo = new Date(Date.now() - 2 * 3_600_000);
  await utimes(old, hourAgo, hourAgo);
  await s.store.sweep();
  const left = await readdir(s.store.dir);
  expect(left).not.toContain(`${"B".repeat(43)}.bin.abc123.part`);
  expect(left).toContain(`${"C".repeat(43)}.bin.def456.part`);
  await s.done();
});

test("served under a path, every link keeps it, and the routes answer with it or without it", async () => {
  const s = await service({ publicUrl: "https://example.com/media/" });
  const r = await s.call("generate_speech", { text: "Under a path." });
  const url = r.structuredContent?.url as string;
  expect(url).toMatch(/^https:\/\/example\.com\/media\/m\/[A-Za-z0-9_-]{43}$/);
  // The proxy forwards the path unchanged…
  const page = await s.open(url);
  expect(page.status).toBe(200);
  const src = parse(await page.text())
    .querySelector("audio")
    ?.getAttribute("src") as string;
  const file = await s.open(new URL(src, url).toString());
  expect(file.status).toBe(200);
  expect(new URL(src, url).pathname).toStartWith("/media/m/");
  // …or strips it.
  expect((await s.open(url.replace("/media/", "/"))).status).toBe(200);
  await s.done();
});

test("only this service's account can read the media folder and its files", async () => {
  if (process.platform === "win32") return; // Windows keeps files to their owner by its own rules.
  const s = await service();
  const r = await s.call("generate_speech", { text: "Private." });
  const id = (r.structuredContent?.url ?? "").split("/").pop() as string;
  expect((await stat(s.store.dir)).mode & 0o777).toBe(0o700);
  expect((await stat(join(s.store.dir, `${id}.bin`))).mode & 0o777).toBe(0o600);
  expect((await stat(join(s.store.dir, `${id}.json`))).mode & 0o777).toBe(
    0o600,
  );
  await s.done();
});

test("a download is named for the type it is", async () => {
  const s = await service();
  const m = await s.store.create("video", "webm", 1);
  await s.store.ready(m.id, VIDEO_BYTES, "video/webm");
  const down = await s.open(
    `https://media.example.com/m/${m.id}/file?download`,
  );
  expect(down.headers.get("content-disposition")).toMatch(
    /filename="video-[^"]+\.webm"/,
  );
  await s.done();
});

test("keys are removed in the forms providers write them", () => {
  for (const [raw, kept] of [
    ['{"error":{"api_key":"abc123","message":"bad"}}', '"api_key":"…"'],
    [
      "Incorrect API key provided: sk-proj-abcdefgh12345678. Check it.",
      "provided: …. Check it.",
    ],
    ["key AIzaSyA1234567890abcdefghijklmnop is invalid", "key … is invalid"],
    ["Authorization: Basic dXNlcjpwYXNz", "Basic …"],
  ] as const) {
    const out = inWords(raw);
    expect(out).toContain(kept);
    expect(out).not.toMatch(/abc123|sk-proj|AIzaSy|dXNlcjpwYXNz/);
  }
});
