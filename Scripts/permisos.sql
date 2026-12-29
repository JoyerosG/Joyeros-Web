-- Ejecutar manualmente en la base de desarrollo como propietario confiable de
-- piezas, fabricantes, pedidos y piezas_pedidos. No contiene contraseñas.
-- Requiere los roles existentes joyeria_publico y joyeria_admin y el esquema
-- de prisma/schema.prisma. Los pedidos sin codigo_publico recibirán uno nuevo.
-- Antes de aplicar, ambas consultas deben devolver cero filas:
-- SELECT id, stock FROM public.piezas WHERE stock < 0;
-- SELECT id, cantidad FROM public.piezas_pedidos WHERE cantidad <= 0;
BEGIN;

DO $$
DECLARE
  rol oid := to_regrole('joyeria_publico');
  admin oid := to_regrole('joyeria_admin');
  funcion oid := to_regprocedure('public.bloquear_piezas_para_pedido(bigint[])');
BEGIN
  IF rol IS NULL OR admin IS NULL THEN
    RAISE EXCEPTION 'Deben existir los roles joyeria_publico y joyeria_admin';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid IN ('public.piezas'::regclass, 'public.fabricantes'::regclass,
                  'public.pedidos'::regclass, 'public.piezas_pedidos'::regclass)
      AND NOT pg_has_role(current_user, relowner, 'USAGE')
  ) THEN
    RAISE EXCEPTION 'Ejecuta el script como propietario de las cuatro tablas';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_roles r ON r.rolname = current_user
    WHERE c.oid IN ('public.piezas'::regclass, 'public.pedidos'::regclass, 'public.piezas_pedidos'::regclass)
      AND c.relforcerowsecurity AND NOT (r.rolsuper OR r.rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'El ejecutor debe poder ver todas las filas incluso con FORCE ROW LEVEL SECURITY';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE oid = rol AND (rolsuper OR rolbypassrls))
     OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = rol)
     OR EXISTS (
       SELECT 1 FROM pg_class
       WHERE oid IN ('public.piezas'::regclass, 'public.fabricantes'::regclass,
                     'public.pedidos'::regclass, 'public.piezas_pedidos'::regclass)
         AND relowner = rol
     ) THEN
    RAISE EXCEPTION 'joyeria_publico no debe ser superusuario, omitir RLS, ser propietario ni pertenecer a otros roles';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r JOIN pg_class c ON c.oid = 'public.piezas'::regclass
    WHERE r.rolname = current_user AND
      (r.rolsuper OR r.rolbypassrls OR (c.relowner = r.oid AND NOT c.relforcerowsecurity))
  ) OR NOT has_table_privilege(current_user, 'public.piezas', 'SELECT')
    OR NOT has_any_column_privilege(current_user, 'public.piezas', 'UPDATE') THEN
    RAISE EXCEPTION 'El propietario de la función debe poder bloquear todas las piezas, incluso con RLS';
  END IF;
  IF funcion IS NOT NULL AND (SELECT proowner FROM pg_proc WHERE oid = funcion) <> current_user::regrole THEN
    RAISE EXCEPTION 'La función existente tiene otro propietario; revisa su propiedad antes de continuar';
  END IF;
  IF funcion IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid = funcion AND a.privilege_type = 'EXECUTE'
      AND a.grantee NOT IN (0, p.proowner, rol, to_regrole('joyeria_admin')::oid)
  ) THEN
    RAISE EXCEPTION 'La función existente tiene permisos EXECUTE adicionales; revísalos antes de continuar';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policy p
    WHERE p.polrelid IN ('public.piezas'::regclass, 'public.pedidos'::regclass, 'public.piezas_pedidos'::regclass)
      AND (0 = ANY(p.polroles)
        OR (p.polroles && ARRAY[rol, admin] AND NOT p.polroles <@ ARRAY[rol, admin]))
  ) THEN
    RAISE EXCEPTION 'Hay políticas PUBLIC o compartidas con otros roles; revísalas antes de continuar';
  END IF;
  IF EXISTS (SELECT 1 FROM public.piezas WHERE stock < 0)
     OR EXISTS (SELECT 1 FROM public.piezas_pedidos WHERE cantidad <= 0) THEN
    RAISE EXCEPTION 'Corrige primero el stock negativo o las cantidades no positivas';
  END IF;
END $$;

ALTER TABLE public.pedidos ADD COLUMN IF NOT EXISTS codigo_publico UUID;
UPDATE public.pedidos SET codigo_publico = gen_random_uuid() WHERE codigo_publico IS NULL;
ALTER TABLE public.pedidos ALTER COLUMN codigo_publico SET DEFAULT gen_random_uuid();
ALTER TABLE public.pedidos ALTER COLUMN codigo_publico SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pedidos_codigo_publico_key ON public.pedidos(codigo_publico);

ALTER TABLE public.piezas DROP CONSTRAINT IF EXISTS piezas_stock_no_negativo;
ALTER TABLE public.piezas ADD CONSTRAINT piezas_stock_no_negativo CHECK (stock >= 0);
ALTER TABLE public.piezas_pedidos DROP CONSTRAINT IF EXISTS piezas_pedidos_cantidad_positiva;
ALTER TABLE public.piezas_pedidos ADD CONSTRAINT piezas_pedidos_cantidad_positiva CHECK (cantidad > 0);

ALTER TABLE public.piezas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fabricantes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedidos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.piezas_pedidos ENABLE ROW LEVEL SECURITY;

-- Solo el administrador debe acceder a fabricantes; se preserva al propietario.
DO $$
DECLARE
  politica record;
  concesionario record;
BEGIN
  FOR politica IN
    SELECT polname FROM pg_policy WHERE polrelid = 'public.fabricantes'::regclass
  LOOP
    EXECUTE format('DROP POLICY %I ON public.fabricantes', politica.polname);
  END LOOP;

  REVOKE ALL PRIVILEGES ON public.fabricantes FROM PUBLIC, joyeria_admin;
  FOR concesionario IN
    SELECT DISTINCT r.rolname
    FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      JOIN pg_roles r ON r.oid = a.grantee
    WHERE c.oid = 'public.fabricantes'::regclass
      AND r.oid NOT IN (c.relowner, 'joyeria_admin'::regrole::oid)
    UNION
    SELECT DISTINCT r.rolname
    FROM pg_attribute columna JOIN pg_class c ON c.oid = columna.attrelid
      CROSS JOIN LATERAL aclexplode(columna.attacl) a
      JOIN pg_roles r ON r.oid = a.grantee
    WHERE c.oid = 'public.fabricantes'::regclass AND columna.attnum > 0 AND NOT columna.attisdropped
      AND r.oid NOT IN (c.relowner, 'joyeria_admin'::regrole::oid)
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON public.fabricantes FROM %I', concesionario.rolname);
  END LOOP;
END $$;

-- Solo se reemplazan políticas asignadas exclusivamente a los roles de joyería.
DO $$
DECLARE
  politica record;
  roles oid[] := ARRAY['joyeria_publico'::regrole::oid, 'joyeria_admin'::regrole::oid];
BEGIN
  FOR politica IN
    SELECT p.polname, n.nspname, c.relname
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE p.polrelid IN ('public.piezas'::regclass, 'public.pedidos'::regclass, 'public.piezas_pedidos'::regclass)
      AND p.polroles && roles AND p.polroles <@ roles
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', politica.polname, politica.nspname, politica.relname);
  END LOOP;
END $$;

REVOKE ALL PRIVILEGES ON public.piezas, public.pedidos, public.piezas_pedidos FROM joyeria_publico;
REVOKE UPDATE, DELETE, TRUNCATE ON public.piezas, public.pedidos, public.piezas_pedidos FROM joyeria_publico;
REVOKE CREATE ON SCHEMA public FROM joyeria_publico;
REVOKE ALL PRIVILEGES ON SEQUENCE public.piezas_id_seq, public.pedidos_id_seq, public.piezas_pedidos_id_seq FROM joyeria_publico;
REVOKE ALL PRIVILEGES ON public.piezas, public.pedidos, public.piezas_pedidos FROM joyeria_admin;
REVOKE ALL PRIVILEGES ON SEQUENCE public.piezas_id_seq, public.pedidos_id_seq, public.piezas_pedidos_id_seq FROM joyeria_admin;

GRANT USAGE ON SCHEMA public TO joyeria_publico;
GRANT SELECT (id, nombre, descripcion, precio, stock, foto_url, activa, created_at,
  categoria, quilates, fotos_extra, permite_sin_inventario, dias_fabricacion)
  ON public.piezas TO joyeria_publico;
GRANT SELECT (id, codigo_publico, cliente_nombre, cliente_telefono, cliente_direccion,
  created_at, estado, pago_verificado, pago_simulado_completado, reserva_hasta, solicitud_id, solicitud_hash)
  ON public.pedidos TO joyeria_publico;
GRANT INSERT (cliente_nombre, cliente_telefono, cliente_direccion, calle, numero_exterior,
  numero_interior, colonia, codigo_postal, municipio, estado_envio, pais, referencias,
  estado, pago_verificado, pago_simulado_completado, solicitud_id, solicitud_hash, created_at)
  ON public.pedidos TO joyeria_publico;
GRANT SELECT (id, pedido_id, pieza_id, cantidad, precio_unitario)
  ON public.piezas_pedidos TO joyeria_publico;
GRANT INSERT (pedido_id, pieza_id, cantidad, precio_unitario)
  ON public.piezas_pedidos TO joyeria_publico;
GRANT USAGE ON SEQUENCE public.pedidos_id_seq, public.piezas_pedidos_id_seq TO joyeria_publico;

-- DELETE permite limpiar las pruebas, pero también autoriza borrar otros registros.
GRANT USAGE ON SCHEMA public TO joyeria_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.piezas, public.pedidos, public.piezas_pedidos TO joyeria_admin;
GRANT SELECT ON public.fabricantes TO joyeria_admin;
GRANT USAGE ON SEQUENCE public.piezas_id_seq, public.pedidos_id_seq, public.piezas_pedidos_id_seq TO joyeria_admin;

CREATE POLICY admin_piezas ON public.piezas FOR ALL TO joyeria_admin USING (true) WITH CHECK (true);
CREATE POLICY admin_pedidos ON public.pedidos FOR ALL TO joyeria_admin USING (true) WITH CHECK (true);
CREATE POLICY admin_items ON public.piezas_pedidos FOR ALL TO joyeria_admin USING (true) WITH CHECK (true);
CREATE POLICY admin_lee_fabricantes ON public.fabricantes FOR SELECT TO joyeria_admin USING (true);

CREATE POLICY publico_lee_piezas ON public.piezas
  FOR SELECT TO joyeria_publico USING (activa IS TRUE);
CREATE POLICY publico_lee_pedidos ON public.pedidos
  FOR SELECT TO joyeria_publico USING (true);
-- Eliminar esta política al integrar el pago real: el webhook insertará con otro rol.
CREATE POLICY publico_crea_pedidos ON public.pedidos
  FOR INSERT TO joyeria_publico
  WITH CHECK (estado = 'pendiente_simulado' AND pago_verificado IS FALSE
    AND pago_simulado_completado IS TRUE AND reserva_hasta IS NULL);
CREATE POLICY publico_lee_items ON public.piezas_pedidos
  FOR SELECT TO joyeria_publico USING (true);
CREATE POLICY publico_crea_items ON public.piezas_pedidos
  FOR INSERT TO joyeria_publico
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pedidos p
    WHERE p.id = pedido_id AND p.estado = 'pendiente_simulado'
      AND p.pago_verificado IS FALSE AND p.pago_simulado_completado IS TRUE
  ));

-- El propietario es el ejecutor confiable de este script. No usa SQL dinámico.
CREATE OR REPLACE FUNCTION public.bloquear_piezas_para_pedido(p_ids bigint[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 50
     OR EXISTS (SELECT 1 FROM unnest(p_ids) AS i(id) WHERE i.id IS NULL OR i.id <= 0) THEN
    RAISE EXCEPTION 'Identificadores de piezas inválidos' USING ERRCODE = '22023';
  END IF;
  PERFORM p.id FROM public.piezas p WHERE p.id = ANY(p_ids) ORDER BY p.id FOR UPDATE;
  RETURN 1;
END;
$$;
REVOKE ALL ON FUNCTION public.bloquear_piezas_para_pedido(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bloquear_piezas_para_pedido(bigint[]) TO joyeria_publico, joyeria_admin;

-- La tabla es exclusiva del límite de consultas; no se guarda la IP directamente.
DO $$
DECLARE
  tabla oid := to_regclass('public.intentos_consulta_pedido');
  funcion oid := to_regprocedure('public.limitar_consulta_pedido(text,boolean)');
BEGIN
  IF tabla IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_class WHERE oid = tabla
      AND (relowner <> current_user::regrole OR relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'Revisa la propiedad y FORCE RLS de intentos_consulta_pedido';
  END IF;
  IF tabla IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_policy
    WHERE polrelid = tabla
      AND (polname NOT IN ('admin_lee_intentos', 'admin_borra_intentos')
        OR polroles <> ARRAY['joyeria_admin'::regrole::oid])
  ) THEN
    RAISE EXCEPTION 'Hay políticas adicionales en intentos_consulta_pedido; revísalas antes de continuar';
  END IF;
  IF funcion IS NOT NULL AND (SELECT proowner FROM pg_proc WHERE oid = funcion) <> current_user::regrole THEN
    RAISE EXCEPTION 'La función limitar_consulta_pedido tiene otro propietario';
  END IF;
  IF funcion IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid = funcion AND a.privilege_type = 'EXECUTE'
      AND a.grantee NOT IN (0, p.proowner, 'joyeria_publico'::regrole::oid, 'joyeria_admin'::regrole::oid)
  ) THEN
    RAISE EXCEPTION 'La función limitar_consulta_pedido tiene permisos EXECUTE adicionales';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.intentos_consulta_pedido (
  clave text NOT NULL CHECK (clave ~ '^[0-9a-f]{64}$'),
  fecha timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS intentos_consulta_clave_fecha_idx
  ON public.intentos_consulta_pedido (clave, fecha);
CREATE INDEX IF NOT EXISTS intentos_consulta_fecha_idx
  ON public.intentos_consulta_pedido (fecha);
ALTER TABLE public.intentos_consulta_pedido ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.intentos_consulta_pedido FROM joyeria_publico, joyeria_admin;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid = 'public.intentos_consulta_pedido'::regclass
      AND a.grantee <> c.relowner
  ) THEN
    RAISE EXCEPTION 'Hay permisos adicionales en intentos_consulta_pedido; revísalos antes de continuar';
  END IF;
END $$;

GRANT SELECT (clave) ON public.intentos_consulta_pedido TO joyeria_admin;
GRANT DELETE ON public.intentos_consulta_pedido TO joyeria_admin;
DROP POLICY IF EXISTS admin_lee_intentos ON public.intentos_consulta_pedido;
CREATE POLICY admin_lee_intentos ON public.intentos_consulta_pedido FOR SELECT TO joyeria_admin USING (true);
DROP POLICY IF EXISTS admin_borra_intentos ON public.intentos_consulta_pedido;
CREATE POLICY admin_borra_intentos ON public.intentos_consulta_pedido FOR DELETE TO joyeria_admin USING (true);

CREATE OR REPLACE FUNCTION public.limitar_consulta_pedido(p_clave text, p_fallo boolean)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  cantidad integer;
  primer_intento timestamptz;
  ahora timestamptz;
BEGIN
  IF p_clave IS NULL OR p_clave !~ '^[0-9a-f]{64}$' OR p_fallo IS NULL THEN
    RAISE EXCEPTION 'Datos inválidos para el límite de consultas' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_clave, 187393));
  ahora := clock_timestamp();
  DELETE FROM public.intentos_consulta_pedido
  WHERE ctid IN (
    SELECT ctid FROM public.intentos_consulta_pedido
    WHERE fecha <= ahora - interval '24 hours'
    ORDER BY fecha LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  SELECT count(*), min(fecha) INTO cantidad, primer_intento
  FROM public.intentos_consulta_pedido
  WHERE clave = p_clave AND fecha > ahora - interval '24 hours';
  IF cantidad >= 5 THEN
    RETURN greatest(1, ceil(extract(epoch FROM (primer_intento + interval '24 hours' - ahora)))::integer);
  END IF;
  IF p_fallo THEN
    INSERT INTO public.intentos_consulta_pedido (clave, fecha) VALUES (p_clave, ahora);
  END IF;
  RETURN 0;
END;
$$;
REVOKE ALL ON FUNCTION public.limitar_consulta_pedido(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.limitar_consulta_pedido(text, boolean) TO joyeria_publico, joyeria_admin;

-- Detecta privilegios heredados o concedidos a PUBLIC que el REVOKE directo no elimina.
DO $$
DECLARE
  tabla regclass;
BEGIN
  FOREACH tabla IN ARRAY ARRAY['public.piezas'::regclass, 'public.pedidos'::regclass, 'public.piezas_pedidos'::regclass]
  LOOP
    IF has_any_column_privilege('joyeria_publico', tabla, 'UPDATE')
       OR has_table_privilege('joyeria_publico', tabla, 'DELETE')
       OR has_table_privilege('joyeria_publico', tabla, 'TRUNCATE') THEN
      RAISE EXCEPTION 'joyeria_publico conserva privilegios de escritura no permitidos en %', tabla;
    END IF;
  END LOOP;
  IF has_schema_privilege('joyeria_publico', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'joyeria_publico conserva CREATE sobre el esquema public';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname IN ('joyeria_publico', 'anon', 'authenticated')
      AND (has_any_column_privilege(r.oid, 'public.fabricantes', 'SELECT')
        OR has_any_column_privilege(r.oid, 'public.fabricantes', 'INSERT')
        OR has_any_column_privilege(r.oid, 'public.fabricantes', 'UPDATE')
        OR has_any_column_privilege(r.oid, 'public.fabricantes', 'REFERENCES')
        OR has_table_privilege(r.oid, 'public.fabricantes', 'DELETE')
        OR has_table_privilege(r.oid, 'public.fabricantes', 'TRUNCATE')
        OR has_table_privilege(r.oid, 'public.fabricantes', 'TRIGGER'))
  ) THEN
    RAISE EXCEPTION 'Un rol público conserva permisos efectivos sobre fabricantes; revisa sus roles heredados';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid = 'public.fabricantes'::regclass
      AND a.grantee NOT IN (c.relowner, 'joyeria_admin'::regrole::oid)
    UNION ALL
    SELECT 1 FROM pg_attribute columna JOIN pg_class c ON c.oid = columna.attrelid
      CROSS JOIN LATERAL aclexplode(columna.attacl) a
    WHERE c.oid = 'public.fabricantes'::regclass AND columna.attnum > 0 AND NOT columna.attisdropped
      AND a.grantee NOT IN (c.relowner, 'joyeria_admin'::regrole::oid)
  ) THEN
    RAISE EXCEPTION 'Hay concesiones adicionales sobre fabricantes; revisa sus propietarios y otorgantes';
  END IF;
  IF has_any_column_privilege('joyeria_publico', 'public.intentos_consulta_pedido', 'SELECT')
     OR has_any_column_privilege('joyeria_publico', 'public.intentos_consulta_pedido', 'INSERT')
     OR has_any_column_privilege('joyeria_publico', 'public.intentos_consulta_pedido', 'UPDATE')
     OR has_table_privilege('joyeria_publico', 'public.intentos_consulta_pedido', 'DELETE')
     OR has_table_privilege('joyeria_publico', 'public.intentos_consulta_pedido', 'TRUNCATE') THEN
    RAISE EXCEPTION 'joyeria_publico conserva acceso directo a intentos_consulta_pedido';
  END IF;
  IF has_any_column_privilege('joyeria_publico', 'public.piezas', 'INSERT')
     OR has_sequence_privilege('joyeria_publico', 'public.piezas_id_seq', 'USAGE')
     OR has_sequence_privilege('joyeria_publico', 'public.piezas_id_seq', 'UPDATE')
     OR has_sequence_privilege('joyeria_publico', 'public.pedidos_id_seq', 'UPDATE')
     OR has_sequence_privilege('joyeria_publico', 'public.piezas_pedidos_id_seq', 'UPDATE') THEN
    RAISE EXCEPTION 'joyeria_publico conserva privilegios de inserción o secuencia no permitidos';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = 'public.pedidos'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND a.attname <> ALL (ARRAY['cliente_nombre', 'cliente_telefono', 'cliente_direccion', 'calle',
        'numero_exterior', 'numero_interior', 'colonia', 'codigo_postal', 'municipio', 'estado_envio',
        'pais', 'referencias', 'estado', 'pago_verificado', 'pago_simulado_completado',
        'solicitud_id', 'solicitud_hash', 'created_at'])
      AND has_column_privilege('joyeria_publico', a.attrelid, a.attname, 'INSERT')
  ) THEN
    RAISE EXCEPTION 'joyeria_publico conserva INSERT sobre columnas no concedidas de pedidos';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = 'public.pedidos'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND a.attname <> ALL (ARRAY['id', 'codigo_publico', 'cliente_nombre', 'cliente_telefono',
        'cliente_direccion', 'created_at', 'estado', 'pago_verificado', 'pago_simulado_completado',
        'reserva_hasta', 'solicitud_id', 'solicitud_hash'])
      AND has_column_privilege('joyeria_publico', a.attrelid, a.attname, 'SELECT')
  ) THEN
    RAISE EXCEPTION 'joyeria_publico conserva SELECT sobre columnas no concedidas de pedidos';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = 'public.piezas'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND a.attname <> ALL (ARRAY['id', 'nombre', 'descripcion', 'precio', 'stock', 'foto_url', 'activa',
        'created_at', 'categoria', 'quilates', 'fotos_extra', 'permite_sin_inventario', 'dias_fabricacion'])
      AND has_column_privilege('joyeria_publico', a.attrelid, a.attname, 'SELECT')
  ) THEN
    RAISE EXCEPTION 'joyeria_publico conserva SELECT sobre columnas no concedidas de piezas';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = 'public.piezas_pedidos'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND ((a.attname <> ALL (ARRAY['id', 'pedido_id', 'pieza_id', 'cantidad', 'precio_unitario'])
          AND has_column_privilege('joyeria_publico', a.attrelid, a.attname, 'SELECT'))
        OR (a.attname <> ALL (ARRAY['pedido_id', 'pieza_id', 'cantidad', 'precio_unitario'])
          AND has_column_privilege('joyeria_publico', a.attrelid, a.attname, 'INSERT')))
  ) THEN
    RAISE EXCEPTION 'joyeria_publico conserva privilegios sobre columnas no concedidas de piezas_pedidos';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid = 'public.bloquear_piezas_para_pedido(bigint[])'::regprocedure
      AND a.privilege_type = 'EXECUTE'
      AND a.grantee NOT IN (p.proowner, 'joyeria_publico'::regrole::oid, 'joyeria_admin'::regrole::oid)
  ) THEN
    RAISE EXCEPTION 'La función conserva permisos EXECUTE adicionales; revisa los privilegios predeterminados';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid = 'public.limitar_consulta_pedido(text,boolean)'::regprocedure
      AND a.privilege_type = 'EXECUTE'
      AND a.grantee NOT IN (p.proowner, 'joyeria_publico'::regrole::oid, 'joyeria_admin'::regrole::oid)
  ) THEN
    RAISE EXCEPTION 'La función de límite conserva permisos EXECUTE adicionales';
  END IF;
END $$;

COMMIT;
