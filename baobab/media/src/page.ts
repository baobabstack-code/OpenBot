/**
 * The page a media link opens, with no script: the video or audio with its player and a download,
 * what was asked for, and when the link stops working. While a video is being made it says so and
 * looks again every few seconds.
 */
import { esc } from "../../catch-up/src/web";
import type { Media } from "./store";

export const RELOAD_SECONDS = 5;

function shell(title: string, body: string, reload = false): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${reload ? `<meta http-equiv="refresh" content="${RELOAD_SECONDS}">` : ""}
<title>${esc(title)}</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111214);--ink:light-dark(#111214,#ececee);--mute:light-dark(#5c5f66,#9a9ca3);--rule:light-dark(#e3e4e7,#2a2c30);--soft:light-dark(#f4f5f6,#1b1c1f);--accent:light-dark(#0b5d63,#5cc7cf);--bad:light-dark(#b42318,#ff8a80)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px max(16px,4vw)}
h1{font-size:28px;line-height:1.15;margin:0 0 12px}
p{margin:0 0 10px}
a{color:var(--accent)}
.muted{color:var(--mute)}
.error{color:var(--bad)}
video{display:block;width:100%;max-height:70vh;background:#000;border-radius:10px;margin-bottom:12px}
audio{display:block;width:100%;margin-bottom:12px}
.asked{background:var(--soft);border-radius:10px;padding:10px 14px;margin:16px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.making{margin-bottom:12px;display:flex;align-items:center;justify-content:center;aspect-ratio:16/9;background:var(--soft);border-radius:10px;color:var(--mute);text-align:center;padding:16px}
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

export function renderMedia(m: Media): string {
  const what = m.kind === "video" ? "Video" : "Audio";
  // Relative to the page (…/m/<id>), so it works under any path the service is served at.
  const file = `${m.id}/file`;
  let main: string;
  if (m.status === "making")
    main = `<div class="making" role="status">This video is being made. That usually takes a few minutes, and this page shows it as soon as it's ready.</div>`;
  else if (m.status === "failed")
    main = `<p class="error" role="status">${esc(m.error ?? "It couldn't be made.")}</p>`;
  else
    main = `${
      m.kind === "video"
        ? `<video controls playsinline preload="metadata" src="${esc(file)}"></video>`
        : `<audio controls preload="metadata" src="${esc(file)}"></audio>`
    }
<p><a href="${esc(file)}?download">Download</a> <span class="muted">${esc(sizeInWords(m.sizeBytes ?? 0))}</span></p>`;
  const asked = m.kind === "video" ? "What was asked for" : "What it says";
  return shell(
    `${what} from a Bot`,
    `<h1>${what} from a Bot</h1>
${main}
<p class="muted">${asked}:</p>
<div class="asked">${esc(m.asked)}</div>
<p class="muted">Made by an AI model for a conversation in OpenBot. Anyone with this link can open it, until ${esc(day(m.expiresAt))}.</p>`,
    m.status === "making",
  );
}

export function renderGone(): string {
  return shell(
    "Not available",
    `<h1>This link has expired</h1>
<p class="muted">Media from a Bot stay for a few days, then they're deleted. Ask the Bot to make it again.</p>`,
  );
}

function sizeInWords(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
