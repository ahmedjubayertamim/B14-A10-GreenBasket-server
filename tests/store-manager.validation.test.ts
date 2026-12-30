import { describe, it, expect } from "vitest";

import {
  createManagerSchema,
  managerIdParamSchema,
  managerQuerySchema,
  reassignManagerSchema,
  updateManagerStatusSchema,
} from "../src/modules/store-managers/store-manager.validation.js";

const OBJECT_ID = "507f1f77bcf86cd799439011";

describe("Store Manager validation schemas", () => {
  it("validates manager ID params strictly and trims whitespace", () => {
    expect(managerIdParamSchema.parse({ id: ` ${OBJECT_ID.toUpperCase()} ` })).toEqual({
      id: OBJECT_ID.toUpperCase(),
    });
    expect(managerIdParamSchema.safeParse({ id: "twelvebytes!" }).success).toBe(false);
    expect(managerIdParamSchema.safeParse({ id: OBJECT_ID, extra: 1 }).success).toBe(false);
  });

  it("normalizes created manager email and enforces field bounds and strict keys", () => {
    const parsed = createManagerSchema.parse({
      name: "  Alice Manager  ",
      email: "  ALICE@Example.COM ",
      password: "StrongPass123",
      storeId: OBJECT_ID,
    });

    expect(parsed).toEqual({
      name: "Alice Manager",
      email: "alice@example.com",
      password: "StrongPass123",
      storeId: OBJECT_ID,
    });

    expect(
      createManagerSchema.safeParse({
        name: "Alice Manager",
        email: "alice@example.com",
        password: "StrongPass123",
        storeId: OBJECT_ID,
        role: "admin",
      }).success
    ).toBe(false);
    expect(
      createManagerSchema.safeParse({
        name: "A",
        email: "alice@example.com",
        password: "StrongPass123",
        storeId: OBJECT_ID,
      }).success
    ).toBe(false);
    expect(
      createManagerSchema.safeParse({
        name: "Alice Manager",
        email: "alice@example.com",
        password: "short",
        storeId: OBJECT_ID,
      }).success
    ).toBe(false);
    expect(
      createManagerSchema.safeParse({
        name: "Alice Manager",
        email: "not-an-email",
        password: "StrongPass123",
        storeId: OBJECT_ID,
      }).success
    ).toBe(false);
    expect(
      createManagerSchema.safeParse({
        name: "Alice Manager",
        email: "alice@example.com",
        password: "StrongPass123",
        storeId: "invalid",
      }).success
    ).toBe(false);
  });

  it("applies query defaults, bounds, storeId validation, and strict keys", () => {
    expect(managerQuerySchema.parse({})).toEqual({
      search: undefined,
      storeId: undefined,
      page: 1,
      limit: 10,
    });

    expect(
      managerQuerySchema.parse({ page: "2", limit: "25", storeId: OBJECT_ID })
    ).toEqual({
      search: undefined,
      storeId: OBJECT_ID,
      page: 2,
      limit: 25,
    });

    expect(managerQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(managerQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
    expect(managerQuerySchema.safeParse({ storeId: "invalid" }).success).toBe(false);
    expect(managerQuerySchema.safeParse({ role: "store_manager" }).success).toBe(false);
  });

  it("validates reassignment payloads strictly", () => {
    expect(reassignManagerSchema.parse({ storeId: OBJECT_ID })).toEqual({
      storeId: OBJECT_ID,
    });
    expect(reassignManagerSchema.safeParse({ storeId: "invalid" }).success).toBe(false);
    expect(
      reassignManagerSchema.safeParse({ storeId: OBJECT_ID, role: "admin" }).success
    ).toBe(false);
  });

  it("validates status payloads, banReason bounds, and strict keys", () => {
    expect(updateManagerStatusSchema.parse({ status: "active" })).toEqual({
      status: "active",
    });
    expect(
      updateManagerStatusSchema.parse({ status: "inactive", banReason: "  Leave  " })
    ).toEqual({ status: "inactive", banReason: "Leave" });

    expect(updateManagerStatusSchema.safeParse({ status: "suspended" }).success).toBe(false);
    expect(updateManagerStatusSchema.safeParse({ status: "inactive", banReason: "" }).success).toBe(false);
    expect(
      updateManagerStatusSchema.safeParse({ status: "inactive", banReason: "x".repeat(201) })
        .success
    ).toBe(false);
    expect(
      updateManagerStatusSchema.safeParse({ status: "active", banned: false }).success
    ).toBe(false);
  });
});
