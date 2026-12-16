-- Allow PDF/DOCX uploads to queue cleanly when the local worker is offline,
-- and provide RLS-safe RPCs for direct serverless chat + vision via Deploy API.

create or replace function public.app_upload_intent(
  p_name text,
  p_size bigint,
  p_subject text,
  p_key uuid,
  p_provider text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  d public.documents;
  ext text;
  new_id uuid := gen_random_uuid();
  is_image boolean;
  provider text := coalesce(p_provider, 'supabase');
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if provider not in ('supabase', 'r2') then raise exception 'INVALID_FILE'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));
  select * into d from public.documents where user_id = u and upload_key = p_key;
  if found then
    if d.name <> p_name or d.size_bytes <> p_size or d.subject <> p_subject then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return to_jsonb(d);
  end if;
  ext := lower(substring(p_name from '\.([^.]+)$'));
  is_image := ext in ('png', 'jpg', 'jpeg', 'webp');
  if p_key is null or p_name is null or length(trim(p_name)) = 0 or p_size is null or ext is null
     or ext not in ('pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp')
     or length(p_name) > 180
     or p_size not between 1 and 20971520
     or (is_image and (p_name not like 'Ảnh câu hỏi - %' or p_size > 3145728)) then
    raise exception 'INVALID_FILE';
  end if;
  -- Legacy document-based image OCR still requires an active OCR worker;
  -- normal PDF/DOCX uploads queue into pending/queued without blocking offline.
  if is_image then
    perform public.app_require_online();
  end if;
  if p_subject is null or p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_SUBJECT';
  end if;
  if (select count(*) from public.documents where user_id = u and status <> 'deleted') >= 20 then
    raise exception 'DOCUMENT_LIMIT';
  end if;

  if provider = 'r2' then
    perform app_private.check_r2_storage_capacity(p_size);
    perform app_private.consume_storage_op('class_a', 1);
  end if;

  insert into public.documents(
    id, user_id, name, subject, file_type, size_bytes, storage_path, storage_provider, upload_key
  )
  values (
    new_id, u, p_name, p_subject, ext, p_size, u::text || '/' || new_id::text || '.' || ext, provider, p_key
  )
  returning * into d;
  return to_jsonb(d);
end;
$$;

create or replace function public.app_enqueue_document(
  p_id uuid,
  p_action text,
  p_key uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  d public.documents;
  j public.jobs;
  k text;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));
  select * into d from public.documents where id = p_id and user_id = u for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_key is null or p_action is null or p_action not in ('complete', 'retry', 'delete') then
    raise exception 'INVALID_ACTION';
  end if;
  k := case when p_action = 'delete' then 'delete' else 'ingest' end;
  select * into j from public.jobs where user_id = u and kind = k and request_key = p_key;
  if found then
    if j.document_id <> p_id then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return to_jsonb(j);
  end if;
  -- Repeated requests with a fresh key also reuse the active document job.
  select * into j from public.jobs where document_id = p_id and kind = k and status in ('queued', 'running') limit 1;
  if found then return to_jsonb(j); end if;
  if p_action = 'delete' then
    if d.status = 'deleted' then return jsonb_build_object('status', 'completed'); end if;
    update public.documents set status = 'deleting', error = null where id = p_id;
  else
    if d.file_type in ('png', 'jpg', 'jpeg', 'webp') then
      perform public.app_require_online();
    end if;
    if (p_action = 'complete' and d.status <> 'uploading') or (p_action = 'retry' and d.status <> 'failed') then
      raise exception 'INVALID_STATE';
    end if;
    if p_action = 'retry' then
      update public.documents set index_version = index_version + 1 where id = p_id returning * into d;
    end if;
    update public.documents set status = 'queued', error = null where id = p_id;
  end if;
  insert into public.jobs(user_id, kind, document_id, request_key, payload)
  values (u, k, p_id, p_key, jsonb_build_object('index_version', d.index_version))
  returning * into j;
  perform pgmq.send('study_jobs', jsonb_build_object('job_id', j.id));
  return to_jsonb(j);
end;
$$;

create function public.app_begin_direct_chat(
  p_conversation uuid,
  p_question text,
  p_documents uuid[],
  p_key uuid,
  p_mode text default 'library',
  p_subject text default null,
  p_has_image boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  j public.jobs;
  user_msg uuid;
  assistant_msg uuid;
  versions jsonb;
  owners jsonb;
  has_img boolean := coalesce(p_has_image, false);
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_mode is null or p_mode not in ('documents', 'search', 'research', 'library') then
    raise exception 'INVALID_QUESTION';
  end if;
  if p_subject is not null and p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_SUBJECT';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));
  if not exists (
    select 1 from public.conversations
    where id = p_conversation and user_id = u and (temporary_until is null or temporary_until > now())
  ) then
    raise exception 'NOT_FOUND';
  end if;

  select * into j from public.jobs where user_id = u and kind = 'chat' and request_key = p_key;
  if found then
    if j.payload->>'conversation_id' <> p_conversation::text
      or j.payload->>'question' <> p_question
      or j.payload->'document_ids' <> to_jsonb(p_documents)
      or coalesce(j.payload->>'mode', 'documents') <> p_mode
      or (j.payload->>'subject') is distinct from p_subject
      or coalesce((j.payload->>'has_image')::boolean, false) is distinct from has_img
    then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return to_jsonb(j) || jsonb_build_object('already_exists', true);
  end if;

  if p_key is null or p_question is null or p_documents is null
    or length(trim(p_question)) not between 1 and 2000
    or cardinality(p_documents) > 5
    or (p_mode = 'documents' and cardinality(p_documents) = 0)
    or (p_mode = 'library' and cardinality(p_documents) <> 0)
  then
    raise exception 'INVALID_QUESTION';
  end if;

  perform id from public.documents where id = any(p_documents) order by id for share;
  if (
    select count(*) from public.documents
    where id = any(p_documents) and app_private.can_read_document(id)
  ) <> cardinality(p_documents) then
    raise exception 'INVALID_DOCUMENTS';
  end if;
  if p_subject is not null and exists (
    select 1 from public.documents d
    where d.id = any(p_documents) and d.subject <> p_subject
      and not (d.user_id = u and d.file_type in ('pdf', 'png', 'jpg', 'jpeg', 'webp') and d.name like 'Ảnh câu hỏi - %')
  ) then
    raise exception 'DOCUMENT_SUBJECT_MISMATCH';
  end if;

  if exists (
    select 1 from public.jobs where user_id = u and kind = 'chat' and status in ('queued', 'running')
  ) then
    raise exception 'CHAT_BUSY';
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

  select
    coalesce(jsonb_object_agg(id::text, index_version), '{}'::jsonb),
    coalesce(jsonb_object_agg(id::text, user_id::text), '{}'::jsonb)
    into versions, owners
    from public.documents where id = any(p_documents);

  insert into public.messages(conversation_id, user_id, role, content, status, subject)
    values (p_conversation, u, 'user', trim(p_question), 'completed', p_subject)
    returning id into user_msg;

  insert into public.messages(conversation_id, user_id, role, status, subject, generation_provider)
    values (p_conversation, u, 'assistant', 'generating', p_subject, 'deploy')
    returning id into assistant_msg;

  -- Direct serverless jobs are inserted with status='running' and NOT sent to pgmq,
  -- so log_chat_request records quota usage without being double-processed by the worker.
  insert into public.jobs(user_id, kind, status, started_at, message_id, request_key, payload)
    values (
      u, 'chat', 'running', now(), assistant_msg, p_key,
      jsonb_build_object(
        'conversation_id', p_conversation,
        'question', p_question,
        'user_message_id', user_msg,
        'document_ids', p_documents,
        'versions', versions,
        'owners', owners,
        'mode', p_mode,
        'subject', p_subject,
        'has_image', has_img,
        'direct_serverless', true,
        'temporary', exists(select 1 from public.conversations where id = p_conversation and temporary_until is not null)
      )
    )
    returning * into j;

  update public.conversations set title = left(trim(p_question), 80)
    where id = p_conversation and title = 'Phiên học mới';
  update public.conversations set temporary_until = now() + interval '1 hour'
    where id = p_conversation and temporary_until is not null;

  return to_jsonb(j) || jsonb_build_object('already_exists', false, 'user_message_id', user_msg);
end;
$$;

create function public.app_fetch_direct_chat_context(
  p_conversation uuid,
  p_documents uuid[] default '{}'::uuid[]
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_docs uuid[] := coalesce(p_documents, '{}'::uuid[]);
  v_history jsonb;
  v_chunks jsonb;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if not exists (
    select 1 from public.conversations
    where id = p_conversation and user_id = u and (temporary_until is null or temporary_until > now())
  ) then
    raise exception 'NOT_FOUND';
  end if;

  if cardinality(v_docs) > 5 then
    raise exception 'INVALID_DOCUMENTS';
  end if;
  if cardinality(v_docs) > 0 and (
    select count(*) from public.documents
    where id = any(v_docs) and app_private.can_read_document(id)
  ) <> cardinality(v_docs) then
    raise exception 'INVALID_DOCUMENTS';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object('id', h.id, 'role', h.role, 'content', h.content, 'sequence', h.sequence)
    order by h.sequence asc
  ), '[]'::jsonb)
    into v_history
    from (
      select id, role, content, sequence
      from public.messages
      where conversation_id = p_conversation
        and user_id = u
        and status = 'completed'
        and length(btrim(content)) > 0
      order by sequence desc
      limit 8
    ) h;

  if cardinality(v_docs) = 0 then
    v_chunks := '[]'::jsonb;
  else
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'document_id', c.document_id,
        'document_name', c.document_name,
        'content', c.content,
        'page', c.page,
        'section', c.section,
        'paragraph', c.paragraph
      )
      order by c.rn, c.document_id, c.ordinal
    ), '[]'::jsonb)
      into v_chunks
      from (
        select
          dc.id,
          dc.document_id,
          d.name as document_name,
          dc.content,
          dc.page,
          dc.section,
          dc.paragraph,
          dc.ordinal,
          row_number() over (partition by dc.document_id order by dc.ordinal asc) as rn
        from public.document_chunks dc
        join public.documents d on d.id = dc.document_id and dc.index_version = d.index_version
        where d.id = any(v_docs)
          and d.status = 'ready'
          and app_private.can_read_document(d.id)
      ) c
      where c.rn <= 12
      limit 24;
  end if;

  return jsonb_build_object('history', v_history, 'chunks', v_chunks);
end;
$$;

create function public.app_complete_direct_chat(
  p_job uuid,
  p_content text,
  p_status text default 'completed',
  p_error text default null,
  p_sources jsonb default '[]'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  j public.jobs;
  src jsonb;
  v_label text;
  v_chunk_id uuid;
  v_doc_id uuid;
  v_doc_name text;
  v_page integer;
  v_section text;
  v_paragraph integer;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_status is null or p_status not in ('completed', 'failed') then
    raise exception 'INVALID_INPUT';
  end if;
  select * into j
  from public.jobs
  where id = p_job and user_id = u and kind = 'chat'
  for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if j.status in ('completed', 'failed') then
    return to_jsonb(j);
  end if;

  update public.messages
  set
    content = coalesce(p_content, ''),
    status = p_status,
    generation_provider = 'deploy'
  where id = j.message_id and user_id = u;

  if p_status = 'completed' and p_sources is not null and jsonb_typeof(p_sources) = 'array' then
    for src in select * from jsonb_array_elements(p_sources) limit 12 loop
      v_label := left(btrim(coalesce(src->>'label', '')), 16);
      if v_label = '' or coalesce(src->>'chunk_id', '') !~* uuid_re or coalesce(src->>'document_id', '') !~* uuid_re then
        continue;
      end if;
      v_chunk_id := (src->>'chunk_id')::uuid;
      v_doc_id := (src->>'document_id')::uuid;
      select d.name, dc.page, dc.section, dc.paragraph
        into v_doc_name, v_page, v_section, v_paragraph
        from public.document_chunks dc
        join public.documents d on d.id = dc.document_id and dc.index_version = d.index_version
        where dc.id = v_chunk_id
          and d.id = v_doc_id
          and d.status = 'ready'
          and app_private.can_read_document(d.id);
      if not found then
        continue;
      end if;
      insert into public.message_sources(
        message_id, chunk_id, document_id, user_id, label, document_name, page, section, paragraph
      )
      values (
        j.message_id, v_chunk_id, v_doc_id, u, v_label, v_doc_name, v_page, v_section, v_paragraph
      )
      on conflict (message_id, label) do nothing;
    end loop;
  end if;

  update public.jobs
  set
    status = p_status,
    finished_at = now(),
    error = case
      when p_status = 'failed' then nullif(left(btrim(coalesce(p_error, '')), 300), '')
      else null
    end
  where id = j.id
  returning * into j;

  return to_jsonb(j);
end;
$$;

revoke all on function
  public.app_upload_intent(text, bigint, text, uuid, text),
  public.app_enqueue_document(uuid, text, uuid),
  public.app_begin_direct_chat(uuid, text, uuid[], uuid, text, text, boolean),
  public.app_fetch_direct_chat_context(uuid, uuid[]),
  public.app_complete_direct_chat(uuid, text, text, text, jsonb)
  from public, anon, authenticated;

grant execute on function
  public.app_upload_intent(text, bigint, text, uuid, text),
  public.app_enqueue_document(uuid, text, uuid),
  public.app_begin_direct_chat(uuid, text, uuid[], uuid, text, text, boolean),
  public.app_fetch_direct_chat_context(uuid, uuid[]),
  public.app_complete_direct_chat(uuid, text, text, text, jsonb)
  to authenticated;
