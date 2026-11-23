# Spec · Reorganización del panel del propietario (menú por secciones)

> **Estado: IMPLEMENTADO (2026-11-22).** Pedido por la propietaria; los puntos que eran propuesta fueron confirmados (ver [verificacion-panel-menu.md](verificacion-panel-menu.md)). Metodología: Specification Driven Development (spec → plan en [plan-panel-menu.md](plan-panel-menu.md) → código con el test primero, tarea por tarea).

## 1. Objetivo y alcance

Hoy `/admin` abre en el filtro de pedidos y tiene pestañas planas (Pedidos, Clientes, Delivery, Caja, Configuración). La propietaria pidió que **abra en una página general del negocio** y que el menú esté organizado **por unidad de negocio**.

**Es un reordenamiento de cómo se ve la información: el contenido, las reglas y los cálculos no cambian.** La única función nueva es el **alta de pedidos mayoristas desde el panel**.

**Fuera de alcance:** cambios en las reglas de caja, delivery o pedidos; nuevas métricas más allá de reutilizar el resumen existente; cambios en la página pública de pedidos.

## 2. Menú

| # | Sección | Contenido |
|---|---|---|
| 1 | **Inicio** (pantalla de entrada) | Un resumen corto de cada unidad: Pedidos (mayorista), Delivery y Carros |
| 2 | **Gestión pedidos** | Resumen de pedidos, filtro y listado de pedidos, **alta de pedido**, y la lista de **Clientes** |
| 3 | **Gestión delivery** | Resumen de delivery y carga/listado de pedidos de delivery, tal como está hoy |
| 4 | **Gestión carros** | Resumen de carros y el **cierre diario** (carga y cierres cargados). Sin el resumen general |
| 5 | **Gastos generales** | Carga y listado de gastos generales (hoy en Caja) |
| 6 | **Resumen general** | El resumen que hoy está en Caja, completo (la cuenta, por unidad, por punto de venta, avisos) |
| 7 | **Configuración** | Como está hoy |

"Carros" son los **puntos de venta minoristas** (la unidad "minorista" de la caja).

## 3. Reglas

- **RP-1 Entrada:** al abrir `/admin` se muestra **Inicio**, no el filtro de pedidos.
- **RP-2 Mismo contenido:** cada pantalla existente se mueve completa a su sección, con las mismas reglas, validaciones y mensajes. El Resumen general es idéntico al actual.
- **RP-3 Inicio:** tres tarjetas, una por unidad, con cifras del **período elegido** (Hoy, Esta semana, Este mes; por defecto **Este mes**) (propuesto):
  - **Pedidos:** pedidos cobrados del período (cantidad y total) y pedidos pendientes por estado.
  - **Delivery:** pedidos cobrados (cantidad, efectivo, transferencia, total).
  - **Carros:** ventas, gastos y utilidad de los puntos de venta, y los días sin cierre.
  Cada tarjeta lleva un acceso a su sección de gestión. Las cifras salen del mismo resumen de la caja, así que **coinciden** con las del Resumen general.
- **RP-4 Resumen dentro de cada gestión:** la parte superior de cada sección de gestión muestra el resumen de su unidad, con el mismo período (propuesto).
- **RP-5 Alta de pedido mayorista:** formulario en Gestión pedidos con los **mismos campos y reglas que el del cliente** (nombre, DNI, dirección, teléfono, cantidad, comentarios; precio y descuento por acumulado del mes; fecha de entrega según la hora de corte). Usa la **misma operación del servidor** (`POST /api/pedidos`), de modo que un pedido cargado por la propietaria y uno de un cliente dan siempre el mismo resultado.
- **RP-6 Notificación:** por ahora el alta desde el panel **avisa igual** al propietario (mail o Telegram, según la configuración), como un pedido de cliente. (confirmado 2026-11-22)
- **RP-7 Autocompletar:** al escribir un DNI conocido se completan los datos del cliente (propuesto).
- **RP-8 Navegación:** la sección activa se refleja en la dirección (`/admin#delivery`), para que recargar la página o volver con el botón del navegador no lleve siempre a Inicio. En celular el menú es usable con el dedo (propuesto).
- **RP-9 Atajos existentes:** el enlace "ir a Configuración" de los avisos y los avisos de días sin cierre siguen funcionando hacia la sección nueva.
- **RP-10 Sin cambios en la API:** no se agregan ni modifican endpoints (el alta usa el existente).

## 4. Criterios de aceptación

- **Dado** que se abre `/admin`, **entonces** se ve Inicio con las tres tarjetas y el menú de 7 secciones, y no el filtro de pedidos.
- **Dado** cada opción del menú, **entonces** muestra exactamente lo indicado en la tabla del punto 2.
- **Dado** un período en Inicio, **entonces** las cifras de cada tarjeta son iguales a las del Resumen general para ese período.
- **Dado** un pedido cargado desde el panel con un DNI que ya tiene baldes en el mes, **entonces** recibe el mismo precio, descuento y fecha de entrega que si lo hubiera cargado el cliente.
- **Dado** datos inválidos en el alta, **entonces** muestra los mismos errores que el formulario del cliente y no guarda nada.
- **Dado** un alta correcta, **entonces** el pedido aparece en el listado, el resumen de pedidos se actualiza y se envía la notificación configurada.
- **Dado** el Resumen general, **entonces** es idéntico al de hoy (mismos números, filtros y agrupaciones).
- **Dado** un cierre o gasto cargado, corregido o eliminado desde su nueva sección, **entonces** funciona como antes.
- **Dado** un pedido mayorista o de delivery cobrado, corregido o eliminado, **entonces** funciona como antes.
- **Dado** que se recarga la página estando en `/admin#delivery`, **entonces** vuelve a Gestión delivery.
- **Dado** un celular, **entonces** el menú y cada sección se usan sin scroll horizontal.
- **Dado** una llamada a `/admin` o a la API sin credenciales, **entonces** 401, igual que hoy.

## 5. Preguntas abiertas (resueltas: las tres propuestas fueron confirmadas)

1. ¿Qué períodos le sirven en Inicio? Propongo Hoy, Esta semana y Este mes, con Este mes por defecto.
2. ¿El **resumen de carros** debe incluir por punto de venta (bowls, ventas, gastos, utilidad) y los avisos de días sin cierre? Propongo que sí.
3. ¿El **resumen de pedidos** debe mostrar cantidades por estado y lo cobrado? Propongo que sí (hoy el panel ya muestra totales por estado arriba).

## 6. Pruebas

La lógica pura nueva (armado de las cifras de las tarjetas a partir del resumen, período por defecto, navegación por dirección) va en un módulo con tests de Node, como `caja-calculo.js`. El alta usa el endpoint existente, ya cubierto por `test/api.test.js` y `tests-api/`; se agrega una prueba de que desde el panel da lo mismo que desde la página del cliente. La pantalla se verifica a mano en el navegador y en el celular, repitiendo las operaciones existentes (cobrar y corregir cobro mayorista, delivery, cierres y gastos) tras cada traslado.
