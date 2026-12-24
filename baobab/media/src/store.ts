/**
 * Where the media live: each one a file under a long random id, with a small record beside it. The
 * id is the only way to it, and it ends with the record's expiry: after that the file is gone.
 *
 * On disk, in one folder only this service's account can read. A deployment with more than one
 * replica gives them the same folder (a shared volume), so a link made by one opens on another, and
 * they take turns through a lock in that folder when they check the limits.
 */
import { randomBytes } from "node:crypto";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

export type Kind = "video" | "speech";
export type Status = "making" | "ready" | "failed";

export type Media = {
  id: string;
  kind: Kind;
  status: Status;
  /** What was asked for: the video's description, or the words spoken. */
  asked: string;
  createdAt: string;
  expiresAt: string;
  /** Seconds of video asked for, or characters spoken: what the daily limits count. */
  units: number;
  /** The rest of what was asked (the shape, the voice), so a repeat can be told from a new ask. */
  details?: string;
  mediaType?: string;
  sizeBytes?: number;
  /** Why it failed, in words for the person. */
  error?: string;
};

/** 32 random bytes, URL-safe: the link's whole secret. */
const ID = /^[A-Za-z0-9_-]{43}$/;
export const isMediaId = (id: string) => ID.test(id);

/** Longer than any provider takes: a job still "making" after this was lost, to a restart. */
export const STALE_MS = 15 * 60 * 1000;
/** A half-written file older than this was abandoned by a process that stopped. */
const ABANDONED_MS = 60 * 60 * 1000;
/** A lock older than this was left by a process that stopped while holding it. */
const LOCK_STALE_MS = 30_000;

const missing = (e: unknown) =>
  (e as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

/** The folder and every file in it are for this service's account only. */
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

export class MediaStore {
  constructor(
    readonly dir: string,
    readonly ttlMs: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  #record = (id: string) => join(this.dir, `${id}.json`);
  /** The record a finished file will have, written before the file is in place. */
  #next = (id: string) => join(this.dir, `${id}.next`);
  file = (id: string) => join(this.dir, `${id}.bin`);

  async init() {
    await mkdir(this.dir, { recursive: true, mode: DIR_MODE });
    await chmod(this.dir, DIR_MODE).catch(() => {});
  }

  /** Writes a file whole under a name of its own, then puts it in place in one step. */
  async #write(path: string, data: string | Uint8Array) {
    const tmp = `${path}.${randomBytes(6).toString("hex")}.part`;
    await writeFile(tmp, data, { mode: FILE_MODE });
    await rename(tmp, path);
  }

  async create(
    kind: Kind,
    asked: string,
    units: number,
    details?: string,
  ): Promise<Media> {
    const created = this.now();
    const media: Media = {
      id: randomBytes(32).toString("base64url"),
      kind,
      status: "making",
      asked,
      createdAt: created.toISOString(),
      expiresAt: new Date(created.getTime() + this.ttlMs).toISOString(),
      units,
      ...(details ? { details } : {}),
    };
    await this.#write(this.#record(media.id), JSON.stringify(media));
    return media;
  }

  /**
   * The media under an id, or undefined: unknown, malformed or expired. A storage error that isn't
   * "not there" is thrown, so a failing disk never reads as "nothing used".
   */
  async get(id: string): Promise<Media | undefined> {
    if (!isMediaId(id)) return undefined;
    let text: string;
    try {
      text = await readFile(this.#record(id), "utf8");
    } catch (e) {
      if (missing(e)) return undefined;
      throw e;
    }
    let media: Media;
    try {
      media = JSON.parse(text);
    } catch {
      return undefined;
    }
    const now = this.now().getTime();
    if (Date.parse(media.expiresAt) <= now) return undefined;
    if (media.status === "making") {
      // Finished, but stopped before the record said so: the file is in place, so finish that.
      const recovered = await this.#recover(id);
      if (recovered) return recovered;
      if (now - Date.parse(media.createdAt) > STALE_MS)
        return {
          ...media,
          status: "failed",
          error: "It stopped before it was finished. Ask for it again.",
        };
    }
    return media;
  }

  async #recover(id: string): Promise<Media | undefined> {
    try {
      await stat(this.file(id));
      const next = JSON.parse(await readFile(this.#next(id), "utf8")) as Media;
      await rename(this.#next(id), this.#record(id));
      return next;
    } catch (e) {
      if (missing(e) || e instanceof SyntaxError) return undefined;
      throw e;
    }
  }

  /**
   * Puts a finished file in place. The finished record is written first, beside the old one, then
   * the file, then the record: stopped at any point, the next read finds the file with its record.
   */
  async ready(
    id: string,
    bytes: Uint8Array,
    mediaType: string,
  ): Promise<Media> {
    const media = await this.get(id);
    if (!media) throw new Error("gone");
    const done: Media = {
      ...media,
      status: "ready",
      mediaType,
      sizeBytes: bytes.byteLength,
    };
    await this.#write(this.#next(id), JSON.stringify(done));
    await this.#write(this.file(id), bytes);
    await rename(this.#next(id), this.#record(id));
    return done;
  }

  async failed(id: string, error: string): Promise<void> {
    const media = await this.get(id);
    if (media)
      await this.#write(
        this.#record(id),
        JSON.stringify({ ...media, status: "failed", error }),
      );
  }

  /** Every record still current, newest last. A folder that can't be read is an error. */
  async all(): Promise<Media[]> {
    const names = await readdir(this.dir);
    const out: Media[] = [];
    for (const n of names) {
      if (!n.endsWith(".json")) continue;
      const m = await this.get(n.slice(0, -5));
      if (m) out.push(m);
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * What a kind has used since the start of this UTC day: everything started, finished or not,
   * since a provider may bill a video that failed partway.
   */
  async usedToday(kind: Kind): Promise<number> {
    const day = this.now().toISOString().slice(0, 10);
    return (await this.all())
      .filter((m) => m.kind === kind && m.createdAt.startsWith(day))
      .reduce((sum, m) => sum + m.units, 0);
  }

  /** How many of a kind are being made now, by any replica. */
  async making(kind: Kind): Promise<number> {
    return (await this.all()).filter(
      (m) => m.kind === kind && m.status === "making",
    ).length;
  }

  /** The same ask made within `withinMs`, not failed: a repeat, answered with the same media. */
  async recent(
    kind: Kind,
    asked: string,
    details: string | undefined,
    withinMs: number,
  ): Promise<Media | undefined> {
    const since = this.now().getTime() - withinMs;
    return (await this.all())
      .reverse()
      .find(
        (m) =>
          m.kind === kind &&
          m.asked === asked &&
          (m.details ?? "") === (details ?? "") &&
          m.status !== "failed" &&
          Date.parse(m.createdAt) >= since,
      );
  }

  /**
   * Runs `work` while holding the folder's lock, so replicas sharing the folder take turns. A lock
   * left by a process that stopped is taken over after LOCK_STALE_MS.
   */
  async locked<T>(work: () => Promise<T>, waitMs = 10_000): Promise<T> {
    const lock = join(this.dir, ".lock");
    const until = Date.now() + waitMs;
    for (;;) {
      try {
        await mkdir(lock);
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        const held = await stat(lock).catch(() => undefined);
        if (held && Date.now() - held.mtimeMs > LOCK_STALE_MS) {
          await rm(lock, { recursive: true, force: true });
          continue;
        }
        if (Date.now() > until)
          throw new Error("The media folder is busy. Try again.");
        await new Promise((r) => setTimeout(r, 15 + Math.random() * 20));
      }
    }
    try {
      return await work();
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  }

  /** Deletes everything expired, and files a stopped process left half-written. */
  async sweep(): Promise<number> {
    const names = await readdir(this.dir);
    const now = Date.now();
    let gone = 0;
    for (const n of names) {
      if (n.endsWith(".part") || n.endsWith(".next")) {
        // A finished record waiting on its file: reading it finishes it, if the file is there.
        if (n.endsWith(".next")) await this.get(n.slice(0, -5)).catch(() => {});
        const at = await stat(join(this.dir, n)).catch(() => undefined);
        if (at && now - at.mtimeMs > ABANDONED_MS)
          await rm(join(this.dir, n), { force: true });
        continue;
      }
      const id = n.replace(/\.(json|bin)$/, "");
      if (!isMediaId(id) || !n.endsWith(".json")) continue;
      if (!(await this.get(id))) {
        await rm(this.#record(id), { force: true });
        await rm(this.file(id), { force: true });
        await rm(this.#next(id), { force: true });
        gone++;
      }
    }
    return gone;
  }
}
