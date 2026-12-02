# Plan: empaquetado con Docker (INV-10)

Spec: [spec-docker.md](spec-docker.md). Rama `feature/docker`. Test primero y un commit por tarea.

| # | Tarea | Reglas |
|---|---|---|
| K1 | `GET /health`, cierre ordenado y control de contraseña en el contenedor | 5, 9, 10 |
| K2 | `Dockerfile` y `.dockerignore`, con comprobaciones estáticas | 1-3, 6-8 |
| K3 | Prueba real con Docker Desktop: construir, arrancar, persistencia, contenido y parada | Sección 6 |
| K4 | Pytest, README e informe de verificación | Sección 6 |
