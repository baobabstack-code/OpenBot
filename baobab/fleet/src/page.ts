/**
 * The fleet page, rendered on the server as plain HTML: one table, a row per Bot, most in need of
 * the person first. Every value from OpenBot or Langfuse is escaped before it joins the HTML.
 */

import type { Fleet, QualityCell, Row, UsageCell } from "./fleet";
import type { Fact } from "./openbot";

const esc = (v: unknown) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] as string,
  );

const usd = (n: number) => `$${n.toFixed(2)}`;
const pct = (r: number) => `${Math.round(r * 100)}%`;

function change(
  now: number,
  before: number,
  unit: (n: number) => string,
): string {
  if (before === 0) return now === 0 ? "" : "new";
  const d = Math.round(((now - before) / before) * 100);
  return d === 0
    ? `same as ${unit(before)}`
    : `${d > 0 ? "+" : ""}${d}% vs ${unit(before)}`;
}

const UNAVAILABLE: Record<string, string> = {
  BOT_ADMIN_OFF: "Not available: this OpenBot doesn't offer Bot Admin",
  PERMISSION_DENIED: "Not available to this key",
  RATE_LIMITED: "Not read: OpenBot asked to slow down. Reload in a minute",
  ERROR: "Couldn't read it this time. Reload to try again",
};

function usageCells(u: UsageCell): string {
  if ("unavailable" in u) {
    const why =
      UNAVAILABLE[u.unavailable] ?? `Not available (${u.unavailable})`;
    return `<td colspan="2" class="muted" data-l="Runs and spend">${esc(why)}</td>`;
  }
  const runs = `${u.runs} runs${u.failed ? `, <strong class="bad">${u.failed} failed</strong>` : ""}<small>${esc(change(u.runs, u.previousRuns, String))}</small>`;
  const spend = `${usd(u.spendUsd)}<small>${esc(change(u.spendUsd, u.previousSpendUsd, usd))}</small>`;
  return `<td data-l="Runs">${runs}</td><td data-l="Estimated spend">${spend}</td>`;
}

function qualityCell(q: QualityCell | undefined): string {
  if (!q) return `<td class="muted" data-l="Pass rate">Not set up</td>`;
  if ("error" in q)
    return `<td class="muted" data-l="Pass rate" title="${esc(q.error)}">Couldn't read Langfuse</td>`;
  const partial = q.complete ? "" : " (partial)";
  if ("graded" in q && q.graded > 0)
    return `<td class="muted" data-l="Pass rate">${q.graded} graded, none pass or fail${partial}</td>`;
  if ("runs" in q)
    return `<td class="muted" data-l="Pass rate">${q.runs ? `${q.runs} runs, none graded` : "Nothing graded"}${partial}</td>`;
  if (!("passRate" in q))
    return `<td class="muted" data-l="Pass rate">Nothing graded</td>`;
  const before =
    q.previousPassRate === null
      ? "nothing graded before"
      : (() => {
          const d = Math.round((q.passRate - q.previousPassRate) * 100);
          return d === 0
            ? `same as ${pct(q.previousPassRate)}`
            : `${d > 0 ? "up" : "down"} ${Math.abs(d)} points from ${pct(q.previousPassRate)}`;
        })();
  const cls = q.passRate < 0.8 ? ' class="bad"' : "";
  return `<td data-l="Pass rate"><strong${cls}>${pct(q.passRate)} passed</strong> of ${q.decided}${partial}<small>${esc(before)}</small></td>`;
}

function link(base: string | undefined, path: string, text: string): string {
  return base ? `<a href="${esc(base + path)}">${esc(text)}</a>` : esc(text);
}

function fact(f: Fact, base: string | undefined): string {
  const where = f.conversationId
    ? `/channel/${encodeURIComponent(f.conversationId)}`
    : f.kind === "connection_broken"
      ? "/connections"
      : null;
  const title = where ? link(base, where, f.title) : esc(f.title);
  return `<li>${title}${f.detail ? ` <span class="muted">${esc(f.detail)}</span>` : ""}</li>`;
}

function waitingCell(r: Row, base: string | undefined): string {
  if (!r.approvals && !r.issues.length)
    return `<td class="muted" data-l="Waiting or stuck">Nothing</td>`;
  const items: string[] = [];
  if (r.approvals)
    items.push(
      `<li>${link(base, `/bots/${encodeURIComponent(r.bot.id)}/approvals`, `${r.approvals} approval${r.approvals === 1 ? "" : "s"} waiting on you`)}</li>`,
    );
  for (const f of r.issues) items.push(fact(f, base));
  return `<td data-l="Waiting or stuck"><ul>${items.join("")}</ul></td>`;
}

export function renderFleet(f: Fleet, openbotUrl?: string): string {
  const base = openbotUrl?.replace(/\/+$/, "");
  let runs = 0;
  let failed = 0;
  let spend = 0;
  let usageKnown = 0;
  for (const r of f.rows)
    if ("runs" in r.usage) {
      usageKnown++;
      runs += r.usage.runs;
      failed += r.usage.failed;
      spend += r.usage.spendUsd;
    }
  const waiting =
    f.rows.reduce((n, r) => n + r.approvals + r.issues.length, 0) +
    f.other.facts.length +
    f.other.approvals.reduce((n, a) => n + a.count, 0);
  // Totals over only the Bots whose usage could be read say so.
  const of =
    usageKnown < f.rows.length
      ? ` (${usageKnown} of ${f.rows.length} Bots)`
      : "";

  const figures = [
    ["Bots", String(f.rows.length)],
    ...(usageKnown
      ? [
          [`Runs${of}`, `${runs}${failed ? ` (${failed} failed)` : ""}`],
          [`Estimated spend${of}`, usd(spend)],
        ]
      : []),
    ["Waiting on you", String(waiting)],
  ]
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
    .join("");

  const periods = ([7, 30, 90] as const)
    .map((d) =>
      d === f.days
        ? `<a aria-current="page" href="?days=${d}">${d} days</a>`
        : `<a href="?days=${d}">${d} days</a>`,
    )
    .join("");

  // On a phone each cell is a label beside its content, so the content is one element.
  const cell = (html: string) =>
    html.replace(
      /(<td[^>]*data-l="[^"]*"[^>]*>)([\s\S]*?)(<\/td>)/g,
      "$1<div>$2</div>$3",
    );
  const rows = f.rows
    .map(
      (r) =>
        `<tr><th scope="row">${link(base, `/bots/${encodeURIComponent(r.bot.id)}`, r.bot.name)}</th>${cell(usageCells(r.usage) + qualityCell(r.quality) + waitingCell(r, base))}</tr>`,
    )
    .join("");

  const otherItems = [
    ...f.other.approvals.map(
      (a) =>
        `<li>${link(base, `/bots/${encodeURIComponent(a.botId)}/approvals`, `${a.count} approval${a.count === 1 ? "" : "s"} waiting on you`)} <span class="muted">for ${esc(a.botName)}, a Bot you don't own</span></li>`,
    ),
    ...f.other.facts.map((x) => fact(x, base)),
  ];
  const other = otherItems.length
    ? `<section aria-labelledby="other"><h2 id="other">Also waiting on you</h2><ul>${otherItems.join("")}</ul></section>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Your Bots</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111214);--ink:light-dark(#111214,#ececee);--mute:light-dark(#5c5f66,#9a9ca3);--rule:light-dark(#e3e4e7,#2a2c30);--bad:light-dark(#b42318,#ff8a80);--accent:light-dark(#0b5d63,#5cc7cf)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:1200px;margin:0 auto;padding:24px max(16px,4vw)}
h1{font-size:32px;line-height:1.1;margin:0 0 4px}
h2{font-size:20px;margin:32px 0 8px}
p{margin:0 0 16px;color:var(--mute)}
a{color:var(--accent)}
nav{display:flex;gap:8px;margin:16px 0}
nav a{padding:6px 12px;border:1px solid var(--rule);border-radius:6px;text-decoration:none}
nav a[aria-current]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
dl{display:flex;flex-wrap:wrap;gap:12px 40px;margin:16px 0 24px}
dt{color:var(--mute);font-size:14px}
dd{margin:0;font-size:28px;font-weight:600}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse}
th,td{text-align:start;vertical-align:top;padding:12px 10px;border-bottom:1px solid var(--rule)}
thead th{font-size:14px;color:var(--mute);font-weight:500}
td small{display:block;color:var(--mute);font-size:13px}
ul{margin:0;padding-inline-start:18px}
.muted{color:var(--mute)}
.bad{color:var(--bad)}
@media(max-width:640px){thead{display:none}tbody tr{display:block;padding:12px 0;border-bottom:1px solid var(--rule)}tbody th{display:block;border:0;padding:0 0 6px;font-size:18px}tbody td{display:grid;grid-template-columns:8.5em 1fr;gap:8px;border:0;padding:4px 0}tbody td::before{content:attr(data-l);color:var(--mute);font-size:14px}tbody td[colspan]{grid-template-columns:1fr}tbody td[colspan]::before{content:none}}
</style>
</head>
<body>
<main>
<h1>Your Bots</h1>
<p>The last ${f.days} days, against the ${f.days} days before. Read at ${esc(f.at.toISOString().slice(0, 16).replace("T", " "))} UTC.${f.complete ? "" : " Some lists were too long to read whole, so counts may be low."}</p>
<nav aria-label="Period">${periods}</nav>
<dl>${figures}</dl>
<p>Most in need of you first. Spend is OpenBot's estimate at each model's list price; pass rate is from your rubrics in Langfuse.</p>
<div class="scroll">
<table>
<thead><tr><th scope="col">Bot</th><th scope="col">Runs</th><th scope="col">Estimated spend</th><th scope="col">Pass rate</th><th scope="col">Waiting or stuck</th></tr></thead>
<tbody>${rows || `<tr><td colspan="5" class="muted">You don't own any Bots yet.</td></tr>`}</tbody>
</table>
</div>
${other}
</main>
</body>
</html>`;
}
