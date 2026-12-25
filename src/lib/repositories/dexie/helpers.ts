import type { StoredAttachment } from '@/lib/db/dexie';
import type { Attachment, SerializedAttachment } from '@/types/domain';

/**
 * Car Care — internal helpers for the Dexie repository implementation.
 */

let idCounter = 0;

/**
 * Generates a prefixed identifier that is unique and lexicographically
 * increasing with creation order (timestamp + monotonic counter + random),
 * so "newest first" tie-breaks remain deterministic within the same millisecond.
 */
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const timePart = Date.now().toString(36).padStart(9, '0');
  const counterPart = idCounter.toString(36).padStart(4, '0');
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  let randomPart: string;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    randomPart = cryptoObj.randomUUID().replace(/-/g, '').slice(0, 12);
  } else {
    randomPart = `${Math.random().toString(36).slice(2, 10)}${Math.random()
      .toString(36)
      .slice(2, 6)}`;
  }
  return `${prefix}_${timePart}${counterPart}_${randomPart}`;
}

/** Current time as an ISO-8601 timestamp. */
export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Returns the current timestamp, but strictly later than `previous` so an
 * update made within the same millisecond still records a newer `updatedAt`.
 */
export function isoAfter(previous?: string | null): string {
  const now = Date.now();
  if (previous) {
    const previousMs = Date.parse(previous);
    if (Number.isFinite(previousMs) && now <= previousMs) {
      return new Date(previousMs + 1).toISOString();
    }
  }
  return new Date(now).toISOString();
}

/** Returns a shallow copy without `undefined`-valued keys. */
export function stripUndefined<T extends object>(value: T): T {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) result[key] = entry;
  }
  return result as T;
}

/** Rounds a monetary amount to two decimal places (avoids float drift). */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Encodes bytes to standard base64. Works in browsers/jsdom and Node (falls
 * back to Buffer when `btoa` is unavailable).
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    for (let i = 0; i < chunk.length; i += 1) {
      binary += String.fromCharCode(chunk[i] as number);
    }
  }
  if (typeof btoa === 'function') return btoa(binary);
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  throw new Error('No base64 encoder available in this environment');
}

/** Decodes standard base64 to bytes (browser/jsdom and Node compatible). */
export function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(cleaned, 'base64'));
  }
  throw new Error('No base64 decoder available in this environment');
}

/**
 * Reads a Blob's bytes into an ArrayBuffer. Prefers `blob.arrayBuffer()` where
 * available (browsers, Node) and falls back to `FileReader` for environments
 * such as jsdom whose Blob lacks `arrayBuffer()`.
 */
export async function readBlobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (blob && typeof blob.arrayBuffer === 'function') {
    try {
      return await blob.arrayBuffer();
    } catch {
      // Fall through to FileReader (e.g. exotic Blob implementations).
    }
  }
  if (typeof FileReader !== 'undefined') {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result;
        if (result instanceof ArrayBuffer) {
          resolve(result);
          return;
        }
        reject(new Error('Unexpected FileReader result while reading Blob'));
      };
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read attachment blob'));
      reader.readAsArrayBuffer(blob);
    });
  }
  throw new Error('No Blob reader available in this environment');
}

/** Reads a Blob as base64, compatible with browsers, jsdom, and Node. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await readBlobBytes(blob);
  return bytesToBase64(new Uint8Array(buffer));
}

/**
 * Converts a contract attachment into its DB storage record, capturing the
 * raw bytes so environments that cannot structured-clone Blobs still retain
 * the file contents.
 */
export async function prepareAttachmentForStorage(
  attachment: Attachment,
): Promise<StoredAttachment> {
  const blobData = await readBlobBytes(attachment.blob);
  return { ...attachment, blobData };
}

/** Converts a stored attachment into its portable base64 backup shape. */
export async function serializeAttachment(attachment: Attachment): Promise<SerializedAttachment> {
  const dataBase64 = await blobToBase64(attachment.blob);
  return {
    id: attachment.id,
    entityType: attachment.entityType,
    entityId: attachment.entityId,
    vehicleId: attachment.vehicleId,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    size: attachment.size,
    dataBase64,
    createdAt: attachment.createdAt,
  };
}

/** Reconstructs a Blob from base64 backup data. */
export function base64ToBlob(dataBase64: string, mimeType: string): Blob {
  const bytes = base64ToBytes(dataBase64);
  // Copy into a fresh ArrayBuffer-backed view for broad BlobPart compatibility.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: mimeType });
}
