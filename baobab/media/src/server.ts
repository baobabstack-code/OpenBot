/**
 * The media service: an MCP server that gives every Bot generate_video, generate_speech and
 * media_status, and the pages its links open.
 *
 * OpenBot can't hold a video or audio file in a conversation (its attachments are text, pictures and
 * documents), so each file is kept here, under a long random link that expires, and the Bot shares
 * the link. Anyone with the link can watch or listen, as with a "share with link" file; nobody can
 * find one without it.
 *
 * OpenBot adds it with "Add custom MCP" and gives its tools to Bots like any app's, so a Bot
 * connected over AG-UI gets them exactly as a built-in one does. The MCP endpoint answers 401 without
 * its key; the pages need no key, only the link.
 */
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { experimental_generateVideo, generateSpeech } from "ai";
import * as z from "zod/v4";
import type { SpeechModel, VideoModel } from "./models";
import { renderGone, renderMedia } from "./page";
import { isMediaId, type Media, type MediaStore, STALE_MS } from "./store";

export type Limits = {
  /** The longest video one call makes, in seconds. */
  maxVideoSeconds: number;
  /** Seconds of video the whole service makes in a UTC day. */
  dailyVideoSeconds: number;
  /** Videos being made at once. */
  maxMaking: number;
  /** The most characters one call speaks. */
  maxSpeechChars: number;
  /** Characters the whole service speaks in a UTC day. */
  dailySpeechChars: number;
  /** Speech being made at once. */
  maxSpeaking: number;
};

/** The same ask again within this is a repeat, a lost answer retried: it gets the same media. */
export const REPEAT_MS = 2 * 60 * 1000;

export type MediaConfig = {
  store: MediaStore;
  /** Where people open the links, such as https://media.example.com. */
  publicUrl: string;
  video?: VideoModel;
  speech?: SpeechModel;
  /** The voice when the Bot names none, for the speech provider. */
  defaultVoice?: string;
  limits: Limits;
  /** The key OpenBot sends to the MCP endpoint. */
  key: string;
  /** Between checks on a video being made. */
  pollMs?: number;
  /**
   * How the finished video is fetched from the provider. Left out, the AI SDK's own, which refuses
   * private and local addresses, so a provider's answer can't point it inside this network.
   */
  download?: (request: {
    url: URL;
    abortSignal?: AbortSignal;
  }) => Promise<{ data: Uint8Array; mediaType: string | undefined }>;
};

const ASPECTS = { landscape: "16:9", portrait: "9:16", square: "1:1" } as const;

/** One at a time in this process; the store's lock makes it one at a time across replicas. */
function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work, work);
    tail = run.catch(() => {});
    return run;
  };
}

/** A provider's error, in a line a person can read, without anything that looks like a key. */
export function inWords(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const line = raw
    // "api_key": "…" and other quoted names, as JSON errors carry them.
    .replace(
      /(["']?(?:[a-z_-]*(?:key|token|secret|password|authorization)[a-z_-]*)["']?\s*[=:]\s*)(["'])[^"']*\2/gi,
      "$1$2…$2",
    )
    .replace(
      /\b((?:api[_-]?)?key|token|secret|access[_-]?key|password)(\s*[=:]\s*)[^&\s"',;]+/gi,
      "$1$2…",
    )
    .replace(/\b(bearer|basic)\s+[^\s"',;]+/gi, "$1 …")
    // Keys in the shapes providers give them, wherever they appear: "Incorrect API key provided: sk-…".
    .replace(
      /\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|xai-[A-Za-z0-9]{20,}|r8_[A-Za-z0-9]{20,}|[A-Za-z0-9]{8}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{12}:[A-Za-z0-9]{20,})\b/g,
      "…",
    )
    .replace(/\s+/g, " ")
    .trim();
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
}

const refuse = (text: string) => ({
  isError: true,
  content: [{ type: "text" as const, text }],
});

export function mediaService(config: MediaConfig) {
  const { store, limits } = config;
  // A public address under a path, such as https://example.com/media, keeps its path in every
  // link, and the routes answer with or without it, whether or not the proxy strips it.
  const pub = new URL(config.publicUrl);
  const prefix = pub.pathname.replace(/\/+$/, "");
  const base = `${pub.origin}${prefix}`;
  const link = (m: Media) => `${base}/m/${m.id}`;
  const until = (m: Media) =>
    new Date(m.expiresAt).toUTCString().replace(/ \d\d:\d\d:\d\d GMT$/, "");
  const inProcess = serial();
  const admit = <T>(work: () => Promise<T>) =>
    inProcess(() => store.locked(work));
  /** When the limits can't be read, nothing is made: a failing disk never reads as room to spare. */
  const unchecked = (e: unknown) => {
    console.error(`media: checking the limits failed: ${inWords(e)}`);
    return refuse(
      "Nothing was made: the media service couldn't check today's limits. Try again in a minute.",
    );
  };
  /** Jobs this process started, for tests and for a clean stop. */
  const jobs = new Set<Promise<void>>();

  async function makeVideo(
    m: Media,
    prompt: string,
    seconds: number,
    aspect: string,
  ) {
    try {
      const { video } = await experimental_generateVideo({
        model: config.video as VideoModel,
        prompt,
        duration: seconds,
        aspectRatio: aspect as `${number}:${number}`,
        poll: {
          intervalMs: config.pollMs ?? 5000,
          timeoutMs: STALE_MS - 60_000,
        },
        ...(config.download ? { download: config.download } : {}),
        abortSignal: AbortSignal.timeout(STALE_MS - 30_000),
      });
      await store.ready(m.id, video.uint8Array, video.mediaType || "video/mp4");
    } catch (e) {
      console.error(`media: video ${m.id.slice(0, 6)}… failed: ${inWords(e)}`);
      await store.failed(m.id, `The video couldn't be made: ${inWords(e)}`);
    }
  }

  const mcp = () => {
    const server = new McpServer({ name: "baobab-media", version: "0.1.0" });
    const expiry = `Links stop working ${Math.round(store.ttlMs / 86_400_000)} days after they're made.`;
    const shareRule =
      "Anyone who has the link can open it, so share it only in this conversation, never anywhere public, and never paste it into an app or website.";

    if (config.video)
      server.registerTool(
        "generate_video",
        {
          title: "Make a video",
          description: `Make a short video from a description, with sound where the model makes it, for the person in this conversation. It takes a few minutes, so this answers at once with a link: give the person the link and say the video is being made; the link's page shows it when it's ready. Use media_status with the link to know when it's ready before you say so. Describe the video fully in prompt: the subject, the action, the setting, the camera, the style and any sound or speech. Each call makes one video of up to ${limits.maxVideoSeconds} seconds and costs money, so make one only when asked, and don't make the same one again unless the person changes what they want. ${expiry} ${shareRule} If the answer is an error, tell the person plainly what it says, and never say you made a video you didn't.`,
          inputSchema: z.object({
            prompt: z
              .string()
              .min(1)
              .max(2000)
              .describe("What the video shows and sounds like."),
            seconds: z
              .number()
              .int()
              .min(1)
              .max(limits.maxVideoSeconds)
              .default(Math.min(8, limits.maxVideoSeconds))
              .describe(
                `How long, in seconds, up to ${limits.maxVideoSeconds}.`,
              ),
            aspect: z
              .enum(["landscape", "portrait", "square"])
              .default("landscape")
              .describe("landscape (16:9), portrait (9:16) or square."),
          }),
          annotations: { readOnlyHint: false, openWorldHint: true },
        },
        async ({ prompt, seconds, aspect }) => {
          const details = `${seconds}s ${aspect}`;
          let started: Media | ReturnType<typeof refuse>;
          let repeat = false;
          try {
            started = await admit(async () => {
              // The same ask again, as when an answer was lost and the call retried: the same video.
              const again = await store.recent(
                "video",
                prompt,
                details,
                REPEAT_MS,
              );
              if (again) {
                repeat = true;
                return again;
              }
              const used = await store.usedToday("video");
              if (used + seconds > limits.dailyVideoSeconds)
                return refuse(
                  `No video was made: today's limit of ${limits.dailyVideoSeconds} seconds of video is ${used >= limits.dailyVideoSeconds ? "used up" : `nearly used (${limits.dailyVideoSeconds - used} seconds left)`}. It starts again at midnight UTC, or an admin can raise MEDIA_DAILY_VIDEO_SECONDS.`,
                );
              if ((await store.making("video")) >= limits.maxMaking)
                return refuse(
                  `No video was made: ${limits.maxMaking} ${limits.maxMaking === 1 ? "is" : "are"} already being made. Try again in a few minutes.`,
                );
              return store.create("video", prompt, seconds, details);
            });
          } catch (e) {
            return unchecked(e);
          }
          if ("isError" in started) return started;
          if (!repeat) {
            const job = makeVideo(
              started,
              prompt,
              seconds,
              ASPECTS[aspect],
            ).finally(() => jobs.delete(job));
            jobs.add(job);
          }
          return {
            content: [
              {
                type: "text",
                text: `The video is being made, which usually takes a few minutes. Its link: ${link(started)}\nIts page shows the video when it's ready; check with media_status. The link stops working on ${until(started)}.`,
              },
            ],
            structuredContent: {
              id: started.id,
              url: link(started),
              status: started.status,
              expiresAt: started.expiresAt,
            },
          };
        },
      );

    if (config.speech)
      server.registerTool(
        "generate_speech",
        {
          title: "Make spoken audio",
          description: `Turn words into spoken audio, such as a voiceover, an audio summary or a read-aloud, for the person in this conversation. Give the exact words in text, up to ${limits.maxSpeechChars} characters, written to be heard: no headings, lists, links or markdown. Leave voice out for the usual voice; name one only when the person asks, using a voice the provider has. style describes how to say it (calm, upbeat, slow), where the model supports it. The answer is a link to the audio: give it to the person. ${expiry} ${shareRule} If the answer is an error, tell the person plainly what it says.`,
          inputSchema: z.object({
            text: z
              .string()
              .min(1)
              .max(limits.maxSpeechChars)
              .describe("The words to speak."),
            voice: z
              .string()
              .min(1)
              .max(100)
              .optional()
              .describe("A voice the provider has."),
            style: z
              .string()
              .min(1)
              .max(500)
              .optional()
              .describe("How to say it, where the model supports it."),
          }),
          annotations: { readOnlyHint: false, openWorldHint: true },
        },
        async ({ text, voice, style }) => {
          const details = `${voice ?? ""}|${style ?? ""}`;
          let started: Media | ReturnType<typeof refuse>;
          let repeat = false;
          try {
            started = await admit(async () => {
              // The same ask again, as when an answer was lost and the call retried: the same audio.
              const again = await store.recent(
                "speech",
                text,
                details,
                REPEAT_MS,
              );
              if (again) {
                repeat = true;
                return again;
              }
              if ((await store.making("speech")) >= limits.maxSpeaking)
                return refuse(
                  "No audio was made: the media service is busy making other audio. Try again in a moment.",
                );
              const used = await store.usedToday("speech");
              if (used + text.length > limits.dailySpeechChars)
                return refuse(
                  `No audio was made: today's limit of ${limits.dailySpeechChars} characters of speech is ${used >= limits.dailySpeechChars ? "used up" : `nearly used (${limits.dailySpeechChars - used} left)`}. It starts again at midnight UTC, or an admin can raise MEDIA_DAILY_SPEECH_CHARS.`,
                );
              return store.create("speech", text, text.length, details);
            });
          } catch (e) {
            return unchecked(e);
          }
          if ("isError" in started) return started;
          // A repeat: the audio the first call made, or a note that it's still making it.
          if (repeat)
            return {
              content: [
                {
                  type: "text",
                  text:
                    started.status === "ready"
                      ? `The audio is ready: ${link(started)}\nIt stops working on ${until(started)}.`
                      : `This audio is already being made: ${link(started)}\nCheck with media_status.`,
                },
              ],
              structuredContent: {
                id: started.id,
                url: link(started),
                status: started.status,
                expiresAt: started.expiresAt,
              },
            };
          try {
            const { audio } = await generateSpeech({
              model: config.speech as SpeechModel,
              text,
              voice: voice ?? config.defaultVoice,
              instructions: style,
              abortSignal: AbortSignal.timeout(120_000),
            });
            const done = await store.ready(
              started.id,
              audio.uint8Array,
              audio.mediaType || "audio/mpeg",
            );
            return {
              content: [
                {
                  type: "text",
                  text: `The audio is ready: ${link(done)}\nIt stops working on ${until(done)}.`,
                },
              ],
              structuredContent: {
                id: done.id,
                url: link(done),
                status: done.status,
                expiresAt: done.expiresAt,
              },
            };
          } catch (e) {
            console.error(`media: speech failed: ${inWords(e)}`);
            await store.failed(started.id, inWords(e));
            return refuse(`No audio was made: ${inWords(e)}`);
          }
        },
      );

    server.registerTool(
      "media_status",
      {
        title: "Is the video ready?",
        description:
          "Whether a video or audio you made is ready, by its link or id. Use it before telling the person a video is ready.",
        inputSchema: z.object({
          link: z
            .string()
            .min(1)
            .max(500)
            .describe("The link generate_video gave, or its id."),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ link: asked }) => {
        const id = asked.trim().split("/").pop()?.split(/[?#]/)[0] ?? "";
        const m = await store.get(id);
        if (!m)
          return refuse(
            "There's no media at that link: it has expired, or it isn't one of these links.",
          );
        const text =
          m.status === "ready"
            ? `Ready: ${link(m)}`
            : m.status === "making"
              ? `Still being made. Check again in a minute. ${link(m)}`
              : `It failed: ${m.error ?? "no reason was given"}.`;
        return {
          // A failed video is the tool's failure, recorded as one, though the call itself worked.
          ...(m.status === "failed" ? { isError: true } : {}),
          content: [{ type: "text", text }],
          structuredContent: {
            id: m.id,
            url: link(m),
            status: m.status,
            error: m.error ?? null,
          },
        };
      },
    );
    return server;
  };

  const handler = createMcpHandler(mcp);

  return {
    jobs,
    async fetch(req: Request): Promise<Response> {
      const url = new URL(req.url);
      const path =
        prefix && url.pathname.startsWith(`${prefix}/`)
          ? url.pathname.slice(prefix.length)
          : url.pathname;
      if (path === "/healthz") return new Response("ok");
      if (path === "/mcp") {
        if (req.headers.get("authorization") !== `Bearer ${config.key}`)
          return new Response("A key is needed.", { status: 401 });
        return handler.fetch(req);
      }
      const m = path.match(/^\/m\/([^/]+)(\/file)?$/);
      if (!m || (req.method !== "GET" && req.method !== "HEAD"))
        return new Response("Not found", { status: 404 });
      const id = m[1] as string;
      let media: Media | undefined;
      try {
        media = isMediaId(id) ? await store.get(id) : undefined;
      } catch (e) {
        console.error(
          `media: reading ${id.slice(0, 6)}… failed: ${inWords(e)}`,
        );
        return new Response(
          "The media service couldn't read this. Try again.",
          {
            status: 503,
          },
        );
      }
      if (!media) return page(renderGone(), 404);
      if (!m[2]) return page(renderMedia(media), 200);
      if (media.status !== "ready")
        return new Response("Not ready", { status: 404 });
      return serveFile(
        req,
        store.file(id),
        media,
        url.searchParams.has("download"),
      );
    },
  };
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "private, no-store",
  "content-security-policy":
    "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};

const page = (body: string, status: number) =>
  new Response(body, { status, headers: PAGE_HEADERS });

/** What a stored file is served as: only audio and video types, anything else as a download. */
const PLAYABLE =
  /^(video\/(mp4|webm|quicktime)|audio\/(mpeg|mp3|wav|x-wav|ogg|opus|aac|flac|mp4|webm|pcm))$/;

/** The download's extension, from the type the file is served as. */
const EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/mp4": "m4a",
  "audio/webm": "weba",
  "audio/pcm": "pcm",
};

/** The file, whole or the range asked for: browsers ask for ranges to play and seek video. */
export async function serveFile(
  req: Request,
  path: string,
  media: Media,
  download: boolean,
): Promise<Response> {
  const file = Bun.file(path);
  const size = file.size;
  const type = PLAYABLE.test(media.mediaType ?? "")
    ? (media.mediaType as string)
    : "application/octet-stream";
  const ext = EXTENSIONS[type] ?? "bin";
  const headers: Record<string, string> = {
    "content-type": type,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=300",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
    "content-security-policy": "default-src 'none'; sandbox",
    "content-disposition": `${download || type === "application/octet-stream" ? "attachment" : "inline"}; filename="${media.kind}-${media.id.slice(0, 8)}.${ext}"`,
  };
  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end || start >= size)
      return new Response(null, {
        status: 416,
        headers: { ...headers, "content-range": `bytes */${size}` },
      });
    return new Response(
      req.method === "HEAD" ? null : file.slice(start, end + 1),
      {
        status: 206,
        headers: {
          ...headers,
          "content-range": `bytes ${start}-${end}/${size}`,
          "content-length": String(end - start + 1),
        },
      },
    );
  }
  return new Response(req.method === "HEAD" ? null : file, {
    headers: { ...headers, "content-length": String(size) },
  });
}
