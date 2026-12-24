/**
 * The group room's pages, rendered on the server as plain HTML with no script: the person's shared
 * conversations, and one conversation with its people and Bots and a box to write in. Its newest
 * messages are in a frame of their own, which reloads itself while a Bot is answering, so the box
 * keeps what the person is writing.
 */

import { esc } from "../../catch-up/src/web";
import type { Decision } from "./choose";
import type { Conversation, Member, Message } from "./openbot";
import { FINAL } from "./openbot";

/** Seconds between reloads while a Bot is answering. */
export const RELOAD_SECONDS = 4;
/** The most reloads after one message: three minutes, after which the person reloads. */
export const MAX_RELOADS = 45;

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

function shell(
  title: string,
  body: string,
  opts: { reload?: string; frame?: boolean; script?: string } = {},
): string {
  const { reload, frame, script } = opts;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${reload ? `<meta http-equiv="refresh" content="${RELOAD_SECONDS}; url=${esc(reload)}">` : ""}
<title>${esc(title)}</title>
${script ? `<script type="module" src="${esc(script)}"></script>` : ""}
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111214);--ink:light-dark(#111214,#ececee);--mute:light-dark(#5c5f66,#9a9ca3);--rule:light-dark(#e3e4e7,#2a2c30);--soft:light-dark(#f4f5f6,#1b1c1f);--accent:light-dark(#0b5d63,#5cc7cf);--bad:light-dark(#b42318,#ff8a80)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px max(16px,4vw)}
h1{font-size:32px;line-height:1.1;margin:0 0 6px;overflow-wrap:anywhere}
h2{font-size:14px;margin:20px 0 6px;color:var(--mute);font-weight:600}
h3{font-size:18px;margin:0 0 2px}
p{margin:0 0 8px}
a{color:var(--accent)}
.muted{color:var(--mute)}
.error{color:var(--bad)}
.lede{color:var(--mute);margin-bottom:16px}
button{font:inherit;padding:8px 14px;border:1px solid var(--rule);border-radius:8px;background:var(--soft);color:var(--ink);cursor:pointer;min-height:40px}
button:focus-visible,textarea:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
ul.rooms,ul.bots,ol.messages{list-style:none;margin:0;padding:0}
ul.rooms>li{padding:14px 0;border-bottom:1px solid var(--rule)}
ul.bots>li{padding:4px 0}
ol.messages>li{padding:10px 0;border-bottom:1px solid var(--rule)}
.who{font-weight:600}
.text{white-space:pre-wrap;overflow-wrap:anywhere;margin:2px 0 0}
.decision{background:var(--soft);border-radius:10px;padding:10px 14px;margin:12px 0}
.decision ul{margin:4px 0 0;padding-inline-start:20px}
form.write{margin-top:16px;display:grid;gap:10px}
textarea{font:inherit;width:100%;min-height:96px;padding:10px;border:1px solid var(--rule);border-radius:8px;background:var(--bg);color:var(--ink);resize:vertical}
fieldset{border:1px solid var(--rule);border-radius:8px;padding:8px 12px;margin:0}
legend{color:var(--mute);font-size:14px;padding:0 4px}
label.pick{display:flex;gap:8px;align-items:center;min-height:32px}
a.talk{font-weight:600}
.controls{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0}
.heard{min-height:1.6em;font-style:italic;color:var(--mute);overflow-wrap:anywhere}
ol.log{list-style:none;margin:0;padding:0}
ol.log>li{padding:10px 0;border-bottom:1px solid var(--rule)}
ol.log>li.chose{color:var(--mute)}
ol.log>li.error .who{color:var(--bad)}
iframe{width:100%;height:min(60vh,560px);border:1px solid var(--rule);border-radius:10px;background:var(--bg)}
body.frame main{padding:4px 14px}
</style>
</head>
<body${frame ? ' class="frame"' : ""}>
<main>
${body}
</main>
</body>
</html>`;
}

/** A page that says what went wrong, drawn like the others, with the way back. */
export function renderProblem(
  message: string,
  opts: { frame?: boolean; draft?: string } = {},
): string {
  const draft = opts.draft
    ? `<p class="muted">What you wrote, to copy:</p><p class="text">${esc(opts.draft)}</p>`
    : "";
  return shell(
    "Group rooms",
    `${opts.frame ? "" : `<p><a href="/">All rooms</a></p>`}<p class="error" role="status">${esc(message)}</p>${draft}`,
    { frame: opts.frame },
  );
}

export function renderRooms(p: {
  rooms: Conversation[];
  complete: boolean;
  botNames: Map<string, string>;
  error?: string;
}): string {
  const rows = p.rooms
    .map((c) => {
      const bots = c.botIds.map((id) => p.botNames.get(id) ?? id).join(", ");
      return `<li><h3><a href="/r/${esc(encodeURIComponent(c.id))}">${esc(c.summary ?? c.name)}</a></h3><p class="muted">${esc(bots || "No Bots")} · last message ${esc(when(c.lastMessageAt))}</p></li>`;
    })
    .join("");
  const body = p.error
    ? `<p class="error">${esc(p.error)}</p>`
    : p.rooms.length
      ? `<ul class="rooms">${rows}</ul>`
      : `<p class="muted">You're in no shared conversations yet. Start one in OpenBot with the Bots and people you want, then come back here.</p>`;
  return shell(
    "Group rooms",
    `<h1>Group rooms</h1>
<p class="lede">Your shared conversations. Open one and write without naming a Bot: the room decides which Bots should answer, if any, and says why. Name a Bot with @ to ask it yourself.</p>
${p.complete ? "" : `<p class="muted">You have more conversations than one page reads, so some may be missing.</p>`}
${body}`,
  );
}

export type RoomPage = {
  conversation: { id: string; name: string; summary?: string | null };
  members: Member[];
  roles: Map<string, string>;
  /** The decision for the message just sent, when this replica made it. */
  decision?: Decision;
  /** The id of the message just sent, which the messages frame waits on an answer to. */
  sent?: string;
  notice?: string;
  /** A fresh id for the next message, so sending the form twice is one message. */
  nextId: string;
  /** Whether the person may write here; a read-only member gets no box. */
  writable: boolean;
  /** Whether the message just sent asked a Bot, so the frame waits for its answer. */
  wait?: boolean;
  /** What the person wrote, kept when it couldn't be sent, and the Bots they ticked. */
  draft?: { text: string; bots: string[] };
};

function decisionBlock(d: Decision): string {
  if (d.kind === "none")
    return `<div class="decision" role="status"><p><strong>No Bot was asked.</strong> ${esc(d.because)}</p><p class="muted">Your message went to the people here. Name a Bot with @, or tick one below, to ask it.</p></div>`;
  if (d.kind === "yours")
    return `<div class="decision" role="status"><p><strong>Asked ${esc(d.asked.map((b) => b.name).join(", "))}</strong>, as you asked.</p></div>`;
  return `<div class="decision" role="status"><p><strong>Asked ${esc(d.asked.map((a) => a.bot.name).join(", "))}</strong></p><ul>${d.asked.map((a) => `<li><span class="who">${esc(a.bot.name)}:</span> ${esc(a.why)}</li>`).join("")}</ul><p class="muted">Chosen by an AI model from each Bot's role. Tick Bots below to choose yourself.</p></div>`;
}

/** Whether a Bot is still answering: a reply not finished yet, or a turn waiting for its Bot. */
export function answering(messages: Message[]): boolean {
  return messages.some((m) => m.role === "bot" && !FINAL.has(m.status));
}

/**
 * Whether the messages frame should look again: a Bot is answering, or the message just sent asked a
 * Bot and nothing from a Bot has come after it yet. Either way, at most MAX_RELOADS times.
 */
export function shouldReload(
  messages: Message[],
  wait: { sent?: string; reloads: number },
): boolean {
  if (wait.reloads >= MAX_RELOADS) return false;
  if (answering(messages)) return true;
  if (!wait.sent) return false;
  const at = messages.findIndex((m) => m.id === wait.sent);
  // Not listed yet: it is still on its way in.
  if (at < 0) return true;
  return !messages.slice(at + 1).some((m) => m.role === "bot");
}

export const roomPath = (id: string) => `/r/${encodeURIComponent(id)}`;

export function renderRoom(
  p: RoomPage,
  csrf: string,
  openbotUrl?: string,
): string {
  const c = p.conversation;
  const bots = p.members.filter((m) => m.kind === "bot");
  const people = p.members.filter((m) => m.kind === "person");
  const base = openbotUrl?.replace(/\/+$/, "");
  const open = base
    ? ` <a href="${esc(`${base}/channel/${encodeURIComponent(c.id)}`)}">Open in OpenBot</a>`
    : "";
  const botList = bots.length
    ? `<ul class="bots">${bots.map((b) => `<li><span class="who">${esc(b.name ?? b.id)}</span>${p.roles.get(b.id) ? ` <span class="muted">${esc(p.roles.get(b.id))}</span>` : ""}</li>`).join("")}</ul>`
    : `<p class="muted">No Bots are in this conversation. Add them in OpenBot.</p>`;
  const picks = bots.length
    ? `<fieldset><legend>Ask these Bots instead of letting the room choose</legend>${bots.map((b) => `<label class="pick"><input type="checkbox" name="bot" value="${esc(b.id)}"${p.draft?.bots.includes(b.id) ? " checked" : ""}> ${esc(b.name ?? b.id)}</label>`).join("")}</fieldset>`
    : "";
  const frame = `${roomPath(c.id)}/messages${p.sent && p.wait ? `?sent=${encodeURIComponent(p.sent)}&wait=1` : ""}`;
  return shell(
    c.summary ?? c.name,
    `<p><a href="/">All rooms</a></p>
<h1>${esc(c.summary ?? c.name)}</h1>
<p class="muted">${people.length} ${people.length === 1 ? "person" : "people"} and ${bots.length} Bot${bots.length === 1 ? "" : "s"}.${open}</p>
${p.writable && bots.length ? `<p><a class="talk" href="${esc(roomPath(c.id))}/call">Talk to this room</a> <span class="muted">Speak instead of typing, and hear each Bot answer.</span></p>` : ""}
<h2>Bots here</h2>
${botList}
${p.notice ? `<p class="error" role="status">${esc(p.notice)}</p>` : ""}
${p.decision ? decisionBlock(p.decision) : ""}
<h2>Newest messages, newest first</h2>
<iframe src="${esc(frame)}" title="Newest messages"></iframe>
${
  p.writable
    ? `<form class="write" method="post" action="${esc(roomPath(c.id))}/send" target="_top">
<input type="hidden" name="csrf" value="${esc(csrf)}">
<input type="hidden" name="id" value="${esc(p.nextId)}">
<label for="text" class="muted">Write to the room. Every person here sees it.</label>
<textarea id="text" name="text" required maxlength="16000">${esc(p.draft?.text ?? "")}</textarea>
${picks}
<div><button type="submit">Send</button></div>
</form>`
    : `<p class="muted" role="status">You can read this conversation but not write in it.</p>`
}`,
  );
}

/** The messages frame: the newest messages, newest first, reloading itself while it should. */
export function renderMessages(p: {
  conversationId: string;
  members: Member[];
  messages: Message[];
  me: string | null;
  sent?: string;
  reloads: number;
  error?: string;
}): string {
  const names = new Map(p.members.map((m) => [m.id, m.name]));
  const who = (m: Message) =>
    m.role === "bot"
      ? (names.get(m.botId ?? "") ?? "A Bot")
      : m.personId && m.personId === p.me
        ? "You"
        : (names.get(m.personId ?? "") ?? "Someone");
  const items = [...p.messages]
    .reverse()
    .map((m) => {
      const files = m.files?.length
        ? `<p class="muted">Sent ${m.files.length} file${m.files.length === 1 ? "" : "s"}: ${esc(m.files.map((f) => f.name).join(", "))}</p>`
        : "";
      const state =
        m.role === "bot" && !FINAL.has(m.status)
          ? ` <span class="muted">${m.status === "queued" ? "waiting to answer" : "answering…"}</span>`
          : m.status === "failed"
            ? ` <span class="error">couldn't answer</span>`
            : "";
      return `<li><span class="who">${esc(who(m))}</span> <span class="muted">${esc(when(m.createdAt))}</span>${state}${m.text ? `<p class="text">${esc(m.text)}</p>` : ""}${files}</li>`;
    })
    .join("");
  const reload =
    !p.error && shouldReload(p.messages, { sent: p.sent, reloads: p.reloads })
      ? `${roomPath(p.conversationId)}/messages?${new URLSearchParams({ ...(p.sent ? { sent: p.sent, wait: "1" } : {}), reloads: String(p.reloads + 1) })}`
      : undefined;
  const status = reload
    ? `<p class="muted" role="status">Waiting for a Bot to answer. This updates every ${RELOAD_SECONDS} seconds.</p>`
    : "";
  const body = p.error
    ? `<p class="error">${esc(p.error)}</p>`
    : p.messages.length
      ? `${status}<ol class="messages">${items}</ol>`
      : `${status}<p class="muted">Nothing has been said here yet.</p>`;
  return shell("Newest messages", body, { reload, frame: true });
}

/** Where the call page's script is served, by this page's own origin. */
export const CALL_SCRIPT = "/call.js";

/**
 * The call page: talk to a room. Its script listens, sends what was said through the room, and reads
 * each Bot's answer aloud; this page is what it works on.
 */
export function renderCall(
  p: {
    conversation: { id: string; name: string; summary?: string | null };
    bots: { id: string; name: string }[];
  },
  csrf: string,
): string {
  const c = p.conversation;
  const title = c.summary ?? c.name;
  return shell(
    `Talk: ${title}`,
    `<p><a href="${esc(roomPath(c.id))}">Back to the room</a></p>
<h1>Talk: ${esc(title)}</h1>
<div id="call" data-room="${esc(c.id)}" data-csrf="${esc(csrf)}" data-bots="${esc(JSON.stringify(p.bots.map((b) => ({ id: b.id, name: b.name }))))}">
<p class="lede">Speak, and what you say goes to the room as your message: every person here sees it. The room decides which Bots answer, and each answer is read aloud in that Bot's voice. To ask a particular Bot, say its name: the room hears it.</p>
<p class="muted" id="where">${p.bots.length} Bot${p.bots.length === 1 ? "" : "s"} here: ${esc(p.bots.map((b) => b.name).join(", ") || "none")}.</p>
<div class="controls">
<button type="button" id="start">Start talking</button>
<button type="button" id="stop" hidden>End call</button>
<button type="button" id="skip" hidden>Skip this answer</button>
</div>
<p id="status" role="status" aria-live="polite">This page needs JavaScript to listen and speak.</p>
<p class="heard" id="heard" aria-live="polite"></p>
<h2>This call, newest first</h2>
<ol class="log" id="log"></ol>
</div>`,
    { script: CALL_SCRIPT },
  );
}
