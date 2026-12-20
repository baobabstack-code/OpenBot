/**
 * Turns one exchange's messages into runs: a Bot's finished reply, with what started its turn and
 * the steps it took.
 */
import type { Message } from "./openbot";

export type Run = {
  conversationId: string;
  messageId: string;
  botId: string;
  /** Whose turn the reply answered. */
  personId: string | null;
  /** The person's message the turn answered, or what started it when nobody typed (a routine). */
  input: string;
  /** What started the turn when nobody typed it: routine, task, handoff, goal and so on. */
  origin: string | null;
  output: string;
  status: string;
  startedAt: Date | null;
  endedAt: Date;
  /** The steps the turn took: its tool calls in a shared or group conversation, else what the run recorded beside the reply. */
  steps: unknown[];
};

/** A reply in one of these is done and won't change. */
const FINAL = new Set(["completed", "failed", "stopped"]);

type Origin = NonNullable<Message["origin"]>;

function describe(origin: Origin): string {
  const what = origin.title ?? origin.message;
  return `Started by a ${origin.kind}${what ? `: ${what}` : ""}, not typed by a person.`;
}

/**
 * The finished replies in `messages` (newest first, as OpenBot answers them) said at or after
 * `since`, and whether nothing in the exchange can still change.
 *
 * A reply is paired with the latest message of the person whose turn it answered (`personId`),
 * not with whoever spoke last, so in a shared conversation a reply is graded against its own
 * question. A turn nobody typed, such as a routine's, is paired with the line that says what
 * started it, never with an earlier person's question.
 *
 * Not returned, and so sent on a later pass: a reply still being written or waiting, and a private
 * answer its person hasn't shared. Never returned: a private answer its person kept, and a reply a
 * person declined to share.
 */
export function runsFrom(
  conversationId: string,
  messages: Message[],
  since: Date,
): { runs: Run[]; settled: boolean } {
  const runs: Run[] = [];
  let settled = true;
  const asked = new Map<string, Message>();
  let origin: Origin | null = null;
  let recorded: string[] = [];

  for (const m of [...messages].reverse()) {
    if (m.role === "person") {
      asked.set(m.personId ?? "", m);
      origin = null;
      recorded = [];
      continue;
    }
    if (m.role === "system") {
      if (m.origin) origin = m.origin;
      continue;
    }
    if (m.role === "tool") {
      recorded.push(m.text);
      continue;
    }
    if (m.role !== "bot" || !m.botId) continue;

    const started = origin;
    const steps = m.steps?.length ? m.steps : recorded;
    origin = null;
    recorded = [];

    if (!FINAL.has(m.status)) {
      settled = false;
      continue;
    }
    if (m.declined) continue;
    if (m.private && m.private.state !== "shared") {
      if (m.private.state === "held") settled = false;
      continue;
    }
    if (!m.createdAt || new Date(m.createdAt) < since) continue;

    const question = started ? null : asked.get(m.personId ?? "");
    runs.push({
      conversationId,
      messageId: m.id,
      botId: m.botId,
      personId: m.personId,
      input: started ? describe(started) : (question?.text ?? ""),
      origin: started?.kind ?? null,
      output: m.text,
      status: m.status,
      startedAt: question?.createdAt ? new Date(question.createdAt) : null,
      endedAt: new Date(m.createdAt),
      steps,
    });
  }
  return { runs, settled };
}
