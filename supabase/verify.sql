-- verify.sql: comprobaciones de SOLO LECTURA tras aplicar apply-all.sql (o apply-0700.sql / apply-0900.sql, o las
-- migraciones 0100..0700; la 0800 de auditoria-02 es aparte: chequeo 27; la 0900 (tiempo real + perfil): chequeos 28-33;
-- la 1000 (guard de nombre, auditoria-03): chequeo 34; la 1100 (salir de la pareja, soft-leave): chequeos 35-40; 1300-1400: 41-48; la 1500 (moneda y zona por pareja): 49-52).
-- Ninguna sentencia modifica datos ni esquema (solo SELECT sobre catalogos). Se puede correr en produccion.
--
-- USO EN EL SQL EDITOR DE SUPABASE: el editor muestra solo el resultado de la ULTIMA sentencia.
--   * Ejecutar el archivo completo => ves la seccion 10 (RESUMEN, una fila por chequeo, columna ok).
--   * Para ver el detalle de una seccion: seleccionar solo esa consulta y "Run selected".
-- Convencion: ok = true es lo esperado; ok = false es un problema; ok = NULL es "sin datos" (revisar a mano).
-- Escrito sin BD disponible: NO ejecutado. Si una consulta da error de sintaxis, es un bug de este archivo.

-- =====================================================================================================
-- 1) RLS activo por tabla (schemas public y private)
-- Esperado: las 9 tablas de public (8 + income_adjustments) con rls_enabled = true; private.invitation_attempts con true.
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
--     invitations SELECT. income_adjustments SELECT,INSERT,UPDATE,DELETE (0700). Todas con roles = {authenticated}. Total 28 politicas.
-- =====================================================================================================
select tablename, policyname, cmd, roles, qual as using_expr, with_check
from pg_policies
where schemaname = 'public'
order by tablename, cmd, policyname;

-- 2b) Conteo por tabla. Esperado: couples 2, couple_members 2, budget_groups 4, categories 4, expenses 4,
--     goals 4, monthly_snapshots 3, invitations 1, income_adjustments 4 (suma 28). Una tabla con 0 = RLS la deja sin acceso (ok para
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
--     income_adjustments SELECT,INSERT,DELETE (0700); v_monthly_group_totals, v_monthly_totals y v_member_monthly_income
--     SELECT. Esperado anon: privs = NULL en todas.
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
--     couples (name); couple_members (display_name, monthly_income, profile_completed [0900]);
--     budget_groups (name, kind, sort_order); categories (group_id, name, planned_amount, frequency, is_active, sort_order);
--     expenses (category_id, paid_by, amount, spent_on, note); goals (name, target_total, monthly_contribution, accumulated);
--     monthly_snapshots (total_income, total_planned, total_spent, surplus, details); invitations (ninguna);
--     income_adjustments (month, kind, amount, label, note) (0700).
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
--     0900: private.rt_expense_changed, rt_income_adjustment_changed, rt_member_changed (SECURITY DEFINER, search_path="")
--           y guard_member_profile (invoker): anon = false y authenticated = false (los triggers no necesitan EXECUTE).
--           private.couple_topic_id(text): anon = false, authenticated = true (la politica de realtime.messages la usa).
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
--   [ ] (0900) Dashboard > Realtime > Settings: DESACTIVAR "Allow public access" (solo canales privados con autorizacion RLS) y
--       no exponer el schema `realtime` en "Exposed schemas" (la politica de realtime.messages decide por el topic de contexto).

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
                        'monthly_snapshots', 'invitations', 'income_adjustments',
                        'v_monthly_group_totals', 'v_monthly_totals', 'v_member_monthly_income');

-- 9c) FK sin indice de soporte (regla DBA). Esperado: solo las ya conocidas en REVISION A3
--     (couples.created_by, expenses.created_by, invitations.created_by, invitations.used_by).
--     Falsos positivos esperables: columnas NO iniciales de FKs compuestas (expenses.paid_by, income_adjustments.member_id):
--     esta consulta solo mira indkey[0]; las cubren idx_expenses_paid_by e idx_income_adjustments_member_month (couple_id, x).
select c.conrelid::regclass as tabla, a.attname as columna_fk
from pg_constraint c
join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
where c.contype = 'f' and c.connamespace = 'public'::regnamespace
  and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = a.attnum)
order by 1, 2;

-- 9d) Tiempo real (0900), detalle de solo lectura.
--     Esperado: una politica rt_couple_broadcast_select (SELECT, {authenticated}) en realtime.messages y NINGUNA con INSERT/ALL;
--     RLS activo; y 0 filas de public en la publication supabase_realtime (segunda consulta).
select p.policyname, p.cmd, p.roles, p.qual as using_expr, c.relrowsecurity as rls_enabled
from pg_policies p
join pg_class c on c.oid = to_regclass('realtime.messages')
where p.schemaname = 'realtime' and p.tablename = 'messages';

select pubname, schemaname, tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public';

-- =====================================================================================================
-- 10) RESUMEN (dejar SIEMPRE como ultima sentencia: es lo que muestra el SQL Editor al correr todo)
-- Esperado: todas las filas (33 desde 0900; la 27 da false mientras 0800 no este aplicada; 28-33 dan false mientras 0900 no este
-- aplicada) con ok = true. ok = NULL en 'postgrest_no_expone_private' = no se pudo leer (ver 8b).
-- 32 (realtime.send/messages) depende de la version de Realtime del proyecto; 33 = ninguna tabla de public en la publication
-- supabase_realtime (la ruta postgres_changes queda cerrada: ver decision en la 0900).
-- 'authenticated_usage_private' es informativo (true por diseno, ver REVISION C2).
-- 35-40 (1100) dan false mientras la 1100 no este aplicada. Nota sobre 34: depende de que el cuerpo del guard contenga el texto '200B';
-- la 1000 lo tiene solo en un comentario FUERA del cuerpo, asi que 34 puede dar false con la 1000 aplicada (la 1100 redefine el guard y
-- lo incluye en un comentario del cuerpo). Ver REVISION G.
-- 41 (1200, docs/seguridad/auditoria-05.md) da false mientras la 1200 no este aplicada.
-- 42-45 (1300, fondo comun + reparto) dan false mientras la 1300 no este aplicada. OJO: con la 1300 aplicada el chequeo 3 (28 politicas)
-- pasa a dar false porque la tabla nueva anade 1 politica (29 en total); es esperado, no un fallo (el chequeo 3 no se edito).
-- 46-48 (1400, docs/seguridad/auditoria-06.md: sello de quien cambio is_shared / el fondo y evento category_shared_changed) dan
-- false mientras la 1400 no este aplicada (requiere la 1300). La 1400 no anade politicas (el chequeo 3 no cambia por ella).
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
  select 3, 'politicas_public_total_28 (29 desde la 1300)',
         (select count(*) from pg_policies where schemaname = 'public')
           = 28 + case when to_regclass('public.couple_finance_settings') is not null then 1 else 0 end,
         'couples 2, couple_members 2, budget_groups 4, categories 4, expenses 4, goals 4, snapshots 3, invitations 1, income_adjustments 4 (+1 couple_finance_settings tras la 1300)'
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
         'solo SELECT en las 3 vistas'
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
  union all
  select 21, 'income_adjustments_rls_y_politicas_por_operacion',
         coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.income_adjustments')), false)
         and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'income_adjustments') = 4
         and (select count(distinct cmd) from pg_policies
               where schemaname = 'public' and tablename = 'income_adjustments'
                 and cmd in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')) = 4,
         'RLS activo y 4 politicas (SELECT/INSERT/UPDATE/DELETE) en income_adjustments'
  union all
  select 22, 'income_adjustments_sin_acceso_anon_ni_public',
         to_regclass('public.income_adjustments') is not null
         and to_regclass('public.v_member_monthly_income') is not null
         and not has_any_column_privilege('anon', to_regclass('public.income_adjustments')::oid, 'SELECT,INSERT,UPDATE,REFERENCES')
         and not has_table_privilege('anon', to_regclass('public.income_adjustments')::oid, 'DELETE,TRUNCATE,TRIGGER')
         and not has_any_column_privilege('anon', to_regclass('public.v_member_monthly_income')::oid, 'SELECT,INSERT,UPDATE,REFERENCES')
         and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'income_adjustments'
                            and roles && array['anon', 'public']::name[]),
         'anon sin privilegios ni politicas sobre ajustes de ingreso'
  union all
  select 23, 'income_adjustments_privilegios_minimos_authenticated',
         to_regclass('public.income_adjustments') is not null
         and has_table_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'SELECT')
         and has_table_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'INSERT')
         and has_table_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'DELETE')
         and not has_table_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'TRUNCATE,REFERENCES,TRIGGER')
         and has_column_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'amount', 'UPDATE')
         and not has_column_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'couple_id', 'UPDATE')
         and not has_column_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'member_id', 'UPDATE')
         and not has_column_privilege('authenticated', to_regclass('public.income_adjustments')::oid, 'created_by', 'UPDATE'),
         'couple_id/member_id/created_by inmutables; sin TRUNCATE/REFERENCES/TRIGGER'
  union all
  select 24, 'income_adjustments_fk_compuesta_indice_unico_y_amount_sin_default',
         exists (select 1 from pg_constraint
                  where conname = 'fk_income_adjustments_member' and conrelid = to_regclass('public.income_adjustments')
                    and contype = 'f' and array_length(conkey, 1) = 2)
         and exists (select 1 from pg_indexes
                      where schemaname = 'public' and indexname = 'uq_income_adjustments_replace_month'
                        and indexdef ilike '%unique%' and indexdef ilike '%reemplazar%')
         and not exists (select 1 from pg_attrdef d
                          where d.adrelid = to_regclass('public.income_adjustments')
                            and d.adnum = (select a.attnum from pg_attribute a
                                            where a.attrelid = d.adrelid and a.attname = 'amount')),
         'FK (couple_id, member_id) -> couple_members, unico parcial de reemplazar y amount SIN default'
  union all
  select 25, 'v_member_monthly_income_security_invoker_solo_select',
         to_regclass('public.v_member_monthly_income') is not null
         and coalesce((select c.reloptions @> array['security_invoker=true'] from pg_class c
                        where c.oid = to_regclass('public.v_member_monthly_income')), false)
         and has_table_privilege('authenticated', to_regclass('public.v_member_monthly_income')::oid, 'SELECT')
         and not has_table_privilege('authenticated', to_regclass('public.v_member_monthly_income')::oid,
                                     'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
         'vista de ingreso efectivo: hereda RLS y solo SELECT'
  union all
  select 26, 'seed_plantilla_todo_en_cero',
         coalesce((select p.prosrc !~ '[0-9]+\.[0-9]+' and p.prosrc ~ '0::numeric'
                     from pg_proc p where p.oid = to_regprocedure('private.seed_couple_template(uuid)')), false)
         and coalesce((select p.prosrc like '%invalid_name%' and p.prosrc not like '%''Nuestra pareja''%'
                         from pg_proc p where p.oid = to_regprocedure('public.create_couple(text,text,numeric,text,text)')), false),
         'plantilla sin montos (solo 0) y create_couple sin nombres inventados (0700)'
  union all
  select 27, 'dinero_sin_nan_y_vistas_sin_overflow (0800; false si 0800 no se aplico)',
         (select count(*) from pg_constraint
           where contype = 'c' and convalidated
             and conname in ('ck_couple_members_income_not_nan', 'ck_income_adjustments_amount_not_nan',
                             'ck_categories_planned_not_nan', 'ck_expenses_amount_not_nan',
                             'ck_goals_amounts_not_nan', 'ck_monthly_snapshots_amounts_not_nan',
                             'ck_income_adjustments_month_range')) = 7
         and coalesce((select pg_get_viewdef('public.v_member_monthly_income'::regclass) ilike '%least(%'), false)
         and coalesce((select pg_get_viewdef('public.v_monthly_totals'::regclass) ilike '%least(%'), false),
         '6 CHECK <> NaN + rango de mes de ajustes; ingreso efectivo y total_income acotados a 9,999,999,999.99'
  union all
  select 28, 'profile_completed_columna_default_y_grants (0900)',
         exists (select 1 from pg_attribute a
                  where a.attrelid = 'public.couple_members'::regclass and a.attname = 'profile_completed' and not a.attisdropped
                    and a.atttypid = 'boolean'::regtype and a.attnotnull
                    and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
                    and not has_column_privilege('anon', a.attrelid, a.attnum, 'UPDATE')
                    and exists (select 1 from pg_attrdef d
                                 where d.adrelid = a.attrelid and d.adnum = a.attnum
                                   and pg_get_expr(d.adbin, d.adrelid) = 'false'))
         and not exists (select 1 from pg_attribute a
                          where a.attrelid = 'public.couple_members'::regclass and a.attname in ('couple_id', 'user_id', 'joined_at')
                            and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')),
         'boolean not null default false; authenticated actualiza profile_completed y NO couple_id/user_id/joined_at'
  union all
  select 29, 'profile_guard_trigger_y_rpc_actualizadas (0900)',
         exists (select 1 from pg_trigger t
                  where t.tgrelid = 'public.couple_members'::regclass and t.tgname = 'trg_couple_members_profile_guard'
                    and not t.tgisinternal and t.tgenabled <> 'D')
         and not coalesce(has_function_privilege('authenticated', to_regprocedure('private.guard_member_profile()'), 'EXECUTE'), true)
         and coalesce((select p.prosrc like '%profile_completed%' and p.prosrc like '%too_many_attempts%'
                         from pg_proc p where p.oid = to_regprocedure('public.accept_invitation(text)')), false)
         and coalesce((select p.prosrc like '%profile_completed%' and p.prosrc like '%invalid_name%'
                         from pg_proc p where p.oid = to_regprocedure('public.create_couple(text,text,numeric,text,text)')), false),
         'trigger false->true activo; accept_invitation (conserva too_many_attempts) y create_couple fijan profile_completed'
  union all
  select 30, 'realtime_politica_privada_por_pareja (0900)',
         to_regclass('realtime.messages') is not null
         and coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('realtime.messages')), false)
         and (select count(*) from pg_policies
               where schemaname = 'realtime' and tablename = 'messages' and policyname = 'rt_couple_broadcast_select'
                 and cmd = 'SELECT' and roles = array['authenticated']::name[]) = 1
         and not exists (select 1 from pg_policies
                          where schemaname = 'realtime' and tablename = 'messages'
                            and (cmd in ('INSERT', 'ALL') and roles && array['authenticated', 'anon', 'public']::name[]
                                 or roles && array['anon', 'public']::name[]))
         and to_regprocedure('private.couple_topic_id(text)') is not null
         and not coalesce(has_function_privilege('anon', to_regprocedure('private.couple_topic_id(text)'), 'EXECUTE'), true),
         'RLS en realtime.messages; SELECT solo authenticated con is_couple_member(topic); sin INSERT ni anon (clientes no emiten)'
  union all
  select 31, 'realtime_triggers_definer_sin_execute_para_clientes (0900)',
         (select count(*) from pg_trigger t
           where not t.tgisinternal and t.tgenabled <> 'D'
             and ((t.tgrelid = to_regclass('public.expenses') and t.tgname = 'trg_expenses_realtime')
               or (t.tgrelid = to_regclass('public.income_adjustments') and t.tgname = 'trg_income_adjustments_realtime')
               or (t.tgrelid = to_regclass('public.couple_members') and t.tgname = 'trg_couple_members_realtime'))) = 3
         and (select count(*) from pg_proc p
               where p.oid in (to_regprocedure('private.rt_expense_changed()'),
                               to_regprocedure('private.rt_income_adjustment_changed()'),
                               to_regprocedure('private.rt_member_changed()'))
                 and p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                 and not has_function_privilege('anon', p.oid, 'EXECUTE')
                 and not has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 3,
         '3 triggers AFTER en expenses/income_adjustments/couple_members; funciones SECURITY DEFINER, search_path vacio, sin EXECUTE'
  union all
  select 32, 'realtime_send_y_messages_disponibles (0900; depende de la version de Realtime)',
         to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null and to_regclass('realtime.messages') is not null,
         'sin realtime.send los triggers solo emiten WARNING y no hay eventos'
  union all
  select 33, 'ninguna_tabla_public_en_publication_supabase_realtime (0900)',
         not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'),
         'postgres_changes cerrado (sus DELETE no pasan por RLS ni se filtran por couple_id)'
  union all
  select 34, 'guard_nombre_unicode_y_renombrar_completo (1000, auditoria-03 L-1)',
         coalesce((select pg_get_triggerdef(t.oid) like '%UPDATE OF profile_completed, display_name%'
                     from pg_trigger t
                    where t.tgrelid = 'public.couple_members'::regclass and t.tgname = 'trg_couple_members_profile_guard'
                      and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select p.prosrc like '%NFKC%' and p.prosrc like '%200B%'
                         from pg_proc p where p.oid = to_regprocedure('private.guard_member_profile()')), false)
         and not coalesce(has_function_privilege('authenticated', to_regprocedure('private.guard_member_profile()'), 'EXECUTE'), true),
         'false hasta aplicar la 1000: guard normaliza (NFKC, ancho cero, espacios Unicode) y valida tambien al renombrar'
  union all
  select 35, 'left_at_columna_y_sin_update_para_clientes (1100)',
         exists (select 1 from pg_attribute a
                  where a.attrelid = 'public.couple_members'::regclass and a.attname = 'left_at' and not a.attisdropped
                    and a.atttypid = 'timestamptz'::regtype and not a.attnotnull and not a.atthasdef
                    and has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')
                    and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
                    and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT')
                    and not has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT')
                    and not has_column_privilege('anon', a.attrelid, a.attnum, 'UPDATE')),
         'false hasta aplicar la 1100: timestamptz NULL (NULL = activo); authenticated la lee pero solo se escribe por leave_couple()'
  union all
  select 36, 'indice_unico_parcial_un_usuario_una_pareja_activa (1100)',
         exists (select 1 from pg_indexes
                  where schemaname = 'public' and tablename = 'couple_members' and indexname = 'uq_couple_members_active_user'
                    and indexdef ilike '%unique%' and indexdef ilike '%(user_id)%' and indexdef ilike '%left_at is null%')
         and not exists (select 1 from pg_constraint
                          where conrelid = to_regclass('public.couple_members') and conname = 'uq_couple_members_user')
         and exists (select 1 from pg_constraint
                      where conrelid = to_regclass('public.couple_members') and conname = 'pk_couple_members'
                        and contype = 'p' and array_length(conkey, 1) = 2),
         'unique parcial (user_id) where left_at is null; sin el unique global; pk (couple_id, user_id) intacta para las FK compuestas'
  union all
  select 37, 'leave_couple_definer_sin_parametros_solo_authenticated (1100)',
         coalesce((select p.pronargs = 0 and p.prorettype = 'void'::regtype and p.prosecdef
                          and coalesce(p.proconfig @> array['search_path=""'], false)
                     from pg_proc p where p.oid = to_regprocedure('public.leave_couple()')), false)
         and not coalesce(has_function_privilege('anon', to_regprocedure('public.leave_couple()'), 'EXECUTE'), true)
         and coalesce(has_function_privilege('authenticated', to_regprocedure('public.leave_couple()'), 'EXECUTE'), false),
         'leave_couple(): sin parametros (identidad = auth.uid()), void, SECURITY DEFINER, search_path vacio; anon sin EXECUTE'
  union all
  select 38, 'miembro_activo_en_helper_trigger_max2_y_rpc (1100)',
         coalesce((select p.prosrc like '%left_at is null%' from pg_proc p where p.oid = to_regprocedure('private.is_couple_member(uuid)')), false)
         and coalesce((select p.prosrc like '%left_at is null%' from pg_proc p where p.oid = to_regprocedure('private.enforce_max_two_members()')), false)
         and coalesce((select pg_get_triggerdef(t.oid) ilike '%UPDATE OF left_at%'
                         from pg_trigger t
                        where t.tgrelid = to_regclass('public.couple_members') and t.tgname = 'trg_couple_members_max2'
                          and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select p.prosrc like '%left_at is null%' from pg_proc p where p.oid = to_regprocedure('public.create_couple(text,text,numeric,text,text)')), false)
         and coalesce((select p.prosrc like '%left_at is null%' from pg_proc p where p.oid = to_regprocedure('public.create_invitation(integer)')), false)
         and coalesce((select p.prosrc like '%left_at is null%' and p.prosrc like '%too_many_attempts%' and p.prosrc like '%profile_completed%'
                         from pg_proc p where p.oid = to_regprocedure('public.accept_invitation(text)')), false),
         'is_couple_member, trigger max 2 (insert + update of left_at), create_couple, create_invitation y accept_invitation (conserva too_many_attempts) solo cuentan activos'
  union all
  select 39, 'vista_ingreso_sin_miembros_salidos_y_guard_reingreso (1100)',
         coalesce((select pg_get_viewdef('public.v_member_monthly_income'::regclass) ilike '%left_at%'
                          and (select count(*) from pg_attribute a
                                where a.attrelid = 'public.v_member_monthly_income'::regclass and a.attnum > 0 and not a.attisdropped) = 9
                          and coalesce(c.reloptions @> array['security_invoker=true'], false)
                     from pg_class c where c.oid = to_regclass('public.v_member_monthly_income')), false)
         and coalesce((select p.prosrc like '%left_at%' and p.prosrc like '%invalid_profile_transition%'
                         from pg_proc p where p.oid = to_regprocedure('private.guard_member_profile()')), false),
         'v_member_monthly_income (9 columnas, security_invoker) filtra por left_at; guard de perfil permite el reingreso (true -> false solo si left_at pasa de NOT NULL a NULL)'
  union all
  select 40, 'realtime_member_left_trigger_definer_sin_execute (1100)',
         coalesce((select pg_get_triggerdef(t.oid) ilike '%AFTER UPDATE OF left_at%'
                     from pg_trigger t
                    where t.tgrelid = to_regclass('public.couple_members') and t.tgname = 'trg_couple_members_left_realtime'
                      and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                              and p.prosrc like '%member_left%'
                              and not has_function_privilege('anon', p.oid, 'EXECUTE')
                              and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('private.rt_member_presence_changed()')), false),
         'evento member_left (y member_joined de reingreso): trigger AFTER UPDATE OF left_at, SECURITY DEFINER, search_path vacio, sin EXECUTE para clientes'
  union all
  select 41, 'pagador_de_gasto_nuevo_solo_miembro_activo (1200, auditoria-05)',
         coalesce((select pg_get_triggerdef(t.oid) ilike '%BEFORE INSERT OR UPDATE OF paid_by%'
                     from pg_trigger t
                    where t.tgrelid = to_regclass('public.expenses') and t.tgname = 'trg_expenses_payer_active'
                      and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select not p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                              and p.prosrc like '%payer_not_active%' and p.prosrc like '%left_at is not null%'
                              and not has_function_privilege('anon', p.oid, 'EXECUTE')
                              and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('private.enforce_expense_payer_active()')), false),
         'false hasta aplicar la 1200: trigger BEFORE INSERT OR UPDATE OF paid_by en expenses; funcion INVOKER, search_path vacio, sin EXECUTE'
  union all
  select 42, 'couple_finance_settings_rls_grants_y_checks (1300)',
         coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.couple_finance_settings')), false)
         and (select count(*) from pg_policies
               where schemaname = 'public' and tablename = 'couple_finance_settings'
                 and cmd = 'SELECT' and roles = array['authenticated']::name[]) = 1
         and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'couple_finance_settings') = 1
         and coalesce(has_table_privilege('authenticated', to_regclass('public.couple_finance_settings'), 'SELECT'), false)
         and not coalesce(has_table_privilege('authenticated', to_regclass('public.couple_finance_settings'),
                                              'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), true)
         and not coalesce(has_any_column_privilege('authenticated', to_regclass('public.couple_finance_settings'), 'INSERT,UPDATE'), true)
         and not coalesce(has_any_column_privilege('anon', to_regclass('public.couple_finance_settings'), 'SELECT,INSERT,UPDATE,REFERENCES'), true)
         and not coalesce(has_table_privilege('anon', to_regclass('public.couple_finance_settings'), 'DELETE,TRUNCATE,TRIGGER'), true)
         and (select count(*) from pg_constraint
               where conrelid = to_regclass('public.couple_finance_settings') and contype = 'c' and convalidated
                 and conname in ('ck_couple_finance_settings_month_first', 'ck_couple_finance_settings_month_range',
                                 'ck_couple_finance_settings_pct', 'ck_couple_finance_settings_mode')) = 4
         and exists (select 1 from pg_constraint
                      where conrelid = to_regclass('public.couple_finance_settings') and conname = 'pk_couple_finance_settings'
                        and contype = 'p' and array_length(conkey, 1) = 2)
         and exists (select 1 from pg_attribute a
                      where a.attrelid = to_regclass('public.couple_finance_settings') and a.attname = 'contribution_pct'
                        and not a.attisdropped and format_type(a.atttypid, a.atttypmod) = 'numeric(5,2)' and a.attnotnull),
         'false hasta aplicar la 1300: RLS, 1 politica SELECT (authenticated), sin INSERT/UPDATE/DELETE para clientes, anon nada, 4 CHECK, PK (couple_id, effective_from), numeric(5,2). Nota: el chequeo 3 (28 politicas) pasa a 29 con esta tabla'
  union all
  select 43, 'set_finance_settings_definer_sin_couple_id_solo_authenticated (1300)',
         coalesce((select p.pronargs = 2 and p.prorettype = 'void'::regtype and p.prosecdef
                          and coalesce(p.proconfig @> array['search_path=""'], false)
                          and p.proargnames = array['p_contribution_pct', 'p_split_mode']
                          and p.prosrc like '%not_in_couple%' and p.prosrc like '%invalid_contribution_pct%'
                          and p.prosrc like '%invalid_split_mode%' and p.prosrc like '%c.time_zone%' and p.prosrc not like '%America/Santo_Domingo%'
                          and p.prosrc like '%for update%' and p.prosrc like '%left_at is null%'
                     from pg_proc p where p.oid = to_regprocedure('public.set_finance_settings(numeric,text)')), false)
         and not coalesce(has_function_privilege('anon', to_regprocedure('public.set_finance_settings(numeric,text)'), 'EXECUTE'), true)
         and coalesce(has_function_privilege('authenticated', to_regprocedure('public.set_finance_settings(numeric,text)'), 'EXECUTE'), false),
         'false hasta aplicar la 1300: RPC void, SECURITY DEFINER, search_path vacio, identidad por auth.uid() (sin couple_id), mes en la zona de la pareja (couples.time_zone; 1500), bloqueo FOR UPDATE; anon sin EXECUTE'
  union all
  select 44, 'categories_is_shared_y_vista_compartidos (1300)',
         exists (select 1 from pg_attribute a
                  where a.attrelid = 'public.categories'::regclass and a.attname = 'is_shared' and not a.attisdropped
                    and a.atttypid = 'boolean'::regtype and a.attnotnull
                    and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
                    and not has_column_privilege('anon', a.attrelid, a.attnum, 'UPDATE')
                    and exists (select 1 from pg_attrdef d
                                 where d.adrelid = a.attrelid and d.adnum = a.attnum
                                   and pg_get_expr(d.adbin, d.adrelid) = 'false'))
         and not exists (select 1 from pg_attribute a
                          where a.attrelid = 'public.categories'::regclass and a.attname in ('couple_id', 'id', 'monthly_amount', 'created_at')
                            and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE'))
         and coalesce((select c.reloptions @> array['security_invoker=true']
                              and pg_get_viewdef(c.oid) ilike '%is_shared%' and pg_get_viewdef(c.oid) ilike '%least(%'
                              and has_table_privilege('authenticated', c.oid, 'SELECT')
                              and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                              and not has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
                              and (select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a
                                    where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
                                  = 'couple_id,month,paid_by,shared_total'
                         from pg_class c where c.oid = to_regclass('public.v_monthly_shared_paid')), false),
         'false hasta aplicar la 1300: is_shared boolean NOT NULL default false (UPDATE solo esa columna nueva; couple_id/id/monthly_amount siguen sin UPDATE); vista security_invoker, solo SELECT, 4 columnas, sin overflow (least)'
  union all
  select 45, 'realtime_settings_changed_trigger_definer_sin_execute (1300)',
         coalesce((select pg_get_triggerdef(t.oid) ilike '%AFTER INSERT OR UPDATE ON public.couple_finance_settings%'
                     from pg_trigger t
                    where t.tgrelid = to_regclass('public.couple_finance_settings') and t.tgname = 'trg_couple_finance_settings_realtime'
                      and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                              and p.prosrc like '%settings_changed%' and p.prosrc like '%exception when others%'
                              and not has_function_privilege('anon', p.oid, 'EXECUTE')
                              and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('private.rt_finance_settings_changed()')), false),
         'false hasta aplicar la 1300: evento settings_changed; trigger AFTER INSERT OR UPDATE, SECURITY DEFINER, search_path vacio, tolera fallo de Realtime, sin EXECUTE para clientes'
  union all
  select 46, 'categories_sello_is_shared (1400)',
         (select count(*) from pg_attribute a
           where a.attrelid = 'public.categories'::regclass and not a.attisdropped
             and a.attname in ('shared_changed_by', 'shared_changed_at')
             and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')) = 2
         and coalesce((select pg_get_triggerdef(t.oid) ilike '%BEFORE INSERT OR UPDATE OF is_shared ON public.categories%'
                         from pg_trigger t where t.tgrelid = 'public.categories'::regclass
                          and t.tgname = 'trg_categories_stamp_shared' and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select not p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                              and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('private.stamp_category_shared()')), false),
         'false hasta aplicar la 1400: shared_changed_by/at sin UPDATE para clientes; trigger BEFORE INSERT OR UPDATE OF is_shared, INVOKER, search_path vacio'
  union all
  select 47, 'couple_finance_settings_updated_by (1400)',
         coalesce((select not has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
                          and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT')
                     from pg_attribute a where a.attrelid = to_regclass('public.couple_finance_settings')
                      and a.attname = 'updated_by' and not a.attisdropped), false)
         and coalesce((select pg_get_triggerdef(t.oid) ilike '%BEFORE INSERT OR UPDATE OF contribution_pct, split_mode%'
                         from pg_trigger t where t.tgrelid = to_regclass('public.couple_finance_settings')
                          and t.tgname = 'trg_couple_finance_settings_stamp' and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select not p.prosecdef and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('private.stamp_finance_settings()')), false),
         'false hasta aplicar la 1400: updated_by sin escritura de clientes; trigger BEFORE INSERT OR UPDATE OF contribution_pct, split_mode'
  union all
  select 48, 'realtime_category_shared_changed (1400)',
         coalesce((select pg_get_triggerdef(t.oid) ilike '%AFTER UPDATE ON public.categories REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT%'
                     from pg_trigger t where t.tgrelid = 'public.categories'::regclass
                      and t.tgname = 'trg_categories_shared_realtime' and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                              and p.prosrc like '%category_shared_changed%' and p.prosrc like '%exception when others%'
                              and not has_function_privilege('anon', p.oid, 'EXECUTE')
                              and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('private.rt_categories_shared_changed()')), false),
         'false hasta aplicar la 1400: evento category_shared_changed por sentencia (tablas de transicion), SECURITY DEFINER, search_path vacio, tolera fallo, sin EXECUTE'
  union all
  select 49, 'couples_currency_check_iso_2_decimales (1500)',
         coalesce((select c.convalidated and pg_get_constraintdef(c.oid) like '%[A-Z]{3}%'
                          and pg_get_constraintdef(c.oid) like '%JPY%' and pg_get_constraintdef(c.oid) like '%KWD%'
                          and pg_get_constraintdef(c.oid) like '%LYD%'
                     from pg_constraint c where c.conrelid = to_regclass('public.couples') and c.conname = 'ck_couples_currency'), false)
         and not exists (select 1 from public.couples where currency in ('JPY','KRW','CLP','ISK','UGX','VND','PYG','XOF','XAF','XPF','KMF',
                                                                          'GNF','RWF','DJF','BIF','VUV','KWD','BHD','OMR','JOD','TND','IQD','LYD')
                            or currency !~ '^[A-Z]{3}$'),
         'false hasta aplicar la 1500: ck_couples_currency validado (3 letras A-Z, sin monedas que no usan 2 decimales); ya no es = DOP; ninguna pareja viola'
  union all
  select 50, 'couples_time_zone_columna_y_forma (1500)',
         exists (select 1 from pg_attribute a
                  where a.attrelid = to_regclass('public.couples') and a.attname = 'time_zone' and not a.attisdropped
                    and a.atttypid = 'text'::regtype and a.attnotnull
                    and exists (select 1 from pg_attrdef d where d.adrelid = a.attrelid and d.adnum = a.attnum
                                  and pg_get_expr(d.adbin, d.adrelid) = '''America/Santo_Domingo''::text'))
         and coalesce((select c.convalidated and pg_get_constraintdef(c.oid) like '%64%' and pg_get_constraintdef(c.oid) like '%A-Za-z0-9_+/-%'
                         from pg_constraint c where c.conrelid = to_regclass('public.couples') and c.conname = 'ck_couples_time_zone_shape'), false)
         and not exists (select 1 from public.couples c2
                          where not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = c2.time_zone)),
         'false hasta aplicar la 1500: time_zone text NOT NULL DEFAULT America/Santo_Domingo, CHECK de forma validado, toda pareja con una zona que existe en pg_timezone_names'
  union all
  select 51, 'moneda_y_zona_inmutables_y_legibles (1500)',
         coalesce((select pg_get_triggerdef(t.oid) ilike '%BEFORE UPDATE OF currency, time_zone ON public.couples%'
                     from pg_trigger t where t.tgrelid = to_regclass('public.couples') and t.tgname = 'trg_couples_locale_immutable'
                      and not t.tgisinternal and t.tgenabled <> 'D'), false)
         and coalesce((select not p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                              and p.prosrc like '%currency_immutable%'
                              and not has_function_privilege('anon', p.oid, 'EXECUTE')
                              and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('private.guard_couple_locale_immutable()')), false)
         and (select count(*) from pg_attribute a
               where a.attrelid = to_regclass('public.couples') and a.attname in ('currency', 'time_zone') and not a.attisdropped
                 and has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')
                 and not has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT')
                 and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
                 and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT')) = 2,
         'false hasta aplicar la 1500: trigger BEFORE UPDATE OF currency, time_zone (para todos los roles); currency/time_zone legibles por authenticated, no por anon, y sin UPDATE/INSERT para clientes'
  union all
  select 52, 'create_couple_5_parametros_unica_sobrecarga (1500)',
         (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'create_couple') = 1
         and to_regprocedure('public.create_couple(text,text,numeric)') is null
         and coalesce((select pg_get_function_identity_arguments(p.oid)
                                = 'p_name text, p_display_name text, p_monthly_income numeric, p_currency text, p_time_zone text'
                              and p.pronargdefaults = 5 and p.prorettype = 'uuid'::regtype and p.prosecdef
                              and coalesce(p.proconfig @> array['search_path=""'], false)
                              and p.prosrc like '%invalid_currency%' and p.prosrc like '%invalid_time_zone%'
                              and (p.prosrc like '%pg_catalog.pg_timezone_names%' or p.prosrc like '%private.time_zone_names%')  -- 1600
                              and not has_function_privilege('anon', p.oid, 'EXECUTE')
                              and has_function_privilege('authenticated', p.oid, 'EXECUTE')
                         from pg_proc p where p.oid = to_regprocedure('public.create_couple(text,text,numeric,text,text)')), false),
         'false hasta aplicar la 1500: una sola create_couple (5 parametros con DEFAULT solo por compatibilidad con la app vieja), DEFINER, search_path vacio, valida moneda y zona, anon sin EXECUTE'
) r
order by n;
