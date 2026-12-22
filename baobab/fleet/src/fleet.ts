/**
 * One view of the Bots the key's person owns: for each, its runs and failures and estimated spend
 * (OpenBot), how its replies are grading (Langfuse, through baobab/evals-scores' reader), and what
 * is waiting on the person or stuck (approvals, and what their Chief of Staff sees in flight).
 *
 * One Bot's read failing never fails the page: its cell says why, and the rest is shown.
 */
import { grades, type LangfuseConfig } from "../../evals-scores/src/scores";
import { CONCURRENCY, type Fact, mapLimit, type OpenBot } from "./openbot";

const DAY = 24 * 3600 * 1000;

export type Days = 7 | 30 | 90;

/**
 * In-flight facts that need someone: everything but a finished task. Not approval_waiting either:
 * every pending approval is already counted from the approvals list, and these are the same ones.
 */
const BLOCKING = new Set([
  "task_failed",
  "task_needs_input",
  "task_stalled",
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
      /** Replies with a pass or fail; each reply once, however many rubrics graded it. */
      decided: number;
      passRate: number;
      previousPassRate: number | null;
      complete: boolean;
    }
  | {
      /** Grades, but none pass or fail (only scores, or other labels). */
      graded: number;
      decided: 0;
      complete: boolean;
    }
  | { graded: 0; runs: number; complete: boolean }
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
  /** Waiting on the person, but not about one of their Bots. */
  other: {
    facts: Fact[];
    approvals: { botId: string; botName: string; count: number }[];
  };
  /** False when a list was too long to read whole; the page says so. */
  complete: boolean;
  at: Date;
};

/**
 * The days getBotUsage counts: the last `days` UTC days ending today, today so far included, and
 * the same number of whole days before. Grades are read over the same spans.
 */
export function windows(days: Days, now: Date) {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const from = new Date(today - (days - 1) * DAY);
  return {
    current: { from, to: now },
    previous: { from: new Date(from.getTime() - days * DAY), to: from },
  };
}

async function quality(
  config: LangfuseConfig,
  botId: string,
  days: Days,
  now: Date,
): Promise<QualityCell> {
  try {
    const w = windows(days, now);
    const [current, previous] = await Promise.all([
      grades(config, botId, w.current),
      grades(config, botId, w.previous),
    ]);
    const complete = current.complete && previous.complete;
    const decided = current.replies.passed + current.replies.failed;
    if (decided === 0)
      return current.replies.graded
        ? { graded: current.replies.graded, decided: 0, complete }
        : { graded: 0, runs: current.runs, complete };
    const before = previous.replies.passed + previous.replies.failed;
    return {
      decided,
      passRate: current.replies.passed / decided,
      previousPassRate: before ? previous.replies.passed / before : null,
      complete,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export const attention = (r: Row) =>
  r.approvals + r.issues.length + ("failed" in r.usage ? r.usage.failed : 0);

export async function fleet(
  openbot: OpenBot,
  langfuse: LangfuseConfig | undefined,
  days: Days,
  now = new Date(),
): Promise<Fleet> {
  const [owned, approvals, inFlight] = await Promise.all([
    openbot.ownedBots(),
    openbot.waitingApprovals(),
    openbot.inFlight(),
  ]);
  const mine = new Set(owned.bots.map((b) => b.id));
  const blocking = inFlight.items.filter((f) => BLOCKING.has(f.kind));

  const rows = await mapLimit(
    owned.bots,
    CONCURRENCY,
    async (b): Promise<Row> => {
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
    },
  );
  // Most in need of the person first, then by name.
  rows.sort(
    (a, b) =>
      attention(b) - attention(a) || a.bot.name.localeCompare(b.bot.name),
  );

  const otherApprovals = new Map<string, number>();
  for (const a of approvals.items)
    if (!mine.has(a.action.botId))
      otherApprovals.set(
        a.action.botId,
        (otherApprovals.get(a.action.botId) ?? 0) + 1,
      );

  return {
    days,
    rows,
    other: {
      facts: blocking.filter((f) => !f.botId || !mine.has(f.botId)),
      approvals: [...otherApprovals].map(([botId, count]) => ({
        botId,
        botName: owned.names.get(botId) ?? botId,
        count,
      })),
    },
    complete: owned.complete && approvals.complete && inFlight.complete,
    at: now,
  };
}
