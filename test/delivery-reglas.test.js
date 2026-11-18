// D2 · Reglas puras del delivery (spec 10.3). Montos en centavos; las entradas de la API llegan en pesos.
// Ejemplos del spec: pote de ½ kilo $6.000 y pote de 1 kilo $11.000.
const test = require('node:test');
const assert = require('node:assert');
const {
  MAX_POTES, MAX_OBSERVACIONES, MAX_MOTIVO_AJUSTE,
  subtotalDe, totalDe, calcularPedido, normalizarAjuste, errorDescuento, validarCantidades, validarContacto,
  validarFechaEntrega, validarObservaciones, errorPreciosFaltantes, repartirCobro, validarDatosPedido,
} = require('../src/delivery-reglas');

const P = { precioMedio: 600000, precioKilo: 1100000 };

// ---- Subtotal y total ----
test('subtotal: 2 potes de ½ kilo × $6.000 + 1 de 1 kilo × $11.000 = $23.000', () => {
  assert.equal(subtotalDe({ potesMedio: 2, potesKilo: 1, ...P }), 2300000);
});
test('subtotal: solo de un tipo', () => {
  assert.equal(subtotalDe({ potesMedio: 0, potesKilo: 2, ...P }), 2200000);
  assert.equal(subtotalDe({ potesMedio: 3, potesKilo: 0, ...P }), 1800000);
});
test('total: sin ajuste es igual al subtotal', () => {
  assert.equal(totalDe(2300000, null, 0), 2300000);
});
test('total: descuento de $3.000 → $20.000 y cargo de $2.000 → $25.000', () => {
  assert.equal(totalDe(2300000, 'descuento', 300000), 2000000);
  assert.equal(totalDe(2300000, 'cargo', 200000), 2500000);
});
test('total: un descuento igual al subtotal deja el total en 0 (regalo)', () => {
  assert.equal(totalDe(2300000, 'descuento', 2300000), 0);
});
test('calcularPedido devuelve subtotal y total', () => {
  assert.deepEqual(calcularPedido({ potesMedio: 2, potesKilo: 1, ...P, ajusteTipo: 'descuento', ajusteMonto: 300000 }), { subtotal: 2300000, total: 2000000 });
  assert.deepEqual(calcularPedido({ potesMedio: 2, potesKilo: 1, ...P, ajusteTipo: null, ajusteMonto: 0 }), { subtotal: 2300000, total: 2300000 });
});

// ---- Ajuste ----
test('ajuste: vacío o ausente es "sin ajuste"', () => {
  const vacio = { errores: [], ajuste: { tipo: null, monto: 0, motivo: '' } };
  assert.deepEqual(normalizarAjuste({}), vacio);
  assert.deepEqual(normalizarAjuste({ ajuste_tipo: '', ajuste_monto: '', ajuste_motivo: '' }), vacio);
  assert.deepEqual(normalizarAjuste({ ajuste_tipo: null, ajuste_monto: null, ajuste_motivo: null }), vacio);
  assert.deepEqual(normalizarAjuste(undefined), vacio);
});
test('ajuste: descuento y cargo válidos (monto en pesos pasa a centavos, motivo recortado)', () => {
  assert.deepEqual(normalizarAjuste({ ajuste_tipo: 'descuento', ajuste_monto: 3000, ajuste_motivo: ' familiar ' }),
    { errores: [], ajuste: { tipo: 'descuento', monto: 300000, motivo: 'familiar' } });
  assert.deepEqual(normalizarAjuste({ ajuste_tipo: 'cargo', ajuste_monto: '2000', ajuste_motivo: 'distancia' }),
    { errores: [], ajuste: { tipo: 'cargo', monto: 200000, motivo: 'distancia' } });
  assert.equal(normalizarAjuste({ ajuste_tipo: 'cargo', ajuste_monto: '1234.56', ajuste_motivo: 'x' }).ajuste.monto, 123456);
});
test('ajuste: errores de tipo, monto y motivo', () => {
  const casos = [
    [{ ajuste_tipo: 'regalo', ajuste_monto: 100, ajuste_motivo: 'x' }, /tipo/i],
    [{ ajuste_tipo: 'descuento', ajuste_monto: 100, ajuste_motivo: '' }, /motivo/i],
    [{ ajuste_tipo: 'descuento', ajuste_monto: 100, ajuste_motivo: '   ' }, /motivo/i],
    [{ ajuste_tipo: 'descuento', ajuste_monto: 0, ajuste_motivo: 'x' }, /monto/i],
    [{ ajuste_tipo: 'descuento', ajuste_monto: -5, ajuste_motivo: 'x' }, /monto/i],
    [{ ajuste_tipo: 'cargo', ajuste_monto: 'abc', ajuste_motivo: 'x' }, /monto/i],
    [{ ajuste_tipo: 'cargo', ajuste_motivo: 'x' }, /monto/i],
    [{ ajuste_tipo: 'cargo', ajuste_monto: 0.001, ajuste_motivo: 'x' }, /monto/i],
    [{ ajuste_tipo: 'cargo', ajuste_monto: 5000000000, ajuste_motivo: 'x' }, /monto/i],
    [{ ajuste_monto: 500 }, /tipo/i],
    [{ ajuste_motivo: 'familiar' }, /tipo/i],
    [{ ajuste_tipo: 'cargo', ajuste_monto: 500, ajuste_motivo: 'x'.repeat(MAX_MOTIVO_AJUSTE + 1) }, new RegExp(String(MAX_MOTIVO_AJUSTE))],
  ];
  for (const [entrada, patron] of casos) {
    const { errores } = normalizarAjuste(entrada);
    assert.ok(errores.length > 0 && errores.some(e => patron.test(e)), `${JSON.stringify(entrada)} -> ${errores}`);
  }
});
test('ajuste: un descuento no puede superar el subtotal, pero sí igualarlo', () => {
  const d = m => ({ tipo: 'descuento', monto: m, motivo: 'x' });
  assert.equal(errorDescuento(d(2300000), 2300000), null);
  assert.equal(errorDescuento(d(300000), 2300000), null);
  assert.match(errorDescuento(d(2300001), 2300000), /descuento.*subtotal/i);
  // el cargo y la ausencia de ajuste no tienen ese límite
  assert.equal(errorDescuento({ tipo: 'cargo', monto: 99999999, motivo: 'x' }, 2300000), null);
  assert.equal(errorDescuento({ tipo: null, monto: 0, motivo: '' }, 2300000), null);
});

// ---- Cantidades ----
test('cantidades: enteros de 0 a 50, un valor vacío cuenta como 0', () => {
  assert.deepEqual(validarCantidades({ potes_medio: 2, potes_kilo: 1 }), { errores: [], potesMedio: 2, potesKilo: 1 });
  assert.deepEqual(validarCantidades({ potes_medio: '3', potes_kilo: '' }), { errores: [], potesMedio: 3, potesKilo: 0 });
  assert.deepEqual(validarCantidades({ potes_kilo: 50 }), { errores: [], potesMedio: 0, potesKilo: 50 });
  assert.equal(MAX_POTES, 50);
});
test('cantidades: errores (ninguno, negativo, decimal, texto, más de 50)', () => {
  const casos = [
    [{}, /al menos un pote/i],
    [{ potes_medio: 0, potes_kilo: 0 }, /al menos un pote/i],
    [{ potes_medio: -1, potes_kilo: 2 }, /½ kilo/],
    [{ potes_medio: 1, potes_kilo: 1.5 }, /1 kilo/],
    [{ potes_medio: 'muchos', potes_kilo: 1 }, /½ kilo/],
    [{ potes_medio: 51, potes_kilo: 0 }, /50/],
    [{ potes_medio: 0, potes_kilo: 51 }, /50/],
  ];
  for (const [entrada, patron] of casos) {
    const { errores } = validarCantidades(entrada);
    assert.ok(errores.some(e => patron.test(e)), `${JSON.stringify(entrada)} -> ${errores}`);
  }
});

// ---- Contacto ----
test('contacto: DNI sin puntos, datos recortados', () => {
  const r = validarContacto({ dni: '30.123.456', nombre: '  Ana Pérez ', direccion: ' Calle 1 123 ', telefono: ' 11 5555-1234 ' });
  assert.deepEqual(r, { errores: [], datos: { dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234' } });
});
test('contacto: errores del DNI, el nombre, la dirección y el teléfono (mismas reglas que el mayorista)', () => {
  const ok = { dni: '30123456', nombre: 'Ana', direccion: 'Calle 1', telefono: '11 5555-1234' };
  const casos = [
    [{ ...ok, dni: '123456' }, /DNI/], [{ ...ok, dni: '1234567890' }, /DNI/], [{ ...ok, dni: '' }, /DNI/],
    [{ ...ok, nombre: '  ' }, /nombre/i], [{ ...ok, direccion: '' }, /dirección/i],
    [{ ...ok, telefono: '12' }, /teléfono/i], [{ ...ok, telefono: 'abc-defg' }, /teléfono/i],
  ];
  for (const [entrada, patron] of casos) {
    const { errores } = validarContacto(entrada);
    assert.ok(errores.some(e => patron.test(e)), `${JSON.stringify(entrada)} -> ${errores}`);
  }
  assert.equal(validarContacto({}).errores.length, 4);
});

// ---- Fecha de entrega y observaciones ----
test('fecha de entrega: obligatoria y real; puede ser pasada o futura', () => {
  for (const f of ['2026-11-20', '2020-01-01', '2999-12-31']) assert.equal(validarFechaEntrega(f), null, f);
  assert.match(validarFechaEntrega(''), /obligatoria/i);
  assert.match(validarFechaEntrega(undefined), /obligatoria/i);
  for (const f of ['2026-02-30', '20/11/2026', 'mañana', '2026-13-01']) assert.match(validarFechaEntrega(f), /inválida/i, f);
});
test('observaciones: opcionales, recortadas y hasta 300 caracteres', () => {
  assert.deepEqual(validarObservaciones(undefined), { errores: [], texto: '' });
  assert.deepEqual(validarObservaciones('  tocar timbre 2B '), { errores: [], texto: 'tocar timbre 2B' });
  assert.deepEqual(validarObservaciones('x'.repeat(MAX_OBSERVACIONES)).errores, []);
  assert.match(validarObservaciones('x'.repeat(MAX_OBSERVACIONES + 1)).errores[0], /300/);
});

// ---- Precios faltantes ----
test('precios: hace falta el de cada tipo de pote que se pide', () => {
  assert.equal(errorPreciosFaltantes({ potesMedio: 2, potesKilo: 1, ...P }), null);
  // solo kilo configurado y solo se pide kilo
  assert.equal(errorPreciosFaltantes({ potesMedio: 0, potesKilo: 2, precioMedio: 0, precioKilo: 1100000 }), null);
  // se pide ½ kilo sin precio
  assert.match(errorPreciosFaltantes({ potesMedio: 1, potesKilo: 2, precioMedio: 0, precioKilo: 1100000 }), /Configurá el precio del pote de ½ kilo/);
  // se pide 1 kilo sin precio
  assert.match(errorPreciosFaltantes({ potesMedio: 0, potesKilo: 1, precioMedio: 600000, precioKilo: 0 }), /1 kilo/);
  // faltan los dos
  const dos = errorPreciosFaltantes({ potesMedio: 1, potesKilo: 1, precioMedio: 0, precioKilo: 0 });
  assert.ok(/½ kilo/.test(dos) && /1 kilo/.test(dos));
});

// ---- Reparto del cobro ----
test('cobro: contado, transferencia o combinación que suma el total', () => {
  assert.deepEqual(repartirCobro({ pago_efectivo: 23000 }, 2300000), { efectivo: 2300000, transferencia: 0 });
  assert.deepEqual(repartirCobro({ pago_transferencia: 23000 }, 2300000), { efectivo: 0, transferencia: 2300000 });
  assert.deepEqual(repartirCobro({ pago_efectivo: 15000, pago_transferencia: 8000 }, 2300000), { efectivo: 1500000, transferencia: 800000 });
  assert.deepEqual(repartirCobro({ pago_efectivo: '15000', pago_transferencia: '' }, 1500000), { efectivo: 1500000, transferencia: 0 });
});
test('cobro: los centavos se comparan sin errores de coma flotante', () => {
  assert.deepEqual(repartirCobro({ pago_efectivo: 1200.1, pago_transferencia: 1799.9 }, 300000), { efectivo: 120010, transferencia: 179990 });
  assert.deepEqual(repartirCobro({ pago_efectivo: 0.1, pago_transferencia: 0.2 }, 30), { efectivo: 10, transferencia: 20 });
});
test('cobro: errores (no suma el total, negativo, texto, sin montos)', () => {
  assert.match(repartirCobro({ pago_efectivo: 10000, pago_transferencia: 5000 }, 2300000).error, /deben sumar el total/i);
  assert.match(repartirCobro({}, 2300000).error, /deben sumar el total/i);
  assert.match(repartirCobro({ pago_efectivo: 24000, pago_transferencia: -1000 }, 2300000).error, /mayores o iguales a 0/i);
  assert.match(repartirCobro({ pago_efectivo: 'abc' }, 2300000).error, /mayores o iguales a 0/i);
});
test('cobro: un pedido de total 0 se cobra sin montos', () => {
  assert.deepEqual(repartirCobro({}, 0), { efectivo: 0, transferencia: 0 });
  assert.deepEqual(repartirCobro({ pago_efectivo: 0, pago_transferencia: '' }, 0), { efectivo: 0, transferencia: 0 });
  assert.match(repartirCobro({ pago_efectivo: 1000 }, 0).error, /deben sumar el total/i);
});

// ---- Datos completos del pedido ----
const cuerpo = (over = {}) => ({
  dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234',
  potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20', ...over,
});
test('datos del pedido: un cuerpo válido se normaliza (el total enviado se ignora)', () => {
  const r = validarDatosPedido(cuerpo({ total: 1, observaciones: ' timbre ', ajuste_tipo: 'descuento', ajuste_monto: 3000, ajuste_motivo: 'familiar' }));
  assert.deepEqual(r.errores, []);
  assert.deepEqual(r.datos, {
    contacto: { dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234' },
    potesMedio: 2, potesKilo: 1, fechaEntrega: '2026-11-20', observaciones: 'timbre',
    ajuste: { tipo: 'descuento', monto: 300000, motivo: 'familiar' },
  });
  assert.ok(!('total' in r.datos));
});
test('datos del pedido: reúne todos los errores de una vez', () => {
  const r = validarDatosPedido({});
  assert.ok(r.errores.length >= 6, r.errores.join(' | '));
  const r2 = validarDatosPedido(cuerpo({ dni: '1', potes_medio: 0, potes_kilo: 0, fecha_entrega: '', ajuste_tipo: 'regalo' }));
  for (const patron of [/DNI/, /al menos un pote/i, /obligatoria/i, /tipo/i]) assert.ok(r2.errores.some(e => patron.test(e)), String(patron));
});
test('datos del pedido: sin ajuste ni observaciones', () => {
  const r = validarDatosPedido(cuerpo());
  assert.deepEqual(r.datos.ajuste, { tipo: null, monto: 0, motivo: '' });
  assert.equal(r.datos.observaciones, '');
});
