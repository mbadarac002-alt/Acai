# Plan de implementación · Menú del panel por secciones

> **Estado: TERMINADO (2026-11-22).** Verificación en [verificacion-panel-menu.md](verificacion-panel-menu.md). Los resúmenes (P3, P5, P6) y la pantalla de Inicio (P8) se hicieron juntos, con un componente común (`inicio.js`).

Metodología: igual que la caja y el delivery: **primero el test** cuando hay lógica pura, **después el código**, `npm test` y `pytest` antes de pasar a la tarea siguiente, un commit por tarea. Sin push ni merge sin que se pida. Rama: `feature/panel-menu` (ya creada desde `master`, con el delivery integrado).

## Decisiones de estructura

1. **No se toca el servidor ni la API** (RP-10). Todo es de pantalla (`public/admin.html` y `public/static/`).
2. **Mover, no reescribir.** Las pantallas actuales se trasladan enteras a su sección nueva. Cada traslado va en **su propio commit**, para poder revertirlo solo. Después de cada uno se repiten a mano las operaciones existentes que toca.
3. **Un módulo de navegación** `public/static/menu.js` (secciones, sección activa en la dirección `#...`, vuelta al inicio) y un módulo de **Inicio y resúmenes** `public/static/inicio.js` para las tarjetas. La lógica pura (cifras a partir del resumen) en `public/static/inicio-calculo.js` (UMD, testeable en Node).
4. `admin.html` ya pesa más de 600 líneas: el alta de pedidos va en un archivo propio `public/static/pedido-alta.js`.
5. **Las cifras de Inicio y de los resúmenes salen de `/api/admin/caja/resumen`** y de los listados existentes: no se calcula nada nuevo en pantalla. Una prueba comprueba que coinciden con el Resumen general.

## Tareas

| # | Tarea | Resultado |
|---|---|---|
| P1 | Lógica pura de las tarjetas y de los períodos (Hoy, Semana, Mes) con sus tests, comparada con el resumen de la caja | `inicio-calculo.js` + `test/inicio-calculo.test.js` |
| P2 | **Esqueleto del menú:** las 7 secciones, navegación por dirección (`#delivery`), menú en celular. Las pantallas actuales se muestran sin cambios en sus lugares provisorios | El menú nuevo funciona y nada se rompe |
| P3 | **Gestión pedidos:** resumen, filtro y listado, y Clientes dentro de la sección | Mismo contenido que antes |
| P4 | **Alta de pedido mayorista** en Gestión pedidos (mismo formulario, `POST /api/pedidos`, autocompletar por DNI, aviso al propietario) | RP-5 a RP-7; prueba de igualdad con el cliente |
| P5 | **Gestión delivery:** resumen de delivery arriba; carga y listado como están | RP-4 |
| P6 | **Gestión carros** (resumen de carros y cierre diario) y **Gastos generales** como sección propia | Se separa la Caja actual |
| P7 | **Resumen general:** la vista de resumen de la caja, completa e idéntica | RP-2 |
| P8 | **Inicio:** tarjetas por unidad con selector de período y accesos a cada gestión; es la pantalla de entrada | RP-1, RP-3 |
| P9 | Retoques: atajos ("ir a Configuración", avisos de días sin cierre), títulos, maqueta en celular, tablet y PC | RP-8, RP-9 |
| P10 | Verificación contra los criterios del spec (informe `verificacion-panel-menu.md`), pytest y `npm test` | Informe |
| P11 | Documentación: README (cómo está organizado el panel) y spec/plan como terminados | Docs |

## Dependencias

```
P1 ─┐
P2 ─┴─ P3 ─ P4
     ├─ P5
     ├─ P6 ─ P7
     └────── P8 ─ P9 ─ P10 ─ P11
```

P8 necesita P1 (cifras) y los resúmenes de P3, P5 y P6. Se puede parar con seguridad después de **P7**: el menú está completo y solo falta la pantalla de Inicio.

## Lo que se verifica a mano

Se repite en cada traslado (P3, P5, P6, P7): **cobrar un pedido mayorista y corregir ese cobro, cobrar y corregir un delivery, crear, corregir y eliminar un cierre y un gasto**, y que los números del Resumen general no cambien. Además: alta de un pedido mayorista y comparación con uno del cliente, el menú y cada sección en el celular, y una prueba final con la propietaria.
