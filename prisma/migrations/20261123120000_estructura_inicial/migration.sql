CREATE SCHEMA IF NOT EXISTS "public";

CREATE TABLE "fabricantes" (
    "id" BIGSERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "whatsapp" TEXT NOT NULL,
    CONSTRAINT "fabricantes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "piezas" (
    "id" BIGSERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "precio" DECIMAL NOT NULL,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "foto_url" TEXT,
    "fabricante_id" BIGINT,
    "activa" BOOLEAN DEFAULT true,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "categoria" TEXT DEFAULT 'oro',
    "quilates" DECIMAL,
    "fotos_extra" TEXT,
    "permite_sin_inventario" BOOLEAN NOT NULL DEFAULT false,
    "dias_fabricacion" INTEGER NOT NULL DEFAULT 3,
    CONSTRAINT "piezas_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pedidos" (
    "id" BIGSERIAL NOT NULL,
    "cliente_nombre" TEXT,
    "cliente_telefono" TEXT,
    "cliente_direccion" TEXT,
    "estado" TEXT DEFAULT 'pendiente',
    "pago_id" TEXT,
    "pago_verificado" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pedidos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "piezas_pedidos" (
    "id" BIGSERIAL NOT NULL,
    "pedido_id" BIGINT NOT NULL,
    "pieza_id" BIGINT,
    "cantidad" INTEGER NOT NULL DEFAULT 1,
    "precio_unitario" DECIMAL,
    CONSTRAINT "piezas_pedidos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "piezas_pedidos_pieza_id_idx" ON "piezas_pedidos"("pieza_id");

ALTER TABLE "piezas" ADD CONSTRAINT "piezas_fabricante_id_fkey" FOREIGN KEY ("fabricante_id") REFERENCES "fabricantes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "piezas_pedidos" ADD CONSTRAINT "piezas_pedidos_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "piezas_pedidos" ADD CONSTRAINT "piezas_pedidos_pieza_id_fkey" FOREIGN KEY ("pieza_id") REFERENCES "piezas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
