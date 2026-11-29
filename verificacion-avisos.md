# Verificación de los avisos de pedidos resilientes (INV-07)

Criterios de la sección 7 de [spec-avisos.md](spec-avisos.md). Estado al 2026-11-29: **525 tests de Node (`npm test`) y 251 de pytest (más 2 `xfail` ajenos), todos pasan.** La rama `feature/avisos-resilientes` **no está publicada**.

| Criterio | Estado | Cómo se comprobó |
|---|---|---|
| Con un servicio que no responde, `201` sin esperarlo y el pedido guardado | ✔ | `avisos-pedidos` |
| Dos 503 y luego 200: 3 intentos, `enviado` | ✔ | `avisos` |
| Siempre falla: 4 intentos, esperas de 1, 2 y 4 s, `fallido` | ✔ | `avisos` |
| Un intento que supera el máximo se corta y se reintenta | ✔ | `avisos` (con un máximo reducido; se comprueba aparte que el valor por defecto es 3 s) |
| Un rechazo 403: un solo intento, `fallido` | ✔ | `avisos`, `avisos-pedidos` |
| Si falla el mail, Telegram se envía una sola vez | ✔ | `avisos`, `avisos-pedidos` |
| Un canal sin datos queda `no_configurado` | ✔ | `avisos`, `avisos-pedidos` |
| Un `pendiente` pasa a `interrumpido` al arrancar | ✔ | `avisos` (la función); la llamada al arrancar se revisó en el código |
| La consulta sin contraseña responde 401 | ✔ | `avisos-pedidos`, `tests-api/test_avisos.py` |

## Sin probar

- Con Resend y Telegram **reales** (todas las pruebas los simulan), incluida la clave de no repetición de Resend.
- La tarjeta **Últimos avisos** en un navegador (se probaron sus textos y la consulta).
- El envío por SMTP real.
