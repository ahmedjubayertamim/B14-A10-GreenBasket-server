import { describe, it, expect } from "vitest";

import {
  addressIdParamSchema,
  createCustomerAddressSchema,
  customerIdParamSchema,
  customerQuerySchema,
  updateCustomerAddressSchema,
  updateCustomerProfileSchema,
  updateCustomerStatusSchema,
} from "../src/modules/customers/customer.validation.js";

const VALID_ID = "507f1f77bcf86cd799439011";

describe("Customer Zod validation", () => {
  it("validates profile updates and rejects forbidden auth fields", () => {
    expect(updateCustomerProfileSchema.parse({ name: "  Jane   Doe  ", phone: "+1 555-0100" })).toEqual({
      name: "Jane Doe",
      phone: "+1 555-0100",
    });

    expect(() => updateCustomerProfileSchema.parse({})).toThrow();
    expect(() => updateCustomerProfileSchema.parse({ name: "Jane", role: "admin" })).toThrow();
    expect(() => updateCustomerProfileSchema.parse({ name: "Jane", banned: false })).toThrow();
    expect(() => updateCustomerProfileSchema.parse({ phone: "bad!" })).toThrow();
  });

  it("validates address creation and partial updates", () => {
    const addr = createCustomerAddressSchema.parse({
      label: "  Home  ",
      recipientName: "Jane Doe",
      phone: "+1 555-0100",
      street: "123 Market St",
      city: "Dhaka",
      postalCode: "1205",
      country: "Bangladesh",
      isDefault: true,
    });
    expect(addr.label).toBe("Home");
    expect(addr.isDefault).toBe(true);

    expect(() => updateCustomerAddressSchema.parse({})).toThrow();
    expect(updateCustomerAddressSchema.parse({ city: "Chattogram" })).toEqual({
      city: "Chattogram",
    });
  });

  it("validates params, query bounds, and status updates", () => {
    expect(customerIdParamSchema.parse({ id: VALID_ID })).toEqual({ id: VALID_ID });
    expect(addressIdParamSchema.parse({ addressId: VALID_ID })).toEqual({
      addressId: VALID_ID,
    });
    expect(() => customerIdParamSchema.parse({ id: "bad" })).toThrow();

    expect(customerQuerySchema.parse({ status: "banned", page: "2", limit: "20" })).toEqual({
      status: "banned",
      page: 2,
      limit: 20,
    });

    expect(
      updateCustomerStatusSchema.parse({ status: "banned", banReason: "Fraud" })
    ).toEqual({
      status: "banned",
      banReason: "Fraud",
    });
  });
});
