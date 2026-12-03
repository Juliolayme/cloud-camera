import "server-only";
import {
  S3Client,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  ListPartsCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  HeadObjectCommand,
  GetObjectCommand,
  ListMultipartUploadsCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getEnv } from "./env";
import { PRESIGN_DOWNLOAD_EXPIRES_SECONDS, PRESIGN_PART_EXPIRES_SECONDS } from "../shared/constants";
import type { UploadedPart } from "../shared/types";

/**
 * Cloudflare R2 via the S3-compatible API.
 * The secret key only ever lives in this process. Clients get short-lived presigned URLs.
 */

let client: S3Client | null = null;

export function getR2(): S3Client {
  if (client) return client;
  const env = getEnv();
  client = new S3Client({
    region: "auto",
    endpoint: env.R2_ENDPOINT ?? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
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
  return getEnv().R2_BUCKET;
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
    ...(filename ? { ResponseContentDisposition: `attachment; filename="${filename.replace(/"/g, "")}"` } : {}),
  });
  const url = await getSignedUrl(getR2(), cmd, { expiresIn: PRESIGN_DOWNLOAD_EXPIRES_SECONDS });
  return { url, expiresAt: new Date(Date.now() + PRESIGN_DOWNLOAD_EXPIRES_SECONDS * 1000) };
}

export async function getObjectStream(key: string) {
  const res = await getR2().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!res.Body) throw new Error("Empty body from R2");
  return { body: res.Body, size: res.ContentLength ?? null };
}

export interface InProgressUpload {
  key: string;
  uploadId: string;
  initiated: Date | null;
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

/** Object key layout: recordings/<userId>/<yyyy>/<mm>/<recordingId>.<ext> */
export function buildObjectKey(userId: string, recordingId: string, mimeType: string): string {
  const d = new Date();
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const ext = extensionForMime(mimeType);
  return `recordings/${userId}/${yyyy}/${mm}/${recordingId}.${ext}`;
}

export function extensionForMime(mimeType: string): string {
  const base = mimeType.split(";")[0].trim().toLowerCase();
  if (base === "video/mp4") return "mp4";
  if (base === "video/webm") return "webm";
  if (base === "video/quicktime") return "mov";
  if (base === "video/x-matroska") return "mkv";
  return "bin";
}
