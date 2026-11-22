# Plan de implementación · Asistentes de IA

> **Estado: PROVISORIO.** Depende de que se aprueben [spec-agente-mayoristas.md](spec-agente-mayoristas.md) y [spec-agente-propietaria.md](spec-agente-propietaria.md) (borradores con preguntas abiertas). Nada de este plan está implementado.

Metodología: igual que la caja y el delivery: **primero el test** (viéndolo fallar), **después el código**, `npm test` y `pytest` antes de pasar a la tarea siguiente, un commit por tarea. Sin push ni merge sin que se pida. **Prerrequisito:** la prueba con la propietaria, el merge de `feature/delivery` a `master` y una rama nueva `feature/agentes` desde ahí.

## Decisiones de estructura

1. **Un módulo común** `src/ia/cliente.js` que envuelve la API de Claude (modelo por variable de entorno, tiempo máximo, errores). Los tests lo reemplazan por un **modelo simulado**: ninguna prueba automática llama a la IA real.
2. **Dos agentes separados**, con código y permisos separados: `src/ia/mayoristas.js` y `src/ia/propietaria.js`.
3. **El agente de la propietaria solo usa funciones internas que llaman a las mismas reglas que la API del panel**, nunca a la base directamente.
4. Orden: primero el de mayoristas (más simple, sin herramientas), después el de la propietaria: solo lectura, luego cargas.

## Etapa A · Base común

| # | Tarea | Resultado |
|---|---|---|
| A1 | Cliente de IA, modelo simulado y variables de entorno | Se puede pedir una respuesta, y los tests usan el simulado |
| A2 | Control de uso: límites por IP y ventana, y tope mensual (tabla de uso) | 429 / 503 según los criterios |
| A3 | Conjunto de preguntas de evaluación (`evaluacion/`) y script para correrlo contra el modelo real | Se mide la calidad antes de publicar |

## Etapa B · Asistente de mayoristas

| # | Tarea | Resultado |
|---|---|---|
| B1 | Material `conocimiento/mayoristas.md` y armado del prompt (incluye precio vigente) | Respuestas basadas en el material |
| B2 | `POST /api/asistente` con validaciones, límites y sin datos personales | Criterios de API del spec |
| B3 | Pruebas de inyección y de "no sé" con el simulado, y evaluación real | Se revisa a mano |
| B4 | Chat en la página de pedidos (botón de ayuda, móvil) | Se prueba en navegador y celular |
| B5 | `GET /api/admin/asistente/uso`, Swagger, pytest, verificación y docs | Informe `verificacion-agente-mayoristas.md` |

## Etapa C · Backend para el asistente de la propietaria

| # | Tarea | Resultado |
|---|---|---|
| C1 | Modo **simular** en cierres, gastos y pedidos de delivery (valida y calcula sin guardar) | RA-1 |
| C2 | Tablas de **propuestas** (id, vencimiento, estado) y de **actividad** (canal, acción, resultado) | RA-2, RA-6 |
| C3 | Confirmar y cancelar propuesta (una sola vez, 409 si se repite) | P1, RA-2 |

## Etapa D · Asistente de la propietaria

| # | Tarea | Resultado |
|---|---|---|
| D1 | Herramientas de **lectura** (resumen, cierres, gastos, pedidos) | Consultas por lenguaje natural |
| D2 | Herramientas de **carga** que solo crean propuestas | Nada se guarda sin confirmar |
| D3 | Pestaña **Asistente** del panel (chat, propuestas con Confirmar/Cancelar, registro de actividad) | Canal 1 |
| D4 | **Telegram**: webhook, identidad por `telegram_chat_id`, botones de confirmación | Canal 2 |
| D5 | **Foto de cierre**: lectura, propuesta con lo leído y control con la cuenta de caja | RA-4 |
| D6 | Pruebas de seguridad (confirmación falsa, inyección por comentarios, chat ajeno) y evaluación | Criterios de seguridad del spec |
| D7 | Swagger, pytest, verificación y documentación | Informe `verificacion-agente-propietaria.md` |

## Dependencias

```
A1 ─ A2 ─┬─ B1 ─ B2 ─ B3 ─ B4 ─ B5
         └─ C1 ─ C2 ─ C3 ─ D1 ─ D2 ─ D3 ─ D4 ─ D5 ─ D6 ─ D7
```

Se puede parar con seguridad después de **B5** (mayoristas completo) o de **D3** (propietaria con panel, sin Telegram).

## Lo que se verifica a mano

Calidad de las respuestas con preguntas reales, lectura de fotos de cierres reales, el chat en celular y el flujo de confirmación por Telegram. Un punto de control con la propietaria después de B4 y otro después de D3.
