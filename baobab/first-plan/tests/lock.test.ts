import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeStateLock } from "../src/lock";

// The state-file lock both workers (first-plan and evals-sync) take, on real files. The case that
// matters in production: in a container every run is process 1, so a lock left by a run that
// crashed names the same id as the run that restarts, and must read as stale, not as "held".

const dir = await mkdtemp(join(tmpdir(), "baobab-lock-"));
afterAll(() => rm(dir, { recursive: true, force: true }));
let n = 0;
const path = () => join(dir, `state-${n++}.json.lock`);

test("a free lock is taken, and records the taker", async () => {
  const p = path();
  expect(await takeStateLock(p, 4242)).toEqual({ taken: true });
  expect(await readFile(p, "utf8")).toBe("4242");
});

test("a lock left by an earlier run with this process's own id is stale, as after a container restart", async () => {
  const p = path();
  // The old lock names a process that is running, because it is this one, as process 1 is in a
  // restarted container.
  await writeFile(p, String(process.pid));
  expect(await takeStateLock(p, process.pid)).toEqual({ taken: true });
  expect(await readFile(p, "utf8")).toBe(String(process.pid));
});

test("a lock whose process is gone is stale, and is taken", async () => {
  const p = path();
  // A process id far beyond any running one.
  await writeFile(p, "2147483646");
  expect(await takeStateLock(p, 4242)).toEqual({ taken: true });
  expect(await readFile(p, "utf8")).toBe("4242");
});

test("a lock held by another running process is refused, and left as it is", async () => {
  const p = path();
  // This test's own process is running, and isn't the taker.
  await writeFile(p, String(process.pid));
  expect(await takeStateLock(p, process.pid + 1)).toEqual({
    taken: false,
    holder: process.pid,
  });
  expect(await readFile(p, "utf8")).toBe(String(process.pid));
});

test("a lock that isn't a process id is stale", async () => {
  const p = path();
  await writeFile(p, "not-a-pid");
  expect(await takeStateLock(p, 4242)).toEqual({ taken: true });
});
