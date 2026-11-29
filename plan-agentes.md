# Plan de implementación · Asistentes de IA

> **Estado (2026-11-27): asistente de la propietaria terminado (A, C y D), sin publicar**, en la rama `feature/agente-propietaria`. A3 se cubrió en D6c. Su spec ([spec-agente-propietaria.md](spec-agente-propietaria.md), v2) tiene las decisiones confirmadas. El **asistente de mayoristas** (etapa B) queda para después: su spec ([spec-agente-mayoristas.md](spec-agente-mayoristas.md)) sigue en borrador con preguntas abiertas.

Metodología: igual que la caja y el delivery: **primero el test** (viéndolo fallar), **después el código**, `npm test` y `pytest` antes de pasar a la tarea siguiente, un commit por tarea. Sin push ni merge sin que se pida. Rama actual: `feature/agente-propietaria`, creada desde `master` con el menú del panel ya integrado.

## Decisiones de estructura

1. **Un módulo común** `src/ia/cliente.js` que envuelve la API de Claude (modelo por variable de entorno, tiempo máximo, errores). Los tests lo reemplazan por un **modelo simulado**: ninguna prueba automática llama a la IA real.
2. **Dos agentes separados**, con código y permisos separados: `src/ia/mayoristas.js` y `src/ia/propietaria.js`.
3. **El agente de la propietaria solo usa funciones internas que llaman a las mismas reglas que la API del panel**, nunca a la base directamente.
4. Orden: **primero el de la propietaria** (A → C → D: solo lectura, luego cargas, luego los canales); el de mayoristas (B) queda para otra rama.

## Etapa A · Base común

| # | Tarea | Resultado |
|---|---|---|
| A1 | Cliente de IA, modelo simulado y variables de entorno | Se puede pedir una respuesta, y los tests usan el simulado |
| A2 | Control de uso: **tope mensual** (tabla de uso, aviso al acercarse) y límite de mensajes; los límites por IP son del asistente de mayoristas | 503 al llegar al tope; no afecta al resto |
| A3 | Conjunto de preguntas de evaluación (`evaluacion/`) y script para correrlo contra el modelo real (necesita `ANTHROPIC_API_KEY`) | Se mide la calidad antes de publicar |

## Etapa B · Asistente de mayoristas (después, en otra rama)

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
| D1 | Herramientas de **lectura** (resumen, cierres, gastos, pedidos), **sin teléfonos ni direcciones de clientes** (RA-8) | Consultas por lenguaje natural |
| D2 | Herramientas de **carga** (cierre, gasto, delivery) que solo crean propuestas | Nada se guarda sin confirmar |
| D3 | Pestaña **Asistente** del panel (chat, propuestas con Confirmar/Cancelar, registro de actividad) | Canal 1 |
| D4 | **Telegram**: webhook, identidad por `telegram_chat_id`, botones de confirmación | Canal 2 |
| D5 | **Cierre reenviado** (reemplaza a la foto, decidido 2026-11-27): `/plantilla`, mensaje del vendedor reenviado al bot, tratado como datos | RA-4 |
| D6a | **Corte de bucles** (INV-08) | Spec 10 |
| D6b | **Auditoría de ejecuciones** (INV-09): tabla, protección de datos, borrado a 90 días, consulta y pantalla | Spec 10 |
| D6c | Pruebas de seguridad (confirmación falsa, inyección por comentarios, chat ajeno) y evaluación (`node evaluacion/evaluar.js`, 14 casos, usa la IA real) | Criterios de seguridad del spec |
| D7 | Swagger, pytest, verificación y documentación | Informe `verificacion-agente-propietaria.md` |

## Dependencias

```
A1 ─ A2 ─ C1 ─ C2 ─ C3 ─ D1 ─ D2 ─ D3 ─ D4 ─ D5 ─ D6a ─ D6b ─ D6c ─ D7      (esta rama)
      └─ B1 ─ B2 ─ B3 ─ B4 ─ B5                                  (mayoristas, después)
```

Hecho en otra rama (ver [plan-avisos.md](plan-avisos.md)): **INV-07**, avisos de pedidos por mail y Telegram en segundo plano, con reintentos (1, 2 y 4 s) y 3 s como máximo por intento.

Se puede parar con seguridad después de **C3** (backend listo, sin IA), de **D1** (solo consultas) o de **D3** (propietaria con panel, sin Telegram). **A1 a C3 y los tests de D no necesitan clave de IA**: se hacen con el modelo simulado. La clave se necesita recién para A3 y para probar de verdad.

## Lo que se verifica a mano

Calidad de las respuestas con preguntas reales, lectura de mensajes de cierre reales, el chat en celular y el flujo de confirmación por Telegram. Un punto de control con la propietaria después de D1 (consultas) y otro después de D3 (cargas en el panel).
