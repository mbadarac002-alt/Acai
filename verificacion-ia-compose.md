# Verificación del proveedor de IA intercambiable y Docker Compose (INV-11)

Criterios de la sección 5 de [spec-ia-compose.md](spec-ia-compose.md). Estado al 2026-12-10: **661 tests de Node (`npm test`) y 265 de pytest (2 `xfail` ajenos), todos pasan.** La rama `feature/ia-compose` **no está publicada** y no se unió a `master`.

## Automáticos (sin Docker, sin Ollama, sin red)

| Criterio | Dónde |
|---|---|
| Sin variables nuevas el proveedor es `anthropic` y la suite existente pasa | `ia-proveedor.test.js` y toda la suite |
| Con `ollama` llama a `<URL>/chat/completions`, sin usar la clave de Anthropic | `ia-cliente-ollama.test.js` |
| La traducción de herramientas y resultados funciona en los dos sentidos | `ia-formato-openai.test.js` |
| El agente ejecuta la herramienta con Ollama simulado; la carga queda como propuesta sin guardar | `ia-ollama-asistente.test.js` |
| Espera propia (`OLLAMA_TIMEOUT_MS`); errores `ia_no_disponible` / `ia_error` sin datos de la petición | `ia-cliente-ollama.test.js` |
| `IA_PROVEEDOR` inválido deja el asistente sin configurar sin romper el arranque | `ia-proveedor.test.js` |
| `proveedor/modelo` en `audit_logs` e `ia_uso`, con migración de bases anteriores | `ia-trazabilidad.test.js` |
| Tope mensual solo con Claude; límite por hora para ambos | `ia-uso-proveedor.test.js` |
| `/estado` informa el proveedor y `/health` no | `ia-estado-proveedor.test.js` |
| `docker-compose.yml` y `.env.example` (servicios, perfil, volúmenes, puerto, sin claves) | `ia-compose.test.js`, `tests-api/test_ia_compose.py`; además `docker compose config` valida el archivo |
| Respuesta vacía del modelo: aviso claro y no una burbuja en blanco | `ia-respuesta-vacia.test.js` |

## A mano con Docker Desktop 29.9.3 (PC de 4 núcleos, 8 GB para Docker, sin placa de video)

| Prueba | Resultado |
|---|---|
| `docker compose --profile local up` construye y arranca app y Ollama (ambos `healthy`) | ✔ |
| `docker compose up` (sin perfil) levanta solo la app | ✔ |
| El modelo `qwen2.5:3b` se descarga una sola vez (1,9 GB, 12 min) y queda en el volumen | ✔ |
| Un pedido cargado y el modelo sobreviven a `down` y a volver a levantar | ✔ |
| Con Claude el asistente responde (Haiku 5.5) | ✔ |
| **Con Ollama y el internet cortado el asistente responde**, usando `resumen_caja` | ✔ (82 s) |
| El panel muestra el motor y la auditoría lo registra | ✔ |

## Tiempos y calidad medidos (datos de prueba: 4 cierres ficticios, $94.000 en la semana)

| Motor | Primera consulta en frío | Consulta sin herramienta | Consulta con herramienta | Calidad |
|---|---|---|---|---|
| Claude Haiku 5.5 | — | 1 s | 2 a 4 s | Las tres preguntas correctas; avisó además los cierres que faltaban |
| Ollama `qwen2.5:3b` | 87 a 180 s (a veces supera el límite de 3 min) | 3 a 27 s | 32 a 94 s | Irregular: "hoy" falló, "esta semana" acertó ventas, gastos y utilidad pero erró transferencias, y "cuántos bowls" dijo 2 en vez de 47; sin internet acertó las cifras principales y no vio los cierres faltantes |
| Ollama `qwen2.5:1.5b` | 87 s | 4 a 6 s | No usó la herramienta: pidió fechas | Insuficiente para consultar la caja |

## Conclusión

El modelo local funciona (también sin conexión) pero, sin placa de video y con modelos chicos, es lento e inexacto: **sirve como demo y modo sin internet, no para el uso real.** Para el uso real corresponde Claude. Aun cuando el modelo local elige mal una herramienta, no guarda nada: solo propone y la propietaria confirma (INV-08).

## Cambios sobre lo especificado durante la prueba

- Se agregó `OLLAMA_KEEP_ALIVE` (24 h) al servicio `ollama`: sin eso Ollama descarga el modelo a los 5 minutos y cada consulta tras una pausa vuelve a tardar como la primera.
- Si el modelo no devuelve texto, el asistente muestra "No pude terminar la consulta…" y la auditoría registra `error (respuesta vacía)`.

## Sin probar

- La construcción y el arranque en Railway o en un VPS (no corresponde: la rama no se publica).
- El asistente con Claude por Telegram desde el contenedor.
- Modelos locales más grandes (7B o más) o con placa de video.
- La regla 8 del spec (tope mensual solo para Claude) quedó marcada como **[confirmar]**: se implementó así y no fue objetada, pero no hubo una confirmación explícita del dueño.
