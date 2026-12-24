/**
 * One worker per state file: two would each act on the same Bots. The lock is a file holding the
 * worker's process id, made with an exclusive create, so of two starters only one wins.
 *
 * A lock whose worker is gone is stale, and is removed and taken the same way. That includes a lock
 * holding this process's own id: this process can't hold a lock it hasn't taken yet, so that one was
 * left by an earlier run. In a container every run is process 1, and checking whether process 1 is
 * alive asks about this very process, so without this a restarted worker would find its own old
 * lock "held" and stop, again and again.
 *
 * Used by first-plan and evals-sync.
 */
import { readFile, rm, writeFile } from "node:fs/promises";

export type Lock = { taken: true } | { taken: false; holder: number };

async function create(path: string, pid: number): Promise<boolean> {
  try {
    await writeFile(path, String(pid), { flag: "wx" });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    return false;
  }
}

/** Whether a process other than this one, with this id, is running. */
function otherAlive(holder: number, pid: number): boolean {
  if (!Number.isInteger(holder) || holder <= 0 || holder === pid) return false;
  try {
    return process.kill(holder, 0);
  } catch {
    return false;
  }
}

export async function takeStateLock(
  path: string,
  pid = process.pid,
): Promise<Lock> {
  if (await create(path, pid)) return { taken: true };
  const holder = Number(await readFile(path, "utf8").catch(() => "0"));
  if (otherAlive(holder, pid)) return { taken: false, holder };
  await rm(path, { force: true });
  if (await create(path, pid)) return { taken: true };
  // Another starter removed the same stale lock and took it first.
  const winner = Number(await readFile(path, "utf8").catch(() => "0"));
  return { taken: false, holder: winner };
}
