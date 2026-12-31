import type { RequestHandler } from "express";

import { hasRole } from "../../utils/roles.js";
import { ADMIN_ONLY_UPLOAD_SCOPES } from "./upload.types.js";
import type { UploadService } from "./upload.service.js";
import { uploadMetadataSchema } from "./upload.validation.js";

export const createUploadController = (service: UploadService) => {
  const uploadImage: RequestHandler = async (req, res, next) => {
    try {
      const session = res.locals.authSession;
      if (!session) {
        res.status(401).json({
          success: false,
          message: "Authentication required",
        });
        return;
      }

      const rawMeta = {
        scope:
          typeof req.body?.scope === "string"
            ? req.body.scope
            : typeof req.query?.scope === "string"
              ? req.query.scope
              : undefined,
        storeId:
          typeof req.body?.storeId === "string"
            ? req.body.storeId
            : typeof req.query?.storeId === "string"
              ? req.query.storeId
              : undefined,
      };

      const parsedMeta = uploadMetadataSchema.safeParse(rawMeta);
      if (!parsedMeta.success) {
        res.status(400).json({
          success: false,
          message: "Invalid upload metadata",
          errors: parsedMeta.error.flatten().fieldErrors,
        });
        return;
      }

      const { scope, storeId } = parsedMeta.data;
      const isAdmin = hasRole(session.user.role, ["admin"]);
      const isStoreManager = hasRole(session.user.role, ["store_manager"]);

      if (!isAdmin && !isStoreManager) {
        res.status(403).json({
          success: false,
          message: "You do not have permission to upload images",
        });
        return;
      }

      if (isStoreManager && !isAdmin) {
        if (scope && ADMIN_ONLY_UPLOAD_SCOPES.has(scope)) {
          res.status(403).json({
            success: false,
            message:
              "Store Managers do not have permission to upload images for this resource",
          });
          return;
        }

        const assignedStoreId = (session.user as { storeId?: string | null })
          .storeId;

        if (storeId && assignedStoreId !== storeId) {
          res.status(403).json({
            success: false,
            message:
              "You do not have permission to upload images for another store",
          });
          return;
        }
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({
          success: false,
          message: "Image file is required (form field: image)",
        });
        return;
      }

      const result = await service.uploadImage({
        buffer: file.buffer,
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
      });

      res.status(201).json({
        success: true,
        message: "Image uploaded successfully",
        data: service.toPublicUploadResult(result),
      });
    } catch (error) {
      next(error);
    }
  };

  return { uploadImage };
};
