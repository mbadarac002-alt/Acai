# Protecciones de la aplicación publicada

Rama `feature/protecciones`, que sale de `master`.

1. **Pedidos:** `POST /api/pedidos` admite 10 pedidos por IP cada 10 minutos (`LIMITE_PEDIDOS`).
2. **Consulta por DNI:** `GET /api/mis-pedidos` admite 30 consultas por IP cada 10 minutos (`LIMITE_CONSULTAS`).
3. **Contraseña del panel:** tras 10 intentos fallidos desde una IP en 15 minutos (`LIMITE_CLAVE_FALLIDA`), esa IP se bloquea hasta que pasen, incluso con la clave correcta. Los ingresos correctos y los pedidos sin credenciales no cuentan.
4. **Cabeceras:** toda respuesta lleva `X-Content-Type-Options: nosniff` y `X-Frame-Options: DENY`.

Al superar un límite se responde `429` con `Retry-After` y un mensaje en `errores`. Un límite en `0` lo desactiva; un valor inválido usa el de fábrica.

**IP del visitante:** en Railway, la cabecera `X-Real-IP`; en otro servidor con un intermediario, la que indique `CABECERA_IP`; si no, la de la conexión. No se confía en cabeceras por defecto.

Los contadores viven en memoria: se reinician al reiniciar el servidor.

**Fuera de alcance:** rechazar la contraseña `admin` (antes hay que confirmar la variable en Railway) y el cambio de datos de un cliente por DNI.
