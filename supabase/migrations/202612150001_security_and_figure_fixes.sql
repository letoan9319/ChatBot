-- Harden R2 storage op quota RPC, document_figures grants/version checks,
-- and Supabase Storage figure read authorization.

create or replace function public.app_consume_storage_op(p_kind text, p_count integer default 1)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_count is null or p_count not between 1 and 10 then
    raise exception 'INVALID_INPUT';
  end if;
  return app_private.consume_storage_op(p_kind, p_count);
end;
$$;

-- Prevent authenticated learners from invoking the global quota counter directly via PostgREST.
revoke all on function public.app_consume_storage_op(text, integer) from public, anon, authenticated;
grant execute on function public.app_consume_storage_op(text, integer) to service_role;

-- Align document_figures table privileges and version-scoped RLS with document_chunks.
revoke all on public.document_figures from public, anon, authenticated;
grant select on public.document_figures to authenticated;
grant all on public.document_figures to service_role;

drop policy if exists "document_figures_select" on public.document_figures;
create policy "document_figures_select"
  on public.document_figures
  for select
  to authenticated
  using (app_private.can_read_document(document_id, index_version));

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
  select fig.* into f
  from public.document_figures fig
  join public.documents d on d.id = fig.document_id
  where fig.id = p_figure_id
    and fig.document_id = p_document_id
    and fig.index_version = d.index_version
    and d.status = 'ready';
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

revoke all on function public.app_document_figure(uuid, uuid) from public, anon, authenticated;
grant execute on function public.app_document_figure(uuid, uuid) to authenticated;

-- Allow authorized learners to sign and read figures stored in Supabase Storage as well as primary files.
create or replace function app_private.can_read_file(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    exists(
      select 1 from public.documents d
      where d.storage_path = p_path and d.status = 'ready'
        and (d.user_id = auth.uid() or exists(select 1 from public.knowledge_documents k where k.document_id = d.id))
    )
    or exists(
      select 1 from public.document_figures f
      join public.documents d on d.id = f.document_id
      where f.storage_path = p_path and f.index_version = d.index_version and d.status = 'ready'
        and (d.user_id = auth.uid() or exists(select 1 from public.knowledge_documents k where k.document_id = d.id))
    )
  );
$$;
revoke all on function app_private.can_read_file(text) from public, anon, authenticated;
grant execute on function app_private.can_read_file(text) to authenticated;
