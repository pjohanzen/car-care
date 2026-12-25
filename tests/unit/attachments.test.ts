import { describe, expect, it } from 'vitest';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_SIZE_BYTES,
  fileToAttachmentPayload,
  formatFileSize,
  isImageMimeType,
  isPdfMimeType,
  validateAttachmentFile,
} from '@/lib/domain/attachments';

function fileMeta(
  overrides: Partial<{ name: string; size: number; type: string }> = {},
): { name: string; size: number; type: string } {
  return {
    name: 'receipt.pdf',
    size: 1_024,
    type: 'application/pdf',
    ...overrides,
  };
}

describe('attachment constants', () => {
  it('exposes the 10 MB size limit and allowed MIME types', () => {
    expect(MAX_ATTACHMENT_SIZE_BYTES).toBe(10 * 1024 * 1024);
    expect(ALLOWED_ATTACHMENT_MIME_TYPES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/heic',
      'application/pdf',
    ]);
  });
});

describe('validateAttachmentFile', () => {
  it('accepts every allowed image and PDF MIME type', () => {
    for (const mimeType of ALLOWED_ATTACHMENT_MIME_TYPES) {
      const result = validateAttachmentFile(
        fileMeta({ name: 'upload', type: mimeType, size: 2_048 }),
      );
      expect(result).toEqual({ valid: true });
    }
  });

  it('accepts MIME types with parameters and mixed casing', () => {
    expect(
      validateAttachmentFile(fileMeta({ type: 'IMAGE/JPEG; charset=binary' })),
    ).toEqual({ valid: true });
  });

  it('rejects empty files', () => {
    const result = validateAttachmentFile(fileMeta({ size: 0 }));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toMatch(/empty/i);
    }
  });

  it('accepts a file at exactly the 10 MB limit and rejects anything larger', () => {
    expect(
      validateAttachmentFile(fileMeta({ size: MAX_ATTACHMENT_SIZE_BYTES })),
    ).toEqual({ valid: true });

    const result = validateAttachmentFile(
      fileMeta({ size: MAX_ATTACHMENT_SIZE_BYTES + 1 }),
    );
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toMatch(/too large/i);
      expect(result.error).toContain('10 MB');
    }
  });

  it('rejects blank file names and non-finite sizes', () => {
    expect(validateAttachmentFile(fileMeta({ name: '   ' })).valid).toBe(false);
    expect(validateAttachmentFile(fileMeta({ size: Number.NaN })).valid).toBe(false);
    expect(validateAttachmentFile(fileMeta({ size: -10 })).valid).toBe(false);
  });

  it('rejects executables and archives even when named like documents', () => {
    const cases = [
      fileMeta({ name: 'setup.exe', type: 'application/x-msdownload' }),
      fileMeta({ name: 'installer.exe', type: 'application/vnd.microsoft.portable-executable' }),
      fileMeta({ name: 'payload.sh', type: 'application/x-sh' }),
      fileMeta({ name: 'archive.zip', type: 'application/zip' }),
      fileMeta({ name: 'setup.exe', type: '' }),
      fileMeta({ name: 'archive.zip', type: '' }),
      fileMeta({ name: 'notes.txt', type: 'text/plain' }),
      fileMeta({ name: 'document.docx', type: '' }),
      fileMeta({ name: 'script.sh', type: '' }),
    ];
    for (const candidate of cases) {
      const result = validateAttachmentFile(candidate);
      expect(result.valid, `${candidate.name} (${candidate.type})`).toBe(false);
      if (!result.valid) {
        expect(result.error).toMatch(/unsupported file type/i);
      }
    }
  });

  it('does not fall back to the extension when a disallowed MIME type is declared', () => {
    const result = validateAttachmentFile(
      fileMeta({ name: 'receipt.pdf', type: 'application/octet-stream' }),
    );
    expect(result.valid).toBe(false);
  });

  it('falls back to the extension when the browser leaves file.type empty', () => {
    const acceptedNames = [
      'receipt.pdf',
      'RECEIPT.PDF',
      'photo.jpg',
      'photo.JPEG',
      'image.png',
      'picture.webp',
      'animation.gif',
      'IMG_1234.HEIC',
    ];
    for (const name of acceptedNames) {
      const result = validateAttachmentFile(fileMeta({ name, type: '' }));
      expect(result, name).toEqual({ valid: true });
    }
  });

  it('rejects unknown extensions when the browser leaves file.type empty', () => {
    const rejectedNames = ['notes.txt', 'data.bin', 'noextension', '.pdf', 'archive.tar.gz'];
    for (const name of rejectedNames) {
      const result = validateAttachmentFile(fileMeta({ name, type: '' }));
      expect(result.valid, name).toBe(false);
    }
  });

  it('still enforces size limits for extension-fallback files', () => {
    const result = validateAttachmentFile(
      fileMeta({ name: 'huge.pdf', type: '', size: MAX_ATTACHMENT_SIZE_BYTES + 5 }),
    );
    expect(result.valid).toBe(false);
  });
});

describe('formatFileSize', () => {
  it('formats bytes, kilobytes, megabytes, and gigabytes cleanly', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(-100)).toBe('0 B');
    expect(formatFileSize(Number.NaN)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1023)).toBe('1023 B');
    expect(formatFileSize(1024)).toBe('1 KB');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(150 * 1024)).toBe('150 KB');
    expect(formatFileSize(10 * 1024 * 1024)).toBe('10 MB');
    expect(formatFileSize(MAX_ATTACHMENT_SIZE_BYTES)).toBe('10 MB');
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatFileSize(1024 * 1024 * 1024)).toBe('1 GB');
  });
});

describe('MIME type predicates', () => {
  it('detects image MIME types regardless of casing or parameters', () => {
    expect(isImageMimeType('image/jpeg')).toBe(true);
    expect(isImageMimeType('IMAGE/PNG')).toBe(true);
    expect(isImageMimeType('image/heic; charset=binary')).toBe(true);
    expect(isImageMimeType('image/svg+xml')).toBe(true);
    expect(isImageMimeType('application/pdf')).toBe(false);
    expect(isImageMimeType('')).toBe(false);
  });

  it('detects PDF MIME types', () => {
    expect(isPdfMimeType('application/pdf')).toBe(true);
    expect(isPdfMimeType('APPLICATION/PDF')).toBe(true);
    expect(isPdfMimeType('application/pdf; version=1.7')).toBe(true);
    expect(isPdfMimeType('image/png')).toBe(false);
    expect(isPdfMimeType('application/octet-stream')).toBe(false);
    expect(isPdfMimeType('')).toBe(false);
  });
});

describe('fileToAttachmentPayload', () => {
  it('maps a File into the attachment payload shape', () => {
    const file = new File(['hello world'], 'photo.png', { type: 'image/png' });
    const payload = fileToAttachmentPayload(file);

    expect(payload).toEqual({
      fileName: 'photo.png',
      mimeType: 'image/png',
      size: 11,
      blob: file,
    });
    expect(payload.blob).toBe(file);
  });

  it('infers the MIME type from the extension when file.type is empty', () => {
    const pdf = new File(['%PDF-1.7'], 'receipt.pdf', { type: '' });
    expect(fileToAttachmentPayload(pdf).mimeType).toBe('application/pdf');

    const heic = new File(['heic-bytes'], 'IMG_0001.HEIC', { type: '' });
    expect(fileToAttachmentPayload(heic).mimeType).toBe('image/heic');
  });

  it('falls back to application/octet-stream for unknown extensions without a type', () => {
    const file = new File(['data'], 'blob.unknown', { type: '' });
    expect(fileToAttachmentPayload(file).mimeType).toBe('application/octet-stream');
  });

  it('normalizes declared MIME type casing and parameters', () => {
    const file = new File(['x'], 'photo.jpg', { type: 'IMAGE/JPEG; charset=binary' });
    expect(fileToAttachmentPayload(file).mimeType).toBe('image/jpeg');
  });
});
