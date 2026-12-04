# Especificación · Açaí Pedidos Mayoristas

Prototipo para recibir y administrar pedidos mayoristas de baldes de açaí.
Este documento describe el comportamiento actual del sistema (derivado del código en `src/`). Las secciones 1 a 8 cubren los pedidos mayoristas; el módulo de administración de caja está en la sección 9.

## 1. Alcance

**Actores**
- **Cliente:** realiza pedidos desde una página pública, sin cuenta.
- **Propietario:** administra precio, descuentos, estados de pedidos y consulta clientes desde `/admin`. También lleva la caja: carga los cierres diarios de los puntos de venta y los gastos generales, y consulta el resumen de resultados (sección 9). Además carga los pedidos de delivery, que entran solos en ese resumen (sección 10).

**Fuera de alcance (prototipo):** pagos online, cuentas de cliente, stock, múltiples productos, edición/cancelación de pedidos, historial de cambios de estado.

## 2. Stack

- Node.js >= 22.13 (usa `node:sqlite`), Express 4, Nodemailer 6.
- Base SQLite en un único archivo (`DB_PATH`, por defecto `data/acai.db`).
- Frontend estático: `public/index.html`, `public/admin.html`, `public/static/styles.css` y, para la pestaña Caja, `public/static/caja.js` y `public/static/caja-calculo.js`.
- Módulo de caja: `src/caja.js` (rutas y acceso a datos) y `src/caja-reglas.js` (reglas puras de cálculo).

## 3. Modelo de datos

### `clientes`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | autoincremental |
| dni | TEXT | único, solo dígitos |
| nombre, direccion, telefono | TEXT | obligatorios |
| creado_en | TEXT | `YYYY-MM-DD HH:MM` hora local |

### `pedidos`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| cliente_id | INTEGER FK | → clientes.id |
| cantidad | INTEGER | baldes pedidos |
| precio_unitario | REAL | precio vigente al momento del pedido |
| subtotal | REAL | cantidad × precio_unitario |
| baldes_acumulados | INTEGER | baldes del cliente en el mes calendario, incluido este pedido |
| descuento_pct, descuento_monto | REAL | 0 si no aplica |
| total | REAL | subtotal − descuento_monto |
| fecha_pedido | TEXT | `YYYY-MM-DD` local |
| creado_en, actualizado_en | TEXT | `YYYY-MM-DD HH:MM` local |
| fecha_entrega | TEXT | `YYYY-MM-DD` |
| estado | TEXT | `recibido` \| `en_proceso` \| `entregado` \| `cobrado` (CHECK). Las bases anteriores se migran al arrancar (se reconstruye la tabla conservando los datos) |
| pago_efectivo, pago_transferencia | REAL | cuánto del total se cobró en efectivo (contado) y por transferencia. Solo tienen valor si `estado = cobrado` (suman exactamente `total`); en otro estado valen 0 |
| cobro_corregido_en | TEXT | `YYYY-MM-DD HH:MM` local de la última corrección de la forma de pago; `NULL` si nunca se corrigió (se agrega por migración) |
| fecha_cobro | TEXT | `YYYY-MM-DD HH:MM` local en que el pedido pasó a `cobrado`; `NULL` en otro estado |
| eliminado_en | TEXT | `NULL` si el pedido está activo; fecha/hora local (`YYYY-MM-DD HH:MM`) en que se lo marcó como eliminado (borrado lógico). Las bases anteriores se migran al arrancar |
| comentarios | TEXT | texto libre del cliente para este pedido; `''` si no escribió nada (hasta 300 caracteres). Las bases anteriores se migran al arrancar |

### `config` (clave/valor)
| Clave | Por defecto | Descripción |
|---|---|---|
| precio_balde | 10000 | precio por balde |
| umbral_baldes | 20 | baldes acumulados en el mes calendario para activar descuento (0 = sin descuento) |
| descuento_pct | 10 | porcentaje de descuento |
| hora_corte | 12:00 | hora límite de los días de entrega (martes y viernes) |
| email_propietario | `OWNER_EMAIL` o vacío | destinatario de notificaciones por mail |
| telegram_chat_id | vacío | ID de chat de Telegram del propietario (número; negativo si es un grupo) |
| canal_notificacion | `mail` | `mail`, `telegram` o `ambos` (un valor guardado inexistente, como el antiguo `whatsapp`, se interpreta como `mail`) |

**Módulo de caja:** las tablas `puntos_venta`, `precios_bowl`, `cierres_caja`, `categorias_gasto` y `gastos_generales` se describen en 9.4. Los precios del bowl **no** están en `config`: tienen historial con fecha de vigencia en `precios_bowl`; `GET /api/admin/config` los devuelve igualmente (los vigentes hoy) y `PUT /api/admin/config` los acepta como campos opcionales.

## 4. Reglas de negocio

### RN-1 Cliente
- Se identifica por DNI (solo dígitos, 7 a 9).
- DNI nuevo → se crea el cliente. DNI existente → se actualizan nombre, dirección y teléfono con los datos del pedido.

### RN-2 Precio
- `subtotal = cantidad × precio_balde` (redondeo a 2 decimales).
- El pedido guarda el precio del momento; cambios posteriores de precio no lo afectan.

### RN-3 Descuento mensual
- El período es el **mes calendario** (del día 1 al último día) de la fecha local del pedido. No hay rango de fechas configurable; el conteo se reinicia el día 1 de cada mes.
- `baldes_acumulados = baldes previos del cliente con fecha_pedido en el mismo mes + cantidad actual`.
- Si `umbral_baldes > 0` y `baldes_acumulados >= umbral_baldes`, se aplica `descuento_pct` al subtotal **de este pedido** (y de los siguientes de ese mes, ya que el acumulado se mantiene alto).
- No es retroactivo: los pedidos anteriores no se recalculan.
- `umbral_baldes = 0` → nunca hay descuento.

### RN-4 Fecha de entrega
- Siempre un **martes o un viernes** (días de entrega), según la fecha/hora local (`TZ_NEGOCIO`, por defecto `America/Argentina/Buenos_Aires`).
- Pedido en un día de entrega antes de `hora_corte` → ese mismo día.
- Pedido en un día de entrega desde `hora_corte` → siguiente día de entrega (martes → viernes, +3 días; viernes → martes, +4 días).
- Cualquier otro día → próximo día de entrega: lunes → martes; miércoles y jueves → viernes; sábado y domingo → martes.
- La `hora_corte` es una sola y vale para ambos días. Los días de entrega son fijos en el código (`DIAS_ENTREGA` en `src/reglas.js`).
- Los pedidos ya registrados conservan su fecha de entrega.

### RN-5 Estados
- `recibido` (inicial) → `en_proceso` → `entregado` → `cobrado`.
- El panel puede asignar cualquiera de los estados `recibido`, `en_proceso` y `entregado` en cualquier orden (el código no impone el orden). **`cobrado` es final:** un pedido cobrado no puede cambiar de estado (409) ni volver a cobrarse.
- **Cobrado y forma de pago:** al pasar un pedido a `cobrado` el panel pide la forma de pago: *contado* (todo efectivo), *transferencia* (todo transferencia) o *combinación* (se indica cuánto de cada una; al cargar un monto el otro se completa con el resto). `pago_efectivo + pago_transferencia` debe ser igual al `total` del pedido (comparado en centavos); si no, el servidor responde 400 y el estado no cambia. Cancelar el diálogo deja el estado como estaba. Como el cobro es definitivo, el selector de estado queda deshabilitado en los pedidos cobrados.
- **Corregir cobro:** en un pedido cobrado el panel ofrece **Corregir cobro**, que abre el mismo diálogo precargado con el pago actual. Los nuevos montos también deben sumar el total. El estado sigue siendo `cobrado`, `fecha_cobro` no cambia y se registra `cobro_corregido_en` (el panel muestra "corregido" con esa fecha). No hay historial de los montos anteriores. Estos datos alimentan las ventas mayoristas del resumen de caja (sección 9, RN-C1); el cliente no los ve.

### RN-6 Notificación
- Al crear un pedido se avisa al propietario según `canal_notificacion`: `mail` (por defecto), `telegram` o `ambos`.
- **Mail:** n.º de pedido, datos del cliente (marca "CLIENTE NUEVO" si corresponde), cantidad, subtotal, descuento, total, fecha de entrega y, si los hay, los comentarios del cliente. Vía Resend, SMTP o, sin ninguno configurado, archivo en `outbox/`.
- **Telegram:** resumen corto (n.º de pedido, cliente y DNI, baldes, total, fecha de entrega y comentarios si los hay), enviado por un bot (API oficial de Telegram, `sendMessage`) al `telegram_chat_id`. El token del bot está en la variable de entorno `TELEGRAM_BOT_TOKEN`, no en la base ni en el panel.
- Los canales son independientes: si uno falla (o falta su dato), se registra el error en el log y el pedido y el otro aviso igual salen.
- Validaciones al guardar la configuración: el canal elegido debe tener sus datos (mail → email; telegram → ID de chat numérico y `TELEGRAM_BOT_TOKEN` configurado en el servidor). Cambiar de celular no requiere cambios: Telegram depende de la cuenta, no del número.
- Un `PUT /api/admin/config` que omite los campos de notificación conserva los valores actuales.

## 5. API

### Pública
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/` | Página de pedidos |
| GET | `/api/precio` | `{ precio_balde }` |
| POST | `/api/pedidos` | Crea un pedido |
| GET | `/api/mis-pedidos?dni=&desde=&hasta=` | Historial del cliente identificado por DNI |

**GET `/api/mis-pedidos`** — `dni` obligatorio (7–9 dígitos); `desde` y `hasta` opcionales (`YYYY-MM-DD`, inclusivos, sobre `fecha_pedido`; `desde <= hasta`). Respuesta 200: lista ordenada del más reciente al más antiguo con `id, fecha_pedido, cantidad, precio_unitario, subtotal, descuento_pct, descuento_monto, total, fecha_entrega, estado, comentarios`. No devuelve datos personales. DNI sin pedidos → `[]`. Parámetros inválidos → 400 `{ errores }`.

**POST `/api/pedidos`** — body: `nombre`, `dni`, `direccion`, `telefono`, `cantidad`, `comentarios` (opcional).

Validaciones (400 con `{ errores: [...] }`):
- nombre y dirección no vacíos.
- DNI: 7–9 dígitos (se descartan caracteres no numéricos).
- teléfono: `^[\d\s+()-]{6,}$`.
- cantidad: entero, `0 < cantidad <= 50`.
- comentarios: opcional; se recortan los espacios; máximo 300 caracteres.

Respuesta 201: `{ pedido_id, cliente_nuevo, cliente, cantidad, fecha_entrega, precio_unitario, subtotal, baldes_acumulados, descuento_pct, descuento_monto, total }`.
Error interno → 500 y rollback (cliente y pedido se registran en una sola transacción).

### Panel del propietario (HTTP Basic, `ADMIN_USER` / `ADMIN_PASSWORD`)
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/admin` | Panel |
| GET | `/api/admin/config` | Configuración actual (incluye los precios del bowl vigentes hoy, ver 9.5) |
| PUT | `/api/admin/config` | Actualiza configuración (los precios del bowl son opcionales, ver 9.5) |
| GET | `/api/admin/pedidos` | Lista pedidos (más recientes primero), con filtros opcionales combinables (AND), ver abajo |
| PATCH | `/api/admin/pedidos/:id` | Body `{ estado }`; si `estado` es `cobrado` también `{ pago_efectivo, pago_transferencia }` (números ≥ 0, uno puede omitirse = 0, deben sumar el total); 400 si el estado es inválido o el pago no cuadra; 404 si no existe o está eliminado; 409 si el pedido ya está cobrado |
| PATCH | `/api/admin/pedidos/:id/cobro` | Corrige la forma de pago de un pedido cobrado. Body `{ pago_efectivo, pago_transferencia }` (mismas reglas: ≥ 0, suman el total); 400 si no cuadra; 404 si no existe o está eliminado; 409 si el pedido no está cobrado |
| DELETE | `/api/admin/pedidos/:id` | Borrado lógico: marca el pedido como eliminado (`eliminado_en`); 404 si no existe o ya estaba eliminado. La confirmación se pide en el panel antes de llamar |
| GET | `/api/admin/clientes` | Clientes con totales: pedidos, baldes_totales, baldes_mes (mes calendario actual), facturado |
| — | `/api/admin/puntos-venta`, `/api/admin/caja/*` | Módulo de caja: precios del bowl, cierres, gastos generales y resumen (ver 9.5) |

**Filtros de `GET /api/admin/pedidos`** (todos opcionales):
| Parámetro | Criterio |
|---|---|
| `dni` | contiene (parcial; se ignoran caracteres no numéricos) |
| `nombre` | contiene, sin distinguir mayúsculas ni acentos (se compara normalizado en la aplicación) |
| `comentario` | el comentario del pedido contiene el texto, sin distinguir mayúsculas ni acentos |
| `eliminados` | vacío: solo pedidos activos (por defecto); `solo`: solo eliminados; `todos`: ambos |
| `estado` | `recibido` \| `en_proceso` \| `entregado` \| `cobrado` |
| `descuento` | `con` (descuento_pct > 0) \| `sin` |
| `desde`, `hasta` | rango de `fecha_pedido`, inclusivo |
| `entrega_desde`, `entrega_hasta` | rango de `fecha_entrega`, inclusivo |

Fechas `YYYY-MM-DD`, con `desde <= hasta` en cada rango. Valores inválidos → 400 `{ errores }`. El panel muestra además un resumen de lo filtrado (cantidad de pedidos, baldes y total).

**Documentación interactiva de la API:** `GET /api-docs` muestra una pantalla (Swagger UI) donde cada función del panel se puede probar a mano, y `GET /api-docs/openapi.json` entrega el archivo OpenAPI. Ambas exigen el mismo acceso del panel. Cubren la configuración, los puntos de venta, la caja y el delivery (todavía no los pedidos mayoristas). La pantalla se carga desde un CDN con versión fija, así que requiere conexión. Las pruebas que se hacen desde ahí escriben en la base que esté usando el servidor.

Validaciones de `PUT /config`: precio > 0; umbral entero ≥ 0; descuento 0–100; hora de corte `HH:MM`; email válido si se informa.

## 6. Configuración (entorno)

| Variable | Por defecto |
|---|---|
| `PORT` | 3000 |
| `ADMIN_USER` / `ADMIN_PASSWORD` | admin / admin |
| `OWNER_EMAIL` | — |
| `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `SMTP_FROM` | — |
| `TELEGRAM_BOT_TOKEN` | Token del bot de Telegram para los avisos (se crea con `@BotFather`) | — |
| `TZ_NEGOCIO` | America/Argentina/Buenos_Aires |
| `DB_PATH` | data/acai.db |

## 7. Requisitos no funcionales y limitaciones conocidas

- **Seguridad:** credenciales por defecto `admin/admin` y Basic Auth sin HTTPS propio; deben cambiarse y ponerse detrás de TLS en producción. No hay rate limiting ni protección anti-spam en el endpoint público.
- **Concurrencia:** el alta de pedido usa `BEGIN IMMEDIATE`, evitando condiciones de carrera en el cálculo del acumulado.
- **Historial por DNI:** el cliente se identifica solo con el DNI, sin segundo factor; quien conozca un DNI puede ver los pedidos (montos, fechas, estado) de esa persona. Pendiente de endurecer (p. ej. DNI + teléfono).
- **Datos personales:** se almacenan DNI, dirección y teléfono sin cifrar.
- **Estados:** no hay validación de transiciones ni registro de auditoría.
- **Descuento:** el cambio de umbral/porcentaje no recalcula pedidos existentes.
- **Caja:** no hay bloqueo de días ni de meses (todo cierre y gasto puede corregirse siempre) ni historial de valores anteriores al corregir. Eliminar un pedido mayorista ya cobrado lo saca retroactivamente de los resúmenes de ese día.
- **Archivos estáticos:** `public/static/caja.js` y `caja-calculo.js` se sirven sin clave, igual que `styles.css`; solo contienen la lógica de la pantalla, no datos. Los datos de caja se obtienen únicamente por `/api/admin/*`, que exige el acceso del panel.

## 8. Pruebas

`npm test` (runner nativo de Node):

- Pedidos mayoristas: `test/reglas.test.js` (reglas puras) y `test/api.test.js` (endpoints, migraciones y sintaxis de las páginas).
- Caja: ver 9.8.
- Delivery: ver 10.8; la verificación contra los criterios está en [verificacion-delivery.md](verificacion-delivery.md).
- API completa (caja de pruebas externa): `tests-api/` (pytest, caja negra contra un servidor real; `pip install -r tests-api/requirements.txt` y `pytest`).

## 9. Módulo de administración (caja)

> **Estado: IMPLEMENTADO (2026-11-17).** Verificado contra los criterios de 9.7 (ver [verificacion-caja.md](verificacion-caja.md)). Se desarrolló con Specification Driven Development: primero esta especificación, después el plan ([plan.md](plan.md)) y recién entonces el código, tarea por tarea y con el test primero. Incluye lo acordado con el propietario: precio del bowl por medio de pago y según la fecha del cierre, cierre obligatorio todos los días, cierre de temporada, ventas totales y utilidad relativa.

### 9.1 Objetivo y alcance del MVP

Permitir al propietario ver cuánto vende, gasta y gana el negocio, por día, por semana y por cualquier rango de fechas, considerando las tres unidades de negocio:

1. **Mayorista:** los pedidos ya desarrollados (secciones 1 a 8). Sus ingresos **no se cargan a mano**: salen de los pedidos en estado `cobrado`.
2. **Minorista (al público):** ventas en la playa, en tres **puntos de venta**: Miramar 1, Miramar 2 y Chapadmalal. Los vendedores **no usan el sistema**: le rinden al propietario y **él carga** el cierre de caja de cada día. El bowl de açaí tiene **dos precios** (pago en efectivo y pago por transferencia); el vendedor informa **cuántos bowls vendió de cada tipo** y el sistema calcula los ingresos.
3. **Delivery:** fuera del MVP de la caja; se especificó e implementó después, en la sección 10, y se suma al resumen como una unidad más.

Además hay **gastos generales** del negocio (compra de baldes de açaí, envases descartables, etc.), sin punto de venta asociado.

**Actor único:** el propietario, con el acceso al panel que ya existe (HTTP Basic de `/admin`). No hay usuarios nuevos.

### 9.2 Glosario

| Término | Significado |
|---|---|
| Unidad | Parte del negocio: mayorista, minorista (o delivery, a futuro) |
| Punto de venta | Cada lugar de venta minorista (Miramar 1, Miramar 2, Chapadmalal) |
| Precio del bowl | Hay dos, configurados por el propietario: **precio en efectivo** y **precio por transferencia**. Cada par de precios rige **desde una fecha**; un cierre usa los que regían el día al que corresponde |
| Cierre de caja | Registro de un punto de venta para un día, de uno de tres tipos: **trabajado** (fondo inicial, bowls vendidos, gastos y efectivo contado), **no trabajado** (con su motivo) o **fin de temporada**. Lo carga el propietario con lo que le rinde el vendedor |
| Fin de temporada | Cierre especial que indica que el punto de venta deja de operar. Desde el día siguiente **no se esperan más cierres** de ese punto, hasta que se cargue uno nuevo (temporada siguiente) |
| Fondo inicial | Efectivo con el que arranca el vendedor el día (para dar vuelto). No es un ingreso ni entra en el resultado |
| Ventas del día | `bowls_efectivo × precio_efectivo + bowls_transferencia × precio_transferencia` |
| Efectivo esperado | `fondo_inicial + ventas en efectivo − gastos` |
| Diferencia | `efectivo_contado − efectivo_esperado` (negativa = faltante, positiva = sobrante) |
| Utilidad relativa | `ventas − gastos de los puntos de venta`. **No** descuenta los gastos generales (ni el costo de la mercadería, que está en ellos); por eso es "relativa" |
| Resultado | Utilidad relativa menos los gastos generales |
| Gasto general | Gasto del negocio sin punto de venta (mercadería, envases, publicidad, etc.) |
| Compra de stock | Gasto general de categoría tipo `stock` (mercadería y envases) |
| Gasto corriente | Gasto general de cualquier otra categoría |
| Día sin cierre | Día en el que un punto de venta no tiene ningún cierre cargado, ni de día trabajado ni de día no trabajado (RN-C6) |

### 9.3 Reglas de negocio

**RN-C1 Ventas mayoristas (automáticas)**
- Los ingresos mayoristas se calculan a partir de los pedidos con `estado = 'cobrado'` y `eliminado_en IS NULL`. No hay carga manual ni tabla duplicada, por lo que **un pedido nunca cuenta dos veces** y no puede haber ventas sin pedido.
- La **fecha** de la venta es la de `fecha_cobro` (el día en que se cobró), no la del pedido ni la de entrega.
- Efectivo = `pago_efectivo`; transferencia = `pago_transferencia` (ya validados contra el total, RN-5).
- Si el pedido se corrige con **Corregir cobro**, el resumen usa los montos corregidos; la fecha no cambia.
- Un pedido cobrado que se elimina (borrado lógico) deja de contarse. Como `cobrado` es final, no hay otra forma de "des-cobrar".
- No existen pagos parciales (el cobro es siempre por el total del pedido).

**RN-C2 Precios del bowl (configuración, con vigencia por fecha)**
- El propietario define en el **panel de configuración** (el que ya existe) dos precios: en efectivo y por transferencia, ambos > 0, y la fecha **desde** la que rigen (por defecto, hoy). Cada cambio de precios agrega una fila a un **historial de precios** (`precios_bowl`); no se pisa el anterior.
- **Un cierre usa los precios que regían el día al que corresponde** (su `fecha`), no los del día en que se carga. Es decir, el precio vigente en una fecha es el del último cambio con `vigente_desde <= fecha`. Así, un cierre cargado con retraso usa el precio correcto de ese día.
- El precio usado se **guarda en el cierre**: cambiar los precios después **no modifica** cierres ya cargados.
- Al **corregir** un cierre se conservan sus precios, salvo que se cambie su fecha: en ese caso se vuelven a tomar los vigentes en la nueva fecha.
- Para poder cargar un cierre de día trabajado tiene que existir un precio vigente en esa fecha. Si no existe (por ejemplo, todavía no se configuraron, o la fecha es anterior al primer precio), responde 409: "No hay un precio del bowl configurado para esa fecha. Configurá los precios (con la fecha desde la que rigen) antes de cargar el cierre." Para cargar días anteriores al primer precio, basta con configurarlo con una fecha de vigencia anterior.

**RN-C3 Cierre de caja diario (minorista)**
- Un cierre por **punto de venta y fecha** (único entre los no eliminados). Hay tres tipos, según el campo `tipo`:
  - **`trabajado`**: datos `fondo_inicial`, `bowls_efectivo`, `bowls_transferencia` (enteros ≥ 0), `gastos` (total del día), `nota_gastos` (opcional, ej. "hielo, nafta"), `efectivo_contado`, `nota_diferencia`. Un día trabajado **sin ventas se informa con ceros** y es un cierre válido. En el panel, el fondo, los bowls y los gastos que quedan vacíos valen 0; el efectivo contado es obligatorio.
  - **`no_trabajado`**: solo `motivo`, **obligatorio** (ej. "lluvia", "mal tiempo", "feriado"). Todos los montos quedan en cero y no hay diferencia de caja.
  - **`fin_temporada`**: indica que el punto de venta termina de operar. `motivo` opcional (si falta, se guarda "Fin de temporada"). Montos en cero. Cuenta como día no trabajado y además activa la regla de RN-C7.
- **Todos los días hay que cargar un cierre por cada punto de venta**, trabaje o no, hasta que se informe el fin de temporada (ver RN-C7).
- Para un día trabajado, el servidor calcula y guarda (no se aceptan del cliente) con los precios vigentes en la fecha del cierre (RN-C2): `ingresos_efectivo = bowls_efectivo × precio_efectivo`, `ingresos_transferencia = bowls_transferencia × precio_transferencia`, `efectivo_esperado = fondo_inicial + ingresos_efectivo − gastos` y `diferencia = efectivo_contado − efectivo_esperado`.
- **Los gastos del punto de venta se pagan siempre en efectivo** (confirmado por el propietario) y por eso restan del esperado.
- Las transferencias **no entran** en el efectivo esperado: no pasan por la caja física. Se registran por separado.
- Si `diferencia ≠ 0` el cierre **se guarda igual** (el faltante o sobrante queda registrado) y `nota_diferencia` es **obligatoria**.
- Todos los montos y cantidades son ≥ 0. La fecha no puede ser futura (hora local del negocio).
- Se puede cargar con **fecha atrasada**; la fecha del cierre es la del día al que corresponde, no la de la carga.
- Para cada cierre de día trabajado se muestran **ventas del día** (`ingresos_efectivo + ingresos_transferencia`) y **utilidad relativa del día** (`ventas − gastos`), además del detalle. El fondo inicial y la diferencia de caja **no** entran en la utilidad.

**RN-C4 Corrección y borrado de cierres**
- El propietario puede **corregir** cualquier cierre (se recalculan ingresos, efectivo esperado y diferencia con los precios guardados en el cierre, o con los de la nueva fecha si esta cambia; se puede cambiar de tipo). Se guarda `corregido_en`. **No se conserva historial de valores anteriores** (decidido por el propietario).
- El borrado es **lógico**: `eliminado_en` y `motivo_eliminacion` (obligatorio). Un cierre eliminado no cuenta en ningún resumen y libera la fecha para cargar uno nuevo. Puede listarse con un filtro.
- No hay bloqueo de días ni de meses: lo cargado siempre puede corregirse.

**RN-C5 Gastos generales**
- Campos: `fecha`, `monto` (> 0), `categoria`, `nota` (opcional). Sin periodicidad ni vencimiento: cada gasto se carga a mano con su fecha de compra.
- Categorías iniciales (fijas en el MVP): **mercadería** (stock), **envases y descartables** (stock), **publicidad**, **transporte**, **servicios y alquileres**, **sueldos**, **otros** (todas estas últimas, corrientes).
- **Imputación por caja (decidida):** cada gasto cuenta íntegro en el día, la semana y el mes de su `fecha`. No se prorratea entre meses ni se reparte entre unidades.
- Corrección y borrado igual que RN-C4 (borrado lógico con motivo obligatorio). La fecha no puede ser futura.

**RN-C6 Resultado, ventas totales y utilidad relativa**
- `ventas totales = ventas mayoristas + ventas minoristas`.
- `utilidad relativa = ventas totales − gastos de los puntos de venta` (sin gastos generales).
- **`resultado del período = utilidad relativa − gastos generales del período`.** Los gastos generales **siempre** se descuentan para calcular el resultado de cualquier período (día, semana, mes o rango), con el criterio por caja de RN-C5: cada gasto cuenta en el período que contiene su fecha. La pantalla muestra la cuenta completa en ese orden: ventas totales → gastos de los puntos de venta → **utilidad relativa** → gastos generales → **resultado**.
- Se calculan para cualquier rango `desde`–`hasta` (inclusive) y pueden agruparse por día, semana (lunes a domingo) o mes calendario, o devolverse como un único total del rango. El resumen muestra también los **bowls vendidos** (efectivo y transferencia) del minorista.
- Los gastos generales se muestran separados en **compras de stock** y **gastos corrientes**. Aviso al propietario en la pantalla: con el criterio por caja, un mes con una compra grande de stock puede verse flojo aunque las ventas hayan sido buenas; el **total del rango completo de la temporada** es la cifra más confiable.

**RN-C7 Días sin cierre y fin de temporada**
- Para cada punto de venta activo, el resumen informa los **días sin cierre**: días entre la fecha de su **primer cierre cargado** y **ayer** (inclusive) que estén dentro del rango pedido y no tengan ningún cierre activo (de ningún tipo). El día de hoy no se cuenta, porque todavía puede estar abierto.
- **Fin de temporada:** los días posteriores a un cierre `fin_temporada` **no se consideran faltantes**, hasta que se cargue otro cierre de ese punto con fecha posterior (comienzo de la siguiente temporada). Los días entre el fin de temporada y ese nuevo cierre tampoco se avisan. Rige **por punto de venta**: Chapadmalal puede terminar en una fecha distinta que Miramar.
- Si se elimina el cierre de fin de temporada, vuelven a avisarse los días faltantes.
- Es **informativo**: no bloquea nada y el resultado se calcula igual con lo cargado.
- El resumen también informa, por punto de venta, **días trabajados** y **días no trabajados** (con sus motivos; el fin de temporada figura con su tipo).

**RN-C8 Puntos de venta**
- Tres puntos fijos creados por el sistema: Miramar 1, Miramar 2, Chapadmalal (con `activo = 1`). Alta, baja o renombrado desde el panel quedan fuera del MVP.
- Delivery no se modela todavía. Los datos de caja se guardan siempre asociados a su unidad (`mayorista` implícita por los pedidos, `minorista` por el punto de venta) para poder sumar otra unidad sin migrar lo existente.

### 9.4 Modelo de datos

**Dinero:** las tablas nuevas guardan montos como **INTEGER en centavos** (sin float). La API recibe y devuelve pesos con hasta 2 decimales y convierte en el servidor. Los montos de `pedidos` (REAL) se convierten con redondeo a centavos al calcular los resúmenes. Todas las fechas/horas, en la zona horaria del negocio (`TZ_NEGOCIO`).

#### `precios_bowl` (historial de precios)
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| vigente_desde | TEXT | `YYYY-MM-DD`; único (si se carga otro cambio con la misma fecha, reemplaza al anterior) |
| precio_efectivo | INTEGER | centavos, > 0 |
| precio_transferencia | INTEGER | centavos, > 0 |
| creado_en | TEXT | `YYYY-MM-DD HH:MM` |

El precio vigente en una fecha F es la fila con la mayor `vigente_desde <= F`. La tabla arranca vacía.

#### `puntos_venta`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| nombre | TEXT | único: `Miramar 1`, `Miramar 2`, `Chapadmalal` |
| activo | INTEGER | 1 por defecto |

#### `cierres_caja`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| punto_venta_id | INTEGER FK | → puntos_venta.id, NOT NULL |
| fecha | TEXT | `YYYY-MM-DD`, día al que corresponde el cierre |
| tipo | TEXT | CHECK `trabajado` \| `no_trabajado` \| `fin_temporada` |
| motivo | TEXT | obligatorio si `tipo = no_trabajado`; en `fin_temporada` opcional (por defecto "Fin de temporada"); `''` si es trabajado |
| fondo_inicial | INTEGER | centavos, ≥ 0 (0 si no trabajó) |
| bowls_efectivo | INTEGER | cantidad ≥ 0 |
| bowls_transferencia | INTEGER | cantidad ≥ 0 |
| precio_bowl_efectivo | INTEGER | centavos, precio vigente en la `fecha` del cierre (`NULL` si no trabajó) |
| precio_bowl_transferencia | INTEGER | centavos, precio vigente en la `fecha` del cierre (`NULL` si no trabajó) |
| ingresos_efectivo | INTEGER | calculado: `bowls_efectivo × precio_bowl_efectivo` |
| ingresos_transferencia | INTEGER | calculado: `bowls_transferencia × precio_bowl_transferencia` |
| gastos | INTEGER | centavos, ≥ 0, pagados en efectivo |
| nota_gastos | TEXT | opcional, `''` si no hay |
| efectivo_esperado | INTEGER | calculado: `fondo_inicial + ingresos_efectivo − gastos` (puede ser negativo si los gastos superan al efectivo) |
| efectivo_contado | INTEGER | centavos, ≥ 0 |
| diferencia | INTEGER | calculado: `efectivo_contado − efectivo_esperado` |
| nota_diferencia | TEXT | obligatoria si `diferencia ≠ 0` |
| creado_en, actualizado_en | TEXT | `YYYY-MM-DD HH:MM` |
| corregido_en | TEXT | `NULL` si nunca se corrigió |
| eliminado_en | TEXT | `NULL` si está activo (borrado lógico) |
| motivo_eliminacion | TEXT | obligatorio al eliminar |

Restricción: índice único parcial sobre `(punto_venta_id, fecha) WHERE eliminado_en IS NULL`.

#### `categorias_gasto`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| nombre | TEXT | único |
| tipo | TEXT | CHECK `corriente` \| `stock` |

Carga inicial: ver RN-C5.

#### `gastos_generales`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| fecha | TEXT | `YYYY-MM-DD` de la compra |
| monto | INTEGER | centavos, > 0 |
| categoria_id | INTEGER FK | → categorias_gasto.id, NOT NULL |
| nota | TEXT | opcional, `''` si no hay |
| creado_en, actualizado_en | TEXT | `YYYY-MM-DD HH:MM` |
| corregido_en | TEXT | `NULL` si nunca se corrigió |
| eliminado_en | TEXT | `NULL` si está activo |
| motivo_eliminacion | TEXT | obligatorio al eliminar |

**Migración:** las tablas son nuevas (`CREATE TABLE IF NOT EXISTS` al arrancar, más la carga inicial de puntos de venta y categorías con `INSERT OR IGNORE`). **No se modifica la estructura de ninguna tabla existente**, así que los datos actuales de `pedidos` y `clientes` no se tocan.

### 9.5 API (panel del propietario, mismo HTTP Basic que `/api/admin`)

Montos en pesos (número, hasta 2 decimales); cantidades de bowls, enteros; fechas `YYYY-MM-DD`. Los errores (400, 404 y 409) devuelven `{ errores: [...] }`, igual que el resto del panel. Límites de cordura: montos hasta $1.000.000.000 y hasta 100.000 bowls por medio de pago.

| Método | Ruta | Descripción |
|---|---|---|
| GET / PUT | `/api/admin/config` | **Existente.** El GET agrega `precio_bowl_efectivo`, `precio_bowl_transferencia` (los vigentes hoy, o `null` si no hay) y `precio_bowl_vigente_desde`. En el PUT esos campos son opcionales (para no romper clientes actuales; vacío cuenta como ausente): si vienen **los dos precios** (> 0) se agrega un cambio al historial con `precio_bowl_desde` (por defecto, hoy; puede ser futura); si viene solo uno, 400; si no viene ninguno, el historial no se toca. Si los precios enviados ya son los vigentes en esa fecha, no se agrega nada (así guardar otra configuración no ensucia el historial) |
| GET | `/api/admin/caja/precios` | Historial de precios del bowl, del más reciente al más antiguo |
| GET | `/api/admin/puntos-venta` | Lista de puntos de venta |
| GET | `/api/admin/caja/categorias` | Categorías de gasto con su tipo |
| GET | `/api/admin/caja/cierres` | Lista de cierres, con ventas y utilidad relativa de cada uno. Filtros: `desde`, `hasta`, `punto_venta_id`, `eliminados` (vacío: solo activos; `solo`; `todos`). Orden: fecha descendente |
| POST | `/api/admin/caja/cierres` | Crea un cierre. Body común: `punto_venta_id`, `fecha`, `tipo` (`trabajado` \| `no_trabajado` \| `fin_temporada`). Si `trabajado`: `fondo_inicial`, `bowls_efectivo`, `bowls_transferencia`, `gastos`, `nota_gastos?`, `efectivo_contado`, `nota_diferencia?`. Si `no_trabajado`: `motivo`. Si `fin_temporada`: `motivo?`. 201 con el cierre y sus campos calculados. 400 si falta algo, hay valores negativos o bowls no enteros, fecha futura o inválida, `tipo` inválido, `diferencia ≠ 0` sin nota, o no trabajó sin motivo. 404 si el punto de venta no existe o está inactivo. 409 si ya hay un cierre activo de ese punto y fecha, o si no hay precio del bowl vigente en esa fecha (solo día trabajado) |
| PUT | `/api/admin/caja/cierres/:id` | Corrige un cierre (mismos campos que el alta; el punto de venta y la fecha pueden cambiarse, con la misma regla de unicidad; se conservan los precios guardados salvo que cambie la fecha). 404 si no existe o está eliminado; 409 si el nuevo punto/fecha ya tiene un cierre |
| DELETE | `/api/admin/caja/cierres/:id` | Borrado lógico. Body `{ motivo }` obligatorio. 404 si no existe o ya está eliminado |
| GET | `/api/admin/caja/gastos` | Lista de gastos generales. Filtros: `desde`, `hasta`, `categoria_id`, `eliminados` |
| POST | `/api/admin/caja/gastos` | Crea un gasto. Body: `fecha`, `monto`, `categoria_id`, `nota?`. 201. 400 si monto ≤ 0, fecha futura/inválida o categoría inexistente |
| PUT | `/api/admin/caja/gastos/:id` | Corrige un gasto. 404 si no existe o está eliminado |
| DELETE | `/api/admin/caja/gastos/:id` | Borrado lógico con `{ motivo }` obligatorio. 404 si no existe o ya está eliminado |
| GET | `/api/admin/caja/resumen` | Resumen para un rango (ver abajo) |

**GET `/api/admin/caja/resumen`** — parámetros: `desde` y `hasta` (obligatorios, inclusivos, `desde <= hasta`, máximo 366 días) y `agrupar` = `total` (por defecto) \| `dia` \| `semana` \| `mes`. Respuesta 200:

```
{
  desde, hasta, agrupar,
  periodos: [{
    periodo,          // 'total' | '2026-11-12' | '2026-W46' | '2026-11'
    desde, hasta,     // límites efectivos del período dentro del rango pedido
    mayorista:   { efectivo, transferencia, total, pedidos },
    minorista:   { bowls_efectivo, bowls_transferencia,
                   ventas_efectivo, ventas_transferencia, ventas_total,
                   gastos, utilidad_relativa,
                   puntos: [{ punto_venta_id, nombre, bowls_efectivo, bowls_transferencia,
                              ventas_efectivo, ventas_transferencia, ventas_total, gastos,
                              utilidad_relativa, dias_trabajados, dias_no_trabajados,
                              diferencia_caja }] },
    ventas_totales,         // mayorista.total + minorista.ventas_total
    gastos_puntos_venta,    // = minorista.gastos
    utilidad_relativa,      // ventas_totales - gastos_puntos_venta
    gastos_generales: { corrientes, stock, total, por_categoria: [{ categoria, tipo, monto }] },
    resultado               // utilidad_relativa - gastos_generales.total
  }],
  avisos: [{ punto_venta_id, nombre, dias_sin_cierre, fechas }],            // RN-C7, informativo
  no_trabajados: [{ punto_venta_id, nombre, fecha, tipo, motivo }]   // tipo: no_trabajado | fin_temporada
}
```

Con `agrupar=dia`, `semana` o `mes` se devuelve **un período por cada día, semana o mes del rango**, también los que no tuvieron movimientos (en cero); con `total`, un único período. `diferencia_caja` es la suma de las diferencias de los cierres del período (informativa; no entra en el resultado). Fechas inválidas, `desde > hasta`, rango > 366 días o `agrupar` inválido → 400.

`avisos` incluye solo los puntos de venta que tienen al menos un día sin cierre en el rango (si no hay ninguno, la lista está vacía). `no_trabajados` incluye todos los días no trabajados y fines de temporada del rango, ordenados por fecha. Ambas listas son las mismas para cualquier `agrupar`.

### 9.6 Interfaz (panel `/admin`)

- **Configuración (existente):** se agregan los campos "Precio del bowl en efectivo", "Precio del bowl por transferencia" y "Rige desde" (por defecto hoy), con la lista del historial de precios.
- **Pestaña nueva Caja**, con tres vistas:
  - **Cierre diario:** formulario con un selector del tipo de día (trabajó / no trabajó / fin de temporada). Si trabajó: fondo, bowls en efectivo, bowls por transferencia, gastos, efectivo contado; se muestran en vivo las ventas, el efectivo esperado, la diferencia y la utilidad relativa del día. Si no trabajó: solo el motivo. Si es fin de temporada: motivo opcional. Listado con filtros, mostrando ventas y utilidad relativa de cada cierre.
  - **Gastos generales:** formulario y listado.
  - **Resumen:** rango de fechas, agrupación, la cuenta completa **ventas totales → gastos de los puntos de venta → utilidad relativa → gastos generales → resultado del período** con ventas totales, utilidad relativa y resultado bien visibles, desglose por unidad y por punto de venta, bowls vendidos, aviso de días sin cierre y listado de días no trabajados con su motivo.
- Las eliminaciones piden confirmación y motivo. El detalle de diseño visual no es parte de este spec.

### 9.7 Criterios de aceptación

En los ejemplos, precio del bowl: **$4.000 en efectivo** y **$4.500 por transferencia**.

**Precios del bowl (RN-C2)**
- **Dado** que no hay precios configurados, **cuando** se carga un cierre de día trabajado, **entonces** responde 409 con el mensaje de configurar los precios; un cierre de día no trabajado o de fin de temporada se acepta igual.
- **Dado** `PUT /api/admin/config` con precio en efectivo 4000, por transferencia 4500 y desde el 01/11, **entonces** se agregan al historial y `GET` los devuelve; con un precio ≤ 0, o con uno solo de los dos, responde 400.
- **Dado** precios de 4.000/4.500 desde el 01/11 y de 5.000/5.500 desde el 15/11, **cuando** se carga hoy (20/11) el cierre del 12/11, **entonces** usa 4.000 y 4.500 (los de ese día); si se carga el cierre del 16/11, usa 5.000 y 5.500.
- **Dado** un cierre ya cargado, **cuando** el propietario agrega un precio nuevo, **entonces** ese cierre conserva sus precios, ingresos y diferencia.
- **Dado** un cierre del 12/11 y precios modificados después, **cuando** se corrige el cierre sin cambiar la fecha, **entonces** se recalcula con los precios que el cierre ya tenía; si se cambia la fecha al 16/11, toma los vigentes ese día.
- **Dado** que el primer precio rige desde el 15/11, **cuando** se carga un cierre trabajado del 10/11, **entonces** responde 409; configurando el precio con vigencia desde el 01/11 se acepta.

**Ventas mayoristas (RN-C1)**
- **Dado** un pedido que se pasa a `cobrado` hoy con $3.000 en efectivo y $2.000 por transferencia, **cuando** se pide el resumen de hoy, **entonces** `mayorista` suma efectivo 3000, transferencia 2000, total 5000 y 1 pedido.
- **Dado** un pedido hecho el lunes y cobrado el viernes, **cuando** se pide el resumen del lunes, **entonces** no aparece; en el del viernes sí.
- **Dado** un pedido cobrado cuyo cobro se corrige, **cuando** se pide el resumen, **entonces** usa los montos corregidos y la fecha de cobro original.
- **Dado** un pedido cobrado que se elimina, **cuando** se pide el resumen, **entonces** ya no suma.
- **Dado** un pedido no cobrado (recibido, en proceso o entregado), **entonces** no suma en ningún resumen.

**Cierre de caja (RN-C3, RN-C4)**
- **Dado** fondo 5.000, 5 bowls en efectivo, 2 por transferencia, gastos 3.000 y efectivo contado 22.000, **cuando** se crea el cierre, **entonces** `ingresos_efectivo = 20000`, `ingresos_transferencia = 9000`, `efectivo_esperado = 5000 + 20000 − 3000 = 22000`, `diferencia = 0`, ventas del día 29.000 y utilidad relativa del día 26.000; se guarda sin pedir nota.
- **Dado** el mismo caso con efectivo contado 21.500, **cuando** se crea sin `nota_diferencia`, **entonces** responde 400; con nota, se guarda con `diferencia = -500`.
- **Dado** que se informan 2 bowls por transferencia, **entonces** no modifican el efectivo esperado ni la diferencia, pero sí las ventas y la utilidad.
- **Dado** un día trabajado con 0 bowls, gastos 0 y efectivo contado igual al fondo, **entonces** se acepta como cierre con ceros y cuenta como día trabajado.
- **Dado** un cierre `no_trabajado` con motivo "lluvia", **entonces** se acepta, los montos quedan en cero, no hay diferencia y cuenta como día no trabajado; sin motivo responde 400.
- **Dado** un cierre `fin_temporada` sin motivo, **entonces** se acepta con el motivo "Fin de temporada" y cuenta como día no trabajado.
- **Dado** un cierre existente de Miramar 1 el 10/11 (trabajado o no), **cuando** se crea otro igual, **entonces** responde 409; si el primero está eliminado, el nuevo se acepta.
- **Dado** un valor negativo, bowls no enteros o una fecha futura, **entonces** responde 400 y no se guarda nada.
- **Dado** un cierre, **cuando** se corrige un valor, **entonces** se recalculan ingresos, esperado y diferencia, se completa `corregido_en` y el resumen usa los valores nuevos.
- **Dado** un cierre trabajado, **cuando** se corrige a `no_trabajado` con motivo, **entonces** sus montos pasan a cero.
- **Dado** un cierre, **cuando** se elimina sin motivo, **entonces** responde 400; con motivo, deja de contarse en los resúmenes y aparece solo con el filtro `eliminados`.

**Gastos generales (RN-C5)**
- **Dado** un gasto de $50.000 de mercadería fechado el 28/11, **cuando** se pide el resumen de noviembre, **entonces** cuenta íntegro en noviembre, dentro de `stock`; en el de diciembre no aparece.
- **Dado** un gasto de publicidad, **entonces** cuenta dentro de `corrientes`.
- **Dado** un monto 0 o negativo, una categoría inexistente o una fecha futura, **entonces** responde 400.
- **Dado** un gasto eliminado con motivo, **entonces** no cuenta en el resumen.

**Ventas totales, utilidad relativa y resultado (RN-C6)**
- **Dado** mayorista 5.000, minorista con ventas 12.000 y gastos 2.000, y gastos generales 4.000, **entonces** `ventas_totales = 17000`, `utilidad_relativa = 17000 − 2000 = 15000` y `resultado = 15000 − 4000 = 11000`.
- **Dado** un gasto general de $4.000 fechado en una semana sin ventas, **cuando** se pide el resumen de esa semana, **entonces** `utilidad_relativa = 0` y `resultado = −4000` (los gastos generales se descuentan en el período de su fecha).
- **Dado** `agrupar=dia` sobre una semana, **entonces** hay un período por cada día de la semana, **incluidos los días sin movimientos (en cero)**, y la suma de los resultados diarios es igual al resultado de `agrupar=total`; lo mismo vale para ventas totales y utilidad relativa.
- **Dado** `agrupar=semana`, **entonces** las semanas van de lunes a domingo; una semana parcial usa solo los días dentro del rango.
- **Dado** un rango inválido (`desde > hasta`, mayor a 366 días, fechas mal formadas), **entonces** responde 400.

**Días sin cierre (RN-C7)**
- **Dado** que Chapadmalal tiene cierres el 10 y el 14 y ninguno el 11, 12 y 13, y hoy es el 16, **cuando** se pide el resumen del 10 al 16, **entonces** `avisos` lista el 11, 12, 13 y 15 (el 16, que es hoy, no se cuenta) y el resultado se calcula igual.
- **Dado** que el 11 hay un cierre de "no trabajó: lluvia", **entonces** ese día no figura en los avisos y aparece en `no_trabajados` con su motivo.
- **Dado** un punto de venta sin ningún cierre, **entonces** no genera avisos.
- **Dado** que Miramar 2 tiene un cierre `fin_temporada` el 10/03 y hoy es el 20/03, **cuando** se pide el resumen del 01/03 al 20/03, **entonces** no hay avisos por los días del 11 al 19; el 10/03 figura en `no_trabajados` con tipo `fin_temporada`.
- **Dado** el caso anterior, **cuando** en noviembre se carga un cierre nuevo de Miramar 2, **entonces** los días entre marzo y ese cierre no generan avisos, y desde ese cierre vuelven a exigirse los cierres diarios.
- **Dado** que el fin de temporada es de Miramar 2, **entonces** no afecta los avisos de Miramar 1 ni de Chapadmalal.
- **Dado** que se elimina el cierre de fin de temporada, **entonces** vuelven a avisarse los días faltantes posteriores.

**Seguridad y datos existentes**
- **Dado** una llamada a cualquier ruta `/api/admin/caja/*` o `/api/admin/puntos-venta` sin credenciales, **entonces** responde 401.
- **Dada** una base creada antes de este módulo, **cuando** arranca la aplicación, **entonces** las tablas nuevas se crean, los puntos de venta y categorías quedan cargados y los pedidos, clientes y configuración existentes no cambian.
- **Dado** el `PUT /api/admin/config` sin los precios del bowl (como lo usa el panel actual), **entonces** sigue funcionando y no modifica el historial de precios.

### 9.8 Pruebas

Las pruebas corren con `npm test` y siguen los criterios de 9.7 (el informe de qué prueba cubre cada criterio está en [verificacion-caja.md](verificacion-caja.md)):

| Archivo | Cubre |
|---|---|
| `test/caja-reglas.test.js` | reglas puras de `src/caja-reglas.js`: dinero, precio vigente, cierre, resultado, fechas, semanas, días sin cierre |
| `test/caja-db.test.js` | esquema y carga inicial |
| `test/caja-precios.test.js` | precios del bowl con vigencia por fecha |
| `test/caja-cierres.test.js`, `test/caja-correccion.test.js` | alta, listado, corrección y borrado de cierres |
| `test/caja-gastos.test.js`, `test/caja-gastos-correccion.test.js` | gastos generales |
| `test/caja-resumen.test.js`, `test/caja-resumen-agrupado.test.js` | resumen total y agrupado |
| `test/caja-avisos.test.js` | días sin cierre, días no trabajados y fin de temporada |
| `test/caja-criterios.test.js` | base anterior al módulo y primer precio con vigencia posterior |
| `test/caja-calculo-ui.test.js` | el cálculo en vivo de la pantalla coincide con el del servidor; fechas, etiquetas y atajos de rango; sintaxis de los JavaScript de la pantalla |

Los cálculos viven en funciones puras testeables, como `src/reglas.js`. La pantalla no tiene pruebas automáticas de navegador; se verificó a mano (ver el informe).

### 9.9 Fuera de alcance (MVP)

- Módulo de **delivery** (se hizo aparte: sección 10).
- **Prorrateo** de compras grandes entre meses y reparto de gastos generales entre unidades.
- **Cierre y bloqueo** de días o meses (todo es siempre corregible).
- **Historial de correcciones** (se guarda solo cuándo se corrigió, no los valores anteriores; decidido).
- Alta, baja y edición de **puntos de venta** y de **categorías** desde el panel.
- **Stock e inventario** y otros productos: el minorista vende un solo producto, el bowl.
- Editar o borrar filas del **historial de precios** (solo se agregan cambios nuevos).
- Medios de pago distintos de efectivo y transferencia (tarjeta, QR) en el minorista; gastos de puntos de venta pagados por transferencia.
- Acceso de **vendedores**, carga offline, notificaciones.
- Conciliación de las transferencias con el banco.
- Carga por **totales semanales** sin detalle diario.
- Dar de **baja** un punto de venta (el fin de temporada se informa con un cierre especial).
- Modificar el borrado de pedidos existente (hoy sin motivo obligatorio ni registro de quién lo hizo).

### 9.10 Supuestos y preguntas abiertas

**Decidido con el propietario:**
- El bowl tiene dos precios (efectivo y transferencia), configurables en el panel; el vendedor informa bowls por medio de pago.
- Los gastos de los puntos de venta se pagan en efectivo.
- **Cada cierre usa el precio del bowl vigente el día al que corresponde** (no el del día de carga).
- El cierre es diario y obligatorio; un día no trabajado se informa con su motivo y un día trabajado sin ventas se informa en cero.
- **Al informar el fin de temporada, no se avisan más días sin cierre** de ese punto de venta.
- Los gastos generales se descuentan siempre para calcular el resultado del período.
- En las agrupaciones por día, semana y mes se muestran **todos** los períodos del rango, también los que no tuvieron movimientos.
- Se quiere ver **ventas totales** y **utilidad relativa** (sin gastos generales), en cada cierre y en el resumen.
- No se guardan los valores anteriores al corregir.

**Supuestos tomados (a confirmar):**
1. El propietario carga **día por día**, también para Chapadmalal.
2. Los gastos de cada punto de venta se cargan como **un total del día con una nota**, no ítem por ítem.
3. `efectivo_contado` es **todo el efectivo que hay en la caja al cerrar, incluido el fondo inicial**.
4. Una diferencia de caja distinta de cero **no bloquea** el cierre; queda registrada con nota obligatoria.
5. Las semanas van de **lunes a domingo**.
6. No hay fechas futuras.
7. **Cada cierre guarda el precio que usó**; cambiar el precio después no altera cierres ya cargados, y al corregir se mantienen salvo que cambie la fecha.
8. Los avisos de días sin cierre cuentan **desde el primer cierre cargado** de cada punto de venta hasta **ayer**, salvo los días posteriores a un fin de temporada.
9. Se mantiene el **resultado** (con gastos generales) además de la utilidad relativa que pidió el propietario.

**Preguntas abiertas:**
1. Si un precio se cargó con un error, el historial no se edita (solo se agregan cambios): ¿alcanza con agregar un cambio corregido con la misma fecha (que reemplaza al anterior), sabiendo que los cierres ya cargados conservan el precio viejo? ¿O hace falta **recalcular los cierres existentes**?
2. ¿Los pedidos mayoristas pueden cobrarse un día y eliminarse días después? Hoy, eliminar un pedido cobrado lo saca retroactivamente de los resúmenes de ese día, porque no hay días cerrados. ¿Es aceptable?
3. ¿El **costo de la mercadería** debe verse alguna vez asociado a las ventas (margen real), o alcanza con la utilidad relativa y el resultado por separado?
4. **Delivery:** el propietario describió cómo quiere registrarlo (se carga desde el panel, con potes de medio kilo y de un kilo, estados recibido, entregado y cobrado, y cobro en efectivo o por transferencia). Se especificará aparte y se sumará al resumen como una unidad más. Pendiente definir: costo de envío, si el precio total puede editarse a mano, si tiene gastos propios, si se autocompletan los clientes que repiten y si los clientes van separados de los mayoristas.

## 10. Módulo de delivery

> **Estado: IMPLEMENTADO (2026-11-19).** Verificado contra los criterios de 10.7 (ver [verificacion-delivery.md](verificacion-delivery.md)); el plan ([plan-delivery.md](plan-delivery.md)) está terminado. Todo lo definido fue confirmado por el propietario (2026-11-18, ver 10.10). Metodología: Specification Driven Development (primero se aprueba esta sección, después el plan y recién entonces el código, tarea por tarea y con el test primero).

### 10.1 Objetivo y alcance del MVP

Registrar los **pedidos a domicilio** de potes de açaí de **medio kilo** y de **un kilo**, y que las ventas cobradas entren solas en el resumen de la caja (sección 9) como la tercera unidad del negocio, junto al mayorista y al minorista.

- Los pedidos de delivery **los carga el propietario** desde una pestaña nueva del panel, **Delivery**. No hay formulario público para clientes ni notificaciones.
- Un pedido puede llevar potes de los dos tamaños a la vez.
- El precio se **calcula** con el precio unitario de cada pote, que se carga en la configuración del panel. El total **no se edita a mano**.
- Para los casos especiales, cada pedido puede llevar un **ajuste**: un **descuento** (por ejemplo, a familiares) o un **cargo** (por una circunstancia particular, como el horario o la distancia de la entrega), siempre con su motivo.
- Estados: *recibido*, *entregado* y *cobrado*. Al pasar a cobrado se informa si se pagó en **efectivo**, por **transferencia** o con una **combinación** de ambas, y esa venta aparece en la caja sin cargarla dos veces.

**Actor único:** el propietario, con el acceso al panel que ya existe (HTTP Basic de `/admin`).

### 10.2 Glosario

| Término | Significado |
|---|---|
| Pedido de delivery | Un pedido a domicilio de un cliente, con uno o dos tipos de pote |
| Pote de ½ kilo / pote de 1 kilo | Los dos únicos productos del delivery |
| Precio del pote | Precio unitario de cada tamaño, configurado por el propietario |
| Subtotal | `potes de ½ kilo × precio de ½ kilo + potes de 1 kilo × precio de 1 kilo` |
| Ajuste | Descuento o cargo especial de un pedido, con su monto y su motivo |
| Total del pedido | `subtotal − descuento` o `subtotal + cargo` (sin ajuste, es igual al subtotal) |
| Venta de delivery | Pedido de delivery en estado `cobrado`, no eliminado; vale su total |
| Cliente de delivery | Persona identificada por su DNI; se guardan sus últimos datos de contacto para autocompletar |

### 10.3 Reglas de negocio

**RD-1 Cliente y datos del pedido**
- El cliente se identifica por **DNI** (solo dígitos, 7 a 9). Al guardar un pedido: DNI nuevo → se crea el cliente; DNI existente → se actualizan sus datos de contacto con los del pedido.
- **Cada pedido guarda los datos de contacto que se usaron en él** (nombre, dirección y teléfono), porque la dirección puede cambiar de un pedido a otro: modificar un pedido nuevo no altera los anteriores.
- Al escribir un DNI conocido, el panel **autocompleta** nombre, dirección y teléfono (siguen siendo editables).
- Los clientes de delivery van en una tabla **aparte** de los clientes mayoristas y no aparecen en la pestaña Clientes.

**RD-2 Productos, precios, ajuste y total**
- Hay dos productos fijos: pote de ½ kilo y pote de 1 kilo. Las cantidades son enteros ≥ 0, **al menos una mayor que 0**, y hasta 50 de cada tipo.
- Los dos precios unitarios se cargan en el panel de configuración (`precio_pote_medio` y `precio_pote_kilo`, en pesos, > 0).
- **El pedido guarda los precios del momento en que se cargó** (como los pedidos mayoristas): cambiar los precios después no modifica los pedidos ya cargados.
- `subtotal = potes_medio × precio_medio + potes_kilo × precio_kilo`.
- **No hay costo de envío:** el precio es solo el de los potes.
- **Ajuste (opcional):** para casos especiales el pedido puede llevar un `ajuste_tipo` (`descuento` o `cargo`), un `ajuste_monto` (pesos, > 0, monto fijo) y un `ajuste_motivo` (texto obligatorio, hasta 100 caracteres; por ejemplo "familiar", "horario nocturno" o "distancia"). Si hay ajuste, el total es `subtotal − ajuste_monto` (descuento) o `subtotal + ajuste_monto` (cargo). Sin ajuste, el total es igual al subtotal. El monto es fijo en pesos, no un porcentaje.
- **El total no se puede escribir a mano:** siempre lo calcula el servidor. La única forma de modificarlo es el ajuste, que deja registrados el monto y el motivo.
- **El total puede ser 0** (por ejemplo, para regalar un pedido): un descuento puede igualar el subtotal, pero **no superarlo**, así el total nunca es negativo.
- Para cargar un pedido tiene que estar configurado el precio de **cada tipo de pote que se pide**. Si falta, responde 409: "Configurá el precio del pote de ½ kilo (o de 1 kilo) en Configuración antes de cargar el pedido."
- No hay descuentos automáticos por volumen ni precios con vigencia por fecha.

**RD-3 Fecha de entrega**
- La carga el propietario y es obligatoria. Puede ser **cualquier fecha válida**, pasada o futura (se puede cargar un pedido ya entregado).

**RD-4 Estados**
- `recibido` (inicial) → `entregado` → `cobrado`. Entre `recibido` y `entregado` se puede ir y volver; también se puede pasar de `recibido` a `cobrado` directamente (por ejemplo, si se cobra al entregar).
- **`cobrado` es final:** un pedido cobrado no puede cambiar de estado (409).

**RD-5 Cobro**
- Al pasar a `cobrado` hay que informar la **forma de pago**: *contado* (todo efectivo), *transferencia* (todo transferencia) o una **combinación** de ambas, indicando cuánto se cobró de cada una (como en los pedidos mayoristas, RN-5). `pago_efectivo + pago_transferencia` debe ser igual al **total** del pedido (ya con el ajuste), comparado en centavos; si no, responde 400 y el estado no cambia. Se guarda también `fecha_cobro` (`YYYY-MM-DD HH:MM`, hora local del negocio).
- Si el total es **0** (pedido regalado) no hay nada que cobrar: se puede pasar a `cobrado` **sin informar montos** (ambos pagos quedan en 0) y se guarda igual `fecha_cobro`.
- **Corregir cobro:** en un pedido cobrado se puede cambiar el reparto entre efectivo y transferencia (los nuevos montos también deben sumar el total). La fecha de cobro no cambia y se registra `cobro_corregido_en`. No se guarda el valor anterior. No aplica a un pedido de total 0, que no tiene cobro que corregir (409).

**RD-6 Edición y borrado**
- Un pedido que **no está cobrado** se puede **editar** (datos de contacto, cantidades, ajuste y fecha de entrega). Se recalcula el total con los precios que el pedido ya tenía; si de un tipo de pote no tenía precio (no estaba configurado cuando se cargó), toma el vigente. Si se cambia el DNI, el pedido pasa al cliente de ese DNI (se crea si es nuevo), y los datos de contacto del cliente, que se usan para autocompletar, solo se actualizan cuando el pedido editado es su pedido más reciente. Un pedido cobrado no se edita; si se cargó mal, se corrige la forma de pago o se elimina y se vuelve a cargar.
- El borrado es **lógico** y **exige motivo** (`eliminado_en`, `motivo_eliminacion`); también se puede eliminar un pedido cobrado. Un pedido eliminado deja de contarse en el resumen y no se puede modificar. Se puede ver con un filtro.

**RD-7 Integración con la caja**
- Las ventas de delivery **no se cargan a mano en la caja**: el resumen las calcula en vivo a partir de los pedidos de delivery con `estado = 'cobrado'` y `eliminado_en IS NULL`. Un pedido nunca cuenta dos veces.
- La **fecha de la venta es la del cobro** (`fecha_cobro`), no la de entrega ni la de carga (igual que los pedidos mayoristas).
- Efectivo y transferencia según `pago_efectivo` y `pago_transferencia`; entre los dos suman el total del pedido, **neto del ajuste**.
- Un pedido de total 0 cuenta como una venta de $0: suma 1 en `pedidos` y su subtotal regalado en `descuentos`, pero nada en efectivo ni transferencia.
- **Ventas totales** pasa a ser `mayorista + minorista + delivery`. La utilidad relativa y el resultado se calculan igual que en 9.3 (RN-C6), con las ventas de delivery incluidas.
- El resumen informa además, solo como dato, cuánto se otorgó en **descuentos** y cuánto se sumó en **cargos** en los pedidos cobrados del período.
- El resumen muestra además una tabla **por unidad de negocio** (mayorista, minorista y delivery) con las ventas, los gastos propios y la **utilidad relativa de cada una** (`ventas − gastos propios`); la suma de las tres es igual a la utilidad relativa total. Hoy solo el minorista tiene gastos propios (los de sus puntos de venta), así que la utilidad relativa del mayorista y la del delivery son iguales a sus ventas. Los gastos generales no se reparten entre unidades.
- No hay cierre diario del delivery, así que no genera avisos de días sin cierre.
- **El delivery no tiene gastos propios** en este MVP: el propietario eligió registrar los casos especiales como ajuste del pedido. Si hay un gasto real (cadete, nafta), se carga como gasto general de la caja, que no se reparte entre unidades.

### 10.4 Modelo de datos

Los montos de las tablas nuevas son **INTEGER en centavos** (como en 9.4); la API recibe y devuelve pesos con hasta 2 decimales.

#### `config` (tabla existente, claves nuevas)
| Clave | Por defecto | Descripción |
|---|---|---|
| precio_pote_medio | `0` (sin configurar) | precio del pote de ½ kilo, en pesos |
| precio_pote_kilo | `0` (sin configurar) | precio del pote de 1 kilo, en pesos |

#### `clientes_delivery`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| dni | TEXT | único, solo dígitos |
| nombre, direccion, telefono | TEXT | últimos datos usados (para autocompletar) |
| creado_en, actualizado_en | TEXT | `YYYY-MM-DD HH:MM` |

#### `pedidos_delivery`
| Campo | Tipo | Notas |
|---|---|---|
| id | INTEGER PK | |
| cliente_id | INTEGER FK | → clientes_delivery.id |
| nombre, direccion, telefono | TEXT | datos de contacto usados en este pedido |
| potes_medio, potes_kilo | INTEGER | cantidades ≥ 0, con CHECK `potes_medio + potes_kilo > 0` |
| precio_medio, precio_kilo | INTEGER | centavos: precios unitarios al momento de cargar el pedido |
| subtotal | INTEGER | centavos, calculado: `potes_medio × precio_medio + potes_kilo × precio_kilo` |
| ajuste_tipo | TEXT | `descuento` \| `cargo`; `NULL` si no hay ajuste |
| ajuste_monto | INTEGER | centavos, > 0 si hay ajuste; `0` si no |
| ajuste_motivo | TEXT | obligatorio si hay ajuste; `''` si no |
| total | INTEGER | centavos, calculado: `subtotal − ajuste_monto` (descuento), `subtotal + ajuste_monto` (cargo) o `subtotal`; CHECK `total >= 0` |
| fecha_entrega | TEXT | `YYYY-MM-DD` |
| estado | TEXT | CHECK `recibido` \| `entregado` \| `cobrado` |
| pago_efectivo, pago_transferencia | INTEGER | centavos: cuánto del total se cobró en efectivo y por transferencia. Solo tienen valor si `estado = cobrado` (suman exactamente `total`); en otro estado valen 0 |
| fecha_cobro | TEXT | `YYYY-MM-DD HH:MM`; `NULL` si no está cobrado |
| cobro_corregido_en | TEXT | `NULL` si nunca se corrigió |
| observaciones | TEXT | opcional, hasta 300 caracteres, `''` si no hay |
| creado_en, actualizado_en | TEXT | `YYYY-MM-DD HH:MM` |
| eliminado_en | TEXT | `NULL` si está activo (borrado lógico) |
| motivo_eliminacion | TEXT | obligatorio al eliminar |

Restricciones: `ajuste_tipo` y `ajuste_monto` van juntos (sin tipo, monto 0; con tipo, monto > 0), y en un pedido cobrado `pago_efectivo + pago_transferencia = total`.

**Migración:** tablas nuevas (`CREATE TABLE IF NOT EXISTS` al arrancar) y dos claves nuevas de `config` (`INSERT OR IGNORE`). **No se modifica la estructura de ninguna tabla existente.**

### 10.5 API (panel del propietario, mismo HTTP Basic que `/api/admin`)

Los errores (400, 404 y 409) devuelven `{ errores: [...] }`. Montos en pesos; fechas `YYYY-MM-DD`.

| Método | Ruta | Descripción |
|---|---|---|
| GET / PUT | `/api/admin/config` | **Existente.** Se agregan `precio_pote_medio` y `precio_pote_kilo` (en el GET, `null` si no están configurados). En el PUT son opcionales e independientes (vacío = no se modifica); si vienen, deben ser números > 0 |
| GET | `/api/admin/delivery/clientes/:dni` | Datos de contacto del último pedido de ese DNI, para autocompletar (se descartan los caracteres no numéricos). 400 si el DNI no tiene entre 7 y 9 dígitos; 404 si no hay pedidos de ese DNI |
| GET | `/api/admin/delivery/pedidos` | Lista de pedidos (fecha de entrega descendente). Filtros combinables: `dni` y `nombre` (contiene, sin distinguir mayúsculas ni acentos), `estado`, `desde` y `hasta` (rango de `fecha_entrega`, inclusivo), `eliminados` (vacío: solo activos; `solo`; `todos`) |
| POST | `/api/admin/delivery/pedidos` | Crea un pedido. Body: `dni`, `nombre`, `direccion`, `telefono`, `potes_medio`, `potes_kilo`, `fecha_entrega`, `ajuste_tipo?`, `ajuste_monto?`, `ajuste_motivo?`, `observaciones?`. 201 con el pedido y sus campos calculados (`subtotal`, `total`). 400 si hay datos inválidos; 409 si falta el precio de algún tipo de pote pedido |
| PUT | `/api/admin/delivery/pedidos/:id` | Edita un pedido no cobrado (mismos campos que el alta; conserva los precios del pedido). 404 si no existe o está eliminado; 409 si está cobrado |
| PATCH | `/api/admin/delivery/pedidos/:id` | Cambia el estado. Body `{ estado }`; si es `cobrado`, también `{ pago_efectivo, pago_transferencia }` (números ≥ 0, uno puede omitirse = 0, deben sumar el total; en un pedido de total 0 no hacen falta). 400 si el estado es inválido o el pago no cuadra; 404 si no existe o está eliminado; 409 si ya está cobrado |
| PATCH | `/api/admin/delivery/pedidos/:id/cobro` | Corrige el reparto del cobro de un pedido cobrado. Body `{ pago_efectivo, pago_transferencia }` (mismas reglas: ≥ 0 y suman el total). 400 si no cuadra; 409 si no está cobrado o si su total es 0 |
| DELETE | `/api/admin/delivery/pedidos/:id` | Borrado lógico con `{ motivo }` obligatorio. 404 si no existe o ya está eliminado |

**Validaciones del alta y la edición (400):** DNI de 7 a 9 dígitos (se descartan los caracteres no numéricos); nombre y dirección no vacíos; teléfono `^[\d\s+()-]{6,}$`; cantidades enteras de 0 a 50 con al menos una mayor que 0; fecha de entrega obligatoria y real; observaciones de hasta 300 caracteres. **Ajuste:** si viene `ajuste_tipo`, debe ser `descuento` o `cargo`, con `ajuste_monto` > 0 y `ajuste_motivo` no vacío (hasta 100 caracteres); si viene el monto o el motivo sin tipo, responde 400; un descuento mayor al subtotal responde 400 (si es igual, se acepta y el total queda en 0). Los campos de ajuste vacíos cuentan como "sin ajuste".

**Cambios en el resumen de la caja** (`GET /api/admin/caja/resumen`, sección 9.5): cada período suma un bloque

```
delivery: { efectivo, transferencia, total, pedidos, descuentos, cargos }
```

donde `efectivo` y `transferencia` suman `pago_efectivo` y `pago_transferencia` de los pedidos cobrados del período, `total` es neto de ajustes, y `descuentos` y `cargos` son la suma de los montos de ajuste de los pedidos cobrados del período (solo informativo). `ventas_totales` pasa a ser `mayorista.total + minorista.ventas_total + delivery.total`. El resto de los campos mantiene su significado. Cuando no hay pedidos de delivery el resultado es idéntico al de hoy.

### 10.6 Interfaz (panel `/admin`)

- **Pestaña nueva Delivery** (entre Clientes y Caja), con dos partes:
  - **Cargar pedido:** DNI (al completarlo busca y autocompleta nombre, dirección y teléfono), nombre, dirección, teléfono, cantidad de potes de ½ kilo y de 1 kilo (con el precio unitario visible), **ajuste opcional** (sin ajuste / descuento / cargo, con monto y motivo), fecha de entrega (hoy por defecto) y observaciones opcionales. Muestra en vivo el **subtotal, el ajuste y el total**, y avisa si un descuento supera el subtotal; si el total es 0 lo marca como pedido sin cargo.
  - **Pedidos cargados:** filtros (cliente o DNI, estado, rango de fechas de entrega, eliminados), un resumen de lo filtrado (cantidad de pedidos, potes y total) y la lista, con el selector de estado. Cada pedido muestra el subtotal, el ajuste con su motivo y el total. Al elegir *Cobrado* se abre un diálogo para elegir la forma de pago: contado, transferencia o combinación (al cargar un monto, el otro se completa con lo que falta); si el total es 0, solo pide confirmar. Acciones: **Editar** (si no está cobrado), **Corregir cobro** (si está cobrado) y **Eliminar** (pide motivo).
- **Configuración:** dos campos nuevos, "Precio del pote de ½ kilo" y "Precio del pote de 1 kilo".
- **Resumen de la caja:** una línea nueva "Ventas de delivery" en la cuenta completa, con la cantidad de pedidos, el desglose efectivo y transferencia, y cuánto se otorgó en descuentos y se sumó en cargos; el total queda incluido en las ventas totales. Además, una tabla **Por unidad de negocio** (mayorista, minorista y delivery) con las ventas, los gastos propios y la utilidad relativa de cada una.
- Igual que la caja, se adapta a celular, tablet y PC (listados como tarjetas en pantallas chicas).

### 10.7 Criterios de aceptación

En los ejemplos, precios: **pote de ½ kilo $6.000** y **pote de 1 kilo $11.000**.

**Configuración de precios**
- **Dado** `PUT /api/admin/config` con `precio_pote_medio` 6000 y `precio_pote_kilo` 11000, **entonces** `GET` los devuelve; con un precio ≤ 0 responde 400; sin esos campos (como el panel actual) sigue funcionando y no los modifica.
- **Dado** que no están configurados, **entonces** `GET` devuelve `null` y no se puede cargar un pedido (409).

**Alta de pedidos (RD-1, RD-2, RD-3)**
- **Dado** 2 potes de ½ kilo y 1 de 1 kilo y sin ajuste, **cuando** se carga el pedido, **entonces** `subtotal = 2 × 6000 + 11000 = 23000`, `total = 23000`, estado `recibido`, y se guardan los precios usados (6000 y 11000).
- **Dado** un pedido solo de potes de 1 kilo, o solo de ½ kilo, **entonces** se acepta.
- **Dado** que solo está configurado el precio del pote de 1 kilo, **cuando** se carga un pedido solo de ese tipo, **entonces** se acepta; si incluye potes de ½ kilo, responde 409.
- **Dado** un pedido cargado, **cuando** el propietario cambia los precios, **entonces** ese pedido conserva sus precios, su subtotal y su total.
- **Dado** ambas cantidades en 0, una cantidad negativa o no entera, o más de 50 de un tipo, **entonces** responde 400 y no se guarda nada.
- **Dado** un DNI de menos de 7 o más de 9 dígitos, nombre o dirección vacíos, teléfono inválido o fecha de entrega faltante o inexistente, **entonces** responde 400.
- **Dado** una fecha de entrega pasada o futura, **entonces** se acepta.
- **Dado** un DNI nuevo, **entonces** se crea el cliente; **dado** un DNI existente, **entonces** se actualizan sus datos de contacto.
- **Dado** un segundo pedido del mismo DNI con otra dirección, **entonces** el primer pedido conserva su dirección original.
- **Dado** `GET /delivery/clientes/:dni` con un DNI conocido, **entonces** devuelve los datos del último pedido; con uno desconocido, 404.
- **Dado** un DNI de delivery que también es cliente mayorista, **entonces** no se mezclan: cada tabla tiene sus datos.
- **Dado** un `total` enviado en el body, **entonces** se ignora: el total siempre lo calcula el servidor.

**Ajuste: descuento o cargo (RD-2)**
- **Dado** el pedido de subtotal 23.000 con un descuento de 3.000 y motivo "familiar", **entonces** `total = 20000` y se guardan el tipo, el monto y el motivo.
- **Dado** el mismo pedido con un cargo de 2.000 y motivo "distancia", **entonces** `total = 25000`.
- **Dado** un pedido sin ajuste, **entonces** `ajuste_tipo` es `null`, el monto 0 y el total igual al subtotal.
- **Dado** un ajuste sin motivo, con tipo distinto de `descuento` o `cargo`, con monto ≤ 0, o un monto o motivo sin tipo, **entonces** responde 400 y no se guarda nada.
- **Dado** un descuento mayor al subtotal, **entonces** responde 400 y no se guarda nada.
- **Dado** un descuento igual al subtotal (por ejemplo, 23.000 sobre un subtotal de 23.000, motivo "regalo"), **entonces** se acepta con `total = 0`.
- **Dado** un pedido con ajuste, **cuando** el propietario cambia los precios de los potes, **entonces** el pedido conserva su subtotal, su ajuste y su total.

**Estados y cobro (RD-4, RD-5)**
- **Dado** un pedido `recibido`, **cuando** se pasa a `entregado`, **entonces** se acepta, y se puede volver a `recibido`.
- **Dado** un pedido de total 23.000, **cuando** se pasa a `cobrado` con `pago_efectivo` 23000 (o con `pago_transferencia` 23000, o con una combinación de 15000 en efectivo y 8000 por transferencia), **entonces** se guarda el pago y `fecha_cobro`; puede hacerse desde `recibido` o desde `entregado`.
- **Dado** un pedido de total 23.000, **cuando** se pasa a `cobrado` sin montos, con un monto negativo o con montos que no suman el total (por ejemplo 10000 + 5000), **entonces** responde 400 y el estado no cambia.
- **Dado** un pedido de total 0, **cuando** se pasa a `cobrado` sin montos, **entonces** se acepta, ambos pagos quedan en 0 y se guarda `fecha_cobro`; si se intenta corregir su cobro, responde 409.
- **Dado** un pedido cobrado, **cuando** se intenta cambiar su estado, **entonces** responde 409.
- **Dado** un pedido de 23.000 cobrado en efectivo, **cuando** se corrige el cobro a 8000 en efectivo y 15000 por transferencia, **entonces** cambia el reparto, se completa `cobro_corregido_en` y la fecha de cobro no cambia; si los montos no suman el total, responde 400.
- **Dado** un pedido no cobrado, **cuando** se intenta corregir el cobro, **entonces** responde 409.

**Edición y borrado (RD-6)**
- **Dado** un pedido no cobrado, **cuando** se editan las cantidades, **entonces** se recalcula el subtotal y el total con los precios que el pedido ya tenía y con su ajuste.
- **Dado** un pedido no cobrado, **cuando** se quita o se cambia el ajuste, **entonces** el total se recalcula.
- **Dado** un pedido cobrado, **cuando** se intenta editar, **entonces** responde 409.
- **Dado** un pedido, **cuando** se elimina sin motivo, **entonces** responde 400; con motivo, deja de verse en los listados normales, aparece con el filtro `eliminados` y ya no se puede modificar.
- **Dado** un pedido inexistente o ya eliminado, **entonces** editar, cambiar estado, corregir cobro y eliminar responden 404.

**Integración con la caja (RD-7)**
- **Dado** un pedido de $23.000 cobrado hoy con 15.000 en efectivo y 8.000 por transferencia, **entonces** `delivery` suma efectivo 15000, transferencia 8000, total 23000 y 1 pedido.
- **Dado** un pedido de $23.000 sin ajuste que se cobra hoy en efectivo, **cuando** se pide el resumen de hoy, **entonces** `delivery` suma efectivo 23000, transferencia 0, total 23000, 1 pedido, descuentos 0 y cargos 0, y `ventas_totales` lo incluye.
- **Dado** un pedido de subtotal 23.000 con descuento de 3.000 que se cobra por transferencia, **entonces** `delivery` suma transferencia 20000, total 20000 y descuentos 3000.
- **Dado** un pedido con un cargo de 2.000 cobrado en efectivo, **entonces** `delivery.total` suma su total (con el cargo) y `cargos` suma 2000.
- **Dado** un pedido regalado (total 0) cobrado hoy, **entonces** `delivery` suma 1 pedido, total 0 y `descuentos` igual a su subtotal, sin efectivo ni transferencia.
- **Dado** un pedido cobrado el viernes y entregado el lunes, **cuando** se pide el resumen del lunes, **entonces** no aparece; en el del viernes sí.
- **Dado** un pedido cobrado en efectivo cuyo cobro se corrige a transferencia, **entonces** el resumen mueve el monto a transferencia y el total no cambia.
- **Dado** un pedido recibido, entregado (sin cobrar) o eliminado, **entonces** no suma en ningún resumen, ni en sus descuentos o cargos.
- **Dado** mayorista 5.000, minorista con ventas 12.000 y gastos 2.000, delivery 23.000 y gastos generales 4.000, **entonces** `ventas_totales = 5000 + 12000 + 23000 = 40000`, `utilidad_relativa = 40000 − 2000 = 38000` y `resultado = 38000 − 4000 = 34000`.
- **Dado** mayorista 5.000, minorista con ventas 12.000 y gastos 2.000, y delivery 23.000, **entonces** las utilidades relativas por unidad son 5.000 (mayorista, sin gastos propios), 10.000 (minorista) y 23.000 (delivery), y su suma, 38.000, es igual a la `utilidad_relativa` total.
- **Dado** `agrupar` día, semana o mes, **entonces** la suma de las ventas de delivery de los períodos es igual a la del `total` del rango.
- **Dado** un rango sin pedidos de delivery, **entonces** `delivery` vale todo cero y los demás números son idénticos a los de antes de este módulo.

**Seguridad y datos existentes**
- **Dado** una llamada a cualquier ruta `/api/admin/delivery/*` sin credenciales, **entonces** responde 401.
- **Dada** una base creada antes de este módulo, **cuando** arranca la aplicación, **entonces** las tablas nuevas se crean y los pedidos mayoristas, clientes, caja y configuración existentes no cambian.

### 10.8 Pruebas

Se agregan a `npm test`, siguiendo los criterios de 10.7, con la misma organización que la caja: reglas puras (subtotal, ajuste, total y validaciones) en un archivo propio, y los endpoints, la integración con el resumen y la base anterior en archivos aparte. Los cálculos viven en funciones puras testeables. La pantalla se verifica a mano en el navegador y, en lo que es lógica pura (el total en vivo), comparándola con la del servidor.

### 10.9 Fuera de alcance (MVP)

- **Costo de envío** fijo y zonas de reparto (los casos especiales se resuelven con el ajuste del pedido).
- **Repartidores, rutas y seguimiento** de los pedidos.
- Descuentos **automáticos o por porcentaje** (el ajuste es un monto fijo con motivo) y edición del total a mano.
- Otros productos o tamaños, y **stock**.
- Que el **cliente** cargue su pedido, y notificaciones por mail o Telegram.
- Cobro **parcial** (siempre se cobra el total del pedido, aunque se reparta entre efectivo y transferencia).
- **Historial** de cambios de un pedido o de sus cobros.
- **Gastos propios** del delivery y reparto de los gastos generales entre unidades (sus gastos reales van a los gastos generales).
- Precios de los potes con **vigencia por fecha**.

### 10.10 Supuestos y preguntas abiertas

**Confirmado por el propietario (2026-11-18)**
- Lo carga él, desde una pestaña nueva del panel; los datos del cliente son DNI, nombre, dirección y teléfono.
- Productos: pote de ½ kilo y pote de 1 kilo, de los dos en el mismo pedido, con **hasta 50 de cada tipo** por pedido.
- El precio sale de los dos precios unitarios cargados en el panel; **el total es solo el de los potes**, sin costo de envío, y **no se edita a mano**.
- **En lugar de gastos propios del delivery, cada pedido puede llevar un ajuste:** un descuento para casos especiales (por ejemplo, familiares) o un cargo por una circunstancia particular (horario o distancia de la entrega, por ejemplo). **El monto es fijo en pesos**, con motivo.
- **El total puede ser 0**, para regalar un pedido; ese pedido se pasa a cobrado sin informar montos y cuenta como una venta de $0.
- Los clientes de delivery van **aparte** de los mayoristas y se **autocompletan** al escribir un DNI conocido.
- **Cada pedido guarda su propia dirección**, porque puede variar.
- Se puede **editar** un pedido no cobrado, **corregir el cobro** y **eliminar con motivo**.
- La **fecha de entrega** la carga él y es **libre** (pasada o futura).
- El pedido tiene un campo de **observaciones** opcional.
- Estados recibido, entregado y cobrado.
- **El cobro puede ser en efectivo, por transferencia o una combinación de ambas**, y pasa a la caja.
- **Los precios de los potes no tienen vigencia por fecha:** cada pedido guarda los que regían al cargarlo.
- **La venta cuenta el día del cobro**, no el de la entrega.
- El resumen informa **cuánto se descontó y cuánto se cargó** en el período.
- **El delivery no tiene gastos propios** y para su utilidad **alcanza con sus ventas netas** de descuentos y cargos. La utilidad por separado se ve en una tabla **por unidad de negocio** del resumen (mayorista, minorista, delivery).

**Supuestos sin confirmar:** ninguno.

**Preguntas abiertas:** ninguna.
