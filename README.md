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

## Administración local

El panel no tiene contraseña y está desactivado por defecto. Para habilitarlo
solo en el servidor local, configura en `.env`:

```dotenv
ADMIN_HABILITADO=true
```

El panel usa la misma `DATABASE_URL` que el resto de la aplicación. Para
administrar piezas y pedidos, esta debe corresponder a un rol con los permisos
necesarios; si usas un rol público sin ellos, las operaciones fallarán. No
compartas la conexión. Reinicia `npm run dev` después de cambiar el entorno.
Aparecerá el enlace **Administración** en el
inicio; tanto el HTML como todas las operaciones del servidor devuelven 404
si `ADMIN_HABILITADO` no es exactamente `true`.

Las fotos se suben desde el servidor al depósito público `Fotos` de Supabase
usando `SUPABASE_URL` y `SUPABASE_SECRET_KEY` del entorno. La clave secreta no
debe compartirse ni enviarse al navegador. Se aceptan JPG, PNG y WebP de hasta
3 MB por archivo. Al quitar una foto de una pieza, se desvincula pero no se
borra del depósito, pues otras piezas podrían usarla. Si una subida termina
pero falla el guardado o se interrumpe el proceso, el archivo puede quedar sin
vincular; al reintentar sin cerrar el formulario se reutilizan las fotos ya
subidas.

La bandera no es autenticación: cualquier persona que pueda acceder al servidor
habilitado puede usar el panel y sus funciones directamente. Netlify Dev
escucha en todas las interfaces; restringe el puerto 8888 con el firewall y
no lo utilices en redes no confiables. No actives el panel en Netlify sin
agregar antes autenticación y controles de acceso adecuados.

El panel permite crear y editar los datos de las piezas; el ID y la fecha de
creación son de solo lectura. Muestra los pedidos y confirma únicamente los
que tienen pago real verificado o simulación exitosa. La confirmación bloquea
el pedido y sus piezas en una transacción, descuenta la cantidad completa del
inventario físico y libera su reserva; repetirla no vuelve a descontar. Una
pieza sobre pedido se puede solicitar sin existencias, pero no se puede
confirmar hasta que haya inventario para todas sus unidades. Confirmar un
pedido simulado no convierte su pago en real. Las ediciones
rechazan inventario desactualizado y, para piezas que no permiten venta sin
existencias, stock inferior a las reservas pendientes.

Se pueden cancelar pedidos pendientes o confirmados, pero no enviados ni
entregados. La cancelación libera la reserva de un pedido pendiente o devuelve
la cantidad completa de cada pieza de un pedido confirmado, sin repetir el
ajuste si se cancela nuevamente. No realiza reembolsos: cualquier pago real
debe reembolsarse por separado. La versión anterior permitía confirmar piezas
sobre pedido descontando solo parte de las unidades; antes de cancelar un
pedido confirmado con esa versión, verifica que efectivamente se haya
descontado la cantidad completa, porque no se guardó el descuento histórico.

La cadena pública debe usar un rol distinto y limitado. El archivo
`Scripts/RLS.sql` es un borrador anterior: permite al rol público leer estados
de pedidos y líneas, y no contempla todos los campos y operaciones del flujo
actual. No demuestra aislamiento completo ni debe aplicarse sin revisarlo.
Los permisos efectivos y las políticas RLS deben validarse en la base antes
de exponer el sitio; no basta con ocultar el enlace de administración.

Para probar la concurrencia con PostgreSQL, prepara una base **local y
desechable** con el esquema completo, incluida la columna `codigo_publico`.
Después, en PowerShell, configura `ADMIN_TEST_DATABASE_URL` para esa base,
`RUN_ADMIN_DB_INTEGRATION=true` y ejecuta `node --test test\admin-db.test.js`.
La prueba exige un servidor local y `test` en el nombre de la base; crea y
elimina registros de prueba y no debe usarse con datos importantes.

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

**Aún no existen integración de pago real ni verificación por webhook.**
Antes de cobrar, la integración deberá usar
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
