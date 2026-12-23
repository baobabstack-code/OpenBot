/**
 * The first-plan worker: every few minutes, asks each new Bot the key holder owns to propose its own
 * plan, once, and switches off anything it sets up before they choose. Configuration is environment
 * only; see ../README.md.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { OpenBot } from "./openbot";
import { loadState, nextLookMs, planOnce, type State, saveState } from "./plan";

function fail(message: string): never {
  console.error(`first-plan: ${message} See baobab/first-plan/README.md.`);
  process.exit(1);
}
const required = (name: string) =>
  process.env[name] || fail(`${name} is not set.`);

const seconds = Number(process.env.FIRST_PLAN_INTERVAL_SECONDS || 120);
if (!Number.isFinite(seconds) || seconds <= 0)
  fail("FIRST_PLAN_INTERVAL_SECONDS must be a number above 0.");

// The API key crosses the network with every request: https, or this machine.
const openbotUrl = new URL(required("OPENBOT_URL"));
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
  openbotUrl.hostname,
);
if (
  openbotUrl.protocol !== "https:" &&
  !(openbotUrl.protocol === "http:" && loopback) &&
  process.env.FIRST_PLAN_ALLOW_HTTP !== "1"
)
  fail(
    `OPENBOT_URL must be https, or http on this machine, not ${openbotUrl.origin}. On a private network only, FIRST_PLAN_ALLOW_HTTP=1 allows plain http.`,
  );

const openbot = new OpenBot(
  openbotUrl.toString(),
  required("OPENBOT_API_KEY"),
  process.env.OPENBOT_ORGANIZATION || "default",
);
const statePath = process.env.FIRST_PLAN_STATE_FILE || "first-plan-state.json";
const once = process.argv.includes("--once");

// One worker per state file: two would each ask the same Bot. Taken with an exclusive create, and a
// stale lock (its worker gone) is removed and taken the same way, so of two starters only one wins.
const lockPath = `${statePath}.lock`;
async function takeLock(): Promise<boolean> {
  try {
    await writeFile(lockPath, String(process.pid), { flag: "wx" });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    return false;
  }
}
if (!(await takeLock())) {
  const holder = Number(await readFile(lockPath, "utf8").catch(() => "0"));
  let alive = false;
  try {
    alive = holder > 0 && process.kill(holder, 0);
  } catch {}
  if (alive) fail(`another worker (pid ${holder}) is using ${statePath}.`);
  await rm(lockPath, { force: true });
  if (!(await takeLock()))
    fail(`another worker took ${statePath} at the same moment.`);
}

let state: State;
try {
  const loaded = await loadState(statePath);
  // A first run starts the clock from OpenBot's own time, a little early, so a Bot made just as the
  // worker started isn't missed when the two clocks disagree. It is saved before anything else.
  state = loaded ?? {
    since: new Date(
      (await openbot.serverNow()).getTime() - 10 * 60_000,
    ).toISOString(),
    asked: {},
  };
  if (!loaded) await saveState(statePath, state);
} catch (e) {
  await rm(lockPath, { force: true });
  fail(
    `couldn't read ${statePath}: ${e instanceof Error ? e.message : e}. It was left as it is.`,
  );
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
  try {
    const r = await planOnce(openbot, state, {
      save: () => saveState(statePath, state),
    });
    failed = r.failed.length > 0;
    for (const id of r.asked)
      console.log(`first-plan: asked ${id} to plan its work`);
    for (const p of r.paused)
      console.log(
        `first-plan: switched off a ${p.what.kind} ${p.botId} set up before it was chosen`,
      );
    for (const f of r.failed)
      console.error(
        `first-plan: couldn't finish ${f.botId}, will try again: ${f.error}`,
      );
  } catch (e) {
    failed = true;
    console.error(
      `first-plan: pass failed: ${e instanceof Error ? e.message : e}`,
    );
  }
  if (once) break;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(
      resolve,
      nextLookMs(state, new Date(), seconds * 1000),
    );
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}
await rm(lockPath, { force: true });
if (once && failed) process.exit(1);
