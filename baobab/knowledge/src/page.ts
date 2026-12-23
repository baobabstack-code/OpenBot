/**
 * The knowledge page, rendered on the server as plain HTML with no script: everything the person's
 * Bots know, in sections a person reads like a handbook, with a small form for each change. Every
 * value from OpenBot is escaped before it joins the HTML.
 */
import { randomUUID } from "node:crypto";
import type { Me, Memory, Skill } from "./openbot";

export type Knowledge = {
  memories: { items: Memory[]; complete: boolean } | { unavailable: string };
  skills: { items: Skill[]; complete: boolean } | { unavailable: string };
  botNames: Map<string, string>;
  /** Null when OpenBot couldn't say who the key's person is. */
  me: Me | null;
  search: string;
  /** What the last change did, for the line at the top, and which Bot recalls the fact, if one. */
  done?: string;
  doneBot?: string;
};

/** OpenBot's longest memory (updateMemory's content). */
export const MAX_MEMORY = 6000;

export const esc = (v: unknown) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] as string,
  );

function doneLine(done: string, bot: string | null): string | null {
  const who = bot ? `${bot} recalls it` : "Your Bots recall it";
  switch (done) {
    case "accepted":
      return `Accepted. ${who} from now on.`;
    case "corrected":
      return `Corrected. ${bot ? `${bot} recalls` : "Your Bots recall"} the new words from now on.`;
    case "paused":
      return "Paused. No Bot recalls it until you resume it.";
    case "resumed":
      return `Resumed. ${who} again.`;
    case "forgotten":
      return "Forgotten. No Bot recalls it again.";
    case "stale":
      return "That fact changed since you opened the page, so your correction wasn't saved. It's shown as it is now: correct it again if you need to.";
    case "gone":
      return "That fact isn't there any more.";
    case "failed":
      return "That change didn't go through. Try again.";
    default:
      return null;
  }
}

/** Where a memory came from, in OpenBot's own words, and who recalls it. */
function origin(m: Memory, botNames: Map<string, string>): string {
  const from = m.formedBy === "person" ? "You wrote this" : m.provenance;
  if (m.formedByBotId) {
    const bot = botNames.get(m.formedByBotId) ?? m.formedByBotId;
    return `${from}. Only ${bot} recalls it`;
  }
  return from;
}

function actions(m: Memory, csrf: string, search: string): string {
  // One id per form as drawn: a form sent twice is the same change, not two.
  const nonce = randomUUID();
  const hidden = (action: string) =>
    `<input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="q" value="${esc(search)}"><input type="hidden" name="nonce" value="${nonce}"><input type="hidden" name="action" value="${action}">`;
  const at = `/memories/${encodeURIComponent(m.id)}`;
  const button = (action: string, label: string) =>
    `<form method="post" action="${at}">${hidden(action)}<button type="submit">${esc(label)}</button></form>`;
  const backend = m.formedBy === "intelligence";
  const waiting = m.reviewState === "unreviewed";
  const parts: string[] = [];
  if (waiting && !backend) parts.push(button("accept", "Accept"));
  parts.push(
    `<details><summary>Correct</summary><form method="post" action="${at}">${hidden("correct")}<input type="hidden" name="updatedAt" value="${esc(m.updatedAt)}"><label>New words<textarea name="content" rows="3" required maxlength="${MAX_MEMORY}">${esc(m.content)}</textarea></label><button type="submit">${waiting && !backend ? "Save and accept" : "Save"}</button></form></details>`,
  );
  // A memory only the backend holds can be corrected or forgotten, not paused.
  if (!backend) {
    if (!m.enabled) parts.push(button("resume", "Resume"));
    else if (!waiting) parts.push(button("pause", "Pause"));
  }
  parts.push(
    `<details><summary>Forget</summary><p>No Bot will recall this again. This can't be undone.</p>${button("forget", "Forget it")}</details>`,
  );
  return `<div class="actions">${parts.join("")}</div>`;
}

function item(
  m: Memory,
  botNames: Map<string, string>,
  csrf: string,
  search: string,
): string {
  const paused = m.enabled ? "" : ' <span class="tag">Paused</span>';
  const link = m.sourceLink?.startsWith("https://")
    ? ` <a href="${esc(m.sourceLink)}" rel="noreferrer">Open the source</a>`
    : "";
  return `<li id="m-${esc(m.id)}"><p class="fact">${esc(m.content)}${paused}</p><p class="muted">${esc(origin(m, botNames))}.${link}</p>${actions(m, csrf, search)}</li>`;
}

const note = (why: string) => `<p class="muted">${esc(why)}</p>`;

function skillLine(s: Skill, k: Knowledge, base: string | undefined): string {
  const page = (path: string) =>
    base ? ` <a href="${esc(`${base}${path}`)}">Change it in OpenBot</a>` : "";
  if (s.ownerId === null)
    return k.me?.admin
      ? `Your organization's.${page(`/admin/skills/${encodeURIComponent(s.slug)}`)}`
      : "Your organization's. An admin changes it.";
  if (k.me && s.ownerId === k.me.id)
    return `Yours.${page(`/skills/${encodeURIComponent(s.slug)}`)}`;
  if (!k.me)
    return `Yours or shared with you.${page(`/skills/${encodeURIComponent(s.slug)}`)}`;
  return "Shared with a team you're in. Its owner changes it.";
}

export function renderKnowledge(
  k: Knowledge,
  csrf: string,
  openbotUrl?: string,
): string {
  const base = openbotUrl?.replace(/\/+$/, "");
  const q = k.search;
  let sections = "";
  if ("unavailable" in k.memories) {
    sections = note(k.memories.unavailable);
  } else {
    const items = k.memories.items;
    const list = (ms: Memory[]) =>
      `<ul class="facts">${ms.map((m) => item(m, k.botNames, csrf, q)).join("")}</ul>`;
    const backend = items.filter((m) => m.formedBy === "intelligence");
    const rest = items.filter((m) => m.formedBy !== "intelligence");
    const waiting = rest.filter((m) => m.reviewState === "unreviewed");
    const all = rest.filter(
      (m) => m.reviewState !== "unreviewed" && !m.formedByBotId,
    );
    const learned = new Map<string, Memory[]>();
    for (const m of rest)
      if (m.reviewState !== "unreviewed" && m.formedByBotId)
        learned.set(m.formedByBotId, [
          ...(learned.get(m.formedByBotId) ?? []),
          m,
        ]);
    if (waiting.length)
      sections += `<section aria-labelledby="review"><h2 id="review">Waiting for you (${waiting.length})</h2><p>Your Bots noticed these, or read them in from your apps. No Bot recalls one until you accept it.</p>${list(waiting)}</section>`;
    sections += `<section aria-labelledby="shared"><h2 id="shared">What all your Bots know</h2><p>About you, your work and your business. Every Bot of yours recalls these.</p>${all.length ? list(all) : note(q ? "Nothing here matches." : "Nothing yet. Tell any Bot something to remember, or write it in OpenBot's Memory.")}</section>`;
    if (learned.size)
      sections += `<section aria-labelledby="learned"><h2 id="learned">What one Bot has learned</h2><p>Facts a Bot picked up while working. Only that Bot recalls them.</p>${[
        ...learned,
      ]
        .map(
          ([botId, ms]) =>
            `<h3>${esc(k.botNames.get(botId) ?? botId)}</h3>${list(ms)}`,
        )
        .join("")}</section>`;
    if (backend.length)
      sections += `<section aria-labelledby="backend"><h2 id="backend">Kept in OpenBot's memory service</h2><p>OpenBot's memory service holds these for you without a record of which Bot formed them. You can correct or forget them, not pause them.</p>${list(backend)}</section>`;
    if (!k.memories.complete)
      sections =
        note(
          "There were more facts than one page reads, so some aren't shown. Search to find the rest.",
        ) + sections;
  }

  let skills: string;
  if ("unavailable" in k.skills) {
    skills = note(k.skills.unavailable);
  } else {
    const term = q.trim().toLowerCase();
    const shown = k.skills.items.filter(
      (s) =>
        !term ||
        `${s.title} ${s.summary} ${s.instructions}`
          .toLowerCase()
          .includes(term),
    );
    skills =
      (k.skills.complete
        ? ""
        : note(
            "There were more skills than one page reads, so some aren't shown, and a search may miss them.",
          )) +
      (shown.length
        ? `<ul class="skills">${shown
            .map((s) => {
              const bots = s.botIds
                .map((id) => k.botNames.get(id) ?? id)
                .join(", ");
              return `<li><h3>${esc(s.title)} <span class="muted">/${esc(s.slug)}</span></h3><p>${esc(s.summary)}</p><p class="muted">${skillLine(s, k, base)}${bots ? ` Used by ${esc(bots)}.` : " On no Bot yet."}</p><details><summary>How it's done</summary><div class="steps">${esc(s.instructions)}</div></details></li>`;
            })
            .join("")}</ul>`
        : note(q ? "No skill matches." : "No skills yet."));
  }

  const bot = k.doneBot ? (k.botNames.get(k.doneBot) ?? k.doneBot) : null;
  const flash = k.done ? doneLine(k.done, bot) : null;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>What your Bots know</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111214);--ink:light-dark(#111214,#ececee);--mute:light-dark(#5c5f66,#9a9ca3);--rule:light-dark(#e3e4e7,#2a2c30);--soft:light-dark(#f4f5f6,#1b1c1f);--accent:light-dark(#0b5d63,#5cc7cf)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px max(16px,4vw)}
h1{font-size:32px;line-height:1.1;margin:0 0 6px}
h2{font-size:22px;margin:36px 0 4px}
h3{font-size:17px;margin:18px 0 4px}
p{margin:0 0 10px}
a{color:var(--accent)}
.muted{color:var(--mute)}
.lede{color:var(--mute);margin-bottom:16px}
.sr{position:absolute;left:-9999px}
form.search{display:flex;gap:8px;margin:0 0 8px}
input[type=search]{flex:1;font:inherit;padding:10px 12px;border:1px solid var(--rule);border-radius:8px;background:var(--bg);color:var(--ink);min-height:44px}
button{font:inherit;padding:8px 14px;border:1px solid var(--rule);border-radius:8px;background:var(--soft);color:var(--ink);cursor:pointer;min-height:40px}
button:focus-visible,summary:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.status{padding:10px 12px;border-radius:8px;background:var(--soft);margin:12px 0}
ul.facts,ul.skills{list-style:none;margin:8px 0 0;padding:0}
ul.facts li,ul.skills li{padding:14px 0;border-bottom:1px solid var(--rule)}
.fact{font-size:17px;margin-bottom:4px;white-space:pre-wrap}
.tag{font-size:13px;padding:1px 8px;border-radius:999px;background:var(--soft);color:var(--mute);vertical-align:middle}
.actions{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start;margin-top:6px}
.actions form{margin:0}
details summary{display:inline-block;cursor:pointer;padding:8px 14px;border:1px solid var(--rule);border-radius:8px;list-style:none;min-height:40px}
details summary::-webkit-details-marker{display:none}
details[open]{flex-basis:100%}
details form,details p{margin-top:8px}
label{display:block;font-size:14px;color:var(--mute)}
textarea{display:block;width:100%;font:inherit;margin:4px 0 8px;padding:8px;border:1px solid var(--rule);border-radius:8px;background:var(--bg);color:var(--ink)}
.steps{white-space:pre-wrap;background:var(--soft);padding:10px 12px;border-radius:8px;margin-top:8px}
</style>
</head>
<body>
<main>
<h1>What your Bots know</h1>
<p class="lede">Everything your Bots recall about you and your work, and how they do their jobs. Correct anything that's wrong: the Bots that recall it use the change from their next message.</p>
<form class="search" method="get" action="/" role="search"><label class="sr" for="q">Search what your Bots know</label><input type="search" id="q" name="q" value="${esc(q)}" placeholder="Search facts and skills" maxlength="200"><button type="submit">Search</button></form>
${q ? `<p class="muted">Showing what matches “${esc(q)}”. <a href="/">Show everything</a></p>` : ""}
<div role="status" aria-live="polite">${flash ? `<p class="status">${esc(flash)}</p>` : ""}</div>
${sections}
<section aria-labelledby="skills"><h2 id="skills">How your Bots do their jobs</h2><p>The skills your Bots follow when a task fits one.</p>${skills}</section>
</main>
</body>
</html>`;
}
