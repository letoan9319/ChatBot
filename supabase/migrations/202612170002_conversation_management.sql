-- Support pinning, renaming, and unread toggling on personal conversations.

alter table public.conversations
  add column if not exists pinned_at timestamptz,
  add column if not exists unread boolean not null default false;

create index if not exists conversations_owner_pinned
  on public.conversations(user_id, pinned_at desc nulls last, created_at desc);

create function public.app_update_conversation(
  p_conversation uuid,
  p_title text default null,
  p_pinned boolean default null,
  p_unread boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_title text := null;
  c public.conversations;
begin
  if u is null then raise exception 'UNAUTHORIZED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));

  if p_title is null and p_pinned is null and p_unread is null then
    raise exception 'INVALID_INPUT';
  end if;

  if p_title is not null then
    v_title := btrim(p_title);
    if length(v_title) not between 1 and 120 then
      raise exception 'INVALID_INPUT';
    end if;
  end if;

  update public.conversations
  set
    title = coalesce(v_title, title),
    pinned_at = case
      when p_pinned is true then coalesce(pinned_at, now())
      when p_pinned is false then null
      else pinned_at
    end,
    unread = coalesce(p_unread, unread)
  where id = p_conversation
    and user_id = u
    and temporary_until is null
  returning * into c;

  if not found then raise exception 'NOT_FOUND'; end if;

  return jsonb_build_object(
    'id', c.id,
    'title', c.title,
    'created_at', c.created_at,
    'pinned_at', c.pinned_at,
    'unread', c.unread
  );
end;
$$;

revoke all on function public.app_update_conversation(uuid, text, boolean, boolean)
  from public, anon, authenticated;

grant execute on function public.app_update_conversation(uuid, text, boolean, boolean)
  to authenticated;
