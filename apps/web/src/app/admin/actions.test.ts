import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
  isR2Configured: vi.fn(),
  deleteR2Object: vi.fn(),
  storageRemove: vi.fn(),
}));

vi.mock("@/core/supabase-server", () => ({
  sessionClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
  storageAdmin: () => ({
    remove: mocks.storageRemove,
  }),
}));

vi.mock("@/core/r2-storage", () => ({
  isR2Configured: mocks.isR2Configured,
  deleteR2Object: mocks.deleteR2Object,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

import { deleteGroupAction, setUserRoleAction } from "./actions";
import { deleteManagedDocument, setPublication, updateManagedDocument } from "./knowledge/actions";

const targetId = "318b12a1-0c59-45a3-bd28-5304d98b92e9";

function mockUserRoles(roles: string[]) {
  mocks.from.mockReturnValue({
    select: () => ({
      eq: async () => ({
        data: roles.map((role) => ({ role })),
        error: null,
      }),
    }),
  });
}

function makeForm(entries: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) form.set(key, value);
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "actor-1" } } });
});

describe("admin and knowledge server actions authorization", () => {
  it("blocks regular learners and non-admin content managers from admin actions", async () => {
    for (const roles of [[], ["content_manager"]]) {
      mockUserRoles(roles);
      const roleResult = await setUserRoleAction(
        null,
        makeForm({ targetUserId: targetId, role: "content_manager", grant: "true" }),
      );
      expect(roleResult?.error).toBe(true);
      expect(roleResult?.message).toContain("không có quyền quản trị");

      const groupResult = await deleteGroupAction(null, makeForm({ groupId: targetId }));
      expect(groupResult?.error).toBe(true);
      expect(groupResult?.message).toContain("không có quyền quản trị");
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation text before revoking admin role", async () => {
    mockUserRoles(["admin"]);
    const missingConfirm = await setUserRoleAction(
      null,
      makeForm({ targetUserId: targetId, role: "admin", grant: "false", confirmation: "" }),
    );
    expect(missingConfirm?.error).toBe(true);
    expect(missingConfirm?.message).toContain("THU HỒI");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("maps LAST_ADMIN safely when revoking the final admin", async () => {
    mockUserRoles(["admin"]);
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: "LAST_ADMIN internal constraint info" },
    });
    const result = await setUserRoleAction(
      null,
      makeForm({ targetUserId: targetId, role: "admin", grant: "false", confirmation: "THU HỒI" }),
    );
    expect(result?.error).toBe(true);
    expect(result?.message).toContain("quản trị viên cuối cùng");
    expect(result?.message).not.toContain("constraint");
  });

  it("allows admins to grant roles and remove violating groups", async () => {
    mockUserRoles(["admin"]);
    mocks.rpc.mockResolvedValueOnce({
      data: { user_id: targetId, username: "linh", roles: ["content_manager"], changed: true },
      error: null,
    });
    const grantResult = await setUserRoleAction(
      null,
      makeForm({ targetUserId: targetId, role: "content_manager", grant: "true" }),
    );
    expect(grantResult?.error).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("app_admin_set_user_role", {
      p_target_user_id: targetId,
      p_role: "content_manager",
      p_grant: true,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");

    mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    const deleteResult = await deleteGroupAction(null, makeForm({ groupId: targetId }));
    expect(deleteResult?.error).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("app_admin_delete_group", { p_group_id: targetId });
  });

  it("allows both admin and content_manager on knowledge publication while blocking regular users", async () => {
    const form = makeForm({ id: targetId, action: "publish", description: "Giáo trình chuẩn" });

    mockUserRoles([]);
    const denied = await setPublication(null, form);
    expect(denied?.error).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();

    for (const roles of [["content_manager"], ["admin"]]) {
      mockUserRoles(roles);
      mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
      const allowed = await setPublication(null, form);
      expect(allowed?.error).toBe(false);
    }
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("validates input, enforces roles, and updates managed documents", async () => {
    const invalidName = await updateManagedDocument(
      null,
      makeForm({ id: targetId, name: "Ảnh câu hỏi - test.png", subject: "calculus", isPublished: "false" }),
    );
    expect(invalidName?.error).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();

    const validForm = makeForm({
      id: targetId,
      name: "Giáo trình Giải tích 1",
      subject: "calculus",
      isPublished: "true",
      description: "Bản cập nhật mới",
    });

    mockUserRoles([]);
    const denied = await updateManagedDocument(null, validForm);
    expect(denied?.error).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();

    mockUserRoles(["content_manager"]);
    mocks.rpc.mockResolvedValueOnce({
      data: { id: targetId, name: "Giáo trình Giải tích 1", subject: "calculus", description: "Bản cập nhật mới" },
      error: null,
    });
    const allowed = await updateManagedDocument(null, validForm);
    expect(allowed?.error).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("app_manage_update_document", {
      p_document_id: targetId,
      p_name: "Giáo trình Giải tích 1",
      p_subject: "calculus",
      p_description: "Bản cập nhật mới",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/knowledge");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/study");
  });

  it("requires confirmation, checks roles, and cleans up R2 and Supabase objects on delete", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mocks.isR2Configured.mockReturnValue(true);
    mocks.deleteR2Object.mockResolvedValue(undefined);
    mocks.storageRemove.mockResolvedValue({ data: [], error: null });

    const missingConfirm = await deleteManagedDocument(
      null,
      makeForm({ id: targetId, confirmation: "" }),
    );
    expect(missingConfirm?.error).toBe(true);
    expect(missingConfirm?.message).toContain("XÓA");
    expect(mocks.rpc).not.toHaveBeenCalled();

    const confirmForm = makeForm({ id: targetId, confirmation: "XÓA" });
    mockUserRoles([]);
    const denied = await deleteManagedDocument(null, confirmForm);
    expect(denied?.error).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();

    mockUserRoles(["admin"]);
    mocks.rpc.mockResolvedValueOnce({
      data: {
        deleted: true,
        name: "Giáo trình cũ",
        storage_objects: [
          { storage_path: "u1/doc.pdf", storage_provider: "r2" },
          { storage_path: "u1/legacy.pdf", storage_provider: "supabase" },
        ],
      },
      error: null,
    });
    const deleted = await deleteManagedDocument(null, confirmForm);
    expect(deleted?.error).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("app_manage_delete_document", {
      p_document_id: targetId,
    });
    expect(mocks.deleteR2Object).toHaveBeenCalledWith("u1/doc.pdf");
    expect(mocks.storageRemove).toHaveBeenCalledWith(["u1/legacy.pdf"]);
  });
});
