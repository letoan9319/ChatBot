-- Persist message document and image attachments for chat history and image previews.

alter table public.messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;

create table public.chat_message_images (
  message_id uuid primary key references public.messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  image_mime text not null check (image_mime in ('image/png', 'image/jpeg', 'image/webp')),
  image_data bytea not null check (octet_length(image_data) between 12 and 3145728),
  created_at timestamptz not null default now()
);

create index chat_message_images_owner
  on public.chat_message_images(user_id, created_at desc);

alter table public.chat_message_images enable row level security;
revoke all on public.chat_message_images from public, anon, authenticated;

create function public.app_get_chat_message_image(
  p_conversation uuid,
  p_message uuid
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  result jsonb;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if not exists (
    select 1 from public.conversations
    where id = p_conversation
      and user_id = u
      and (temporary_until is null or temporary_until > now())
  ) then
    raise exception 'NOT_FOUND';
  end if;

  select jsonb_build_object(
    'mime', img.image_mime,
    'image', encode(img.image_data, 'base64')
  )
    into result
    from public.chat_message_images img
    join public.messages m on m.id = img.message_id
    where img.message_id = p_message
      and m.conversation_id = p_conversation
      and img.user_id = u
      and m.user_id = u;

  if result is null then raise exception 'NOT_FOUND'; end if;
  return result;
end;
$$;

drop function if exists public.app_begin_direct_chat(uuid, text, uuid[], uuid, text, text, boolean);

create function public.app_begin_direct_chat(
  p_conversation uuid,
  p_question text,
  p_documents uuid[],
  p_key uuid,
  p_mode text default 'library',
  p_subject text default null,
  p_has_image boolean default false,
  p_image_base64 text default null,
  p_image_mime text default null,
  p_image_name text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  j public.jobs;
  user_msg uuid;
  assistant_msg uuid;
  versions jsonb;
  owners jsonb;
  has_img boolean := coalesce(p_has_image, false) or p_image_base64 is not null;
  v_image_bytes bytea := null;
  v_doc_attachments jsonb := '[]'::jsonb;
  v_attachments jsonb := '[]'::jsonb;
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

  if p_image_base64 is not null then
    if p_image_mime is null or p_image_mime not in ('image/png', 'image/jpeg', 'image/webp') then
      raise exception 'INVALID_FILE';
    end if;
    begin
      v_image_bytes := decode(p_image_base64, 'base64');
    exception when others then
      raise exception 'INVALID_FILE';
    end;
    if v_image_bytes is null or octet_length(v_image_bytes) not between 12 and 3145728 then
      raise exception 'INVALID_FILE';
    end if;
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

  if cardinality(p_documents) > 0 then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'kind', 'document',
          'id', d.id,
          'name', d.name,
          'file_type', d.file_type
        )
        order by array_position(p_documents, d.id)
      ),
      '[]'::jsonb
    )
      into v_doc_attachments
      from public.documents d
      where d.id = any(p_documents);
  end if;

  v_attachments := v_doc_attachments;
  if v_image_bytes is not null then
    v_attachments := jsonb_build_array(
      jsonb_build_object(
        'kind', 'image',
        'name', coalesce(nullif(left(btrim(p_image_name), 120), ''), 'Ảnh đính kèm'),
        'mime', p_image_mime,
        'size_bytes', octet_length(v_image_bytes)
      )
    ) || v_doc_attachments;
  end if;

  insert into public.messages(conversation_id, user_id, role, content, status, subject, attachments)
    values (p_conversation, u, 'user', trim(p_question), 'completed', p_subject, v_attachments)
    returning id into user_msg;

  if v_image_bytes is not null then
    insert into public.chat_message_images(message_id, user_id, image_mime, image_data)
      values (user_msg, u, p_image_mime, v_image_bytes);
  end if;

  insert into public.messages(conversation_id, user_id, role, status, subject, generation_provider)
    values (p_conversation, u, 'assistant', 'generating', p_subject, 'deploy')
    returning id into assistant_msg;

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

create or replace function public.app_send_message(
  p_conversation uuid,
  p_question text,
  p_documents uuid[],
  p_key uuid,
  p_mode text,
  p_subject text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  j public.jobs;
  user_msg uuid;
  assistant_msg uuid;
  versions jsonb;
  owners jsonb;
  v_doc_attachments jsonb := '[]'::jsonb;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_mode is null or p_mode not in ('documents', 'search', 'research', 'library') then
    raise exception 'INVALID_QUESTION';
  end if;
  if p_subject is not null and p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_SUBJECT';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));
  if not exists(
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
    then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return to_jsonb(j);
  end if;
  perform public.app_require_online();
  if p_key is null or p_question is null or p_documents is null
    or length(trim(p_question)) not between 1 and 2000
    or cardinality(p_documents) > 5
    or (p_mode = 'documents' and cardinality(p_documents) = 0)
    or (p_mode = 'library' and cardinality(p_documents) <> 0)
  then
    raise exception 'INVALID_QUESTION';
  end if;
  perform id from public.documents where id = any(p_documents) order by id for share;
  if (select count(*) from public.documents where id = any(p_documents) and app_private.can_read_document(id)) <> cardinality(p_documents) then
    raise exception 'INVALID_DOCUMENTS';
  end if;
  if p_subject is not null and exists(
    select 1 from public.documents d
    where d.id = any(p_documents) and d.subject <> p_subject
      and not (d.user_id = u and d.file_type in ('pdf', 'png', 'jpg', 'jpeg', 'webp') and d.name like 'Ảnh câu hỏi - %')
  ) then
    raise exception 'DOCUMENT_SUBJECT_MISMATCH';
  end if;
  if exists(select 1 from public.jobs where user_id = u and kind = 'chat' and status in ('queued', 'running')) then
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
    if exists(
      select 1 from app_private.chat_request_log
      where user_id = u and created_at > now() - interval '5 seconds'
    ) then
      raise exception 'RATE_LIMIT_BURST';
    end if;
  end if;

  select jsonb_object_agg(id::text, index_version), jsonb_object_agg(id::text, user_id::text)
    into versions, owners from public.documents where id = any(p_documents);

  if cardinality(p_documents) > 0 then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'kind', 'document',
          'id', d.id,
          'name', d.name,
          'file_type', d.file_type
        )
        order by array_position(p_documents, d.id)
      ),
      '[]'::jsonb
    )
      into v_doc_attachments
      from public.documents d
      where d.id = any(p_documents);
  end if;

  insert into public.messages(conversation_id, user_id, role, content, status, subject, attachments)
    values (p_conversation, u, 'user', trim(p_question), 'completed', p_subject, v_doc_attachments)
    returning id into user_msg;
  insert into public.messages(conversation_id, user_id, role, subject)
    values (p_conversation, u, 'assistant', p_subject)
    returning id into assistant_msg;
  insert into public.jobs(user_id, kind, message_id, request_key, payload)
    values (
      u, 'chat', assistant_msg, p_key,
      jsonb_build_object(
        'conversation_id', p_conversation,
        'question', p_question,
        'user_message_id', user_msg,
        'document_ids', p_documents,
        'versions', versions,
        'owners', owners,
        'mode', p_mode,
        'subject', p_subject,
        'temporary', exists(select 1 from public.conversations where id = p_conversation and temporary_until is not null)
      )
    )
    returning * into j;
  update public.conversations set title = left(trim(p_question), 80)
    where id = p_conversation and title = 'Phiên học mới';
  update public.conversations set temporary_until = now() + interval '1 hour'
    where id = p_conversation and temporary_until is not null;
  perform pgmq.send('study_jobs', jsonb_build_object('job_id', j.id));
  return to_jsonb(j);
end $$;

revoke all on function
  public.app_get_chat_message_image(uuid, uuid),
  public.app_begin_direct_chat(uuid, text, uuid[], uuid, text, text, boolean, text, text, text),
  public.app_send_message(uuid, text, uuid[], uuid, text, text)
  from public, anon, authenticated;

grant execute on function
  public.app_get_chat_message_image(uuid, uuid),
  public.app_begin_direct_chat(uuid, text, uuid[], uuid, text, text, boolean, text, text, text),
  public.app_send_message(uuid, text, uuid[], uuid, text, text)
  to authenticated;
