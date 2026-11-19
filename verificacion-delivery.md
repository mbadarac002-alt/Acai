# Verificación del módulo de delivery contra el spec

Se recorrieron los criterios de aceptación de la sección 10.7 de [spec.md](spec.md). Estado al momento de la verificación: **331 tests de Node (`npm test`) y 229 de pytest (`pytest`, más 2 `xfail` ajenos al delivery), todos pasan**.

**Resultado: los criterios se cumplen.** Uno no tenía prueba directa (un pedido con ajuste conserva subtotal, ajuste y total al cambiar los precios) y se agregó en `test/delivery-criterios.test.js`; el comportamiento ya era correcto.

## Criterios y pruebas

| Grupo | Criterios | Estado | Dónde se comprueba |
|---|---|---|---|
| Configuración de precios | guardar y leer, ≤ 0 da 400, opcional, `null` sin configurar, 409 al cargar sin precios | ✔ | `delivery-precios`, `delivery-pedidos` ("sin precios…") |
| Alta (RD-1 a RD-3) | 2×6.000 + 11.000 = 23.000; un solo tipo; solo precio de 1 kilo; precios conservados; cantidades inválidas; DNI/nombre/teléfono/fecha; fecha pasada o futura; cliente nuevo y existente; dirección propia de cada pedido; autocompletar (404 si no existe); no se mezcla con mayoristas; el `total` enviado se ignora | ✔ | `delivery-pedidos`, `delivery-db` |
| Ajuste (RD-2) | descuento 3.000 → 20.000; cargo 2.000 → 25.000; sin ajuste; ajustes inválidos; descuento mayor al subtotal (400) o igual (total 0) | ✔ | `delivery-pedidos`, `delivery-reglas`, `delivery-db` |
| Ajuste y cambio de precios | el pedido conserva subtotal, ajuste y total | ✔ (prueba agregada) | `delivery-criterios` |
| Estados y cobro (RD-4, RD-5) | recibido ⇄ entregado; cobrar en efectivo, transferencia o combinado, desde recibido o entregado; montos inválidos (400); total 0 sin montos; cobrado final (409); corregir cobro conserva `fecha_cobro`; corregir uno no cobrado o de total 0 (409) | ✔ | `delivery-cobro` |
| Edición y borrado (RD-6) | recalcular con los precios del pedido y su ajuste; quitar/cambiar ajuste; cobrado no se edita (409); eliminar con motivo (400 sin él); 404 en inexistente o eliminado | ✔ | `delivery-edicion` |
| Integración con la caja (RD-7) | ejemplos de efectivo, combinado, descuento, cargo y regalo; cuenta el día del cobro; cobro corregido mueve el monto; recibidos, entregados y eliminados no suman; ventas totales 40.000 / utilidad 38.000 / resultado 34.000; utilidades por unidad suman la total; agrupar por día, semana y mes; rango sin delivery = ceros | ✔ | `delivery-resumen` |
| Seguridad y datos existentes | `/api/admin/delivery/*` sin credenciales da 401; una base anterior arranca sin cambiar nada | ✔ | `delivery-*` ("requiere autenticación"), `delivery-db` ("una base anterior al delivery…") |

## Pruebas adicionales

- **Caja sin cambios:** `delivery-criterios` carga y cobra un pedido de delivery y comprueba que mayorista, minorista y gastos del resumen quedan idénticos; solo cambian las ventas totales y el resultado, en el monto del pedido.
- **Copia de la base real:** se copió la base de antes de cargar los datos de ejemplo (4 pedidos mayoristas, sin cierres), se abrió con el código nuevo y se comprobó que arranca, que el delivery da todo cero, que al cargar precios y cobrar un pedido de $17.000 el resto del resumen no cambia y que `ventas_totales` y `resultado` suben exactamente $17.000. Esa base no tenía cierres de caja, así que la parte de caja se respalda con las pruebas automáticas de arriba.
- **API de punta a punta:** `tests-api/` (pytest) recorre los endpoints de delivery como caja negra.
- **Pantalla:** el total en vivo se compara con el del servidor en 300 combinaciones (`delivery-calculo-ui`), y el reparto del cobro tiene pruebas propias (`panel-comun`). La pestaña Delivery y el resumen por unidad se probaron a mano en el navegador; el cobro mayorista, su corrección y los cierres y gastos de caja se repitieron a mano tras extraer los componentes compartidos.

## Pendiente

- Prueba con la propietaria en su celular (la maqueta móvil de Delivery todavía no tiene comentarios).
- Conocido y fuera del delivery: el servidor acepta fechas imposibles (p. ej. 30/02) en `/api/mis-pedidos` y en filtros de pedidos; documentado como `xfail` en `tests-api/`.
