import { z } from "zod";

export const adminOverviewQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => value === 7 || value === 30 || value === 90, {
      message: "days must be one of 7, 30, or 90",
    })
    .default(30),
});

export type AdminOverviewQueryDto = z.infer<typeof adminOverviewQuerySchema>;
