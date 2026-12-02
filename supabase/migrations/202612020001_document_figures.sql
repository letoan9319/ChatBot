create table if not exists public.document_figures (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  index_version integer not null default 1,
  page integer not null check (page >= 1),
  ordinal integer not null default 0 check (ordinal >= 0),
  kind text not null check (kind in ('embedded', 'page_snapshot')),
  figure_label text,
  caption text not null default '',
  storage_path text not null,
  storage_provider text not null default 'r2' check (storage_provider in ('r2', 'supabase')),
  mime_type text not null default 'image/png',
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  embedding real[],
  created_at timestamptz not null default now()
);

create index if not exists document_figures_doc_page_idx
  on public.document_figures (document_id, page, ordinal);

create index if not exists document_figures_doc_ver_idx
  on public.document_figures (document_id, index_version);

alter table public.document_figures enable row level security;

drop policy if exists "document_figures_select" on public.document_figures;
create policy "document_figures_select"
  on public.document_figures
  for select
  to authenticated
  using (app_private.can_read_document(document_id));

create or replace function public.app_document_figure(p_document_id uuid, p_figure_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u uuid := auth.uid();
  f public.document_figures;
begin
  if u is null then
    raise exception 'UNAUTHORIZED';
  end if;
  if p_document_id is null or p_figure_id is null then
    raise exception 'NOT_FOUND';
  end if;
  if not app_private.can_read_document(p_document_id) then
    raise exception 'NOT_FOUND';
  end if;
  select * into f
  from public.document_figures
  where id = p_figure_id and document_id = p_document_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  return jsonb_build_object(
    'id', f.id,
    'document_id', f.document_id,
    'page', f.page,
    'kind', f.kind,
    'figure_label', f.figure_label,
    'caption', f.caption,
    'storage_path', f.storage_path,
    'storage_provider', f.storage_provider,
    'mime_type', f.mime_type,
    'width', f.width,
    'height', f.height
  );
end;
$$;

revoke all on function public.app_document_figure(uuid, uuid) from public, anon;
grant execute on function public.app_document_figure(uuid, uuid) to authenticated;
