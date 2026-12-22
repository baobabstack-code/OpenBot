/**
 * One view of the key holder's Bots: for each, its runs and failures and estimated spend (OpenBot),
 * how its replies are grading (Langfuse, through baobab/evals-scores' reader), and what is waiting
 * on the person or stuck (approvals, and what their Chief of Staff sees in flight).
 */
import { grades, type LangfuseConfig } from "../../evals-scores/src/scores";
import type { Fact, OpenBot } from "./openbot";

const DAY = 24 * 3600 * 1000;

export type Days = 7 | 30 | 90;

/** In-flight facts that need someone: everything but a task that finished. */
const BLOCKING = new Set([
  "task_failed",
  "task_needs_input",
  "task_stalled",
  "approval_waiting",
  "handoff_stalled",
  "run_failed",
  "connection_broken",
  "bot_unavailable",
]);

export type UsageCell =
  | {
      runs: number;
      previousRuns: number;
      failed: number;
      conversations: number;
      spendUsd: number;
      previousSpendUsd: number;
    }
  | { unavailable: string };

export type QualityCell =
  | {
      passRate: number;
      decided: number;
      previousPassRate: number | null;
      complete: boolean;
    }
  | { graded: 0; runs: number }
  | { error: string };

export type Row = {
  bot: { id: string; name: string };
  usage: UsageCell;
  /** Absent when Langfuse isn't set up. */
  quality?: QualityCell;
  approvals: number;
  issues: Fact[];
};

export type Fleet = {
  days: Days;
  rows: Row[];
  /** In-flight facts not about one of the person's Bots, such as a broken app connection. */
  other: Fact[];
  /** False when a list was too long to read whole; the page says so. */
  complete: boolean;
  at: Date;
};

async function quality(
  config: LangfuseConfig,
  botId: string,
  days: Days,
  now: Date,
): Promise<QualityCell> {
  try {
    const from = new Date(now.getTime() - days * DAY);
    const [current, previous] = await Promise.all([
      grades(config, botId, { from, to: now }),
      grades(config, botId, {
        from: new Date(from.getTime() - days * DAY),
        to: from,
      }),
    ]);
    const rate = (gs: typeof current.grades) => {
      let passed = 0;
      let decided = 0;
      for (const g of gs) {
        passed += g.passed ?? 0;
        decided += (g.passed ?? 0) + (g.failed ?? 0);
      }
      return { passed, decided };
    };
    const now_ = rate(current.grades);
    if (now_.decided === 0) return { graded: 0, runs: current.runs };
    const before = rate(previous.grades);
    return {
      passRate: now_.passed / now_.decided,
      decided: now_.decided,
      previousPassRate: before.decided ? before.passed / before.decided : null,
      complete: current.complete,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const attention = (r: Row) =>
  r.approvals + r.issues.length + ("failed" in r.usage ? r.usage.failed : 0);

export async function fleet(
  openbot: OpenBot,
  langfuse: LangfuseConfig | undefined,
  days: Days,
  now = new Date(),
): Promise<Fleet> {
  const [bots, approvals, inFlight] = await Promise.all([
    openbot.myBots(),
    openbot.waitingApprovals(),
    openbot.inFlight(),
  ]);
  const mine = new Set(bots.map((b) => b.id));
  const blocking = inFlight.items.filter((f) => BLOCKING.has(f.kind));

  const rows = await Promise.all(
    bots.map(async (b): Promise<Row> => {
      const [u, q] = await Promise.all([
        openbot.usage(b.id, days),
        langfuse ? quality(langfuse, b.id, days, now) : undefined,
      ]);
      return {
        bot: { id: b.id, name: b.name },
        usage:
          "usage" in u
            ? {
                runs: u.usage.runs.value,
                previousRuns: u.usage.runs.previous,
                failed: u.usage.runs.failed,
                conversations: u.usage.conversations.value,
                spendUsd: u.usage.spend.estimatedUsd,
                previousSpendUsd: u.usage.spend.previousUsd,
              }
            : u,
        ...(q ? { quality: q } : {}),
        approvals: approvals.items.filter((a) => a.action.botId === b.id)
          .length,
        issues: blocking.filter((f) => f.botId === b.id),
      };
    }),
  );
  // Most in need of the person first, then by name.
  rows.sort(
    (a, b) =>
      attention(b) - attention(a) || a.bot.name.localeCompare(b.bot.name),
  );
  return {
    days,
    rows,
    other: blocking.filter((f) => !f.botId || !mine.has(f.botId)),
    complete: approvals.complete && inFlight.complete,
    at: now,
  };
}
