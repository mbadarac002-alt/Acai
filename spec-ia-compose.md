# Especificación: proveedor de IA intercambiable y Docker Compose (INV-11)

> **Estado: IMPLEMENTADO y verificado (ver [verificacion-ia-compose.md](verificacion-ia-compose.md)).** Rama `feature/ia-compose`, que sale de `feature/docker` y **no se publica**. Metodología: Specification Driven Development (spec → plan en `plan-ia-compose.md` → test primero → código).

## 1. Objetivo

Aplicar a Açaí lo visto en la clase 9: que el asistente de la propietaria pueda usar **Claude (nube)** o un **modelo local con Ollama**, según una variable de entorno, y que se pueda levantar todo junto con **Docker Compose**, con los datos y los modelos guardados en volúmenes.

**En la práctica se usa Claude (Anthropic).** Ollama queda armado y probado como alternativa opcional, para aprender, hacer demos sin internet o probar en local. Es un modo experimental: los modelos locales chicos fallan más usando herramientas.

Equivalencias con los nombres de la clase:

| Clase | Açaí |
|---|---|
| `LLM_PROVIDER` | `IA_PROVEEDOR` |
| `OLLAMA_BASE_URL` | `OLLAMA_URL` |
| `OLLAMA_MODEL` | `OLLAMA_MODELO` |
| (no está en la clase) | `OLLAMA_TIMEOUT_MS`: tiempo máximo de espera de Ollama |
| `DATA_DIR` | no hace falta: `DB_PATH` ya apunta a `/app/data` (INV-10) |
| `ChromaDB` y `OLLAMA_EMBED_MODEL` | no se aplica: no hay búsqueda por embeddings (el asistente de mayoristas se descartó) |

## 2. INV-11 · Proveedor de IA intercambiable, Compose y trazabilidad

**Elección del proveedor**

1. `IA_PROVEEDOR` elige el motor: `anthropic` (**por defecto** si no está definida) u `ollama`. Un valor desconocido deja el asistente como "no configurado" y lo avisa en el registro de la aplicación; el resto del panel sigue funcionando.
2. **Con `anthropic` todo funciona exactamente como hoy:** `ANTHROPIC_API_KEY`, `IA_MODELO` (Haiku 5.5 por defecto), el mismo tope de gasto. Ningún test existente cambia.
3. Con `ollama` se usan `OLLAMA_URL` (por defecto `http://ollama:11434/v1` dentro del contenedor y `http://localhost:11434/v1` fuera de él) y `OLLAMA_MODELO` (por defecto **`qwen2.5:3b`**: es liviano y corre en una PC sin placa de video). Se habla con el endpoint compatible con OpenAI de Ollama. No hace falta `ANTHROPIC_API_KEY`.
   - **Tiempo máximo propio:** `OLLAMA_TIMEOUT_MS`, por defecto **180000 (3 minutos)**. No se usa el de Claude (30 segundos): un modelo local sin placa de video tarda mucho más, y la primera consulta además carga el modelo en memoria.

**Un solo agente, dos clientes**

4. **El agente no cambia.** Los dos clientes ofrecen la misma interfaz (`responder`) y devuelven lo mismo: `{ texto, llamadasHerramientas, uso, motivoParada }`. La traducción entre el formato de Claude y el de OpenAI (mensajes con herramientas y definiciones de herramientas) vive **dentro** del cliente de Ollama.
5. Con Ollama el asistente completa el ciclo de *tool calling*: consulta datos y **prepara** cargas (cierre, gasto, delivery). **Ningún proveedor guarda nada por su cuenta:** cada carga sigue exigiendo el botón Confirmar de la aplicación (INV-08) y los datos de contacto no se envían a la IA (INV-09).
6. Con Ollama, **ninguna petición del asistente sale a internet**: solo va a `OLLAMA_URL`. (Alcance: el asistente. Telegram, el envío de mails y demás siguen necesitando internet, y el canal de Telegram con él.)
7. Errores con los mismos códigos de hoy y sin datos de la petición: Ollama apagado o inalcanzable → `ia_no_disponible`; respuesta con error (por ejemplo, modelo no descargado) → `ia_error`; sin proveedor utilizable → `ia_no_configurada`.

**Control de uso y trazabilidad**

8. El límite de mensajes por hora se mantiene con cualquier proveedor. El **tope mensual de tokens aplica solo a `anthropic`** (es el que cuesta plata); con Ollama el uso se registra pero no bloquea. **[confirmar]**
9. **Extensión de INV-09:** cada ejecución en `audit_logs`, y cada fila de `ia_uso`, guarda el **proveedor y el modelo** que la atendió (por ejemplo `ollama/qwen2.5:3b` o `anthropic/claude-haiku-5-5`). Las bases anteriores se migran conservando sus datos (las filas viejas quedan sin ese dato).
10. El panel muestra qué motor está respondiendo: `GET /api/admin/asistente/estado` agrega el proveedor a lo que ya informa, y la pestaña Asistente lo muestra en una etiqueta discreta.
11. **`GET /health` no cambia:** es público y, por INV-10 (punto 5), no muestra configuración, así que **no** incluye proveedor ni modelo. **[confirmar: la clase lo ponía ahí]**

**Docker Compose**

12. `docker-compose.yml` en la raíz, con dos servicios:
    - **`app`:** construido con el `Dockerfile` existente; publica el puerto de la aplicación; lee la configuración de `.env`; guarda la base en el volumen `acai_datos` montado en `/app/data`.
    - **`ollama`:** imagen oficial `ollama/ollama`; modelos en el volumen `ollama_modelos` montado en `/root/.ollama`; **sin publicar su puerto** al exterior: solo lo alcanza `app` por la red interna de Compose.
13. **`ollama` va en un perfil `local`.** `docker compose up` levanta solo la aplicación (con Claude); `docker compose --profile local up` suma Ollama. La aplicación **no depende** de Ollama para arrancar.
14. Los dos volúmenes son independientes. `docker compose down` los conserva; solo `down -v` los borra.
15. **Los modelos no vienen incluidos.** Un Ollama nuevo está vacío: hay que descargarlos **una vez, con internet** (`docker compose exec ollama ollama pull qwen2.5:3b`). Quedan en el volumen y desde entonces funciona sin conexión.
16. Se mantiene INV-10: la contraseña del panel es obligatoria dentro del contenedor, ningún secreto va en la imagen ni en git, y `.env` queda fuera de ambos. Se agrega `.env.example` con las variables necesarias (sin valores secretos).

## 3. Efecto sobre Railway y producción

Ninguno. La rama no se publica. Aunque algún día este código llegara a `master`, el proveedor por defecto es `anthropic`, así que producción se comportaría igual que hoy.

## 4. Fuera de alcance

Búsqueda por embeddings y ChromaDB, asistente de mayoristas, GPU y rendimiento de los modelos locales, evaluar la calidad de Ollama frente a Claude, otros proveedores, respuestas en vivo (*streaming*), HTTPS y VPS, y Telegram sin internet.

## 5. Criterios de aceptación

**Automáticos, sin Ollama, sin Docker y sin red (con un `fetch` simulado):**

- Sin variables nuevas, el proveedor es `anthropic` y **toda la suite existente pasa sin cambios**.
- Con `IA_PROVEEDOR=ollama`, el cliente llama a `<OLLAMA_URL>/chat/completions` con el modelo configurado; **no** usa `ANTHROPIC_API_KEY` ni nombra `api.anthropic.com`.
- La traducción es correcta en los dos sentidos: las definiciones de herramientas de Claude pasan al formato de OpenAI, y las llamadas a herramientas y sus resultados vuelven al formato que espera el agente.
- Con un Ollama simulado que pide una herramienta, el agente la ejecuta, le devuelve el resultado y obtiene la respuesta final; una carga queda como **propuesta pendiente, sin guardar** (INV-08).
- Con Ollama, el tiempo máximo de espera es el propio (`OLLAMA_TIMEOUT_MS`) y no el de Claude.
- Con Ollama caído → `ia_no_disponible`; con error de modelo → `ia_error`; en ningún mensaje de error aparecen datos de la petición.
- Un `IA_PROVEEDOR` inválido deja el asistente "no configurado" sin romper el arranque.
- `audit_logs` e `ia_uso` guardan `proveedor/modelo` de cada ejecución, y una base anterior se migra conservando todo.
- El tope mensual no bloquea con Ollama y sí con Anthropic; el límite por hora aplica a los dos. **[confirmar]**
- `GET /api/admin/asistente/estado` informa el proveedor; `GET /health` no lo muestra.
- El `docker-compose.yml` tiene los servicios `app` y `ollama` (este último en el perfil `local`), los dos volúmenes, no publica el puerto de Ollama y no contiene claves; `.env.example` existe y `.gitignore` y `.dockerignore` excluyen `.env`.

**A mano, con Docker Desktop:**

- `docker compose up` levanta solo la aplicación y el asistente responde con Claude.
- Con `--profile local` arranca también Ollama; después de descargar el modelo, el asistente responde usándolo, y sigue funcionando con la conexión a internet cortada.
- Un pedido cargado y los modelos descargados siguen ahí después de `docker compose down` y de volver a levantar.
- Se anota cuánto tarda cada respuesta con el modelo local en esta PC (sin placa de video) y si el modelo usa bien las herramientas.
- La respuesta de un modelo local se mira con ojo crítico: es un modo experimental.

## 6. Supuestos a confirmar

Los nombres de las variables (en español, como `IA_MODELO`), que `/health` quede sin proveedor, que el tope mensual no aplique a Ollama, el modelo por defecto `qwen2.5:3b`, el tiempo máximo de 3 minutos y el perfil `local` para Ollama.
