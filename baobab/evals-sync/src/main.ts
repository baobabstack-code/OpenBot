/**
 * The evals worker: every few minutes, sends the finished replies of the key holder's Bots to
 * Langfuse, which grades them. Configuration is environment only; see ../README.md.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { LangfuseSink } from "./langfuse";
import { OpenBot } from "./openbot";
import { loadState, saveState, syncOnce } from "./sync";

function fail(message: string): never {
  console.error(`evals-sync: ${message} See baobab/evals-sync/README.md.`);
  process.exit(1);
}

function required(name: string): string {
  return process.env[name] || fail(`${name} is not set.`);
}

/** A positive number of the unit given, or the default when unset. */
function positive(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    fail(`${name} must be a number above 0, not "${raw}".`);
  return value;
}

const openbot = new OpenBot(
  required("OPENBOT_URL"),
  required("OPENBOT_API_KEY"),
  process.env.OPENBOT_ORGANIZATION || "default",
  positive("EVALS_REQUEST_TIMEOUT_SECONDS", 30) * 1000,
);
const statePath = process.env.EVALS_STATE_FILE || "evals-sync-state.json";
const intervalMs = positive("EVALS_INTERVAL_SECONDS", 300) * 1000;
const sinceDays = positive("EVALS_SINCE_DAYS", 30);
const once = process.argv.includes("--once");

// One worker per state file: two would each send what the other is sending.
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

const sink = new LangfuseSink({
  baseUrl: required("LANGFUSE_BASE_URL"),
  publicKey: required("LANGFUSE_PUBLIC_KEY"),
  secretKey: required("LANGFUSE_SECRET_KEY"),
  environment: process.env.LANGFUSE_ENVIRONMENT || undefined,
});

let stopping = false;
let wake = () => {};
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stopping = true;
    wake();
  });

let failed = false;
while (!stopping) {
  const state = await loadState(statePath);
  const since = new Date(Date.now() - sinceDays * 24 * 3600 * 1000);
  try {
    const { sent, conversations } = await syncOnce(openbot, sink, state, {
      since,
    });
    await saveState(statePath, state);
    failed = false;
    console.log(
      `evals-sync: sent ${sent} runs from ${conversations} conversations`,
    );
  } catch (e) {
    // The state is unchanged, so the next pass sends this pass's replies again.
    failed = true;
    console.error(
      `evals-sync: pass failed: ${e instanceof Error ? e.message : e}`,
    );
  }
  if (once) break;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, intervalMs);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}
await sink.shutdown();
await rm(lockPath, { force: true });
if (once && failed) process.exit(1);
