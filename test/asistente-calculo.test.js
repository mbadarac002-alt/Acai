// D3 (pantalla) · Lógica pura de la pestaña Asistente: cómo se muestra cada propuesta, el historial que se envía y el registro.
const test = require('node:test');
const assert = require('node:assert');
const A = require('../public/static/asistente-calculo.js');

const obj = (lineas) => Object.fromEntries(lineas.map(([k, v]) => [k, v]));

test('gasto: muestra fecha, monto, categoría y nota', () => {
  const l = obj(A.lineasResumen('gasto', { fecha: '2026-11-17', monto: 5000, categoria: 'mercadería', tipo: 'stock', nota: 'bolsas' }));
  assert.equal(l['Fecha'], '17/11/2026');
  assert.equal(l['Monto'], '$5.000,00');
  assert.equal(l['Categoría'], 'mercadería');
  assert.equal(l['Nota'], 'bolsas');
});

test('gasto sin nota: no muestra la línea de la nota', () => {
  const l = obj(A.lineasResumen('gasto', { fecha: '2026-11-17', monto: 5000, categoria: 'otros', nota: '' }));
  assert.ok(!('Nota' in l));
});

test('cierre trabajado: punto de venta, bowls, ventas, esperado, contado y diferencia', () => {
  const l = obj(A.lineasResumen('cierre', {
    punto_venta: 'Miramar 2', fecha: '2026-11-17', tipo: 'trabajado', bowls_efectivo: 10, bowls_transferencia: 4, ventas: 56000,
    efectivo_esperado: 40000, efectivo_contado: 39000, diferencia: -1000, nota_diferencia: 'falta un vuelto',
  }));
  assert.equal(l['Punto de venta'], 'Miramar 2');
  assert.equal(l['Día'], 'Trabajado');
  assert.equal(l['Bowls en efectivo'], '10');
  assert.equal(l['Bowls por transferencia'], '4');
  assert.equal(l['Ventas'], '$56.000,00');
  assert.equal(l['Efectivo esperado'], '$40.000,00');
  assert.equal(l['Efectivo contado'], '$39.000,00');
  assert.equal(l['Diferencia'], '-$1.000,00 (faltante)');
  assert.equal(l['Nota de la diferencia'], 'falta un vuelto');
});

test('cierre con diferencia 0 o sobrante', () => {
  const base = { punto_venta: 'Miramar 1', fecha: '2026-11-17', tipo: 'trabajado', bowls_efectivo: 1, bowls_transferencia: 0, ventas: 2000, efectivo_esperado: 2000, efectivo_contado: 2000, diferencia: 0 };
  assert.equal(obj(A.lineasResumen('cierre', base))['Diferencia'], 'Sin diferencia');
  assert.equal(obj(A.lineasResumen('cierre', { ...base, diferencia: 500 }))['Diferencia'], '$500,00 (sobrante)');
});

test('cierre de un día no trabajado: muestra el motivo y no las cuentas', () => {
  const l = obj(A.lineasResumen('cierre', { punto_venta: 'Chapadmalal', fecha: '2026-11-17', tipo: 'no_trabajado', motivo: 'lluvia' }));
  assert.equal(l['Día'], 'No se trabajó');
  assert.equal(l['Motivo'], 'lluvia');
  assert.ok(!('Ventas' in l));
});

test('delivery: cliente, potes, total, entrega y aviso de cliente nuevo', () => {
  const l = obj(A.lineasResumen('delivery', {
    nombre: 'Marta Díaz', dni: '30999888', potes_medio: 2, potes_kilo: 1, subtotal: 23000, ajuste_tipo: null, ajuste_monto: 0, total: 23000,
    fecha_entrega: '2026-11-20', cliente_nuevo: true, observaciones: '',
  }));
  assert.equal(l['Cliente'], 'Marta Díaz (DNI 30999888) · cliente nuevo');
  assert.equal(l['Potes de ½ kilo'], '2');
  assert.equal(l['Potes de 1 kilo'], '1');
  assert.equal(l['Total'], '$23.000,00');
  assert.equal(l['Entrega'], '20/11/2026');
  assert.ok(!('Ajuste' in l));
});

test('delivery con descuento y sin potes de un tipo', () => {
  const l = obj(A.lineasResumen('delivery', {
    nombre: 'Ana', dni: '1', potes_medio: 0, potes_kilo: 2, subtotal: 22000, ajuste_tipo: 'descuento', ajuste_monto: 2000, total: 20000, fecha_entrega: '2026-11-20', cliente_nuevo: false,
  }));
  assert.ok(!('Potes de ½ kilo' in l));
  assert.equal(l['Ajuste'], 'Descuento de $2.000,00');
  assert.equal(l['Cliente'], 'Ana (DNI 1)');
});

test('un tipo desconocido devuelve una lista vacía y no rompe', () => {
  assert.deepEqual(A.lineasResumen('otro', {}), []);
  assert.deepEqual(A.lineasResumen('gasto', null).length >= 0, true);
});

test('título de cada tipo de propuesta', () => {
  assert.equal(A.tituloDe('cierre'), 'Cierre diario');
  assert.equal(A.tituloDe('gasto'), 'Gasto general');
  assert.equal(A.tituloDe('delivery'), 'Pedido de delivery');
});

test('estado de la propuesta en palabras de la propietaria', () => {
  assert.equal(A.estadoDe('pendiente').texto, 'Pendiente: confirmala para guardarla');
  assert.equal(A.estadoDe('confirmada').texto, 'Guardada');
  assert.equal(A.estadoDe('cancelada').texto, 'Cancelada, no se guardó nada');
  assert.equal(A.estadoDe('vencida').texto, 'Venció, pedila de nuevo');
  assert.match(A.estadoDe('fallida').texto, /No se pudo guardar/);
  assert.equal(A.estadoDe('pendiente').clase, 'pendiente');
});

test('historial: manda como máximo los últimos 20 mensajes, solo rol y texto, y empieza con uno del usuario', () => {
  const m = [];
  for (let i = 0; i < 30; i++) m.push({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i, propuestas: [{ id: 'x' }], extra: 1 });
  const h = A.historialParaEnviar(m);
  assert.ok(h.length <= 20);
  assert.equal(h[0].role, 'user');
  assert.deepEqual(Object.keys(h[0]).sort(), ['content', 'role']);
  assert.equal(h.at(-1).content, 'm29');
});

test('historial: ignora los mensajes que son avisos de error de la pantalla', () => {
  const h = A.historialParaEnviar([{ role: 'user', content: 'hola' }, { role: 'assistant', content: 'Hola' }, { role: 'error', content: 'sin conexión' }, { role: 'user', content: 'ayer?' }]);
  assert.deepEqual(h.map(x => x.role), ['user', 'assistant', 'user']);
});

test('actividad: describe en español qué hizo el asistente y cómo salió', () => {
  assert.equal(A.textoActividad({ accion: 'consulta', resultado: 'ok', detalle: '¿cuánto vendimos?' }), 'Consulta: ¿cuánto vendimos?');
  assert.equal(A.textoActividad({ accion: 'propuesta_creada', resultado: 'ok', detalle: 'Propuesta de gasto' }), 'Preparó una propuesta de gasto');
  assert.equal(A.textoActividad({ accion: 'gasto_confirmado', resultado: 'ok' }), 'Gasto guardado');
  assert.equal(A.textoActividad({ accion: 'cierre_confirmado', resultado: 'error' }), 'Cierre: no se pudo guardar');
  assert.equal(A.textoActividad({ accion: 'delivery_cancelado', resultado: 'cancelado' }), 'Pedido de delivery: cancelado');
  assert.equal(A.textoActividad({ accion: 'rara', resultado: 'ok', detalle: 'x' }), 'rara');
  assert.equal(A.textoCanal('telegram'), 'Telegram');
  assert.equal(A.textoCanal('panel'), 'Panel');
});

test('auditoría: describe origen, pasos, duración y estado', () => {
  assert.deepEqual(A.filaAuditoria({ origen: 'telegram', pasos: 1, latencia_ms: 1540, estado: 'ok', motivo: '' }), ['Telegram', '1 paso', '1,5 s', 'Correcta', '—']);
  assert.deepEqual(A.filaAuditoria({ origen: 'panel', pasos: 2, latencia_ms: 0, estado: 'circuit_breaker', motivo: 'repeticion' }), ['Panel', '2 pasos', '0 s', 'Cortada (pedido repetido)', '—']);
});
