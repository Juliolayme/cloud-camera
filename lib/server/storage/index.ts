import "server-only";
import { getEnv } from "../env";
import { LocalStorage } from "./local";
import { S3Storage } from "./s3";
import type { StorageBackend } from "./types";

let instance: StorageBackend | null = null;

/** The configured storage backend (STORAGE_BACKEND=local|s3). */
export function getStorage(): StorageBackend {
  if (instance) return instance;
  instance = getEnv().STORAGE_BACKEND === "s3" ? new S3Storage() : new LocalStorage();
  return instance;
}

export function getLocalStorage(): LocalStorage | null {
  const s = getStorage();
  return s instanceof LocalStorage ? s : null;
}

export { StorageFullError } from "./types";
export type { StorageBackend, StorageStatus } from "./types";
