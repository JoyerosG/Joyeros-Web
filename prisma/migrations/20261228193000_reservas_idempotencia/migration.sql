ALTER TABLE "pedidos"
  ADD COLUMN "solicitud_id" TEXT,
  ADD COLUMN "solicitud_hash" TEXT,
  ADD COLUMN "reserva_hasta" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "pedidos_solicitud_id_key" ON "pedidos"("solicitud_id");
