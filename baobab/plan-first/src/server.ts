/**
 * The plan-first page over HTTP, behind a password. A switch or an install is a form post with the
 * page's token, from the page's own origin, then a redirect back to the page.
 */
import {
  askForPassword,
  formToken,
  passwordOk,
  SECURITY,
  sameSite,
} from "../../catch-up/src/web";
import { CONCURRENCY, mapLimit } from "../../fleet/src/openbot";
import { type OpenBot, OpenBotError } from "./openbot";
import { type BotRow, renderPage } from "./page";
import {
  hasPlanFirst,
  SKILL,
  withoutPlanFirst,
  withPlanFirst,
} from "./procedure";

export type PlanFirstServerConfig = {
  openbot: OpenBot;
  password: string;
  openbotUrl?: string;
  publicUrl?: string;
};

const unavailable = (e: unknown) =>
  e instanceof OpenBotError && (e.status === 403 || e.status === 404)
    ? "You can't change this Bot's instructions from here."
    : "Couldn't read this Bot's instructions from OpenBot. Reload to try again.";

export function planFirstHandler(config: PlanFirstServerConfig) {
  const csrf = formToken();
  const back = (done: string) =>
    new Response(null, {
      status: 303,
      headers: { location: `/?done=${done}`, ...SECURITY },
    });

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return new Response("ok");
    if (!passwordOk(req, config.password)) return askForPassword("Plan first");

    if (req.method === "POST") {
      const form = await req.formData();
      if (!sameSite(req, form, csrf, config.publicUrl))
        return new Response("Refused: reload the page and try again.", {
          status: 403,
        });

      if (url.pathname === "/skill") {
        try {
          const [held, me] = await Promise.all([
            config.openbot.skill(SKILL.slug),
            config.openbot.myId(),
          ]);
          if (held && held.ownerId !== me) return back("taken");
          await config.openbot.writeSkill(SKILL);
          return back("installed");
        } catch (e) {
          console.error(
            `plan-first: installing the skill failed: ${e instanceof Error ? e.message : e}`,
          );
          return back("failed");
        }
      }

      const m = url.pathname.match(/^\/bots\/([^/]+)\/plan-first$/);
      if (!m) return new Response("Not found", { status: 404 });
      const botId = decodeURIComponent(m[1] as string);
      const to = String(form.get("to") ?? "");
      if (to !== "on" && to !== "off") return back("failed");
      try {
        // Only a Bot the person owns, read fresh: the change goes where the Bot reads now.
        const { bots } = await config.openbot.ownedBots();
        if (!bots.some((b) => b.id === botId)) return back("refused");
        const now = await config.openbot.instructions(botId);
        const next =
          to === "on" ? withPlanFirst(now.text) : withoutPlanFirst(now.text);
        if (next.length > now.maxLength) return back("too-long");
        if (next !== now.text)
          await config.openbot.writeInstructions(botId, now.where, next);
        return back(to);
      } catch (e) {
        console.error(
          `plan-first: turning ${to} for Bot ${botId} failed: ${e instanceof Error ? e.message : e}`,
        );
        return back(
          e instanceof OpenBotError && (e.status === 403 || e.status === 409)
            ? "refused"
            : "failed",
        );
      }
    }

    if (url.pathname !== "/" || req.method !== "GET")
      return new Response("Not found", { status: 404 });

    const html = (body: string, status = 200) =>
      new Response(body, {
        status,
        headers: { "content-type": "text/html; charset=utf-8", ...SECURITY },
      });
    const done = url.searchParams.get("done") ?? undefined;
    let bots: BotRow[];
    try {
      const owned = await config.openbot.ownedBots();
      bots = await mapLimit(
        owned.bots,
        CONCURRENCY,
        async (b): Promise<BotRow> => {
          try {
            const i = await config.openbot.instructions(b.id);
            return {
              id: b.id,
              name: b.name,
              state: { on: hasPlanFirst(i.text), where: i.where },
            };
          } catch (e) {
            return {
              id: b.id,
              name: b.name,
              state: { unavailable: unavailable(e) },
            };
          }
        },
      );
    } catch (e) {
      console.error(
        `plan-first: reading Bots failed: ${e instanceof Error ? e.message : e}`,
      );
      return html(
        renderPage(
          {
            bots: [],
            skill: "unknown",
            done,
            openbotUrl: config.openbotUrl,
            error: "Couldn't read your Bots from OpenBot. Reload to try again.",
          },
          csrf,
        ),
        502,
      );
    }
    let skill: "mine" | "missing" | "taken" | "unknown" = "unknown";
    try {
      const [held, me] = await Promise.all([
        config.openbot.skill(SKILL.slug),
        config.openbot.myId(),
      ]);
      skill = !held ? "missing" : held.ownerId === me ? "mine" : "taken";
    } catch {}
    return html(
      renderPage({ bots, skill, done, openbotUrl: config.openbotUrl }, csrf),
    );
  };
}
