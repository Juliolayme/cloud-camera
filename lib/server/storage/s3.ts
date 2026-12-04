import "server-only";
import { contentDisposition } from "./keys";
import {
  S3Client,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  ListPartsCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListMultipartUploadsCommand,
  PutObjectCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Upload } from "@aws-sdk/lib-storage";
import fs from "node:fs";
import type { Readable } from "node:stream";
import { getEnv } from "../env";
import { PRESIGN_DOWNLOAD_EXPIRES_SECONDS, PRESIGN_PART_EXPIRES_SECONDS, PRESIGN_SEGMENT_EXPIRES_SECONDS } from "../../shared/constants";
import type { UploadedPart } from "../../shared/types";
import type { InProgressUpload, ObjectInfo, ObjectUploadTarget, PartUploadTarget, StorageBackend, StorageStatus } from "./types";

/**
 * S3-compatible backend: Cloudflare R2 (default endpoint), AWS S3, Lightsail Object Storage, MinIO.
 * The secret key only ever lives in this process. Clients get short-lived presigned URLs.
 */

let client: S3Client | null = null;

export function getR2(): S3Client {
  if (client) return client;
  const env = getEnv();
  if (!env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET) {
    throw new Error("STORAGE_BACKEND=s3 requires R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET");
  }
  const endpoint = env.R2_ENDPOINT ?? (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined);
  client = new S3Client({
    region: env.R2_REGION,
    ...(endpoint ? { endpoint } : {}),
    credentials: {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
    // R2 does not support the newer flexible checksum defaults for every operation.
    forcePathStyle: env.R2_FORCE_PATH_STYLE,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return client;
}

export function bucket(): string {
  return getEnv().R2_BUCKET!;
}

export async function createMultipartUpload(key: string, contentType: string, metadata: Record<string, string>) {
  const res = await getR2().send(
    new CreateMultipartUploadCommand({
      Bucket: bucket(),
      Key: key,
      ContentType: contentType,
      Metadata: metadata,
    }),
  );
  if (!res.UploadId) throw new Error("R2 did not return an UploadId");
  return res.UploadId;
}

export async function presignUploadPart(key: string, uploadId: string, partNumber: number, contentLength?: number) {
  const cmd = new UploadPartCommand({
    Bucket: bucket(),
    Key: key,
    UploadId: uploadId,
    PartNumber: partNumber,
    // Binding ContentLength into the signature makes the presigned URL unusable for a different size.
    ...(contentLength && getEnv().R2_BIND_PART_SIZE ? { ContentLength: contentLength } : {}),
  });
  const url = await getSignedUrl(getR2(), cmd, { expiresIn: PRESIGN_PART_EXPIRES_SECONDS });
  return { url, expiresAt: new Date(Date.now() + PRESIGN_PART_EXPIRES_SECONDS * 1000) };
}

export async function listParts(key: string, uploadId: string): Promise<UploadedPart[]> {
  const parts: UploadedPart[] = [];
  let marker: number | undefined;
  for (;;) {
    const res = await getR2().send(
      new ListPartsCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumberMarker: marker?.toString() }),
    );
    for (const p of res.Parts ?? []) {
      if (p.PartNumber && p.ETag) parts.push({ partNumber: p.PartNumber, etag: p.ETag, size: p.Size ?? 0 });
    }
    if (!res.IsTruncated || !res.NextPartNumberMarker) break;
    marker = Number(res.NextPartNumberMarker);
  }
  parts.sort((a, b) => a.partNumber - b.partNumber);
  return parts;
}

export async function completeMultipartUpload(key: string, uploadId: string, parts: UploadedPart[]) {
  const completed: CompletedPart[] = parts
    .slice()
    .sort((a, b) => a.partNumber - b.partNumber)
    .map((p) => ({ PartNumber: p.partNumber, ETag: p.etag }));
  const res = await getR2().send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket(),
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: completed },
    }),
  );
  return { etag: res.ETag ?? null };
}

/** Presigned single PUT for a segment; Content-Length and Content-Type are part of the signature. */
export async function presignPutObject(key: string, size: number, contentType: string): Promise<ObjectUploadTarget> {
  const cmd = new PutObjectCommand({ Bucket: bucket(), Key: key, ContentLength: size, ContentType: contentType });
  const url = await getSignedUrl(getR2(), cmd, { expiresIn: PRESIGN_SEGMENT_EXPIRES_SECONDS });
  return { url, method: "PUT", headers: { "Content-Type": contentType }, expiresAt: new Date(Date.now() + PRESIGN_SEGMENT_EXPIRES_SECONDS * 1000) };
}

/** Upload a local file (assembled MP4) with the SDK's managed multipart uploader; streams from disk. */
export async function putObjectFromFile(key: string, filePath: string, contentType: string): Promise<{ size: number }> {
  const st = await fs.promises.stat(filePath);
  const up = new Upload({
    client: getR2(),
    params: { Bucket: bucket(), Key: key, Body: fs.createReadStream(filePath), ContentType: contentType },
    partSize: 16 * 1024 * 1024,
    queueSize: 2,
    leavePartsOnError: false,
  });
  await up.done();
  return { size: st.size };
}

export async function presignGetObject(key: string): Promise<{ url: string; expiresAt: Date }> {
  const cmd = new GetObjectCommand({ Bucket: bucket(), Key: key });
  const url = await getSignedUrl(getR2(), cmd, { expiresIn: PRESIGN_DOWNLOAD_EXPIRES_SECONDS });
  return { url, expiresAt: new Date(Date.now() + PRESIGN_DOWNLOAD_EXPIRES_SECONDS * 1000) };
}

export async function deleteObject(key: string): Promise<void> {
  const env = getEnv();
  await getR2().send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET!, Key: key }));
}

export async function abortMultipartUpload(key: string, uploadId: string) {
  await getR2().send(new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId }));
}

export async function headObject(key: string) {
  const res = await getR2().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
  return { size: res.ContentLength ?? null, contentType: res.ContentType ?? null, etag: res.ETag ?? null };
}

export async function presignDownload(key: string, filename?: string) {
  const cmd = new GetObjectCommand({
    Bucket: bucket(),
    Key: key,
    ...(filename ? { ResponseContentDisposition: contentDisposition("attachment", filename) } : {}),
  });
  const url = await getSignedUrl(getR2(), cmd, { expiresIn: PRESIGN_DOWNLOAD_EXPIRES_SECONDS });
  return { url, expiresAt: new Date(Date.now() + PRESIGN_DOWNLOAD_EXPIRES_SECONDS * 1000) };
}

export async function getObjectStream(key: string) {
  const res = await getR2().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!res.Body) throw new Error("Empty body from R2");
  return { body: res.Body, size: res.ContentLength ?? null };
}

export async function listMultipartUploads(prefix?: string): Promise<InProgressUpload[]> {
  const out: InProgressUpload[] = [];
  let keyMarker: string | undefined;
  let uploadIdMarker: string | undefined;
  for (;;) {
    const res = await getR2().send(
      new ListMultipartUploadsCommand({
        Bucket: bucket(),
        Prefix: prefix,
        KeyMarker: keyMarker,
        UploadIdMarker: uploadIdMarker,
      }),
    );
    for (const u of res.Uploads ?? []) {
      if (u.Key && u.UploadId) out.push({ key: u.Key, uploadId: u.UploadId, initiated: u.Initiated ?? null });
    }
    if (!res.IsTruncated) break;
    keyMarker = res.NextKeyMarker;
    uploadIdMarker = res.NextUploadIdMarker;
    if (!keyMarker && !uploadIdMarker) break;
  }
  return out;
}

/** Adapter exposing the functions above through the StorageBackend interface. */
export class S3Storage implements StorageBackend {
  readonly kind = "s3" as const;
  createMultipartUpload = createMultipartUpload;
  async partUploadTarget(key: string, uploadId: string, partNumber: number, size: number): Promise<PartUploadTarget> {
    return presignUploadPart(key, uploadId, partNumber, size);
  }
  listParts = listParts;
  completeMultipartUpload = completeMultipartUpload;
  abortMultipartUpload = abortMultipartUpload;
  deleteObject = deleteObject;
  async objectUploadTarget(key: string, size: number, contentType: string): Promise<ObjectUploadTarget> {
    return presignPutObject(key, size, contentType);
  }
  putObjectFromFile = putObjectFromFile;
  objectGetUrl = presignGetObject;
  async headObject(key: string): Promise<ObjectInfo> {
    return headObject(key);
  }
  async getObjectStream(key: string): Promise<{ body: Readable; size: number | null }> {
    const r = await getObjectStream(key);
    return { body: r.body as unknown as Readable, size: r.size };
  }
  localPath(): null {
    return null;
  }
  downloadUrl = presignDownload;
  listMultipartUploads = listMultipartUploads;
  async ensureCapacity(): Promise<void> {
    /* object storage: no local capacity constraint */
  }
  async status(): Promise<StorageStatus> {
    return { backend: "s3", freeBytes: null, totalBytes: null };
  }
}
