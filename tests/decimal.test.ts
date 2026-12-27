import { describe, it, expect } from "vitest";

import {
  addDecimals,
  compareDecimals,
  multiplyDecimalByInt,
  roundDecimal,
} from "../src/utils/decimal.js";

describe("decimal utilities (BigInt exact arithmetic)", () => {
  it("avoids IEEE-754 floating-point drift on addition and multiplication", () => {
    expect(addDecimals("0.1", "0.2")).toBe("0.30");
    expect(addDecimals("19.99", "0.01")).toBe("20.00");
    expect(multiplyDecimalByInt("19.99", 3)).toBe("59.97");
    expect(multiplyDecimalByInt("0.10", 3)).toBe("0.30");
    expect(multiplyDecimalByInt("125.50", 0)).toBe("0.00");
  });

  it("compares decimals accurately across different scales and signs", () => {
    expect(compareDecimals("10.50", "10.5")).toBe(0);
    expect(compareDecimals("10.500", "10.50")).toBe(0);
    expect(compareDecimals("-0.00", "0")).toBe(0);
    expect(compareDecimals("9.999", "10")).toBe(-1);
    expect(compareDecimals("10.001", "10")).toBe(1);
    expect(compareDecimals("-5.00", "-4.99")).toBe(-1);
  });

  it("rounds half-away-from-zero accurately at arbitrary scales", () => {
    expect(roundDecimal("10.005", 2)).toBe("10.01");
    expect(roundDecimal("10.004", 2)).toBe("10.00");
    expect(roundDecimal("-10.005", 2)).toBe("-10.01");
    expect(roundDecimal("12", 2)).toBe("12.00");
    expect(roundDecimal("1.2345", 3)).toBe("1.235");
  });

  it("handles large monetary values without precision loss", () => {
    expect(multiplyDecimalByInt("9999999999.99", 2)).toBe("19999999999.98");
    expect(addDecimals("9999999999.99", "0.01")).toBe("10000000000.00");
  });

  it("rejects invalid decimal strings, scales, and quantities", () => {
    for (const bad of ["", "abc", "12.34.56", "1e5", "NaN", "Infinity", "12,34"]) {
      expect(() => roundDecimal(bad)).toThrow();
      expect(() => compareDecimals(bad, "1")).toThrow();
      expect(() => addDecimals(bad, "1")).toThrow();
    }
    expect(() => roundDecimal("1.23", -1)).toThrow();
    expect(() => roundDecimal("1.23", 1.5)).toThrow();
    expect(() => multiplyDecimalByInt("10.00", -1)).toThrow();
    expect(() => multiplyDecimalByInt("10.00", 1.5)).toThrow();
  });
});
