/**
 * Where the media live: each one a file under a long random id, with a small record beside it. The
 * id is the only way to it, and it ends with the record's expiry: after that the file is gone.
 *
 * On disk, in one folder. A deployment with more than one replica gives them the same folder (a
 * shared volume), so a link made by one opens on another.
 */
import { randomBytes } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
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

export class MediaStore {
  constructor(
    readonly dir: string,
    readonly ttlMs: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  #record = (id: string) => join(this.dir, `${id}.json`);
  file = (id: string) => join(this.dir, `${id}.bin`);

  async init() {
    await mkdir(this.dir, { recursive: true });
  }

  async create(kind: Kind, asked: string, units: number): Promise<Media> {
    const created = this.now();
    const media: Media = {
      id: randomBytes(32).toString("base64url"),
      kind,
      status: "making",
      asked,
      createdAt: created.toISOString(),
      expiresAt: new Date(created.getTime() + this.ttlMs).toISOString(),
      units,
    };
    await this.#save(media);
    return media;
  }

  /** The media under an id, or undefined: unknown, malformed or expired. */
  async get(id: string): Promise<Media | undefined> {
    if (!isMediaId(id)) return undefined;
    let media: Media;
    try {
      media = JSON.parse(await readFile(this.#record(id), "utf8"));
    } catch {
      return undefined;
    }
    const now = this.now().getTime();
    if (Date.parse(media.expiresAt) <= now) return undefined;
    if (
      media.status === "making" &&
      now - Date.parse(media.createdAt) > STALE_MS
    )
      return {
        ...media,
        status: "failed",
        error: "It stopped before it was finished. Ask for it again.",
      };
    return media;
  }

  async ready(
    id: string,
    bytes: Uint8Array,
    mediaType: string,
  ): Promise<Media> {
    const media = await this.get(id);
    if (!media) throw new Error("gone");
    // Write the file whole before the record says it's there.
    const tmp = `${this.file(id)}.part`;
    await writeFile(tmp, bytes);
    await rename(tmp, this.file(id));
    const done: Media = {
      ...media,
      status: "ready",
      mediaType,
      sizeBytes: bytes.byteLength,
    };
    await this.#save(done);
    return done;
  }

  async failed(id: string, error: string): Promise<void> {
    const media = await this.get(id);
    if (media) await this.#save({ ...media, status: "failed", error });
  }

  async #save(media: Media) {
    const tmp = `${this.#record(media.id)}.part`;
    await writeFile(tmp, JSON.stringify(media));
    await rename(tmp, this.#record(media.id));
  }

  /** Every record still current, newest last. */
  async all(): Promise<Media[]> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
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

  /** How many videos are being made now. */
  async making(kind: Kind): Promise<number> {
    return (await this.all()).filter(
      (m) => m.kind === kind && m.status === "making",
    ).length;
  }

  /** Deletes everything expired, and anything left half-written. */
  async sweep(): Promise<number> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    let gone = 0;
    for (const n of names) {
      const id = n.replace(/\.(json|bin)(\.part)?$/, "");
      if (n.endsWith(".part") || !isMediaId(id)) continue;
      if (n.endsWith(".json") && !(await this.get(id))) {
        await rm(this.#record(id), { force: true });
        await rm(this.file(id), { force: true });
        gone++;
      }
    }
    return gone;
  }
}
