/**
 * Better Auth stores multiple roles as a comma-separated string and evaluates
 * them by splitting on commas (see `better-auth/plugins/admin/has-permission`).
 * Express middleware and services use the same parsing so authorization stays
 * consistent with Better Auth's admin plugin.
 */
export const parseRoles = (role?: string | null): string[] =>
  (role ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

export const hasRole = (
  role: string | null | undefined,
  allowedRoles: readonly string[]
): boolean => {
  const roles = parseRoles(role);
  return allowedRoles.some((allowed) => roles.includes(allowed));
};

export const isSingleRole = (
  role: string | null | undefined,
  expected: string
): boolean => {
  const roles = parseRoles(role);
  return roles.length === 1 && roles[0] === expected;
};
