const DECIMAL_PATTERN = /^-?\d+(?:\.\d+)?$/;

interface ParsedDecimal {
  negative: boolean;
  digits: bigint;
  scale: number;
}

const pow10 = (exponent: number): bigint => {
  if (exponent <= 0) {
    return 1n;
  }
  return 10n ** BigInt(exponent);
};

const parseDecimalParts = (value: string): ParsedDecimal => {
  if (typeof value !== "string") {
    throw new Error("Decimal value must be a string");
  }

  const trimmed = value.trim();
  if (!DECIMAL_PATTERN.test(trimmed)) {
    throw new Error(`Invalid decimal value: "${value}"`);
  }

  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ""] = unsigned.split(".");
  const combined = `${wholePart}${fracPart}`;
  const digits = BigInt(combined);

  return {
    negative: negative && digits !== 0n,
    digits,
    scale: fracPart.length,
  };
};

const toSigned = (parsed: ParsedDecimal): bigint =>
  parsed.negative ? -parsed.digits : parsed.digits;

const formatScaledBigInt = (value: bigint, scale: number): string => {
  if (!Number.isInteger(scale) || scale < 0) {
    throw new Error(`Invalid decimal scale: ${scale}`);
  }

  const negative = value < 0n;
  const abs = negative ? -value : value;

  if (scale === 0) {
    return `${negative ? "-" : ""}${abs.toString()}`;
  }

  const raw = abs.toString().padStart(scale + 1, "0");
  const intPart = raw.slice(0, raw.length - scale);
  const fracPart = raw.slice(raw.length - scale);

  return `${negative && abs !== 0n ? "-" : ""}${intPart}.${fracPart}`;
};

/**
 * Rounds a decimal string to the requested scale using half-away-from-zero
 * BigInt arithmetic (no IEEE-754 floating-point math).
 */
export const roundDecimal = (value: string, scale = 2): string => {
  if (!Number.isInteger(scale) || scale < 0) {
    throw new Error(`Invalid decimal scale: ${scale}`);
  }

  const parsed = parseDecimalParts(value);
  if (parsed.scale <= scale) {
    const scaled = toSigned(parsed) * pow10(scale - parsed.scale);
    return formatScaledBigInt(scaled, scale);
  }

  const diff = parsed.scale - scale;
  const divisor = pow10(diff);
  const quotient = parsed.digits / divisor;
  const remainder = parsed.digits % divisor;
  const half = divisor / 2n;

  const roundedAbs = remainder >= half ? quotient + 1n : quotient;
  const signed = parsed.negative ? -roundedAbs : roundedAbs;

  return formatScaledBigInt(signed, scale);
};

/**
 * Compares two decimal strings with exact precision across arbitrary scales.
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export const compareDecimals = (a: string, b: string): -1 | 0 | 1 => {
  const left = parseDecimalParts(a);
  const right = parseDecimalParts(b);
  const maxScale = Math.max(left.scale, right.scale);

  const leftScaled = toSigned(left) * pow10(maxScale - left.scale);
  const rightScaled = toSigned(right) * pow10(maxScale - right.scale);

  if (leftScaled < rightScaled) return -1;
  if (leftScaled > rightScaled) return 1;
  return 0;
};

/**
 * Adds two decimal strings using exact BigInt arithmetic and rounds to `scale`.
 */
export const addDecimals = (a: string, b: string, scale = 2): string => {
  const left = parseDecimalParts(a);
  const right = parseDecimalParts(b);
  const maxScale = Math.max(left.scale, right.scale);

  const sum =
    toSigned(left) * pow10(maxScale - left.scale) +
    toSigned(right) * pow10(maxScale - right.scale);

  return roundDecimal(formatScaledBigInt(sum, maxScale), scale);
};

/**
 * Multiplies a decimal unit price string by a non-negative integer quantity
 * using exact BigInt arithmetic and rounds to `scale`.
 */
export const multiplyDecimalByInt = (
  unitPrice: string,
  quantity: number,
  scale = 2
): string => {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new Error(`Invalid integer quantity: ${quantity}`);
  }

  const parsed = parseDecimalParts(unitPrice);
  const product = toSigned(parsed) * BigInt(quantity);

  return roundDecimal(formatScaledBigInt(product, parsed.scale), scale);
};
