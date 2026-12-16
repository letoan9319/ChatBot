-- Add Studio artifacts (video explainers, flashcard sets, interactive quizzes)
-- and integrate asynchronous Manim + VieNeuTTS video rendering jobs.

alter table public.jobs
  drop constraint if exists jobs_kind_check;

alter table public.jobs
  add constraint jobs_kind_check
    check (kind in ('ingest', 'chat', 'delete', 'video'));

create unique index if not exists one_active_video
  on public.jobs(user_id)
  where kind = 'video' and status in ('queued', 'running');

create table if not exists public.studio_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  kind text not null check (kind in ('video', 'flashcards', 'quiz')),
  title text not null check (length(btrim(title)) between 1 and 180),
  topic text not null check (length(btrim(topic)) between 1 and 500),
  subject text check (subject is null or subject in ('calculus', 'linear-algebra', 'physics')),
  status text not null default 'ready' check (status in ('queued', 'running', 'ready', 'failed')),
  progress_message text,
  error text,
  payload jsonb not null default '{}'::jsonb,
  source_count integer not null default 0 check (source_count >= 0),
  storage_provider text check (storage_provider is null or storage_provider in ('r2', 'supabase')),
  storage_path text,
  subtitle_path text,
  duration_seconds real check (duration_seconds is null or duration_seconds >= 0),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  job_id uuid references public.jobs(id) on delete set null,
  request_key uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_key)
);

create index if not exists studio_items_owner_conv_idx
  on public.studio_items(user_id, conversation_id, created_at desc);

create index if not exists studio_items_owner_created_idx
  on public.studio_items(user_id, created_at desc);

alter table public.studio_items enable row level security;

create policy studio_items_read
  on public.studio_items
  for select
  to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.studio_items from public, anon, authenticated;
grant select on public.studio_items to authenticated;

create or replace function app_private.check_r2_storage_capacity(p_additional_bytes bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  lim app_private.storage_quota_limits;
  doc_bytes bigint;
  studio_bytes bigint;
begin
  if p_additional_bytes is null or p_additional_bytes < 0 then
    raise exception 'INVALID_INPUT';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('r2_storage_quota', 0));
  select * into lim from app_private.storage_quota_limits where id = 1;
  select coalesce(sum(size_bytes), 0)::bigint
    into doc_bytes
    from public.documents
    where storage_provider = 'r2' and status <> 'deleted';
  select coalesce(sum(size_bytes), 0)::bigint
    into studio_bytes
    from public.studio_items
    where storage_provider = 'r2' and status = 'ready';

  if doc_bytes + studio_bytes + p_additional_bytes > lim.storage_limit_bytes then
    raise exception 'STORAGE_QUOTA_REACHED';
  end if;
end;
$$;

revoke all on function app_private.check_r2_storage_capacity(bigint) from public, anon, authenticated;

create or replace function public.app_create_studio_item(
  p_conversation uuid,
  p_kind text,
  p_title text,
  p_topic text,
  p_subject text,
  p_payload jsonb,
  p_source_count integer,
  p_key uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_title text;
  v_topic text;
  item public.studio_items;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_key is null or p_kind is null or p_kind not in ('flashcards', 'quiz') then
    raise exception 'INVALID_INPUT';
  end if;
  v_title := btrim(coalesce(p_title, ''));
  v_topic := btrim(coalesce(p_topic, ''));
  if length(v_title) not between 1 and 180 or length(v_topic) not between 1 and 500 then
    raise exception 'INVALID_INPUT';
  end if;
  if p_subject is not null and p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_SUBJECT';
  end if;
  if p_payload is null or p_source_count is null or p_source_count < 0 then
    raise exception 'INVALID_INPUT';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));

  select * into item from public.studio_items where user_id = u and request_key = p_key;
  if found then
    if item.kind <> p_kind
      or item.title <> v_title
      or item.topic <> v_topic
      or item.conversation_id is distinct from p_conversation
    then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return to_jsonb(item);
  end if;

  if p_conversation is not null and not exists (
    select 1 from public.conversations
    where id = p_conversation and user_id = u and temporary_until is null
  ) then
    raise exception 'NOT_FOUND';
  end if;

  if (select count(*) from public.studio_items where user_id = u) >= 200 then
    raise exception 'STUDIO_LIMIT';
  end if;

  insert into public.studio_items (
    user_id, conversation_id, kind, title, topic, subject, status, payload, source_count, request_key
  )
  values (
    u, p_conversation, p_kind, v_title, v_topic, p_subject, 'ready', p_payload, p_source_count, p_key
  )
  returning * into item;

  return to_jsonb(item);
end;
$$;

revoke all on function public.app_create_studio_item(uuid, text, text, text, text, jsonb, integer, uuid) from public, anon, authenticated;
grant execute on function public.app_create_studio_item(uuid, text, text, text, text, jsonb, integer, uuid) to authenticated;

create or replace function public.app_update_studio_item(
  p_id uuid,
  p_payload jsonb,
  p_title text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_title text;
  item public.studio_items;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_id is null or p_payload is null then
    raise exception 'INVALID_INPUT';
  end if;
  if p_title is not null then
    v_title := btrim(p_title);
    if length(v_title) not between 1 and 180 then
      raise exception 'INVALID_INPUT';
    end if;
  end if;

  update public.studio_items
  set
    payload = p_payload,
    title = coalesce(v_title, title),
    updated_at = now()
  where id = p_id
    and user_id = u
    and kind in ('flashcards', 'quiz')
  returning * into item;

  if not found then
    raise exception 'NOT_FOUND';
  end if;

  return to_jsonb(item);
end;
$$;

revoke all on function public.app_update_studio_item(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.app_update_studio_item(uuid, jsonb, text) to authenticated;

create or replace function public.app_enqueue_studio_video(
  p_conversation uuid,
  p_title text,
  p_topic text,
  p_subject text,
  p_document_ids uuid[],
  p_quality text,
  p_voice text,
  p_key uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_title text;
  v_topic text;
  v_quality text;
  v_voice text;
  v_docs uuid[];
  v_item_id uuid;
  j public.jobs;
  item public.studio_items;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  v_title := btrim(coalesce(p_title, ''));
  v_topic := btrim(coalesce(p_topic, ''));
  if p_key is null or length(v_title) not between 1 and 180 or length(v_topic) not between 1 and 500 then
    raise exception 'INVALID_INPUT';
  end if;
  if p_subject is not null and p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_SUBJECT';
  end if;
  v_quality := nullif(btrim(coalesce(p_quality, '')), '');
  if v_quality is not null and v_quality not in ('l', 'm', 'h') then
    raise exception 'INVALID_INPUT';
  end if;
  v_voice := nullif(btrim(coalesce(p_voice, '')), '');
  if v_voice is not null and length(v_voice) > 64 then
    raise exception 'INVALID_INPUT';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));

  select * into item from public.studio_items where user_id = u and request_key = p_key;
  if found then
    if item.kind <> 'video'
      or item.topic <> v_topic
      or item.conversation_id is distinct from p_conversation
    then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return to_jsonb(item);
  end if;

  if p_conversation is not null and not exists (
    select 1 from public.conversations
    where id = p_conversation and user_id = u and temporary_until is null
  ) then
    raise exception 'NOT_FOUND';
  end if;

  perform public.app_require_online();

  select coalesce(array_agg(distinct d), '{}'::uuid[])
    into v_docs
    from unnest(coalesce(p_document_ids, '{}'::uuid[])) as d;

  if cardinality(v_docs) > 5 then
    raise exception 'INVALID_DOCUMENTS';
  end if;
  if cardinality(v_docs) > 0 then
    perform id from public.documents where id = any(v_docs) order by id for share;
    if (
      select count(*)
      from public.documents
      where id = any(v_docs)
        and status = 'ready'
        and app_private.can_read_document(id)
    ) <> cardinality(v_docs) then
      raise exception 'INVALID_DOCUMENTS';
    end if;
  end if;

  if exists (
    select 1 from public.jobs
    where user_id = u and kind = 'video' and status in ('queued', 'running')
  ) then
    raise exception 'VIDEO_BUSY';
  end if;

  if not app_private.is_admin(u) then
    if (
      select count(*) from app_private.chat_request_log
      where user_id = u
        and created_at >= ((now() at time zone 'Asia/Ho_Chi_Minh')::date::timestamp at time zone 'Asia/Ho_Chi_Minh')
    ) >= 100 then
      raise exception 'RATE_LIMIT_DAILY';
    end if;
    if (
      select count(*) from app_private.chat_request_log
      where user_id = u and created_at > now() - interval '5 hours'
    ) >= 50 then
      raise exception 'RATE_LIMIT_5H';
    end if;
    if exists (
      select 1 from app_private.chat_request_log
      where user_id = u and created_at > now() - interval '5 seconds'
    ) then
      raise exception 'RATE_LIMIT_BURST';
    end if;
  end if;

  perform app_private.check_r2_storage_capacity(20000000);

  if (select count(*) from public.studio_items where user_id = u) >= 200 then
    raise exception 'STUDIO_LIMIT';
  end if;

  v_item_id := gen_random_uuid();

  insert into public.jobs (user_id, kind, request_key, payload)
  values (
    u,
    'video',
    p_key,
    jsonb_build_object(
      'studio_item_id', v_item_id,
      'conversation_id', p_conversation,
      'topic', v_topic,
      'subject', p_subject,
      'document_ids', to_jsonb(v_docs),
      'quality', coalesce(v_quality, 'm'),
      'voice', v_voice
    )
  )
  returning * into j;

  insert into app_private.chat_request_log (job_id, user_id, created_at)
  values (j.id, u, coalesce(j.created_at, now()))
  on conflict (job_id) do nothing;

  insert into public.studio_items (
    id, user_id, conversation_id, kind, title, topic, subject,
    status, progress_message, payload, source_count, job_id, request_key
  )
  values (
    v_item_id, u, p_conversation, 'video', v_title, v_topic, p_subject,
    'queued', 'Đang xếp hàng tạo video...',
    jsonb_build_object('quality', coalesce(v_quality, 'm'), 'voice', v_voice),
    cardinality(v_docs), j.id, p_key
  )
  returning * into item;

  perform pgmq.send('study_jobs', jsonb_build_object('job_id', j.id));
  return to_jsonb(item);
end;
$$;

revoke all on function public.app_enqueue_studio_video(uuid, text, text, text, uuid[], text, text, uuid) from public, anon, authenticated;
grant execute on function public.app_enqueue_studio_video(uuid, text, text, text, uuid[], text, text, uuid) to authenticated;

create or replace function public.app_stop_studio_video(p_item uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  item public.studio_items;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_item is null then raise exception 'NOT_FOUND'; end if;

  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));

  select * into item
  from public.studio_items
  where id = p_item and user_id = u and kind = 'video'
  for update;

  if not found then
    raise exception 'NOT_FOUND';
  end if;

  if item.job_id is not null then
    update public.jobs
    set status = 'failed', error = 'USER_STOPPED', finished_at = now(), lease_token = null
    where id = item.job_id and user_id = u and kind = 'video' and status in ('queued', 'running');
  end if;

  if item.status in ('queued', 'running') then
    update public.studio_items
    set status = 'failed', progress_message = null, error = 'Đã dừng tạo video.', updated_at = now()
    where id = item.id and user_id = u
    returning * into item;
  end if;

  return to_jsonb(item);
end;
$$;

revoke all on function public.app_stop_studio_video(uuid) from public, anon, authenticated;
grant execute on function public.app_stop_studio_video(uuid) to authenticated;

create or replace function public.app_delete_studio_item(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  item public.studio_items;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_id is null then raise exception 'NOT_FOUND'; end if;

  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));

  select * into item
  from public.studio_items
  where id = p_id and user_id = u
  for update;

  if not found then
    raise exception 'NOT_FOUND';
  end if;

  if item.job_id is not null then
    update public.jobs
    set status = 'failed', error = 'USER_STOPPED', finished_at = now(), lease_token = null
    where id = item.job_id and user_id = u and kind = 'video' and status in ('queued', 'running');
  end if;

  delete from public.studio_items where id = item.id and user_id = u;

  return jsonb_build_object(
    'id', item.id,
    'storage_provider', item.storage_provider,
    'storage_path', item.storage_path,
    'subtitle_path', item.subtitle_path
  );
end;
$$;

revoke all on function public.app_delete_studio_item(uuid) from public, anon, authenticated;
grant execute on function public.app_delete_studio_item(uuid) to authenticated;
