# Especificación: empaquetado con Docker (INV-10)

> **Estado: implementado (2026-12-02) en la rama `feature/docker`, sin publicar.** Verificación en [verificacion-docker.md](verificacion-docker.md). Metodología: Specification Driven Development (spec → plan en [plan-docker.md](plan-docker.md) → test primero → código).

## 1. Objetivo

Empaquetar la aplicación en una imagen Docker que funcione igual en cualquier servidor, para poder llevarla más adelante a un VPS.

## 2. INV-10 · Portabilidad, configuración por entorno y un solo origen

1. La aplicación completa (servidor, página pública, panel y SQLite) se empaqueta en una imagen reproducible basada en `node:22-slim`, instalando las dependencias exactas de `package-lock.json` y sin las de desarrollo.
2. **Ningún secreto** (claves de Anthropic, Resend, Telegram y SMTP, ni la contraseña del panel) queda en el código ni dentro de la imagen: se leen de variables de entorno al arrancar.
3. El puerto sale de `PORT` y se escucha en `0.0.0.0`. Sin `PORT` se usa el **3000**, como hoy (el curso usa 8000).
4. La misma dirección sirve todo: `GET /` (página pública, **ya existe**), el panel y la API.
5. `GET /health`, sin contraseña, responde `200` con `{"status":"ok","service":"acai","version":"<versión de package.json>"}`. Si la base no responde, `503`. No muestra datos ni configuración.
6. **La base no va en la imagen.** Se guarda en `/app/data`, que se monta como volumen: los datos sobreviven al borrar y recrear el contenedor.
7. La imagen no incluye `data/`, archivos `.env`, `.git`, `node_modules` de la PC, pruebas ni evaluación.
8. Los registros salen por la consola del contenedor.
9. Al detenerlo (`docker stop`), la aplicación deja de recibir pedidos, cierra la base y termina sola, sin esperar al corte forzado.

## 3. Agregado propio (no está en el curso)

10. Dentro del contenedor, la aplicación **no arranca** si `ADMIN_PASSWORD` falta o es `admin`, y explica por qué. En la PC sin Docker todo sigue como hoy.

## 4. Efecto sobre Railway

Si el `Dockerfile` llega a `master`, **Railway pasa a construir con él**. Esta rama **no se publica** hasta que se decida, y antes hay que:

- confirmar que `ADMIN_PASSWORD` esté cargada en Railway con una clave propia (si no, la aplicación no arrancaría);
- confirmar que siga usando la base del volumen actual (`/data`);
- descargar una copia de seguridad.

## 5. Fuera de alcance (etapa del VPS)

HTTPS y dominio, reinicio automático, copias automáticas, ejecutar con un usuario sin privilegios (hay que resolver los permisos del volumen) y la mudanza de los datos. **No** se expone el contenedor a internet sin HTTPS.

## 6. Criterios de aceptación

**Automáticos, sin Docker ni red:**

- `GET /` responde 200 con el HTML de la página de pedidos.
- `GET /health` responde 200 con `"status": "ok"`; con la base caída, 503.
- `.dockerignore` excluye `.env` y `data/`.
- El `Dockerfile` no contiene claves (`sk-ant-`, de Resend o de Telegram) ni direcciones privadas.
- Con contraseña ausente o `admin` en el contenedor, no arranca.
- Pasa toda la suite existente.

**A mano, con Docker Desktop:**

- La imagen se construye y arranca; la página y el panel funcionan.
- Un pedido cargado sigue ahí después de borrar y recrear el contenedor.
- Dentro de la imagen no hay claves ni bases de datos.
- `docker stop` termina en pocos segundos.
