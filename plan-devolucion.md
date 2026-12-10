# Plan: devolución de mercadería en Chapadmalal

Especificación: [spec-devolucion.md](spec-devolucion.md). Test primero, un commit por tarea.

| Tarea | Qué | Archivos |
|---|---|---|
| D1 | Cálculo: la devolución en efectivo suma a la caja; utilidades; resultado | `src/caja-reglas.js`, `public/static/caja-calculo.js` |
| D2 | Base (columnas nuevas con valor por defecto), validación, API y resumen | `src/db.js`, `src/caja.js` |
| D3 | Panel: formulario, listado, resumen e inicio | `public/admin.html`, `public/static/caja.js`, `inicio*.js` |
| D4 | Asistente (solo lectura), documentación de la API y verificación | `src/ia/`, `src/openapi.js`, `README.md` |

**Datos reales:** las columnas se agregan sin tocar las filas existentes. Si hubiera que volver a la versión anterior, el código viejo sigue funcionando con la base nueva.
