# Plan: avisos de pedidos resilientes (INV-07)

Spec: [spec-avisos.md](spec-avisos.md). Rama `feature/avisos-resilientes`. Test primero y un commit por tarea.

| # | Tarea | Reglas |
|---|---|---|
| R1 | `src/avisos.js`: envío con tiempo máximo y reintentos, tabla `avisos`, interrumpidos y borrado a 90 días (esperas simuladas) | 2–8, sección 3 |
| R2 | Enganche con el pedido: responder sin esperar; mail y Telegram informan el código de falla y aceptan el corte; clave de no repetición en Resend | 1, 9, 10 |
| R3 | `GET /api/admin/avisos`, Swagger y tarjeta **Últimos avisos** en Configuración | Sección 4 |
| R4 | Pruebas de caja negra, README e informe de verificación | Sección 7 |
