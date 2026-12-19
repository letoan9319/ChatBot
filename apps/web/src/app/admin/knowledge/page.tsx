import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ThemeToggle } from "@/components/theme-provider";
import { extractRoleNames, normalizeRoles, resolveUserPermissions } from "@/core/roles";
import { isQuestionImageName } from "@/core/validation";
import { sessionClient } from "@/core/supabase-server";
import {
  KnowledgeManager,
  type ManageableDocument,
  type OtherDocument,
  type PublishedDocument,
} from "./knowledge-manager";
import styles from "./knowledge.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Quản lý tài liệu chung | LearnStep" };

export default async function KnowledgeAdminPage() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) redirect("/study");
  const db = await sessionClient(true);
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/auth");

  const { data: roleRows, error: roleError } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);
  const roles = roleError ? [] : normalizeRoles(extractRoleNames(roleRows));
  const permissions = resolveUserPermissions(roles);
  if (!roleError && !permissions.canManageKnowledge) notFound();

  const canManageAllDocuments = roles.includes("admin") || roles.includes("content_manager");

  let documents: ManageableDocument[] = [];
  let published: PublishedDocument[] = [];
  let otherDocuments: OtherDocument[] = [];
  let loadFailed = Boolean(roleError);
  if (permissions.canManageKnowledge) {
    const [own, shared, managed] = await Promise.all([
      db.rpc("app_list_my_documents"),
      db.rpc("app_list_knowledge_documents"),
      canManageAllDocuments
        ? db.rpc("app_manage_list_documents", { p_limit: 100 })
        : Promise.resolve({ data: [] as OtherDocument[], error: null }),
    ]);
    loadFailed = Boolean(own.error || shared.error || managed.error);
    if (!loadFailed) {
      const ownDocs = Array.isArray(own.data)
        ? (own.data as (ManageableDocument & { status: string })[])
        : [];
      const ownIds = new Set(ownDocs.map((document) => document.id));
      const sharedDocs = Array.isArray(shared.data)
        ? (shared.data as PublishedDocument[])
        : [];
      published = sharedDocs.map((document) => ({
        ...document,
        canDelete: canManageAllDocuments || ownIds.has(document.id),
      }));
      const publishedIds = new Set(published.map((document) => document.id));
      documents = ownDocs.filter(
        (document) => document.status === "ready" && !publishedIds.has(document.id) && !isQuestionImageName(document.name),
      );
      otherDocuments = Array.isArray(managed.data) ? (managed.data as OtherDocument[]) : [];
    }
  }

  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <nav className={styles.headerNav} aria-label="Điều hướng quản trị tài liệu">
            <Link className={styles.back} href="/study">Về góc học tập</Link>
            {permissions.isAdmin && (
              <Link className={styles.back} href="/admin">Bảng điều khiển quản trị</Link>
            )}
            {permissions.canManageCourse && <Link className={styles.back} href="/admin/course">Soạn lộ trình học</Link>}
          </nav>
          <ThemeToggle />
        </div>
      </header>
      <div className={styles.content}>
        <div className={styles.intro}>
          <h1>Quản lý tài liệu chung</h1>
          <p>Công bố, chỉnh sửa và quản lý tài liệu để người học dùng làm nguồn khi hỏi trợ giảng.</p>
        </div>
        {loadFailed ? (
          <p className={styles.feedback} role="alert" data-error="true">
            Chưa tải được kho tài liệu. <Link href="/admin/knowledge">Thử lại</Link>
          </p>
        ) : (
          <KnowledgeManager
            documents={documents}
            published={published}
            otherDocuments={otherDocuments}
            canManageAllDocuments={canManageAllDocuments}
            isAdmin={permissions.isAdmin}
          />
        )}
      </div>
    </main>
  );
}
