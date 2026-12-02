# Verificación del empaquetado con Docker (INV-10)

Criterios de la sección 6 de [spec-docker.md](spec-docker.md). Estado al 2026-12-02: **543 tests de Node (`npm test`) y 255 de pytest (más 2 `xfail` ajenos), todos pasan.** La rama `feature/docker` **no está publicada**.

## Automáticos (sin Docker)

`test/deploy.test.js` y `tests-api/test_deploy.py`: página principal, `/health` (200 y 503), contraseña obligatoria en el contenedor, `.dockerignore` y `Dockerfile` sin claves.

## A mano con Docker Desktop 29.9.3

| Prueba | Resultado |
|---|---|
| La imagen se construye (`acai:prueba`, Node 22.23.5, 337 MB) | ✔ |
| Sin `ADMIN_PASSWORD` no arranca y explica por qué | ✔ |
| `/health`, página, archivos estáticos y panel responden; `admin:admin` se rechaza (401) | ✔ |
| Pedido cargado y copia de seguridad descargada (base SQLite válida) | ✔ |
| `docker stop` termina en menos de 1 s, con código 0 | ✔ |
| Tras borrar y recrear el contenedor, el pedido sigue (volumen) | ✔ |
| La imagen no tiene `.env`, bases, pruebas ni claves en sus variables | ✔ |
| Funciona con `PORT=8080` | ✔ |

## Diferencias con el spec

- Regla 3: no se fuerza `0.0.0.0` en el código. El servidor ya escucha en todas las interfaces (lo comprueban las pruebas desde fuera del contenedor) y así Railway no cambia.

## Sin probar

- La construcción y el arranque en Railway, o en un VPS.
- El panel del contenedor en un navegador.
- Envíos reales (mail, Telegram, asistente) desde el contenedor.
