/**
 * The catch-up page, rendered on the server as plain HTML with no script: every conversation with
 * something the person hasn't read, newest first, and the catch-ups they asked for.
 */
import type { CatchUpResult, Unread } from "./catchup";
import { esc } from "./web";

export type Page = {
  items: Unread[];
  complete: boolean;
  botNames: Map<string, string>;
  /** Null when OpenBot couldn't be read, with why. */
  error?: string;
  /** A line about the last press, such as catch-ups still being written. */
  notice?: string;
};

const MAX_ALL = 10;

export { MAX_ALL };

function when(iso: string | null): string {
  if (!iso) return "";
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

function catchUpBlock(r: CatchUpResult): string {
  if ("error" in r) return `<p class="error">${esc(r.error)}</p>`;
  const list = (title: string, items: string[]) =>
    items.length
      ? `<h4>${esc(title)}</h4><ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`
      : "";
  return `<div class="catchup">${list("Waiting on you", r.summary.waitingOnYou)}${list("What happened", r.summary.happened)}${list("Decided", r.summary.decided)}<p class="muted">From ${r.count} message${r.count === 1 ? "" : "s"} you hadn't read${r.partial ? ", the newest of them" : ""}. Written by an AI model: check the conversation before acting on it.</p></div>`;
}

export function renderPage(p: Page, csrf: string, openbotUrl?: string): string {
  const base = openbotUrl?.replace(/\/+$/, "");
  const form = (ids: string[], label: string) =>
    `<form method="post" action="/catch-up"><input type="hidden" name="csrf" value="${esc(csrf)}">${ids.map((id) => `<input type="hidden" name="id" value="${esc(id)}">`).join("")}<button type="submit">${esc(label)}</button></form>`;

  const rows = p.items
    .map(({ conversation: c, catchUp }) => {
      const title = c.summary ?? c.name;
      const bots = c.botIds.map((id) => p.botNames.get(id) ?? id).join(", ");
      const open = base
        ? ` <a href="${esc(`${base}/channel/${encodeURIComponent(c.id)}`)}">Open in OpenBot</a>`
        : "";
      const last = c.lastMessage
        ? `<p class="last"><span class="muted">Last:</span> ${esc(c.lastMessage.length > 220 ? `${c.lastMessage.slice(0, 220)}…` : c.lastMessage)}</p>`
        : "";
      return `<li id="c-${esc(c.id)}"><h3>${esc(title)}</h3><p class="muted">${c.shared ? "Shared conversation · " : ""}${esc(bots)} · last message ${esc(when(c.lastMessageAt))}.${open}</p>${last}${catchUp ? catchUpBlock(catchUp) : ""}${!catchUp ? form([c.id], "Catch me up") : "error" in catchUp ? form([c.id], "Try again") : ""}</li>`;
    })
    .join("");

  const waiting = p.items.filter((i) => !i.catchUp || "error" in i.catchUp);
  const all =
    waiting.length > 1
      ? form(
          waiting.slice(0, MAX_ALL).map((i) => i.conversation.id),
          waiting.length > MAX_ALL
            ? `Catch me up on the newest ${MAX_ALL}`
            : `Catch me up on all ${waiting.length}`,
        )
      : "";

  const notice = p.notice
    ? `<p class="error" role="status">${esc(p.notice)}</p>`
    : "";
  const body = p.error
    ? `<p class="error">${esc(p.error)}</p>`
    : p.items.length
      ? `${all}<ul class="convs">${rows}</ul>`
      : `<p class="muted">You're caught up: nothing has been said since you last read each conversation.</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Catch up</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111214);--ink:light-dark(#111214,#ececee);--mute:light-dark(#5c5f66,#9a9ca3);--rule:light-dark(#e3e4e7,#2a2c30);--soft:light-dark(#f4f5f6,#1b1c1f);--accent:light-dark(#0b5d63,#5cc7cf);--bad:light-dark(#b42318,#ff8a80)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px max(16px,4vw)}
h1{font-size:32px;line-height:1.1;margin:0 0 6px}
h3{font-size:18px;margin:0 0 2px}
h4{font-size:14px;margin:10px 0 2px;color:var(--mute);font-weight:600}
p{margin:0 0 8px}
a{color:var(--accent)}
.muted{color:var(--mute)}
.error{color:var(--bad)}
.lede{color:var(--mute);margin-bottom:16px}
button{font:inherit;padding:8px 14px;border:1px solid var(--rule);border-radius:8px;background:var(--soft);color:var(--ink);cursor:pointer;min-height:40px}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
ul.convs{list-style:none;margin:16px 0 0;padding:0}
ul.convs>li{padding:16px 0;border-bottom:1px solid var(--rule)}
.last{overflow-wrap:anywhere}
.catchup{background:var(--soft);border-radius:10px;padding:10px 14px;margin-top:8px}
.catchup ul{margin:0 0 4px;padding-inline-start:20px}
</style>
</head>
<body>
<main>
<h1>Catch up</h1>
<p class="lede">Every conversation with something you haven't read, newest first. Press Catch me up for what happened, what was decided and what's waiting on you. Only you see this page, and reading it doesn't mark anything read in OpenBot.</p>
${notice}
${p.complete ? "" : `<p class="muted">You have more conversations than one page reads, so some may be missing.</p>`}
${body}
</main>
</body>
</html>`;
}
