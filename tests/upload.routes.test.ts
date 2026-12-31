import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";

import { createUploadRoutes } from "../src/modules/uploads/upload.routes.js";
import { UploadService } from "../src/modules/uploads/upload.service.js";
import { MAX_IMAGE_UPLOAD_BYTES } from "../src/modules/uploads/upload.types.js";
import type { createAuth } from "../src/config/auth.js";

type AuthInstance = ReturnType<typeof createAuth>;

// Minimal valid magic-byte buffers for JPEG, PNG, and WebP
const JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48,
]);
const PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52,
]);
const WEBP_BUFFER = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x20,
]);

const STORE_A = "507f1f77bcf86cd799439011";
const STORE_B = "507f1f77bcf86cd799439022";

const makeAuth = (user: Record<string, unknown> | null): AuthInstance =>
  ({
    api: {
      getSession: vi.fn().mockResolvedValue(user ? { user } : null),
    },
  }) as unknown as AuthInstance;

const makeImgbbFetchOk = () =>
  vi.fn().mockImplementation(async () =>
    new Response(
      JSON.stringify({
        success: true,
        status: 200,
        data: {
          id: "abc123XYZ",
          url: "https://i.ibb.co/abc123/product.jpg",
          display_url: "https://i.ibb.co/abc123/product.jpg",
          delete_url: "https://ibb.co/abc123/SECRET_DELETE_TOKEN",
          width: "800",
          height: "600",
          size: "12345",
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )
  );

const createTestApp = (auth: AuthInstance, service: UploadService) => {
  const app = express();
  app.use("/api/uploads", createUploadRoutes(auth, service));
  app.use(
    (
      err: Error & { statusCode?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      res.status(err.statusCode ?? 500).json({
        success: false,
        message: err.message || "Internal server error",
      });
    }
  );
  return app;
};

describe("POST /api/uploads/image", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uploads valid JPEG, PNG, and WebP for admin and strips deleteUrl from response", async () => {
    const mockFetch = makeImgbbFetchOk();
    const service = new UploadService({
      apiKey: "test-imgbb-key",
      fetchImpl: mockFetch,
    });
    const app = createTestApp(
      makeAuth({ id: "admin-1", role: "admin" }),
      service
    );

    const cases = [
      { buf: JPEG_BUFFER, name: "photo.jpg", mime: "image/jpeg" },
      { buf: PNG_BUFFER, name: "logo.png", mime: "image/png" },
      { buf: WEBP_BUFFER, name: "banner.webp", mime: "image/webp" },
    ];

    for (const c of cases) {
      const res = await request(app)
        .post("/api/uploads/image")
        .field("scope", "product")
        .attach("image", c.buf, { filename: c.name, contentType: c.mime });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.url).toBe("https://i.ibb.co/abc123/product.jpg");
      expect(res.body.data.displayUrl).toBe(
        "https://i.ibb.co/abc123/product.jpg"
      );
      expect(res.body.data.mimeType).toBe(c.mime);
      expect(res.body.data.width).toBe(800);
      expect(res.body.data.height).toBe(600);
      // Security: never leak deletion credentials or API keys
      expect(res.body.data).not.toHaveProperty("deleteUrl");
      expect(JSON.stringify(res.body)).not.toContain("SECRET_DELETE_TOKEN");
      expect(JSON.stringify(res.body)).not.toContain("test-imgbb-key");
    }

    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("rejects unauthenticated requests with 401", async () => {
    const service = new UploadService({
      apiKey: "test-imgbb-key",
      fetchImpl: makeImgbbFetchOk(),
    });
    const app = createTestApp(makeAuth(null), service);

    const res = await request(app)
      .post("/api/uploads/image")
      .attach("image", JPEG_BUFFER, {
        filename: "photo.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it("rejects customer role with 403", async () => {
    const service = new UploadService({
      apiKey: "test-imgbb-key",
      fetchImpl: makeImgbbFetchOk(),
    });
    const app = createTestApp(
      makeAuth({ id: "cust-1", role: "customer" }),
      service
    );

    const res = await request(app)
      .post("/api/uploads/image")
      .attach("image", JPEG_BUFFER, {
        filename: "photo.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it("rejects pending store manager with 403", async () => {
    const service = new UploadService({
      apiKey: "test-imgbb-key",
      fetchImpl: makeImgbbFetchOk(),
    });
    const app = createTestApp(
      makeAuth({
        id: "mgr-pending",
        role: "store_manager",
        approvalStatus: "pending",
        storeId: STORE_A,
      }),
      service
    );

    const res = await request(app)
      .post("/api/uploads/image")
      .attach("image", JPEG_BUFFER, {
        filename: "photo.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(403);
  });

  it("allows approved store manager to upload for their own store but rejects other stores and admin scopes", async () => {
    const mockFetch = makeImgbbFetchOk();
    const service = new UploadService({
      apiKey: "test-imgbb-key",
      fetchImpl: mockFetch,
    });
    const app = createTestApp(
      makeAuth({
        id: "mgr-1",
        role: "store_manager",
        approvalStatus: "approved",
        storeId: STORE_A,
        banned: false,
      }),
      service
    );

    const okRes = await request(app)
      .post("/api/uploads/image")
      .field("scope", "store")
      .field("storeId", STORE_A)
      .attach("image", PNG_BUFFER, {
        filename: "logo.png",
        contentType: "image/png",
      });
    expect(okRes.status).toBe(201);

    const otherStoreRes = await request(app)
      .post("/api/uploads/image")
      .field("scope", "store")
      .field("storeId", STORE_B)
      .attach("image", PNG_BUFFER, {
        filename: "logo.png",
        contentType: "image/png",
      });
    expect(otherStoreRes.status).toBe(403);

    const adminScopeRes = await request(app)
      .post("/api/uploads/image")
      .field("scope", "category")
      .attach("image", PNG_BUFFER, {
        filename: "cat.png",
        contentType: "image/png",
      });
    expect(adminScopeRes.status).toBe(403);

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects unsupported MIME types and spoofed magic bytes with 400", async () => {
    const service = new UploadService({
      apiKey: "test-imgbb-key",
      fetchImpl: makeImgbbFetchOk(),
    });
    const app = createTestApp(
      makeAuth({ id: "admin-1", role: "admin" }),
      service
    );

    const gifRes = await request(app)
      .post("/api/uploads/image")
      .attach("image", Buffer.from("GIF89a......"), {
        filename: "anim.gif",
        contentType: "image/gif",
      });
    expect(gifRes.status).toBe(400);

    // Spoofed: PNG bytes sent with Content-Type: image/jpeg
    const spoofRes = await request(app)
      .post("/api/uploads/image")
      .attach("image", PNG_BUFFER, {
        filename: "fake.jpg",
        contentType: "image/jpeg",
      });
    expect(spoofRes.status).toBe(400);
  });

  it("rejects files exceeding 5 MB with 413", async () => {
    const service = new UploadService({
      apiKey: "test-imgbb-key",
      fetchImpl: makeImgbbFetchOk(),
    });
    const app = createTestApp(
      makeAuth({ id: "admin-1", role: "admin" }),
      service
    );

    const oversized = Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES + 1024);
    JPEG_BUFFER.copy(oversized, 0);

    const res = await request(app)
      .post("/api/uploads/image")
      .attach("image", oversized, {
        filename: "huge.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(413);
    expect(res.body.success).toBe(false);
  });

  it("handles missing IMGBB_API_KEY (503), upstream failure (502), and timeout (504)", async () => {
    const auth = makeAuth({ id: "admin-1", role: "admin" });

    // Missing API key
    const noKeyService = new UploadService({
      apiKey: "",
      fetchImpl: makeImgbbFetchOk(),
    });
    const noKeyRes = await request(createTestApp(auth, noKeyService))
      .post("/api/uploads/image")
      .attach("image", JPEG_BUFFER, {
        filename: "photo.jpg",
        contentType: "image/jpeg",
      });
    expect(noKeyRes.status).toBe(503);

    // Upstream failure
    const failFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: { message: "Invalid API v1 key.", code: 100 },
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      )
    );
    const failService = new UploadService({
      apiKey: "bad-key",
      fetchImpl: failFetch,
    });
    const failRes = await request(createTestApp(auth, failService))
      .post("/api/uploads/image")
      .attach("image", JPEG_BUFFER, {
        filename: "photo.jpg",
        contentType: "image/jpeg",
      });
    expect(failRes.status).toBe(502);
    expect(JSON.stringify(failRes.body)).not.toContain("bad-key");

    // Timeout / AbortError
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    const timeoutService = new UploadService({
      apiKey: "test-key",
      fetchImpl: vi.fn().mockRejectedValue(abortErr),
    });
    const timeoutRes = await request(createTestApp(auth, timeoutService))
      .post("/api/uploads/image")
      .attach("image", JPEG_BUFFER, {
        filename: "photo.jpg",
        contentType: "image/jpeg",
      });
    expect(timeoutRes.status).toBe(504);
  });
});
