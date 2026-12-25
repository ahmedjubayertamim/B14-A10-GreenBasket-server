
import { z } from "zod";

const objectIdSchema = z
  .string()
  .trim()
  .regex(
    /^[a-fA-F0-9]{24}$/,
    "Invalid identifier format"
  );

export const managerIdParamSchema = z.strictObject({
  id: objectIdSchema,
});

export const createManagerSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),

  email: z.string().trim().email().transform((value) => value.toLowerCase()),

  // Matches emailAndPassword min/max in src/config/auth.ts
  password: z.string().min(8).max(128),

  storeId: objectIdSchema,
});

export const managerQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  storeId: objectIdSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const reassignManagerSchema = z.strictObject({
  storeId: objectIdSchema,
});

export const updateManagerStatusSchema = z.strictObject({
  status: z.enum(["active", "inactive"]),
  banReason: z.string().trim().min(1).max(200).optional(),
});

export type CreateManagerDTO = z.infer<typeof createManagerSchema>;
export type ManagerQueryDTO = z.infer<typeof managerQuerySchema>;
export type ReassignManagerDTO = z.infer<typeof reassignManagerSchema>;
export type UpdateManagerStatusDTO = z.infer<
  typeof updateManagerStatusSchema
>;
