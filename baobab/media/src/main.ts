/**
 * Serves the media service. Configuration is environment only; see ../README.md.
 */
import {
  parseModel,
  SPEECH_PROVIDERS,
  speechModel,
  VIDEO_PROVIDERS,
  videoModel,
} from "./models";
import { mediaService } from "./server";
import { MediaStore } from "./store";

function fail(message: string): never {
  console.error(`media: ${message} See baobab/media/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);
const number = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    fail(`${name} must be a whole number from ${min} to ${max}, not ${raw}.`);
  return n;
};

const key = required("MEDIA_KEY");
if (key.length < 24)
  fail(
    "MEDIA_KEY must be at least 24 characters. Make one with: openssl rand -base64 32",
  );

// People open the links from anywhere, so they need an address that works for them, over https.
const publicUrl = required("MEDIA_PUBLIC_URL");
let parsed: URL;
try {
  parsed = new URL(publicUrl);
} catch {
  fail(`MEDIA_PUBLIC_URL isn't an address: ${publicUrl}`);
}
if (parsed.search || parsed.hash)
  fail("MEDIA_PUBLIC_URL can have a path, but no query or fragment.");
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback))
  fail(
    `MEDIA_PUBLIC_URL must be https (or http on this machine), not ${parsed.origin}.`,
  );

const videoSpec = process.env.MEDIA_VIDEO_MODEL;
const speechSpec = process.env.MEDIA_SPEECH_MODEL;
if (!videoSpec && !speechSpec)
  fail("Set MEDIA_VIDEO_MODEL, MEDIA_SPEECH_MODEL or both, as provider:model.");
for (const [name, spec, known] of [
  ["MEDIA_VIDEO_MODEL", videoSpec, VIDEO_PROVIDERS],
  ["MEDIA_SPEECH_MODEL", speechSpec, SPEECH_PROVIDERS],
] as const)
  if (spec) {
    const p = parseModel(spec, [...known]);
    if ("error" in p) fail(`${name}: ${p.error}`);
  }

const days = number("MEDIA_TTL_DAYS", 7, 1, 90);
const store = new MediaStore(
  process.env.MEDIA_DIR || "./media-files",
  days * 86_400_000,
);
await store.init();

const limits = {
  maxVideoSeconds: number("MEDIA_MAX_VIDEO_SECONDS", 8, 1, 60),
  dailyVideoSeconds: number("MEDIA_DAILY_VIDEO_SECONDS", 120, 1, 100_000),
  maxMaking: number("MEDIA_MAX_MAKING", 2, 1, 20),
  maxSpeechChars: number("MEDIA_MAX_SPEECH_CHARS", 4000, 100, 100_000),
  dailySpeechChars: number(
    "MEDIA_DAILY_SPEECH_CHARS",
    100_000,
    100,
    10_000_000,
  ),
  maxSpeaking: number("MEDIA_MAX_SPEAKING", 4, 1, 50),
};

const service = mediaService({
  store,
  publicUrl,
  key,
  video: videoSpec ? videoModel(videoSpec) : undefined,
  speech: speechSpec ? speechModel(speechSpec) : undefined,
  defaultVoice: process.env.MEDIA_SPEECH_VOICE || undefined,
  limits,
});

// Expired media are deleted every hour, and once now.
const sweep = () =>
  store
    .sweep()
    .then((n) => n && console.log(`media: deleted ${n} expired`))
    .catch((e) => console.error(`media: sweep failed: ${e}`));
await sweep();
setInterval(sweep, 3_600_000);

const server = Bun.serve({
  port: Number(process.env.PORT || 4660),
  hostname: process.env.HOST || "127.0.0.1",
  fetch: service.fetch,
  // Room for the longest words a speech call may send, at up to four bytes a character, and the
  // MCP envelope around them; nothing else posted here is bigger.
  maxRequestBodySize: Math.max(
    256 * 1024,
    limits.maxSpeechChars * 4 + 64 * 1024,
  ),
  // Speech waits on its provider.
  idleTimeout: 150,
});
console.log(
  `media: serving at ${server.url} (video: ${videoSpec ?? "off"}, speech: ${speechSpec ?? "off"})`,
);
