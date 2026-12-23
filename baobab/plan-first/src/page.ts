/**
 * The plan-first page, rendered on the server as plain HTML with no script: each Bot the person owns
 * with its Plan first switch, and their `/plan-first` skill.
 */
import { esc } from "../../catch-up/src/web";
import { SKILL } from "./procedure";

export type BotRow = {
  id: string;
  name: string;
  /** On, off, or why the switch can't be read. */
  state:
    | {
        on: boolean;
        where: "file" | "instructions" | "description";
        empty?: boolean;
      }
    | { unavailable: string };
};

export type Page = {
  bots: BotRow[];
  /** False when there were more Bots than one page reads. */
  complete: boolean;
  /** mine: the person's own skill exists; taken: a skill with that slug that isn't theirs. */
  skill: "mine" | "missing" | "taken" | "unknown";
  done?: string;
  openbotUrl?: string;
  error?: string;
};

const DONE: Record<string, string> = {
  on: "Plan first is on. From its next conversation, the Bot plans and asks before changing anything.",
  off: "Plan first is off. The Bot goes back to acting straight away, asking only where your approvals say.",
  installed:
    "The /plan-first skill is yours now. Put it on a Bot from Skills in OpenBot to use it there.",
  "too-long":
    "That Bot's instructions are too long to add plan-first to. Shorten them in OpenBot first.",
  refused:
    "OpenBot didn't let that change through: this Bot's instructions may be set in the deployment's package, or need its owner or a Bot admin. Nothing was changed.",
  taken:
    "Someone already has a skill called /plan-first, so it wasn't replaced.",
  changed:
    "That Bot's instructions changed while you were switching, so nothing was written. Look at them again and switch once more if you still want to.",
  damaged:
    "That Bot's instructions have a damaged plan-first block, so nothing was changed. Fix it in OpenBot first.",
  empty:
    "That Bot's instructions are empty. Write what it should do in OpenBot first; plan-first is added to its instructions, not in place of them.",
  elsewhere:
    "That Bot keeps its instructions on a screen of its own in OpenBot, so nothing was changed.",
  failed: "That change didn't go through. Try again.",
};

const WHERE: Record<string, string> = {
  file: "in its INSTRUCTIONS.md",
  instructions: "in its instructions",
  description: "in its description",
};

export function renderPage(p: Page, csrf: string): string {
  const base = p.openbotUrl?.replace(/\/+$/, "");
  const form = (action: string, label: string, extra = "") =>
    `<form method="post" action="${esc(action)}"><input type="hidden" name="csrf" value="${esc(csrf)}">${extra}<button type="submit">${esc(label)}</button></form>`;

  const rows = p.bots
    .map((b) => {
      const link = base
        ? `<a href="${esc(`${base}/bots/${encodeURIComponent(b.id)}`)}">${esc(b.name)}</a>`
        : esc(b.name);
      if ("unavailable" in b.state)
        return `<li id="b-${esc(b.id)}"><h3>${link}</h3><p class="muted">${esc(b.state.unavailable)}</p></li>`;
      const at = `/bots/${encodeURIComponent(b.id)}/plan-first`;
      if (!b.state.on && b.state.empty)
        return `<li id="b-${esc(b.id)}"><h3>${link}</h3><p><span class="state">Plan first: Off</span> <span class="muted">Its instructions are empty: write what it should do in OpenBot first.</span></p></li>`;
      const control = b.state.on
        ? form(at, "Turn off", '<input type="hidden" name="to" value="off">')
        : form(at, "Turn on", '<input type="hidden" name="to" value="on">');
      return `<li id="b-${esc(b.id)}"><h3>${link}</h3><p><span class="state ${b.state.on ? "on" : ""}">Plan first: ${b.state.on ? "On" : "Off"}</span> <span class="muted">${b.state.on ? `Written ${WHERE[b.state.where]}.` : ""}</span></p>${control}</li>`;
    })
    .join("");

  const skillLink = base
    ? ` <a href="${esc(`${base}/skills/${SKILL.slug}`)}">Put it on a Bot in OpenBot</a>`
    : "";
  const skill =
    p.skill === "mine"
      ? `<p>Your <code>/${SKILL.slug}</code> skill is installed.${skillLink}</p>`
      : p.skill === "taken"
        ? `<p class="muted">Someone already has a skill called <code>/${SKILL.slug}</code>, so this page won't replace it.</p>`
        : p.skill === "missing"
          ? `<p>Install <code>/${SKILL.slug}</code> as your own skill, then put it on the Bots you want it on.</p>${form("/skill", "Install /plan-first")}`
          : `<p class="muted">Couldn't read your skills from OpenBot. Reload to try again.</p>`;

  const flash = p.done && DONE[p.done] ? DONE[p.done] : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Plan first</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111214);--ink:light-dark(#111214,#ececee);--mute:light-dark(#5c5f66,#9a9ca3);--rule:light-dark(#e3e4e7,#2a2c30);--soft:light-dark(#f4f5f6,#1b1c1f);--accent:light-dark(#0b5d63,#5cc7cf);--on:light-dark(#0b5d63,#5cc7cf)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px max(16px,4vw)}
h1{font-size:32px;line-height:1.1;margin:0 0 6px}
h2{font-size:22px;margin:32px 0 6px}
h3{font-size:18px;margin:0 0 4px}
p{margin:0 0 8px}
a{color:var(--accent)}
code{background:var(--soft);padding:1px 6px;border-radius:6px}
.muted{color:var(--mute)}
.lede{color:var(--mute);margin-bottom:16px}
.status{padding:10px 12px;border-radius:8px;background:var(--soft);margin:12px 0}
.state{font-weight:600}
.state.on{color:var(--on)}
button{font:inherit;padding:8px 14px;border:1px solid var(--rule);border-radius:8px;background:var(--soft);color:var(--ink);cursor:pointer;min-height:40px}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
ul.bots{list-style:none;margin:8px 0 0;padding:0}
ul.bots li{padding:14px 0;border-bottom:1px solid var(--rule)}
ol{padding-inline-start:20px}
</style>
</head>
<body>
<main>
<h1>Plan first</h1>
<p class="lede">A Bot in plan-first looks around without changing anything, posts a numbered plan, and asks you Go ahead, Change it or Cancel before it acts. Your approval cards still stop every write it then makes.</p>
<div role="status" aria-live="polite">${flash ? `<p class="status">${esc(flash)}</p>` : ""}</div>
<h2>Always plan first</h2>
<p class="muted">Turn it on for a Bot that should plan every job that changes something. It's written into the Bot's standing instructions, and turning it off takes out exactly what it added.</p>
${p.complete ? "" : `<p class="muted">You can manage more Bots than one page reads, so some aren't listed.</p>`}
${p.error ? `<p class="muted">${esc(p.error)}</p>` : p.bots.length ? `<ul class="bots">${rows}</ul>` : `<p class="muted">You don't own any Bots yet.</p>`}
<h2>Plan one request: /plan-first</h2>
${skill}
<details><summary>What a Bot does in plan-first</summary><ol><li>Looks around using only tools that read.</li><li>Posts a numbered plan: each step, the app it uses, and what it would change or send.</li><li>Asks on its question card: Go ahead, Change it or Cancel.</li><li>Changes nothing until you choose Go ahead, then follows the plan as agreed.</li></ol></details>
</main>
</body>
</html>`;
}
