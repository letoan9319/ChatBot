-- Group chat upgrades (reply, edit, soft-delete/revoke, member pins)
-- and 1-on-1 direct messaging with strict RLS and private notifications.

alter table public.study_group_messages
  add column reply_to_id uuid references public.study_group_messages(id) on delete set null,
  add column edited_at timestamptz,
  add column deleted_at timestamptz,
  add column deleted_by uuid references auth.users(id) on delete set null,
  add column pinned_at timestamptz,
  add column pinned_by uuid references auth.users(id) on delete set null,
  drop constraint study_group_messages_payload_check,
  add constraint study_group_messages_payload_check check (
    length(btrim(content)) <= 2000 and (
      (deleted_at is not null and content = '' and image_data is null and image_mime is null and sticker_id is null and pinned_at is null and pinned_by is null)
      or (
        deleted_at is null and (
          (sticker_id is not null and content = '' and image_data is null and image_mime is null)
          or (sticker_id is null and image_data is null and image_mime is null and length(btrim(content)) >= 1)
          or (sticker_id is null and image_data is not null and image_mime is not null
              and image_mime in ('image/png','image/jpeg','image/webp')
              and octet_length(image_data) between 12 and 524288)
        )
      )
    )
  );

create index study_group_messages_pinned
  on public.study_group_messages(group_id, pinned_at desc, id desc)
  where pinned_at is not null and deleted_at is null;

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

-- Drop prior signatures cleanly before replacing with optional p_reply_to parameter.
drop function if exists app_private.post_group_message(uuid, text, uuid, text);
drop function if exists public.app_post_group_message(uuid, text, uuid);
drop function if exists public.app_post_group_sticker(uuid, text, uuid);
drop function if exists public.app_post_group_image_message(uuid, text, uuid, text, text);

create function app_private.post_group_message(
  p_group uuid,
  p_content text,
  p_key uuid,
  p_sticker text,
  p_reply_to uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.study_group_messages;
  chosen_content text := btrim(p_content);
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_key is null or chosen_content is null or
      (p_sticker is null and length(chosen_content) not between 1 and 2000) or
      (p_sticker is not null and (chosen_content <> '' or p_sticker not in ('thumbs-up','trophy','thinking','reading','hello','celebrate'))) then
    raise exception 'INVALID_GROUP';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('community:' || u::text, 0));
  perform 1 from public.study_groups where id = p_group for update;
  if not found or not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  if p_reply_to is not null and not exists (
    select 1 from public.study_group_messages where id = p_reply_to and group_id = p_group
  ) then
    raise exception 'INVALID_GROUP';
  end if;
  select * into m from public.study_group_messages where user_id = u and key = p_key;
  if found then
    if m.group_id is distinct from p_group
       or m.content is distinct from chosen_content
       or m.image_data is not null
       or m.sticker_id is distinct from p_sticker
       or m.reply_to_id is distinct from p_reply_to then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return app_private.group_message_json(m.id);
  end if;
  if (select count(*) from public.study_group_messages where user_id = u and created_at > clock_timestamp() - interval '1 minute') >= 30 then
    raise exception 'RATE_LIMIT';
  end if;
  insert into public.study_group_messages(group_id, user_id, content, key, sticker_id, reply_to_id)
  values (p_group, u, chosen_content, p_key, p_sticker, p_reply_to)
  returning * into m;
  return app_private.group_message_json(m.id);
end $$;

create function public.app_post_group_message(
  p_group uuid,
  p_content text,
  p_key uuid,
  p_reply_to uuid default null
) returns jsonb
language sql security definer set search_path = '' as $$
  select app_private.post_group_message(p_group, p_content, p_key, null, p_reply_to);
$$;

create function public.app_post_group_sticker(
  p_group uuid,
  p_sticker text,
  p_key uuid,
  p_reply_to uuid default null
) returns jsonb
language sql security definer set search_path = '' as $$
  select app_private.post_group_message(p_group, '', p_key, p_sticker, p_reply_to);
$$;

create function public.app_post_group_image_message(
  p_group uuid,
  p_content text,
  p_key uuid,
  p_image text,
  p_mime text,
  p_reply_to uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.study_group_messages;
  chosen_content text := btrim(p_content);
  image_bytes bytea;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_key is null or chosen_content is null or length(chosen_content) > 2000 then
    raise exception 'INVALID_GROUP';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('community:' || u::text, 0));
  perform 1 from public.study_groups where id = p_group for update;
  if not found or not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  if p_reply_to is not null and not exists (
    select 1 from public.study_group_messages where id = p_reply_to and group_id = p_group
  ) then
    raise exception 'INVALID_GROUP';
  end if;
  if p_image is null or p_mime is null or length(p_image) > 699052
     or p_image !~ '^[A-Za-z0-9+/]+={0,2}$' or length(p_image) % 4 <> 0 then
    raise exception 'INVALID_GROUP_IMAGE';
  end if;
  begin
    image_bytes := decode(p_image, 'base64');
  exception when invalid_parameter_value or invalid_text_representation then
    raise exception 'INVALID_GROUP_IMAGE';
  end;
  if octet_length(image_bytes) not between 12 and 524288 or not (
      (p_mime = 'image/png' and substring(image_bytes from 1 for 8) = decode('89504e470d0a1a0a', 'hex'))
      or (p_mime = 'image/jpeg' and substring(image_bytes from 1 for 3) = decode('ffd8ff', 'hex'))
      or (p_mime = 'image/webp' and substring(image_bytes from 1 for 4) = decode('52494646', 'hex')
          and substring(image_bytes from 9 for 4) = decode('57454250', 'hex'))
  ) then
    raise exception 'INVALID_GROUP_IMAGE';
  end if;
  select * into m from public.study_group_messages where user_id = u and key = p_key;
  if found then
    if m.group_id is distinct from p_group
       or m.content is distinct from chosen_content
       or m.image_data is distinct from image_bytes
       or m.image_mime is distinct from p_mime
       or m.reply_to_id is distinct from p_reply_to then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return app_private.group_message_json(m.id);
  end if;
  if (select count(*) from public.study_group_messages where user_id = u and created_at > clock_timestamp() - interval '1 minute') >= 30 then
    raise exception 'RATE_LIMIT';
  end if;
  insert into public.study_group_messages(group_id, user_id, content, key, image_data, image_mime, reply_to_id)
  values (p_group, u, chosen_content, p_key, image_bytes, p_mime, p_reply_to)
  returning * into m;
  return app_private.group_message_json(m.id);
end $$;

create or replace function public.app_set_group_reaction(p_group uuid, p_message uuid, p_reaction text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_reaction is not null and p_reaction not in ('like','love','laugh','surprised','sad','celebrate') then
    raise exception 'INVALID_GROUP';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('community:' || u::text, 0));
  perform 1 from public.study_groups where id = p_group for update;
  if not found or not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  if not exists (
    select 1 from public.study_group_messages where id = p_message and group_id = p_group and deleted_at is null
  ) then
    raise exception 'NOT_FOUND';
  end if;
  if p_reaction is null then
    delete from app_private.study_group_reactions where message_id = p_message and user_id = u;
  else
    insert into app_private.study_group_reactions(message_id, user_id, reaction)
    values (p_message, u, p_reaction)
    on conflict (message_id, user_id) do update set reaction = excluded.reaction;
  end if;
  return app_private.group_reaction_summary(p_message, u);
end $$;

create or replace function public.app_get_group_message_image(p_group uuid, p_message uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  select jsonb_build_object('mime', image_mime, 'image', encode(image_data, 'base64')) into result
  from public.study_group_messages
  where id = p_message and group_id = p_group and deleted_at is null and image_data is not null;
  if result is null then raise exception 'NOT_FOUND'; end if;
  return result;
end $$;

create function public.app_edit_group_message(p_group uuid, p_message uuid, p_content text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.study_group_messages;
  chosen_content text := btrim(p_content);
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  select * into m from public.study_group_messages where id = p_message and group_id = p_group for update;
  if not found or m.deleted_at is not null then raise exception 'NOT_FOUND'; end if;
  if m.user_id <> u then raise exception 'FORBIDDEN'; end if;
  if m.sticker_id is not null then raise exception 'INVALID_GROUP'; end if;
  if chosen_content is null or length(chosen_content) > 2000 or (m.image_data is null and length(chosen_content) < 1) then
    raise exception 'INVALID_GROUP';
  end if;
  update public.study_group_messages
  set content = chosen_content, edited_at = clock_timestamp()
  where id = p_message;
  return app_private.group_message_json(p_message) ||
    jsonb_build_object('reactions', app_private.group_reaction_summary(p_message, u));
end $$;

create function public.app_delete_group_message(p_group uuid, p_message uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  g_owner uuid;
  m public.study_group_messages;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  select owner_id into g_owner from public.study_groups where id = p_group for update;
  if not found or not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  select * into m from public.study_group_messages where id = p_message and group_id = p_group for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if m.user_id <> u and g_owner <> u then raise exception 'FORBIDDEN'; end if;
  if m.deleted_at is null then
    update public.study_group_messages
    set content = '',
        image_data = null,
        image_mime = null,
        sticker_id = null,
        pinned_at = null,
        pinned_by = null,
        deleted_at = clock_timestamp(),
        deleted_by = u
    where id = p_message;
    delete from app_private.study_group_reactions where message_id = p_message;
  end if;
  return app_private.group_message_json(p_message) || jsonb_build_object('reactions', '[]'::jsonb);
end $$;

create function public.app_group_pinned_messages(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  return coalesce((
    select jsonb_agg(app_private.group_message_json(m.id) order by m.pinned_at desc, m.id desc)
    from (
      select id, pinned_at
      from public.study_group_messages
      where group_id = p_group and pinned_at is not null and deleted_at is null
      order by pinned_at desc, id desc
      limit 5
    ) m
  ), '[]'::jsonb);
end $$;

create function public.app_set_group_pin(p_group uuid, p_message uuid, p_pinned boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.study_group_messages;
  pinned_count integer;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_pinned is null then raise exception 'INVALID_GROUP'; end if;
  perform 1 from public.study_groups where id = p_group for update;
  if not found or not app_private.is_group_member(p_group) then raise exception 'NOT_FOUND'; end if;
  select * into m from public.study_group_messages where id = p_message and group_id = p_group and deleted_at is null for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_pinned then
    if m.pinned_at is null then
      select count(*) into pinned_count
      from public.study_group_messages
      where group_id = p_group and pinned_at is not null and deleted_at is null;
      if pinned_count >= 5 then raise exception 'PIN_LIMIT'; end if;
      update public.study_group_messages
      set pinned_at = clock_timestamp(), pinned_by = u
      where id = p_message;
    end if;
  else
    update public.study_group_messages
    set pinned_at = null, pinned_by = null
    where id = p_message;
  end if;
  return public.app_group_pinned_messages(p_group);
end $$;

revoke all on function app_private.post_group_message(uuid, text, uuid, text, uuid) from public, anon, authenticated;
revoke all on function
  public.app_post_group_message(uuid, text, uuid, uuid),
  public.app_post_group_sticker(uuid, text, uuid, uuid),
  public.app_post_group_image_message(uuid, text, uuid, text, text, uuid),
  public.app_edit_group_message(uuid, uuid, text),
  public.app_delete_group_message(uuid, uuid),
  public.app_group_pinned_messages(uuid),
  public.app_set_group_pin(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function
  public.app_post_group_message(uuid, text, uuid, uuid),
  public.app_post_group_sticker(uuid, text, uuid, uuid),
  public.app_post_group_image_message(uuid, text, uuid, text, text, uuid),
  public.app_edit_group_message(uuid, uuid, text),
  public.app_delete_group_message(uuid, uuid),
  public.app_group_pinned_messages(uuid),
  public.app_set_group_pin(uuid, uuid, boolean)
  to authenticated;

-- Direct 1-on-1 messaging tables, RLS, notifications, and RPCs.

create table public.direct_threads (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  last_message_at timestamptz not null default clock_timestamp(),
  check (user_low < user_high),
  unique (user_low, user_high)
);
create index direct_threads_low on public.direct_threads(user_low, last_message_at desc);
create index direct_threads_high on public.direct_threads(user_high, last_message_at desc);

create table public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.direct_threads(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  content text not null default '',
  image_data bytea,
  image_mime text,
  sticker_id text check (sticker_id in ('thumbs-up','trophy','thinking','reading','hello','celebrate')),
  reply_to_id uuid references public.direct_messages(id) on delete set null,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  key uuid not null,
  unique (sender_id, key),
  constraint direct_messages_payload_check check (
    length(btrim(content)) <= 2000 and (
      (deleted_at is not null and content = '' and image_data is null and image_mime is null and sticker_id is null)
      or (
        deleted_at is null and (
          (sticker_id is not null and content = '' and image_data is null and image_mime is null)
          or (sticker_id is null and image_data is null and image_mime is null and length(btrim(content)) >= 1)
          or (sticker_id is null and image_data is not null and image_mime is not null
              and image_mime in ('image/png','image/jpeg','image/webp')
              and octet_length(image_data) between 12 and 524288)
        )
      )
    )
  )
);
create index direct_messages_thread on public.direct_messages(thread_id, created_at desc, id desc);
create index direct_messages_rate on public.direct_messages(sender_id, created_at desc);

create table app_private.direct_thread_reads (
  thread_id uuid not null references public.direct_threads(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default clock_timestamp(),
  primary key (thread_id, user_id)
);

create function app_private.is_direct_participant(p_thread uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.direct_threads
    where id = p_thread and (user_low = auth.uid() or user_high = auth.uid())
  );
$$;
revoke all on function app_private.is_direct_participant(uuid) from public, anon, authenticated;
grant execute on function app_private.is_direct_participant(uuid) to authenticated;

alter table public.direct_threads enable row level security;
alter table public.direct_messages enable row level security;
alter table app_private.direct_thread_reads enable row level security;

revoke all on public.direct_threads, public.direct_messages, app_private.direct_thread_reads from public, anon, authenticated;
grant select on public.direct_threads, public.direct_messages to authenticated;

create policy direct_threads_participant_read
  on public.direct_threads for select to authenticated
  using ((select auth.uid()) in (user_low, user_high));

create policy direct_messages_participant_read
  on public.direct_messages for select to authenticated
  using (app_private.is_direct_participant(thread_id));

alter table public.notifications
  add column direct_thread_id uuid references public.direct_threads(id) on delete set null,
  drop constraint notifications_kind_check,
  add constraint notifications_kind_check check (
    kind in ('document_ready','document_failed','chat_completed','chat_failed','chat_interrupted','group_message','direct_message')
  );

create function app_private.notify_direct_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
begin
  select case when t.user_low = new.sender_id then t.user_high else t.user_low end
    into recipient
  from public.direct_threads t
  where t.id = new.thread_id;
  if recipient is null or recipient = new.sender_id then return new; end if;
  insert into public.notifications(user_id, kind, title, body, direct_thread_id, event_key)
  values (
    recipient,
    'direct_message',
    'Tin nhắn riêng mới',
    'Bạn có tin nhắn riêng mới từ bạn học.',
    new.thread_id,
    'dm:' || new.id::text
  )
  on conflict (user_id, event_key) do nothing;
  return new;
end $$;
create trigger notify_direct_message after insert on public.direct_messages
for each row execute function app_private.notify_direct_message();
revoke all on function app_private.notify_direct_message() from public, anon, authenticated;

create function app_private.direct_message_json(p_message uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id,
    'thread_id', m.thread_id,
    'user_id', m.sender_id,
    'username', coalesce(p.username, 'Bạn học'),
    'avatar_id', p.avatar_id,
    'content', case when m.deleted_at is not null then '' else m.content end,
    'has_image', m.image_data is not null and m.deleted_at is null,
    'sticker_id', case when m.deleted_at is not null then null else m.sticker_id end,
    'reply_to_id', m.reply_to_id,
    'reply_to', case when r.id is not null then jsonb_build_object(
      'id', r.id,
      'user_id', r.sender_id,
      'username', coalesce(rp.username, 'Bạn học'),
      'content', case when r.deleted_at is not null then '' else left(r.content, 160) end,
      'has_image', r.image_data is not null and r.deleted_at is null,
      'sticker_id', case when r.deleted_at is not null then null else r.sticker_id end,
      'deleted_at', r.deleted_at
    ) else null end,
    'edited_at', m.edited_at,
    'deleted_at', m.deleted_at,
    'created_at', m.created_at
  )
  from public.direct_messages m
  left join public.profiles p on p.id = m.sender_id
  left join public.direct_messages r on r.id = m.reply_to_id and r.thread_id = m.thread_id
  left join public.profiles rp on rp.id = r.sender_id
  where m.id = p_message;
$$;
revoke all on function app_private.direct_message_json(uuid) from public, anon, authenticated;

create function app_private.direct_thread_json(p_thread uuid, p_viewer uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id,
    'created_at', t.created_at,
    'last_message_at', t.last_message_at,
    'peer', jsonb_build_object(
      'id', peer_id,
      'username', coalesce(peer_prof.username, 'Bạn học'),
      'avatar_id', peer_prof.avatar_id
    ),
    'last_message_preview', coalesce((
      select case
        when dm.deleted_at is not null then 'Tin nhắn đã được thu hồi'
        when dm.sticker_id is not null then '[Nhãn dán]'
        when dm.image_data is not null and btrim(dm.content) = '' then '[Hình ảnh]'
        when dm.image_data is not null then '[Ảnh] ' || left(dm.content, 80)
        else left(dm.content, 90)
      end
      from public.direct_messages dm
      where dm.thread_id = t.id
      order by dm.created_at desc, dm.id desc
      limit 1
    ), ''),
    'last_sender_id', (
      select dm.sender_id
      from public.direct_messages dm
      where dm.thread_id = t.id
      order by dm.created_at desc, dm.id desc
      limit 1
    ),
    'unread_count', (
      select count(*)::int
      from public.direct_messages dm
      where dm.thread_id = t.id
        and dm.sender_id <> p_viewer
        and dm.deleted_at is null
        and dm.created_at > coalesce(
          (select tr.last_read_at from app_private.direct_thread_reads tr where tr.thread_id = t.id and tr.user_id = p_viewer),
          '-infinity'::timestamptz
        )
    )
  )
  from public.direct_threads t
  cross join lateral (select case when t.user_low = p_viewer then t.user_high else t.user_low end as peer_id) p_ref
  left join public.profiles peer_prof on peer_prof.id = p_ref.peer_id
  where t.id = p_thread and p_viewer in (t.user_low, t.user_high);
$$;
revoke all on function app_private.direct_thread_json(uuid, uuid) from public, anon, authenticated;

create function public.app_search_learners(p_query text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  term text := lower(btrim(coalesce(p_query, '')));
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', item.id,
      'username', item.username,
      'avatar_id', item.avatar_id
    ) order by item.created_at desc, item.id desc)
    from (
      select id, username, avatar_id, created_at
      from public.profiles
      where id <> u
        and username is not null
        and (term = '' or strpos(lower(username), term) > 0)
      order by created_at desc, id desc
      limit 15
    ) item
  ), '[]'::jsonb);
end $$;

create function public.app_open_direct_thread(p_target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  low_id uuid;
  high_id uuid;
  v_thread_id uuid;
  has_messages boolean;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_target is null or p_target = u then raise exception 'INVALID_INPUT'; end if;
  if not exists (select 1 from auth.users where id = p_target) then raise exception 'NOT_FOUND'; end if;
  low_id := least(u, p_target);
  high_id := greatest(u, p_target);
  perform pg_advisory_xact_lock(hashtextextended('dm:' || low_id::text || ':' || high_id::text, 0));
  insert into public.direct_threads(user_low, user_high)
  values (low_id, high_id)
  on conflict (user_low, user_high) do nothing;
  select id into v_thread_id
  from public.direct_threads
  where user_low = low_id and user_high = high_id;
  select exists (select 1 from public.direct_messages where thread_id = v_thread_id) into has_messages;
  insert into app_private.direct_thread_reads(thread_id, user_id, last_read_at)
  values (v_thread_id, u, case when has_messages then '-infinity'::timestamptz else clock_timestamp() end)
  on conflict (thread_id, user_id) do nothing;
  return app_private.direct_thread_json(v_thread_id, u);
end $$;

create function public.app_list_direct_threads() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  return coalesce((
    select jsonb_agg(app_private.direct_thread_json(t.id, u) order by t.last_message_at desc, t.id desc)
    from (
      select id, last_message_at
      from public.direct_threads dt
      where (dt.user_low = u or dt.user_high = u)
        and (
          exists (select 1 from public.direct_messages dm where dm.thread_id = dt.id)
          or exists (select 1 from app_private.direct_thread_reads tr where tr.thread_id = dt.id and tr.user_id = u)
        )
      order by dt.last_message_at desc, dt.id desc
      limit 50
    ) t
  ), '[]'::jsonb);
end $$;

create function public.app_direct_messages(p_thread uuid, p_before timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_direct_participant(p_thread) then raise exception 'NOT_FOUND'; end if;
  return coalesce((
    select jsonb_agg(app_private.direct_message_json(m.id) order by m.created_at, m.id)
    from (
      select id, created_at
      from public.direct_messages
      where thread_id = p_thread and (p_before is null or created_at < p_before)
      order by created_at desc, id desc
      limit 50
    ) m
  ), '[]'::jsonb);
end $$;

create function public.app_mark_direct_read(p_thread uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_direct_participant(p_thread) then raise exception 'NOT_FOUND'; end if;
  insert into app_private.direct_thread_reads(thread_id, user_id, last_read_at)
  values (p_thread, u, clock_timestamp())
  on conflict (thread_id, user_id) do update
    set last_read_at = greatest(app_private.direct_thread_reads.last_read_at, clock_timestamp());
  update public.notifications
  set read_at = clock_timestamp()
  where user_id = u and direct_thread_id = p_thread and kind = 'direct_message' and read_at is null;
end $$;

create function app_private.post_direct_message(
  p_thread uuid,
  p_content text,
  p_key uuid,
  p_sticker text,
  p_reply_to uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.direct_messages;
  chosen_content text := btrim(p_content);
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_key is null or chosen_content is null or
      (p_sticker is null and length(chosen_content) not between 1 and 2000) or
      (p_sticker is not null and (chosen_content <> '' or p_sticker not in ('thumbs-up','trophy','thinking','reading','hello','celebrate'))) then
    raise exception 'INVALID_INPUT';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('dm_post:' || u::text, 0));
  perform 1 from public.direct_threads where id = p_thread for update;
  if not found or not app_private.is_direct_participant(p_thread) then raise exception 'NOT_FOUND'; end if;
  if p_reply_to is not null and not exists (
    select 1 from public.direct_messages where id = p_reply_to and thread_id = p_thread
  ) then
    raise exception 'INVALID_INPUT';
  end if;
  select * into m from public.direct_messages where sender_id = u and key = p_key;
  if found then
    if m.thread_id is distinct from p_thread
       or m.content is distinct from chosen_content
       or m.image_data is not null
       or m.sticker_id is distinct from p_sticker
       or m.reply_to_id is distinct from p_reply_to then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return app_private.direct_message_json(m.id);
  end if;
  if (select count(*) from public.direct_messages where sender_id = u and created_at > clock_timestamp() - interval '1 minute') >= 30 then
    raise exception 'RATE_LIMIT';
  end if;
  insert into public.direct_messages(thread_id, sender_id, content, key, sticker_id, reply_to_id)
  values (p_thread, u, chosen_content, p_key, p_sticker, p_reply_to)
  returning * into m;
  update public.direct_threads set last_message_at = m.created_at where id = p_thread;
  insert into app_private.direct_thread_reads(thread_id, user_id, last_read_at)
  values (p_thread, u, m.created_at)
  on conflict (thread_id, user_id) do update
    set last_read_at = greatest(app_private.direct_thread_reads.last_read_at, m.created_at);
  return app_private.direct_message_json(m.id);
end $$;

create function public.app_post_direct_message(
  p_thread uuid,
  p_content text,
  p_key uuid,
  p_reply_to uuid default null
) returns jsonb
language sql security definer set search_path = '' as $$
  select app_private.post_direct_message(p_thread, p_content, p_key, null, p_reply_to);
$$;

create function public.app_post_direct_sticker(
  p_thread uuid,
  p_sticker text,
  p_key uuid,
  p_reply_to uuid default null
) returns jsonb
language sql security definer set search_path = '' as $$
  select app_private.post_direct_message(p_thread, '', p_key, p_sticker, p_reply_to);
$$;

create function public.app_post_direct_image_message(
  p_thread uuid,
  p_content text,
  p_key uuid,
  p_image text,
  p_mime text,
  p_reply_to uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.direct_messages;
  chosen_content text := btrim(p_content);
  image_bytes bytea;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if p_key is null or chosen_content is null or length(chosen_content) > 2000 then
    raise exception 'INVALID_INPUT';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('dm_post:' || u::text, 0));
  perform 1 from public.direct_threads where id = p_thread for update;
  if not found or not app_private.is_direct_participant(p_thread) then raise exception 'NOT_FOUND'; end if;
  if p_reply_to is not null and not exists (
    select 1 from public.direct_messages where id = p_reply_to and thread_id = p_thread
  ) then
    raise exception 'INVALID_INPUT';
  end if;
  if p_image is null or p_mime is null or length(p_image) > 699052
     or p_image !~ '^[A-Za-z0-9+/]+={0,2}$' or length(p_image) % 4 <> 0 then
    raise exception 'INVALID_GROUP_IMAGE';
  end if;
  begin
    image_bytes := decode(p_image, 'base64');
  exception when invalid_parameter_value or invalid_text_representation then
    raise exception 'INVALID_GROUP_IMAGE';
  end;
  if octet_length(image_bytes) not between 12 and 524288 or not (
      (p_mime = 'image/png' and substring(image_bytes from 1 for 8) = decode('89504e470d0a1a0a', 'hex'))
      or (p_mime = 'image/jpeg' and substring(image_bytes from 1 for 3) = decode('ffd8ff', 'hex'))
      or (p_mime = 'image/webp' and substring(image_bytes from 1 for 4) = decode('52494646', 'hex')
          and substring(image_bytes from 9 for 4) = decode('57454250', 'hex'))
  ) then
    raise exception 'INVALID_GROUP_IMAGE';
  end if;
  select * into m from public.direct_messages where sender_id = u and key = p_key;
  if found then
    if m.thread_id is distinct from p_thread
       or m.content is distinct from chosen_content
       or m.image_data is distinct from image_bytes
       or m.image_mime is distinct from p_mime
       or m.reply_to_id is distinct from p_reply_to then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return app_private.direct_message_json(m.id);
  end if;
  if (select count(*) from public.direct_messages where sender_id = u and created_at > clock_timestamp() - interval '1 minute') >= 30 then
    raise exception 'RATE_LIMIT';
  end if;
  insert into public.direct_messages(thread_id, sender_id, content, key, image_data, image_mime, reply_to_id)
  values (p_thread, u, chosen_content, p_key, image_bytes, p_mime, p_reply_to)
  returning * into m;
  update public.direct_threads set last_message_at = m.created_at where id = p_thread;
  insert into app_private.direct_thread_reads(thread_id, user_id, last_read_at)
  values (p_thread, u, m.created_at)
  on conflict (thread_id, user_id) do update
    set last_read_at = greatest(app_private.direct_thread_reads.last_read_at, m.created_at);
  return app_private.direct_message_json(m.id);
end $$;

create function public.app_get_direct_message_image(p_thread uuid, p_message uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_direct_participant(p_thread) then raise exception 'NOT_FOUND'; end if;
  select jsonb_build_object('mime', image_mime, 'image', encode(image_data, 'base64')) into result
  from public.direct_messages
  where id = p_message and thread_id = p_thread and deleted_at is null and image_data is not null;
  if result is null then raise exception 'NOT_FOUND'; end if;
  return result;
end $$;

create function public.app_edit_direct_message(p_thread uuid, p_message uuid, p_content text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.direct_messages;
  chosen_content text := btrim(p_content);
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_direct_participant(p_thread) then raise exception 'NOT_FOUND'; end if;
  select * into m from public.direct_messages where id = p_message and thread_id = p_thread for update;
  if not found or m.deleted_at is not null then raise exception 'NOT_FOUND'; end if;
  if m.sender_id <> u then raise exception 'FORBIDDEN'; end if;
  if m.sticker_id is not null then raise exception 'INVALID_INPUT'; end if;
  if chosen_content is null or length(chosen_content) > 2000 or (m.image_data is null and length(chosen_content) < 1) then
    raise exception 'INVALID_INPUT';
  end if;
  update public.direct_messages
  set content = chosen_content, edited_at = clock_timestamp()
  where id = p_message;
  return app_private.direct_message_json(p_message);
end $$;

create function public.app_delete_direct_message(p_thread uuid, p_message uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  m public.direct_messages;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  if not app_private.is_direct_participant(p_thread) then raise exception 'NOT_FOUND'; end if;
  select * into m from public.direct_messages where id = p_message and thread_id = p_thread for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if m.sender_id <> u then raise exception 'FORBIDDEN'; end if;
  if m.deleted_at is null then
    update public.direct_messages
    set content = '',
        image_data = null,
        image_mime = null,
        sticker_id = null,
        deleted_at = clock_timestamp()
    where id = p_message;
  end if;
  return app_private.direct_message_json(p_message);
end $$;

revoke all on function app_private.post_direct_message(uuid, text, uuid, text, uuid) from public, anon, authenticated;
revoke all on function
  public.app_search_learners(text),
  public.app_open_direct_thread(uuid),
  public.app_list_direct_threads(),
  public.app_direct_messages(uuid, timestamptz),
  public.app_mark_direct_read(uuid),
  public.app_post_direct_message(uuid, text, uuid, uuid),
  public.app_post_direct_sticker(uuid, text, uuid, uuid),
  public.app_post_direct_image_message(uuid, text, uuid, text, text, uuid),
  public.app_get_direct_message_image(uuid, uuid),
  public.app_edit_direct_message(uuid, uuid, text),
  public.app_delete_direct_message(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.app_search_learners(text),
  public.app_open_direct_thread(uuid),
  public.app_list_direct_threads(),
  public.app_direct_messages(uuid, timestamptz),
  public.app_mark_direct_read(uuid),
  public.app_post_direct_message(uuid, text, uuid, uuid),
  public.app_post_direct_sticker(uuid, text, uuid, uuid),
  public.app_post_direct_image_message(uuid, text, uuid, text, text, uuid),
  public.app_get_direct_message_image(uuid, uuid),
  public.app_edit_direct_message(uuid, uuid, text),
  public.app_delete_direct_message(uuid, uuid)
  to authenticated;
