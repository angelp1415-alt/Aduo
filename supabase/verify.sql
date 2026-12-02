-- verify.sql: comprobaciones de SOLO LECTURA tras aplicar apply-all.sql (o las migraciones 0100..0600).
-- Ninguna sentencia modifica datos ni esquema (solo SELECT sobre catalogos). Se puede correr en produccion.
--
-- USO EN EL SQL EDITOR DE SUPABASE: el editor muestra solo el resultado de la ULTIMA sentencia.
--   * Ejecutar el archivo completo => ves la seccion 10 (RESUMEN, una fila por chequeo, columna ok).
--   * Para ver el detalle de una seccion: seleccionar solo esa consulta y "Run selected".
-- Convencion: ok = true es lo esperado; ok = false es un problema; ok = NULL es "sin datos" (revisar a mano).
-- Escrito sin BD disponible: NO ejecutado. Si una consulta da error de sintaxis, es un bug de este archivo.

-- =====================================================================================================
-- 1) RLS activo por tabla (schemas public y private)
-- Esperado: las 8 tablas de public con rls_enabled = true; private.invitation_attempts con true.
--   force_rls = false en todas (decision documentada en auditoria I-1). relkind 'v' = vistas (RLS no aplica).
--   owner = 'postgres' en todo.
-- =====================================================================================================
select n.nspname as schema, c.relname as objeto, c.relkind,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls,
       pg_get_userbyid(c.relowner) as owner
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm')
order by n.nspname, c.relkind, c.relname;

-- =====================================================================================================
-- 2) Politicas por tabla
-- 2a) Detalle. Esperado (cmd por tabla): couples SELECT,UPDATE; couple_members SELECT,UPDATE;
--     budget_groups/categories/expenses/goals SELECT,INSERT,UPDATE,DELETE; monthly_snapshots SELECT,INSERT,UPDATE;
--     invitations SELECT. Todas con roles = {authenticated}. Total 24 politicas.
-- =====================================================================================================
select tablename, policyname, cmd, roles, qual as using_expr, with_check
from pg_policies
where schemaname = 'public'
order by tablename, cmd, policyname;

-- 2b) Conteo por tabla. Esperado: couples 2, couple_members 2, budget_groups 4, categories 4, expenses 4,
--     goals 4, monthly_snapshots 3, invitations 1 (suma 24). Una tabla con 0 = RLS la deja sin acceso (ok para
--     operaciones sin politica; solo deberia pasar con INSERT/DELETE de couples/couple_members/invitations).
select c.relname as tabla, count(p.policyname) as politicas
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
left join pg_policies p on p.schemaname = 'public' and p.tablename = c.relname
where c.relkind in ('r', 'p')
group by c.relname
order by c.relname;

-- 2c) Politicas que alcanzan a anon o PUBLIC. Esperado: 0 filas.
select tablename, policyname, roles
from pg_policies
where schemaname = 'public' and roles && array['anon', 'public']::name[];

-- =====================================================================================================
-- 3) Grants efectivos de anon / authenticated sobre tablas y vistas de public
-- 3a) Nivel TABLA (has_table_privilege no cuenta privilegios de columna).
--     Esperado authenticated: couples SELECT; couple_members SELECT; budget_groups, categories, expenses, goals
--     SELECT,INSERT,DELETE; monthly_snapshots SELECT,INSERT; invitations (nada a nivel tabla);
--     v_monthly_group_totals y v_monthly_totals SELECT. Esperado anon: privs = NULL en todas.
--     Nunca debe aparecer TRUNCATE, REFERENCES ni TRIGGER.
-- =====================================================================================================
select c.relname as objeto, c.relkind, r.role,
       string_agg(p.priv, ',' order by p.priv) filter (where has_table_privilege(r.role, c.oid, p.priv)) as privs_tabla
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
cross join (values ('anon'), ('authenticated')) as r(role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p(priv)
where c.relkind in ('r', 'p', 'v', 'm', 'f')
group by c.relname, c.relkind, r.role
order by c.relname, r.role;

-- 3b) Nivel COLUMNA para authenticated: columnas actualizables. Esperado:
--     couples (name); couple_members (display_name, monthly_income);
--     budget_groups (name, kind, sort_order); categories (group_id, name, planned_amount, frequency, is_active, sort_order);
--     expenses (category_id, paid_by, amount, spent_on, note); goals (name, target_total, monthly_contribution, accumulated);
--     monthly_snapshots (total_income, total_planned, total_spent, surplus, details); invitations (ninguna).
--     NUNCA: couple_id, user_id, created_by, id, created_at, updated_at, monthly_amount (generada).
select c.relname as tabla,
       string_agg(a.attname, ', ' order by a.attnum) as columnas_update
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
where c.relkind in ('r', 'p') and has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE')
group by c.relname
order by c.relname;

-- 3c) anon: cualquier privilegio (tabla o columna) sobre cualquier objeto de public. Esperado: 0 filas.
select c.relname as objeto, c.relkind
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
  and (has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
       or has_table_privilege('anon', c.oid, 'DELETE,TRUNCATE,TRIGGER'));

-- 3d) ACL cruda (para cruzar con lo anterior). Esperado: sin entradas 'anon=' ni 'authenticated=' con
--     privilegios de mas; el duenio (postgres) y service_role aparecen con ALL (service_role salta RLS, es normal).
select c.relname, c.relkind, c.relacl
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
where c.relkind in ('r', 'p', 'v')
order by c.relname;

-- =====================================================================================================
-- 4) code_hash no legible
-- 4a) Esperado: las 4 columnas = false (anon y authenticated, tabla y columna). service_role = true es normal.
-- =====================================================================================================
select r.role,
       has_table_privilege(r.role, 'public.invitations', 'SELECT')                 as select_tabla_completa,
       has_column_privilege(r.role, 'public.invitations', 'code_hash', 'SELECT')    as select_code_hash,
       has_column_privilege(r.role, 'public.invitations', 'code_hash', 'UPDATE')    as update_code_hash,
       has_column_privilege(r.role, 'public.invitations', 'code_hash', 'INSERT')    as insert_code_hash
from (values ('anon'), ('authenticated')) as r(role);

-- 4b) Columnas legibles de invitations para authenticated. Esperado exactamente 7:
--     couple_id, created_at, created_by, expires_at, id, used_at, used_by (sin code_hash).
select a.attname as columna_legible
from pg_attribute a
where a.attrelid = 'public.invitations'::regclass and a.attnum > 0 and not a.attisdropped
  and has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')
order by a.attname;

-- =====================================================================================================
-- 5) Funciones SECURITY DEFINER y permisos de ejecucion
-- 5a) Esperado: prosecdef = true para is_couple_member, seed_couple_template, create_couple, create_invitation,
--     accept_invitation; config = {search_path=""} en TODAS; owner = postgres.
--     EXECUTE: create_couple / create_invitation / accept_invitation: anon = false, authenticated = true.
--              private.is_couple_member: anon = false, authenticated = true.
--              private.seed_couple_template: anon = false, authenticated = false.
--     set_updated_at y enforce_max_two_members son funciones trigger (no SECURITY DEFINER): EXECUTE a PUBLIC por
--     defecto (anon = true); no son invocables directamente y anon no tiene USAGE en private (ver seccion 8).
-- =====================================================================================================
select n.nspname as schema, p.proname as funcion, pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer, p.proconfig as config,
       pg_get_userbyid(p.proowner) as owner,
       has_function_privilege('anon', p.oid, 'EXECUTE')          as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'private')
order by n.nspname, p.proname;

-- 5b) SECURITY DEFINER sin search_path fijo en ''. Esperado: 0 filas.
select n.nspname as schema, p.proname as funcion, p.proconfig
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'private') and p.prosecdef
  and not coalesce(p.proconfig @> array['search_path=""'], false);

-- 5c) Funciones de public ejecutables por anon (superficie /rest/v1/rpc sin login). Esperado: 0 filas.
--     (Ver REVISION A1: toda funcion nueva en public hereda EXECUTE de PUBLIC hasta que se revoque.)
select p.proname as funcion, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
where has_function_privilege('anon', p.oid, 'EXECUTE');

-- =====================================================================================================
-- 6) Roles: rolbypassrls / superuser, membresias y duenio de objetos
-- 6a) Esperado: anon, authenticated, authenticator => rolsuper = false y rolbypassrls = false.
--     service_role => rolbypassrls = true (normal en Supabase). postgres => bypassrls true en Supabase
--     (si fuera false, igual el duenio salta RLS porque no hay FORCE; ver auditoria I-1).
-- =====================================================================================================
select rolname, rolsuper, rolbypassrls, rolcanlogin, rolinherit
from pg_roles
where rolname in ('postgres', 'supabase_admin', 'authenticator', 'anon', 'authenticated', 'service_role')
order by rolname;

-- 6b) Membresias de anon/authenticated en otros roles. Esperado: 0 filas
--     (si aparece postgres/service_role/supabase_admin como "rol_padre", hay escalada).
select m.rolname as miembro, r.rolname as rol_padre
from pg_auth_members am
join pg_roles m on m.oid = am.member
join pg_roles r on r.oid = am.roleid
where m.rolname in ('anon', 'authenticated')
  and r.rolname not in ('anon', 'authenticated');

-- 6c) Duenios distintos entre objetos y funciones DEFINER. Esperado: 1 sola fila, owner = 'postgres'
--     (si hay mas de un duenio, las DEFINER podrian no saltar RLS como se espera).
select owner, count(*) as objetos
from (
  select pg_get_userbyid(c.relowner) as owner
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v')
  union all
  select pg_get_userbyid(p.proowner)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private')
) t
group by owner;

-- =====================================================================================================
-- 7) Default privileges (objetos FUTUROS)
-- Esperado: para postgres en schema public, ninguna entrada con 'anon=' ni 'authenticated=' en tablas (r),
-- secuencias (S) ni funciones (f). Pueden quedar entradas de service_role. Si aparece un default global
-- (sin schema) para funciones, es el EXECUTE implicito de PUBLIC (ver REVISION A1).
-- =====================================================================================================
select pg_get_userbyid(d.defaclrole) as para_rol,
       coalesce(n.nspname, '(global)') as schema,
       d.defaclobjtype as tipo, d.defaclacl
from pg_default_acl d
left join pg_namespace n on n.oid = d.defaclnamespace
order by 1, 2, 3;

-- =====================================================================================================
-- 8) Schema private y "Exposed schemas"
-- 8a) Esperado: anon = false en usage y create. authenticated: create = false;
--     usage = true POR DISENO de 0100:9 (ver REVISION C2: probablemente innecesario, a confirmar en staging).
--     Lo que realmente protege es que PostgREST no exponga `private` (8b/8c).
-- =====================================================================================================
select s.schema,
       has_schema_privilege('anon', s.schema, 'USAGE')           as anon_usage,
       has_schema_privilege('anon', s.schema, 'CREATE')          as anon_create,
       has_schema_privilege('authenticated', s.schema, 'USAGE')  as authenticated_usage,
       has_schema_privilege('authenticated', s.schema, 'CREATE') as authenticated_create
from (values ('private'), ('public')) as s(schema);

-- 8b) Schemas expuestos por PostgREST, si el proyecto los guarda como setting del rol authenticator.
--     Esperado: db_schemas contiene 'public' (y a lo sumo 'graphql_public') y NO contiene 'private'.
--     Sin filas = no se pudo leer: revisar a mano en Dashboard > Settings > API > "Exposed schemas".
select r.rolname, cfg as setting
from pg_db_role_setting s
join pg_roles r on r.oid = s.setrole
cross join lateral unnest(s.setconfig) as cfg
where r.rolname = 'authenticator' and (cfg like 'pgrst.db_schemas=%' or cfg like 'pgrst.db_extra_search_path=%');

-- 8c) Schemas (no de sistema) donde anon o authenticated tienen USAGE: lista para revisar a mano contra
--     "Exposed schemas". Esperado: public, auth, extensions, storage, graphql, graphql_public, realtime y
--     similares de Supabase; NO debe aparecer `private` para anon (si aparece para authenticated, ver 8a).
select n.nspname as schema,
       has_schema_privilege('anon', n.oid, 'USAGE')          as anon_usage,
       has_schema_privilege('authenticated', n.oid, 'USAGE') as authenticated_usage
from pg_namespace n
where n.nspname not like 'pg\_%' and n.nspname <> 'information_schema'
order by 1;

-- AVISOS A REVISAR A MANO (no verificables por SQL):
--   [ ] Dashboard > Settings > API > Exposed schemas: SOLO `public` (+ `graphql_public` si usas GraphQL).
--       `private` NO debe estar. "Extra search path" no debe incluir `private`.
--   [ ] Advisors (Security): esperables WARN `authenticated_security_definer_function_executable` en
--       create_couple / create_invitation / accept_invitation (intencional) e INFO `rls_enabled_no_policy`
--       en private.invitation_attempts (intencional). Cualquier otro aviso => investigar.
--   [ ] Auth > URL Configuration: Redirect URLs sin comodines amplios; Site URL correcta.
--   [ ] Auth > Providers/Rate limits: confirmacion de email activa, proteccion de contrasenas filtradas, CAPTCHA (M-4).
--   [ ] Data API: si no usas GraphQL, considerar deshabilitar pg_graphql (introspeccion para anon).

-- =====================================================================================================
-- 9) Extensiones y consistencia de esquema
-- 9a) Esperado: pgcrypto con schema = 'extensions' (las RPC llaman extensions.digest / gen_random_bytes).
-- =====================================================================================================
select e.extname, n.nspname as schema, e.extversion
from pg_extension e
join pg_namespace n on n.oid = e.extnamespace
where e.extname in ('pgcrypto');

-- 9b) Tablas/vistas de public inesperadas (no listadas en el modelo). Esperado: 0 filas.
select c.relname, c.relkind
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
where c.relkind in ('r', 'p', 'v', 'm', 'f')
  and c.relname not in ('couples', 'couple_members', 'budget_groups', 'categories', 'expenses', 'goals',
                        'monthly_snapshots', 'invitations', 'v_monthly_group_totals', 'v_monthly_totals');

-- 9c) FK sin indice de soporte (regla DBA). Esperado: solo las ya conocidas en REVISION A3
--     (couples.created_by, expenses.created_by, invitations.created_by, invitations.used_by).
select c.conrelid::regclass as tabla, a.attname as columna_fk
from pg_constraint c
join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
where c.contype = 'f' and c.connamespace = 'public'::regnamespace
  and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = a.attnum)
order by 1, 2;

-- =====================================================================================================
-- 10) RESUMEN (dejar SIEMPRE como ultima sentencia: es lo que muestra el SQL Editor al correr todo)
-- Esperado: todas las filas con ok = true. ok = NULL en 'postgrest_no_expone_private' = no se pudo leer (ver 8b).
-- 'authenticated_usage_private' es informativo (true por diseno, ver REVISION C2).
-- =====================================================================================================
select chk as chequeo, ok, detalle
from (
  select 1 as n, 'rls_en_tablas_public' as chk,
         not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
                      where s.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity) as ok,
         'toda tabla de public con RLS' as detalle
  union all
  select 2, 'rls_en_private_invitation_attempts',
         coalesce((select c.relrowsecurity from pg_class c
                    where c.oid = to_regclass('private.invitation_attempts')), false),
         'tabla de intentos con RLS'
  union all
  select 3, 'politicas_public_total_24',
         (select count(*) from pg_policies where schemaname = 'public') = 24,
         'couples 2, couple_members 2, budget_groups 4, categories 4, expenses 4, goals 4, snapshots 3, invitations 1'
  union all
  select 4, 'sin_politicas_para_anon_o_public',
         not exists (select 1 from pg_policies where schemaname = 'public' and roles && array['anon', 'public']::name[]),
         'ninguna politica alcanza anon/PUBLIC'
  union all
  select 5, 'anon_sin_privilegios_en_public',
         not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
                      where s.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
                        and (has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
                             or has_table_privilege('anon', c.oid, 'DELETE,TRUNCATE,TRIGGER'))),
         'anon sin nada sobre tablas, vistas ni secuencias'
  union all
  select 6, 'authenticated_sin_truncate_references_trigger',
         not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
                      where s.nspname = 'public' and c.relkind in ('r', 'p', 'v')
                        and has_table_privilege('authenticated', c.oid, 'TRUNCATE,REFERENCES,TRIGGER')),
         'privilegios peligrosos ausentes'
  union all
  select 7, 'vistas_solo_select_para_authenticated',
         not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
                      where s.nspname = 'public' and c.relkind = 'v'
                        and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))
         and coalesce((select bool_and(has_table_privilege('authenticated', c.oid, 'SELECT'))
                         from pg_class c join pg_namespace s on s.oid = c.relnamespace
                        where s.nspname = 'public' and c.relkind = 'v'), false),
         'solo SELECT en las 2 vistas'
  union all
  select 8, 'vistas_security_invoker',
         coalesce((select bool_and(coalesce(c.reloptions @> array['security_invoker=true'], false))
                     from pg_class c join pg_namespace s on s.oid = c.relnamespace
                    where s.nspname = 'public' and c.relkind = 'v'), false),
         'las vistas heredan RLS del que consulta'
  union all
  select 9, 'code_hash_no_legible',
         not has_column_privilege('authenticated', 'public.invitations', 'code_hash', 'SELECT')
         and not has_column_privilege('anon', 'public.invitations', 'code_hash', 'SELECT'),
         'ni anon ni authenticated leen code_hash'
  union all
  select 10, 'security_definer_con_search_path_vacio',
         not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                      where s.nspname in ('public', 'private') and p.prosecdef
                        and not coalesce(p.proconfig @> array['search_path=""'], false)),
         'toda SECURITY DEFINER con search_path=""'
  union all
  select 11, 'anon_sin_execute_en_funciones_public',
         not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace and s.nspname = 'public'
                      where has_function_privilege('anon', p.oid, 'EXECUTE')),
         'ninguna RPC invocable sin login'
  union all
  select 12, 'seed_template_sin_execute_publico',
         not has_function_privilege('anon', 'private.seed_couple_template(uuid)', 'EXECUTE')
         and not has_function_privilege('authenticated', 'private.seed_couple_template(uuid)', 'EXECUTE'),
         'seed solo para el duenio'
  union all
  select 13, 'anon_sin_usage_ni_create_en_private',
         not has_schema_privilege('anon', 'private', 'USAGE') and not has_schema_privilege('anon', 'private', 'CREATE'),
         'anon fuera de private'
  union all
  select 14, 'authenticated_sin_create_en_private_ni_public',
         not has_schema_privilege('authenticated', 'private', 'CREATE')
         and not has_schema_privilege('authenticated', 'public', 'CREATE'),
         'authenticated no crea objetos'
  union all
  select 15, 'authenticated_usage_private (informativo: true por diseno)',
         has_schema_privilege('authenticated', 'private', 'USAGE'),
         'ver REVISION C2'
  union all
  select 16, 'roles_cliente_sin_superuser_ni_bypassrls',
         not exists (select 1 from pg_roles where rolname in ('anon', 'authenticated', 'authenticator')
                        and (rolsuper or rolbypassrls)),
         'anon/authenticated/authenticator sujetos a RLS'
  union all
  select 17, 'un_solo_duenio_de_objetos',
         (select count(distinct o) from (
            select c.relowner as o from pg_class c join pg_namespace s on s.oid = c.relnamespace
             where s.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v')
            union all
            select p.proowner from pg_proc p join pg_namespace s on s.oid = p.pronamespace
             where s.nspname in ('public', 'private')) x) = 1,
         'tablas, vistas y funciones con el mismo duenio'
  union all
  select 18, 'sin_default_privileges_para_clientes_en_public',
         not exists (select 1 from pg_default_acl d join pg_namespace s on s.oid = d.defaclnamespace
                      where s.nspname = 'public'
                        and (d.defaclacl::text like '%anon=%' or d.defaclacl::text like '%authenticated=%')),
         'objetos futuros sin grants automaticos a anon/authenticated'
  union all
  select 19, 'pgcrypto_en_schema_extensions',
         exists (select 1 from pg_extension e join pg_namespace s on s.oid = e.extnamespace
                  where e.extname = 'pgcrypto' and s.nspname = 'extensions'),
         'las RPC usan extensions.digest/gen_random_bytes'
  union all
  select 20, 'postgrest_no_expone_private (NULL = revisar a mano)',
         (select case when v is null then null else v !~ '\yprivate\y' end
            from (select (select cfg from pg_db_role_setting s
                            join pg_roles r on r.oid = s.setrole
                            cross join lateral unnest(s.setconfig) as cfg
                           where r.rolname = 'authenticator' and cfg like 'pgrst.db_schemas=%'
                           limit 1) as v) q),
         'Dashboard > Settings > API > Exposed schemas'
) r
order by n;
