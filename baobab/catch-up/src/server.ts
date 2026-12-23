/**
 * The catch-up page over HTTP, behind a password. Asking for a catch-up is a form post with the
 * page's token, from the page's own origin; it writes the catch-ups asked for, a few at a time, then
 * sends the browser back to the page, where they're shown.
 */
import { CatchUp } from "./catchup";
import type { OpenBot } from "./openbot";
import { MAX_ALL, renderPage } from "./page";
import {
  askForPassword,
  formToken,
  passwordOk,
  SECURITY,
  sameSite,
} from "./web";

export type CatchUpServerConfig = {
  openbot: OpenBot;
  catchUp: CatchUp;
  password: string;
  openbotUrl?: string;
  /** Where people open this page, when a proxy forwards to it from another address. */
  publicUrl?: string;
  /** How long a press waits for its catch-ups before sending the browser back. */
  pressDeadlineMs?: number;
};

/** Catch-ups written at once for one press. */
const AT_ONCE = 3;

const NOTICES: Record<string, string> = {
  writing:
    "Some catch-ups are still being written. Reload in a minute to see them.",
  unreadable:
    "Couldn't read your conversations from OpenBot, so nothing was written. Try again.",
};

const html = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...SECURITY },
  });

export function catchUpHandler(config: CatchUpServerConfig) {
  const csrf = formToken();
  const deadline = config.pressDeadlineMs ?? 200_000;

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return new Response("ok");
    if (!passwordOk(req, config.password)) return askForPassword("Catch up");

    if (req.method === "POST" && url.pathname === "/catch-up") {
      const form = await req.formData();
      if (!sameSite(req, form, csrf, config.publicUrl))
        return new Response("Refused: reload the page and try again.", {
          status: 403,
        });
      const asked = new Set(form.getAll("id").map(String));
      const back = (location: string) =>
        new Response(null, { status: 303, headers: { location, ...SECURITY } });
      let unread: Awaited<ReturnType<CatchUp["unread"]>>;
      let botNames: Map<string, string>;
      let me: string | null;
      try {
        [unread, botNames, me] = await Promise.all([
          config.catchUp.unread(),
          config.openbot.botNames(),
          config.openbot.myId().catch(() => null),
        ]);
      } catch (e) {
        console.error(
          `catch-up: reading conversations for a press failed: ${e instanceof Error ? e.message : e}`,
        );
        return back("/?notice=unreadable");
      }
      // Only conversations the person has unread now, at most MAX_ALL in one press.
      const targets = unread.items
        .filter((u) => asked.has(u.conversation.id))
        .slice(0, MAX_ALL);
      // A few at a time; whatever isn't done by the deadline carries on and shows on reload.
      let next = 0;
      const work = Promise.all(
        Array.from({ length: Math.min(AT_ONCE, targets.length) }, async () => {
          while (next < targets.length) {
            const t = targets[next++];
            if (t) await config.catchUp.write(t.conversation, me, botNames);
          }
        }),
      ).then(() => true);
      const finished = await Promise.race([
        work,
        new Promise<false>((r) => setTimeout(() => r(false), deadline)),
      ]);
      const first = targets[0]?.conversation.id;
      if (!finished) return back("/?notice=writing");
      return back(
        first && targets.length === 1
          ? `/#c-${encodeURIComponent(first)}`
          : "/",
      );
    }

    if (url.pathname !== "/" || req.method !== "GET")
      return new Response("Not found", { status: 404 });

    const notice = NOTICES[url.searchParams.get("notice") ?? ""];
    try {
      const [unread, botNames] = await Promise.all([
        config.catchUp.unread(),
        config.openbot.botNames(),
      ]);
      return html(
        renderPage({ ...unread, botNames, notice }, csrf, config.openbotUrl),
      );
    } catch (e) {
      console.error(
        `catch-up: reading conversations failed: ${e instanceof Error ? e.message : e}`,
      );
      return html(
        renderPage(
          {
            items: [],
            complete: true,
            botNames: new Map(),
            error:
              "Couldn't read your conversations from OpenBot. Reload to try again.",
          },
          csrf,
          config.openbotUrl,
        ),
        502,
      );
    }
  };
}

export { CatchUp };
