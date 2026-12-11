-- Self-study practice tests generated from a plan's documents and answered by the learner.
-- Scores are computed here from the stored items, never taken from the client.

create table public.practice_attempts (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan_id uuid not null references public.learning_plans(id) on delete cascade,
  scope text not null check (length(btrim(scope)) between 1 and 200),
  total smallint not null check (total between 1 and 20),
  correct smallint not null check (correct between 0 and total),
  items jsonb not null check (jsonb_typeof(items) = 'array' and octet_length(items::text) <= 80000),
  created_at timestamptz not null default now()
);
create index practice_attempts_plan on public.practice_attempts(plan_id, created_at desc);

alter table public.practice_attempts enable row level security;
revoke all on public.practice_attempts from public, anon, authenticated;
grant select, delete on public.practice_attempts to authenticated;
create policy practice_attempts_read_own on public.practice_attempts for select to authenticated
  using (user_id = (select auth.uid()));
create policy practice_attempts_delete_own on public.practice_attempts for delete to authenticated
  using (user_id = (select auth.uid()));

create function public.app_record_practice(p_id uuid, p_plan uuid, p_scope text, p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  total integer;
  right_count integer;
  saved public.practice_attempts;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_id is null or p_scope is null or length(btrim(p_scope)) not between 1 and 200
    or p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) not between 1 and 20
    or octet_length(p_items::text) > 80000
  then
    raise exception 'INVALID_INPUT';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) item
    where jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item->'question') is distinct from 'string'
      or length(btrim(item->>'question')) not between 1 and 600
      or jsonb_typeof(item->'options') is distinct from 'array'
      or jsonb_array_length(item->'options') not between 2 and 5
      or exists (
        select 1 from jsonb_array_elements(item->'options') opt
        where jsonb_typeof(opt) <> 'string' or length(btrim(opt #>> '{}')) not between 1 and 300
      )
      or (item->>'correct') !~ '^[0-9]$'
      or (item->>'correct')::integer >= jsonb_array_length(item->'options')
      or (item ? 'explanation' and (jsonb_typeof(item->'explanation') <> 'string' or length(item->>'explanation') > 1000))
      or not (item ? 'answer')
      or (jsonb_typeof(item->'answer') <> 'null'
        and ((item->>'answer') !~ '^[0-9]$' or (item->>'answer')::integer >= jsonb_array_length(item->'options')))
  ) then
    raise exception 'INVALID_INPUT';
  end if;
  perform 1 from public.learning_plans where id = p_plan and user_id = actor and mode = 'self' for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  total := jsonb_array_length(p_items);
  select count(*) into right_count from jsonb_array_elements(p_items) item
    where jsonb_typeof(item->'answer') = 'number' and (item->>'answer')::integer = (item->>'correct')::integer;

  insert into public.practice_attempts(id, user_id, plan_id, scope, total, correct, items)
  values (p_id, actor, p_plan, btrim(p_scope), total, right_count, p_items)
  on conflict (id) do nothing;
  select * into saved from public.practice_attempts where id = p_id and user_id = actor;
  if not found then raise exception 'IDEMPOTENCY_CONFLICT'; end if;

  -- Keep the 50 most recent attempts per plan.
  delete from public.practice_attempts where plan_id = p_plan and id in (
    select id from public.practice_attempts where plan_id = p_plan order by created_at desc, id offset 50
  );
  insert into public.study_activity_days(user_id, study_date, first_completed_at)
  values (actor, app_private.study_today(), clock_timestamp())
  on conflict (user_id, study_date) do nothing;
  return jsonb_build_object('id', saved.id, 'plan_id', saved.plan_id, 'scope', saved.scope, 'total', saved.total,
    'correct', saved.correct, 'items', saved.items, 'created_at', saved.created_at);
end;
$$;

revoke all on function public.app_record_practice(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.app_record_practice(uuid, uuid, text, jsonb) to authenticated;
