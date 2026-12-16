-- Add Deploy.com worker heartbeat provider, multi-window AI rate limits
-- (1 req/5s burst, 50 req/5h sliding, 100 req/VN calendar day) with admin
-- exemption, 48-hour log retention, and user quota inspection RPC.

alter table public.worker_heartbeats
  drop constraint if exists worker_heartbeats_ai_provider_check;

alter table public.worker_heartbeats
  add constraint worker_heartbeats_ai_provider_check
    check (ai_provider in ('ollama', 'openrouter', 'deploy'));

create or replace function public.app_ai_provider() returns text
language sql stable security definer set search_path = public
as $$
  select case
    when ai_provider = 'deploy' and chat_fallback_enabled then 'deploy_with_ollama_fallback'
    when ai_provider = 'ollama' and chat_fallback_enabled then 'ollama_with_openrouter_fallback'
    else ai_provider
  end
  from public.worker_heartbeats
  where last_seen > now() - interval '60 seconds'
  order by last_seen desc
  limit 1;
$$;
revoke all on function public.app_ai_provider() from public, anon;
grant execute on function public.app_ai_provider() to authenticated;

create or replace function app_private.purge_expired_chats() returns void
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
begin
  for owner_id in select distinct user_id from public.conversations
    where temporary_until <= now() order by user_id limit 500
  loop
    perform app_private.delete_chat(owner_id, null, true);
  end loop;
  delete from app_private.chat_request_log where created_at < now() - interval '48 hours';
end $$;
revoke all on function app_private.purge_expired_chats() from public, anon, authenticated;

create or replace function public.app_get_ai_quota() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_now timestamptz := now();
  v_exempt boolean;
  v_day_start timestamptz;
  v_day_reset timestamptz;
  burst_used integer := 0;
  burst_latest timestamptz;
  burst_reset_at timestamptz;
  burst_retry integer := 0;
  w5h_used integer := 0;
  w5h_oldest timestamptz;
  w5h_reset_at timestamptz;
  w5h_retry integer := 0;
  daily_used integer := 0;
  daily_retry integer := 0;
  v_blocked_by text := null;
  v_retry_after integer := 0;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  v_exempt := app_private.is_admin(u);
  v_day_start := ((v_now at time zone 'Asia/Ho_Chi_Minh')::date::timestamp at time zone 'Asia/Ho_Chi_Minh');
  v_day_reset := (((v_now at time zone 'Asia/Ho_Chi_Minh')::date + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh');

  select count(*)::integer, max(created_at)
    into burst_used, burst_latest
    from app_private.chat_request_log
    where user_id = u and created_at > v_now - interval '5 seconds';

  if burst_used >= 1 and burst_latest is not null then
    burst_reset_at := burst_latest + interval '5 seconds';
    burst_retry := greatest(1, ceil(extract(epoch from (burst_reset_at - v_now)))::integer);
  end if;

  select count(*)::integer, min(created_at)
    into w5h_used, w5h_oldest
    from app_private.chat_request_log
    where user_id = u and created_at > v_now - interval '5 hours';

  if w5h_oldest is not null then
    w5h_reset_at := w5h_oldest + interval '5 hours';
    if w5h_used >= 50 then
      w5h_retry := greatest(1, ceil(extract(epoch from (w5h_reset_at - v_now)))::integer);
    end if;
  end if;

  select count(*)::integer
    into daily_used
    from app_private.chat_request_log
    where user_id = u and created_at >= v_day_start;

  if daily_used >= 100 then
    daily_retry := greatest(1, ceil(extract(epoch from (v_day_reset - v_now)))::integer);
  end if;

  if not v_exempt then
    if daily_used >= 100 then
      v_blocked_by := 'daily';
    elsif w5h_used >= 50 then
      v_blocked_by := 'window_5h';
    elsif burst_used >= 1 then
      v_blocked_by := 'burst';
    end if;
    if v_blocked_by is not null then
      v_retry_after := greatest(burst_retry, w5h_retry, daily_retry);
    end if;
  end if;

  return jsonb_build_object(
    'exempt', v_exempt,
    'limited', v_blocked_by is not null,
    'blocked_by', v_blocked_by,
    'retry_after_seconds', v_retry_after,
    'timezone', 'Asia/Ho_Chi_Minh',
    'burst', jsonb_build_object(
      'used', burst_used,
      'limit', 1,
      'remaining', greatest(0, 1 - burst_used),
      'window_seconds', 5,
      'reset_at', burst_reset_at
    ),
    'window_5h', jsonb_build_object(
      'used', w5h_used,
      'limit', 50,
      'remaining', greatest(0, 50 - w5h_used),
      'window_seconds', 18000,
      'reset_at', w5h_reset_at
    ),
    'daily', jsonb_build_object(
      'used', daily_used,
      'limit', 100,
      'remaining', greatest(0, 100 - daily_used),
      'reset_at', v_day_reset
    )
  );
end $$;
revoke all on function public.app_get_ai_quota() from public, anon, authenticated;
grant execute on function public.app_get_ai_quota() to authenticated;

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
  insert into public.messages(conversation_id, user_id, role, content, status, subject)
    values (p_conversation, u, 'user', trim(p_question), 'completed', p_subject)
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
revoke all on function public.app_send_message(uuid, text, uuid[], uuid, text, text) from public, anon, authenticated;
grant execute on function public.app_send_message(uuid, text, uuid[], uuid, text, text) to authenticated;
