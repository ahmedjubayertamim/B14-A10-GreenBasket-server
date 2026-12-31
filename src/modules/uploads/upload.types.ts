export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export const UPLOAD_SCOPES = [
  "product",
  "category",
  "store",
  "profile",
  "banner",
] as const;

export type UploadScope = (typeof UPLOAD_SCOPES)[number];

export const ADMIN_ONLY_UPLOAD_SCOPES: ReadonlySet<UploadScope> = new Set([
  "category",
  "banner",
]);

/**
 * Internal upload result returned by `UploadService`.
 * `deleteUrl` must NEVER be exposed in API responses sent to browsers.
 */
export interface InternalUploadResult {
  id: string;
  url: string;
  displayUrl: string;
  deleteUrl?: string;
  width?: number;
  height?: number;
  size: number;
  mimeType: AllowedImageMimeType;
}

/**
 * Safe public upload response returned to authenticated clients.
 * Intentionally excludes ImgBB deletion URLs and API credentials.
 */
export interface PublicUploadResult {
  id: string;
  url: string;
  displayUrl: string;
  width?: number;
  height?: number;
  size: number;
  mimeType: AllowedImageMimeType;
}

export interface UploadImageInput {
  buffer: Buffer;
  originalName?: string;
  mimeType: string;
  size: number;
}
