# Verificación del menú del panel contra el spec

Se recorrieron los criterios de la sección 4 de [spec-panel-menu.md](spec-panel-menu.md). Estado al momento de la verificación: **344 tests de Node (`npm test`) y 229 de pytest (más 2 `xfail` ajenos), todos pasan**. El servidor y la API no se modificaron (RP-10): lo confirma que los 229 tests de `tests-api/` no cambiaron.

**Resultado: los criterios se cumplen.** Las operaciones se probaron en el navegador sobre una **copia** de la base con los datos de ejemplo, para no tocar la base en uso.

| Criterio | Estado | Cómo se comprobó |
|---|---|---|
| `/admin` abre en Inicio, con las tres tarjetas y el menú de 7 secciones | ✔ | Navegador; `test/menu.test.js` (secciones y orden) |
| Cada opción muestra lo indicado | ✔ | Navegador: se recorrieron las 7 y se comprobó qué bloques quedan visibles; `menu.test.js` comprueba que los bloques existen |
| Las cifras de Inicio son iguales a las del Resumen general para el mismo período | ✔ | Navegador: mes y día contra `/caja/resumen` (mayorista, delivery, ventas, gastos, utilidad y días sin cierre); `test/inicio-calculo.test.js` (las tres unidades suman las ventas totales) |
| Alta de pedido: mismo precio, descuento y fecha que si lo cargara el cliente | ✔ | Usa el mismo `POST /api/pedidos`; `test/pedido-alta.test.js` (mismos campos y misma operación; dos pedidos iguales dan el mismo resultado) |
| Datos inválidos: mismos errores que el formulario del cliente, no guarda | ✔ | Navegador: los cuatro mensajes del servidor |
| Alta correcta: aparece en el listado, se actualiza el resumen y se envía la notificación | ✔ | Navegador: el pedido #10 apareció, el contador pasó de 9 a 10 y el aviso se generó (sin servicio de mail configurado, el mail quedó guardado en `data/outbox`) |
| El Resumen general es idéntico al de hoy | ✔ | Es la misma vista de la caja, sin cambios de código; el resumen se cargó con su cuenta completa |
| Cierre y gasto: cargar, corregir y eliminar funciona como antes | ✔ | Navegador, en Gestión carros y Gastos generales: se creó, corrigió y eliminó un gasto y un cierre; el cierre mostró esperado y diferencia correctos |
| Pedido mayorista: cobrar (combinado con el resto autocompletado), corregir y eliminar | ✔ | Navegador: cobrado $27.000 + $81.000; corregido a transferencia, con "corregido" registrado |
| Delivery: cobrar y corregir el cobro | ✔ | Navegador: cobrado en efectivo y corregido a transferencia |
| Recargar en `/admin#delivery` vuelve a Gestión delivery | ✔ | Navegador; `menu.test.js` (`seccionDeHash`) |
| Celular: menú y secciones sin scroll horizontal de la página | ✔ | Probado con un ancho de 390 px: ninguna sección desborda. En celular el menú ocupa 3 filas (botones más compactos) |
| `/admin` y la API sin credenciales dan 401 | ✔ | Sin cambios; `tests-api/test_seguridad_y_docs.py` |

## Notas

- **Plan:** los resúmenes de cada gestión (P3, P5, P6) y la pantalla de Inicio (P8) se hicieron juntos con un componente común (`public/static/inicio.js`), y se commitearon así.
- **Datos de prueba:** al probar el alta quedó en la base de ejemplo el cliente "Prueba Panel" (DNI 99887766), porque el panel no permite borrar clientes; el pedido sí se eliminó.
- **Celular:** la lista de pedidos mayoristas todavía es una tabla ancha con desplazamiento horizontal **dentro de la tabla** (la página no se desborda). Es lo mismo que antes de este cambio; convertirla en tarjetas, como las de delivery y caja, sería un trabajo aparte.
- **Pendiente:** probar con la propietaria en su celular.
