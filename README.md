# Desarrollo local

Se necesita Node.js 22.13 o posterior y npm.

1. Instala las dependencias con `npm install`.
2. Configura `DATABASE_URL` en el archivo `.env` con la conexión PostgreSQL de
   la base de desarrollo. Mantén este archivo privado y no compartas sus
   credenciales. Para cambios de esquema se requiere un rol con los permisos
   correspondientes; la aplicación debe usar un rol distinto y limitado.
3. Ejecuta `npm run dev` y abre `http://localhost:8888`.

La página se edita en `public/index.html`, las funciones están en
`netlify/functions` y el esquema Prisma en `prisma/schema.prisma`. La carpeta
`public` contiene los archivos estáticos; `.env` y la conexión PostgreSQL
permanecen en el servidor.

Para una base nueva, `npx prisma migrate deploy` aplica las migraciones
existentes. No uses `migrate reset` con datos que deban conservarse. Para
Netlify, configura `DATABASE_URL` como variable de entorno de servidor y usa
una conexión adecuada para funciones serverless. Para migraciones puede
necesitarse una conexión directa con permisos de administración.

## Pedidos e inventario

Un pedido agrupa sus piezas en `piezas_pedidos`. Al enviarlo queda en estado
`pendiente` y sin pago verificado. No se cobra, no se reserva ni se modifica el
stock real. Las piezas configuradas con `permite_sin_inventario` pueden
solicitarse sin existencias; `dias_fabricacion` indica el plazo de fabricación.

El catálogo calcula las existencias como stock real menos las cantidades de
pedidos pendientes con pago verificado. **Aún no existen integración de pago,
verificación por webhook ni confirmación administrativa.** No se debe marcar
un pago como verificado desde el cliente. Estas operaciones futuras deben
comprobar la disponibilidad y actualizar pagos o inventario en transacciones
atómicas; si no hay inventario al confirmar un pago, también debe resolverse
el reembolso. Los pagos simulados importados no se consideran verificados.

La aplicación todavía necesita permisos de base de datos de mínimo privilegio,
protección contra abuso y la integración segura de pagos antes de producción.
Netlify Dev escucha en todas las interfaces de red: protege el puerto 8888 con
el firewall y no lo uses en redes no confiables.
