import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { getEnv } from "../env";
import type { UploadedPart } from "../../shared/types";
import { StorageFullError, type InProgressUpload, type ObjectInfo, type ObjectUploadTarget, type PartUploadTarget, type StorageBackend, type StorageStatus } from "./types";

/**
 * Local-disk backend (AWS Lightsail instance or any VPS).
 *
 * Layout under VIDEO_STORAGE_DIR:
 *   objects/<key>                      finished videos
 *   uploads/<uploadId>/meta.json       { key, contentType, initiated }
 *   uploads/<uploadId>/part-000001     raw part bytes (streamed to disk, never buffered)
 *   uploads/<uploadId>/part-000001.json {"etag","size"}   written atomically after the part is complete
 *
 * Per-part sidecar files make concurrent part uploads race-free without locks.
 * Complete = rename part 1 to the object and append the rest (peak extra disk ≈ one part).
 */

function partName(n: number) {
  return `part-${String(n).padStart(6, "0")}`;
}

export class LocalStorage implements StorageBackend {
  readonly kind = "local" as const;
  private readonly root: string;
  private readonly reserveBytes: number;

  constructor() {
    const env = getEnv();
    this.root = path.resolve(env.VIDEO_STORAGE_DIR);
    this.reserveBytes = env.DISK_RESERVE_BYTES;
    fs.mkdirSync(path.join(this.root, "objects"), { recursive: true });
    fs.mkdirSync(path.join(this.root, "uploads"), { recursive: true });
  }

  /* ---------- paths ---------- */

  private objectPath(key: string): string {
    const p = path.resolve(this.root, "objects", key);
    if (!p.startsWith(path.join(this.root, "objects") + path.sep)) throw new Error("Invalid object key");
    return p;
  }

  private uploadDir(uploadId: string): string {
    if (!/^[a-f0-9]{32}$/.test(uploadId)) throw new Error("Invalid uploadId");
    return path.join(this.root, "uploads", uploadId);
  }

  localPath(key: string): string {
    return this.objectPath(key);
  }

  /* ---------- multipart ---------- */

  async createMultipartUpload(key: string, contentType: string, metadata: Record<string, string>): Promise<string> {
    const uploadId = crypto.randomBytes(16).toString("hex");
    const dir = this.uploadDir(uploadId);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, "meta.json"),
      JSON.stringify({ key, contentType, metadata, initiated: new Date().toISOString() }),
    );
    return uploadId;
  }

  async partUploadTarget(_key: string, uploadId: string, partNumber: number, size: number, recordingId: string): Promise<PartUploadTarget> {
    await this.ensureCapacity(size);
    await this.readMeta(uploadId); // throws if the upload does not exist
    return {
      // Same-origin PUT handled by app/api/recordings/[id]/multipart/part/[partNumber]/route.ts
      url: `/api/recordings/${recordingId}/multipart/part/${partNumber}`,
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    };
  }

  /**
   * Stream a part body to disk while hashing it. Returns the ETag (quoted MD5, like S3).
   * A retried part overwrites the previous file; the sidecar is replaced atomically.
   */
  async writePart(uploadId: string, partNumber: number, body: Readable, expectedSize: number): Promise<UploadedPart> {
    const dir = this.uploadDir(uploadId);
    await this.readMeta(uploadId);
    await this.ensureCapacity(expectedSize);
    const file = path.join(dir, partName(partNumber));
    const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    const hash = crypto.createHash("md5");
    let size = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    try {
      await pipeline(body, counter, fs.createWriteStream(tmp, { flags: "w" }));
      if (size !== expectedSize) throw new Error(`Part body is ${size} B, expected ${expectedSize} B`);
      await fsp.rename(tmp, file);
    } catch (e) {
      await fsp.rm(tmp, { force: true });
      throw e;
    }
    const etag = `"${hash.digest("hex")}"`;
    const sidecarTmp = `${file}.json.tmp-${process.pid}`;
    await fsp.writeFile(sidecarTmp, JSON.stringify({ etag, size, uploadedAt: new Date().toISOString() }));
    await fsp.rename(sidecarTmp, `${file}.json`);
    return { partNumber, etag, size };
  }

  async listParts(_key: string, uploadId: string): Promise<UploadedPart[]> {
    const dir = this.uploadDir(uploadId);
    await this.readMeta(uploadId);
    const names = await fsp.readdir(dir);
    const parts: UploadedPart[] = [];
    for (const n of names) {
      const m = /^part-(\d{6})\.json$/.exec(n);
      if (!m) continue;
      try {
        const meta = JSON.parse(await fsp.readFile(path.join(dir, n), "utf8")) as { etag: string; size: number };
        parts.push({ partNumber: Number(m[1]), etag: meta.etag, size: meta.size });
      } catch {
        /* a sidecar being replaced; skip */
      }
    }
    parts.sort((a, b) => a.partNumber - b.partNumber);
    return parts;
  }

  async completeMultipartUpload(key: string, uploadId: string, parts: UploadedPart[]): Promise<{ etag: string | null }> {
    const dir = this.uploadDir(uploadId);
    const meta = await this.readMeta(uploadId);
    if (meta.key !== key) throw new Error("uploadId does not belong to this key");
    const sorted = parts.slice().sort((a, b) => a.partNumber - b.partNumber);
    const present = new Map((await this.listParts(key, uploadId)).map((p) => [p.partNumber, p]));
    for (const p of sorted) {
      const have = present.get(p.partNumber);
      if (!have) throw new Error(`InvalidPart: part ${p.partNumber} missing`);
      if (have.etag !== p.etag) throw new Error(`InvalidPart: etag mismatch for part ${p.partNumber}`);
    }
    const target = this.objectPath(key);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const assembling = `${target}.assembling`;
    await fsp.rm(assembling, { force: true });
    // Part 1 becomes the file; the rest are appended and deleted one by one (peak extra disk ≈ one part).
    await fsp.rename(path.join(dir, partName(sorted[0].partNumber)), assembling);
    for (const p of sorted.slice(1)) {
      const src = path.join(dir, partName(p.partNumber));
      await pipeline(fs.createReadStream(src), fs.createWriteStream(assembling, { flags: "a" }));
      await fsp.rm(src, { force: true });
    }
    await fsp.rename(assembling, target);
    await fsp.writeFile(`${target}.meta.json`, JSON.stringify({ contentType: meta.contentType, uploadId, parts: sorted.length, completedAt: new Date().toISOString() }));
    await fsp.rm(dir, { recursive: true, force: true });
    return { etag: `"${uploadId}-${sorted.length}"` };
  }

  async deleteObject(key: string): Promise<void> {
    const p = this.objectPath(key);
    await fsp.rm(p, { force: true });
    await fsp.rm(`${p}.meta.json`, { force: true });
  }

  async abortMultipartUpload(_key: string, uploadId: string): Promise<void> {
    await fsp.rm(this.uploadDir(uploadId), { recursive: true, force: true });
  }

  async listMultipartUploads(prefix = ""): Promise<InProgressUpload[]> {
    const base = path.join(this.root, "uploads");
    const out: InProgressUpload[] = [];
    for (const id of await fsp.readdir(base).catch(() => [] as string[])) {
      try {
        const meta = await this.readMeta(id);
        if (meta.key.startsWith(prefix)) out.push({ key: meta.key, uploadId: id, initiated: meta.initiated ? new Date(meta.initiated) : null });
      } catch {
        /* not an upload dir */
      }
    }
    return out;
  }

  /* ---------- single objects (segments, final.mp4) ---------- */

  async objectUploadTarget(_key: string, size: number, _contentType: string, ctx: { recordingId: string; seq: number }): Promise<ObjectUploadTarget> {
    await this.ensureCapacity(size);
    return {
      url: `/api/v1/recordings/${ctx.recordingId}/segments/${ctx.seq}/blob`,
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    };
  }

  /** Stream a request body to `objects/<key>` (temp file + rename, MD5 as ETag). */
  async writeObject(key: string, body: Readable, expectedSize: number, contentType: string): Promise<{ size: number; etag: string }> {
    await this.ensureCapacity(expectedSize);
    const target = this.objectPath(key);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    const hash = crypto.createHash("md5");
    let size = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    try {
      await pipeline(body, counter, fs.createWriteStream(tmp, { flags: "w" }));
      if (size !== expectedSize) throw new Error(`Body is ${size} B, expected ${expectedSize} B`);
      await fsp.rename(tmp, target);
    } catch (e) {
      await fsp.rm(tmp, { force: true });
      throw e;
    }
    const etag = `"${hash.digest("hex")}"`;
    await fsp.writeFile(`${target}.meta.json`, JSON.stringify({ contentType, etag, size, completedAt: new Date().toISOString() }));
    return { size, etag };
  }

  async putObjectFromFile(key: string, filePath: string, contentType: string): Promise<{ size: number }> {
    const st = await fsp.stat(filePath);
    await this.ensureCapacity(st.size);
    const target = this.objectPath(key);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    try {
      await fsp.rename(filePath, target); // same volume: instant
    } catch {
      await pipeline(fs.createReadStream(filePath), fs.createWriteStream(target));
      await fsp.rm(filePath, { force: true });
    }
    await fsp.writeFile(`${target}.meta.json`, JSON.stringify({ contentType, size: st.size, completedAt: new Date().toISOString() }));
    return { size: st.size };
  }

  async objectGetUrl(): Promise<null> {
    return null;
  }

  /* ---------- objects ---------- */

  async headObject(key: string): Promise<ObjectInfo> {
    const p = this.objectPath(key);
    const st = await fsp.stat(p);
    let contentType: string | null = null;
    try {
      contentType = (JSON.parse(await fsp.readFile(`${p}.meta.json`, "utf8")) as { contentType?: string }).contentType ?? null;
    } catch {
      /* no sidecar */
    }
    return { size: st.size, contentType, etag: null };
  }

  async getObjectStream(key: string): Promise<{ body: Readable; size: number | null }> {
    const p = this.objectPath(key);
    const st = await fsp.stat(p);
    return { body: fs.createReadStream(p), size: st.size };
  }

  async downloadUrl(): Promise<null> {
    return null; // served by the download route with Range support
  }

  /* ---------- capacity ---------- */

  async ensureCapacity(bytes: number): Promise<void> {
    const s = await this.status();
    if (s.freeBytes !== null && s.freeBytes - bytes < this.reserveBytes) {
      throw new StorageFullError(s.freeBytes, bytes + this.reserveBytes);
    }
  }

  async status(): Promise<StorageStatus> {
    try {
      const st = await fsp.statfs(this.root);
      return { backend: "local", freeBytes: Number(st.bavail) * Number(st.bsize), totalBytes: Number(st.blocks) * Number(st.bsize) };
    } catch {
      return { backend: "local", freeBytes: null, totalBytes: null };
    }
  }

  private async readMeta(uploadId: string): Promise<{ key: string; contentType: string; initiated?: string }> {
    const raw = await fsp.readFile(path.join(this.uploadDir(uploadId), "meta.json"), "utf8").catch(() => {
      throw Object.assign(new Error("NoSuchUpload"), { name: "NoSuchUpload" });
    });
    return JSON.parse(raw) as { key: string; contentType: string; initiated?: string };
  }
}
