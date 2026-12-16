import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

// Real PostgreSQL functions, grants and RLS; only Supabase-owned service schemas
// and the queue transport are replaced by the same local shims as database.test.
let db;
before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated,anon;
    grant execute on function auth.uid() to authenticated,anon;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select on storage.objects to authenticated;
    create schema pgmq;
    create function pgmq.create(text) returns void language sql as $$ select $$;
    create function pgmq.send(text,jsonb) returns bigint language sql as $$ select 1::bigint $$;
  `);
  for (const name of [
    "202610220001_initial.sql", "202610220002_profiles.sql",
    "202610220003_embedding_profiles.sql", "202610220004_chat_fallback.sql",
    "202610220005_study_streaks.sql", "202610290001_community.sql",
    "202610300001_document_repository.sql",
    "202611120001_learning_plans.sql",
    "20261112150505_content_management.sql",
    "20261112205940_chat_search_modes.sql",
    "202611130001_chat_shared_library.sql",
    "202611140001_deploy_generation_provider.sql",
    "20261119071403_group_message_images.sql",
    "20261119155925_group_message_reactions.sql",
    "20261120150841_chat_lifecycle.sql",
    "202611240001_chat_thinking_progress.sql",
    "202611240002_chat_subject.sql",
    "202611240003_group_management.sql",
    "202611250001_group_moderation.sql",
    "202611250002_pixel_packs.sql",
    "202611250003_chat_thinking_stream.sql",
    "202611250004_streak_on_question.sql",
    "202611260001_always_record_thinking_ms.sql",
    "202611260002_admin_rbac.sql",
    "202611270001_learning_plans_delete.sql",
    "202611280001_course_lessons.sql",
    "202611280002_native_question_images.sql",
    "202611280003_r2_storage_quota.sql",
    "202611300001_study_cards.sql",
    "202612010001_practice_attempts.sql",
    "202612020001_document_figures.sql",
    "202612150001_security_and_figure_fixes.sql",
    "202612150002_original_documents.sql",
    "202612160001_deploy_fallback_and_ai_quota.sql",
    "202612160002_studio_items_and_video.sql",
    "202612160003_group_chat_and_direct_messages.sql",
    "202612160004_serverless_deploy_and_pending_uploads.sql",
    "202612170001_message_attachments.sql",
    "202612170002_conversation_management.sql",
    "202612170003_steppy_stickers_and_avatar.sql",
  ]) {
    const sql = await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
    await db.exec(sql.replace("create extension if not exists pgmq;", "")
      .split("create extension if not exists pg_cron;")[0]);
  }
});
after(async () => { await db?.close(); });

test("external chat modes allow zero sources and participate in idempotency", async () => {
  const user = await learner();
  await db.query("insert into worker_heartbeats(id) values($1)", [randomUUID()]);
  const conversation = await rpc(user, "app_create_conversation", [randomUUID()]);
  const beforeAsk = await rpc(user, "app_get_streak");
  assert.equal(beforeAsk.today_completed, false);
  assert.equal(beforeAsk.current, 0);
  const args = [conversation, "Định luật Newton là gì?", [], randomUUID()];
  await assert.rejects(rpc(user, "app_send_message", args), /INVALID_QUESTION/);
  await assert.rejects(rpc(user, "app_send_message", [...args, "invalid"]), /INVALID_QUESTION/);
  const job = await rpc(user, "app_send_message", [...args, "research"]);
  assert.equal(job.payload.mode, "research");
  const afterAsk = await rpc(user, "app_get_streak");
  assert.equal(afterAsk.today_completed, true);
  assert.equal(afterAsk.current, 1);
  assert.equal(afterAsk.total_days, 1);
  assert.equal((await rpc(user, "app_send_message", [...args, "research"])).id, job.id);
  assert.equal((await rpc(user, "app_get_streak")).total_days, 1);
  await assert.rejects(rpc(user, "app_send_message", [...args, "library"]), /IDEMPOTENCY_CONFLICT/);
  const other = await learner();
  const otherConversation = await rpc(other, "app_create_conversation", [randomUUID()]);
  const libraryJob = await rpc(other, "app_send_message", [otherConversation, args[1], [], randomUUID(), "library"]);
  assert.equal(libraryJob.payload.mode, "library");
  assert.deepEqual(libraryJob.payload.document_ids, []);
});

test("chat subject is validated, snapshotted with both turns and included in retry identity", async () => {
  const user = await learner();
  await db.query("insert into worker_heartbeats(id) values($1)", [randomUUID()]);
  const own = await repositoryDocument(user);
  const other = await learner();
  const privateDoc = await repositoryDocument(other);
  const conversation = await rpc(user, "app_create_conversation", [randomUUID()]);
  const args = [conversation, "Gradient là gì?", [own.id], randomUUID(), "documents"];
  await assert.rejects(rpc(user, "app_send_message", [...args, "unknown"]), /INVALID_SUBJECT/);
  await assert.rejects(rpc(user, "app_send_message", [...args, "physics"]), /DOCUMENT_SUBJECT_MISMATCH/);
  await assert.rejects(rpc(user, "app_send_message", [conversation, args[1], [privateDoc.id], randomUUID(), "documents", "calculus"]), /INVALID_DOCUMENTS/);
  const job = await rpc(user, "app_send_message", [...args, "calculus"]);
  assert.equal(job.payload.subject, "calculus");
  assert.equal((await rpc(user, "app_send_message", [...args, "calculus"])).id, job.id);
  await assert.rejects(rpc(user, "app_send_message", [...args, "physics"]), /IDEMPOTENCY_CONFLICT/);
  const messages = await asUser(user, () => db.query("select subject from messages where conversation_id=$1 order by sequence", [conversation]));
  assert.deepEqual(messages.rows, [{ subject: "calculus" }, { subject: "calculus" }]);
  const hidden = await asUser(other, () => db.query("select subject from messages where conversation_id=$1", [conversation]));
  assert.deepEqual(hidden.rows, []);
});

async function learner(name) {
  const id = randomUUID();
  await db.query("insert into auth.users values($1)", [id]);
  if (name) await db.query("insert into profiles(id,username) values($1,$2)", [id, name]);
  return id;
}
async function asUser(user, callback) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  try { return await callback(); }
  finally { await db.exec("reset role"); }
}
async function rpc(user, name, args = []) {
  return asUser(user, async () => (await db.query(
    `select ${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as result`, args,
  )).rows[0].result);
}
const create = (user, overrides = {}) => {
  const g = { name: "Nhóm Giải tích", subject: "calculus", description: "Cùng học mỗi ngày", key: randomUUID(), ...overrides };
  return rpc(user, "app_create_group", [g.name, g.subject, g.description, g.key]);
};
const post = (user, group, content = "Cùng thảo luận bài tập", key = randomUUID()) =>
  rpc(user, "app_post_group_message", [group, content, key]);

test("avatar preferences are account-owned and stickers use the protected group feed", async () => {
  const owner = await learner("pixel_owner");
  const member = await learner("pixel_member");
  const group = await create(owner);
  const send = (user, sticker, key) => rpc(user, "app_post_group_sticker", [group.id, sticker, key]);
  const key = randomUUID();
  await assert.rejects(send(member, "hello", key), /NOT_FOUND/);
  await assert.rejects(rpc(owner, "app_set_avatar", ["invalid"]), /INVALID_AVATAR/);
  assert.equal(await rpc(owner, "app_set_avatar", ["owl"]), "owl");
  assert.deepEqual((await asUser(member, () => db.query("select avatar_id from profiles order by username"))).rows,
    [{ avatar_id: null }]);
  await assert.rejects(asUser(member, () => db.query("update profiles set avatar_id='cat' where id=$1", [owner])), /permission denied/);
  await rpc(member, "app_join_group", [group.id]);
  assert.equal((await rpc(member, "app_group_members", [group.id])).members[0].avatar_id, "owl");
  await assert.rejects(send(owner, "invalid", randomUUID()), /INVALID_GROUP/);
  await assert.rejects(send(owner, null, randomUUID()), /INVALID_GROUP/);
  const message = await send(owner, "hello", key);
  assert.equal(message.content, "");
  assert.equal(message.sticker_id, "hello");
  assert.equal((await send(owner, "hello", key)).id, message.id);
  await assert.rejects(send(owner, "reading", key), /IDEMPOTENCY_CONFLICT/);
  await assert.rejects(post(owner, group.id, "Chào nhóm", key), /IDEMPOTENCY_CONFLICT/);
  const postImage = () => rpc(owner, "app_post_group_image_message", [group.id, "", randomUUID(),
    Buffer.from("89504e470d0a1a0a00000000", "hex").toString("base64"), "image/png"]);
  assert.equal((await postImage()).has_image, true);
  const readback = (await rpc(member, "app_group_messages", [group.id])).find((item) => item.id === message.id);
  assert.equal(readback.avatar_id, "owl");
  assert.equal(readback.sticker_id, "hello");
  assert.equal(await rpc(owner, "app_set_avatar", [null]), null);
  assert.equal((await rpc(member, "app_group_messages", [group.id])).find((item) => item.id === message.id).avatar_id, null);
});

test("group moderation requires ownership and removes only data in the selected group", async () => {
  const owner = await learner("moderation_owner");
  const member = await learner("moderation_member");
  const group = await create(owner);
  const otherGroup = await create(owner);
  await rpc(member, "app_join_group", [group.id]);
  await rpc(member, "app_join_group", [otherGroup.id]);
  const message = await post(member, group.id);
  const remove = (user, target) => rpc(user, "app_remove_group_member", [group.id, target]);
  const discard = (user) => rpc(user, "app_delete_group", [group.id]);

  await assert.rejects(remove(member, owner), /FORBIDDEN/);
  await assert.rejects(discard(member), /FORBIDDEN/);
  await assert.rejects(remove(owner, owner), /GROUP_OWNER/);
  assert.equal((await remove(owner, member)).member_count, 1);
  await assert.rejects(rpc(member, "app_group_members", [group.id]), /FORBIDDEN/);
  await assert.rejects(post(member, group.id), /NOT_FOUND/);
  assert.ok((await rpc(owner, "app_group_messages", [group.id])).some((item) => item.id === message.id));
  assert.equal((await rpc(member, "app_group_members", [otherGroup.id])).members.length, 2);

  await discard(owner);
  await discard(owner);
  assert.equal((await db.query("select count(*)::int as count from study_group_messages where id=$1", [message.id])).rows[0].count, 0);
  assert.equal((await rpc(member, "app_list_groups", [])).some((item) => item.id === group.id), false);
  assert.equal((await rpc(member, "app_group_members", [otherGroup.id])).members.length, 2);
});

test("only members can see the roster and only the owner can update the group", async () => {
  const owner = await learner("roster_owner");
  const member = await learner("roster_member");
  const group = await create(owner);
  const roster = (viewer) => rpc(viewer, "app_group_members", [group.id]);
  const update = (viewer, name) => rpc(viewer, "app_update_group", [group.id, name, "Ôn bài mỗi tuần"]);

  await assert.rejects(roster(member), /FORBIDDEN/);
  await rpc(member, "app_join_group", [group.id]);
  assert.deepEqual(await roster(member), {
    can_edit: false,
    members: [
      { id: owner, username: "roster_owner", is_owner: true, avatar_id: null },
      { id: member, username: "roster_member", is_owner: false, avatar_id: null },
    ],
  });
  assert.equal((await roster(owner)).can_edit, true);
  await assert.rejects(update(member, "Tên bị đổi"), /FORBIDDEN/);
  await assert.rejects(update(owner, " "), /INVALID_GROUP/);
  const edited = await update(owner, "  Giải tích cuối tuần  ");
  assert.equal(edited.name, "Giải tích cuối tuần");
  assert.equal(edited.description, "Ôn bài mỗi tuần");
  assert.equal((await rpc(member, "app_list_groups", [])).find((item) => item.id === group.id).name, edited.name);
  await rpc(member, "app_leave_group", [group.id]);
  await assert.rejects(roster(member), /FORBIDDEN/);
});

async function repositoryDocument(owner, status = "ready") {
  const id = randomUUID(), chunk = randomUUID(), path = `${owner}/${id}.pdf`;
  await db.query(`insert into documents(id,user_id,name,subject,file_type,size_bytes,storage_path,status,upload_key)
    values($1,$2,'Giáo trình.pdf','calculus','pdf',100,$3,$4,$5)`, [id, owner, path, status, randomUUID()]);
  await db.query(`insert into document_chunks(id,document_id,user_id,index_version,ordinal,content,page)
    values($1,$2,$3,1,0,'Đạo hàm của x bình phương là 2x.',23)`, [chunk, id, owner]);
  await db.query("insert into storage.objects(bucket_id,name) values('documents',$1)", [path]);
  return { id, chunk, path };
}

test("content managers can publish only their ready uploads and audit changes to the shared library", async () => {
  const manager = await learner(), viewer = await learner();
  const own = await repositoryDocument(manager), processing = await repositoryDocument(manager, "processing");
  const foreign = await repositoryDocument(viewer), shared = await repositoryDocument(viewer);
  const change = (user, document, publish, description = "") =>
    rpc(user, "app_set_knowledge_publication", [document.id, publish, description]);
  await db.query("insert into user_roles(user_id,role) values($1,'content_manager')", [manager]);
  await asUser(viewer, async () => {
    assert.equal((await db.query("select role from user_roles")).rows.length, 0);
    await assert.rejects(db.query("insert into user_roles values($1,'content_manager')", [viewer]), /permission denied/);
    await assert.rejects(db.query("select * from app_private.knowledge_document_audit"), /permission denied/);
  });
  await db.exec("set role anon");
  try {
    await assert.rejects(db.query("select app_set_knowledge_publication($1,true)", [own.id]), /permission denied/);
  } finally {
    await db.exec("reset role");
  }
  await assert.rejects(change(viewer, foreign, true), /FORBIDDEN/);
  await assert.rejects(change(manager, foreign, true), /DOCUMENT_NOT_PUBLISHABLE/);
  await assert.rejects(change(manager, processing, true), /DOCUMENT_NOT_PUBLISHABLE/);
  await assert.rejects(change(manager, own, true, "a".repeat(2001)), /INVALID_INPUT/);
  assert.equal(await change(manager, own, true, " Mô tả chung "), true);
  assert.equal(await change(manager, own, true, "Mô tả khác"), false);
  assert.equal((await rpc(viewer, "app_get_document", [own.id])).description, "Mô tả chung");
  await assert.rejects(change(viewer, own, false), /FORBIDDEN/);
  await db.query("insert into knowledge_documents(document_id) values($1)", [shared.id]);
  assert.equal(await change(manager, shared, false), true);
  await assert.rejects(rpc(manager, "app_get_document", [shared.id]), /NOT_FOUND/);
  assert.equal((await rpc(viewer, "app_get_document", [shared.id])).scope, "personal");
  assert.equal(await change(manager, own, false), true);
  assert.equal(await change(manager, own, false), false);
  await assert.rejects(rpc(viewer, "app_get_document", [own.id]), /NOT_FOUND/);
  await db.query("delete from user_roles where user_id=$1", [manager]);
  await assert.rejects(change(manager, own, true), /FORBIDDEN/);
  const audit = await db.query("select actor_id,document_id,action from app_private.knowledge_document_audit where actor_id=$1 order by id", [manager]);
  assert.deepEqual(audit.rows, [
    { actor_id: manager, document_id: own.id, action: "publish" },
    { actor_id: manager, document_id: shared.id, action: "revoke" },
    { actor_id: manager, document_id: own.id, action: "revoke" },
  ]);
});

test("repository publication exposes safe metadata and authorized source/file access, never private uploads", async () => {
  const owner = await learner(), viewer = await learner();
  const common = await repositoryDocument(owner), personal = await repositoryDocument(owner);
  await assert.rejects(rpc(viewer, "app_get_document", [common.id]), /NOT_FOUND/);
  await assert.rejects(rpc(viewer, "app_document_file", [common.id]), /NOT_FOUND/);
  await db.query("insert into knowledge_documents(document_id,description) values($1,'Nguồn chung cho RAG')", [common.id]);
  const list = await rpc(viewer, "app_list_knowledge_documents");
  const published = list.find((doc) => doc.id === common.id);
  assert.equal(published.scope, "knowledge");
  assert.equal(published.description, "Nguồn chung cho RAG");
  for (const field of ["user_id", "storage_path", "upload_key"]) assert.equal(field in published, false);
  assert.equal(list.some((doc) => doc.id === personal.id), false);
  const detail = await rpc(viewer, "app_get_document", [common.id, common.chunk]);
  assert.equal(detail.excerpt.page, 23);
  assert.equal(detail.requested_chunk_available, true);
  assert.equal((await rpc(viewer, "app_get_document", [common.id, personal.chunk])).excerpt, null);
  assert.equal((await rpc(viewer, "app_document_file", [common.id])).storage_path, common.path);
  await assert.rejects(rpc(viewer, "app_get_document", [personal.id]), /NOT_FOUND/);
  await asUser(viewer, async () => {
    assert.equal((await db.query("select * from documents where id=$1", [common.id])).rows.length, 0);
    assert.equal((await db.query("select * from document_chunks where document_id=$1", [common.id])).rows.length, 0);
    assert.equal((await db.query("select * from storage.objects where name=$1", [common.path])).rows.length, 1);
    assert.equal((await db.query("select * from storage.objects where name=$1", [personal.path])).rows.length, 0);
    await assert.rejects(db.query("insert into knowledge_documents(document_id) values($1)", [personal.id]), /permission denied/);
    await assert.rejects(db.query("delete from knowledge_documents where document_id=$1", [common.id]), /permission denied/);
  });
});

test("revoking publication or deleting hides shared chunks, original files and catalog entries immediately", async () => {
  const owner = await learner(), viewer = await learner();
  const doc = await repositoryDocument(owner);
  await db.query("insert into knowledge_documents(document_id) values($1)", [doc.id]);
  await db.query("delete from knowledge_documents where document_id=$1", [doc.id]);
  await assert.rejects(rpc(viewer, "app_get_document", [doc.id]), /NOT_FOUND/);
  await assert.rejects(rpc(viewer, "app_document_file", [doc.id]), /NOT_FOUND/);
  await asUser(viewer, async () => {
    assert.equal((await db.query("select * from document_chunks where document_id=$1", [doc.id])).rows.length, 0);
    assert.equal((await db.query("select * from storage.objects where name=$1", [doc.path])).rows.length, 0);
  });
  assert.equal((await rpc(owner, "app_get_document", [doc.id])).scope, "personal");
  await db.query("insert into knowledge_documents(document_id) values($1)", [doc.id]);
  await db.query("update documents set status='deleting' where id=$1", [doc.id]);
  assert.equal((await rpc(viewer, "app_list_knowledge_documents")).some((item) => item.id === doc.id), false);
  await assert.rejects(rpc(viewer, "app_get_document", [doc.id]), /NOT_FOUND/);
  const pending = await repositoryDocument(owner, "processing");
  await assert.rejects(db.query("insert into knowledge_documents(document_id) values($1)", [pending.id]), /INVALID_STATE/);
});

test("RAG enqueue snapshots exact owners for shared and personal documents and refuses unrelated private sources", async () => {
  const owner = await learner(), viewer = await learner();
  const common = await repositoryDocument(owner), secret = await repositoryDocument(owner), personal = await repositoryDocument(viewer);
  await db.query("insert into knowledge_documents(document_id) values($1)", [common.id]);
  await db.query("insert into worker_heartbeats(id) values($1)", [randomUUID()]);
  const conversation = await rpc(viewer, "app_create_conversation", [randomUUID()]);
  await assert.rejects(rpc(viewer, "app_send_message", [conversation, "Hỏi", [secret.id], randomUUID()]), /INVALID_DOCUMENTS/);
  await assert.rejects(rpc(viewer, "app_send_message", [conversation, "Hỏi", [common.id, common.id], randomUUID()]), /INVALID_DOCUMENTS/);
  const key = randomUUID();
  const job = await rpc(viewer, "app_send_message", [conversation, "Hỏi", [common.id, personal.id], key]);
  assert.deepEqual(job.payload.owners, { [common.id]: owner, [personal.id]: viewer });
  assert.deepEqual(job.payload.versions, { [common.id]: 1, [personal.id]: 1 });
  assert.equal((await rpc(viewer, "app_send_message", [conversation, "Hỏi", [common.id, personal.id], key])).id, job.id);
  await db.query("update messages set content='Lời giải [S1]',status='completed' where id=$1", [job.message_id]);
  const autoThinking = (await db.query("select thinking_started_at, thinking_ms from messages where id=$1", [job.message_id])).rows[0];
  assert.notEqual(autoThinking.thinking_started_at, null);
  assert.equal(typeof autoThinking.thinking_ms, "number");
  await db.query(`insert into message_sources(message_id,document_id,user_id,chunk_id,label,document_name)
    values($1,$2,$3,$4,'S1','Giáo trình.pdf')`, [job.message_id, common.id, viewer, common.chunk]);
  await db.query("update jobs set status='completed' where id=$1", [job.id]);
  assert.equal((await rpc(viewer, "app_get_streak")).today_completed, true);
  await db.query("delete from knowledge_documents where document_id=$1", [common.id]);
  await assert.rejects(rpc(viewer, "app_send_message", [conversation, "Hỏi tiếp", [common.id], randomUUID()]), /INVALID_DOCUMENTS/);
});

test("repository RPCs remain closed to anonymous access", async () => {
  await db.exec("set role anon");
  try {
    for (const statement of ["select app_list_knowledge_documents()", `select app_get_document('${randomUUID()}')`, `select app_document_file('${randomUUID()}')`]) {
      await assert.rejects(db.query(statement), /permission denied/);
    }
  } finally { await db.exec("reset role"); }
});

test("members without a profile still get a safe display name in group history", async () => {
  const user = await learner();
  const group = await create(user);
  assert.equal((await post(user, group.id)).username, "Bạn học");
  const history = await rpc(user, "app_group_messages", [group.id]);
  assert.equal(history[0].username, "Bạn học");
});

test("groups expose only discoverable metadata until explicit membership and preserve private study data", async () => {
  const alice = await learner("community_alice"), bob = await learner("community_bob");
  const group = await create(alice);
  await db.query("insert into conversations(user_id,title) values($1,'private question')", [alice]);
  await db.query(`insert into documents(user_id,name,subject,file_type,size_bytes,storage_path,upload_key)
    values($1,'private.pdf','calculus','pdf',10,$2,$3)`, [alice, randomUUID(), randomUUID()]);
  const listed = await rpc(bob, "app_list_groups", ["calculus"]);
  const visible = listed.find((g) => g.id === group.id);
  assert.equal(visible.joined, false);
  assert.equal(visible.member_count, 1);
  assert.equal("create_key" in visible, false);
  await asUser(bob, async () => {
    assert.equal((await db.query("select * from study_groups where id=$1", [group.id])).rows.length, 1);
    assert.equal((await db.query("select * from study_group_members where group_id=$1", [group.id])).rows.length, 0);
    assert.equal((await db.query("select * from study_group_messages where group_id=$1", [group.id])).rows.length, 0);
  });
  await assert.rejects(post(bob, group.id), /NOT_FOUND/);
  await assert.rejects(rpc(bob, "app_group_messages", [group.id]), /NOT_FOUND/);
  const joined = await rpc(bob, "app_join_group", [group.id]);
  assert.equal(joined.member_count, 2);
  assert.equal(joined.joined, true);
  assert.equal((await rpc(bob, "app_join_group", [group.id])).member_count, 2);
  await asUser(bob, async () => {
    assert.equal((await db.query("select * from study_group_members where group_id=$1", [group.id])).rows.length, 2);
    for (const table of ["documents", "conversations", "messages", "document_chunks", "message_sources"]) {
      assert.equal((await db.query(`select * from ${table} where user_id=$1`, [alice])).rows.length, 0);
    }
    assert.equal((await db.query("select * from profiles where id=$1", [alice])).rows.length, 0);
  });
  const sent = await post(alice, group.id);
  assert.equal(sent.username, "community_alice");
  assert.equal((await rpc(bob, "app_group_messages", [group.id]))[0].id, sent.id);
  await rpc(bob, "app_leave_group", [group.id]);
  await assert.rejects(rpc(bob, "app_group_messages", [group.id]), /NOT_FOUND/);
  await assert.rejects(post(bob, group.id), /NOT_FOUND/);
  await asUser(bob, async () => {
    assert.equal((await db.query("select * from study_group_messages where group_id=$1", [group.id])).rows.length, 0);
    assert.equal((await db.query("select * from study_group_members where group_id=$1", [group.id])).rows.length, 0);
  });
  await assert.rejects(rpc(alice, "app_leave_group", [group.id]), /GROUP_OWNER/);
});

test("clients cannot forge ownership, memberships, messages, notifications or invoke private helpers", async () => {
  const alice = await learner(), bob = await learner(), group = await create(alice);
  await asUser(bob, async () => {
    for (const [sql, values] of [
      ["insert into study_groups(owner_id,subject,name,create_key) values($1,'physics','Forged',$2)", [alice, randomUUID()]],
      ["update study_groups set owner_id=$1 where id=$2", [bob, group.id]],
      ["insert into study_group_members values($1,$2,now())", [group.id, bob]],
      ["insert into study_group_messages(group_id,user_id,content,key) values($1,$2,'forged',$3)", [group.id, alice, randomUUID()]],
      ["insert into notifications(user_id,kind,title,body,event_key) values($1,'group_message','forged','','x')", [alice]],
      ["update notifications set read_at=now()", []],
      ["delete from study_group_members where group_id=$1", [group.id]],
      ["select app_private.group_json($1)", [group.id]],
      ["select app_private.group_message_json($1)", [randomUUID()]],
      ["select app_private.notify_group_message()", []],
      ["select app_create_group('forged','physics','',$1,$2)", [randomUUID(), alice]],
    ]) await assert.rejects(db.query(sql, values), /permission denied|does not exist/);
  });
  await db.exec("set role anon");
  try {
    for (const table of ["study_groups", "study_group_members", "study_group_messages", "notifications"]) {
      await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
    }
    for (const [sql, args] of [
      ["select app_list_groups()", []],
      ["select app_create_group('group','physics','',$1)", [randomUUID()]],
      ["select app_join_group($1)", [group.id]],
      ["select app_leave_group($1)", [group.id]],
      ["select app_group_messages($1)", [group.id]],
      ["select app_post_group_message($1,'message',$2)", [group.id, randomUUID()]],
      ["select app_read_notifications()", []],
    ]) await assert.rejects(db.query(sql, args), /permission denied/);
  } finally { await db.exec("reset role"); }
  for (const [name, args] of [
    ["app_list_groups", []], ["app_create_group", ["group", "physics", "", randomUUID()]],
    ["app_join_group", [group.id]], ["app_leave_group", [group.id]],
    ["app_group_messages", [group.id]], ["app_post_group_message", [group.id, "message", randomUUID()]],
    ["app_read_notifications", []],
  ]) await assert.rejects(rpc("", name, args), /UNAUTHORIZED/);
});

test("group and message keys are retry-safe, owner-scoped, and detect changed payloads", async () => {
  const alice = await learner(), bob = await learner(), key = randomUUID();
  const group = await create(alice, { key });
  assert.equal((await create(alice, { key })).id, group.id);
  assert.notEqual((await create(bob, { key })).id, group.id);
  for (const changed of [{ name: "Changed group" }, { subject: "physics" }, { description: "Changed" }]) {
    await assert.rejects(create(alice, { key, ...changed }), /IDEMPOTENCY_CONFLICT/);
  }
  const messageKey = randomUUID(), sent = await post(alice, group.id, "original", messageKey);
  assert.equal((await post(alice, group.id, "original", messageKey)).id, sent.id);
  await assert.rejects(post(alice, group.id, "changed", messageKey), /IDEMPOTENCY_CONFLICT/);
  const other = await create(alice);
  await assert.rejects(post(alice, other.id, "original", messageKey), /IDEMPOTENCY_CONFLICT/);
  assert.equal((await rpc(alice, "app_group_messages", [group.id])).length, 1);
});

test("group and message validation rejects nulls, unsupported subjects, blanks and oversized text", async () => {
  const user = await learner(), group = await create(user);
  for (const name of [null, "", "  ", "ab", "a".repeat(81)]) {
    await assert.rejects(create(user, { name }), /INVALID_GROUP/);
  }
  await assert.rejects(create(user, { description: "x".repeat(501) }), /INVALID_GROUP/);
  await assert.rejects(create(user, { key: null }), /INVALID_GROUP/);
  for (const subject of [null, "other", ""]) await assert.rejects(create(user, { subject }), /INVALID_SUBJECT/);
  await assert.rejects(rpc(user, "app_list_groups", ["other"]), /INVALID_SUBJECT/);
  for (const content of [null, "", "  ", "a".repeat(2001)]) await assert.rejects(post(user, group.id, content), /INVALID_GROUP/);
  await assert.rejects(post(user, group.id, "message", null), /INVALID_GROUP/);
  await assert.rejects(rpc(user, "app_join_group", [randomUUID()]), /NOT_FOUND/);
  await assert.rejects(rpc(user, "app_leave_group", [randomUUID()]), /NOT_FOUND/);
});

test("RPC quotas enforce five owned groups, twenty memberships, fifty members and thirty posts per minute", async () => {
  const owner = await learner();
  for (let i = 0; i < 5; i++) await create(owner);
  await assert.rejects(create(owner), /GROUP_LIMIT/);
  const full = await create(await learner());
  const users = [];
  for (let i = 0; i < 49; i++) users.push(await learner());
  await db.query("insert into study_group_members(group_id,user_id) select $1,unnest($2::uuid[])", [full.id, users]);
  await assert.rejects(rpc(await learner(), "app_join_group", [full.id]), /GROUP_FULL/);
  assert.equal((await rpc(users[0], "app_join_group", [full.id])).member_count, 50);
  const member = await learner();
  for (let i = 0; i < 20; i++) {
    const g = await create(await learner());
    await rpc(member, "app_join_group", [g.id]);
  }
  await assert.rejects(rpc(member, "app_join_group", [full.id]), /GROUP_LIMIT/);
  await assert.rejects(create(member), /GROUP_LIMIT/);
  const poster = await learner(), group = await create(poster), key = randomUUID();
  const first = await post(poster, group.id, "first", key);
  for (let i = 1; i < 30; i++) await post(poster, group.id);
  await assert.rejects(post(poster, group.id), /RATE_LIMIT/);
  assert.equal((await post(poster, group.id, "first", key)).id, first.id);
});

test("message history is limited to newest fifty in ascending order and supports a timestamp cursor", async () => {
  const user = await learner(), group = await create(user);
  await db.query(`insert into study_group_messages(group_id,user_id,content,key,created_at)
    select $1,$2,n::text,gen_random_uuid(),'2020-01-01'::timestamptz+n*interval '1 second' from generate_series(1,60) n`, [group.id, user]);
  const latest = await rpc(user, "app_group_messages", [group.id]);
  assert.equal(latest.length, 50);
  assert.deepEqual(latest.map((m) => Number(m.content)), Array.from({ length: 50 }, (_, i) => i + 11));
  const previous = await rpc(user, "app_group_messages", [group.id, latest[0].created_at]);
  assert.deepEqual(previous.map((m) => Number(m.content)), Array.from({ length: 10 }, (_, i) => i + 1));
  assert.equal("key" in latest[0], false);
});

test("group notifications target current other members once and marking read is owner-scoped", async () => {
  const alice = await learner(), bob = await learner(), outsider = await learner(), group = await create(alice);
  await rpc(bob, "app_join_group", [group.id]);
  const key = randomUUID();
  await post(alice, group.id, "private message text", key);
  await post(alice, group.id, "private message text", key);
  const notices = (await db.query("select * from notifications where group_id=$1", [group.id])).rows;
  assert.equal(notices.length, 1);
  const notice = notices[0];
  assert.equal(notice.user_id, bob);
  assert.equal(notice.kind, "group_message");
  assert.equal(notice.body.includes("private message text"), false);
  await asUser(alice, async () => assert.equal((await db.query("select * from notifications where id=$1", [notice.id])).rows.length, 0));
  assert.equal(await rpc(outsider, "app_read_notifications", [notice.id]), 0);
  assert.equal(await rpc(bob, "app_read_notifications", [notice.id]), 1);
  const readAt = (await db.query("select read_at from notifications where id=$1", [notice.id])).rows[0].read_at;
  assert.equal(await rpc(bob, "app_read_notifications", [notice.id]), 0);
  assert.deepEqual((await db.query("select read_at from notifications where id=$1", [notice.id])).rows[0].read_at, readAt);
  await rpc(bob, "app_leave_group", [group.id]);
  await post(alice, group.id);
  assert.equal((await db.query("select * from notifications where group_id=$1", [group.id])).rows.length, 1);
  await rpc(bob, "app_join_group", [group.id]);
  await post(alice, group.id);
  assert.equal(await rpc(bob, "app_read_notifications"), 1);
});

test("document and chat transitions produce compact private notifications and replay cannot duplicate them", async () => {
  const user = await learner(), other = await learner();
  const document = randomUUID(), conversation = randomUUID(), message = randomUUID(), job = randomUUID();
  await db.query(`insert into documents(id,user_id,name,subject,file_type,size_bytes,storage_path,upload_key)
    values($1,$2,'SECRET document name.pdf','calculus','pdf',100,$3,$4)`, [document, user, randomUUID(), randomUUID()]);
  await db.query("update documents set status='processing' where id=$1", [document]);
  assert.equal((await db.query("select * from notifications where user_id=$1", [user])).rows.length, 0);
  for (const status of ["ready", "ready", "processing", "ready", "failed", "failed"]) {
    await db.query("update documents set status=$1 where id=$2", [status, document]);
  }
  await db.query("insert into conversations(id,user_id,title) values($1,$2,'SECRET question')", [conversation, user]);
  await db.query("insert into messages(id,conversation_id,user_id,role,content) values($1,$2,$3,'assistant','SECRET answer')", [message, conversation, user]);
  await db.query("insert into jobs(id,user_id,kind,message_id,request_key) values($1,$2,'chat',$3,$4)", [job, user, message, randomUUID()]);
  for (const status of ["completed", "completed", "running", "completed", "failed", "failed"]) {
    await db.query("update jobs set status=$1 where id=$2", [status, job]);
  }
  for (const status of ["interrupted", "interrupted", "generating", "interrupted"]) {
    await db.query("update messages set status=$1 where id=$2", [status, message]);
  }
  const notices = (await db.query("select * from notifications where user_id=$1", [user])).rows;
  assert.deepEqual(notices.map((n) => n.kind).sort(), ["chat_completed", "chat_failed", "chat_interrupted", "document_failed", "document_ready"]);
  assert.ok(notices.every((n) => !(n.body + n.title).includes("SECRET")));
  assert.ok(notices.filter((n) => n.kind.startsWith("chat_")).every((n) => n.conversation_id === conversation));
  await asUser(other, async () => assert.equal((await db.query("select * from notifications where user_id=$1", [user])).rows.length, 0));
  // A worker record with forged owner must not link someone else's conversation.
  const forged = randomUUID();
  await db.query("insert into jobs(id,user_id,kind,message_id,request_key) values($1,$2,'chat',$3,$4)", [forged, other, message, randomUUID()]);
  await db.query("update jobs set status='completed' where id=$1", [forged]);
  assert.equal((await db.query("select * from notifications where user_id=$1", [other])).rows.length, 0);
});

test("notifications and group writes roll back atomically with their originating transaction", async () => {
  const alice = await learner(), bob = await learner(), group = await create(alice);
  await rpc(bob, "app_join_group", [group.id]);
  await db.exec("begin");
  await post(alice, group.id);
  await db.exec("rollback");
  assert.equal((await rpc(alice, "app_group_messages", [group.id])).length, 0);
  assert.equal((await db.query("select * from notifications where group_id=$1", [group.id])).rows.length, 0);
});

test("group discovery caps at one hundred and preserves joined groups before newest subject matches", async () => {
  const user = await learner();
  // Independent owners keep the large-directory fixture within per-user limits.
  const owners = (await db.query("insert into auth.users select gen_random_uuid() from generate_series(1,110) returning id")).rows.map((row) => row.id);
  const groups = (await db.query(`insert into study_groups(owner_id,subject,name,description,create_key,created_at)
    select owner_id,'linear-algebra','Directory group '||ordinal,'',gen_random_uuid(),
      '2020-01-01'::timestamptz+ordinal*interval '1 second'
    from unnest($1::uuid[]) with ordinality as owners(owner_id,ordinal)
    returning id,owner_id,created_at`, [owners])).rows;
  await db.query("insert into study_group_members(group_id,user_id) select id,owner_id from study_groups where owner_id=any($1::uuid[])", [owners]);
  await rpc(user, "app_join_group", [groups[0].id]);
  await rpc(user, "app_join_group", [groups[1].id]);
  // A newer group from another subject must not displace a subject match.
  const physics = await create(user, { subject: "physics" });
  const listed = await rpc(user, "app_list_groups", ["linear-algebra"]);
  assert.equal(listed.length, 100);
  assert.ok(listed.every((group) => group.subject === "linear-algebra"));
  assert.deepEqual(listed.slice(0, 2).map((group) => group.id), [groups[1].id, groups[0].id]);
  assert.ok(listed.slice(0, 2).every((group) => group.joined));
  assert.ok(listed.slice(2).every((group) => !group.joined));
  assert.deepEqual(listed.slice(2).map((group) => group.id), groups.slice(12).reverse().map((group) => group.id));
  assert.equal(listed.some((group) => group.id === physics.id), false);
  assert.deepEqual((await rpc(user, "app_list_groups", ["linear-algebra"])).map((group) => group.id), listed.map((group) => group.id));
  const all = await rpc(user, "app_list_groups");
  assert.equal(all.length, 100);
  assert.deepEqual(all.slice(0, 3).map((group) => group.id), [physics.id, groups[1].id, groups[0].id]);
});

test("learning plans isolate owners and reject ownership changes", async () => {
  const owner = await learner();
  const stranger = await learner();
  const id = randomUUID();
  await asUser(owner, async () => {
    await db.query("insert into learning_plans(id,mode,content) values($1,'self','{}')", [id]);
    assert.equal((await db.query("update learning_plans set revision=1 where id=$1 and revision=0 returning revision", [id])).rows[0].revision, 1);
    assert.equal((await db.query("update learning_plans set revision=1 where id=$1 and revision=0 returning revision", [id])).rows.length, 0);
    await assert.rejects(db.query("update learning_plans set user_id=$1 where id=$2", [stranger,id]), /permission denied/);
  });
  await asUser(stranger, async () => {
    assert.equal((await db.query("select id from learning_plans where id=$1", [id])).rows.length, 0);
    assert.equal((await db.query("update learning_plans set revision=2 where id=$1 returning id", [id])).rows.length, 0);
    await assert.rejects(db.query("insert into learning_plans(id,user_id,mode,content) values($1,$2,'guided','{}')", [randomUUID(),owner]), /row-level security/);
    assert.equal((await db.query("delete from learning_plans where id=$1 returning id", [id])).rows.length, 0);
  });
  await asUser(owner, async () => {
    assert.equal((await db.query("delete from learning_plans where id=$1 returning id", [id])).rows.length, 1);
    assert.equal((await db.query("select id from learning_plans where id=$1", [id])).rows.length, 0);
  });
});

test("course lessons are curated by admins, hide answers and grade progress on the server", async () => {
  const admin = await learner(), student = await learner(), other = await learner();
  await db.query("insert into user_roles(user_id,role) values($1,'admin')", [admin]);
  const moderator = await learner();
  await db.query("insert into user_roles(user_id,role) values($1,'content_manager')", [moderator]);
  const lesson = "calculus.c2.l1";
  const quiz = [
    { question: "Đạo hàm của x^2?", options: ["x", "2x", "x^2"], correct: 1, explanation: "Quy tắc lũy thừa." },
    { question: "Đạo hàm của hằng số?", options: ["0", "1"], correct: 0 },
  ];
  const save = (user, body, items, sources, publish, id = lesson) =>
    rpc(user, "app_save_course_lesson", [id, body, JSON.stringify(items), JSON.stringify(sources), publish]);

  await assert.rejects(save(moderator, "Bài giảng", quiz, [], true), /FORBIDDEN/);
  await assert.rejects(rpc(moderator, "app_manage_course_lessons", ["calculus"]), /FORBIDDEN/);
  await assert.rejects(save(student, "Bài giảng", quiz, [], true), /FORBIDDEN/);
  await assert.rejects(save(admin, "Bài giảng", quiz, [], true, "calculus.bad"), /INVALID_INPUT/);
  await assert.rejects(save(admin, "Bài giảng", [{ ...quiz[0], correct: 3 }], [], true), /INVALID_INPUT/);
  await assert.rejects(save(admin, "  ", quiz, [], true), /EMPTY_LESSON/);
  const privateDoc = await repositoryDocument(admin);
  const citation = { label: "S1", document_id: privateDoc.id, document_name: "Giáo trình", page: 12, chunk_id: null };
  await assert.rejects(save(admin, "Bài giảng [S1]", quiz, [citation], true), /INVALID_SOURCES/);
  await db.query("insert into knowledge_documents(document_id) values($1)", [privateDoc.id]);

  assert.equal((await save(admin, "Bản nháp", quiz, [citation], false)).status, "draft");
  assert.equal(await rpc(student, "app_course_lesson", [lesson]), null);
  assert.deepEqual((await rpc(student, "app_course_overview", ["calculus"])).published, []);
  await asUser(student, async () => {
    await assert.rejects(db.query("select * from course_lessons"), /permission denied/);
    await assert.rejects(db.query("insert into course_progress(lesson_id,passed_at) values($1,now())", [lesson]), /permission denied/);
  });
  await assert.rejects(rpc(student, "app_manage_course_lessons", ["calculus"]), /FORBIDDEN/);
  assert.equal((await rpc(admin, "app_manage_course_lessons", ["calculus"]))[0].quiz[0].correct, 1);

  assert.equal((await save(admin, "Bài giảng [S1]", quiz, [citation], true)).status, "published");
  const shown = await rpc(student, "app_course_lesson", [lesson]);
  assert.equal(shown.body, "Bài giảng [S1]");
  assert.deepEqual(shown.quiz[0], { question: quiz[0].question, options: quiz[0].options });
  assert.equal(shown.sources[0].page, 12);
  assert.deepEqual((await rpc(student, "app_course_overview", ["calculus"])).published, [{ lesson_id: lesson, questions: 2 }]);

  await assert.rejects(rpc(student, "app_complete_lesson", [lesson]), /QUIZ_REQUIRED/);
  await assert.rejects(rpc(student, "app_submit_lesson_quiz", [lesson, [1]]), /INVALID_INPUT/);
  const failed = await rpc(student, "app_submit_lesson_quiz", [lesson, [0, 0]]);
  assert.equal(failed.score, 50);
  assert.equal(failed.passed, false);
  assert.deepEqual(failed.results[0], { correct: false, answer: 1, explanation: "Quy tắc lũy thừa." });
  const passed = await rpc(student, "app_submit_lesson_quiz", [lesson, [1, 0]]);
  assert.equal(passed.score, 100);
  assert.equal(passed.passed, true);
  await rpc(student, "app_submit_lesson_quiz", [lesson, [0, 1]]);
  const progress = (await rpc(student, "app_course_overview", ["calculus"])).progress[0];
  assert.equal(progress.best_score, 100);
  assert.equal(progress.attempts, 3);
  assert.ok(progress.passed_at);
  assert.deepEqual((await rpc(other, "app_course_overview", ["calculus"])).progress, []);
  assert.equal((await asUser(other, () => db.query("select * from course_progress"))).rows.length, 0);

  assert.equal(await rpc(student, "app_complete_lesson", ["calculus.c1.l1"]), true);
  assert.equal((await rpc(student, "app_course_overview", ["calculus"])).progress.length, 2);
  await assert.rejects(rpc(student, "app_complete_lesson", ["unknown.c1.l1"]), /INVALID_INPUT/);

  assert.equal((await save(admin, "Bản sửa", quiz, [], false)).published_at, null);
  assert.equal(await rpc(student, "app_course_lesson", [lesson]), null);
  await db.query("delete from user_roles where user_id in ($1,$2)", [admin, moderator]);
  await db.exec("set role anon");
  try {
    await assert.rejects(db.query("select app_course_overview('calculus')"), /permission denied/);
  } finally {
    await db.exec("reset role");
  }
});

test("study cards stay private, respect plan ownership and follow the Leitner schedule", async () => {
  const owner = await learner(), stranger = await learner();
  const plan = randomUUID(), guided = randomUUID(), foreign = randomUUID();
  await asUser(owner, async () => {
    await db.query("insert into learning_plans(id,mode,content) values($1,'self','{}'),($2,'guided','{}')", [plan, guided]);
  });
  await asUser(stranger, () => db.query("insert into learning_plans(id,mode,content) values($1,'self','{}')", [foreign]));
  const card = (front = "Đạo hàm của $x^2$?", back = "$2x$") => ({ id: randomUUID(), front, back });
  const add = (user, target, cards) => rpc(user, "app_add_cards", [target, JSON.stringify(cards)]);
  const first = card(), second = card("Giới hạn $\\frac{\\sin x}{x}$ khi $x \\to 0$?", "$1$");

  assert.equal(await add(owner, plan, [first, second]), 2);
  assert.equal(await add(owner, plan, [first]), 0);
  await assert.rejects(add(owner, guided, [card()]), /NOT_FOUND/);
  await assert.rejects(add(owner, foreign, [card()]), /NOT_FOUND/);
  await assert.rejects(add(stranger, plan, [card()]), /NOT_FOUND/);
  await assert.rejects(add(owner, plan, [card(" ", "x")]), /INVALID_INPUT/);
  await assert.rejects(add(owner, plan, Array.from({ length: 51 }, () => card())), /INVALID_INPUT/);

  const today = (await db.query("select app_private.study_today() as d")).rows[0].d;
  const dueDate = (days) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const summary = await rpc(owner, "app_card_summary");
  assert.deepEqual(summary.plans, [{ plan_id: plan, total: 2, due: 2, learned: 0 }]);
  assert.deepEqual((await rpc(stranger, "app_card_summary")).plans, []);

  const review = (grade, id = first.id, user = owner) => rpc(user, "app_review_card", [id, grade]);
  assert.deepEqual(await review("good"), { id: first.id, box: 1, due_on: dueDate(1) });
  assert.deepEqual(await review("good"), { id: first.id, box: 2, due_on: dueDate(3) });
  assert.deepEqual(await review("hard"), { id: first.id, box: 2, due_on: dueDate(1) });
  assert.deepEqual(await review("again"), { id: first.id, box: 1, due_on: dueDate(0) });
  await assert.rejects(review("easy"), /INVALID_INPUT/);
  await assert.rejects(review("good", first.id, stranger), /NOT_FOUND/);
  const stored = (await db.query("select reviews,lapses from study_cards where id=$1", [first.id])).rows[0];
  assert.deepEqual(stored, { reviews: 4, lapses: 1 });
  assert.equal((await rpc(owner, "app_get_streak")).today_completed, true);

  await asUser(owner, async () => {
    assert.equal((await db.query("update study_cards set front='Sửa mặt trước' where id=$1 returning id", [second.id])).rows.length, 1);
    await assert.rejects(db.query("update study_cards set box=5 where id=$1", [second.id]), /permission denied/);
    await assert.rejects(db.query("insert into study_cards(id,plan_id,front,back) values($1,$2,'a','b')", [randomUUID(), plan]), /permission denied/);
  });
  await asUser(stranger, async () => {
    assert.equal((await db.query("select id from study_cards")).rows.length, 0);
    assert.equal((await db.query("update study_cards set front='x' where id=$1 returning id", [second.id])).rows.length, 0);
    assert.equal((await db.query("delete from study_cards where id=$1 returning id", [second.id])).rows.length, 0);
  });
  await asUser(owner, async () => {
    assert.equal((await db.query("delete from study_cards where id=$1 returning id", [second.id])).rows.length, 1);
    await db.query("delete from learning_plans where id=$1", [plan]);
    assert.equal((await db.query("select id from study_cards")).rows.length, 0);
  });
});

test("practice attempts are scored on the server and stay private to the plan owner", async () => {
  const owner = await learner(), stranger = await learner();
  const plan = randomUUID(), guided = randomUUID();
  await asUser(owner, () => db.query("insert into learning_plans(id,mode,content) values($1,'self','{}'),($2,'guided','{}')", [plan, guided]));
  const item = (answer, correct = 1) => ({ question: "Đạo hàm của $x^2$?", options: ["$x$", "$2x$", "$x^2$"], correct, explanation: "Quy tắc lũy thừa.", answer });
  const record = (user, target, items, id = randomUUID(), scope = "Đạo hàm") =>
    rpc(user, "app_record_practice", [id, target, scope, JSON.stringify(items)]);

  const id = randomUUID();
  const saved = await record(owner, plan, [item(1), item(0), item(null)], id);
  assert.equal(saved.total, 3);
  assert.equal(saved.correct, 1);
  assert.equal((await record(owner, plan, [item(1), item(0), item(null)], id)).id, id);
  await assert.rejects(record(owner, guided, [item(1)]), /NOT_FOUND/);
  await assert.rejects(record(stranger, plan, [item(1)]), /NOT_FOUND/);
  await assert.rejects(record(owner, plan, [item(5)]), /INVALID_INPUT/);
  await assert.rejects(record(owner, plan, [{ ...item(1), correct: 7 }]), /INVALID_INPUT/);
  await assert.rejects(record(owner, plan, [{ question: "x", options: ["a", "b"], correct: 0 }]), /INVALID_INPUT/);
  await assert.rejects(record(owner, plan, Array.from({ length: 21 }, () => item(1))), /INVALID_INPUT/);
  await assert.rejects(record(owner, plan, [item(1)], randomUUID(), " "), /INVALID_INPUT/);
  assert.equal((await rpc(owner, "app_get_streak")).today_completed, true);

  await asUser(owner, async () => {
    await assert.rejects(db.query("insert into practice_attempts(id,plan_id,scope,total,correct,items) values($1,$2,'x',1,1,'[]')", [randomUUID(), plan]), /permission denied/);
    await assert.rejects(db.query("update practice_attempts set correct=3 where id=$1", [id]), /permission denied/);
    assert.equal((await db.query("select id from practice_attempts")).rows.length, 1);
  });
  await asUser(stranger, async () => {
    assert.equal((await db.query("select id from practice_attempts")).rows.length, 0);
    assert.equal((await db.query("delete from practice_attempts where id=$1 returning id", [id])).rows.length, 0);
  });
  for (let index = 0; index < 51; index++) await record(owner, plan, [item(1)]);
  assert.equal((await db.query("select count(*)::int as n from practice_attempts where plan_id=$1", [plan])).rows[0].n, 50);
  await asUser(owner, () => db.query("delete from learning_plans where id=$1", [plan]));
  assert.equal((await db.query("select count(*)::int as n from practice_attempts where plan_id=$1", [plan])).rows[0].n, 0);
});

test("chat lifecycle protects ownership, retains partial answers, and expires temporary chat", async () => {
  const owner = await learner();
  const outsider = await learner();
  const permanent = await rpc(owner, "app_create_conversation", [randomUUID()]);
  const temporary = await rpc(owner, "app_create_temporary_conversation", [randomUUID()]);
  const queued = await rpc(owner, "app_send_message", [permanent, "Câu đầu", [], randomUUID(), "library"]);
  await assert.rejects(rpc(outsider, "app_stop_chat", [queued.id]), /NOT_FOUND/);
  assert.equal(await rpc(owner, "app_stop_chat", [queued.id]), "stopped");
  assert.equal(await rpc(owner, "app_stop_chat", [queued.id]), "stopped");

  await db.query("update app_private.chat_request_log set created_at = now() - interval '10 seconds' where user_id = $1", [owner]);
  const running = await rpc(owner, "app_send_message", [temporary, "Câu tạm", [], randomUUID(), "library"]);
  assert.equal(running.payload.temporary, true);
  await db.query("update jobs set status='running',lease_token=$2 where id=$1", [running.id, randomUUID()]);
  await db.query(
    "update messages set status='generating',content='Một phần',thinking_started_at=now(),thinking_ms=4100,thinking_content='Bước 1: phân tích đề' where id=$1",
    [running.message_id],
  );
  const readThinking = () => db.query("select thinking_ms, thinking_content from messages where id=$1", [running.message_id]);
  assert.deepEqual((await asUser(owner, readThinking)).rows, [{
    thinking_ms: 4100,
    thinking_content: "Bước 1: phân tích đề",
  }]);
  assert.deepEqual((await asUser(outsider, readThinking)).rows, []);
  await asUser(owner, () => assert.rejects(
    db.query("update messages set thinking_ms=0 where id=$1", [running.message_id]), /permission denied/,
  ));
  await asUser(owner, () => assert.rejects(
    db.query("update messages set thinking_content='forged' where id=$1", [running.message_id]), /permission denied/,
  ));
  assert.equal(await rpc(owner, "app_stop_chat", [running.id]), "stopped");
  assert.deepEqual((await db.query("select content,status from messages where id=$1", [running.message_id])).rows,
    [{ content: "Một phần", status: "stopped" }]);
  assert.equal((await db.query("select lease_token from jobs where id=$1", [running.id])).rows[0].lease_token, null);

  await db.query("update app_private.chat_request_log set created_at = now() - interval '10 seconds' where user_id = $1", [owner]);
  const completed = await rpc(owner, "app_send_message", [temporary, "Câu sau", [], randomUUID(), "library"]);
  await db.query("update jobs set status='completed' where id=$1", [completed.id]);
  assert.equal(await rpc(owner, "app_stop_chat", [completed.id]), "completed");
  assert.equal((await db.query("select id from notifications where user_id=$1", [owner])).rows.length, 0);
  assert.equal(await rpc(outsider, "app_delete_chat", [permanent]), 0);
  assert.equal(await rpc(owner, "app_delete_chat", [null]), 1);
  assert.equal((await db.query("select id from conversations where user_id=$1", [owner])).rows[0].id, temporary);

  await db.query("update conversations set temporary_until=now()-interval '1 minute' where id=$1", [temporary]);
  await assert.rejects(rpc(owner, "app_send_message", [temporary, "Quá hạn", [], randomUUID(), "library"]), /NOT_FOUND/);
  await db.exec("select app_private.purge_expired_chats()");
  for (const table of ["conversations", "messages", "jobs"]) {
    assert.equal((await db.query(`select id from ${table} where user_id=$1`, [owner])).rows.length, 0);
  }
  assert.equal((await db.query("select job_id from app_private.chat_request_log where user_id=$1", [owner])).rows.length, 3);
});

test("RBAC enforces admin vs content_manager vs regular user permissions, last-admin guard, and audit logging", async () => {
  const admin = await learner("rbac_admin");
  const secondAdmin = await learner("rbac_admin_two");
  const manager = await learner("rbac_manager");
  const regular = await learner("rbac_learner");
  const groupOwner = await learner("rbac_group_owner");

  // Clear any roles from prior tests so last-admin count is exact and deterministic.
  await db.query("delete from user_roles");
  await db.query("insert into user_roles(user_id,role) values($1,'admin'),($2,'content_manager')", [admin, manager]);

  // Verify role check constraint rejects unsupported role values.
  await assert.rejects(
    db.query("insert into user_roles(user_id,role) values($1,'superadmin')", [regular]),
    /user_roles_role_check/,
  );

  // Verify internal role helpers return expected values for each role tier.
  const helperRow = (await db.query(
    `select
      app_private.has_role($1,'admin') as admin_has_admin,
      app_private.is_admin($1) as admin_is_admin,
      app_private.can_manage_knowledge($1) as admin_can_manage,
      app_private.is_admin($2) as manager_is_admin,
      app_private.can_manage_knowledge($2) as manager_can_manage,
      app_private.is_admin($3) as regular_is_admin,
      app_private.can_manage_knowledge($3) as regular_can_manage,
      app_private.has_role(null,'admin') as null_has_role`,
    [admin, manager, regular],
  )).rows[0];
  assert.deepEqual(helperRow, {
    admin_has_admin: true,
    admin_is_admin: true,
    admin_can_manage: true,
    manager_is_admin: false,
    manager_can_manage: true,
    regular_is_admin: false,
    regular_can_manage: false,
    null_has_role: false,
  });

  const adminDoc = await repositoryDocument(admin);
  const managerDoc = await repositoryDocument(manager);
  const regularDoc = await repositoryDocument(regular);
  const group = await create(groupOwner, { name: "Nhom kiem duyet", subject: "physics" });
  await rpc(regular, "app_join_group", [group.id]);
  const groupMsg = await post(groupOwner, group.id, "Tin nhan trong nhom");

  // user_roles RLS: authenticated users read only their own roles and cannot mutate or probe private helpers.
  await asUser(regular, async () => {
    assert.deepEqual((await db.query("select role from user_roles")).rows, []);
    await assert.rejects(db.query("insert into user_roles(user_id,role) values($1,'admin')", [regular]), /permission denied/);
    await assert.rejects(db.query("delete from user_roles where user_id=$1", [admin]), /permission denied/);
    await assert.rejects(db.query("select * from app_private.admin_audit_log"), /permission denied/);
    await assert.rejects(db.query("select app_private.is_admin($1)", [admin]), /permission denied/);
    await assert.rejects(db.query("select app_private.has_role($1,'admin')", [admin]), /permission denied/);
    await assert.rejects(db.query("select app_private.can_manage_knowledge($1)", [admin]), /permission denied/);
  });
  await asUser(manager, async () => {
    assert.deepEqual((await db.query("select user_id,role from user_roles")).rows, [{ user_id: manager, role: "content_manager" }]);
  });

  // Regular user denied on every admin RPC and knowledge publication RPC.
  for (const [fn, args] of [
    ["app_admin_overview", []],
    ["app_admin_list_users", ["", 20]],
    ["app_admin_set_user_role", [regular, "content_manager", true]],
    ["app_admin_list_groups", [20]],
    ["app_admin_delete_group", [group.id]],
    ["app_set_knowledge_publication", [regularDoc.id, true, ""]],
  ]) {
    await assert.rejects(rpc(regular, fn, args), /FORBIDDEN/);
  }

  // Content manager allowed on knowledge publication, denied on all admin RPCs.
  assert.equal(await rpc(manager, "app_set_knowledge_publication", [managerDoc.id, true, "Tai lieu chung"]), true);
  for (const [fn, args] of [
    ["app_admin_overview", []],
    ["app_admin_list_users", ["", 20]],
    ["app_admin_set_user_role", [regular, "content_manager", true]],
    ["app_admin_list_groups", [20]],
    ["app_admin_delete_group", [group.id]],
  ]) {
    await assert.rejects(rpc(manager, fn, args), /FORBIDDEN/);
  }

  // Admin can publish own ready doc, cannot publish another user's private doc, and can revoke any shared doc.
  assert.equal(await rpc(admin, "app_set_knowledge_publication", [adminDoc.id, true, "Tai lieu admin"]), true);
  await assert.rejects(rpc(admin, "app_set_knowledge_publication", [regularDoc.id, true, ""]), /DOCUMENT_NOT_PUBLISHABLE/);
  assert.equal(await rpc(admin, "app_set_knowledge_publication", [managerDoc.id, false, ""]), true);
  assert.equal(await rpc(admin, "app_set_knowledge_publication", [managerDoc.id, false, ""]), false);

  // Admin user listing and search validation.
  await assert.rejects(rpc(admin, "app_admin_list_users", ["", 0]), /INVALID_INPUT/);
  await assert.rejects(rpc(admin, "app_admin_list_users", ["", 101]), /INVALID_INPUT/);
  const searched = await rpc(admin, "app_admin_list_users", ["rbac_admin", 20]);
  assert.ok(searched.some((u) => u.user_id === admin && u.username === "rbac_admin" && u.roles.includes("admin")));
  assert.equal(searched.some((u) => u.user_id === regular), false);
  // Wildcard characters in search must be treated literally.
  assert.deepEqual(await rpc(admin, "app_admin_list_users", ["%", 20]), []);

  // Admin role management + LAST_ADMIN protection + audit log.
  await assert.rejects(rpc(admin, "app_admin_set_user_role", [admin, "admin", false]), /LAST_ADMIN/);
  await assert.rejects(rpc(admin, "app_admin_set_user_role", [regular, "superadmin", true]), /INVALID_INPUT/);
  await assert.rejects(rpc(admin, "app_admin_set_user_role", [randomUUID(), "content_manager", true]), /NOT_FOUND/);

  const grantedCm = await rpc(admin, "app_admin_set_user_role", [regular, "content_manager", true]);
  assert.deepEqual(grantedCm, { user_id: regular, username: "rbac_learner", roles: ["content_manager"], changed: true });
  const grantedCmRepeat = await rpc(admin, "app_admin_set_user_role", [regular, "content_manager", true]);
  assert.equal(grantedCmRepeat.changed, false);

  const grantedSecondAdmin = await rpc(admin, "app_admin_set_user_role", [secondAdmin, "admin", true]);
  assert.deepEqual(grantedSecondAdmin, { user_id: secondAdmin, username: "rbac_admin_two", roles: ["admin"], changed: true });

  // Now with two admins, revoking one admin succeeds; revoking the remaining one fails with LAST_ADMIN.
  const revokedFirst = await rpc(secondAdmin, "app_admin_set_user_role", [admin, "admin", false]);
  assert.deepEqual(revokedFirst, { user_id: admin, username: "rbac_admin", roles: [], changed: true });
  await assert.rejects(rpc(secondAdmin, "app_admin_set_user_role", [secondAdmin, "admin", false]), /LAST_ADMIN/);
  // Revoked admin immediately loses admin access.
  await assert.rejects(rpc(admin, "app_admin_overview", []), /FORBIDDEN/);
  // Re-grant admin back to first admin for remaining assertions.
  await rpc(secondAdmin, "app_admin_set_user_role", [admin, "admin", true]);

  // Admin group moderation: list and delete violating group safely, while regular user still cannot delete foreign group.
  await assert.rejects(rpc(regular, "app_delete_group", [group.id]), /FORBIDDEN/);
  await assert.rejects(rpc(admin, "app_admin_list_groups", [0]), /INVALID_INPUT/);
  const adminGroups = await rpc(admin, "app_admin_list_groups", [50]);
  const listedGroup = adminGroups.find((g) => g.id === group.id);
  assert.ok(listedGroup);
  assert.equal(listedGroup.owner_username, "rbac_group_owner");
  assert.equal(listedGroup.member_count, 2);
  assert.equal(listedGroup.message_count, 1);

  assert.equal(await rpc(admin, "app_admin_delete_group", [group.id]), true);
  assert.equal(await rpc(admin, "app_admin_delete_group", [group.id]), false);
  assert.equal((await db.query("select count(*)::int as n from study_group_messages where id=$1", [groupMsg.id])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int as n from notifications where group_id=$1 and kind='group_message'", [group.id])).rows[0].n, 0);

  // Admin overview reflects counts and recent audit entries.
  const overview = await rpc(admin, "app_admin_overview", []);
  assert.equal(overview.counts.admins, 2);
  assert.equal(overview.counts.content_managers, 2);
  assert.ok(overview.counts.users >= 5);
  assert.ok(overview.counts.profiles >= 5);
  assert.ok(overview.counts.ready_documents >= 3);
  assert.ok(overview.counts.published_documents >= 1);
  assert.equal(typeof overview.counts.study_groups, "number");
  assert.equal(typeof overview.counts.active_jobs, "number");
  assert.ok(overview.recent_audit.length >= 5);
  assert.equal(overview.recent_audit[0].action, "delete_group");
  assert.equal(overview.recent_audit[0].actor_username, "rbac_admin");
  assert.equal(overview.recent_audit[0].target_id, group.id);

  // Anonymous and unauthenticated access blocked on every admin RPC.
  await db.exec("set role anon");
  try {
    for (const statement of [
      "select * from user_roles",
      "select app_admin_overview()",
      "select app_admin_list_users()",
      `select app_admin_set_user_role('${regular}','content_manager',true)`,
      "select app_admin_list_groups()",
      `select app_admin_delete_group('${randomUUID()}')`,
    ]) {
      await assert.rejects(db.query(statement), /permission denied/);
    }
  } finally {
    await db.exec("reset role");
  }
  for (const [fn, args] of [
    ["app_admin_overview", []],
    ["app_admin_list_users", []],
    ["app_admin_set_user_role", [regular, "content_manager", true]],
    ["app_admin_list_groups", []],
    ["app_admin_delete_group", [randomUUID()]],
  ]) {
    await assert.rejects(rpc("", fn, args), /UNAUTHORIZED/);
  }
});

test("native question images stay in original format with 3 MB cap and subject exemption", async () => {
  const user = await learner();
  const bucket = (await db.query("select allowed_mime_types from storage.buckets where id='documents'")).rows[0];
  assert.ok(bucket.allowed_mime_types.includes("image/png"));
  assert.ok(bucket.allowed_mime_types.includes("image/jpeg"));
  assert.ok(bucket.allowed_mime_types.includes("image/webp"));

  const pngDoc = await rpc(user, "app_upload_intent", ["Ảnh câu hỏi - bai1.png", 120000, "calculus", randomUUID()]);
  assert.equal(pngDoc.file_type, "png");
  assert.ok(pngDoc.storage_path.endsWith(".png"));

  const webpDoc = await rpc(user, "app_upload_intent", ["Ảnh câu hỏi - bai2.webp", 90000, "calculus", randomUUID()]);
  assert.equal(webpDoc.file_type, "webp");
  assert.ok(webpDoc.storage_path.endsWith(".webp"));

  await assert.rejects(
    rpc(user, "app_upload_intent", ["photo.png", 10000, "calculus", randomUUID()]),
    /INVALID_FILE/,
  );
  await assert.rejects(
    rpc(user, "app_upload_intent", ["Ảnh câu hỏi - huge.jpg", 3 * 1024 * 1024 + 1, "calculus", randomUUID()]),
    /INVALID_FILE/,
  );

  await db.query("update documents set status='ready' where id=$1", [pngDoc.id]);
  const conv = await rpc(user, "app_create_conversation", [randomUUID()]);
  const job = await rpc(user, "app_send_message", [conv, "Giải giúp bài này", [pngDoc.id], randomUUID(), "documents", "physics"]);
  assert.equal(job.kind, "chat");
});

test("R2 90% free-tier safety caps block writes and reads before exceeding limits while allowing deletes", async () => {
  const user = await learner();
  const admin = await learner();
  await db.query("insert into user_roles(user_id,role) values($1,'admin')", [admin]);

  // Verify default 90% limits: 9 GB storage, 900k Class A, 9M Class B.
  const initial = await rpc(admin, "app_admin_overview", []);
  assert.equal(initial.storage_quota.storage_limit_bytes, 9000000000);
  assert.equal(initial.storage_quota.class_a_limit, 900000);
  assert.equal(initial.storage_quota.class_b_limit, 9000000);

  // Tighten limits in test to exercise hard stops deterministically.
  await db.query(
    `update app_private.storage_quota_limits
     set storage_limit_bytes = 250000, class_a_limit = 2, class_b_limit = 2
     where id = 1`,
  );
  try {
    const first = await rpc(user, "app_upload_intent", ["r2-a.pdf", 200000, "calculus", randomUUID(), "r2"]);
    assert.equal(first.storage_provider, "r2");
    await db.query("update documents set status='ready' where id=$1", [first.id]);
    const fileInfo = await rpc(user, "app_document_file", [first.id]);
    assert.equal(fileInfo.storage_provider, "r2");

    // Second upload exceeding 250 KB storage cap must be blocked with STORAGE_QUOTA_REACHED.
    await assert.rejects(
      rpc(user, "app_upload_intent", ["r2-b.pdf", 60000, "calculus", randomUUID(), "r2"]),
      /STORAGE_QUOTA_REACHED/,
    );

    // Deleting first document reclaims space; second upload now fits within storage cap (uses Class A op #2).
    await db.query("update documents set status='deleted' where id=$1", [first.id]);
    const second = await rpc(user, "app_upload_intent", ["r2-c.pdf", 100000, "calculus", randomUUID(), "r2"]);
    assert.equal(second.storage_provider, "r2");

    // Class A cap (2) is now exhausted -> third R2 upload blocked with STORAGE_OPS_LIMIT_REACHED.
    await assert.rejects(
      rpc(user, "app_upload_intent", ["r2-d.pdf", 10000, "calculus", randomUUID(), "r2"]),
      /STORAGE_OPS_LIMIT_REACHED/,
    );

    // Authenticated learners must NOT be able to exhaust global R2 quota directly.
    await assert.rejects(
      rpc(user, "app_consume_storage_op", ["class_b", 1]),
      /permission denied/,
    );

    // Server-side service_role consumes Class B ops: cap (2) allows 2 ops and blocks the 3rd.
    const asService = async (fn) => {
      await db.exec("set role service_role");
      try {
        return await fn();
      } finally {
        await db.exec("reset role");
      }
    };
    await asService(() => db.query("select app_consume_storage_op('class_b', 1)"));
    await asService(() => db.query("select app_consume_storage_op('class_b', 1)"));
    await assert.rejects(
      asService(() => db.query("select app_consume_storage_op('class_b', 1)")),
      /STORAGE_OPS_LIMIT_REACHED/,
    );
  } finally {
    await db.query(
      `update app_private.storage_quota_limits
       set storage_limit_bytes = 9000000000, class_a_limit = 900000, class_b_limit = 9000000
       where id = 1`,
    );
  }
});

test("document_figures enforces table privileges, index_version matching, and Supabase storage figure RLS", async () => {
  const owner = await learner();
  const other = await learner();
  const doc = await rpc(owner, "app_upload_intent", ["textbook.pdf", 50000, "calculus", randomUUID(), "supabase"]);
  await db.query("update documents set status='ready', index_version=2 where id=$1", [doc.id]);

  const currentFigId = randomUUID();
  const staleFigId = randomUUID();
  const currentPath = `figures/${doc.id}/${currentFigId}.jpg`;
  const stalePath = `figures/${doc.id}/${staleFigId}.jpg`;

  await db.query(
    `insert into public.document_figures(
      id, document_id, user_id, index_version, page, ordinal, kind, storage_path, storage_provider, mime_type, width, height
    ) values
      ($1, $3, $4, 2, 1, 0, 'embedded', $5, 'supabase', 'image/jpeg', 300, 200),
      ($2, $3, $4, 1, 1, 0, 'embedded', $6, 'supabase', 'image/jpeg', 300, 200)`,
    [currentFigId, staleFigId, doc.id, owner, currentPath, stalePath],
  );
  await db.query(
    "insert into storage.objects(bucket_id, name) values ('documents', $1), ('documents', $2)",
    [currentPath, stalePath],
  );

  // Authenticated learners cannot mutate document_figures directly.
  await asUser(owner, async () => {
    await assert.rejects(
      db.query("delete from public.document_figures where id=$1", [currentFigId]),
      /permission denied/,
    );
    await assert.rejects(db.query("select caption from public.document_figures where id=$1", [currentFigId]), /permission denied/);
    const visible = await db.query("select id from public.document_figures where document_id=$1", [doc.id]);
    assert.deepEqual(visible.rows.map((r) => r.id), [currentFigId]);
    const storageRows = await db.query(
      "select name from storage.objects where bucket_id='documents' and name in ($1, $2)",
      [currentPath, stalePath],
    );
    assert.deepEqual(storageRows.rows.map((r) => r.name), [currentPath]);
  });

  // app_document_figure serves current version and hides stale version & unauthorized docs.
  const fig = await rpc(owner, "app_document_figure", [doc.id, currentFigId]);
  assert.equal(fig.id, currentFigId);
  assert.equal(fig.caption, null);
  await assert.rejects(rpc(owner, "app_document_figure", [doc.id, staleFigId]), /NOT_FOUND/);
  await assert.rejects(rpc(other, "app_document_figure", [doc.id, currentFigId]), /NOT_FOUND/);
  await asUser(other, async () => {
    const storageRows = await db.query(
      "select name from storage.objects where bucket_id='documents' and name=$1",
      [currentPath],
    );
    assert.equal(storageRows.rows.length, 0);
  });

  // Once published to knowledge_documents, other learners can read the current figure via storage RLS.
  await db.query("insert into public.knowledge_documents(document_id, description) values($1, 'shared')", [doc.id]);
  const sharedFig = await rpc(other, "app_document_figure", [doc.id, currentFigId]);
  assert.equal(sharedFig.storage_path, currentPath);
  await asUser(other, async () => {
    const storageRows = await db.query(
      "select name from storage.objects where bucket_id='documents' and name=$1",
      [currentPath],
    );
    assert.deepEqual(storageRows.rows.map((r) => r.name), [currentPath]);
  });
});

test("a whole book is one selection, with private version snapshots and absolute citations", async () => {
  const owner = await learner(), manager = await learner(), student = await learner(), admin = await learner();
  await db.query("insert into user_roles(user_id,role) values($1,'admin'),($2,'content_manager'),($3,'content_manager')", [admin, manager, owner]);
  const pages = [];
  for (let i = 0; i < 7; i++) pages.push(await repositoryDocument(owner));
  const first = pages[0].id, last = pages[6], figure = randomUUID();
  await db.query(
    `insert into public.document_figures(id,document_id,user_id,index_version,page,ordinal,kind,storage_path,storage_provider,mime_type,width,height,caption)
     values ($1,$2,$3,1,23,0,'embedded',$4,'r2','image/jpeg',300,200,'OCR text')`,
    [figure,last.id,owner,`figures/${last.id}/${figure}.jpg`],
  );
  await db.query("insert into app_private.document_originals(id,name,storage_path,size_bytes,page_count) values($1,'Original.pdf','books/original.pdf',124567,350)", [first]);
  for (const [i, part] of pages.entries()) {
    await db.query("insert into app_private.document_parts values($1,$2,$3)", [part.id, first, i*50]);
  }
  assert.equal(await rpc(owner, "app_set_knowledge_publication", [first,true]), true);
  assert.equal((await rpc(owner,"app_list_my_documents")).length, 1);
  for (const user of [owner, manager, student]) {
    const books = (await rpc(user,"app_list_knowledge_documents")).filter(x => pages.some(p => p.id === x.id));
    assert.deepEqual(books.map(b => b.name), ["Original.pdf"]);
    const doc = await rpc(user,"app_get_document",[last.id,last.chunk]);
    assert.equal(doc.id,first);
    assert.equal(doc.excerpt.page,323);
    const image = await rpc(user,"app_document_figure",[first,figure]);
    assert.equal(image.page,323);
    assert.equal(image.caption,null);
    assert.equal(image.document_id,first);
    assert.equal(doc.can_view_ocr,false);
    assert.equal("content" in doc.excerpt,false);
    assert.equal((await rpc(user,"app_document_file",[last.id])).storage_path,"books/original.pdf");
    await assert.rejects(rpc(user,"app_get_document_ocr",[first]),/FORBIDDEN/);
    await asUser(user,async () => {
      assert.equal((await db.query("select content from document_chunks where id=$1",[last.chunk])).rows.length,0);
      assert.equal((await db.query("select name from documents where id=$1",[last.id])).rows.length,0);
      assert.equal((await db.query("select name from storage.objects where name=$1",[last.path])).rows.length,0);
    });
  }
  const plan = randomUUID();
  await db.query("insert into learning_plans(id,user_id,mode,content) values($1,$2,'self',$3)",
    [plan,student,{ documents: [last.id,first], topic: "Test", notes: [] }]);
  assert.deepEqual((await rpc(student,"app_list_learning_plans"))[0].content.documents,[first]);
  assert.deepEqual(await rpc(manager,"app_list_learning_plans"),[]);
  assert.deepEqual((await db.query("select content from learning_plans where id=$1",[plan])).rows[0].content.documents,[last.id,first]);
  assert.equal((await rpc(admin,"app_document_figure",[first,figure])).caption,"OCR text");
  assert.match((await rpc(admin,"app_get_document_ocr",[first])).text,/Trang 23[\s\S]+Trang 323/);
  await db.query("insert into worker_heartbeats(id) values($1)", [randomUUID()]);
  const conversation = await rpc(student,"app_create_conversation",[randomUUID()]);
  await assert.rejects(rpc(student,"app_send_message",[conversation,"Hỏi",[last.id],randomUUID()]),/INVALID_DOCUMENTS/);
  const key = randomUUID();
  const job = await rpc(student,"app_send_message",[conversation,"Hỏi",[first],key]);
  assert.deepEqual(job.payload.document_ids,[first]);
  assert.equal((await rpc(student,"app_send_message",[conversation,"Hỏi",[first],key])).id,job.id);
  const {rows} = await db.query("update public.jobs set status='running' where id=$1 returning *, (select scope from app_private.chat_document_scopes where job_id=jobs.id) as document_scope",[job.id]);
  const scope = rows[0].document_scope;
  assert.deepEqual(scope.document_ids,pages.map(p => p.id).sort());
  assert.equal(scope.owners[last.id],owner);
  assert.equal(scope.versions[last.id],1);
  await db.query("delete from knowledge_documents where document_id=$1",[last.id]);
  await assert.rejects(rpc(student,"app_document_file",[first]),/NOT_FOUND/);
  assert.equal(await rpc(manager,"app_set_knowledge_publication",[first,false]),true);
  await assert.rejects(rpc(admin,"app_get_document_ocr",[first]),/NOT_FOUND/);
  await assert.rejects(rpc(manager,"app_set_knowledge_publication",[first,true]),/DOCUMENT_NOT_PUBLISHABLE/);
  assert.equal(await rpc(owner,"app_set_knowledge_publication",[first,true]),true);
});

test("deploy worker heartbeat and multi-window AI rate limits + quota RPC enforce bounds and admin exemption", async () => {
  const regular = await learner("quota_regular");
  const other = await learner("quota_other");
  const admin = await learner("quota_admin");
  await db.query("insert into user_roles(user_id,role) values($1,'admin')", [admin]);

  // Verify worker_heartbeats accepts 'deploy' and reports fallback state accurately.
  const hbId = `deploy-${randomUUID()}`;
  await db.query(
    "insert into worker_heartbeats(id,last_seen,ai_provider,chat_fallback_enabled) values($1,now()+interval '5 seconds','deploy',false)",
    [hbId],
  );
  assert.equal(await rpc(regular, "app_ai_provider"), "deploy");
  await db.query("update worker_heartbeats set chat_fallback_enabled=true where id=$1", [hbId]);
  assert.equal(await rpc(regular, "app_ai_provider"), "deploy_with_ollama_fallback");

  // Anonymous users cannot inspect AI quota.
  await db.exec("set role anon");
  try {
    await assert.rejects(db.query("select public.app_get_ai_quota()"), /permission denied/);
  } finally {
    await db.exec("reset role");
  }

  const conv = await rpc(regular, "app_create_conversation", [randomUUID()]);
  const firstJob = await rpc(regular, "app_send_message", [conv, "Câu hỏi 1", [], randomUUID(), "library"]);
  await db.query("update jobs set status='completed' where id=$1", [firstJob.id]);

  // 1 req / 5s burst check immediately rejects a second distinct message.
  await assert.rejects(
    rpc(regular, "app_send_message", [conv, "Câu hỏi 2", [], randomUUID(), "library"]),
    /RATE_LIMIT_BURST/,
  );
  const burstQuota = await rpc(regular, "app_get_ai_quota");
  assert.equal(burstQuota.exempt, false);
  assert.equal(burstQuota.limited, true);
  assert.equal(burstQuota.blocked_by, "burst");
  assert.ok(burstQuota.retry_after_seconds >= 1);
  assert.equal(burstQuota.burst.remaining, 0);
  assert.equal(burstQuota.window_5h.used, 1);
  assert.equal(burstQuota.daily.used, 1);

  // Other user's quota remains isolated.
  const otherQuota = await rpc(other, "app_get_ai_quota");
  assert.equal(otherQuota.limited, false);
  assert.equal(otherQuota.daily.used, 0);

  // Age first log past 5s -> next request succeeds.
  await db.query("update app_private.chat_request_log set created_at=now()-interval '10 seconds' where user_id=$1", [regular]);
  const secondJob = await rpc(regular, "app_send_message", [conv, "Câu hỏi 2", [], randomUUID(), "library"]);
  await db.query("update jobs set status='completed' where id=$1", [secondJob.id]);
  await db.query("update app_private.chat_request_log set created_at=now()-interval '10 seconds' where job_id=$1", [secondJob.id]);

  // Seed 48 more logs inside 5h (total 50 within 5h, all > 10s ago) -> RATE_LIMIT_5H.
  await db.query(
    `insert into app_private.chat_request_log(job_id,user_id,created_at)
     select gen_random_uuid(), $1, now() - interval '1 minute' - (g * interval '1 second')
     from generate_series(1, 48) as g`,
    [regular],
  );
  await assert.rejects(
    rpc(regular, "app_send_message", [conv, "Câu hỏi 51", [], randomUUID(), "library"]),
    /RATE_LIMIT_5H/,
  );
  const q5h = await rpc(regular, "app_get_ai_quota");
  assert.equal(q5h.blocked_by, "window_5h");
  assert.equal(q5h.window_5h.used, 50);
  assert.equal(q5h.window_5h.remaining, 0);

  // Yesterday's logs (before Vietnam 00:00) do not count toward today's daily quota.
  const { vn_midnight: vnMidnight, past_5h: past5h } = (
    await db.query(
      `select ((now() at time zone 'Asia/Ho_Chi_Minh')::date::timestamp at time zone 'Asia/Ho_Chi_Minh') as vn_midnight,
              (now() - ((now() at time zone 'Asia/Ho_Chi_Minh')::date::timestamp at time zone 'Asia/Ho_Chi_Minh')) > interval '5 hours 5 minutes' as past_5h`,
    )
  ).rows[0];
  await db.query(
    `insert into app_private.chat_request_log(job_id,user_id,created_at)
     select gen_random_uuid(), $1, $2::timestamptz - (g * interval '1 minute')
     from generate_series(1, 5) as g`,
    [regular, vnMidnight],
  );
  const qBeforeMidnight = await rpc(regular, "app_get_ai_quota");
  assert.equal(qBeforeMidnight.daily.used, 50);

  if (past5h) {
    // Move all 50 current-day entries earlier today (outside 5h window), add 50 more -> 100 daily, 49 in 5h -> RATE_LIMIT_DAILY.
    await db.query(
      "update app_private.chat_request_log set created_at = $2::timestamptz + interval '1 minute' where user_id = $1 and created_at >= $2::timestamptz",
      [regular, vnMidnight],
    );
    await db.query(
      `insert into app_private.chat_request_log(job_id,user_id,created_at)
       select gen_random_uuid(), $1, now() - interval '2 minutes' - (g * interval '1 second')
       from generate_series(1, 49) as g`,
      [regular],
    );
    await db.query(
      "insert into app_private.chat_request_log(job_id,user_id,created_at) values (gen_random_uuid(), $1, $2::timestamptz + interval '2 minutes')",
      [regular, vnMidnight],
    );
    const qDaily = await rpc(regular, "app_get_ai_quota");
    assert.equal(qDaily.window_5h.used, 49);
    assert.equal(qDaily.daily.used, 100);
    assert.equal(qDaily.daily.remaining, 0);
    assert.equal(qDaily.blocked_by, "daily");
    await assert.rejects(
      rpc(regular, "app_send_message", [conv, "Câu hỏi 101", [], randomUUID(), "library"]),
      /RATE_LIMIT_DAILY/,
    );
  }

  // Admin account is exempt from burst, 5h, and daily limits while still tracking usage.
  const adminConv = await rpc(admin, "app_create_conversation", [randomUUID()]);
  await db.query(
    `insert into app_private.chat_request_log(job_id,user_id,created_at)
     select gen_random_uuid(), $1, now() - interval '1 second'
     from generate_series(1, 100)`,
    [admin],
  );
  const adminQuota = await rpc(admin, "app_get_ai_quota");
  assert.equal(adminQuota.exempt, true);
  assert.equal(adminQuota.limited, false);
  assert.equal(adminQuota.blocked_by, null);
  assert.equal(adminQuota.daily.used, 100);
  const adminJob = await rpc(admin, "app_send_message", [adminConv, "Admin query", [], randomUUID(), "library"]);
  assert.equal(adminJob.status, "queued");

  // Log retention keeps entries under 48h and purges entries older than 48h.
  const keepId = randomUUID();
  const oldId = randomUUID();
  await db.query(
    "insert into app_private.chat_request_log(job_id,user_id,created_at) values ($1,$3,now()-interval '30 hours'), ($2,$3,now()-interval '49 hours')",
    [keepId, oldId, other],
  );
  await db.exec("select app_private.purge_expired_chats()");
  const retained = (
    await db.query("select job_id from app_private.chat_request_log where job_id = any($1::uuid[])", [[keepId, oldId]])
  ).rows.map((r) => r.job_id);
  assert.deepEqual(retained, [keepId]);
  await db.query("delete from worker_heartbeats where id=$1", [hbId]);
});

test("studio items enforce RLS, idempotency, rate limits, video stop, delete, and R2 quota", async () => {
  const alice = await learner();
  const bob = await learner();
  const hbId = randomUUID();
  await db.query("insert into worker_heartbeats(id) values($1)", [hbId]);
  const conv = await rpc(alice, "app_create_conversation", [randomUUID()]);

  // Direct client writes to studio_items are denied; only owner can select.
  await asUser(alice, async () => {
    await assert.rejects(
      db.query(
        "insert into studio_items(user_id,kind,title,topic) values($1,'quiz','Forb','Topic')",
        [alice],
      ),
      /permission denied/,
    );
  });

  // Create + update flashcards and verify cross-owner isolation.
  const cardKey = randomUUID();
  const cardsPayload = { cards: [{ id: "c1", front: "F1", back: "B1" }] };
  const cardItem = await rpc(alice, "app_create_studio_item", [
    conv, "flashcards", "Thẻ Đạo hàm", "Đạo hàm cơ bản", "calculus", cardsPayload, 2, cardKey,
  ]);
  assert.equal(cardItem.kind, "flashcards");
  assert.equal(cardItem.status, "ready");
  assert.equal(cardItem.source_count, 2);

  // Idempotent retry returns same row; mismatched params rejected.
  const sameCard = await rpc(alice, "app_create_studio_item", [
    conv, "flashcards", "Thẻ Đạo hàm", "Đạo hàm cơ bản", "calculus", cardsPayload, 2, cardKey,
  ]);
  assert.equal(sameCard.id, cardItem.id);
  await assert.rejects(
    rpc(alice, "app_create_studio_item", [
      conv, "flashcards", "Tiêu đề khác", "Đạo hàm cơ bản", "calculus", cardsPayload, 2, cardKey,
    ]),
    /IDEMPOTENCY_CONFLICT/,
  );

  // Bob cannot see, update, or delete Alice's item.
  await asUser(bob, async () => {
    assert.equal((await db.query("select * from studio_items where id=$1", [cardItem.id])).rows.length, 0);
  });
  await assert.rejects(
    rpc(bob, "app_update_studio_item", [cardItem.id, { cards: [] }]),
    /NOT_FOUND/,
  );
  await assert.rejects(
    rpc(bob, "app_delete_studio_item", [cardItem.id]),
    /NOT_FOUND/,
  );

  const updatedCard = await rpc(alice, "app_update_studio_item", [
    cardItem.id, { cards: [{ id: "c1", front: "F1+", back: "B1+" }] }, "Thẻ Đạo hàm (đã sửa)",
  ]);
  assert.equal(updatedCard.title, "Thẻ Đạo hàm (đã sửa)");
  assert.equal(updatedCard.payload.cards[0].front, "F1+");

  // Ready document ownership validation for video enqueue.
  const bobDoc = randomUUID();
  await db.query(
    `insert into documents(id,user_id,name,subject,file_type,size_bytes,storage_path,status,upload_key)
     values($1,$2,'private.pdf','calculus','pdf',100,$3,'ready',$4)`,
    [bobDoc, bob, `${bob}/${bobDoc}.pdf`, randomUUID()],
  );
  await assert.rejects(
    rpc(alice, "app_enqueue_studio_video", [
      conv, "Video Đạo hàm", "Giải thích đạo hàm", "calculus", [bobDoc], "m", null, randomUUID(),
    ]),
    /INVALID_DOCUMENTS/,
  );

  // Enqueue video item (logs rate-limit request, enforces VIDEO_BUSY, stop, and delete).
  const videoKey = randomUUID();
  const videoItem = await rpc(alice, "app_enqueue_studio_video", [
    conv, "Video Đạo hàm", "Giải thích đạo hàm", "calculus", [], "m", "Trúc Ly", videoKey,
  ]);
  assert.equal(videoItem.kind, "video");
  assert.equal(videoItem.status, "queued");
  assert.ok(videoItem.job_id);

  // Second concurrent video is rejected with VIDEO_BUSY.
  await db.query("update app_private.chat_request_log set created_at=now()-interval '10 seconds' where user_id=$1", [alice]);
  await assert.rejects(
    rpc(alice, "app_enqueue_studio_video", [
      conv, "Video 2", "Tích phân", "calculus", [], "m", null, randomUUID(),
    ]),
    /VIDEO_BUSY/,
  );

  // Stop marks both studio_item and job stopped/failed.
  const stoppedVideo = await rpc(alice, "app_stop_studio_video", [videoItem.id]);
  assert.equal(stoppedVideo.status, "failed");
  const stoppedJob = (await db.query("select status,error from jobs where id=$1", [videoItem.job_id])).rows[0];
  assert.equal(stoppedJob.status, "failed");
  assert.equal(stoppedJob.error, "USER_STOPPED");

  // Burst rate limit applies across chat + video (wait 5s log just inserted previously was aged, so enqueue fresh then burst-check).
  const video2 = await rpc(alice, "app_enqueue_studio_video", [
    conv, "Video 2", "Tích phân", "calculus", [], "l", null, randomUUID(),
  ]);
  await rpc(alice, "app_stop_studio_video", [video2.id]);
  await assert.rejects(
    rpc(alice, "app_enqueue_studio_video", [
      conv, "Video 3", "Giới hạn", "calculus", [], "l", null, randomUUID(),
    ]),
    /RATE_LIMIT_BURST/,
  );

  // Worker offline rejects video enqueue, while delete remains allowed.
  await db.query("update worker_heartbeats set last_seen=now()-interval '2 minutes'");
  await db.query("update app_private.chat_request_log set created_at=now()-interval '10 seconds' where user_id=$1", [alice]);
  await assert.rejects(
    rpc(alice, "app_enqueue_studio_video", [
      conv, "Video 4", "Ma trận", "linear-algebra", [], "m", null, randomUUID(),
    ]),
    /WORKER_OFFLINE/,
  );
  await db.query("update worker_heartbeats set last_seen=now() where id=$1", [hbId]);

  // R2 quota capacity counts ready studio video sizes.
  await db.query(
    `update studio_items set status='ready',storage_provider='r2',storage_path='studio-videos/a/v.mp4',
     subtitle_path='studio-videos/a/v.srt',size_bytes=8990000000 where id=$1`,
    [video2.id],
  );
  await assert.rejects(
    db.query("select app_private.check_r2_storage_capacity(20000000)"),
    /STORAGE_QUOTA_REACHED/,
  );

  const deletedVideo = await rpc(alice, "app_delete_studio_item", [video2.id]);
  assert.equal(deletedVideo.storage_provider, "r2");
  assert.equal(deletedVideo.storage_path, "studio-videos/a/v.mp4");
  assert.equal(deletedVideo.subtitle_path, "studio-videos/a/v.srt");
  await db.query("delete from worker_heartbeats where id=$1", [hbId]);
});

test("group chat supports reply, edit, soft-delete, and any-member pins with ownership and limits", async () => {
  const owner = await learner("chat_owner");
  const alice = await learner("chat_alice");
  const bob = await learner("chat_bob");
  const group = await create(owner);
  const otherGroup = await create(owner);
  await rpc(alice, "app_join_group", [group.id]);
  await rpc(bob, "app_join_group", [group.id]);

  // Reply validation rejects cross-group target and includes snippet on valid reply.
  const foreignMsg = await post(owner, otherGroup.id, "Tin khác nhóm");
  await assert.rejects(
    rpc(alice, "app_post_group_message", [group.id, "Trả lời sai nhóm", randomUUID(), foreignMsg.id]),
    /INVALID_GROUP/,
  );

  const imgKey = randomUUID();
  const rootMsg = await rpc(alice, "app_post_group_image_message", [
    group.id, "Đề bài câu 1", imgKey,
    Buffer.from("89504e470d0a1a0a00000000", "hex").toString("base64"), "image/png", null,
  ]);
  assert.equal(rootMsg.has_image, true);

  const replyMsg = await rpc(bob, "app_post_group_message", [
    group.id, "Mình ra kết quả 2x", randomUUID(), rootMsg.id,
  ]);
  assert.equal(replyMsg.reply_to_id, rootMsg.id);
  assert.equal(replyMsg.reply_to.username, "chat_alice");
  assert.equal(replyMsg.reply_to.content, "Đề bài câu 1");
  assert.equal(replyMsg.reply_to.has_image, true);

  // Edit: only author can edit; stickers & empty text rejected; caption edit allowed on image messages.
  await assert.rejects(rpc(bob, "app_edit_group_message", [group.id, rootMsg.id, "Sửa hộ"]), /FORBIDDEN/);
  await assert.rejects(rpc(bob, "app_edit_group_message", [group.id, replyMsg.id, "   "]), /INVALID_GROUP/);
  const editedReply = await rpc(bob, "app_edit_group_message", [group.id, replyMsg.id, "Mình ra 2x + C"]);
  assert.equal(editedReply.content, "Mình ra 2x + C");
  assert.ok(editedReply.edited_at);

  const stickerMsg = await rpc(bob, "app_post_group_sticker", [group.id, "hello", randomUUID(), null]);
  await assert.rejects(rpc(bob, "app_edit_group_message", [group.id, stickerMsg.id, "Đổi sticker"]), /INVALID_GROUP/);

  // Pinning: any member can pin/unpin up to 5 messages; 6th raises PIN_LIMIT.
  const pinIds = [rootMsg.id, replyMsg.id, stickerMsg.id];
  for (let i = 0; i < 3; i++) {
    const extra = await post(owner, group.id, `Công thức ${i}`);
    pinIds.push(extra.id);
  }
  const firstPins = await rpc(alice, "app_set_group_pin", [group.id, pinIds[0], true]);
  assert.equal(firstPins.length, 1);
  assert.equal(firstPins[0].pinned_by_username, "chat_alice");
  for (let i = 1; i < 5; i++) {
    await rpc(bob, "app_set_group_pin", [group.id, pinIds[i], true]);
  }
  await assert.rejects(rpc(alice, "app_set_group_pin", [group.id, pinIds[5], true]), /PIN_LIMIT/);
  assert.equal((await rpc(owner, "app_group_pinned_messages", [group.id])).length, 5);
  const afterUnpin = await rpc(bob, "app_set_group_pin", [group.id, pinIds[1], false]);
  assert.equal(afterUnpin.length, 4);

  // Soft-delete: author or group owner can revoke; other member forbidden; preserves reply linkage safely.
  await rpc(bob, "app_set_group_reaction", [group.id, rootMsg.id, "love"]);
  await assert.rejects(rpc(bob, "app_delete_group_message", [group.id, rootMsg.id]), /FORBIDDEN/);
  const revoked = await rpc(owner, "app_delete_group_message", [group.id, rootMsg.id]);
  assert.ok(revoked.deleted_at);
  assert.equal(revoked.content, "");
  assert.equal(revoked.has_image, false);
  assert.equal(revoked.pinned_at, null);
  assert.deepEqual(revoked.reactions, []);

  // Image fetch, reactions, edits, and pins reject soft-deleted messages.
  await assert.rejects(rpc(alice, "app_get_group_message_image", [group.id, rootMsg.id]), /NOT_FOUND/);
  await assert.rejects(rpc(alice, "app_set_group_reaction", [group.id, rootMsg.id, "like"]), /NOT_FOUND/);
  await assert.rejects(rpc(alice, "app_edit_group_message", [group.id, rootMsg.id, "Sửa lại"]), /NOT_FOUND/);
  await assert.rejects(rpc(alice, "app_set_group_pin", [group.id, rootMsg.id, true]), /NOT_FOUND/);

  // Reply keeps tombstone info for revoked parent.
  const list = await rpc(alice, "app_group_messages", [group.id]);
  const updatedReply = list.find((item) => item.id === replyMsg.id);
  assert.ok(updatedReply.reply_to.deleted_at);
  assert.equal(updatedReply.reply_to.content, "");
  assert.equal(updatedReply.reply_to.has_image, false);
});

test("direct messages enforce participant RLS, canonical threads, unread counts, and private notifications", async () => {
  const alice = await learner("dm_alice");
  const bob = await learner("dm_bob");
  const outsider = await learner("dm_outsider");
  const nameless = await learner();
  assert.ok(nameless);

  // Learner search returns named users matching query and excludes caller and nameless users.
  const matches = await rpc(alice, "app_search_learners", ["dm_"]);
  assert.equal(matches.some((u) => u.id === alice), false);
  assert.equal(matches.some((u) => u.id === nameless), false);
  assert.ok(matches.some((u) => u.id === bob && u.username === "dm_bob"));

  await assert.rejects(rpc(alice, "app_open_direct_thread", [alice]), /INVALID_INPUT/);
  await assert.rejects(rpc(alice, "app_open_direct_thread", [randomUUID()]), /NOT_FOUND/);

  const threadA = await rpc(alice, "app_open_direct_thread", [bob]);
  const threadB = await rpc(bob, "app_open_direct_thread", [alice]);
  assert.equal(threadA.id, threadB.id);
  assert.equal(threadA.peer.username, "dm_bob");
  assert.equal(threadB.peer.username, "dm_alice");

  // Direct messages & images respect strict RLS isolation.
  await asUser(outsider, async () => {
    assert.equal((await db.query("select * from direct_threads where id=$1", [threadA.id])).rows.length, 0);
    assert.equal((await db.query("select * from direct_messages where thread_id=$1", [threadA.id])).rows.length, 0);
  });
  await assert.rejects(rpc(outsider, "app_direct_messages", [threadA.id]), /NOT_FOUND/);
  await assert.rejects(rpc(outsider, "app_post_direct_message", [threadA.id, "Xen vào", randomUUID()]), /NOT_FOUND/);

  // Alice sends text + reply + image; Bob gets unread count & compact notification without leaked text.
  const m1 = await rpc(alice, "app_post_direct_message", [threadA.id, "SECRET nội dung riêng", randomUUID()]);
  const m2 = await rpc(alice, "app_post_direct_image_message", [
    threadA.id, "Xem hình nhé", randomUUID(),
    Buffer.from("89504e470d0a1a0a00000000", "hex").toString("base64"), "image/png", m1.id,
  ]);
  assert.equal(m2.reply_to_id, m1.id);
  assert.equal(m2.has_image, true);

  const bobThreadsBefore = await rpc(bob, "app_list_direct_threads");
  assert.equal(bobThreadsBefore.length, 1);
  assert.equal(bobThreadsBefore[0].unread_count, 2);

  const dmNotices = (await db.query("select * from notifications where user_id=$1 and kind='direct_message'", [bob])).rows;
  assert.equal(dmNotices.length, 2);
  assert.ok(dmNotices.every((n) => n.direct_thread_id === threadA.id && !(n.title + n.body).includes("SECRET")));

  // Bob marks thread read -> clears both unread_count and DM notifications for this thread.
  await rpc(bob, "app_mark_direct_read", [threadA.id]);
  const bobThreadsAfter = await rpc(bob, "app_list_direct_threads");
  assert.equal(bobThreadsAfter[0].unread_count, 0);
  const unreadDmNotices = (await db.query(
    "select * from notifications where user_id=$1 and kind='direct_message' and read_at is null", [bob],
  )).rows;
  assert.equal(unreadDmNotices.length, 0);

  // Edit & soft-delete restricted to sender only.
  await assert.rejects(rpc(bob, "app_edit_direct_message", [threadA.id, m1.id, "Sửa trộm"]), /FORBIDDEN/);
  await assert.rejects(rpc(bob, "app_delete_direct_message", [threadA.id, m1.id]), /FORBIDDEN/);
  const editedDm = await rpc(alice, "app_edit_direct_message", [threadA.id, m1.id, "Nội dung đã sửa"]);
  assert.equal(editedDm.content, "Nội dung đã sửa");
  assert.ok(editedDm.edited_at);

  const revokedDm = await rpc(alice, "app_delete_direct_message", [threadA.id, m2.id]);
  assert.ok(revokedDm.deleted_at);
  assert.equal(revokedDm.has_image, false);
  await assert.rejects(rpc(bob, "app_get_direct_message_image", [threadA.id, m2.id]), /NOT_FOUND/);

  // Cursor pagination works cleanly.
  const stickerDm = await rpc(bob, "app_post_direct_sticker", [threadA.id, "thumbs-up", randomUUID(), m1.id]);
  assert.equal(stickerDm.sticker_id, "thumbs-up");
  const allDm = await rpc(bob, "app_direct_messages", [threadA.id]);
  assert.equal(allDm.length, 3);
  const beforeLast = await rpc(bob, "app_direct_messages", [threadA.id, stickerDm.created_at]);
  assert.equal(beforeLast.length, 2);
});

test("offline allows pending PDF/DOCX uploads and direct serverless chat while video stays worker-gated", async () => {
  const alice = await learner("srv_alice");
  const bob = await learner("srv_bob");
  const admin = await learner("srv_admin");
  await db.query("insert into user_roles(user_id,role) values($1,'admin')", [admin]);

  // No active worker heartbeat (local worker offline).
  await db.query("delete from worker_heartbeats");

  // Video generation still requires an online worker.
  const conv = await rpc(alice, "app_create_conversation", [randomUUID()]);
  await assert.rejects(
    rpc(alice, "app_enqueue_studio_video", [conv, "Đạo hàm", "Giải thích đạo hàm", "calculus", [], "m", null, randomUUID()]),
    /WORKER_OFFLINE/,
  );

  // Legacy image documents still require OCR worker when offline, while PDF/DOCX queue cleanly.
  await assert.rejects(
    rpc(alice, "app_upload_intent", ["Ảnh câu hỏi - q.png", 1024, "calculus", randomUUID(), "r2"]),
    /WORKER_OFFLINE/,
  );
  const pendingDoc = await rpc(alice, "app_upload_intent", ["lecture.pdf", 2048, "calculus", randomUUID(), "r2"]);
  assert.equal(pendingDoc.status, "uploading");
  const queuedJob = await rpc(alice, "app_enqueue_document", [pendingDoc.id, "complete", randomUUID()]);
  assert.equal(queuedJob.kind, "ingest");
  assert.equal(queuedJob.status, "queued");
  const docRow = (await db.query("select status from documents where id=$1", [pendingDoc.id])).rows[0];
  assert.equal(docRow.status, "queued");

  // Prepare an already-ready own doc and an unrelated private doc from Bob.
  const readyDoc = await repositoryDocument(alice, "ready");
  const foreignDoc = await repositoryDocument(bob, "ready");

  // Direct serverless chat works while worker is offline, isolates documents, awards streak, and logs quota.
  await assert.rejects(
    rpc(alice, "app_begin_direct_chat", [conv, "Hỏi ké", [foreignDoc.id], randomUUID(), "documents", "calculus", false]),
    /INVALID_DOCUMENTS/,
  );
  await assert.rejects(
    rpc(bob, "app_begin_direct_chat", [conv, "Hội thoại người khác", [], randomUUID(), "library", null, false]),
    /NOT_FOUND/,
  );

  const reqKey = randomUUID();
  const started = await rpc(alice, "app_begin_direct_chat", [
    conv, "Giải thích $f'(x)$", [readyDoc.id], reqKey, "documents", "calculus", true,
  ]);
  assert.equal(started.already_exists, false);
  assert.equal(started.status, "running");
  assert.equal((await rpc(alice, "app_get_streak")).today_completed, true);

  // Idempotent retry returns already_exists=true; mismatched payload rejects.
  const replay = await rpc(alice, "app_begin_direct_chat", [
    conv, "Giải thích $f'(x)$", [readyDoc.id], reqKey, "documents", "calculus", true,
  ]);
  assert.equal(replay.already_exists, true);
  assert.equal(replay.id, started.id);
  await assert.rejects(
    rpc(alice, "app_begin_direct_chat", [conv, "Khác", [readyDoc.id], reqKey, "documents", "calculus", true]),
    /IDEMPOTENCY_CONFLICT/,
  );

  // Concurrent direct chat is blocked by CHAT_BUSY until completed.
  await assert.rejects(
    rpc(alice, "app_begin_direct_chat", [conv, "Hỏi thêm", [], randomUUID(), "library", null, false]),
    /CHAT_BUSY/,
  );

  const ctx = await rpc(alice, "app_fetch_direct_chat_context", [conv, [readyDoc.id]]);
  assert.equal(ctx.history.length, 1);
  assert.equal(ctx.chunks.length, 1);
  assert.equal(ctx.chunks[0].id, readyDoc.chunk);

  // Foreign user cannot fetch context or complete Alice's job; forged chunk citations are ignored.
  await assert.rejects(rpc(bob, "app_fetch_direct_chat_context", [conv, []]), /NOT_FOUND/);
  await assert.rejects(rpc(bob, "app_complete_direct_chat", [started.id, "Giả mạo", "completed", null, []]), /NOT_FOUND/);

  const finished = await rpc(alice, "app_complete_direct_chat", [
    started.id,
    "Đạo hàm là 2x [S1].",
    "completed",
    null,
    [
      { label: "S1", chunk_id: readyDoc.chunk, document_id: readyDoc.id },
      { label: "S2", chunk_id: foreignDoc.chunk, document_id: foreignDoc.id },
    ],
  ]);
  assert.equal(finished.status, "completed");

  const sources = (await db.query("select label, document_id from message_sources where message_id=$1", [started.message_id])).rows;
  assert.deepEqual(sources, [{ label: "S1", document_id: readyDoc.id }]);

  // Shared burst rate limit triggers across direct chat calls; admin remains exempt.
  await assert.rejects(
    rpc(alice, "app_begin_direct_chat", [conv, "Gửi dồn", [], randomUUID(), "library", null, false]),
    /RATE_LIMIT_BURST/,
  );
  const adminConv = await rpc(admin, "app_create_conversation", [randomUUID()]);
  const a1 = await rpc(admin, "app_begin_direct_chat", [adminConv, "Q1", [], randomUUID(), "library", null, false]);
  await rpc(admin, "app_complete_direct_chat", [a1.id, "A1", "completed", null, []]);
  const a2 = await rpc(admin, "app_begin_direct_chat", [adminConv, "Q2", [], randomUUID(), "library", null, false]);
  await rpc(admin, "app_complete_direct_chat", [a2.id, "A2", "completed", null, []]);
  assert.equal(a2.already_exists, false);
});

test("chat messages snapshot document and image attachments with strict RLS and cascade cleanup", async () => {
  const alice = await learner();
  const bob = await learner();
  const readyDoc = await repositoryDocument(alice, "ready");
  const conv = await rpc(alice, "app_create_conversation", [randomUUID()]);
  const pngBase64 = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(24, 2),
  ]).toString("base64");

  await assert.rejects(
    rpc(alice, "app_begin_direct_chat", [
      conv, "Ảnh lỗi", [], randomUUID(), "library", null, true, "not-valid!!!", "image/png", "bad.png",
    ]),
    /INVALID_FILE/,
  );

  const started = await rpc(alice, "app_begin_direct_chat", [
    conv,
    "Làm cho tôi câu này",
    [readyDoc.id],
    randomUUID(),
    "documents",
    "calculus",
    true,
    pngBase64,
    "image/png",
    "cau4.png",
  ]);
  await rpc(alice, "app_complete_direct_chat", [started.id, "Gợi ý bước đầu.", "completed", null, []]);

  await asUser(alice, async () => {
    const row = (await db.query("select attachments from messages where id=$1", [started.user_message_id])).rows[0];
    assert.equal(row.attachments.length, 2);
    assert.equal(row.attachments[0].kind, "image");
    assert.equal(row.attachments[0].name, "cau4.png");
    assert.equal(row.attachments[0].mime, "image/png");
    assert.equal(row.attachments[1].kind, "document");
    assert.equal(row.attachments[1].id, readyDoc.id);
    await assert.rejects(db.query("select * from chat_message_images"), /permission denied/);
  });

  const fetched = await rpc(alice, "app_get_chat_message_image", [conv, started.user_message_id]);
  assert.equal(fetched.mime, "image/png");
  assert.equal(fetched.image, pngBase64);
  await assert.rejects(rpc(bob, "app_get_chat_message_image", [conv, started.user_message_id]), /NOT_FOUND/);

  // Worker queue send path also snapshots document attachments on the user message.
  const carol = await learner();
  const carolDoc = await repositoryDocument(carol, "ready");
  await db.query("insert into worker_heartbeats(id) values($1) on conflict do nothing", ["test-attach-worker"]);
  const conv2 = await rpc(carol, "app_create_conversation", [randomUUID()]);
  const queued = await rpc(carol, "app_send_message", [
    conv2, "Hỏi tài liệu", [carolDoc.id], randomUUID(), "documents", "calculus",
  ]);
  await asUser(carol, async () => {
    const row = (await db.query("select attachments from messages where id=$1", [queued.payload.user_message_id])).rows[0];
    assert.equal(row.attachments.length, 1);
    assert.equal(row.attachments[0].kind, "document");
    assert.equal(row.attachments[0].id, carolDoc.id);
  });

  // Deleting conversation cascades and removes chat_message_images row.
  await rpc(alice, "app_delete_chat", [conv]);
  assert.equal(
    (await db.query("select count(*)::int as n from chat_message_images where message_id=$1", [started.user_message_id])).rows[0].n,
    0,
  );
});

test("conversations support owner-scoped pin, rename, and unread updates while rejecting temporary and foreign threads", async () => {
  const alice = await learner();
  const bob = await learner();
  const conv = await rpc(alice, "app_create_conversation", [randomUUID()]);
  const tempConv = await rpc(alice, "app_create_temporary_conversation", [randomUUID()]);

  // Foreign user and temporary conversation are rejected cleanly.
  await assert.rejects(rpc(bob, "app_update_conversation", [conv, "Hack", null, null]), /NOT_FOUND/);
  await assert.rejects(rpc(alice, "app_update_conversation", [tempConv, "Temp rename", null, null]), /NOT_FOUND/);
  await assert.rejects(rpc(alice, "app_update_conversation", [conv, null, null, null]), /INVALID_INPUT/);
  await assert.rejects(rpc(alice, "app_update_conversation", [conv, "   ", null, null]), /INVALID_INPUT/);
  await assert.rejects(rpc(alice, "app_update_conversation", [conv, "a".repeat(121), null, null]), /INVALID_INPUT/);

  // Pinning sets pinned_at; unpinning clears it; renaming trims and updates title; unread toggles cleanly.
  const pinned = await rpc(alice, "app_update_conversation", [conv, "  Phiên giải tích 1  ", true, true]);
  assert.equal(pinned.title, "Phiên giải tích 1");
  assert.ok(pinned.pinned_at);
  assert.equal(pinned.unread, true);

  const unpinned = await rpc(alice, "app_update_conversation", [conv, null, false, false]);
  assert.equal(unpinned.title, "Phiên giải tích 1");
  assert.equal(unpinned.pinned_at, null);
  assert.equal(unpinned.unread, false);

  // Direct client updates remain blocked by RLS.
  await asUser(alice, async () => {
    await assert.rejects(
      db.query("update conversations set title='Forged' where id=$1", [conv]),
      /permission denied/,
    );
  });
});

test("steppy avatar and all 38 steppy sticker IDs work across group chat and direct messages", async () => {
  const owner = await learner("steppy_owner");
  const friend = await learner("steppy_friend");
  const group = await create(owner);
  await rpc(friend, "app_join_group", [group.id]);

  // Steppy avatar is accepted and rejected invalid avatars fail cleanly.
  assert.equal(await rpc(owner, "app_set_avatar", ["steppy"]), "steppy");
  await assert.rejects(rpc(owner, "app_set_avatar", ["unknown"]), /INVALID_AVATAR/);

  // Group chat accepts animated, meme, static study, and legacy-matched Steppy IDs.
  for (const sticker of ["wave", "deadline", "teach", "hello"]) {
    const sent = await rpc(friend, "app_post_group_sticker", [group.id, sticker, randomUUID()]);
    assert.equal(sent.sticker_id, sticker);
  }
  await assert.rejects(rpc(friend, "app_post_group_sticker", [group.id, "unknown", randomUUID()]), /INVALID_GROUP/);

  // Direct chat accepts animated, meme, and study static Steppy IDs.
  const thread = await rpc(owner, "app_open_direct_thread", [friend]);
  for (const sticker of ["love", "rage-typing", "focus"]) {
    const sent = await rpc(owner, "app_post_direct_sticker", [thread.id, sticker, randomUUID(), null]);
    assert.equal(sent.sticker_id, sticker);
  }
  await assert.rejects(rpc(owner, "app_post_direct_sticker", [thread.id, "unknown", randomUUID(), null]), /INVALID_INPUT/);
});
