
import { createAccessControl } from "better-auth/plugins/access";
import {
  defaultStatements,
  adminAc,
} from "better-auth/plugins/admin/access";

const statement = {
  ...defaultStatements,

  store: ["create", "read", "update", "delete"],
  product: ["create", "read", "update", "delete"],
  category: ["create", "read", "update", "delete"],
  inventory: ["read", "update"],
  order: ["create", "read", "update", "cancel"],
} as const;

export const ac = createAccessControl(statement);

// Full system administrator
export const adminRole = ac.newRole({
  ...adminAc.statements,

  store: ["create", "read", "update", "delete"],
  product: ["create", "read", "update", "delete"],
  category: ["create", "read", "update", "delete"],
  inventory: ["read", "update"],
  order: ["create", "read", "update", "cancel"],
});

// Manager permissions.
// Store ownership will be checked separately by middleware.
export const storeManagerRole = ac.newRole({
  store: ["read", "update"],
  product: ["create", "read", "update"],
  category: ["read"],
  inventory: ["read", "update"],
  order: ["read", "update"],
});

// Customer permissions
export const customerRole = ac.newRole({
  product: ["read"],
  category: ["read"],
  order: ["create", "read", "cancel"],
});
