/**
 * The evals worker: every few minutes, sends the finished replies of the key holder's Bots to
 * Langfuse, which grades them. Configuration is environment only; see ../README.md.
 */
import { LangfuseSink } from "./langfuse";
import { OpenBot } from "./openbot";
import { loadState, saveState, syncOnce } from "./sync";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `evals-sync: ${name} is not set. See baobab/evals-sync/README.md.`,
    );
    process.exit(1);
  }
  return value;
}

const openbot = new OpenBot(
  required("OPENBOT_URL"),
  required("OPENBOT_API_KEY"),
  process.env.OPENBOT_ORGANIZATION || "default",
);
const sink = new LangfuseSink({
  baseUrl: required("LANGFUSE_BASE_URL"),
  publicKey: required("LANGFUSE_PUBLIC_KEY"),
  secretKey: required("LANGFUSE_SECRET_KEY"),
  environment: process.env.LANGFUSE_ENVIRONMENT || undefined,
});
const statePath = process.env.EVALS_STATE_FILE || "evals-sync-state.json";
const intervalMs = Number(process.env.EVALS_INTERVAL_SECONDS || 300) * 1000;
const since = new Date(
  Date.now() - Number(process.env.EVALS_SINCE_DAYS || 30) * 24 * 3600 * 1000,
);
const once = process.argv.includes("--once");

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stopping = true;
  });

while (!stopping) {
  const state = await loadState(statePath);
  try {
    const { sent, conversations } = await syncOnce(openbot, sink, state, {
      since,
    });
    await saveState(statePath, state);
    console.log(
      `evals-sync: sent ${sent} runs from ${conversations} conversations`,
    );
  } catch (e) {
    // What was sent before the failure is kept; the pass is tried again next time.
    await saveState(statePath, state);
    console.error(
      `evals-sync: pass failed: ${e instanceof Error ? e.message : e}`,
    );
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, intervalMs));
}
await sink.shutdown();
