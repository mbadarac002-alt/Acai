# Plan de implementación · Módulo de delivery

> **Estado: TERMINADO (2026-11-19).** Las tareas D1 a D12 están hechas; la verificación contra la sección 10.7 de [spec.md](spec.md) está en [verificacion-delivery.md](verificacion-delivery.md).

Metodología: Specification Driven Development, igual que la caja ([plan.md](plan.md)). Cada tarea sigue el mismo ciclo: **primero el test** que expresa el criterio de aceptación (viéndolo fallar), **después el código**, y se corren todos los tests (`npm test`) antes de pasar a la siguiente. Un commit por tarea terminada. No se hace push ni merge sin que el propietario del repositorio lo pida.

## Decisiones de estructura

1. **Archivos nuevos**, para no engordar lo que ya existe:
   - `src/delivery-reglas.js`: reglas puras (subtotal, ajuste, total, reparto del cobro, validaciones).
   - `src/delivery.js`: rutas y acceso a datos.
   - `public/static/delivery-calculo.js`: total en vivo de la pantalla, comprobado contra el del servidor (como `caja-calculo.js`).
   - `public/static/delivery.js`: la pestaña Delivery.
2. **Helpers de pantalla compartidos (decidido).** Hoy `mensaje` y `pedirMotivo` viven dentro de `caja.js`, y el diálogo de cobro (`pedirFormaDePago`) está dentro de `admin.html` y atado al pedido mayorista. Se extraen a `public/static/panel-comun.js` para tener una sola versión, **cuidando que el cobro de los pedidos mayoristas no cambie**:
   - `mensaje` y `pedirMotivo` se mueven tal cual (D8).
   - El diálogo de cobro se **generaliza** (título, total y pago previo) y `pedirFormaDePago(pedido, corregir)` **queda como un adaptador sin cambios** para los lugares que ya la llaman (D9).
   - La cuenta del reparto del cobro (suma exacta en centavos, completar el otro monto) pasa a ser una **función pura con tests**, algo que hoy no existe.
   - Cada extracción va en **su propio commit**, para poder revertirla sola (ver el plan B).
3. **Tablas propias**, sin reutilizar `pedidos` ni `clientes` (estados, productos y reglas distintos).

## Qué toca de lo ya implementado

| Lugar | Qué cambia | Riesgo |
|---|---|---|
| `src/db.js` | Tablas nuevas y dos claves en `DEFAULTS` / `getConfig` (`setConfig` solo guarda las claves de `DEFAULTS`) | Bajo: solo agrega |
| `src/server.js` | `GET`/`PUT /api/admin/config` con los dos precios de pote | Bajo: son opcionales |
| `src/caja.js` | `resumenDePeriodo` suma el bloque `delivery` y las ventas totales | **Medio:** es lo ya verificado de la caja. Si no hay delivery, el resultado tiene que ser idéntico al de hoy |
| `public/admin.html` | Pestaña nueva, campos de configuración, el cambio de pestañas y el diálogo de cobro (`pedirFormaDePago`), que pasa a apoyarse en `panel-comun.js` | **Medio-alto:** el cambio de pestañas ya falló una vez al sumar botones (los botones nuevos deben llevar `data-tab`), y el cobro de los mayoristas no tiene prueba automática de pantalla: se verifica a mano y hay plan B |
| `public/static/caja.js` | Resumen: línea de delivery y tabla por unidad de negocio; `mensaje` y `pedirMotivo` pasan a `panel-comun.js` | Medio |

**No se toca:** las tablas de pedidos mayoristas, clientes, cierres, gastos ni precios del bowl.

## Fase A · Base

| # | Tarea | Terminada cuando |
|---|---|---|
| D1 | Tablas `clientes_delivery` y `pedidos_delivery` (con sus restricciones: al menos un pote, ajuste coherente, total ≥ 0, estados, y pago que suma el total si está cobrado) y las claves `precio_pote_medio` y `precio_pote_kilo` en `config` (valor 0 = sin configurar) | Una base anterior arranca sin perder pedidos, clientes, caja ni configuración, y las restricciones rechazan datos inválidos |
| D2 | Funciones puras: subtotal, ajuste (descuento o cargo), total, validación del ajuste, reparto del cobro (suma el total), validación de datos del pedido | Tests unitarios con los números del spec (por ejemplo, 2 × 6.000 + 11.000 = 23.000; descuento de 3.000 → 20.000; cargo de 2.000 → 25.000; descuento igual al subtotal → 0; descuento mayor → error) |
| D3 | Precios de los potes en la configuración: `GET`/`PUT /api/admin/config` (opcionales e independientes) y sus dos campos en el panel de Configuración | Se guardan y se leen; un precio ≤ 0 da 400; un `PUT` sin precios no los toca y el panel actual sigue funcionando |

## Fase B · Pedidos

| # | Tarea | Terminada cuando |
|---|---|---|
| D4 | Alta y listado (`POST` y `GET /api/admin/delivery/pedidos`) y autocompletar (`GET /api/admin/delivery/clientes/:dni`) | Se cumplen los criterios de 10.7: total calculado, precios guardados, 409 si falta el precio del pote pedido, 400 por datos inválidos, cliente nuevo o actualizado, dirección propia por pedido, filtros |
| D5 | Editar (`PUT`) y eliminar (`DELETE` con motivo) | Se recalcula el total con los precios del pedido y su ajuste; un pedido cobrado no se edita (409); el borrado exige motivo y el pedido solo se ve con el filtro `eliminados` |
| D6 | Cambio de estado con cobro (`PATCH` con `pago_efectivo` y `pago_transferencia`) y corrección del cobro (`PATCH …/cobro`) | Contado, transferencia o combinación que suma el total; 400 si no suma; `cobrado` es final (409); pedido de total 0 se cobra sin montos; corregir el cobro mantiene la fecha |

## Fase C · Integración con la caja

| # | Tarea | Terminada cuando |
|---|---|---|
| D7 | Resumen de caja: bloque `delivery` (efectivo, transferencia, total, pedidos, descuentos, cargos) y ventas totales con delivery | El ejemplo del spec da 5.000 + 12.000 + 23.000 − 2.000 − 4.000 = 34.000; la suma de los períodos agrupados es igual al total; **sin delivery, todos los resultados son idénticos a los de hoy** (los tests de caja siguen en verde sin tocarlos) |

### D7b · Documentación interactiva de la API (agregada durante el desarrollo)

| # | Tarea | Terminada cuando |
|---|---|---|
| D7b | Página `/api-docs` con Swagger UI (solo para el propietario) y archivo OpenAPI (`src/openapi.js`) con configuración, puntos de venta, caja y delivery | Cada operación se puede probar con "Try it out" y sus ejemplos precargados; un test comprueba que la documentación coincide con las rutas reales y que sus ejemplos funcionan contra el servidor |

**Punto de control:** antes de tocar la pantalla, se muestra el backend funcionando con datos de ejemplo (como se hizo con la caja) para que el propietario valide los números.

## Fase D · Panel

| # | Tarea | Terminada cuando |
|---|---|---|
| D8 | **Primero, en un commit aparte:** mover `mensaje` y `pedirMotivo` de `caja.js` a `panel-comun.js`. **Después:** pestaña Delivery, parte 1: formulario de alta con autocompletado por DNI, ajuste opcional y **total en vivo** (módulo `delivery-calculo.js` comprobado contra el del servidor) | La caja sigue igual (alta, corrección y eliminación con motivo, comprobado en el navegador); se carga un pedido de delivery desde el navegador; el total en vivo coincide con el del servidor; avisa si un descuento supera el subtotal; se ve bien en celular |
| D9 | **Primero, en un commit aparte:** generalizar el diálogo de cobro en `panel-comun.js`, con la cuenta del reparto como función pura con tests, y dejar `pedirFormaDePago(pedido, corregir)` como adaptador sin cambios. **Después:** pestaña Delivery, parte 2: listado con filtros, resumen de lo filtrado, cambio de estado con el diálogo de cobro (contado, transferencia, combinación), editar, corregir cobro y eliminar con motivo | **Cobrar un pedido mayorista, corregir ese cobro y verlo en la lista funcionan exactamente igual que antes** (comprobado en el navegador); se hace el recorrido completo del delivery desde el navegador |
| D10 | Resumen de caja en pantalla: línea de ventas de delivery (con descuentos y cargos) y tabla **por unidad de negocio** | Los números de la pantalla coinciden con los de la API; la suma de las utilidades por unidad es igual a la utilidad relativa total |

## Fase E · Cierre

| # | Tarea | Terminada cuando |
|---|---|---|
| D11 | Verificación contra el spec | Se recorren los criterios de 10.7 uno por uno (informe `verificacion-delivery.md`), incluida una prueba sobre una copia de la base real y la comprobación de que la caja sigue igual |
| D12 | Documentación | `spec.md` pasa a "implementado" (secciones 3, 5 y 10), el README describe el delivery y este plan queda como terminado |

## Plan B para el diálogo de cobro

Si al terminar D9 el cobro de los pedidos mayoristas se comporta distinto de antes, se **revierte solo el commit de la generalización** (por eso va aparte) y el delivery usa su propio diálogo, duplicando esa parte. Se pierde la unificación, pero no se arriesga el cobro real.

## Orden y dependencias

```
D1 ─┬─ D2 ─┬─ D4 ─ D5 ─ D6 ─ D7 ─[punto de control]─ D8 ─ D9 ─ D10 ─ D11 ─ D12
    └─ D3 ─┘
```

- **D1, D2 y D3** no dependen de nada y se pueden hacer en ese orden.
- **D7 necesita D6:** sin pedidos cobrados no hay ventas para sumar.
- **D8 a D10** necesitan que el backend esté completo y validado.
- Si hubiera que parar a mitad, lo más seguro es hacerlo después de **D7**: el backend queda completo y la caja ya suma el delivery.

## Pruebas que se agregan (previstas)

| Archivo | Cubre |
|---|---|
| `test/delivery-reglas.test.js` | reglas puras de D2 |
| `test/delivery-db.test.js` | esquema y restricciones (D1) |
| `test/delivery-precios.test.js` | precios de los potes (D3) |
| `test/delivery-pedidos.test.js` | alta, listado y autocompletado (D4) |
| `test/delivery-edicion.test.js` | editar y eliminar (D5) |
| `test/delivery-cobro.test.js` | estados y cobro (D6) |
| `test/delivery-resumen.test.js` | integración con el resumen de caja (D7) |
| `test/delivery-calculo-ui.test.js` | total en vivo igual al del servidor, y sintaxis de los JavaScript nuevos (D8 a D10) |
| `test/panel-comun.test.js` | reparto del cobro (suma exacta en centavos, completar el otro monto) y sintaxis de `panel-comun.js` (D9) |
| `test/delivery-criterios.test.js` | criterios sin cobertura directa y base anterior (D11) |

## Lo que se verifica a mano (no automatizado)

La pantalla se prueba en el navegador, como se hizo con la caja: alta con autocompletado, ajuste y total en vivo, cambio de estado y cobro combinado, editar, corregir cobro, eliminar con motivo, resumen con delivery y tabla por unidad, y la maqueta en celular, tablet y PC. Además, una vez terminado, conviene una prueba con el propietario desde su celular.

Como se tocan pantallas que ya funcionan, se repite a mano la comprobación de **cobrar un pedido mayorista, corregir ese cobro, y crear, corregir y eliminar un cierre y un gasto de la caja** después de cada extracción (D8 y D9).
