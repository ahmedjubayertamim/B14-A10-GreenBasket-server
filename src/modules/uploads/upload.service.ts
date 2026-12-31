import { env } from "../../config/env.js";
import type {
  InternalUploadResult,
  PublicUploadResult,
  UploadImageInput,
} from "./upload.types.js";
import { validateImageBuffer } from "./upload.validation.js";

const IMGBB_UPLOAD_ENDPOINT = "https://api.imgbb.com/1/upload";
const IMGBB_TIMEOUT_MS = 15_000;

interface ImgBBResponsePayload {
  success?: boolean;
  status?: number;
  data?: {
    id?: string;
    url?: string;
    display_url?: string;
    delete_url?: string;
    width?: number | string;
    height?: number | string;
    size?: number | string;
  };
  error?: {
    message?: string;
    code?: number;
  };
}

const createHttpError = (message: string, statusCode: number): Error => {
  const error = new Error(message) as Error & { statusCode: number };
  error.statusCode = statusCode;
  return error;
};

const parseOptionalPositiveInt = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    return parsed > 0 ? parsed : undefined;
  }
  return undefined;
};

const sanitizeImageName = (originalName?: string): string | undefined => {
  if (!originalName) return undefined;
  const base = originalName
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  return base.length > 0 ? base : undefined;
};

export interface UploadServiceOptions {
  apiKey?: string;
  endpoint?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class UploadService {
  private readonly apiKey?: string;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: UploadServiceOptions = {}) {
    this.apiKey = options.apiKey;
    this.endpoint = options.endpoint ?? IMGBB_UPLOAD_ENDPOINT;
    this.timeoutMs = options.timeoutMs ?? IMGBB_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private resolveApiKey(): string {
    const key = (this.apiKey ?? env.IMGBB_API_KEY)?.trim();
    if (!key) {
      throw createHttpError(
        "Image upload service is not configured on the server",
        503
      );
    }
    return key;
  }

  /**
   * Validates the image buffer by magic bytes, MIME type, and size, then
   * uploads it to ImgBB server-side.
   *
   * Returns `InternalUploadResult` (which may include `deleteUrl` for
   * internal server use only). Controllers must strip `deleteUrl` using
   * `toPublicUploadResult()` before responding to clients.
   */
  async uploadImage(input: UploadImageInput): Promise<InternalUploadResult> {
    const mimeType = validateImageBuffer(
      input.buffer,
      input.mimeType,
      input.size
    );
    const apiKey = this.resolveApiKey();

    const formData = new FormData();
    formData.append("key", apiKey);
    formData.append("image", input.buffer.toString("base64"));

    const safeName = sanitizeImageName(input.originalName);
    if (safeName) {
      formData.append("name", safeName);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") {
        throw createHttpError(
          "Image upload timed out. Please try again",
          504
        );
      }
      throw createHttpError(
        "Failed to reach the image hosting provider",
        502
      );
    } finally {
      clearTimeout(timer);
    }

    let payload: ImgBBResponsePayload;
    try {
      payload = (await response.json()) as ImgBBResponsePayload;
    } catch {
      throw createHttpError(
        "Received an invalid response from the image hosting provider",
        502
      );
    }

    if (!response.ok || payload.success !== true || !payload.data?.url) {
      console.error("ImgBB upload failed:", {
        status: response.status,
        providerCode: payload.error?.code,
        providerMessage: payload.error?.message,
      });
      throw createHttpError(
        "Image upload failed at the hosting provider. Please try again",
        502
      );
    }

    const data = payload.data;
    const url = data.url!;
    const displayUrl = data.display_url || url;

    return {
      id: data.id || `img_${Date.now()}`,
      url,
      displayUrl,
      ...(typeof data.delete_url === "string" && data.delete_url.length > 0
        ? { deleteUrl: data.delete_url }
        : {}),
      width: parseOptionalPositiveInt(data.width),
      height: parseOptionalPositiveInt(data.height),
      size: parseOptionalPositiveInt(data.size) ?? input.size,
      mimeType,
    };
  }

  /**
   * Converts an internal upload result into a safe client-facing DTO that
   * never exposes ImgBB deletion credentials or API keys.
   */
  toPublicUploadResult(result: InternalUploadResult): PublicUploadResult {
    return {
      id: result.id,
      url: result.url,
      displayUrl: result.displayUrl,
      ...(result.width !== undefined ? { width: result.width } : {}),
      ...(result.height !== undefined ? { height: result.height } : {}),
      size: result.size,
      mimeType: result.mimeType,
    };
  }
}

export const uploadService = new UploadService();
