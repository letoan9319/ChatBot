"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { statuses, subjects, type Subject } from "@/core/validation";
import { deleteManagedDocument, setPublication, updateManagedDocument } from "./actions";
import styles from "./knowledge.module.css";

export type ManageableDocument = {
  id: string;
  name: string;
  subject: keyof typeof subjects;
  file_type: string;
};

export type PublishedDocument = ManageableDocument & {
  description: string;
  published_at: string;
  canDelete?: boolean;
};

export type OtherDocument = ManageableDocument & {
  status: string;
  size_bytes: number;
  created_at: string;
  owner_id: string;
  owner_username: string | null;
  managed?: boolean;
};

const date = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeZone: "Asia/Ho_Chi_Minh" });
const subjectIds = Object.keys(subjects) as Subject[];

function formatPublishedDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Chưa rõ ngày" : date.format(parsed);
}

function PublicationForm({ id, publish, action, pending }: {
  id: string;
  publish: boolean;
  action: (form: FormData) => void;
  pending: boolean;
}) {
  const [description, setDescription] = useState("");
  return (
    <details className={styles.change}>
      <summary>{publish ? "Công bố" : "Thu hồi"}</summary>
      <form action={action}>
        <fieldset disabled={pending}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="action" value={publish ? "publish" : "revoke"} />
          {publish ? (
            <>
              <p>Người dùng đã đăng nhập có thể mở tệp gốc và dùng nội dung này khi hỏi trợ giảng.</p>
              <label>
                Mô tả trong kho chung (không bắt buộc)
                <textarea name="description" rows={3} maxLength={2000}
                  value={description} onChange={(event) => setDescription(event.target.value)} />
              </label>
            </>
          ) : (
            <p>Tài liệu sẽ rời kho chung và ngừng được dùng làm nguồn chung. Tệp gốc vẫn thuộc về người đã tải lên.</p>
          )}
          <button type="submit" className={publish ? "button small" : `button secondary small ${styles.danger}`}>
            {pending ? "Đang cập nhật…" : publish ? "Xác nhận công bố" : "Xác nhận thu hồi"}
          </button>
        </fieldset>
      </form>
    </details>
  );
}

function EditDocumentForm({
  id,
  name,
  subject,
  isPublished,
  description,
  action,
  pending,
}: {
  id: string;
  name: string;
  subject: Subject;
  isPublished: boolean;
  description?: string;
  action: (form: FormData) => void;
  pending: boolean;
}) {
  const [nextName, setNextName] = useState(name);
  const [nextSubject, setNextSubject] = useState<Subject>(subject);
  const [nextDescription, setNextDescription] = useState(description ?? "");

  return (
    <details className={styles.change}>
      <summary>Sửa</summary>
      <form action={action}>
        <fieldset disabled={pending}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="isPublished" value={isPublished ? "true" : "false"} />
          <label>
            Tên tài liệu
            <input
              type="text"
              name="name"
              required
              maxLength={180}
              value={nextName}
              onChange={(event) => setNextName(event.target.value)}
            />
          </label>
          <label>
            Môn học
            <select
              name="subject"
              value={nextSubject}
              onChange={(event) => setNextSubject(event.target.value as Subject)}
            >
              {subjectIds.map((subjectId) => (
                <option key={subjectId} value={subjectId}>
                  {subjects[subjectId]}
                </option>
              ))}
            </select>
          </label>
          {isPublished && (
            <label>
              Mô tả trong kho chung
              <textarea
                name="description"
                rows={3}
                maxLength={2000}
                value={nextDescription}
                onChange={(event) => setNextDescription(event.target.value)}
              />
            </label>
          )}
          <button type="submit" className="button small">
            {pending ? "Đang lưu…" : "Lưu thay đổi"}
          </button>
        </fieldset>
      </form>
    </details>
  );
}

function DeleteDocumentForm({
  id,
  name,
  action,
  pending,
}: {
  id: string;
  name: string;
  action: (form: FormData) => void;
  pending: boolean;
}) {
  const [confirmation, setConfirmation] = useState("");
  const confirmed = ["XÓA", "XOA"].includes(confirmation.trim().toLocaleUpperCase("vi-VN"));

  return (
    <details className={styles.change}>
      <summary className={styles.dangerSummary}>Xóa</summary>
      <form action={action}>
        <fieldset disabled={pending}>
          <input type="hidden" name="id" value={id} />
          <p>
            Xóa vĩnh viễn tài liệu “{name}” cùng toàn bộ chỉ mục và tệp lưu trữ liên quan.
            Thao tác này không thể hoàn tác.
          </p>
          <label>
            Nhập “XÓA” để xác nhận
            <input
              type="text"
              name="confirmation"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              placeholder="XÓA"
              autoComplete="off"
            />
          </label>
          <button
            type="submit"
            className={`button secondary small ${styles.danger}`}
            disabled={pending || !confirmed}
          >
            {pending ? "Đang xóa…" : "Xác nhận xóa vĩnh viễn"}
          </button>
        </fieldset>
      </form>
    </details>
  );
}

export function KnowledgeManager({
  documents,
  published,
  otherDocuments = [],
  canManageAllDocuments = false,
  isAdmin = false,
}: {
  documents: ManageableDocument[];
  published: PublishedDocument[];
  otherDocuments?: OtherDocument[];
  canManageAllDocuments?: boolean;
  isAdmin?: boolean;
}) {
  const [pubFeedback, pubAction, pubPending] = useActionState(setPublication, null);
  const [editFeedback, editAction, editPending] = useActionState(updateManagedDocument, null);
  const [delFeedback, delAction, delPending] = useActionState(deleteManagedDocument, null);

  return (
    <>
      <div aria-live="polite" aria-atomic="true">
        {pubFeedback && !pubPending && (
          <p className={styles.feedback} role={pubFeedback.error ? "alert" : "status"} data-error={pubFeedback.error}>
            {pubFeedback.message}
          </p>
        )}
        {editFeedback && !editPending && (
          <p className={styles.feedback} role={editFeedback.error ? "alert" : "status"} data-error={editFeedback.error}>
            {editFeedback.message}
          </p>
        )}
        {delFeedback && !delPending && (
          <p className={styles.feedback} role={delFeedback.error ? "alert" : "status"} data-error={delFeedback.error}>
            {delFeedback.message}
          </p>
        )}
      </div>
      <section className={styles.section} aria-labelledby="published-heading">
        <div className={styles.sectionHeading}>
          <h2 id="published-heading">Đang có trong kho chung</h2>
          <span>{published.length} tài liệu</span>
        </div>
        {published.length ? (
          <ul className={styles.list}>
            {published.map((document) => (
              <li className={styles.row} key={document.id}>
                <div className={styles.document}>
                  <Link href={`/study/documents/${document.id}`}>{document.name}</Link>
                  <p>{subjects[document.subject]} · {document.file_type.toUpperCase()} · Công bố ngày {formatPublishedDate(document.published_at)}</p>
                  {document.description && <p className={styles.description}>{document.description}</p>}
                </div>
                <div className={styles.rowActions}>
                  <EditDocumentForm
                    key={`${document.id}-${document.name}-${document.subject}-${document.description}`}
                    id={document.id}
                    name={document.name}
                    subject={document.subject}
                    isPublished
                    description={document.description}
                    action={editAction}
                    pending={editPending}
                  />
                  <PublicationForm id={document.id} publish={false} action={pubAction} pending={pubPending} />
                  {document.canDelete !== false && (
                    <DeleteDocumentForm
                      id={document.id}
                      name={document.name}
                      action={delAction}
                      pending={delPending}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className={styles.empty}>Kho chung chưa có tài liệu.</p>}
      </section>
      <section className={styles.section} aria-labelledby="ready-heading">
        <div className={styles.sectionHeading}>
          <h2 id="ready-heading">Tài liệu của bạn có thể công bố</h2>
          <span>{documents.length} tài liệu</span>
        </div>
        {documents.length ? (
          <ul className={styles.list}>
            {documents.map((document) => (
              <li className={styles.row} key={document.id}>
                <div className={styles.document}>
                  <Link href={`/study/documents/${document.id}`}>{document.name}</Link>
                  <p>{subjects[document.subject]} · {document.file_type.toUpperCase()}</p>
                </div>
                <div className={styles.rowActions}>
                  <PublicationForm id={document.id} publish action={pubAction} pending={pubPending} />
                  <EditDocumentForm
                    key={`${document.id}-${document.name}-${document.subject}`}
                    id={document.id}
                    name={document.name}
                    subject={document.subject}
                    isPublished={false}
                    action={editAction}
                    pending={editPending}
                  />
                  <DeleteDocumentForm
                    id={document.id}
                    name={document.name}
                    action={delAction}
                    pending={delPending}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : <p className={styles.empty}>Hãy tải tài liệu lên và chờ xử lý xong để công bố.</p>}
        <div className={styles.sectionFooter}><Link href="/study?library=personal">Mở Tài liệu của tôi</Link></div>
      </section>
      {canManageAllDocuments && (
        <section className={styles.section} aria-labelledby="other-documents-heading">
          <div className={styles.sectionHeading}>
            <h2 id="other-documents-heading">
              {isAdmin ? "Tài liệu khác trong hệ thống" : "Tài liệu khác cần quản lý"}
            </h2>
            <span>{otherDocuments.length} tài liệu</span>
          </div>
          {otherDocuments.length ? (
            <ul className={styles.list}>
              {otherDocuments.map((document) => (
                <li className={styles.row} key={document.id}>
                  <div className={styles.document}>
                    <Link href={`/study/documents/${document.id}`}>{document.name}</Link>
                    <p>
                      {subjects[document.subject]} · {document.file_type.toUpperCase()} · {statuses[document.status] ?? document.status} · Chủ sở hữu: {document.owner_username ?? "Chưa đặt username"}
                    </p>
                  </div>
                  <div className={styles.rowActions}>
                    <EditDocumentForm
                      key={`${document.id}-${document.name}-${document.subject}`}
                      id={document.id}
                      name={document.name}
                      subject={document.subject}
                      isPublished={false}
                      action={editAction}
                      pending={editPending}
                    />
                    <DeleteDocumentForm
                      id={document.id}
                      name={document.name}
                      action={delAction}
                      pending={delPending}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>Không có tài liệu khác cần quản lý.</p>
          )}
        </section>
      )}
    </>
  );
}
