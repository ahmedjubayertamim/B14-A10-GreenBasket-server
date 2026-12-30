import { describe, it, expect } from "vitest";

import { hasRole, isSingleRole, parseRoles } from "../src/utils/roles.js";

describe("role parsing utilities", () => {
  it("parses single, comma-separated, and empty role strings like Better Auth", () => {
    expect(parseRoles("admin")).toEqual(["admin"]);
    expect(parseRoles("admin,store_manager")).toEqual([
      "admin",
      "store_manager",
    ]);
    expect(parseRoles(" admin , store_manager , ")).toEqual([
      "admin",
      "store_manager",
    ]);
    expect(parseRoles(undefined)).toEqual([]);
    expect(parseRoles(null)).toEqual([]);
    expect(parseRoles(" , ")).toEqual([]);
  });

  it("matches any allowed role in a comma-separated role string", () => {
    expect(hasRole("admin,store_manager", ["admin"])).toBe(true);
    expect(hasRole("admin,store_manager", ["store_manager"])).toBe(true);
    expect(hasRole("admin,store_manager", ["admin", "customer"])).toBe(true);
    expect(hasRole("admin,store_manager", ["customer"])).toBe(false);
    expect(hasRole("store_manager", ["admin"])).toBe(false);
    expect(hasRole(undefined, ["admin"])).toBe(false);
  });

  it("restricts manager-account checks to the single store_manager role", () => {
    expect(isSingleRole("store_manager", "store_manager")).toBe(true);
    expect(isSingleRole("admin,store_manager", "store_manager")).toBe(false);
    expect(isSingleRole("store_manager,admin", "store_manager")).toBe(false);
    expect(isSingleRole("customer", "store_manager")).toBe(false);
    expect(isSingleRole(undefined, "store_manager")).toBe(false);
  });
});
