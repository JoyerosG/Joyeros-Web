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

El proyecto está en desarrollo y no conserva migraciones Prisma. La base
existente debe coincidir con `prisma/schema.prisma`. Para una base nueva,
puedes sincronizar el esquema con `npx prisma db push`; revisa cuidadosamente
los cambios y respalda cualquier dato antes de usarlo en una base existente.
Si más adelante se retoman migraciones, reconcilia primero su historial con
la base. Para Netlify, configura `DATABASE_URL` como variable de entorno de
servidor y usa una conexión adecuada para funciones serverless.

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
`pendiente_simulado` únicamente después de que la función de pago simulado
devuelve éxito; no se cobra dinero. En una transacción `ReadCommitted`, el
servidor bloquea las piezas por ID, comprueba disponibilidad, calcula el
importe con precios de la base y procesa la simulación antes de insertar el
pedido y sus líneas. Un rechazo o error de pago no inserta ningún pedido. La
dirección se guarda en sus campos individuales y también en el campo de texto
para consultas existentes.

La disponibilidad resta solo pedidos `pendiente_simulado` con simulación
completada y pedidos `pendiente` con pago real verificado. No hay reserva
temporal de cinco minutos en el flujo nuevo: el catálogo aparta las unidades
pagadas hasta que se confirmen o cancelen. El stock físico no cambia hasta la
confirmación administrativa. Las piezas con `permite_sin_inventario` pueden
solicitarse sin existencias.

Cada intento lleva un identificador único: los reintentos con los mismos datos
devuelven el mismo pedido, y con datos diferentes se rechazan. El navegador lo
conserva durante la sesión ante errores o recargas. Una compra nueva después
de recibir la confirmación usa otro identificador; no puede distinguirse
automáticamente de una compra repetida intencional. Si el pedido fue cancelado,
un reintento devuelve 409; el cliente puede iniciar otra compra de forma explícita.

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

### Permisos y pruebas de base de datos

Hay dos scripts SQL: `Scripts/permisos.sql` configura permisos, políticas,
bloqueos, códigos públicos, límite de consultas y restricciones de inventario;
el otro restablece datos de prueba. Ejecuta manualmente **solo `Scripts/permisos.sql`** para
preparar una base de desarrollo que ya tenga el esquema Prisma. Debe ejecutarlo
un propietario confiable de las cuatro tablas, capaz de ver y bloquear todas
las filas. Requiere los roles existentes `joyeria_publico` y `joyeria_admin`;
no cambia sus contraseñas ni crea los roles. Asigna un código a los pedidos
que no lo tengan y comprueba que no haya stock negativo ni cantidades no
positivas. Respalda los datos antes de ejecutarlo.

El script reemplaza las políticas asignadas exclusivamente a los roles de
joyería en piezas y pedidos, y sus permisos directos sobre esas tablas.
Conserva las políticas de otros roles y aborta ante políticas PUBLIC o
compartidas que puedan interferir. En `fabricantes`, en cambio, activa RLS,
retira las políticas y los permisos anteriores y deja lectura únicamente para
`joyeria_admin`. También retira los permisos de `PUBLIC`, `anon` y
`authenticated` sobre esa tabla; esto deshabilita su acceso por la Data API.
El propietario, los superusuarios y los miembros con acceso al rol
administrativo conservan sus facultades. Revisa cualquier error antes de
continuar.

La aplicación pública usa `DATABASE_URL` con `joyeria_publico`: SELECT e INSERT
limitados, sin UPDATE, DELETE ni TRUNCATE. Para bloquear piezas sin conceder
UPDATE, el script instala una función `SECURITY DEFINER` parametrizada y sin
SQL dinámico; su propietario confiable conserva los permisos de bloqueo. El
script concede a `joyeria_admin` SELECT, INSERT, UPDATE y DELETE sobre las tres
tablas y las políticas RLS correspondientes; DELETE se necesita para limpiar
las pruebas y no se restringe a ellas por la base. En fabricantes concede
solo lectura. La política de inserción de pagos simulados debe retirarse al
integrar el pago real.

Estos permisos **no aíslan a cada cliente**: el rol público compartido puede
leer las columnas concedidas de todos los pedidos y agregar líneas a pedidos
simulados. Quien obtenga esa credencial puede también insertar pedidos
simulados sin pasar por la aplicación, incluso con una fecha elegida: Prisma
necesita permiso INSERT sobre `created_at`. Mantén la conexión privada y no uses
esta configuración como autorización de pagos reales. Antes de producción,
implementa aislamiento, control de abuso y una integración de pago segura.

Las pruebas de PostgreSQL están desactivadas salvo `RUN_DB_TESTS=true`. Escriben
en la base real indicada por `DATABASE_URL`, que debe tener permisos para crear
y limpiar las piezas y pedidos de prueba y realizar las operaciones del
administrador. Configura además `PUBLIC_TEST_DATABASE_URL` con el rol
`joyeria_publico` sobre **la misma base**, con el SQL anterior aplicado. No
compartas estas conexiones. Las pruebas crean piezas activas con el nombre
`[PRUEBA NO COMPRAR ...]`: restringe el acceso al catálogo mientras corren.
Solo intentan limpiar sus propios IDs y notifican los identificadores si falla
la limpieza; interrumpir el proceso puede dejar registros.

En PowerShell, después de configurar las conexiones de forma privada:

```powershell
$env:RUN_DB_TESTS = "true"
node --test test\pedidos-db.test.js test\admin-db.test.js test\publico-db.test.js test\consulta-limite-db.test.js
Remove-Item Env:\RUN_DB_TESTS
```

## Consultar un pedido

El cliente recibe un número aleatorio y la fecha de creación en la zona horaria
de Ciudad de México. La consulta requiere ambos datos y el teléfono del pedido;
es de solo lectura y muestra estado, datos de entrega y piezas. La imagen es la
actual del catálogo; si la pieza ya no existe o no tiene foto, aparece un
marcador. El número es
privado: no debe publicarse ni compartirse con desconocidos. Para cambios o
preguntas se puede llamar al 33 2511 5646.

El script `Scripts/permisos.sql` añade la columna si no existe y asigna
códigos a los pedidos que no tengan uno, sin cambiar sus IDs internos. Los
clientes con pedidos anteriores necesitarán que la tienda les facilite su
código de forma segura; los registros sin fecha de creación no se podrán
consultar.

La combinación de código, teléfono y fecha no sustituye una cuenta o una
verificación por SMS. Tras cinco intentos fallidos desde una IP en una ventana
móvil de 24 horas, se bloquean las consultas desde esa IP hasta que expire el
fallo más antiguo. Incluso una consulta correcta se bloquea durante ese plazo;
las consultas correctas anteriores no consumen intentos. Personas de una
misma red pueden compartir el bloqueo, y cambiar de IP puede evadirlo.

El límite usa la IP proporcionada por Netlify en `x-nf-client-connection-ip`
y se cierra ante una IP ausente o inválida. Debe desplegarse detrás de Netlify
o ejecutarse localmente con `netlify dev`; no expongas directamente el servidor
de funciones ni confíes en cabeceras enviadas por clientes fuera de ese proxy.
Los fallos se sincronizan en PostgreSQL y el rol público no tiene acceso
directo a su tabla. Se guarda un hash de la IP, no la IP en texto; el hash
puede seguir siendo identificable y no equivale a anonimización. Cada consulta
elimina hasta cien intentos vencidos, por lo que pueden conservarse más de
24 horas si no hay tráfico suficiente. Este límite no impide leer directamente
pedidos a quien obtenga la credencial de base de datos.

**Aún no existen integración de pago real ni verificación por webhook.**
Antes de cobrar, la integración deberá usar
idempotencia del proveedor y autenticar webhooks. No se debe llamar al
proveedor dentro de la transacción de bloqueo: un webhook con rol propio
insertará el pedido tras verificar el pago y comprobará atómicamente el
inventario. Si se pagó y no hay stock, deberá gestionar el reembolso. No se
debe marcar un pago como verificado desde el cliente ni considerar verificado
un pago simulado.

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
