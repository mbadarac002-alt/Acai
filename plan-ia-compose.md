# Plan: proveedor de IA intercambiable y Docker Compose (INV-11)

Spec: [spec-ia-compose.md](spec-ia-compose.md). Rama `feature/ia-compose` (sale de `feature/docker`, **no se publica**). Un ciclo por tarea: **primero el test** (viéndolo fallar), después el código, `npm test` completo en verde y un commit. Sin push ni merge sin que lo pidas.

**Regla de oro:** con las variables por defecto (proveedor `anthropic`) todo lo que existe se comporta igual. Los tests que ya hay **no se modifican**; si alguno falla, es un error del cambio, no del test.

## Tareas

| # | Tarea | Reglas | Terminada cuando |
|---|---|---|---|
| O1 | **Traducción pura** entre el formato de Claude y el de OpenAI: mensajes con `tool_use` y `tool_result`, definiciones de herramientas (`input_schema` → `function.parameters`) y la respuesta de vuelta al formato `{ texto, llamadasHerramientas, uso, motivoParada }` | 4 | Tests con ejemplos fijos en los dos sentidos, incluidas respuestas sin herramientas, con varias herramientas y con texto más herramienta |
| O2 | **Cliente de Ollama** (`crearClienteOllama`): llama a `<OLLAMA_URL>/chat/completions` con el modelo configurado, con **su propio tiempo máximo** (`OLLAMA_TIMEOUT_MS`, 3 minutos por defecto, distinto del de Claude), y mapea los errores a los códigos de siempre | 3, 6, 7 | Con un `fetch` simulado: usa el tiempo máximo de Ollama y no el de Claude, va solo a la URL configurada, sin `api.anthropic.com` ni clave de Anthropic; Ollama caído → `ia_no_disponible`; error de respuesta → `ia_error`; ningún mensaje de error filtra datos de la petición |
| O3 | **Elección del proveedor** por entorno: `IA_PROVEEDOR` (por defecto `anthropic`), `OLLAMA_URL` (según esté o no en el contenedor), `OLLAMA_MODELO` (por defecto `qwen2.5:3b`) y `OLLAMA_TIMEOUT_MS` | 1, 2, 3 | Sin variables nuevas, el cliente es el de hoy; con `ollama`, el nuevo; un valor inválido deja el asistente "no configurado" y avisa en el registro; **toda la suite existente pasa sin cambios** |
| O4 | **Ciclo de herramientas con Ollama** de punta a punta, con las herramientas reales y un Ollama simulado | 5 | El modelo pide una herramienta, el agente la ejecuta y devuelve el resultado, y se obtiene la respuesta final; una carga queda como **propuesta pendiente sin guardar**; el corte por repetición sigue funcionando |
| O5 | **Trazabilidad:** columnas `proveedor` y `modelo` en `audit_logs` y en `ia_uso`, con migración de las bases anteriores | 9 | Cada ejecución guarda `ollama/qwen2.5:3b` o `anthropic/claude-haiku-5-5`; una base anterior se actualiza sin perder filas; el listado de auditoría los devuelve |
| O6 | **Tope mensual solo para Anthropic**; el límite por hora se mantiene con los dos | 8 | Con Ollama el uso se registra y no se bloquea por el tope mensual; con Anthropic se bloquea como hoy; el límite por hora aplica a ambos |
| O7 | **El panel muestra el motor:** `GET /api/admin/asistente/estado` agrega el proveedor y la pestaña Asistente lo muestra en una etiqueta discreta. `GET /health` **no cambia** | 10, 11 | El estado incluye el proveedor; la etiqueta se ve en el panel (se mira en el navegador); `/health` sigue devolviendo solo `status`, `service` y `version` |
| O8 | **`docker-compose.yml`** (`app` y `ollama` con perfil `local`, volúmenes `acai_datos` y `ollama_modelos`, sin publicar el puerto de Ollama), **`.env.example`** y los ajustes de `.gitignore` y `.dockerignore`, con tests estáticos en Node y en `pytest` | 12–16 | El archivo cumple lo del spec (servicios, perfil, volúmenes, puerto, sin claves); `.env` queda fuera de git y de la imagen; la aplicación no depende de Ollama para arrancar |
| O9 | **Prueba real con Docker Desktop** (a mano) | sección 5 del spec | `docker compose up` levanta solo la app; con `--profile local` suma Ollama; tras descargar el modelo, el asistente responde con él y también con internet cortado; **se anota cuánto tarda cada respuesta** y si usa bien las herramientas; datos y modelos sobreviven a `down` y a volver a levantar |
| O10 | **Documentación:** sección del README, informe `verificacion-ia-compose.md` y el spec pasa a "implementado" | todas | Cada criterio del spec figura como cumplido, con cómo se comprobó, y lo que no se pudo comprobar queda dicho |

## Orden y dependencias

```
O1 ─ O2 ─ O3 ─ O4 ─ O5 ─ O6 ─ O7 ─ O8 ─ O9 ─ O10
```

- **O1 a O4** arman el cliente y comprueban que el agente funciona con él. Son lo más importante y se pueden hacer sin Docker.
- **O5 a O7** son trazabilidad, límites y lo que se ve en el panel.
- **O8 y O9** son Docker. **O9 necesita Docker Desktop abierto** y la descarga del modelo.
- Si hubiera que parar a mitad, lo más seguro es hacerlo después de **O4**: ya está el proveedor intercambiable probado y falta lo demás.

## Qué se toca de lo existente

| Lugar | Qué cambia | Riesgo |
|---|---|---|
| `src/ia/cliente.js` | Se agrega la elección del proveedor; el cliente de Anthropic no cambia | Bajo |
| `src/ia/agente-propietaria.js` | Solo pasa el proveedor y el modelo a la auditoría y al uso; la lógica del agente no cambia | Medio: es el corazón del asistente. Los tests existentes lo cubren |
| `src/ia/auditoria.js`, `src/ia/uso.js` | Columnas nuevas con migración | Medio: toca tablas con datos reales; se prueba con una base anterior |
| `src/asistente.js` y `public/` | El estado agrega el proveedor y la pestaña lo muestra | Bajo |
| `docker-compose.yml`, `.env.example`, ignores | Archivos nuevos | Bajo |

**No se toca:** la lógica de caja, delivery, avisos, respaldo ni `GET /health`.

## Puntos a verificar al implementar

- **Que `app` arranque sin `ollama`:** con el servicio en un perfil, una dependencia directa hace fallar el arranque. Hay que usar una dependencia opcional (`required: false`) y comprobar que la versión de Compose del equipo la acepta.
- **El control de salud de Ollama:** la imagen oficial no trae `curl`, así que el control tiene que usar un comando propio de Ollama.
- **El rendimiento en esta PC:** tiene 16 GB de memoria pero un procesador de 2 núcleos y sin placa de video, así que Ollama calcula todo con el procesador. Por eso el modelo por defecto es `qwen2.5:3b` (unos 2 GB; el de 7 mil millones, de unos 5 GB, tardaría varios minutos por respuesta). En O9 se mide, y si es muy lento o falla con las herramientas se prueba `llama3.2:3b` o, como último recurso, `qwen2.5:1.5b`.
- **La calidad:** que Ollama "funcione" en los tests con mocks solo prueba las conexiones. Si hace bien el trabajo se mira a mano, en O9.
