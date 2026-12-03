import type { RecordingStatus, ValidationStatus } from "@/lib/shared/types";

export default function ValidationBadge({ status, recordingStatus }: { status: ValidationStatus | null; recordingStatus: RecordingStatus }) {
  if (!status) {
    if (recordingStatus === "validating" || recordingStatus === "completed") return <span className="tag">Đang kiểm tra…</span>;
    if (recordingStatus === "uploading") return <span className="tag">Đang upload</span>;
    return <span className="tag">{recordingStatus}</span>;
  }
  switch (status) {
    case "PASS_1080P_60":
      return <span className="tag ok">1080p ≈60 fps (đã xác minh)</span>;
    case "PASS_1080P_30":
      return <span className="tag warn">1080p ≈30 fps — không đạt 60</span>;
    case "BELOW_TARGET":
      return <span className="tag danger">Dưới mục tiêu</span>;
    case "VALIDATION_FAILED":
    default:
      return <span className="tag danger">Không kiểm tra được</span>;
  }
}
