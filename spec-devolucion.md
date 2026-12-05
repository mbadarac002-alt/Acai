# Especificación: devolución de mercadería en Chapadmalal

> **Estado: implementado (2026-12-04)** en la rama `feature/devolucion-chapadmalal`, sin publicar. Verificación en [verificacion-devolucion.md](verificacion-devolucion.md).

## 1. Por qué

El vendedor de Chapadmalal es socio al 50 % de ese punto. La mercadería y los accesorios (envases, agregados del açaí) ya se pagaron por completo, y el socio **devuelve su 50 %** a medida que rinde. Hay que poder anotar ese ingreso en el cierre del día.

## 2. Qué se agrega al cierre (solo Chapadmalal, solo día trabajado)

| Dato | Regla |
|---|---|
| **Devolución de mercadería** | Monto. Opcional; si no hay, queda en 0. No puede ser negativo. |
| **Medio de pago** | Efectivo o transferencia. Obligatorio si hay monto. |
| **Motivo** | Texto. Obligatorio si hay monto. |

El monto lo escribe quien carga el cierre; el sistema no lo calcula. En Miramar 1 y Miramar 2 estos datos no aparecen y se rechazan.

## 3. Cómo cuenta

- **No es una venta:** las ventas y los bowls no cambian.
- **Caja:** efectivo esperado = fondo inicial + ventas en efectivo **+ devolución en efectivo** − gastos. Una devolución por transferencia no entra en la caja.
- **Utilidad antes de devoluciones** = ventas − gastos. Es la base para repartir el 50 %.
- **Utilidad relativa** = ventas − gastos **+ devoluciones**.
- **Resultado** = utilidad relativa − gastos generales (la regla actual; por eso incluye las devoluciones).

### Ejemplo (cifras inventadas)

Fondo $0, ventas en efectivo $80.000, por transferencia $20.000, gastos $10.000 y el socio entrega $20.000 en efectivo.

| Concepto | Monto |
|---|---|
| Efectivo esperado en la caja | $90.000 |
| Ventas | $100.000 |
| Utilidad antes de devoluciones | $90.000 |
| Devolución de mercadería | $20.000 |
| Utilidad relativa | $110.000 |

La mitad para repartir se calcula sobre **$90.000**. Si se calculara sobre $110.000, el socio recuperaría la mitad de lo que acaba de devolver.

## 4. Dónde se ve

- En el **cierre** y en su listado: la devolución, su medio, el motivo y las dos utilidades.
- En el **resumen**: una línea **Devoluciones de mercadería**, separada de las ventas, y la utilidad antes de devoluciones. Se suman en el período según la fecha del cierre.
- En las consultas al **asistente**, con las mismas cifras que el panel.

## 5. Correcciones y datos ya cargados

- La devolución se puede **corregir** como el resto del cierre. Si el cierre se **elimina**, deja de contar.
- Si al corregir se cambia el punto de venta o el tipo de día, y ya no corresponde devolución, hay que borrarla antes de guardar.
- Los cierres ya cargados quedan con devolución 0, sin cambiar sus cifras.

## 6. Fuera de alcance

- Llevar la cuenta de cuánto debe todavía el socio.
- Calcular el reparto (el 50 % de Chapadmalal o el 30 % del negocio).


## 6 bis. Plantilla del vendedor y asistente (agregado el 2026-12-05)

La propietaria manda la plantilla al vendedor por WhatsApp, él la completa y ella **copia y pega** la respuesta en el asistente (Telegram o panel).

- La plantilla tiene un renglón **Devolución** (monto, efectivo o transferencia, y motivo), que se llena solo en Chapadmalal. Vacío significa que no hubo.
- Si la devolución es en efectivo, va **incluida en el efectivo contado**.
- La propuesta muestra la devolución y las dos utilidades; se guarda solo al tocar **Confirmar**.

## 7. Criterios de aceptación

- **Dado** el ejemplo de la sección 3, **entonces** se obtienen esas cifras y la diferencia de caja es 0 si se cuentan $90.000.
- **Dado** la misma devolución por transferencia, **entonces** el efectivo esperado es $70.000 y la utilidad relativa sigue en $110.000.
- **Dado** un monto sin medio de pago o sin motivo, **entonces** no se guarda y se explica qué falta.
- **Dado** una devolución en Miramar o en un día no trabajado, **entonces** se rechaza.
- **Dado** un cierre anterior a este cambio, **entonces** sus cifras no varían.

## 8. Decisiones

1. El reparto del 50 % se hace sobre la **utilidad antes de devoluciones**.
2. Los gastos del día de Chapadmalal se restan antes de repartir.
3. **A tener presente al cargar:** la compra de la mercadería tiene que estar cargada como **gasto general**. Si no, el **resultado** suma las devoluciones sin haber restado la compra y se ve más alto de lo real.

## 9. Al publicar (hay datos reales)

Probar antes en la PC, **descargar una copia de seguridad** y publicar fuera de las horas de venta.
