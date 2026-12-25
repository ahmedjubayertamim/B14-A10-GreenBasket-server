import { z } from "zod";

export const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export const isValidObjectId = (value: string): boolean =>
  OBJECT_ID_REGEX.test(value);

export const objectIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_REGEX, "Invalid identifier format");
