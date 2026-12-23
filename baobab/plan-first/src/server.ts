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
import { InstructionsElsewhere, type OpenBot, OpenBotError } from "./openbot";
import { type BotRow, renderPage } from "./page";
import {
  planFirstState,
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

function unavailable(e: unknown): string {
  if (e instanceof InstructionsElsewhere)
    return "This Bot keeps its instructions on a screen of its own in OpenBot, so plan-first can't be switched here.";
  if (e instanceof OpenBotError && (e.status === 403 || e.status === 404))
    return "You can't change this Bot's instructions from here.";
  return "Couldn't read this Bot's instructions from OpenBot. Reload to try again.";
}

export function planFirstHandler(config: PlanFirstServerConfig) {
  const csrf = formToken();
  const back = (done: string) =>
    new Response(null, {
      status: 303,
      headers: { location: `/?done=${done}`, ...SECURITY },
    });

  async function install(): Promise<string> {
    const mine = async () => {
      const [held, me] = await Promise.all([
        config.openbot.skill(SKILL.slug),
        config.openbot.myId(),
      ]);
      return !held || held.ownerId === me;
    };
    if (!(await mine())) return "taken";
    // Looked at again just before writing. OpenBot has no create-only-if-missing for a skill, so a
    // skill made by someone else in the moment between is the one case this can't rule out.
    if (!(await mine())) return "taken";
    await config.openbot.writeSkill(SKILL);
    return "installed";
  }

  async function toggle(botId: string, to: "on" | "off"): Promise<string> {
    if (!(await config.openbot.owns(botId))) return "refused";
    const read = await config.openbot.instructions(botId);
    const next =
      to === "on" ? withPlanFirst(read.text) : withoutPlanFirst(read.text);
    if (next === null)
      return planFirstState(read.text) === "damaged" ? "damaged" : "empty";
    if (next === read.text) return to;
    if (next.length > read.maxLength) return "too-long";
    // Read again just before writing: an edit made meanwhile is never overwritten.
    const again = await config.openbot.instructions(botId);
    if (again.text !== read.text || again.where !== read.where)
      return "changed";
    await config.openbot.writeInstructions(botId, read.where, next);
    return to;
  }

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
          return back(await install());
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
        return back(await toggle(botId, to));
      } catch (e) {
        console.error(
          `plan-first: turning ${to} for Bot ${botId} failed: ${e instanceof Error ? e.message : e}`,
        );
        if (e instanceof InstructionsElsewhere) return back("elsewhere");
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
    let complete = true;
    try {
      const found = await config.openbot.candidates();
      complete = found.complete;
      bots = await mapLimit(
        found.bots,
        CONCURRENCY,
        async (b): Promise<BotRow> => {
          if (b.owned === null)
            return {
              id: b.id,
              name: b.name,
              state: {
                unavailable:
                  "Couldn't check whether this Bot is yours. Reload to try again.",
              },
            };
          try {
            const i = await config.openbot.instructions(b.id);
            const state = planFirstState(i.text);
            return {
              id: b.id,
              name: b.name,
              state:
                state === "damaged"
                  ? {
                      unavailable:
                        "Its instructions have a damaged plan-first block (a marker is missing or repeated). Fix it in OpenBot before switching here.",
                    }
                  : {
                      on: state === "on",
                      where: i.where,
                      empty: !i.text.trim(),
                    },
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
            complete: true,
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
      renderPage(
        { bots, complete, skill, done, openbotUrl: config.openbotUrl },
        csrf,
      ),
    );
  };
}
