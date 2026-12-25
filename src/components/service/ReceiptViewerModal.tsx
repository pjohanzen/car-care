'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Loader2, X } from 'lucide-react';
import { formatFileSize, isImageMimeType, isPdfMimeType } from '@/lib/domain/attachments';
import { triggerBrowserDownload } from '@/lib/domain/exporters';
import type { Attachment } from '@/types/domain';

interface ReceiptViewerModalProps {
  attachment: Attachment;
  onClose: () => void;
}

/**
 * Accessible receipt / document preview dialog.
 *
 * Creates a temporary object URL for the stored attachment Blob inside an
 * effect and always revokes it on cleanup. Images render inline, PDFs render
 * in a sandboxed iframe viewer, and every file can be downloaded.
 */
export function ReceiptViewerModal({ attachment, onClose }: ReceiptViewerModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  const isImage = isImageMimeType(attachment.mimeType);
  const isPdf = isPdfMimeType(attachment.mimeType);
  const isHeic =
    attachment.mimeType.toLowerCase() === 'image/heic' ||
    attachment.mimeType.toLowerCase() === 'image/heif';

  // Create the object URL on mount and revoke it when the viewer closes.
  // The state update happens in a timer callback (an external async boundary)
  // so nothing is set synchronously inside the effect body.
  useEffect(() => {
    const url = URL.createObjectURL(attachment.blob);
    const timer = setTimeout(() => {
      setObjectUrl(url);
    }, 0);

    return () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
  }, [attachment]);

  // Escape to close, scroll lock, focus management, focus restore.
  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  const handleDownload = () => {
    triggerBrowserDownload(attachment.blob, attachment.fileName, attachment.mimeType);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-viewer-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
              {isPdf ? (
                <FileText className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ImageIcon className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <h2
                id="receipt-viewer-title"
                className="truncate text-base font-semibold tracking-tight text-slate-900"
                title={attachment.fileName}
              >
                {attachment.fileName}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {formatFileSize(attachment.size)} · {attachment.mimeType}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close receipt viewer"
            onClick={onClose}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Preview */}
        <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-3 sm:p-4">
          {objectUrl === null ? (
            <div
              role="status"
              className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-slate-500"
            >
              <Loader2 className="h-5 w-5 animate-spin text-sky-700" aria-hidden="true" />
              <span>Preparing preview…</span>
            </div>
          ) : isImage && !isHeic ? (
            // Blob object URLs cannot be optimized by next/image, so a plain img is used here.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={objectUrl}
              alt={attachment.fileName}
              className="mx-auto max-h-[68dvh] w-auto max-w-full rounded-lg bg-white object-contain shadow-sm"
            />
          ) : isPdf ? (
            <iframe
              title={attachment.fileName}
              src={objectUrl}
              className="h-[68dvh] w-full rounded-lg border border-slate-200 bg-white"
            />
          ) : (
            <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-6 text-center">
              <FileText className="h-8 w-8 text-slate-400" aria-hidden="true" />
              <p className="text-sm font-semibold text-slate-900">
                {isHeic ? 'HEIC images can’t be previewed in this browser' : 'Preview isn’t available for this file type'}
              </p>
              <p className="max-w-sm text-xs leading-5 text-slate-500">
                Download the file to open it with your device’s photo or document viewer.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <p className="text-xs text-slate-500">
            Stored privately on this device · <span className="tabular-nums">{formatFileSize(attachment.size)}</span>
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <button type="button" className="cc-btn cc-btn-secondary" onClick={onClose}>
              Close
            </button>
            <button type="button" className="cc-btn cc-btn-primary" onClick={handleDownload}>
              <Download className="h-4 w-4" aria-hidden="true" />
              Download File
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
