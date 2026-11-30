# Verificación de la copia de seguridad descargable

Criterios de la sección 5 de [spec-respaldo.md](spec-respaldo.md). Estado al 2026-11-30: **512 tests de Node (`npm test`) y 250 de pytest (más 2 `xfail` ajenos), todos pasan.** Publicado el 2026-11-30, después de probarlo en la PC.

| Criterio | Estado | Cómo se comprobó |
|---|---|---|
| La copia se abre, está íntegra y tiene los mismos pedidos, clientes y configuración | ✔ | `respaldo`, `tests-api/test_respaldo.py` |
| El sistema arranca con la copia y muestra sus datos | ✔ | `respaldo` |
| Sin contraseña responde 401 | ✔ | `respaldo`, `tests-api/test_respaldo.py` |
| No quedan archivos temporales | ✔ | `respaldo` |
| Avisa si nunca se descargó o pasaron más de 7 días | ✔ | `respaldo`, `respaldo-panel` |

## Sin probar

- La descarga en un celular (en la PC se probó a mano).
- La descarga en Railway.
- Subir una copia al volumen de Railway para restaurarla.
