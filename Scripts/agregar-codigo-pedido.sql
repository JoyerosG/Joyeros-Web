-- Ejecutar manualmente en pgAdmin sobre la base correcta, antes de desplegar.
-- Los pedidos anteriores recibirán un código nuevo; conserva un respaldo.
BEGIN;

ALTER TABLE public.pedidos ADD COLUMN IF NOT EXISTS codigo_publico UUID;
UPDATE public.pedidos SET codigo_publico = gen_random_uuid() WHERE codigo_publico IS NULL;
ALTER TABLE public.pedidos ALTER COLUMN codigo_publico SET DEFAULT gen_random_uuid();
ALTER TABLE public.pedidos ALTER COLUMN codigo_publico SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pedidos_codigo_publico_key ON public.pedidos(codigo_publico);

COMMIT;
