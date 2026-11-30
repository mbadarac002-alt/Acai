# Especificación: copia de seguridad descargable

> **Estado: implementado (2026-11-30) en la rama `feature/respaldo`, sin publicar.** Verificación en [verificacion-respaldo.md](verificacion-respaldo.md). Metodología: Specification Driven Development (spec → plan en [plan-respaldo.md](plan-respaldo.md) → test primero → código).

## 1. Objetivo

Que la propietaria pueda **descargar desde el panel** una copia completa de los datos y guardarla fuera de Railway (el plan Hobby no permite crear copias en Railway).

## 2. Reglas

1. En **Configuración**, tarjeta **Copia de seguridad** con el botón **Descargar copia**.
2. Se descarga **un archivo** `acai-copia-AAAA-MM-DD-HHMM.db` (fecha y hora local).
3. Contiene la base **completa y consistente** en ese momento, aunque entren pedidos mientras se genera.
4. Generarla **no modifica** los datos cargados ni detiene el sistema.
5. Solo con el acceso del panel (sin contraseña: 401). El navegador no debe guardarla en caché.
6. El archivo temporal del servidor se borra al terminar, también si algo falla.
7. Si no se puede generar, se informa el error y el sistema sigue funcionando.
8. La tarjeta muestra la **fecha de la última descarga** y avisa si pasaron **más de 7 días** o si nunca se descargó.
9. La tarjeta advierte que el archivo tiene **datos personales de los clientes**: guardarlo en un lugar privado y no reenviarlo.

El archivo no incluye las claves ni la contraseña (viven en las variables de Railway).

## 3. Cómo se usa una copia

La copia **no se abre con Excel** ni en el celular: sirve para recuperar el sistema. Restaurarla la hace quien administra: se prueba primero en una PC (arrancando el sistema con `DB_PATH` apuntando a la copia) y, si hace falta, se sube a Railway. El README explica los pasos para la PC.

## 4. Fuera de alcance

Restaurar desde el panel, copias automáticas o programadas, envío por mail o Telegram y exportación a Excel.

## 5. Criterios de aceptación

- **Dado** datos cargados, **cuando** se descarga la copia, **entonces** el archivo se abre, supera la comprobación de integridad y tiene los mismos pedidos, clientes y configuración.
- **Dado** una copia descargada, **cuando** se arranca el sistema con ella, **entonces** muestra esos datos.
- **Dado** un pedido de descarga sin contraseña, **entonces** responde 401 y no entrega nada.
- **Dado** una descarga terminada o fallida, **entonces** no quedan archivos temporales.
- **Dado** que nunca se descargó o pasaron más de 7 días, **entonces** la tarjeta lo avisa.

## 6. Por confirmar al publicar

Cómo subir una copia al volumen de Railway (no se probó todavía).
