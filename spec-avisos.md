# Especificación: avisos de pedidos resilientes (INV-07)

> **Estado: implementado (2026-11-29) en la rama `feature/avisos-resilientes`, sin publicar.** Verificación en [verificacion-avisos.md](verificacion-avisos.md). Metodología: Specification Driven Development (spec → plan en [plan-avisos.md](plan-avisos.md) → test primero → código).

## 1. Objetivo

El aviso de un pedido nuevo (mail y Telegram) se envía **en segundo plano**, con reintentos. Un fallo o una demora del servicio externo **nunca** revierte ni frena el registro del pedido.

Sigue la regla INV-07 del curso, adaptada a este sistema:

| En el curso | En este sistema |
|---|---|
| Reserva o cancelación de un turno | Pedido mayorista nuevo desde la página pública (hoy el único hecho que avisa) |
| POST a `WEBHOOK_NOTIFY_URL` | Los canales elegidos en el panel: mail y Telegram |
| `BackgroundTasks` de FastAPI | Tarea asincrónica de Node, que arranca después de responder al cliente |
| Timeout de 3 s, hasta 3 reintentos con esperas de 1, 2 y 4 s | Igual |

## 2. Reglas

1. El pedido se guarda y se responde `201` **sin esperar** ningún envío.
2. Cada canal es independiente: uno no espera al otro y sus reintentos no repiten el que ya salió.
3. Cada intento tiene un máximo de **3 segundos**.
4. Son **hasta 4 intentos**: el primero y 3 reintentos, tras esperar **1, 2 y 4 segundos**.
5. **Se reintenta** ante error de red, tiempo agotado o error del servicio (HTTP 500 o mayor).
6. **No se reintenta** ante un rechazo (HTTP menor a 500: clave inválida, destinatario inválido, bot sin iniciar): repetirlo da el mismo resultado.
7. Por SMTP (si se usara en lugar de Resend) un rechazo definitivo (código 500 o mayor) no se reintenta; las demás fallas sí.
8. Cada intento se anota en los registros del servidor, sin claves ni datos del cliente.
9. El destinatario y el texto del aviso se fijan al crear el pedido.
10. Los reintentos valen solo para los avisos de pedidos. Las respuestas del asistente no cambian.

## 3. Resultado guardado

Tabla `avisos`: **un** registro por pedido y canal.

| Campo | Contenido |
|---|---|
| `id` | número correlativo |
| `momento` | fecha y hora de creación |
| `pedido_id` | pedido que originó el aviso |
| `canal` | `mail` o `telegram` |
| `estado` | `pendiente`, `enviado`, `fallido`, `no_configurado` o `interrumpido` |
| `intentos` | cantidad de intentos hechos |
| `motivo` | código corto de la última falla (`tiempo_agotado`, `red`, `http_503`…); vacío si salió bien |

- No guarda destinatario, texto, claves ni datos del cliente.
- `no_configurado`: falta el email, el ID de chat o el token.
- Al arrancar, los `pendiente` que quedaron de antes pasan a `interrumpido` (no se reenvían).
- Los registros de más de **90 días** se borran.
- Si no se puede guardar el registro, el aviso se envía igual.

## 4. Panel

- `GET /api/admin/avisos`: los últimos 20, nuevos primero, solo con el acceso del panel.
- En **Configuración**, debajo de las notificaciones: tarjeta **Últimos avisos** (fecha, pedido, canal, estado e intentos) con botón **Actualizar**.

## 5. Límites

- Los reintentos cubren cortes **breves** (menos de medio minuto en total). Si el servicio sigue caído, el aviso queda `fallido`; el pedido está en el panel.
- Si el servidor se reinicia durante los reintentos, ese aviso no se envía.
- Si se agota el tiempo cuando el servicio ya había recibido el mensaje, puede llegar **repetido**. En el mail por Resend se evita con una clave de no repetición; en Telegram no se puede.

## 6. Fuera de alcance

Cola persistente con reenvío posterior, botón para reenviar, avisos nuevos (cancelaciones, delivery) y webhook externo genérico.

## 7. Criterios de aceptación

- **Dado** un servicio que no responde, **cuando** se carga un pedido, **entonces** se responde `201` sin esperarlo y el pedido queda guardado.
- **Dado** dos respuestas 503 y luego 200, **entonces** hay exactamente 3 intentos, el aviso queda `enviado` y el pedido sigue guardado.
- **Dado** un servicio que siempre falla, **entonces** hay 4 intentos, con esperas de 1, 2 y 4 s, y queda `fallido`.
- **Dado** un intento que supera 3 s, **entonces** se corta y se reintenta.
- **Dado** un rechazo 403, **entonces** hay un solo intento y queda `fallido`.
- **Dado** que falla el mail y Telegram funciona, **entonces** Telegram se envía una sola vez.
- **Dado** un canal sin datos, **entonces** queda `no_configurado`.
- **Dado** un aviso `pendiente`, **cuando** arranca el servidor, **entonces** pasa a `interrumpido`.
- **Dado** una consulta de avisos sin contraseña, **entonces** responde 401.

Las pruebas no usan la red: los servicios externos y las esperas se simulan.
