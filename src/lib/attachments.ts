import { supabase } from "./supabase";
import { fetchRowsInChunks } from "./erp";

/**
 * Document attachments on the private bucket `ms-factory-attachments`.
 * Flow (enforced server-side): create_document_attachment RPC reserves a
 * pending row + storage path, the file uploads to that path, then
 * finalize_document_attachment flips it to uploaded. Viewing uses short-lived
 * signed URLs. Product images are attachments with entity_type 'product'
 * (the latest uploaded one is the product's image).
 */
export const ATTACHMENT_BUCKET = "ms-factory-attachments";
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
export const ATTACHMENT_ACCEPTED_MIME = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "text/plain",
] as const;

export type DocumentAttachment = {
  id: string;
  entity_type: string;
  entity_id: string;
  storage_bucket: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  description: string | null;
  status: string;
  created_at: string;
};

const ATTACHMENT_COLUMNS =
  "id,entity_type,entity_id,storage_bucket,storage_path,file_name,mime_type,file_size,description,status,created_at";

function throwIfError(error: { message?: string } | null) {
  if (error) throw new Error(error.message || "Attachment operation failed");
}

export async function listAttachments(
  entityType: string,
  entityId: string,
): Promise<DocumentAttachment[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase as any)
    .from("document_attachments")
    .select(ATTACHMENT_COLUMNS)
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .eq("status", "uploaded")
    .order("created_at", { ascending: false });
  throwIfError(error);
  return (data ?? []) as DocumentAttachment[];
}

/** Latest uploaded attachment per entity (used for product images). */
export async function listLatestAttachments(
  entityType: string,
  entityIds: string[],
): Promise<Map<string, DocumentAttachment>> {
  const result = new Map<string, DocumentAttachment>();
  const ids = [...new Set(entityIds.filter(Boolean))];
  if (!supabase || !ids.length) return result;
  const { data, error } = await fetchRowsInChunks<DocumentAttachment>((chunk) => (supabase as any)
    .from("document_attachments")
    .select(ATTACHMENT_COLUMNS)
    .eq("entity_type", entityType)
    .in("entity_id", chunk)
    .eq("status", "uploaded")
    .order("created_at", { ascending: false }), ids);
  throwIfError(error);
  for (const row of (data ?? []) as DocumentAttachment[]) {
    if (!result.has(row.entity_id)) result.set(row.entity_id, row);
  }
  return result;
}

export async function uploadAttachment(
  entityType: string,
  entityId: string,
  file: File,
  description?: string,
): Promise<DocumentAttachment> {
  if (!supabase) throw new Error("Database connection is not configured");
  if (!(ATTACHMENT_ACCEPTED_MIME as readonly string[]).includes(file.type)) {
    throw new Error("UNSUPPORTED_ATTACHMENT_TYPE");
  }
  if (file.size < 1 || file.size > ATTACHMENT_MAX_BYTES) {
    throw new Error("ATTACHMENT_TOO_LARGE");
  }
  const created = await (supabase as any).rpc("create_document_attachment", {
    p_entity_type: entityType,
    p_entity_id: entityId,
    p_file_name: file.name,
    p_mime_type: file.type,
    p_file_size: file.size,
    p_description: description ?? null,
  });
  throwIfError(created.error);
  const reservation = created.data as {
    attachment_id: string;
    bucket_id: string;
    storage_path: string;
  } | null;
  if (!reservation?.attachment_id || !reservation?.storage_path) {
    throw new Error("Attachment reservation failed");
  }
  const bucket = reservation.bucket_id || ATTACHMENT_BUCKET;
  const uploaded = await supabase.storage
    .from(bucket)
    .upload(reservation.storage_path, file, { contentType: file.type, upsert: false });
  if (uploaded.error) {
    // Best effort: mark the pending row deleted so it does not linger.
    await (supabase as any).rpc("delete_document_attachment", {
      p_attachment_id: reservation.attachment_id,
    }).catch(() => undefined);
    throwIfError(uploaded.error);
  }
  const finalized = await (supabase as any).rpc("finalize_document_attachment", {
    p_attachment_id: reservation.attachment_id,
  });
  throwIfError(finalized.error);
  const rows = await listAttachments(entityType, entityId);
  const fresh = rows.find((row) => row.id === reservation.attachment_id);
  if (!fresh) throw new Error("Attachment was not listed after upload");
  return fresh;
}

export async function deleteAttachment(attachment: DocumentAttachment): Promise<void> {
  if (!supabase) throw new Error("Database connection is not configured");
  const result = await (supabase as any).rpc("delete_document_attachment", {
    p_attachment_id: attachment.id,
  });
  throwIfError(result.error);
  await supabase.storage
    .from(attachment.storage_bucket || ATTACHMENT_BUCKET)
    .remove([attachment.storage_path])
    .catch(() => undefined);
}

export async function resolveAttachmentUrl(
  storagePath: string,
  expiresInSeconds = 3600,
): Promise<string> {
  if (!supabase) throw new Error("Database connection is not configured");
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);
  throwIfError(error);
  if (!data?.signedUrl) throw new Error("Signed URL was not issued");
  return data.signedUrl;
}

/** Signed URLs for the latest product image of each given product. */
export async function resolveProductImageUrls(
  productIds: string[],
  expiresInSeconds = 3600,
): Promise<Map<string, string>> {
  return resolveEntityImageUrls("product", productIds, expiresInSeconds);
}

export async function fetchProductImagePaths(
  productIds: string[],
): Promise<Map<string, string>> {
  const latest = await listLatestAttachments("product", productIds);
  return new Map(
    [...latest.entries()].map(([id, row]) => [id, row.storage_path]),
  );
}

export async function resolveEntityImageUrls(
  entityType: string,
  entityIds: string[],
  expiresInSeconds = 3600,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!supabase) return result;
  const latest = await listLatestAttachments(entityType, entityIds);
  if (!latest.size) return result;
  const paths = [...latest.values()].map((row) => row.storage_path);
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrls(paths, expiresInSeconds);
  throwIfError(error);
  const byPath = new Map<string, string>();
  (data ?? []).forEach((entry, index) => {
    if (entry.signedUrl) byPath.set(paths[index], entry.signedUrl);
  });
  for (const [entityId, row] of latest.entries()) {
    const url = byPath.get(row.storage_path);
    if (url) result.set(entityId, url);
  }
  return result;
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith("image/");
}

export function isPdfMime(mime: string): boolean {
  return mime === "application/pdf";
}
