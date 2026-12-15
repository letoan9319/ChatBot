-- An original keeps the ID of its first indexed part. Files and vector IDs remain immutable.
create table app_private.document_originals (
  id uuid primary key references public.documents on delete cascade,
  name text not null check (length(name) between 1 and 180),
  storage_path text not null unique,
  size_bytes bigint not null check (size_bytes > 0),
  page_count int not null check (page_count > 0),
  file_type text not null default 'pdf' check (file_type in ('pdf','jpg','jpeg','png','webp'))
);
create table app_private.document_parts (
  document_id uuid primary key references public.documents on delete cascade,
  original_id uuid not null references app_private.document_originals on delete cascade,
  page_offset int not null check (page_offset >= 0),
  unique (original_id, page_offset),
  check ((page_offset = 0) = (document_id = original_id))
);
-- Only the worker receives the expanded scope. The public job stays idempotent
-- and contains at most five IDs, even for a book with dozens of parts.
create table app_private.chat_document_scopes (
  job_id uuid primary key references public.jobs on delete cascade,
  scope jsonb not null
);
alter table app_private.document_originals enable row level security;
alter table app_private.document_parts enable row level security;
alter table app_private.chat_document_scopes enable row level security;
revoke all on app_private.document_originals, app_private.document_parts, app_private.chat_document_scopes
  from public, anon, authenticated;

create view app_private.document_index as
  select d.id, d.user_id, d.subject, d.status, d.index_version, coalesce(o.file_type,d.file_type) as file_type, d.created_at, d.error,
    coalesce(o.id,d.id) as original_id, coalesce(o.name,d.name) as name,
    coalesce(o.size_bytes,d.size_bytes) as size_bytes, coalesce(o.storage_path,d.storage_path) as storage_path,
    case when o.id is null then d.storage_provider else 'r2' end as storage_provider,
    o.page_count, coalesce(p.page_offset,0) as page_offset
  from public.documents d left join app_private.document_parts p on p.document_id=d.id
  left join app_private.document_originals o on o.id=p.original_id;
revoke all on app_private.document_index from public, anon, authenticated;

-- Do not expose a private chapter if publication was interrupted or access changed.
create function app_private.can_read_original(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select app_private.can_read_document(p_id) and not exists(
    select 1 from app_private.document_parts p where p.original_id=p_id
      and not app_private.can_read_document(p.document_id)
  )
$$;
revoke all on function app_private.can_read_original(uuid) from public, anon, authenticated;

create function app_private.is_indexed_part(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from app_private.document_parts where document_id=p_id)
$$;
revoke all on function app_private.is_indexed_part(uuid) from public, anon, authenticated;
grant execute on function app_private.is_indexed_part(uuid) to authenticated;

alter policy documents_read on public.documents using (
  user_id=(select auth.uid()) and not app_private.is_indexed_part(id)
);
alter policy chunks_read on public.document_chunks using (
  exists (select 1 from public.user_roles where user_id=(select auth.uid()) and role='admin')
  and app_private.can_read_document(document_id,index_version)
);

create or replace function public.app_list_knowledge_documents() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  return coalesce((select jsonb_agg(row_to_json(t) order by t.published_at desc,t.id) from (
    select d.id,d.name,d.subject,d.file_type,d.size_bytes,d.status,d.created_at,d.page_count,
      null::text as error,k.description,k.published_at,'knowledge'::text as scope
    from public.knowledge_documents k join app_private.document_index d on d.id=k.document_id
    where d.id=d.original_id and d.status='ready' and app_private.can_read_original(d.id)
  ) t),'[]'::jsonb);
end $$;

create function public.app_list_my_documents() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  return coalesce((select jsonb_agg(row_to_json(t) order by t.created_at desc,t.id) from (
    select id,name,subject,file_type,size_bytes,status,created_at,page_count,error,
      page_count is not null as managed
    from app_private.document_index
    where user_id=auth.uid() and id=original_id and status<>'deleted'
  ) t),'[]'::jsonb);
end $$;
revoke all on function public.app_list_my_documents() from public,anon,authenticated;
grant execute on function public.app_list_my_documents() to authenticated;

create or replace function public.app_get_document(p_id uuid,p_chunk uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d app_private.document_index; snippet jsonb; admin boolean:=app_private.is_admin(auth.uid());
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  select root.* into d from app_private.document_index part
    join app_private.document_index root on root.id=part.original_id
    where part.id=p_id and root.status not in ('deleted','deleting')
      and (root.user_id=auth.uid() or app_private.can_read_original(root.id));
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_chunk is not null or admin then
    select jsonb_build_object('page',c.page+i.page_offset,'section',c.section,'paragraph',c.paragraph)
      || case when admin then jsonb_build_object('id',c.id,'content',c.content) else '{}'::jsonb end
      into snippet from app_private.document_index i join public.document_chunks c on c.document_id=i.id
      where i.original_id=d.id and c.user_id=i.user_id and c.index_version=i.index_version
        and i.status='ready' and (p_chunk is null or c.id=p_chunk)
      order by i.page_offset,c.ordinal limit 1;
  end if;
  return jsonb_build_object('id',d.id,'name',d.name,'subject',d.subject,'file_type',d.file_type,
    'size_bytes',d.size_bytes,'status',d.status,'created_at',d.created_at,'error',d.error,'page_count',d.page_count,
    'scope',case when exists(select 1 from public.knowledge_documents where document_id=d.id) then 'knowledge' else 'personal' end,
    'description',coalesce((select description from public.knowledge_documents where document_id=d.id),''),
    'can_view_ocr',admin,'excerpt',snippet,'requested_chunk_available',p_chunk is null or snippet is not null);
end $$;

create or replace function public.app_document_file(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d app_private.document_index;
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  select * into d from app_private.document_index where id=p_id;
  if not found or not app_private.can_read_original(d.original_id) then raise exception 'NOT_FOUND'; end if;
  return jsonb_build_object('name',d.name,'file_type',d.file_type,'storage_path',d.storage_path,
    'storage_provider',d.storage_provider,'page_count',d.page_count);
end $$;

create or replace function public.app_get_document_ocr(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare root uuid; text_value text;
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_admin(auth.uid()) then raise exception 'FORBIDDEN'; end if;
  select original_id into root from app_private.document_index where id=p_id;
  if not found or not app_private.can_read_original(root) then raise exception 'NOT_FOUND'; end if;
  select string_agg(case when page is null then content else format('## Trang %s%s%s',page,E'\n\n',content) end,
      E'\n\n' order by page,first_ordinal) into text_value from (
    select c.page+i.page_offset as page,min(c.ordinal) as first_ordinal,
      string_agg(c.content,E'\n\n' order by i.page_offset,c.ordinal) as content
    from app_private.document_index i join public.document_chunks c on c.document_id=i.id
    where i.original_id=root and c.user_id=i.user_id and c.index_version=i.index_version
    group by c.page+i.page_offset
  ) pages;
  if text_value is null then raise exception 'OCR_UNAVAILABLE'; end if;
  return jsonb_build_object('text',text_value);
end $$;
revoke all on function public.app_get_document_ocr(uuid) from public,anon,authenticated;
grant execute on function public.app_get_document_ocr(uuid) to authenticated;

-- Apply the existing ownership, role lock and audit checks to every part in one transaction.
alter function app_private.set_knowledge_publication(uuid,boolean,text) rename to set_part_publication;
revoke all on function app_private.set_part_publication(uuid,boolean,text) from public,anon,authenticated;
create function app_private.set_knowledge_publication(p_document_id uuid,p_publish boolean,p_description text)
returns boolean language plpgsql security definer set search_path='' as $$
declare part uuid; changed boolean:=false;
begin
  if not app_private.is_indexed_part(p_document_id) then
    return app_private.set_part_publication(p_document_id,p_publish,p_description);
  end if;
  for part in select document_id from app_private.document_parts where original_id=(
    select original_id from app_private.document_parts where document_id=p_document_id
  ) order by document_id loop
    changed:=app_private.set_part_publication(part,p_publish,p_description) or changed;
  end loop;
  return changed;
end $$;
revoke all on function app_private.set_knowledge_publication(uuid,boolean,text) from public,anon,authenticated;
grant execute on function app_private.set_knowledge_publication(uuid,boolean,text) to authenticated;

create function app_private.snapshot_chat_documents() returns trigger
language plpgsql security definer set search_path='' as $$
declare ids uuid[]; scope jsonb;
begin
  select array_agg(value::uuid) into ids from jsonb_array_elements_text(new.payload->'document_ids');
  if not exists(select 1 from app_private.document_parts where document_id=any(ids)) then return new; end if;
  if exists(select 1 from app_private.document_parts where document_id=any(ids) and document_id<>original_id)
    then raise exception 'INVALID_DOCUMENTS'; end if;
  select array_agg(id order by id) into ids from app_private.document_index where original_id=any(ids);
  perform id from public.documents where id=any(ids) order by id for share;
  if exists(select 1 from unnest(ids) as t(id) where not app_private.can_read_document(t.id))
    then raise exception 'INVALID_DOCUMENTS'; end if;
  select jsonb_build_object('document_ids',ids,'versions',jsonb_object_agg(id::text,index_version),
    'owners',jsonb_object_agg(id::text,user_id::text)) into scope from public.documents where id=any(ids);
  insert into app_private.chat_document_scopes values(new.id,scope);
  return new;
end $$;
revoke all on function app_private.snapshot_chat_documents() from public,anon,authenticated;
create trigger snapshot_chat_documents after insert on public.jobs for each row
  when (new.kind='chat') execute function app_private.snapshot_chat_documents();

-- A managed book must be withdrawn as a whole, never deleted one index file at a time.
create function app_private.protect_indexed_part() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if app_private.is_indexed_part(old.id) then raise exception 'INVALID_STATE'; end if;
  return new;
end $$;
revoke all on function app_private.protect_indexed_part() from public,anon,authenticated;
create trigger protect_indexed_part before update of status on public.documents
  for each row when (new.status='deleting') execute function app_private.protect_indexed_part();

create or replace function app_private.check_r2_storage_capacity(p_additional_bytes bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  lim app_private.storage_quota_limits;
  used_bytes bigint;
begin
  if p_additional_bytes is null or p_additional_bytes < 0 then
    raise exception 'INVALID_INPUT';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('r2_storage_quota', 0));
  select * into lim from app_private.storage_quota_limits where id = 1;
  select coalesce(sum(size_bytes), 0)::bigint
  into used_bytes
  from public.documents
  where storage_provider = 'r2' and status <> 'deleted';

  used_bytes := used_bytes + (select coalesce(sum(size_bytes),0) from app_private.document_originals);
  if used_bytes + p_additional_bytes > lim.storage_limit_bytes then
    raise exception 'STORAGE_QUOTA_REACHED';
  end if;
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
      'content_managers', (select count(*)::int from public.user_roles where role = 'content_manager'),
      'ready_documents', (select count(*)::int from app_private.document_index where status = 'ready' and id=original_id),
      'published_documents', (
        select count(*)::int
        from public.knowledge_documents k
        join app_private.document_index d on d.id=k.document_id and d.id=d.original_id
        where d.status = 'ready'
      ),
      'study_groups', (select count(*)::int from public.study_groups),
      'active_jobs', (select count(*)::int from public.jobs where status in ('queued', 'running'))
    ),
    'storage_quota', jsonb_build_object(
      'month_key', m,
      'used_bytes', (select coalesce(sum(size_bytes), 0)::bigint from public.documents where storage_provider = 'r2' and status <> 'deleted')
        + (select coalesce(sum(size_bytes),0) from app_private.document_originals),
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

-- Resolve saved references at read time. The learner's revision, notes and
-- original list of IDs remain untouched until the learner saves a change.
create function public.app_list_learning_plans() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',p.id,'revision',p.revision,'mode',p.mode,
    'content',case when jsonb_typeof(p.content->'documents')='array' then
      jsonb_set(p.content,'{documents}',coalesce((
        select jsonb_agg(doc order by pos) from (
          select coalesce(m.original_id::text,item.doc) doc,min(item.pos) pos
          from jsonb_array_elements_text(p.content->'documents') with ordinality item(doc,pos)
          left join app_private.document_parts m on m.document_id::text=item.doc
            and app_private.can_read_original(m.original_id)
          group by coalesce(m.original_id::text,item.doc)
        ) ids
      ),'[]'::jsonb))
    else p.content end
  ) order by p.created_at desc,p.id) from (
    select * from public.learning_plans where user_id=auth.uid() order by created_at desc,id limit 50
  ) p),'[]'::jsonb);
end $$;
revoke all on function public.app_list_learning_plans() from public,anon,authenticated;
grant execute on function public.app_list_learning_plans() to authenticated;

-- Document moderators do not get course drafts or answer keys.
create or replace function public.app_manage_course_lessons(p_subject text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_admin(auth.uid()) then raise exception 'FORBIDDEN'; end if;
  if p_subject is null or p_subject not in ('calculus', 'linear-algebra', 'physics') then
    raise exception 'INVALID_INPUT';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('lesson_id', lesson_id, 'body', body, 'quiz', quiz, 'sources', sources,
      'status', status, 'updated_at', updated_at, 'published_at', published_at) order by lesson_id)
    from public.course_lessons where lesson_id like p_subject || '.%'
  ), '[]'::jsonb);
end;
$$;

create or replace function public.app_save_course_lesson(
  p_lesson text, p_body text, p_quiz jsonb, p_sources jsonb, p_publish boolean
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  saved public.course_lessons;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  -- Keep the role valid through the write, including concurrent role revocation.
  perform 1 from public.user_roles
    where user_id = actor and role = 'admin' for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_lesson is null or p_lesson !~ '^(calculus|linear-algebra|physics)\.c[1-9][0-9]?\.l[1-9][0-9]?$'
    or p_body is null or length(p_body) > 40000 or p_publish is null
    or not app_private.valid_course_quiz(coalesce(p_quiz, 'null'::jsonb)) then
    raise exception 'INVALID_INPUT';
  end if;
  if not app_private.valid_course_sources(coalesce(p_sources, 'null'::jsonb)) then raise exception 'INVALID_SOURCES'; end if;
  if p_publish and length(btrim(p_body)) = 0 then raise exception 'EMPTY_LESSON'; end if;

  insert into public.course_lessons(lesson_id, body, quiz, sources, status, updated_by, updated_at, published_at)
  values (p_lesson, p_body, p_quiz, p_sources, case when p_publish then 'published' else 'draft' end,
    actor, now(), case when p_publish then now() end)
  on conflict (lesson_id) do update set
    body = excluded.body, quiz = excluded.quiz, sources = excluded.sources, status = excluded.status,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at,
    published_at = case when p_publish then now() end
  returning * into saved;
  return jsonb_build_object('lesson_id', saved.lesson_id, 'body', saved.body, 'quiz', saved.quiz,
    'sources', saved.sources, 'status', saved.status, 'updated_at', saved.updated_at,
    'published_at', saved.published_at);
end;
$$;

-- Figure captions can include raw OCR. Expose only the image and original page.
revoke select on public.document_figures from authenticated;
grant select (id, document_id) on public.document_figures to authenticated;

create or replace function public.app_document_figure(p_document_id uuid, p_figure_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  select jsonb_build_object('id', f.id, 'document_id', d.original_id, 'page', f.page+d.page_offset,
    'storage_path', f.storage_path, 'storage_provider', f.storage_provider, 'mime_type', f.mime_type,
    'width', f.width, 'height', f.height, 'kind', f.kind, 'figure_label', f.figure_label,
    'caption', case when app_private.is_admin(auth.uid()) then f.caption end)
  into result from public.document_figures f join app_private.document_index d on d.id=f.document_id
  where f.id=p_figure_id and p_document_id in (d.id,d.original_id)
    and f.index_version=d.index_version and d.status='ready' and app_private.can_read_original(d.original_id);
  if not found then raise exception 'NOT_FOUND'; end if;
  return result;
end $$;

create or replace function app_private.can_read_file(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    exists(
      select 1 from public.documents d
      where d.storage_path = p_path and not app_private.is_indexed_part(d.id) and d.status = 'ready'
        and (d.user_id = auth.uid() or exists(select 1 from public.knowledge_documents k where k.document_id = d.id))
    )
    or exists(
      select 1 from public.document_figures f
      join app_private.document_index d on d.id = f.document_id
      where f.storage_path = p_path and f.index_version = d.index_version and d.status = 'ready'
        and app_private.can_read_original(d.original_id)
    )
  );
$$;
