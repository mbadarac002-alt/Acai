# Verificación: devolución de mercadería en Chapadmalal

Especificación: [spec-devolucion.md](spec-devolucion.md). Rama `feature/devolucion-chapadmalal` (2026-12-04), **sin publicar**.

## Criterios de aceptación

| Criterio | Resultado | Dónde se prueba |
|---|---|---|
| Ejemplo: esperado $90.000, ventas $100.000, utilidades $90.000 y $110.000, diferencia 0 | Cumple | `test/devolucion-api.test.js`, `tests-api/test_devolucion.py` y en el navegador |
| Por transferencia: esperado $70.000, utilidad relativa $110.000 | Cumple | `test/devolucion-api.test.js` |
| Monto sin medio o sin motivo: no se guarda y se explica | Cumple | ídem |
| Miramar o día no trabajado: se rechaza | Cumple | ídem y en el navegador (Miramar) |
| Cierres anteriores: sus cifras no varían | Cumple | `test/devolucion-api.test.js` (base sin las columnas nuevas) |

En un navegador (Edge sin ventana, base de prueba) se comprobó: los campos aparecen solo en Chapadmalal, la cuenta del día, el guardado, el listado, la corrección y el resumen, sin errores de JavaScript.

## Cambios en pruebas anteriores

Dos pruebas comparaban listas exactas de campos y se les sumaron los nuevos (`utilidadRelativa` y `utilidad_antes_devoluciones`); las cifras que verifican no cambiaron.

## Sin probar

- El asistente con la IA real (no puede cargar la devolución; solo la informa).
- La actualización sobre la base de producción: **descargar una copia de seguridad antes de publicar**.

## Plantilla del vendedor y asistente (2026-12-05, rama `feature/devolucion-telegram`)

| Criterio | Resultado | Dónde se prueba |
|---|---|---|
| La propuesta muestra la devolución y las dos utilidades, y se guarda al confirmar | Cumple | `test/devolucion-telegram.test.js` (sin IA real) |
| Monto sin medio de pago, o en otro carro: se explica | Cumple | ídem |
| La plantilla tiene el renglón de la devolución | Cumple | `test/telegram-webhook.test.js` |
| La IA real lee bien el mensaje pegado | **Sin probar** | caso nuevo en `evaluacion/evaluar.js` (usa la clave de la propietaria) |
