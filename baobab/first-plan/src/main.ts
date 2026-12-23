/**
 * The first-plan worker: every few minutes, asks each new Bot the key holder owns to propose its own
 * plan, once. Configuration is environment only; see ../README.md.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { OpenBot } from "./openbot";
import { loadState, planOnce, saveState } from "./plan";

function fail(message: string): never {
  console.error(`first-plan: ${message} See baobab/first-plan/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);

const seconds = Number(process.env.FIRST_PLAN_INTERVAL_SECONDS || 120);
if (!Number.isFinite(seconds) || seconds <= 0)
  fail("FIRST_PLAN_INTERVAL_SECONDS must be a number above 0.");

const openbot = new OpenBot(
  required("OPENBOT_URL"),
  required("OPENBOT_API_KEY"),
  process.env.OPENBOT_ORGANIZATION || "default",
);
const statePath = process.env.FIRST_PLAN_STATE_FILE || "first-plan-state.json";
const once = process.argv.includes("--once");

// One worker per state file: two would each ask the same Bot.
const lockPath = `${statePath}.lock`;
try {
  await writeFile(lockPath, String(process.pid), { flag: "wx" });
} catch {
  const holder = Number(await readFile(lockPath, "utf8").catch(() => "0"));
  let alive = false;
  try {
    alive = holder > 0 && process.kill(holder, 0);
  } catch {}
  if (alive) fail(`another worker (pid ${holder}) is using ${statePath}.`);
  await writeFile(lockPath, String(process.pid));
}

let stopping = false;
let wake = () => {};
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stopping = true;
    wake();
  });

let failed = false;
while (!stopping) {
  const state = await loadState(statePath, new Date());
  try {
    const r = await planOnce(openbot, state);
    failed = r.failed.length > 0;
    for (const id of r.asked)
      console.log(`first-plan: asked ${id} to plan its work`);
    for (const f of r.failed)
      console.error(
        `first-plan: couldn't ask ${f.botId}, will try again: ${f.error}`,
      );
  } catch (e) {
    failed = true;
    console.error(
      `first-plan: pass failed: ${e instanceof Error ? e.message : e}`,
    );
  }
  await saveState(statePath, state);
  if (once) break;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, seconds * 1000);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}
await rm(lockPath, { force: true });
if (once && failed) process.exit(1);
