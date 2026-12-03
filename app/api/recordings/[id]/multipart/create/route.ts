import { handle, HttpError, json, requireUser, routeId } from "@/lib/server/api";
import { getOwnedRecording, setUploadId } from "@/lib/server/recordings-repo";
import { getStorage } from "@/lib/server/storage";
import { DEFAULT_PART_SIZE, S3_MAX_PARTS, S3_MIN_PART_SIZE } from "@/lib/shared/constants";
import type { MultipartCreateResponse } from "@/lib/shared/types";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/recordings/:id/multipart/create — starts the R2 multipart upload (idempotent). */
export const POST = handle<Ctx>(async (req, ctx) => {
  const user = await requireUser(req);
  const id = await routeId(ctx);
  const rec = getOwnedRecording(id, user.id);
  if (!rec) throw new HttpError(404, "NOT_FOUND", "Recording not found");

  if (rec.upload_id && rec.status === "uploading") {
    const res: MultipartCreateResponse = {
      uploadId: rec.upload_id,
      objectKey: rec.object_key,
      partSizeHint: DEFAULT_PART_SIZE,
      minPartSize: S3_MIN_PART_SIZE,
      maxParts: S3_MAX_PARTS,
    };
    return json(res);
  }
  if (rec.status !== "created") {
    throw new HttpError(409, "BAD_STATE", `Recording is ${rec.status}`);
  }

  const uploadId = await getStorage().createMultipartUpload(rec.object_key, rec.mime_type ?? "application/octet-stream", {
    "recording-id": rec.id,
    "user-id": user.id,
  });
  setUploadId(rec.id, uploadId);
  const res: MultipartCreateResponse = {
    uploadId,
    objectKey: rec.object_key,
    partSizeHint: DEFAULT_PART_SIZE,
    minPartSize: S3_MIN_PART_SIZE,
    maxParts: S3_MAX_PARTS,
  };
  return json(res, { status: 201 });
});
