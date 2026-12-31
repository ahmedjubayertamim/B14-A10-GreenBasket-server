import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
  UPLOAD_SCOPES,
  type AllowedImageMimeType,
} from "./upload.types.js";

const allowedMimeSet = new Set<string>(ALLOWED_IMAGE_MIME_TYPES);

/**
 * Detects JPEG, PNG, or WebP from actual file magic bytes so callers cannot
 * spoof the MIME type with a forged Content-Type header or filename extension.
 */
export const detectImageMimeType = (
  buffer: Buffer
): AllowedImageMimeType | null => {
  if (buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: "RIFF" <4-byte size> "WEBP"
  const isRiff =
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46;
  const isWebp =
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50;

  if (isRiff && isWebp) {
    return "image/webp";
  }

  return null;
};

export const isAllowedImageMimeType = (
  mimeType: string
): mimeType is AllowedImageMimeType => {
  return allowedMimeSet.has(mimeType.toLowerCase());
};

export const validateImageBuffer = (
  buffer: Buffer,
  declaredMimeType: string,
  size: number
): AllowedImageMimeType => {
  if (!buffer || buffer.length === 0 || size <= 0) {
    const error = new Error("Uploaded image file is empty") as Error & {
      statusCode: number;
    };
    error.statusCode = 400;
    throw error;
  }

  if (size > MAX_IMAGE_UPLOAD_BYTES || buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    const error = new Error(
      "Image file size must not exceed 5 MB"
    ) as Error & { statusCode: number };
    error.statusCode = 413;
    throw error;
  }

  const normalizedDeclared = declaredMimeType.toLowerCase();
  if (!isAllowedImageMimeType(normalizedDeclared)) {
    const error = new Error(
      "Unsupported image format. Only JPEG, PNG, and WebP images are allowed"
    ) as Error & { statusCode: number };
    error.statusCode = 400;
    throw error;
  }

  const detectedMimeType = detectImageMimeType(buffer);
  if (!detectedMimeType || detectedMimeType !== normalizedDeclared) {
    const error = new Error(
      "Invalid image content. File signature does not match the declared JPEG, PNG, or WebP format"
    ) as Error & { statusCode: number };
    error.statusCode = 400;
    throw error;
  }

  return detectedMimeType;
};

export const uploadMetadataSchema = z.object({
  scope: z.enum(UPLOAD_SCOPES).optional(),
  storeId: objectIdSchema.optional(),
});

export type UploadMetadataDTO = z.infer<typeof uploadMetadataSchema>;
