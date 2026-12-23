/**
 * The catch-up page over HTTP, behind a password. Asking for a catch-up is a form post with the
 * page's token, from the page's own origin; it writes the catch-ups asked for, then sends the
 * browser back to the page, where they're shown.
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
};

export function catchUpHandler(config: CatchUpServerConfig) {
  const csrf = formToken();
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
      const [unread, me, botNames] = await Promise.all([
        config.catchUp.unread(),
        config.openbot.myId().catch(() => null),
        config.openbot.botNames(),
      ]);
      // Only conversations the person has unread now, at most MAX_ALL in one press.
      const targets = unread.items
        .filter((u) => asked.has(u.conversation.id))
        .slice(0, MAX_ALL);
      for (const t of targets)
        await config.catchUp.write(t.conversation, me, botNames);
      const first = targets[0]?.conversation.id;
      return new Response(null, {
        status: 303,
        headers: {
          location:
            first && targets.length === 1
              ? `/#c-${encodeURIComponent(first)}`
              : "/",
          ...SECURITY,
        },
      });
    }

    if (url.pathname !== "/" || req.method !== "GET")
      return new Response("Not found", { status: 404 });

    try {
      const [unread, botNames] = await Promise.all([
        config.catchUp.unread(),
        config.openbot.botNames(),
      ]);
      return new Response(
        renderPage({ ...unread, botNames }, csrf, config.openbotUrl),
        {
          headers: { "content-type": "text/html; charset=utf-8", ...SECURITY },
        },
      );
    } catch (e) {
      console.error(
        `catch-up: reading conversations failed: ${e instanceof Error ? e.message : e}`,
      );
      return new Response(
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
        {
          status: 502,
          headers: { "content-type": "text/html; charset=utf-8", ...SECURITY },
        },
      );
    }
  };
}

export { CatchUp };
