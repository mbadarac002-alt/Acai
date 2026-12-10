# Açaí · Pedidos mayoristas (prototipo)

Sistema para recibir y administrar pedidos mayoristas de baldes de açaí.

## Cómo correrlo

Requiere Node.js 22.13 o superior.

```bash
npm install
npm start
```

- Página de pedidos para clientes: http://localhost:3000
- Panel del propietario: http://localhost:3000/admin (usuario `admin`, contraseña `admin`)

## Funcionamiento

1. El cliente completa nombre, DNI, dirección, teléfono y cantidad de baldes (mayor a 0 y hasta 50), y opcionalmente comentarios para ese pedido (hasta 300 caracteres, ej. "tocar timbre 2B"). El comentario llega al propietario en el mail y en Telegram, y se ve en el panel y en el historial del cliente.
2. Si es su primer pedido (DNI nuevo), se registra en la base de **clientes**. Si ya existía, se actualizan sus datos de contacto.
3. Se registra el pedido en la base de **pedidos** con estado *Recibido*.
4. Se le muestra al cliente la fecha de entrega y el precio.
5. Se avisa al propietario por mail, Telegram o ambos, según lo que elija en el panel.

### Historial del cliente

En la página de pedidos, la sección **Mis pedidos** permite consultar el historial ingresando solo el DNI, con filtro opcional por rango de fechas del pedido (desde/hasta, inclusivos). Se muestran número, fecha, baldes, descuento, total, fecha de entrega y estado. Nota: al identificarse solo por DNI, cualquiera que conozca un DNI puede ver los pedidos asociados.

### Filtros del panel

En **Gestión pedidos** del panel, el propietario puede filtrar (criterios combinables, se aplican al escribir) por DNI, nombre del cliente y texto del comentario (ambos sin distinguir mayúsculas ni acentos), estado, con/sin descuento, rango de fecha del pedido y rango de fecha de entrega. Se muestra un resumen de los resultados: cantidad de pedidos, baldes y total.

### Eliminar pedidos

En **Gestión pedidos** del panel, cada pedido tiene un botón **Eliminar** que pide confirmación. El borrado es **lógico**: el pedido queda en la base de datos marcado como eliminado, pero deja de verse para el cliente (en "Mis pedidos") y para el propietario. El propietario puede verlos eligiendo en el filtro **Pedidos eliminados** la opción "Ver solo eliminados" o "Ver activos y eliminados"; ahí aparecen atenuados, con la fecha en que se eliminaron. Un pedido eliminado no cuenta para el descuento mensual ni para los totales de clientes y del resumen, y no puede modificarse. No hay opción para restaurarlo desde el panel.

### Notificaciones al propietario

En el panel (**Configuración → Notificaciones de nuevos pedidos**) el propietario elige recibir los avisos por **mail**, **Telegram** o **ambos**, y carga su email y su ID de chat de Telegram. El valor por defecto es solo mail. Cada canal es independiente: si uno falla, el pedido y el otro aviso igual se registran.

Los avisos salen **en segundo plano**: el cliente no espera. Cada intento dura como máximo 3 segundos y, ante una falla de red o del servicio, se reintenta hasta 3 veces (tras 1, 2 y 4 segundos); un rechazo (clave o destinatario inválido) no se reintenta. En **Configuración → Últimos avisos** se ve cómo salió cada uno. Los reintentos cubren cortes breves y no continúan si el servidor se reinicia.

**Configurar Telegram (una sola vez):**
1. Quien administra el sistema crea el bot hablando con `@BotFather` en Telegram (comando `/newbot`) y carga el token que le da en la variable de entorno `TELEGRAM_BOT_TOKEN` (en Railway: Variables).
2. El propietario abre ese bot y toca **Iniciar**; si no, el bot no puede escribirle.
3. El propietario busca `@userinfobot`, toca **Iniciar** y copia el número que figura como *Id*.
4. En el panel se pega ese número en "ID de chat de Telegram", se elige el canal y se guarda.

Si el propietario cambia de celular no hay que hacer nada: Telegram está atado a su cuenta, no a su número. Para recibir los avisos en un grupo, se agrega el bot al grupo y se usa el ID del grupo (negativo).

**Cambiar el mail:** escribir el email nuevo en el panel y guardar. Con el remitente de prueba de Resend (`onboarding@resend.dev`) solo se entrega a la dirección con la que se registró la cuenta de Resend; para otro destinatario hay que registrar la cuenta con ese mail o verificar un dominio propio y actualizar `MAIL_FROM`.

### Copia de seguridad

En **Configuración → Copia de seguridad**, el botón **Descargar copia** baja la base completa (`acai-copia-AAAA-MM-DD-HHMM.db`). Conviene hacerlo una vez por semana y guardar el archivo fuera de Railway, en un lugar privado: tiene datos personales de los clientes. La tarjeta avisa si pasaron más de 7 días.

**Revisar una copia en la PC** (PowerShell, en la carpeta del proyecto). Usar un duplicado del archivo, porque el sistema escribe en la base que abre:

```
Copy-Item "$HOME\Downloads\acai-copia-AAAA-MM-DD-HHMM.db" data\revision.db
$env:DB_PATH="data\revision.db"; $env:PORT="3004"; npm start
```

Los datos se ven en `http://localhost:3004/admin` (usuario y contraseña `admin`, salvo que se hayan definido otros).

### Reglas

- **Precio:** precio por balde definido en el panel. Cada pedido guarda el precio del momento en que se hizo.
- **Entrega:** los **martes y viernes**. Cada pedido se entrega el día de entrega más cercano. Un pedido hecho un martes o un viernes antes de la hora de corte se entrega ese mismo día; si se hace en o después de la hora de corte, se entrega el siguiente día de entrega (martes → viernes, viernes → martes). Un pedido hecho cualquier otro día va al próximo martes o viernes.
- **Descuento:** el propietario define un umbral de baldes y un porcentaje. Se suman los baldes del cliente en pedidos del mes calendario en curso, incluido el pedido actual. Si el total alcanza el umbral, el descuento se aplica al total de ese pedido y de los siguientes de ese mes. El conteo se reinicia el día 1 de cada mes.
- **Estados:** Recibido → En proceso → Entregado → Cobrado (se cambian desde el panel).
- **Cobro:** al pasar un pedido a *Cobrado*, el panel pide la forma de pago: contado, transferencia o una combinación indicando cuánto fue de cada una (deben sumar el total del pedido). El detalle queda visible bajo el estado y alimenta las ventas mayoristas del resumen de caja. Cobrado es definitivo: un pedido cobrado ya no puede cambiar de estado. Si se cargó mal la forma de pago, el botón **Corregir cobro** permite modificarla (los montos nuevos también deben sumar el total); el panel indica que fue corregido y cuándo.

## Cómo está organizado el panel

El panel (`/admin`) abre en **Inicio** y tiene un menú por secciones. La sección activa queda en la dirección (`/admin#delivery`), así que recargar la página no vuelve a Inicio. Las reglas están en [spec-panel-menu.md](spec-panel-menu.md); lo verificado, en [verificacion-panel-menu.md](verificacion-panel-menu.md).

| Sección | Qué tiene |
|---|---|
| **Inicio** | Una tarjeta por unidad (Pedidos, Delivery y Carros) con botones Hoy / Esta semana / Este mes (por defecto, el mes) y acceso a cada gestión |
| **Gestión pedidos** | Resumen del período, botón **Cargar pedido** (mismo formulario y reglas que el del cliente), filtros y listado de pedidos mayoristas, y Clientes |
| **Gestión delivery** | Resumen de delivery y carga y listado de pedidos de delivery |
| **Gestión carros** | Resumen de los puntos de venta y cierre diario |
| **Gastos generales** | Carga y listado de gastos generales |
| **Resumen general** | El resumen completo de la caja (cuenta, por unidad, por punto de venta y avisos) |
| **Configuración** | Precios, notificaciones y descuento |

Un pedido cargado desde el panel avisa al propietario igual que uno de un cliente.

## Administración de caja

En el panel, la caja está repartida en **Gestión carros** (cierre diario), **Gastos generales** y **Resumen general**. Las reglas completas están en la sección 9 de [spec.md](spec.md); lo verificado, en [verificacion-caja.md](verificacion-caja.md).

**Antes de empezar:** en **Configuración → Precio del bowl** se cargan los dos precios del bowl (**efectivo** y **transferencia**) y desde qué fecha rigen. Cada cambio se agrega al historial; los anteriores no se pierden.

### Cierre diario

Hay tres puntos de venta (Miramar 1, Miramar 2 y Chapadmalal). Los vendedores no usan el sistema: le rinden al propietario y **él carga el cierre de cada día**, de uno de tres tipos:

- **Trabajó:** fondo inicial, bowls vendidos en efectivo y por transferencia, gastos del día (siempre pagados en efectivo) y efectivo contado. El sistema calcula en vivo las ventas, el **efectivo esperado** (`fondo + efectivo - gastos`), la **diferencia** con lo contado y la **utilidad del día** (`ventas - gastos`). Si hay diferencia, el cierre se guarda igual pero hay que explicarla.
- **No trabajó:** se informa el motivo (por ejemplo, lluvia). Hay que cargar algo todos los días, aunque no se trabaje.
- **Fin de temporada:** deja de esperarse el cierre diario de ese punto de venta hasta que se cargue un cierre nuevo.

**El precio de cada bowl es el que regía el día del cierre**, aunque se cargue después, y queda guardado en el cierre: cambiar los precios no modifica cierres ya cargados. Un cierre se puede **corregir** o **eliminar** (con motivo); lo eliminado no cuenta y la fecha queda libre.

### Gastos generales

Gastos del negocio sin punto de venta (mercadería, envases y descartables, publicidad, transporte, servicios y alquileres, sueldos, otros). Cada gasto cuenta **entero en el día de su fecha**, sin repartirse entre meses. Se pueden corregir y eliminar (con motivo).

### Resumen

Rango de fechas con atajos (hoy, esta semana, este mes, últimos 30 días), visto como total, día por día, semana por semana (lunes a domingo) o mes por mes, sin ocultar los períodos sin movimientos.

- **Ventas totales** = ventas mayoristas (salen solas de los pedidos *cobrados*, el día del cobro) + ventas de los puntos de venta.
- **Utilidad relativa** = ventas totales − gastos de los puntos de venta (no descuenta los gastos generales).
- **Resultado** = utilidad relativa − gastos generales del período.

Además muestra el desglose por punto de venta (bowls, ventas, gastos, utilidad, días trabajados y diferencia de caja), los **avisos** de días sin cierre (informativos: no bloquean nada) y los días no trabajados con su motivo. Con las compras de stock, un mes con una compra grande puede verse flojo: la cifra más confiable es el total de la temporada.

### Uso desde el celular

El panel se adapta a celular, tablet y PC: en pantallas chicas los listados se muestran como tarjetas y los campos son cómodos para el dedo. Se usa desde el navegador del teléfono.

## Delivery

La sección **Gestión delivery** del panel registra los pedidos a domicilio de potes de **½ kilo** y de **1 kilo**. Las reglas completas están en la sección 10 de [spec.md](spec.md); lo verificado, en [verificacion-delivery.md](verificacion-delivery.md).

- **Precios:** se cargan en Configuración (pote de ½ kilo y de 1 kilo). Cada pedido guarda los precios con que se cargó, así que cambiarlos después no altera los anteriores.
- **Alta:** DNI, nombre, dirección, teléfono, fecha de entrega (libre), cantidad de potes (hasta 50 de cada tipo) y observaciones. Al escribir un DNI conocido se autocompletan los datos del último pedido. Los clientes de delivery van aparte de los mayoristas.
- **Ajuste:** cada pedido puede llevar un **descuento** o un **cargo** de monto fijo, con motivo. El total lo calcula el servidor y puede ser $0 (pedido regalado).
- **Estados:** recibido → entregado → cobrado. Al cobrar se indica efectivo, transferencia o una combinación (deben sumar el total). Cobrado es definitivo, pero se puede **corregir el cobro**. Un pedido no cobrado se puede editar; cualquiera se puede eliminar con motivo.
- **Caja:** las ventas cobradas entran solas en el Resumen (cuentan el día del cobro) y hay una tabla **por unidad de negocio** (mayorista, minorista, delivery).

### Datos de ejemplo

Para probar el panel con datos de muestra (pedidos, cierres, gastos y delivery) con el servidor andando:

```bash
npm run demo
```

Se niega a cargar si el servidor ya tiene datos, para no mezclar ejemplos con datos reales (`--forzar` lo carga igual).

## Documentación interactiva de la API

En `/api-docs` (con el mismo usuario y contraseña del panel) hay una pantalla donde se puede **probar cada función del backend a mano**, sin usar el panel: configuración, puntos de venta, caja, delivery y asistente. Cada operación trae ejemplos precargados: se toca **Try it out** y **Execute**. Hace falta conexión a internet para cargar la pantalla. Ojo: lo que se pruebe ahí escribe en la base de datos que esté usando el servidor.

El archivo con la descripción de las funciones es `src/openapi.js` (también disponible en `/api-docs/openapi.json`). Un test comprueba que esté al día con las rutas reales y que sus ejemplos funcionen, así que si se agrega o se cambia una ruta hay que actualizarlo.

## Configuración (variables de entorno)

| Variable | Uso | Por defecto |
|---|---|---|
| `PORT` | Puerto del servidor | `3000` |
| `ADMIN_USER` / `ADMIN_PASSWORD` | Acceso al panel | `admin` / `admin` |
| `OWNER_EMAIL` | Email inicial del propietario (después se cambia desde el panel) | — |
| `RESEND_API_KEY` | Envío de mails con [Resend](https://resend.com) (recomendado en Railway) | — |
| `MAIL_FROM` | Remitente de los mails | `Pedidos Acai <onboarding@resend.dev>` |
| `TELEGRAM_BOT_TOKEN` | Token del bot de Telegram para los avisos (se crea con `@BotFather`) | — |
| `TELEGRAM_WEBHOOK_SECRET` | Activa el asistente por Telegram: clave inventada por quien administra, de 16 a 256 letras, números, `_` o `-` | — |
| `TELEGRAM_WEBHOOK_URL` | Dirección pública del servidor para Telegram (en Railway no hace falta: usa `RAILWAY_PUBLIC_DOMAIN`) | — |
| `ANTHROPIC_API_KEY` | Clave de la API de Claude para el asistente de la propietaria. Sin ella queda desactivado | — |
| `IA_PROVEEDOR` | Motor del asistente: `anthropic` (Claude) u `ollama` (modelo local, experimental). Un valor inválido deja el asistente sin configurar | `anthropic` |
| `OLLAMA_URL`, `OLLAMA_MODELO`, `OLLAMA_TIMEOUT_MS` | Solo con `IA_PROVEEDOR=ollama`: dirección de Ollama, modelo y espera máxima en milisegundos | `http://ollama:11434/v1` (en contenedor) o `http://localhost:11434/v1`, `qwen2.5:3b`, `180000` |
| `IA_MODELO`, `IA_TIMEOUT_MS` | Modelo de IA y tiempo máximo de espera en milisegundos | `claude-haiku-5-5`, `30000` |
| `IA_TOPE_TOKENS_MES`, `IA_MAX_MENSAJES_HORA` | Tope mensual de tokens de la IA (entrada + salida; avisa al 80%) y mensajes por hora | `500000`, `60` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE` | Servidor de correo SMTP (alternativa a Resend) | — |
| `TZ_NEGOCIO` | Zona horaria para fechas y hora de corte | `America/Argentina/Buenos_Aires` |
| `DB_PATH` | Archivo SQLite | `data/acai.db`, o `acai.db` dentro del volumen de Railway si hay uno |

Sin Resend ni SMTP configurado, los mails se guardan como archivos de texto en `data/outbox/` para poder revisarlos.

## Asistente de la propietaria

Un asistente de IA que **consulta** ventas, cierres, gastos, pedidos y precios, y **prepara cargas** de cierres, gastos y delivery. Nada se guarda sin tocar **Confirmar** (la propuesta vence a los 15 minutos). No elimina, no corrige ni cambia precios: eso se hace en las pantallas. A la IA no se le envían los teléfonos ni las direcciones guardados; lo que la propietaria escriba en un mensaje (por ejemplo, al cargar un delivery) sí se le envía. Detalle en [spec-agente-propietaria.md](spec-agente-propietaria.md) y [verificacion-agente-propietaria.md](verificacion-agente-propietaria.md).

Se usa desde la pestaña **Asistente** del panel y por Telegram.

### Por Telegram

El mismo asistente del panel responde en el bot de Telegram. Las cargas llegan con botones **Confirmar** / **Cancelar**; nada se guarda sin tocarlos. Solo atiende el **chat privado** cuyo ID está cargado en el panel (a un grupo se le pueden mandar los avisos, pero ahí el asistente no responde). `/nuevo` empieza una conversación de cero. No lee fotos.

**Evaluación con la IA real:** `node evaluacion/evaluar.js` (con `ANTHROPIC_API_KEY`) corre 14 casos sobre una base temporal con datos inventados, no confirma ninguna carga y guarda el informe en `data/evaluacion-ultima.md`. Consume la clave.

**Auditoría:** la pestaña Asistente muestra las últimas 20 ejecuciones (origen, pasos, duración y estado). No guarda el texto en conversaciones de delivery, oculta teléfonos y DNI y borra lo que tiene más de 90 días. Si el asistente repite el mismo pedido, la ejecución se corta.

**Cierres de los vendedores:** `/plantilla` envía el formato; el vendedor lo completa y la propietaria reenvía ese mensaje al bot, revisa la propuesta y confirma.

- **En Railway:** cargar `TELEGRAM_WEBHOOK_SECRET` (además de `TELEGRAM_BOT_TOKEN` y `ANTHROPIC_API_KEY`). Al arrancar, el servidor se conecta solo con Telegram.
- **En la PC:** crear un **bot de prueba** con `@BotFather`, definir las variables en dos terminales, levantar el servidor en una y correr `node scripts/telegram-local.js` en la otra.

### Activar en Railway

1. Crear una API key nueva en la consola de Anthropic y cargarla como `ANTHROPIC_API_KEY`.
2. Cargar `TELEGRAM_WEBHOOK_SECRET` con una clave larga inventada, distinta de las de prueba. `TELEGRAM_BOT_TOKEN` ya se usa para los avisos.
3. En el panel, verificar que el ID de chat sea el **personal** de la propietaria.
4. En los registros del despliegue debe aparecer `[telegram] Asistente conectado`.
5. La propietaria abre el bot y escribe `/start`.

Para apagar el asistente: quitar `ANTHROPIC_API_KEY`. Para apagar solo Telegram: quitar `TELEGRAM_WEBHOOK_SECRET`.

## Publicar en Railway

1. En Railway: **New Project → Deploy from GitHub repo** y elegir este repositorio.
2. En el servicio, **Settings → Networking → Generate Domain** para obtener el link público.
3. Clic derecho en el servicio (o `Ctrl+K`) → **Add Volume**, con *mount path* `/data`. Así la base de datos no se borra en cada despliegue.
4. En **Variables** cargar al menos `ADMIN_PASSWORD`, `OWNER_EMAIL` y, para mails reales, `RESEND_API_KEY`.

Railway bloquea SMTP en sus planes Trial y Hobby, por eso para mails se usa Resend (API por HTTPS).

## Tests

```bash
npm test
```

Incluye las pruebas de los pedidos mayoristas, las del módulo de caja (`test/caja-*.test.js`) y las del delivery (`test/delivery-*.test.js`).

Además hay una suite aparte, **pytest**, que prueba la API de punta a punta como caja negra (levanta el servidor con una base temporal; no toca tus datos):

```bash
pip install -r tests-api/requirements.txt
pytest
```

## Docker

La aplicación se puede empaquetar en una imagen (ver [spec-docker.md](spec-docker.md)). Con Docker Desktop abierto, en la carpeta del proyecto (PowerShell):

```
docker build -t acai:prueba .
docker run --rm -p 127.0.0.1:3005:3000 -e ADMIN_PASSWORD="elegi-una-clave" -v acai-datos:/app/data acai:prueba
```

Se abre en `http://localhost:3005` (panel en `/admin`, usuario `admin`). Se detiene con **Ctrl+C**.

- **Contraseña:** el contenedor no arranca sin `ADMIN_PASSWORD` o con `admin`.
- **Datos:** quedan en el volumen `acai-datos`. Sin `-v`, se pierden al borrar el contenedor.
- **Claves:** se pasan con `-e` o con `--env-file` (un archivo `.env` que no se sube a git ni entra en la imagen).
- **Control de salud:** `GET /health`.
- **Servidor propio (VPS):** falta HTTPS, reinicio automático y copias; no exponerlo a internet sin HTTPS. Para Telegram hay que definir `TELEGRAM_WEBHOOK_URL`.
### Docker Compose y modelo local (Ollama)

`docker-compose.yml` levanta la app y, de forma opcional, Ollama (ver [spec-ia-compose.md](spec-ia-compose.md) y [verificacion-ia-compose.md](verificacion-ia-compose.md)). Copiá `.env.example` a `.env` y completá `ADMIN_PASSWORD` (y `ANTHROPIC_API_KEY` si usás Claude).

```
docker compose up -d                  # solo la app, con Claude
docker compose --profile local up -d  # suma Ollama (modelo local)
docker compose exec ollama ollama pull qwen2.5:3b   # una sola vez, con internet (unos 2 GB)
```

- **Cambiar de motor:** solo `IA_PROVEEDOR` en el `.env`, y volver a correr `docker compose up -d`. El panel muestra el motor en la pestaña Asistente y la auditoría lo registra en cada ejecución.
- **Datos y modelos:** viven en los volúmenes `acai_datos` y `ollama_modelos`. `docker compose down` los conserva; `down -v` los **borra**.
- **El modelo local es experimental.** Sin placa de video tarda de 10 a 90 s por respuesta (la primera tras arrancar, unos 3 minutos) y a veces elige mal la herramienta o da cifras incorrectas. Con Claude responde en 1 a 4 s. Para el uso real, Claude.
- **Sin internet:** con Ollama el asistente responde sin conexión (probado). Claude necesita internet.
- **Tope de gasto:** el tope mensual de tokens cuenta solo a Claude; el límite de mensajes por hora aplica a los dos.
- **Ollama no publica su puerto:** solo la app lo alcanza por la red de Compose.

- **Railway:** si el `Dockerfile` llega a `master`, Railway construye con él. Antes: `ADMIN_PASSWORD` propia, volumen en `/data` y una copia de seguridad.

## Devolución de mercadería (Chapadmalal)

El vendedor de Chapadmalal es socio y devuelve su parte de la mercadería. Se carga en el cierre del día (solo Chapadmalal, día trabajado): monto, si fue en efectivo o por transferencia, y el motivo. Ver [spec-devolucion.md](spec-devolucion.md).

- No es una venta. En efectivo suma al efectivo esperado en la caja.
- **Utilidad antes de devoluciones** = ventas − gastos (la base para repartir con el socio). **Utilidad relativa** = ventas − gastos + devoluciones.
- Se carga desde el panel o pegando en el asistente la plantilla que completó el vendedor (`/plantilla` en Telegram). La compra de la mercadería tiene que estar como gasto general para que el resultado sea real.

