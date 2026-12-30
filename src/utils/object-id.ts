import { z } from "zod";

export const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export const isValidObjectId = (value: string): boolean =>
  OBJECT_ID_REGEX.test(value);

/** MongoDB stores generated ObjectId hex strings in lowercase. */
export const normalizeObjectId = (value: string): string =>
  value.toLowerCase();

export const objectIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_REGEX, "Invalid identifier format");

/** Accepts any ObjectId hex casing, but normalizes to canonical lowercase. */
export const canonicalObjectIdSchema = objectIdSchema.transform(normalizeObjectId);
