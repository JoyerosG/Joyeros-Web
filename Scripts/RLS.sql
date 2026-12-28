
-- 1. Cerrar la Data API (llave anon/publicable)
alter table public.piezas enable row level security;
alter table public.fabricantes enable row level security;
alter table public.pedidos enable row level security;
alter table public.piezas_pedidos enable row level security;
alter table public._prisma_migrations enable row level security;
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- 2. Rol público (el que usa Netlify)
create role joyeria_publico with login password 'CAMBIAR' noinherit nobypassrls;
grant select on public.piezas to joyeria_publico;
grant select (id, estado, pago_verificado) on public.pedidos to joyeria_publico;
grant insert (cliente_nombre, cliente_telefono, cliente_direccion, estado, created_at)
  on public.pedidos to joyeria_publico;
grant select, insert on public.piezas_pedidos to joyeria_publico;
grant usage on sequence public.pedidos_id_seq, public.piezas_pedidos_id_seq to joyeria_publico;

create policy publico_lee_piezas on public.piezas
  for select to joyeria_publico using (activa is true);
create policy publico_lee_pedidos on public.pedidos
  for select to joyeria_publico using (true);
create policy publico_crea_pedidos on public.pedidos
  for insert to joyeria_publico
  with check (estado = 'pendiente' and pago_verificado = false);
create policy publico_lee_items on public.piezas_pedidos
  for select to joyeria_publico using (true);
create policy publico_crea_items on public.piezas_pedidos
  for insert to joyeria_publico with check (true);

create role joyeria_admin with login password 'CAMBIAR' noinherit bypassrls;
grant select, insert, update on public.piezas, public.fabricantes to joyeria_admin;
grant select, update on public.pedidos, public.piezas_pedidos to joyeria_admin;
grant usage on all sequences in schema public to joyeria_admin;