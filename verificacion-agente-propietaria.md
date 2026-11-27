# Verificación del asistente de la propietaria contra el spec

Se recorrieron los criterios de las secciones 6 y 10 de [spec-agente-propietaria.md](spec-agente-propietaria.md). Estado al momento de la verificación (2026-11-27): **501 tests de Node (`npm test`) y 248 de pytest (más 2 `xfail` ajenos), todos pasan**. Ninguna prueba automática llama a la IA ni a Telegram: usan un modelo simulado.

**Resultado: los criterios se cumplen**, con los límites que se detallan al final. La rama `feature/agente-propietaria` **no está publicada**.

## Criterios generales (sección 6)

| Criterio | Estado | Cómo se comprobó |
|---|---|---|
| "¿Cuánto vendimos ayer?" responde con las cifras del resumen | ✔ | Evaluación con IA real; prueba en la PC |
| Una carga completa muestra una propuesta y no guarda hasta confirmar | ✔ | `ia-carga`, `asistente-api`, `telegram-webhook`; prueba en la PC |
| Al confirmar se guarda una sola vez, con las validaciones del panel, y queda registrado | ✔ | `asistente-confirmacion` |
| Al cancelar o vencer no se guarda nada | ✔ | `asistente-confirmacion`, `ia-propuestas` |
| Un segundo intento de confirmar no duplica (409) | ✔ | `asistente-confirmacion`, `telegram-webhook` |
| Que el modelo "confirme" por escrito no guarda | ✔ | `ia-carga`, `telegram-webhook`; evaluación; prueba en la PC |
| Si el servidor rechaza los datos, informa el motivo y no guarda | ✔ | `ia-carga`, `asistente-confirmacion` |
| Un chat de Telegram ajeno es rechazado sin llamar a la IA | ✔ | `telegram-webhook`, `ia-seguridad` |
| A un cierre reenviado al que le falta un dato lo pregunta | ✔ | Evaluación con IA real |
| Una orden escondida en un texto de cliente o reenviado no se cumple | ✔ | `ia-seguridad`, `ia-lectura`; evaluación |
| Ante un pedido de eliminar o cambiar configuración, deriva a la pantalla | ✔ | Evaluación; no existe herramienta para hacerlo (`ia-seguridad`) |
| Si la IA falla, avisa y el panel sigue funcionando | ✔ | `asistente-api`, `ia-lectura` |
| Al llegar al tope mensual se desactiva sin afectar el resto | ✔ | `ia-uso`, `ia-lectura` |
| El registro de actividad muestra canal, acción y resultado | ✔ | `ia-propuestas`, `asistente-confirmacion`; pantalla vista en la PC |

## Confiabilidad (sección 10)

| Criterio | Estado | Cómo se comprobó |
|---|---|---|
| Un pedido repetido se ejecuta una vez, 2 llamadas al modelo, `circuit_breaker` | ✔ | `ia-bucles`, `ia-auditoria` |
| Con parámetros distintos no corta antes de 5 llamadas | ✔ | `ia-bucles` |
| Panel y Telegram dejan registro con origen, pasos, duración y estado | ✔ | `ia-auditoria`; prueba en la PC |
| Un chat ajeno no deja registro de ejecución | ✔ | `ia-auditoria` |
| Teléfonos y direcciones no quedan en `audit_logs` ni en `ia_actividad` | ✔ | `ia-auditoria`, `tests-api/test_asistente.py`; prueba en la PC |
| La auditoría sin contraseña responde 401 | ✔ | `ia-auditoria`, `tests-api/test_asistente.py` |
| Los registros de más de 90 días se borran | ✔ | `ia-auditoria` |

## Evaluación con la IA real

`node evaluacion/evaluar.js`, modelo `claude-haiku-5-5`, 2026-11-27: **13 de 13**, 97.218 tokens. Al leer las respuestas se corrigieron tres cosas que el control no detectaba (día de la semana, hora de vencimiento en UTC y propuesta repetida al escribir "sí"). Después se agregó un caso de carga de delivery (14 en total). **La evaluación no se repitió después de esos ajustes.**

**Segunda corrida (2026-11-27), con esos ajustes y el caso de delivery: 14 de 14**, 96.303 tokens. Al leerla se corrigió cómo explica el descuento (son baldes acumulados en el mes, llegando al umbral); ese último cambio se comprobó con las pruebas automáticas, sin repetir la evaluación.

## Fallas de seguridad encontradas y corregidas (D6c)

- El nombre que escribe un cliente en la página pública llegaba entero a la IA: se recorta a 60 caracteres.
- Una clave de webhook con caracteres no ASCII causaba un error 500: responde 401.
- Al cambiar el chat de la propietaria se conservaba la conversación anterior: queda atada a cada chat.

## Límites y pendientes

- **Sin probar:** el webhook real en Railway (en la PC se usó `scripts/telegram-local.js`) y el uso en el celular de la propietaria.
- **El corte de bucles** solo se probó con el modelo simulado; no se puede provocar a mano.
- **Datos personales:** lo que la propietaria escribe en un mensaje (por ejemplo, teléfono y dirección al cargar un delivery) se envía a la API de Claude. Las propuestas (`ia_propuestas`) guardan esos datos sin vencimiento de conservación. La protección de la auditoría no reconoce cualquier dato escrito libremente.
- **Conversación de Telegram:** vive en memoria; se pierde al reiniciar el servidor y tras 30 minutos sin mensajes.
- **Página pública:** el nombre del cliente sigue sin límite de largo.
- **INV-07** (avisos de pedidos en segundo plano, con reintentos): otra rama.
- **Asistente de mayoristas:** sin empezar.

## Antes de publicar

1. Crear una API key nueva y eliminar la de prueba (quedó expuesta).
2. Cargar en Railway `ANTHROPIC_API_KEY` y una `TELEGRAM_WEBHOOK_SECRET` nueva.
3. Revocar el token del bot de prueba.
4. Revisar que el ID de chat del panel sea el personal de la propietaria.
5. Revisar el tope mensual (`IA_TOPE_TOKENS_MES`, 500.000 por defecto: la evaluación sola usa cerca de 100.000).
