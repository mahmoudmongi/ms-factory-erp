import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Download,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { Language } from "../i18n";
import { formatDate } from "../lib/format";
import {
  deleteAttachment,
  isImageMime,
  isPdfMime,
  listAttachments,
  resolveAttachmentUrl,
  uploadAttachment,
  ATTACHMENT_ACCEPTED_MIME,
  type DocumentAttachment,
} from "../lib/attachments";

export type AttachmentViewTarget = { url: string; title: string; mime: string };

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Small hidden image icon: click opens the image in a proper-sized viewer. */
export function ProductImageButton({
  label,
  onOpen,
}: {
  label: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="catalog-button icon-only-action product-image-button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      <ImageIcon size={16} />
    </button>
  );
}

/** Image/PDF viewer modal. Images fit the viewport (never cropped); PDFs
 *  render full-width at a readable height instead of a tiny strip. */
export function AttachmentViewer({
  target,
  language,
  onClose,
}: {
  target: AttachmentViewTarget;
  language: Language;
  onClose: () => void;
}) {
  const ar = language === "ar";
  return createPortal(
    <div
      className="modal-backdrop attachment-viewer-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="catalog-modal wide attachment-viewer" role="dialog" aria-modal="true" aria-label={target.title}>
        <div className="attachment-viewer-head">
          <strong>{target.title}</strong>
          <span className="attachment-viewer-actions">
            <a
              className="catalog-button"
              href={target.url}
              target="_blank"
              rel="noreferrer"
              title={ar ? "فتح في نافذة جديدة" : "Open in new tab"}
              aria-label={ar ? "فتح في نافذة جديدة" : "Open in new tab"}
            >
              <ExternalLink size={15} />
            </a>
            <a
              className="catalog-button"
              href={target.url}
              download={target.title}
              title={ar ? "تنزيل" : "Download"}
              aria-label={ar ? "تنزيل" : "Download"}
            >
              <Download size={15} />
            </a>
            <button type="button" className="catalog-button icon-only-action" onClick={onClose} title={ar ? "إغلاق" : "Close"} aria-label={ar ? "إغلاق" : "Close"}>
              <X size={17} />
            </button>
          </span>
        </div>
        {isPdfMime(target.mime) ? (
          <iframe
            className="attachment-viewer-frame"
            src={target.url}
            title={target.title}
          />
        ) : isImageMime(target.mime) ? (
          <img className="attachment-viewer-image" src={target.url} alt={target.title} />
        ) : (
          <div className="empty-state">
            {ar
              ? "لا يمكن عرض هذا النوع داخل البرنامج. استخدم زر التنزيل لفتحه على جهازك."
              : "This type cannot be previewed here. Use Download to open it on your device."}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

const ACCEPT_ATTRIBUTE = [...ATTACHMENT_ACCEPTED_MIME]
  .map((mime) => {
    if (mime === "application/pdf") return ".pdf";
    if (mime === "image/jpeg") return ".jpg,.jpeg";
    if (mime === "image/png") return ".png";
    if (mime === "image/webp") return ".webp";
    if (mime.endsWith("msword")) return ".doc";
    if (mime.includes("wordprocessingml")) return ".docx";
    if (mime.endsWith("ms-excel")) return ".xls";
    if (mime.includes("spreadsheetml")) return ".xlsx";
    if (mime === "text/csv") return ".csv";
    return ".txt";
  })
  .join(",");

/** Attachment list + upload for one document (invoice signed copy, receipt
 *  photo, …). View/download/delete per file; upload gated by canManage. */
export function DocumentAttachmentsPanel({
  entityType,
  entityId,
  canManage,
  language,
}: {
  entityType: string;
  entityId: string;
  canManage: boolean;
  language: Language;
}) {
  const ar = language === "ar";
  const [rows, setRows] = useState<DocumentAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [viewer, setViewer] = useState<AttachmentViewTarget | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listAttachments(entityType, entityId));
      setError("");
    } catch {
      setError(
        ar
          ? "تعذر تحميل المرفقات. تحقق من الاتصال ثم أعد فتح المستند."
          : "Could not load attachments. Check the connection and reopen the document.",
      );
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, ar]);

  useEffect(() => {
    void load();
  }, [load]);

  async function uploadFiles(files: FileList | null) {
    if (!files?.length || busy) return;
    setBusy(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        await uploadAttachment(entityType, entityId, file);
      }
      await load();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "";
      setError(
        message === "UNSUPPORTED_ATTACHMENT_TYPE"
          ? ar
            ? "نوع الملف غير مسموح. ارفع صورة أو PDF أو مستنداً مكتبياً (Word/Excel) أو ملف CSV أو نصياً."
            : "This file type is not allowed. Upload an image, PDF, office document (Word/Excel), CSV or text file."
          : message === "ATTACHMENT_TOO_LARGE"
            ? ar
              ? "حجم الملف يتجاوز الحد الأقصى (20 ميجابايت)."
              : "File exceeds the 20 MB limit."
            : ar
              ? "تعذر رفع المرفق. تحقق من الاتصال وصلاحية الإرفاق ثم حاول مرة أخرى."
              : "Upload failed. Check the connection and permission, then retry.",
      );
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function view(row: DocumentAttachment) {
    setError("");
    try {
      const url = await resolveAttachmentUrl(row.storage_path);
      setViewer({ url, title: row.file_name, mime: row.mime_type });
    } catch {
      setError(
        ar
          ? "تعذر فتح الملف. تحقق من الاتصال ثم حاول مرة أخرى."
          : "Could not open the file. Check the connection and retry.",
      );
    }
  }

  async function remove(row: DocumentAttachment) {
    setBusy(true);
    setConfirmDeleteId("");
    try {
      await deleteAttachment(row);
      setRows((current) => current.filter((item) => item.id !== row.id));
    } catch {
      setError(
        ar
          ? "تعذر حذف المرفق. تحقق من الاتصال وصلاحيتك ثم حاول مرة أخرى."
          : "Could not delete the attachment. Check the connection and your permission, then retry.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="attachment-panel invoice-print-actions">
      <div className="attachment-panel-head">
        <h3>
          <Paperclip size={16} />
          {ar ? "المرفقات" : "Attachments"}
          {rows.length ? <span className="attachment-count">{rows.length}</span> : null}
        </h3>
        {canManage && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT_ATTRIBUTE}
              multiple
              hidden
              onChange={(event) => void uploadFiles(event.target.files)}
            />
            <button
              type="button"
              className="catalog-button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              title={ar ? "رفع مرفق: صورة أو PDF أو مستند مكتبي أو CSV أو ملف نصي" : "Upload an attachment: image, PDF, office document, CSV or text file"}
            >
              <Upload size={15} />
              {busy ? (ar ? "جارٍ العمل…" : "Working…") : ar ? "رفع مرفق" : "Upload attachment"}
            </button>
          </>
        )}
      </div>
      <p className="attachment-panel-hint">
        {ar
          ? "صور أو ملفات PDF أو مستندات مكتبية (Word/Excel) أو ملفات CSV أو نصية مرفقة بهذا المستند (مثل نسخة موقعة من العميل) — بحد أقصى 20 ميجابايت للملف."
          : "Images, PDF, office documents (Word/Excel), CSV or text files attached to this document (e.g. a client-signed copy) — up to 20 MB per file."}
      </p>
      {error && (
        <div className="auth-message error" role="alert">
          {error}
        </div>
      )}
      {loading ? (
        <div className="empty-state">{ar ? "جارٍ تحميل المرفقات…" : "Loading attachments…"}</div>
      ) : rows.length === 0 ? (
        <div className="empty-state">
          {ar ? "لا توجد مرفقات لهذا المستند بعد." : "No attachments on this document yet."}
        </div>
      ) : (
        <div className="attachment-list">
          {rows.map((row) => (
            <div className="attachment-row" key={row.id}>
              <span className="attachment-row-icon">
                {isImageMime(row.mime_type) ? <ImageIcon size={17} /> : <FileText size={17} />}
              </span>
              <span className="attachment-row-meta">
                <strong>{row.file_name}</strong>
                <small>
                  {formatFileSize(row.file_size)} · {formatDate(row.created_at)}
                </small>
              </span>
              {confirmDeleteId === row.id ? (
                <span className="attachment-row-actions">
                  <button
                    type="button"
                    className="catalog-button primary"
                    disabled={busy}
                    onClick={() => void remove(row)}
                    title={ar ? `تأكيد حذف ${row.file_name}` : `Confirm deleting ${row.file_name}`}
                    aria-label={ar ? `تأكيد حذف ${row.file_name}` : `Confirm deleting ${row.file_name}`}
                  >
                    {ar ? "تأكيد الحذف" : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    className="catalog-button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteId("")}
                  >
                    {ar ? "إلغاء" : "Cancel"}
                  </button>
                </span>
              ) : (
                <span className="attachment-row-actions">
                  <button
                    type="button"
                    className="catalog-button"
                    onClick={() => void view(row)}
                    title={ar ? "عرض" : "View"}
                    aria-label={`${ar ? "عرض" : "View"} ${row.file_name}`}
                  >
                    <Eye size={15} />
                    {ar ? "عرض" : "View"}
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      className="catalog-button icon-only-action"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(row.id)}
                      title={ar ? "حذف المرفق" : "Delete attachment"}
                      aria-label={`${ar ? "حذف" : "Delete"} ${row.file_name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {viewer && (
        <AttachmentViewer target={viewer} language={language} onClose={() => setViewer(null)} />
      )}
    </div>
  );
}
