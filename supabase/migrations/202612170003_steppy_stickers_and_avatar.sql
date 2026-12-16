-- Expand built-in avatars to include Steppy and replace legacy 6-item
-- sticker allowlists with all 38 Steppy static and animated stickers.

create or replace function app_private.is_valid_sticker_id(p_sticker text) returns boolean
language sql immutable set search_path = '' as $$
  select p_sticker in (
    -- Animated (12)
    'wave', 'love', 'sob', 'dance', 'typing', 'sleepy',
    'panic', 'peek', 'cheer', 'snack', 'confused', 'hug',
    -- Memes (8)
    'flop', 'rage-typing', 'low-battery', 'blanket',
    'sulk', 'slipper', 'deadline', 'petrified',
    -- Study static (18)
    'backpack', 'focus', 'streak', 'tea', 'nap', 'book-peek',
    'thumbs-up', 'celebrate', 'puzzled', 'practice', 'trophy', 'star',
    'hello', 'thinking', 'hint', 'teach', 'reading', 'laptop'
  );
$$;

do $$
declare
  rec record;
begin
  for rec in
    select
      n.nspname as schema_name,
      c.relname as table_name,
      con.conname as constraint_name
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class c on c.oid = con.conrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum = any(con.conkey)
    where con.contype = 'c'
      and array_length(con.conkey, 1) = 1
      and n.nspname = 'public'
      and (
        (c.relname = 'profiles' and a.attname = 'avatar_id')
        or (c.relname in ('study_group_messages', 'direct_messages') and a.attname = 'sticker_id')
      )
  loop
    execute format(
      'alter table %I.%I drop constraint if exists %I',
      rec.schema_name,
      rec.table_name,
      rec.constraint_name
    );
  end loop;
end $$;

alter table public.profiles
  add constraint profiles_avatar_id_check check (
    avatar_id in ('steppy', 'frog', 'owl', 'rabbit', 'cat', 'capybara', 'axolotl')
  );

alter table public.study_group_messages
  add constraint study_group_messages_sticker_id_check check (
    sticker_id in (
      'wave', 'love', 'sob', 'dance', 'typing', 'sleepy',
      'panic', 'peek', 'cheer', 'snack', 'confused', 'hug',
      'flop', 'rage-typing', 'low-battery', 'blanket',
      'sulk', 'slipper', 'deadline', 'petrified',
      'backpack', 'focus', 'streak', 'tea', 'nap', 'book-peek',
      'thumbs-up', 'celebrate', 'puzzled', 'practice', 'trophy', 'star',
      'hello', 'thinking', 'hint', 'teach', 'reading', 'laptop'
    )
  );

alter table public.direct_messages
  add constraint direct_messages_sticker_id_check check (
    sticker_id in (
      'wave', 'love', 'sob', 'dance', 'typing', 'sleepy',
      'panic', 'peek', 'cheer', 'snack', 'confused', 'hug',
      'flop', 'rage-typing', 'low-battery', 'blanket',
      'sulk', 'slipper', 'deadline', 'petrified',
      'backpack', 'focus', 'streak', 'tea', 'nap', 'book-peek',
      'thumbs-up', 'celebrate', 'puzzled', 'practice', 'trophy', 'star',
      'hello', 'thinking', 'hint', 'teach', 'reading', 'laptop'
    )
  );

create or replace function public.app_set_avatar(p_avatar text) returns text
language plpgsql security definer set search_path = '' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null then raise exception 'UNAUTHORIZED'; end if;
  if p_avatar is not null and p_avatar not in ('steppy', 'frog', 'owl', 'rabbit', 'cat', 'capybara', 'axolotl') then
    raise exception 'INVALID_AVATAR';
  end if;
  update public.profiles set avatar_id = p_avatar where id = viewer;
  if not found then raise exception 'NOT_FOUND'; end if;
  return p_avatar;
end $$;

create or replace function app_private.post_group_message(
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
      (p_sticker is not null and (chosen_content <> '' or not app_private.is_valid_sticker_id(p_sticker))) then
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

create or replace function app_private.post_direct_message(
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
      (p_sticker is not null and (chosen_content <> '' or not app_private.is_valid_sticker_id(p_sticker))) then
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

revoke all on function
  app_private.is_valid_sticker_id(text),
  app_private.post_group_message(uuid, text, uuid, text, uuid),
  app_private.post_direct_message(uuid, text, uuid, text, uuid)
  from public, anon, authenticated;

revoke all on function public.app_set_avatar(text) from public, anon, authenticated;
grant execute on function public.app_set_avatar(text) to authenticated;
