import type { Readable } from "node:stream";
import type { UploadedPart } from "../../shared/types";

/**
 * Storage abstraction. Two backends:
 *  - "local": video parts are PUT to this server (same origin) and kept on the instance's disk
 *             (AWS Lightsail / any VPS). No CORS, no presigned URLs, no third-party bucket.
 *  - "s3":    any S3-compatible bucket (Cloudflare R2, AWS S3, Lightsail Object Storage);
 *             the browser PUTs parts straight to the bucket with presigned URLs.
 */
export type StorageKind = "local" | "s3";

export interface PartUploadTarget {
  /** Where the browser must PUT the raw part body. */
  url: string;
  expiresAt: Date;
}

export interface ObjectInfo {
  size: number | null;
  contentType: string | null;
  etag: string | null;
}

export interface InProgressUpload {
  key: string;
  uploadId: string;
  initiated: Date | null;
}

export interface StorageStatus {
  backend: StorageKind;
  /** Free bytes on the volume holding videos (local backend only). */
  freeBytes: number | null;
  totalBytes: number | null;
}

export interface ObjectUploadTarget {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StorageBackend {
  readonly kind: StorageKind;
  /**
   * Single-PUT upload target for one object (segment files). Local: same-origin route handled by
   * app/api/v1/recordings/[id]/segments/[seq]/blob; s3: presigned PUT with Content-Length bound.
   */
  objectUploadTarget(key: string, size: number, contentType: string, ctx: { recordingId: string; seq: number }): Promise<ObjectUploadTarget>;
  /** Copy a local file into storage under `key` (assembled final.mp4). Streams; never buffers the file. */
  putObjectFromFile(key: string, filePath: string, contentType: string): Promise<{ size: number }>;
  /** Short-lived GET URL for the browser/player; local: null (served by routes with Range). */
  objectGetUrl(key: string): Promise<{ url: string; expiresAt: Date } | null>;
  createMultipartUpload(key: string, contentType: string, metadata: Record<string, string>): Promise<string>;
  /** `recordingId` lets the local backend build a same-origin upload URL. */
  partUploadTarget(key: string, uploadId: string, partNumber: number, size: number, recordingId: string): Promise<PartUploadTarget>;
  listParts(key: string, uploadId: string): Promise<UploadedPart[]>;
  completeMultipartUpload(key: string, uploadId: string, parts: UploadedPart[]): Promise<{ etag: string | null }>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
  headObject(key: string): Promise<ObjectInfo>;
  /** Delete the finished object (no-op if absent). */
  deleteObject(key: string): Promise<void>;
  /** Readable stream of the whole object (validation in "download" mode). */
  getObjectStream(key: string): Promise<{ body: Readable; size: number | null }>;
  /** Local path of the object if it lives on this machine (lets ffprobe read it directly). */
  localPath(key: string): string | null;
  /**
   * Download URL for the browser. S3: presigned GET. Local: null — the download route streams the file itself.
   */
  downloadUrl(key: string, filename?: string): Promise<{ url: string; expiresAt: Date } | null>;
  listMultipartUploads(prefix?: string): Promise<InProgressUpload[]>;
  /** Ensure `bytes` more can be stored; throws a StorageFullError otherwise (local only). */
  ensureCapacity(bytes: number): Promise<void>;
  status(): Promise<StorageStatus>;
}

export class StorageFullError extends Error {
  constructor(
    public freeBytes: number,
    public neededBytes: number,
  ) {
    super(`Insufficient disk space: ${freeBytes} B free, ${neededBytes} B needed`);
  }
}
