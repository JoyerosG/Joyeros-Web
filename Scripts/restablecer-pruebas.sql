-- ADVERTENCIA: borra TODOS los pedidos y sus piezas, y reinicia sus IDs.
-- Cambia el stock de TODAS las piezas a 3. No modifica los IDs de las piezas.
-- Es irreversible una vez confirmado. Verifica la conexión y detén la aplicación.
BEGIN;

TRUNCATE TABLE public.piezas_pedidos, public.pedidos RESTART IDENTITY;
UPDATE public.piezas SET stock = 3;

COMMIT;
