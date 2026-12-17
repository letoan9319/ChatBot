-- Add light/dark theme support to Studio video generation jobs and items.

drop function if exists public.app_enqueue_studio_video(uuid, text, text, text, uuid[], text, text, uuid);

create or replace function public.app_enqueue_studio_video(
  p_conversation uuid,
  p_title text,
  p_topic text,
  p_subject text,
  p_document_ids uuid[],
  p_quality text,
  p_voice text,
  p_key uuid,
  p_theme text default 'dark'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_title text;
  v_topic text;
  v_quality text;
  v_voice text;
  v_theme text;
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
  v_theme := coalesce(nullif(lower(btrim(coalesce(p_theme, ''))), ''), 'dark');
  if v_theme not in ('dark', 'light') then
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
      'voice', v_voice,
      'theme', v_theme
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
    jsonb_build_object('quality', coalesce(v_quality, 'm'), 'voice', v_voice, 'theme', v_theme),
    cardinality(v_docs), j.id, p_key
  )
  returning * into item;

  perform pgmq.send('study_jobs', jsonb_build_object('job_id', j.id));
  return to_jsonb(item);
end;
$$;

revoke all on function public.app_enqueue_studio_video(uuid, text, text, text, uuid[], text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.app_enqueue_studio_video(uuid, text, text, text, uuid[], text, text, uuid, text) to authenticated;
