import { describe, it, expect, vi, beforeEach } from "vitest";

import { productController } from "../src/modules/products/product.controller.js";
import { productService } from "../src/modules/products/product.service.js";

const makeRes = () => {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.locals = { authSession: { user: { id: "u1", role: "admin", storeId: null } } };
  return res;
};

const next = vi.fn();

describe("ProductController (unit)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    next.mockReset();
  });

  it("returns 401 when auth session missing", async () => {
    const req: any = { body: {} };
    const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), locals: {} };

    await productController.createProduct(req, res, next);

    expect(next).toHaveBeenCalled();
    const err = next.mock.calls[0][0];
    expect(err.statusCode).toBe(401);
  });

  it("createProduct validates body and returns 201", async () => {
    const req: any = {
      body: {
        name: "Fresh Apples",
        slug: "fresh-apples",
        sku: "APP-001",
        categoryId: "507f1f77bcf86cd799439013",
        unit: "kg",
      },
    };
    const res = makeRes();
    vi.spyOn(productService, "createProduct").mockResolvedValue({ _id: "p1" } as any);

    await productController.createProduct(req, res, next);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, data: { _id: "p1" } }));
    expect(next).not.toHaveBeenCalled();
  });

  it("passes validation errors to next (Zod)", async () => {
    const req: any = { body: { name: "A" } };
    const res = makeRes();

    await productController.createProduct(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("getStoreProductsForCustomer does not require auth and returns paginated response", async () => {
    const req: any = { params: { storeId: "507f1f77bcf86cd799439014" }, query: { page: "1", limit: "10" } };
    const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), locals: {} };
    vi.spyOn(productService, "getStoreProductsForCustomer").mockResolvedValue({
      storeProducts: [],
      total: 0,
      page: 1,
      limit: 10,
    } as any);

    await productController.getStoreProductsForCustomer(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      pagination: expect.objectContaining({ total: 0, page: 1, limit: 10, totalPages: 0 }),
    }));
  });
});
