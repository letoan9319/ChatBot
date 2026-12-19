-- Lecturer role (lecturer), course lesson video metadata (YouTube or R2 MP4),
-- and server-graded 20-question AI exam sessions for the guided course path.

-- 1. Lecturer role RBAC
alter table public.user_roles
  drop constraint if exists user_roles_role_check,
  add constraint user_roles_role_check check (role in ('admin', 'content_manager', 'lecturer'));

create function app_private.is_lecturer(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.has_role(p_user_id, 'lecturer');
$$;

create function app_private.can_manage_course(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is not null and exists (
    select 1 from public.user_roles
    where user_id = p_user_id and role in ('admin', 'lecturer', 'content_manager')
  );
$$;

create or replace function app_private.can_manage_knowledge(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is not null and exists (
    select 1 from public.user_roles
    where user_id = p_user_id and role in ('admin', 'content_manager', 'lecturer')
  );
$$;

revoke all on function
  app_private.is_lecturer(uuid),
  app_private.can_manage_course(uuid),
  app_private.can_manage_knowledge(uuid)
  from public, anon, authenticated;

create or replace function app_private.set_part_publication(p_document_id uuid, p_publish boolean, p_description text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  description text := btrim(coalesce(p_description, ''));
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  -- Keep the role valid through the write, including concurrent role revocation.
  perform 1 from public.user_roles
    where user_id = actor and role in ('admin', 'content_manager', 'lecturer') for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_document_id is null or p_publish is null or length(description) > 2000 then
    raise exception 'INVALID_INPUT';
  end if;

  if p_publish then
    perform 1 from public.documents
      where id = p_document_id and user_id = actor and status = 'ready' for update;
    if not found then raise exception 'DOCUMENT_NOT_PUBLISHABLE'; end if;
    insert into public.knowledge_documents(document_id, description)
      values (p_document_id, description) on conflict (document_id) do nothing;
  else
    perform 1 from public.documents d where d.id = p_document_id
      and exists (select 1 from public.knowledge_documents k where k.document_id = d.id)
      for update of d;
    if not found then return false; end if;
    delete from public.knowledge_documents where document_id = p_document_id;
  end if;

  if not found then return false; end if;
  insert into app_private.knowledge_document_audit(actor_id, document_id, action)
    values (actor, p_document_id, case when p_publish then 'publish' else 'revoke' end);
  return true;
end;
$$;
revoke all on function app_private.set_part_publication(uuid, boolean, text) from public, anon, authenticated;

create or replace function public.app_admin_set_user_role(p_target_user_id uuid, p_role text, p_grant boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  changed integer := 0;
  remaining_admins integer;
  target_username text;
  updated_roles text[];
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('admin_roles', 0));
  perform 1 from public.user_roles
    where user_id = actor and role = 'admin' for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_target_user_id is null or p_grant is null or p_role is null
     or p_role not in ('admin', 'content_manager', 'lecturer') then
    raise exception 'INVALID_INPUT';
  end if;
  perform 1 from auth.users where id = p_target_user_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  select username into target_username from public.profiles where id = p_target_user_id;

  if p_grant then
    insert into public.user_roles(user_id, role)
    values (p_target_user_id, p_role)
    on conflict (user_id, role) do nothing;
    get diagnostics changed = row_count;
  else
    if p_role = 'admin' and exists (
      select 1 from public.user_roles where user_id = p_target_user_id and role = 'admin'
    ) then
      select count(*)::int into remaining_admins
      from public.user_roles
      where role = 'admin' and user_id <> p_target_user_id;
      if remaining_admins < 1 then
        raise exception 'LAST_ADMIN';
      end if;
    end if;
    delete from public.user_roles where user_id = p_target_user_id and role = p_role;
    get diagnostics changed = row_count;
  end if;

  if changed > 0 then
    insert into app_private.admin_audit_log(actor_id, action, target_id, detail)
    values (
      actor,
      case when p_grant then 'grant_role' else 'revoke_role' end,
      p_target_user_id,
      jsonb_build_object('role', p_role, 'target_username', target_username)
    );
  end if;

  select coalesce(array_agg(r.role order by r.role), array[]::text[])
  into updated_roles
  from public.user_roles r
  where r.user_id = p_target_user_id;

  return jsonb_build_object(
    'user_id', p_target_user_id,
    'username', target_username,
    'roles', updated_roles,
    'changed', changed > 0
  );
end;
$$;

create or replace function public.app_admin_overview()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  m text := to_char(now() at time zone 'UTC', 'YYYY-MM');
  lim app_private.storage_quota_limits;
  row_usage app_private.storage_usage_monthly;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  perform 1 from public.user_roles
    where user_id = actor and role = 'admin' for share;
  if not found then raise exception 'FORBIDDEN'; end if;

  select * into lim from app_private.storage_quota_limits where id = 1;
  select * into row_usage from app_private.storage_usage_monthly where month_key = m;

  return jsonb_build_object(
    'counts', jsonb_build_object(
      'users', (select count(*)::int from auth.users),
      'profiles', (select count(*)::int from public.profiles),
      'admins', (select count(*)::int from public.user_roles where role = 'admin'),
      'lecturers', (select count(*)::int from public.user_roles where role = 'lecturer'),
      'content_managers', (select count(*)::int from public.user_roles where role = 'content_manager'),
      'ready_documents', (select count(*)::int from app_private.document_index where status = 'ready' and id = original_id),
      'published_documents', (
        select count(*)::int
        from public.knowledge_documents k
        join app_private.document_index d on d.id = k.document_id and d.id = d.original_id
        where d.status = 'ready'
      ),
      'study_groups', (select count(*)::int from public.study_groups),
      'active_jobs', (select count(*)::int from public.jobs where status in ('queued', 'running'))
    ),
    'storage_quota', jsonb_build_object(
      'month_key', m,
      'used_bytes', (select coalesce(sum(size_bytes), 0)::bigint from public.documents where storage_provider = 'r2' and status <> 'deleted')
        + (select coalesce(sum(size_bytes), 0) from app_private.document_originals),
      'storage_limit_bytes', lim.storage_limit_bytes,
      'storage_free_tier_bytes', lim.storage_free_tier_bytes,
      'class_a_ops', coalesce(row_usage.class_a_ops, 0),
      'class_a_limit', lim.class_a_limit,
      'class_a_free_tier', lim.class_a_free_tier,
      'class_b_ops', coalesce(row_usage.class_b_ops, 0),
      'class_b_limit', lim.class_b_limit,
      'class_b_free_tier', lim.class_b_free_tier,
      'r2_documents', (select count(*)::int from public.documents where storage_provider = 'r2' and status <> 'deleted')
        + (select count(*) from app_private.document_originals),
      'supabase_documents', (select count(*)::int from public.documents where storage_provider = 'supabase' and status <> 'deleted')
    ),
    'recent_audit', coalesce((
      select jsonb_agg(row_to_json(entry) order by entry.created_at desc, entry.id desc)
      from (
        select
          l.id,
          l.actor_id,
          p.username as actor_username,
          l.action,
          l.target_id,
          l.detail,
          l.created_at
        from app_private.admin_audit_log l
        left join public.profiles p on p.id = l.actor_id
        order by l.created_at desc, l.id desc
        limit 20
      ) entry
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function app_private.group_message_json(p_message uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id,
    'group_id', m.group_id,
    'user_id', m.user_id,
    'username', coalesce(p.username, 'Bạn học'),
    'content', case when m.deleted_at is not null then '' else m.content end,
    'created_at', m.created_at,
    'has_image', m.image_data is not null and m.deleted_at is null,
    'sticker_id', case when m.deleted_at is not null then null else m.sticker_id end,
    'avatar_id', p.avatar_id,
    'is_lecturer', exists(
      select 1 from public.user_roles ur
      where ur.user_id = m.user_id and ur.role = 'lecturer'
    ),
    'edited_at', m.edited_at,
    'deleted_at', m.deleted_at,
    'pinned_at', case when m.deleted_at is not null then null else m.pinned_at end,
    'pinned_by', case when m.deleted_at is not null then null else m.pinned_by end,
    'pinned_by_username', case when m.deleted_at is null and m.pinned_by is not null then coalesce(pb.username, 'Bạn học') else null end,
    'reply_to_id', m.reply_to_id,
    'reply_to', case when r.id is not null then jsonb_build_object(
      'id', r.id,
      'user_id', r.user_id,
      'username', coalesce(rp.username, 'Bạn học'),
      'content', case when r.deleted_at is not null then '' else left(r.content, 160) end,
      'has_image', r.image_data is not null and r.deleted_at is null,
      'sticker_id', case when r.deleted_at is not null then null else r.sticker_id end,
      'deleted_at', r.deleted_at
    ) else null end
  )
  from public.study_group_messages m
  left join public.profiles p on p.id = m.user_id
  left join public.profiles pb on pb.id = m.pinned_by
  left join public.study_group_messages r on r.id = m.reply_to_id and r.group_id = m.group_id
  left join public.profiles rp on rp.id = r.user_id
  where m.id = p_message;
$$;
revoke all on function app_private.group_message_json(uuid) from public, anon, authenticated;

create or replace function public.app_group_members(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_group_member(p_group) then raise exception 'FORBIDDEN'; end if;

  return (
    select jsonb_build_object(
      'can_edit', g.owner_id = auth.uid(),
      'members', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.user_id,
          'username', coalesce(p.username, 'Bạn học'),
          'is_owner', m.user_id = g.owner_id,
          'is_lecturer', exists(
            select 1 from public.user_roles ur
            where ur.user_id = m.user_id and ur.role = 'lecturer'
          ),
          'avatar_id', p.avatar_id
        ) order by (m.user_id = g.owner_id) desc, m.joined_at, m.user_id)
        from public.study_group_members m
        left join public.profiles p on p.id = m.user_id
        where m.group_id = g.id
      ), '[]'::jsonb)
    )
    from public.study_groups g where g.id = p_group
  );
end $$;

-- 2. Course lesson videos (YouTube or R2 MP4)
alter table public.course_lessons
  add column if not exists video_provider text check (video_provider is null or video_provider in ('youtube', 'r2')),
  add column if not exists video_url text,
  add column if not exists video_storage_path text,
  add column if not exists video_title text;

alter table public.course_lessons
  drop constraint if exists course_lessons_video_valid_check,
  add constraint course_lessons_video_valid_check check (
    (video_provider is null and video_url is null and video_storage_path is null)
    or (video_provider = 'youtube' and video_url is not null and video_storage_path is null)
    or (video_provider = 'r2' and video_storage_path is not null and video_url is null)
  );

create function app_private.valid_course_video(p_video jsonb)
returns boolean
language sql immutable set search_path = '' as $$
  select p_video is null
    or jsonb_typeof(p_video) = 'null'
    or (
      jsonb_typeof(p_video) = 'object'
      and (not (p_video ? 'title') or jsonb_typeof(p_video->'title') = 'null'
        or (jsonb_typeof(p_video->'title') = 'string' and length(p_video->>'title') <= 200))
      and (
        (
          p_video->>'provider' = 'youtube'
          and jsonb_typeof(p_video->'url') = 'string'
          and length(p_video->>'url') <= 300
          and (p_video->>'url') ~ '^https://(?:www\.|m\.)?(?:youtube\.com/(?:watch\?(?:[^#]*&)?v=|embed/|shorts/)|youtu\.be/)[A-Za-z0-9_-]{11}(?:[?&#].*)?$'
        )
        or (
          p_video->>'provider' = 'r2'
          and jsonb_typeof(p_video->'storage_path') = 'string'
          and length(p_video->>'storage_path') <= 200
          and (p_video->>'storage_path') ~ '^course-videos/(?:calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
        )
      )
    );
$$;

create function app_private.course_lesson_video_json(p_lesson public.course_lessons)
returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when p_lesson.video_provider = 'youtube' and p_lesson.video_url is not null then
      jsonb_build_object(
        'provider', 'youtube',
        'url', p_lesson.video_url,
        'title', coalesce(nullif(btrim(p_lesson.video_title), ''), 'Video bài giảng')
      )
    when p_lesson.video_provider = 'r2' and p_lesson.video_storage_path is not null then
      jsonb_build_object(
        'provider', 'r2',
        'storage_path', p_lesson.video_storage_path,
        'title', coalesce(nullif(btrim(p_lesson.video_title), ''), 'Video bài giảng')
      )
    else null
  end;
$$;

revoke all on function
  app_private.valid_course_video(jsonb),
  app_private.course_lesson_video_json(public.course_lessons)
  from public, anon, authenticated;

create or replace function public.app_course_overview(p_subject text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_subject is null or p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_INPUT';
  end if;
  return jsonb_build_object(
    'published', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lesson_id', l.lesson_id,
        'questions', jsonb_array_length(l.quiz),
        'has_video', l.video_provider is not null
      ) order by l.lesson_id)
      from public.course_lessons l
      where l.status = 'published' and l.lesson_id like p_subject || '.%'
    ), '[]'::jsonb),
    'progress', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lesson_id', p.lesson_id,
        'best_score', p.best_score,
        'attempts', p.attempts,
        'passed_at', p.passed_at
      ) order by p.lesson_id)
      from public.course_progress p
      where p.user_id = actor and p.lesson_id like p_subject || '.%'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.app_course_lesson(p_lesson text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  lesson public.course_lessons;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  select * into lesson from public.course_lessons where lesson_id = p_lesson and status = 'published';
  if not found then return null; end if;
  return jsonb_build_object(
    'lesson_id', lesson.lesson_id,
    'body', lesson.body,
    'sources', lesson.sources,
    'video', app_private.course_lesson_video_json(lesson),
    'published_at', lesson.published_at,
    'quiz', coalesce((
      select jsonb_agg(jsonb_build_object('question', item->'question', 'options', item->'options') order by ordinal)
      from jsonb_array_elements(lesson.quiz) with ordinality as q(item, ordinal)
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.app_manage_course_lessons(p_subject text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.can_manage_course(auth.uid()) then raise exception 'FORBIDDEN'; end if;
  if p_subject is null or p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_INPUT';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'lesson_id', l.lesson_id,
      'body', l.body,
      'quiz', l.quiz,
      'sources', l.sources,
      'video', app_private.course_lesson_video_json(l),
      'status', l.status,
      'updated_at', l.updated_at,
      'published_at', l.published_at
    ) order by l.lesson_id)
    from public.course_lessons l where l.lesson_id like p_subject || '.%'
  ), '[]'::jsonb);
end;
$$;

drop function if exists public.app_save_course_lesson(text, text, jsonb, jsonb, boolean);

create function public.app_save_course_lesson(
  p_lesson text,
  p_body text,
  p_quiz jsonb,
  p_sources jsonb,
  p_publish boolean,
  p_video jsonb default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  saved public.course_lessons;
  v_provider text := null;
  v_url text := null;
  v_storage_path text := null;
  v_title text := null;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  perform 1 from public.user_roles
    where user_id = actor and role in ('admin', 'lecturer', 'content_manager') for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_lesson is null or p_lesson !~ '^(calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?$'
    or p_body is null or length(p_body) > 40000 or p_publish is null
    or not app_private.valid_course_quiz(coalesce(p_quiz, 'null'::jsonb))
    or not app_private.valid_course_video(p_video) then
    raise exception 'INVALID_INPUT';
  end if;
  if not app_private.valid_course_sources(coalesce(p_sources, 'null'::jsonb)) then raise exception 'INVALID_SOURCES'; end if;
  if p_publish and length(btrim(p_body)) = 0 then raise exception 'EMPTY_LESSON'; end if;

  if p_video is not null and jsonb_typeof(p_video) = 'object' then
    v_provider := p_video->>'provider';
    v_title := nullif(btrim(coalesce(p_video->>'title', '')), '');
    if v_provider = 'youtube' then
      v_url := p_video->>'url';
    elsif v_provider = 'r2' then
      v_storage_path := p_video->>'storage_path';
      if split_part(v_storage_path, '/', 2) <> p_lesson then
        raise exception 'INVALID_INPUT';
      end if;
    end if;
  end if;

  insert into public.course_lessons(
    lesson_id, body, quiz, sources, status, updated_by, updated_at, published_at,
    video_provider, video_url, video_storage_path, video_title
  )
  values (
    p_lesson, p_body, p_quiz, p_sources,
    case when p_publish then 'published' else 'draft' end,
    actor, now(), case when p_publish then now() end,
    v_provider, v_url, v_storage_path, v_title
  )
  on conflict (lesson_id) do update set
    body = excluded.body,
    quiz = excluded.quiz,
    sources = excluded.sources,
    status = excluded.status,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at,
    published_at = case when p_publish then now() end,
    video_provider = excluded.video_provider,
    video_url = excluded.video_url,
    video_storage_path = excluded.video_storage_path,
    video_title = excluded.video_title
  returning * into saved;

  return jsonb_build_object(
    'lesson_id', saved.lesson_id,
    'body', saved.body,
    'quiz', saved.quiz,
    'sources', saved.sources,
    'video', app_private.course_lesson_video_json(saved),
    'status', saved.status,
    'updated_at', saved.updated_at,
    'published_at', saved.published_at
  );
end;
$$;

create function public.app_course_lesson_video(p_lesson text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  lesson public.course_lessons;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_lesson is null or p_lesson !~ '^(calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?$' then
    raise exception 'INVALID_INPUT';
  end if;
  select * into lesson from public.course_lessons where lesson_id = p_lesson;
  if not found or lesson.video_provider <> 'r2' or lesson.video_storage_path is null then
    return null;
  end if;
  if lesson.status <> 'published' and not app_private.can_manage_course(actor) then
    raise exception 'FORBIDDEN';
  end if;
  return jsonb_build_object(
    'storage_path', lesson.video_storage_path,
    'title', coalesce(nullif(btrim(lesson.video_title), ''), 'Video bài giảng')
  );
end;
$$;

-- 3. Server-graded 20-question AI exam sessions
create table public.course_quiz_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id text not null
    check (lesson_id ~ '^(calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?$'),
  questions jsonb not null,
  answers integer[],
  score smallint check (score is null or score between 0 and 100),
  passed boolean,
  submitted_at timestamptz,
  created_at timestamptz not null default now()
);

create index course_quiz_sessions_owner_lesson_idx
  on public.course_quiz_sessions(user_id, lesson_id, created_at desc);

alter table public.course_quiz_sessions enable row level security;
revoke all on public.course_quiz_sessions from public, anon, authenticated;

create function app_private.valid_course_exam_questions(p_questions jsonb)
returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_questions) = 'array'
    and jsonb_array_length(p_questions) = 20
    and not exists (
      select 1 from jsonb_array_elements(p_questions) item
      where jsonb_typeof(item) <> 'object'
        or jsonb_typeof(item->'question') is distinct from 'string'
        or length(btrim(item->>'question')) not between 1 and 800
        or jsonb_typeof(item->'options') is distinct from 'array'
        or jsonb_array_length(item->'options') <> 4
        or exists (
          select 1 from jsonb_array_elements(item->'options') opt
          where jsonb_typeof(opt) <> 'string' or length(btrim(opt #>> '{}')) not between 1 and 400
        )
        or jsonb_typeof(item->'correct') is distinct from 'number'
        or (item->>'correct') !~ '^[0-3]$'
        or jsonb_typeof(item->'difficulty') is distinct from 'string'
        or (item->>'difficulty') not in ('easy', 'medium', 'hard')
        or (item ? 'explanation' and jsonb_typeof(item->'explanation') <> 'null'
          and (jsonb_typeof(item->'explanation') <> 'string' or length(item->>'explanation') > 1200))
    );
$$;

revoke all on function app_private.valid_course_exam_questions(jsonb) from public, anon, authenticated;

create function public.app_prepare_course_quiz(p_lesson text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  v_subject text;
  v_body text := '';
  v_chunks jsonb := '[]'::jsonb;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_lesson is null or p_lesson !~ '^(calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?$' then
    raise exception 'INVALID_INPUT';
  end if;

  if not app_private.is_admin(actor) then
    if (
      select count(*) from app_private.chat_request_log
      where user_id = actor
        and created_at >= ((now() at time zone 'Asia/Ho_Chi_Minh')::date::timestamp at time zone 'Asia/Ho_Chi_Minh')
    ) >= 100 then
      raise exception 'RATE_LIMIT_DAILY';
    end if;
    if (
      select count(*) from app_private.chat_request_log
      where user_id = actor and created_at > now() - interval '5 hours'
    ) >= 50 then
      raise exception 'RATE_LIMIT_5H';
    end if;
    if exists (
      select 1 from app_private.chat_request_log
      where user_id = actor and created_at > now() - interval '5 seconds'
    ) then
      raise exception 'RATE_LIMIT_BURST';
    end if;
  end if;

  v_subject := split_part(p_lesson, '.', 1);

  select coalesce(body, '') into v_body
  from public.course_lessons
  where lesson_id = p_lesson and status = 'published';

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', sub.id,
      'document_id', sub.document_id,
      'document_name', sub.document_name,
      'content', sub.content,
      'page', sub.page,
      'section', sub.section,
      'paragraph', sub.paragraph
    ) order by sub.ordinal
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
      dc.ordinal
    from public.knowledge_documents k
    join public.documents d on d.id = k.document_id
    join public.document_chunks dc on dc.document_id = d.id and dc.index_version = d.index_version
    where d.subject = v_subject and d.status = 'ready'
    order by k.published_at desc, dc.ordinal asc
    limit 6
  ) sub;

  return jsonb_build_object(
    'lesson_body', coalesce(v_body, ''),
    'chunks', v_chunks
  );
end;
$$;

create function public.app_create_course_quiz_session(p_lesson text, p_questions jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  v_session public.course_quiz_sessions;
  v_public_questions jsonb;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_lesson is null or p_lesson !~ '^(calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?$'
    or not app_private.valid_course_exam_questions(p_questions) then
    raise exception 'INVALID_INPUT';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));

  insert into public.course_quiz_sessions(user_id, lesson_id, questions)
  values (actor, p_lesson, p_questions)
  returning * into v_session;

  insert into app_private.chat_request_log(job_id, user_id, created_at)
  values (v_session.id, actor, v_session.created_at)
  on conflict (job_id) do nothing;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'question', item->'question',
      'options', item->'options',
      'difficulty', item->'difficulty'
    ) order by ordinal
  ), '[]'::jsonb)
  into v_public_questions
  from jsonb_array_elements(v_session.questions) with ordinality as q(item, ordinal);

  return jsonb_build_object(
    'session_id', v_session.id,
    'lesson_id', v_session.lesson_id,
    'created_at', v_session.created_at,
    'questions', v_public_questions
  );
end;
$$;

create function public.app_get_active_course_quiz(p_lesson text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  v_session public.course_quiz_sessions;
  v_public_questions jsonb;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_lesson is null or p_lesson !~ '^(calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?$' then
    raise exception 'INVALID_INPUT';
  end if;

  select * into v_session
  from public.course_quiz_sessions
  where user_id = actor and lesson_id = p_lesson and submitted_at is null
  order by created_at desc
  limit 1;
  if not found then return null; end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'question', item->'question',
      'options', item->'options',
      'difficulty', item->'difficulty'
    ) order by ordinal
  ), '[]'::jsonb)
  into v_public_questions
  from jsonb_array_elements(v_session.questions) with ordinality as q(item, ordinal);

  return jsonb_build_object(
    'session_id', v_session.id,
    'lesson_id', v_session.lesson_id,
    'created_at', v_session.created_at,
    'questions', v_public_questions
  );
end;
$$;

create function public.app_submit_course_quiz_session(p_session uuid, p_answers integer[])
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  v_session public.course_quiz_sessions;
  v_total integer;
  v_correct_count integer := 0;
  v_score integer;
  v_results jsonb := '[]'::jsonb;
  item jsonb;
  idx integer;
  right_answer integer;
  chosen_answer integer;
  is_correct boolean;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_session is null then raise exception 'INVALID_INPUT'; end if;

  select * into v_session
  from public.course_quiz_sessions
  where id = p_session and user_id = actor
  for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.submitted_at is not null then raise exception 'ALREADY_SUBMITTED'; end if;

  v_total := jsonb_array_length(v_session.questions);
  if p_answers is null or coalesce(array_length(p_answers, 1), 0) <> v_total then
    raise exception 'INVALID_INPUT';
  end if;

  for idx in 0 .. v_total - 1 loop
    item := v_session.questions -> idx;
    right_answer := (item->>'correct')::integer;
    chosen_answer := p_answers[idx + 1];
    is_correct := coalesce(chosen_answer = right_answer, false);
    if is_correct then v_correct_count := v_correct_count + 1; end if;
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'correct', is_correct,
      'answer', right_answer,
      'explanation', coalesce(item->>'explanation', ''),
      'difficulty', item->>'difficulty'
    ));
  end loop;

  v_score := round(100.0 * v_correct_count / v_total);

  update public.course_quiz_sessions
  set answers = p_answers,
      score = v_score,
      passed = (v_score >= 70),
      submitted_at = now()
  where id = v_session.id;

  insert into public.course_progress(user_id, lesson_id, best_score, attempts, passed_at, last_attempt_at)
  values (actor, v_session.lesson_id, v_score, 1, case when v_score >= 70 then now() end, now())
  on conflict (user_id, lesson_id) do update set
    best_score = greatest(public.course_progress.best_score, excluded.best_score),
    attempts = least(public.course_progress.attempts + 1, 1000000),
    passed_at = coalesce(public.course_progress.passed_at, excluded.passed_at),
    last_attempt_at = excluded.last_attempt_at;

  return jsonb_build_object(
    'session_id', v_session.id,
    'score', v_score,
    'correct_count', v_correct_count,
    'total', v_total,
    'passed', v_score >= 70,
    'results', v_results
  );
end;
$$;

-- 4. Managed document edit and delete RPCs
alter table app_private.knowledge_document_audit
  drop constraint if exists knowledge_document_audit_action_check,
  add constraint knowledge_document_audit_action_check
    check (action in ('publish', 'revoke', 'update', 'delete'));

alter table app_private.admin_audit_log
  drop constraint if exists admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
    check (action in ('grant_role', 'revoke_role', 'delete_group', 'update_document', 'delete_document'));

create function public.app_manage_list_documents(p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  lim integer := coalesce(p_limit, 100);
  v_is_admin boolean;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if not exists (
    select 1 from public.user_roles
    where user_id = actor and role in ('admin', 'content_manager')
  ) then
    raise exception 'FORBIDDEN';
  end if;
  if lim not between 1 and 200 then
    raise exception 'INVALID_INPUT';
  end if;

  v_is_admin := app_private.is_admin(actor);

  return coalesce((
    select jsonb_agg(row_to_json(item) order by item.created_at desc, item.id desc)
    from (
      select
        d.id,
        d.name,
        d.subject,
        d.file_type,
        d.status,
        d.size_bytes,
        d.created_at,
        d.user_id as owner_id,
        p.username as owner_username,
        d.page_count is not null as managed
      from app_private.document_index d
      left join public.profiles p on p.id = d.user_id
      where d.id = d.original_id
        and d.status <> 'deleted'
        and d.name not like 'Ảnh câu hỏi - %'
        and not exists (
          select 1 from public.knowledge_documents k where k.document_id = d.id
        )
        and not (d.user_id = actor and d.status = 'ready')
        and (
          v_is_admin
          or d.user_id = actor
          or exists (select 1 from public.user_roles ur where ur.user_id = d.user_id)
          or exists (select 1 from app_private.knowledge_document_audit a where a.document_id = d.id)
        )
      order by d.created_at desc, d.id desc
      limit lim
    ) item
  ), '[]'::jsonb);
end;
$$;

create function public.app_manage_update_document(
  p_document_id uuid,
  p_name text,
  p_subject text,
  p_description text default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_description text := case when p_description is null then null else btrim(p_description) end;
  v_root_id uuid;
  v_member_ids uuid[];
  v_root app_private.document_index;
  v_is_published boolean;
  v_is_admin boolean;
  v_is_cm boolean;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  perform 1 from public.user_roles
    where user_id = actor and role in ('admin', 'content_manager', 'lecturer') for share;
  if not found then raise exception 'FORBIDDEN'; end if;

  if p_document_id is null
     or length(v_name) not between 1 and 180
     or v_name like 'Ảnh câu hỏi - %'
     or p_subject is null
     or p_subject not in ('calculus', 'linear-algebra', 'physics')
     or (v_description is not null and length(v_description) > 2000) then
    raise exception 'INVALID_INPUT';
  end if;

  v_root_id := coalesce(
    (select original_id from app_private.document_parts where document_id = p_document_id),
    p_document_id
  );

  select array_agg(id order by id)
  into v_member_ids
  from public.documents
  where id = v_root_id
     or id in (select document_id from app_private.document_parts where original_id = v_root_id);

  if v_member_ids is null or cardinality(v_member_ids) = 0 then
    raise exception 'NOT_FOUND';
  end if;

  perform id from public.documents where id = any(v_member_ids) order by id for update;

  select * into v_root
  from app_private.document_index
  where id = v_root_id and status <> 'deleted';
  if not found then
    raise exception 'NOT_FOUND';
  end if;

  v_is_published := exists (
    select 1 from public.knowledge_documents k where k.document_id = any(v_member_ids)
  );
  v_is_admin := app_private.is_admin(actor);
  v_is_cm := app_private.has_role(actor, 'content_manager');

  if not (
    v_is_admin
    or v_root.user_id = actor
    or v_is_published
    or (
      v_is_cm
      and (
        exists (select 1 from public.user_roles ur where ur.user_id = v_root.user_id)
        or exists (select 1 from app_private.knowledge_document_audit a where a.document_id = v_root_id)
      )
    )
  ) then
    raise exception 'FORBIDDEN';
  end if;

  update public.documents
  set subject = p_subject
  where id = any(v_member_ids);

  if exists (select 1 from app_private.document_originals where id = v_root_id) then
    update app_private.document_originals
    set name = v_name
    where id = v_root_id;
  else
    update public.documents
    set name = v_name
    where id = v_root_id;
  end if;

  if v_is_published and v_description is not null then
    update public.knowledge_documents
    set description = v_description
    where document_id = any(v_member_ids);
  end if;

  insert into app_private.knowledge_document_audit(actor_id, document_id, action)
  values (actor, v_root_id, 'update');

  insert into app_private.admin_audit_log(actor_id, action, target_id, detail)
  values (
    actor,
    'update_document',
    v_root_id,
    jsonb_build_object(
      'name', v_name,
      'previous_name', v_root.name,
      'subject', p_subject,
      'previous_subject', v_root.subject,
      'published', v_is_published
    )
  );

  return jsonb_build_object(
    'id', v_root_id,
    'name', v_name,
    'subject', p_subject,
    'description', coalesce(v_description, '')
  );
end;
$$;

create function public.app_manage_delete_document(p_document_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  v_root_id uuid;
  v_member_ids uuid[];
  v_root app_private.document_index;
  v_is_published boolean;
  v_is_admin boolean;
  v_is_cm boolean;
  v_storage_objects jsonb := '[]'::jsonb;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  perform 1 from public.user_roles
    where user_id = actor and role in ('admin', 'content_manager', 'lecturer') for share;
  if not found then raise exception 'FORBIDDEN'; end if;

  if p_document_id is null then
    raise exception 'INVALID_INPUT';
  end if;

  v_root_id := coalesce(
    (select original_id from app_private.document_parts where document_id = p_document_id),
    p_document_id
  );

  select array_agg(id order by id)
  into v_member_ids
  from public.documents
  where id = v_root_id
     or id in (select document_id from app_private.document_parts where original_id = v_root_id);

  if v_member_ids is null or cardinality(v_member_ids) = 0 then
    return jsonb_build_object('deleted', false, 'storage_objects', '[]'::jsonb);
  end if;

  perform id from public.documents where id = any(v_member_ids) order by id for update;

  select * into v_root
  from app_private.document_index
  where id = v_root_id;
  if not found or v_root.status = 'deleted' then
    return jsonb_build_object('deleted', false, 'storage_objects', '[]'::jsonb);
  end if;

  v_is_published := exists (
    select 1 from public.knowledge_documents k where k.document_id = any(v_member_ids)
  );
  v_is_admin := app_private.is_admin(actor);
  v_is_cm := app_private.has_role(actor, 'content_manager');

  if not (
    v_is_admin
    or v_root.user_id = actor
    or (
      v_is_cm
      and (
        v_is_published
        or exists (select 1 from public.user_roles ur where ur.user_id = v_root.user_id)
        or exists (select 1 from app_private.knowledge_document_audit a where a.document_id = v_root_id)
      )
    )
  ) then
    raise exception 'FORBIDDEN';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'storage_path', obj.storage_path,
        'storage_provider', obj.storage_provider
      )
    ),
    '[]'::jsonb
  )
  into v_storage_objects
  from (
    select distinct s.storage_path, s.storage_provider
    from (
      select o.storage_path, 'r2'::text as storage_provider
      from app_private.document_originals o
      where o.id = v_root_id
      union all
      select d.storage_path, d.storage_provider
      from public.documents d
      where d.id = any(v_member_ids)
      union all
      select f.storage_path, f.storage_provider
      from public.document_figures f
      where f.document_id = any(v_member_ids)
    ) s
    where s.storage_path is not null and btrim(s.storage_path) <> ''
  ) obj;

  delete from public.knowledge_documents where document_id = any(v_member_ids);
  delete from app_private.document_parts where original_id = v_root_id;
  delete from app_private.document_originals where id = v_root_id;
  delete from public.document_figures where document_id = any(v_member_ids);
  delete from public.document_chunks where document_id = any(v_member_ids);

  update public.jobs
  set status = 'failed',
      error = 'DOCUMENT_DELETED',
      finished_at = now(),
      lease_token = null
  where document_id = any(v_member_ids)
    and kind in ('ingest', 'delete')
    and status in ('queued', 'running');

  update public.documents
  set status = 'deleted',
      error = null
  where id = any(v_member_ids);

  insert into app_private.knowledge_document_audit(actor_id, document_id, action)
  values (actor, v_root_id, 'delete');

  insert into app_private.admin_audit_log(actor_id, action, target_id, detail)
  values (
    actor,
    'delete_document',
    v_root_id,
    jsonb_build_object(
      'name', v_root.name,
      'subject', v_root.subject,
      'was_published', v_is_published,
      'owner_id', v_root.user_id
    )
  );

  return jsonb_build_object(
    'deleted', true,
    'name', v_root.name,
    'storage_objects', v_storage_objects
  );
end;
$$;

revoke all on function
  public.app_save_course_lesson(text, text, jsonb, jsonb, boolean, jsonb),
  public.app_course_lesson_video(text),
  public.app_prepare_course_quiz(text),
  public.app_create_course_quiz_session(text, jsonb),
  public.app_get_active_course_quiz(text),
  public.app_submit_course_quiz_session(uuid, integer[]),
  public.app_manage_list_documents(integer),
  public.app_manage_update_document(uuid, text, text, text),
  public.app_manage_delete_document(uuid)
  from public, anon, authenticated;

grant execute on function
  public.app_save_course_lesson(text, text, jsonb, jsonb, boolean, jsonb),
  public.app_course_lesson_video(text),
  public.app_prepare_course_quiz(text),
  public.app_create_course_quiz_session(text, jsonb),
  public.app_get_active_course_quiz(text),
  public.app_submit_course_quiz_session(uuid, integer[]),
  public.app_manage_list_documents(integer),
  public.app_manage_update_document(uuid, text, text, text),
  public.app_manage_delete_document(uuid)
  to authenticated;
