/**
 * What the person hasn't read, and catch-ups for it. A catch-up is written only when asked for, and
 * kept while the unread messages are exactly what it covered (the same messages, each in the same
 * state, a reply that finished included), so reloading the page sends nothing to the model.
 */
import type { LanguageModel } from "ai";
import type { Conversation, Message, OpenBot } from "./openbot";
import { type Summary, summarize, transcript } from "./summarize";

export type CatchUpResult =
  | { summary: Summary; count: number; partial: boolean; at: Date }
  | { error: string; at: Date };

export type Unread = {
  conversation: Conversation;
  /** The catch-up written for what's unread now, if one was asked for. */
  catchUp?: CatchUpResult;
};

/** Whether something was said after the person last read the conversation, by OpenBot's marker. */
export const isUnread = (c: Conversation) =>
  c.lastMessageAt !== null &&
  (c.lastReadAt === null || new Date(c.lastMessageAt) > new Date(c.lastReadAt));

type Held = { signature: string; at: number; result: CatchUpResult };

export class CatchUp {
  readonly #held = new Map<string, Held>();
  readonly #writing = new Map<string, Promise<CatchUpResult>>();

  constructor(
    private readonly openbot: OpenBot,
    private readonly model: LanguageModel,
  ) {}

  /**
   * The unread conversations, newest first, each with its catch-up while that still covers what's
   * unread. Only conversations with a catch-up held are read further, to check it.
   */
  async unread(): Promise<{ items: Unread[]; complete: boolean }> {
    const all = await this.openbot.conversations();
    const unread = all.items
      .filter(isUnread)
      .sort(
        (a, b) =>
          Date.parse(b.lastMessageAt ?? "") - Date.parse(a.lastMessageAt ?? ""),
      );
    const items = await Promise.all(
      unread.map(async (conversation): Promise<Unread> => {
        const held = this.#held.get(conversation.id);
        if (!held) return { conversation };
        try {
          const { signature } = await this.openbot.sinceLastRead(conversation);
          return signature === held.signature
            ? { conversation, catchUp: held.result }
            : { conversation };
        } catch {
          return { conversation };
        }
      }),
    );
    return { items, complete: all.complete };
  }

  /** Write (or reuse) the catch-up for one unread conversation. */
  async write(
    c: Conversation,
    me: string | null,
    botNames: Map<string, string>,
  ): Promise<CatchUpResult> {
    const started = Date.now();
    const key = c.id;
    const running = this.#writing.get(key);
    if (running) return running;
    const job = (async (): Promise<{
      result: CatchUpResult;
      signature: string;
    }> => {
      let signature = "";
      try {
        const read = await this.openbot.sinceLastRead(c);
        signature = read.signature;
        const held = this.#held.get(c.id);
        if (held && held.signature === signature && "summary" in held.result)
          return { result: held.result, signature };
        if (!read.messages.length)
          return {
            signature,
            result: {
              summary: {
                happened: ["Nothing new was said, only steps a Bot took."],
                decided: [],
                waitingOnYou: [],
              },
              count: 0,
              partial: !read.complete,
              at: new Date(),
            },
          };
        // Without knowing who the person is, their own messages would read as someone else's.
        if (!me)
          return {
            signature,
            result: {
              error:
                "Couldn't tell which messages are yours from OpenBot. Try again.",
              at: new Date(),
            },
          };
        const label = (m: Message) =>
          m.role === "bot"
            ? (botNames.get(m.botId ?? "") ?? "A Bot")
            : m.personId === me
              ? "You"
              : "Another person";
        const t = transcript(read.messages, label);
        const partial = !read.complete || t.trimmed;
        const summary = await summarize(
          this.model,
          c.summary ?? c.name,
          t.text,
          partial,
        );
        return {
          signature,
          result: { summary, count: t.count, partial, at: new Date() },
        };
      } catch (e) {
        console.error(
          `catch-up: writing one for conversation ${c.id} failed: ${e instanceof Error ? e.message : e}`,
        );
        return {
          signature,
          result: {
            error: "Couldn't write a catch-up this time. Try again.",
            at: new Date(),
          },
        };
      }
    })();
    const shared = job.then((j) => j.result);
    this.#writing.set(key, shared);
    try {
      const { result, signature } = await job;
      // A catch-up started earlier never replaces one started later.
      const held = this.#held.get(c.id);
      if (!held || held.at <= started)
        this.#held.set(c.id, { signature, at: started, result });
      return result;
    } finally {
      this.#writing.delete(key);
    }
  }
}
