-- Self-study flashcards with Leitner spaced repetition.
-- Cards live outside the 24 KB plan document so a plan can hold hundreds of them.
-- Review scheduling runs only in app_review_card; learners edit card text directly under RLS.

create table public.study_cards (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan_id uuid not null references public.learning_plans(id) on delete cascade,
  front text not null check (length(btrim(front)) between 1 and 500),
  back text not null check (length(btrim(back)) between 1 and 1000),
  box smallint not null default 0 check (box between 0 and 5),
  due_on date not null default (now() at time zone 'Asia/Ho_Chi_Minh')::date,
  reviews integer not null default 0 check (reviews >= 0),
  lapses integer not null default 0 check (lapses >= 0),
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index study_cards_due on public.study_cards(user_id, due_on, box);
create index study_cards_plan on public.study_cards(plan_id, created_at);

alter table public.study_cards enable row level security;
revoke all on public.study_cards from public, anon, authenticated;
grant select, delete on public.study_cards to authenticated;
grant update(front, back) on public.study_cards to authenticated;

create policy study_cards_read_own on public.study_cards for select to authenticated
  using (user_id = (select auth.uid()));
create policy study_cards_update_own on public.study_cards for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy study_cards_delete_own on public.study_cards for delete to authenticated
  using (user_id = (select auth.uid()));

create function app_private.study_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Ho_Chi_Minh')::date;
$$;
revoke all on function app_private.study_today() from public, anon, authenticated;

-- Add up to 50 cards to an owned plan. Client-generated ids make retries idempotent.
create function public.app_add_cards(p_plan uuid, p_cards jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  added integer;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_plan is null or p_cards is null or jsonb_typeof(p_cards) <> 'array'
    or jsonb_array_length(p_cards) not between 1 and 50
    or exists (
      select 1 from jsonb_array_elements(p_cards) item
      where jsonb_typeof(item) <> 'object'
        or (item->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or jsonb_typeof(item->'front') is distinct from 'string'
        or jsonb_typeof(item->'back') is distinct from 'string'
        or length(btrim(item->>'front')) not between 1 and 500
        or length(btrim(item->>'back')) not between 1 and 1000
    ) then
    raise exception 'INVALID_INPUT';
  end if;
  -- Lock the plan so concurrent batches cannot exceed the limits together.
  perform 1 from public.learning_plans where id = p_plan and user_id = actor and mode = 'self' for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if (select count(*) from public.study_cards where plan_id = p_plan) + jsonb_array_length(p_cards) > 500
    or (select count(*) from public.study_cards where user_id = actor) + jsonb_array_length(p_cards) > 5000 then
    raise exception 'CARD_LIMIT';
  end if;
  insert into public.study_cards(id, user_id, plan_id, front, back)
  select (item->>'id')::uuid, actor, p_plan, btrim(item->>'front'), btrim(item->>'back')
  from jsonb_array_elements(p_cards) item
  on conflict (id) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;

-- Leitner schedule: again -> box 1, due today; hard -> same box, half interval; good -> next box.
create function public.app_review_card(p_card uuid, p_grade text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  today date := app_private.study_today();
  intervals integer[] := array[1, 3, 7, 16, 35];
  card public.study_cards;
  next_box smallint;
  next_due date;
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  if p_grade is null or p_grade not in ('again', 'hard', 'good') then raise exception 'INVALID_INPUT'; end if;
  select * into card from public.study_cards where id = p_card and user_id = actor for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_grade = 'again' then
    next_box := 1;
    next_due := today;
  elsif p_grade = 'hard' then
    next_box := greatest(card.box, 1);
    next_due := today + greatest(1, intervals[next_box] / 2);
  else
    next_box := least(card.box + 1, 5);
    next_due := today + intervals[next_box];
  end if;
  update public.study_cards set
    box = next_box,
    due_on = next_due,
    reviews = reviews + 1,
    lapses = lapses + case when p_grade = 'again' and card.box > 0 then 1 else 0 end,
    last_reviewed_at = clock_timestamp()
  where id = p_card;
  -- Reviewing counts as a learning day for the streak.
  insert into public.study_activity_days(user_id, study_date, first_completed_at)
  values (actor, today, clock_timestamp())
  on conflict (user_id, study_date) do nothing;
  return jsonb_build_object('id', p_card, 'box', next_box, 'due_on', next_due);
end;
$$;

-- Per-plan totals for the caller's cards.
create function public.app_card_summary()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  today date := app_private.study_today();
begin
  if actor is null then raise exception 'UNAUTHORIZED'; end if;
  return jsonb_build_object(
    'today', today,
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object('plan_id', plan_id, 'total', total, 'due', due, 'learned', learned)
        order by plan_id)
      from (
        select plan_id, count(*) as total, count(*) filter (where due_on <= today) as due,
          count(*) filter (where box >= 3) as learned
        from public.study_cards where user_id = actor group by plan_id
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function
  public.app_add_cards(uuid, jsonb),
  public.app_review_card(uuid, text),
  public.app_card_summary()
  from public, anon;
grant execute on function
  public.app_add_cards(uuid, jsonb),
  public.app_review_card(uuid, text),
  public.app_card_summary()
  to authenticated;

-- Move cards from existing self-study plans into the new table, due today.
insert into public.study_cards(id, user_id, plan_id, front, back)
select gen_random_uuid(), p.user_id, p.id, left(btrim(card->>'front'), 500), left(btrim(card->>'back'), 1000)
from public.learning_plans p
cross join lateral jsonb_array_elements(coalesce(p.content->'cards', '[]'::jsonb)) card
where p.mode = 'self'
  and jsonb_typeof(card) = 'object'
  and length(btrim(coalesce(card->>'front', ''))) > 0
  and length(btrim(coalesce(card->>'back', ''))) > 0;
