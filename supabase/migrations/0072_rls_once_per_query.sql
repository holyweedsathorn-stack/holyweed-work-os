-- Access rules: look the signed-in user up once per query, not once per row.
--
-- Policies called current_org_id(), is_manager(), current_employee_id() or
-- auth.uid() directly, so Postgres ran an app_users lookup for every row it
-- checked. Wrapped in (select ...) the answer is worked out once and reused.
-- Who may see or change what is exactly the same.
--
-- Rewrites each policy's own expression in place; safe to run again, since
-- already wrapped calls are left alone.
do $$
declare
  p record;
  fn text;
  q text;
  c text;
  -- a call not already preceded by "select "
  fns text[] := array['current_org_id', 'is_manager', 'current_employee_id', 'current_user_role', 'auth\.uid'];
begin
  for p in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    q := p.qual;
    c := p.with_check;
    foreach fn in array fns loop
      q := regexp_replace(q, '(?<!select )\m(' || fn || '\(\))', '(select \1)', 'gi');
      c := regexp_replace(c, '(?<!select )\m(' || fn || '\(\))', '(select \1)', 'gi');
    end loop;
    if q is distinct from p.qual or c is distinct from p.with_check then
      execute format('alter policy %I on public.%I', p.policyname, p.tablename)
        || case when q is not null then ' using (' || q || ')' else '' end
        || case when c is not null then ' with check (' || c || ')' else '' end;
    end if;
  end loop;
end $$;
