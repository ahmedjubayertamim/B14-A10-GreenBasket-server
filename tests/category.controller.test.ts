import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { categoryController } from "../src/modules/categories/category.controller.js";
import { categoryService } from "../src/modules/categories/category.service.js";

const CATEGORY_ID = "507f1f77bcf86cd799439011";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const sampleCategory = {
  _id: CATEGORY_ID,
  name: "Fresh Produce",
  slug: "fresh-produce",
  status: "active" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

const makeRes = (role?: string) => {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.locals = role
    ? { authSession: { user: { id: "u1", role } } }
    : {};
  return res;
};

const next = vi.fn();

describe("CategoryController (unit)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    next.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 401 when auth session is missing on admin create", async () => {
    const req: any = { body: { name: "Fresh Produce", slug: "fresh-produce" } };
    const res = makeRes();

    await categoryController.createCategory(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(next.mock.calls[0][0].statusCode).toBe(401);
    expect(res.json).not.toHaveBeenCalled();
  });

  it("createCategory validates body and returns 201", async () => {
    const req: any = { body: { name: "Fresh Produce", slug: "fresh-produce" } };
    const res = makeRes("admin");
    vi.spyOn(categoryService, "createCategory").mockResolvedValue(sampleCategory as any);

    await categoryController.createCategory(req, res, next);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: sampleCategory })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("passes Zod errors to next", async () => {
    const req: any = { body: { name: "A" } };
    const res = makeRes("admin");

    await categoryController.createCategory(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("getAllCategories returns paginated response", async () => {
    const req: any = { query: { page: "1", limit: "10" } };
    const res = makeRes("admin");
    vi.spyOn(categoryService, "getAllCategories").mockResolvedValue({
      categories: [sampleCategory],
      total: 1,
      page: 1,
      limit: 10,
    });

    await categoryController.getAllCategories(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        data: [sampleCategory],
        pagination: { total: 1, page: 1, limit: 10, totalPages: 1 },
      })
    );
  });

  it("getPublicCategories does not require auth and returns paginated response", async () => {
    const req: any = { query: { page: "1", limit: "10" } };
    const res = makeRes();
    vi.spyOn(categoryService, "getPublicCategories").mockResolvedValue({
      categories: [sampleCategory],
      total: 1,
      page: 1,
      limit: 10,
    });

    await categoryController.getPublicCategories(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: [sampleCategory] })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("getPublicCategoryById validates id and returns category", async () => {
    const req: any = { params: { id: CATEGORY_ID } };
    const res = makeRes();
    vi.spyOn(categoryService, "getPublicCategoryById").mockResolvedValue(sampleCategory as any);

    await categoryController.getPublicCategoryById(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ data: sampleCategory })
    );
  });

  it("passes service errors (e.g., 409 delete protection) to next", async () => {
    const req: any = { params: { id: CATEGORY_ID } };
    const res = makeRes("admin");
    const serviceError = Object.assign(new Error("Cannot delete category"), {
      statusCode: 409,
    });
    vi.spyOn(categoryService, "deleteCategory").mockRejectedValue(serviceError);

    await categoryController.deleteCategory(req, res, next);

    expect(next).toHaveBeenCalledWith(serviceError);
    expect(res.json).not.toHaveBeenCalled();
  });
});
