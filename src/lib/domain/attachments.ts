/**
 * Car Care — attachment validation helpers
 *
 * Keeps file-type, size, and formatting rules in one place so upload UI and
 * tests share the exact same policy.
 */

export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024;

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'application/pdf',
] as const;

export type AttachmentValidationResult =
  | { valid: true }
  | { valid: false; error: string };

type AllowedMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

const EXTENSION_TO_MIME_TYPE: Record<string, AllowedMimeType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  pdf: 'application/pdf',
};

const UNSUPPORTED_TYPE_MESSAGE =
  'Unsupported file type. Attach a JPEG, PNG, WebP, GIF, HEIC image, or PDF.';

function normalizeMimeType(mimeType: string | null | undefined): string {
  if (!mimeType) return '';
  return (mimeType.split(';')[0] ?? '').trim().toLowerCase();
}

function isAllowedMimeType(mimeType: string): mimeType is AllowedMimeType {
  return (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(mimeType);
}

function getFileExtension(fileName: string): string {
  const base = fileName.trim().toLowerCase();
  const lastDot = base.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === base.length - 1) return '';
  return base.slice(lastDot + 1);
}

function resolveMimeTypeFromFileName(fileName: string): AllowedMimeType | null {
  const extension = getFileExtension(fileName);
  if (!extension) return null;
  return EXTENSION_TO_MIME_TYPE[extension] ?? null;
}

/** Formats a byte count in binary units, e.g. `512 B`, `1.5 KB`, `10 MB`. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;

  const units = ['KB', 'MB', 'GB'] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const fixed = value >= 100 ? value.toFixed(0) : value.toFixed(1);
  const trimmed = fixed.replace(/\.0$/, '');
  return `${trimmed} ${units[unitIndex] ?? 'B'}`;
}

/** Returns true for any `image/*` MIME type (case-insensitive, params ignored). */
export function isImageMimeType(mimeType: string): boolean {
  return normalizeMimeType(mimeType).startsWith('image/');
}

/** Returns true when the MIME type is `application/pdf`. */
export function isPdfMimeType(mimeType: string): boolean {
  return normalizeMimeType(mimeType) === 'application/pdf';
}

/**
 * Validates an attachment candidate:
 *  - non-empty file name
 *  - non-empty contents
 *  - at most 10 MB
 *  - JPEG/PNG/WebP/GIF/HEIC image or PDF MIME type
 *
 * When browsers leave `file.type` empty (common for HEIC files), the file
 * extension is used as a fallback to determine the MIME type.
 */
export function validateAttachmentFile(
  file: Pick<File, 'name' | 'size' | 'type'>,
): AttachmentValidationResult {
  if (!file.name || file.name.trim().length === 0) {
    return { valid: false, error: 'File name is required.' };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { valid: false, error: 'File is empty and cannot be attached.' };
  }

  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      valid: false,
      error: `File is too large (${formatFileSize(file.size)}). Maximum allowed size is ${formatFileSize(MAX_ATTACHMENT_SIZE_BYTES)}.`,
    };
  }

  const declaredMimeType = normalizeMimeType(file.type);
  if (declaredMimeType) {
    if (!isAllowedMimeType(declaredMimeType)) {
      return {
        valid: false,
        error: `Unsupported file type "${declaredMimeType}". Attach a JPEG, PNG, WebP, GIF, HEIC image, or PDF.`,
      };
    }
    return { valid: true };
  }

  // Browser left `file.type` empty: fall back to the extension.
  const inferredMimeType = resolveMimeTypeFromFileName(file.name);
  if (!inferredMimeType) {
    return { valid: false, error: UNSUPPORTED_TYPE_MESSAGE };
  }
  return { valid: true };
}

/**
 * Converts a browser `File` into the payload shape expected by the bundled
 * service visit input, filling in the MIME type from the extension when the
 * browser did not provide one.
 */
export function fileToAttachmentPayload(file: File): {
  fileName: string;
  mimeType: string;
  size: number;
  blob: Blob;
} {
  const declaredMimeType = normalizeMimeType(file.type);
  const mimeType =
    declaredMimeType || resolveMimeTypeFromFileName(file.name) || 'application/octet-stream';
  return {
    fileName: file.name,
    mimeType,
    size: file.size,
    blob: file,
  };
}
