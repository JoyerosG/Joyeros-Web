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

## Compra y envío

Para habilitar el botón de compra en desarrollo, configura `PAGO_SIMULADO=true`
en el entorno del servidor. Cualquier otro valor lo deshabilita también en la
función que crea pedidos. La simulación no realiza ningún cobro ni verifica el
pago real. Una simulación exitosa aparta las piezas hasta que se gestione el
pedido y queda identificada como `pendiente_simulado`.

El código postal consulta la [API comunitaria SEPOMEX](https://github.com/IcaliaLabs/sepomex)
para sugerir colonias, ciudad y estado. La consulta envía el código postal y la
dirección IP del navegador a ese servicio. Es gratuito, con límites y sin
garantía de disponibilidad; si falla, los campos siguen siendo editables.
No completa calle ni números. Calle, número exterior, colonia, código postal de
cinco dígitos, ciudad y estado son obligatorios; interior y referencias son
opcionales.
El teléfono debe contener solo dígitos, sin la lada seleccionada: 10 para
México y Estados Unidos, 8 para Guatemala o 7 para Belice. Se guarda junto a su
prefijo internacional.

Google Places está desactivado por defecto. Para habilitarlo, configura
`GOOGLE_PLACES_HABILITADO=true` y `GOOGLE_MAPS_BROWSER_API_KEY`, y habilita Maps
JavaScript API y Places API (New) en Google Cloud. La clave se entrega al
navegador: usa una clave dedicada, restringida por referencias HTTP y API, con
cuotas y facturación apropiadas.

## Pedidos e inventario

Un pedido agrupa sus piezas en `piezas_pedidos`. Al enviarlo queda en estado
`pendiente` y sin pago verificado. Antes del pago simulado, el servidor bloquea
las piezas, comprueba el inventario, calcula el importe y crea una reserva
transaccional de cinco minutos. Al completar el pago simulado, las piezas siguen
apartadas aunque pasen esos cinco minutos. El catálogo descuenta reservas
vigentes, pedidos pendientes con pago real verificado y simulaciones exitosas pendientes;
el stock físico en `piezas` no se modifica. Al vencer una reserva sin pago debe
comprobarse de nuevo la disponibilidad. Las piezas con
`permite_sin_inventario` pueden solicitarse sin existencias.

Cada intento lleva un identificador único: los reintentos con los mismos datos
devuelven el mismo pedido, y con datos diferentes se rechazan. El navegador lo
conserva durante la sesión ante errores o recargas. Una compra nueva después
de recibir la confirmación usa otro identificador; no puede distinguirse
automáticamente de una compra repetida intencional.

## Consultar un pedido

El cliente recibe un número aleatorio y la fecha de creación en la zona horaria
de Ciudad de México. La consulta requiere ambos datos y el teléfono del pedido;
es de solo lectura y muestra estado, datos de entrega y piezas. La imagen es la
actual del catálogo; si la pieza ya no existe o no tiene foto, aparece un
marcador. El número es
privado: no debe publicarse ni compartirse con desconocidos. Para cambios o
preguntas se puede llamar al 33 2511 5646.

Antes de usar esta función, ejecuta manualmente en pgAdmin
`Scripts/agregar-codigo-pedido.sql` sobre la base correcta. Añade la columna y
asigna códigos a los pedidos existentes sin cambiar sus IDs internos. Los
clientes con pedidos anteriores necesitarán que la tienda les facilite su
código de forma segura; los registros sin fecha de creación no se podrán
consultar. El SQL también es necesario para una base nueva después de aplicar
las migraciones existentes.

La combinación de código, teléfono y fecha no sustituye una cuenta o una
verificación por SMS. Antes de producción se necesita limitar intentos en el
servidor o el proveedor y proteger los registros de acceso.

**Aún no existen integración de pago real, verificación por webhook ni
confirmación administrativa.** Antes de cobrar, la integración deberá usar
idempotencia del proveedor, autenticar webhooks y confirmar atómicamente pago
e inventario. Si la reserva venció, deberá volver a comprobar disponibilidad;
si ya se pagó y no hay stock, deberá gestionar el reembolso. No se debe marcar
un pago como verificado desde el cliente ni considerar verificado un pago
simulado.

## Restablecer datos de prueba

El archivo `Scripts/restablecer-pruebas.sql` está pensado para ejecutarse
manualmente en pgAdmin. **Elimina todos los pedidos y sus líneas, reinicia sus
IDs y establece el stock de todas las piezas en 3**. No cambia los IDs de las
piezas. Es irreversible tras `COMMIT`: detén la aplicación, revisa la conexión
y respalda los datos que deban conservarse antes de ejecutarlo.

La aplicación todavía necesita permisos de base de datos de mínimo privilegio,
protección contra abuso y la integración segura de pagos antes de producción.
Netlify Dev escucha en todas las interfaces de red: protege el puerto 8888 con
el firewall y no lo uses en redes no confiables.
