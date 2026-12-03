import { S3_MIN_PART_SIZE } from "../shared/constants";

/**
 * Accumulates MediaRecorder chunks into multipart parts of EXACTLY partSize bytes
 * (except the final part). Cloudflare R2 rejects CompleteMultipartUpload with
 * "InvalidPart: All non-trailing parts must have the same length", so parts are cut
 * with Blob.slice(), which is a byte-range reference in every major browser — no copy.
 *
 * Only the chunks of the *current* part are referenced; once a part is emitted the
 * assembler drops its references. Pure logic, testable with fake Blobs.
 */
export interface AssembledPart {
  partNumber: number;
  blob: Blob;
  size: number;
  chunkCount: number;
  isFinal: boolean;
}

export class PartAssembler {
  private chunks: Blob[] = [];
  private buffered = 0;
  private nextPartNumber: number;
  private chunksInCurrent = 0;
  private finished = false;

  constructor(
    private readonly partSize: number,
    firstPartNumber = 1,
  ) {
    if (partSize < S3_MIN_PART_SIZE) throw new Error("partSize must be >= 5 MiB");
    this.nextPartNumber = firstPartNumber;
  }

  /** Bytes waiting in the current (unfinished) part. */
  get bufferedBytes(): number {
    return this.buffered;
  }

  get upcomingPartNumber(): number {
    return this.nextPartNumber;
  }

  /** Add a recorder chunk; returns zero or more complete parts of exactly partSize bytes. */
  push(chunk: Blob): AssembledPart[] {
    if (this.finished) throw new Error("assembler finished");
    if (chunk.size === 0) return [];
    this.chunks.push(chunk);
    this.buffered += chunk.size;
    this.chunksInCurrent += 1;
    const out: AssembledPart[] = [];
    while (this.buffered >= this.partSize) {
      // Blob([...]) and Blob.slice() are reference operations: no bytes are copied.
      const whole = new Blob(this.chunks);
      const part = whole.slice(0, this.partSize);
      const rest = whole.slice(this.partSize);
      out.push({
        partNumber: this.nextPartNumber++,
        blob: part,
        size: part.size,
        chunkCount: this.chunksInCurrent,
        isFinal: false,
      });
      this.chunks = rest.size > 0 ? [rest] : [];
      this.buffered = rest.size;
      this.chunksInCurrent = rest.size > 0 ? 1 : 0;
    }
    return out;
  }

  /** Flush whatever remains as the final part (may be < partSize, may be null if empty). */
  finish(): AssembledPart | null {
    this.finished = true;
    if (this.buffered === 0) return null;
    const blob = new Blob(this.chunks);
    const part: AssembledPart = {
      partNumber: this.nextPartNumber++,
      blob,
      size: blob.size,
      chunkCount: this.chunksInCurrent,
      isFinal: true,
    };
    this.chunks = [];
    this.buffered = 0;
    this.chunksInCurrent = 0;
    return part;
  }
}
