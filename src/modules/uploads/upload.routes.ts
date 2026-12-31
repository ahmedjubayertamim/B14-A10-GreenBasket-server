import { Router, type ErrorRequestHandler } from "express";
import multer from "multer";
import { rateLimit } from "express-rate-limit";

import type { createAuth } from "../../config/auth.js";
import {
  requireApprovedStoreManager,
  requireAuth,
  requireRole,
} from "../../middleware/auth.middleware.js";
import { MAX_IMAGE_UPLOAD_BYTES } from "./upload.types.js";
import { isAllowedImageMimeType } from "./upload.validation.js";
import { createUploadController } from "./upload.controller.js";
import { uploadService, type UploadService } from "./upload.service.js";

type AuthInstance = ReturnType<typeof createAuth>;

const createImageMulter = () =>
  multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_IMAGE_UPLOAD_BYTES,
      files: 1,
      fields: 5,
    },
    fileFilter: (_req, file, cb) => {
      if (!isAllowedImageMimeType(file.mimetype)) {
        const error = new Error(
          "Unsupported image format. Only JPEG, PNG, and WebP images are allowed"
        ) as Error & { statusCode: number };
        error.statusCode = 400;
        cb(error);
        return;
      }
      cb(null, true);
    },
  });

const handleMulterError: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        success: false,
        message: "Image file size must not exceed 5 MB",
      });
      return;
    }

    res.status(400).json({
      success: false,
      message: err.message || "Invalid multipart upload request",
    });
    return;
  }

  next(err);
};

export const createUploadRoutes = (
  auth: AuthInstance,
  service: UploadService = uploadService
) => {
  const router = Router();
  const controller = createUploadController(service);
  const upload = createImageMulter();

  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many image uploads; please try again later.",
    },
  });

  router.post(
    "/image",
    requireAuth(auth),
    requireRole("admin", "store_manager"),
    requireApprovedStoreManager,
    uploadLimiter,
    upload.single("image"),
    handleMulterError,
    controller.uploadImage
  );

  return router;
};
