// D9 · Cuenta del reparto del cobro (efectivo + transferencia = total) y sintaxis de panel-comun.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pc = require('../public/static/panel-comun.js');
const { repartirCobro } = require('../src/delivery-reglas');

test('la forma de pago sale del reparto', () => {
  assert.equal(pc.formaDe(0, 0), 'contado');
  assert.equal(pc.formaDe(23000, 0), 'contado');
  assert.equal(pc.formaDe(0, 23000), 'transferencia');
  assert.equal(pc.formaDe(15000, 8000), 'combinado');
  assert.equal(pc.formaDe('12.5', '0'), 'contado');
});

test('en una combinación el otro monto se completa con lo que falta', () => {
  assert.equal(pc.completarResto(23000, 15000), 8000);
  assert.equal(pc.completarResto(23000, 0), 23000);
  assert.equal(pc.completarResto(23000, 23000), 0);
  assert.equal(pc.completarResto(23000, 30000), 0);        // nunca menos de 0
  assert.equal(pc.completarResto(100.1, 0.2), 99.9);       // sin errores de coma flotante
  assert.equal(pc.completarResto(0.3, 0.1), 0.2);
});

test('el reparto tiene que sumar exactamente el total, en centavos', () => {
  assert.deepEqual(pc.validarReparto(23000, 15000, 8000), { efectivo: 15000, transferencia: 8000 });
  assert.deepEqual(pc.validarReparto(23000, '23000', ''), { efectivo: 23000, transferencia: 0 });   // vacío = 0
  assert.deepEqual(pc.validarReparto(0.3, 0.1, 0.2), { efectivo: 0.1, transferencia: 0.2 });         // 0,1 + 0,2 = 0,3
  assert.deepEqual(pc.validarReparto(0, 0, 0), { efectivo: 0, transferencia: 0 });                   // pedido sin cargo
  for (const [e, t] of [[0, 0], [10000, 10000], [23000, 1], [-1000, 24000], ['x', 23000], [22999.99, 0]]) {
    assert.ok(pc.validarReparto(23000, e, t).error, `${e} + ${t}`);
  }
  assert.match(pc.validarReparto(23000, 1, 1).error, /\$23\.000,00/);
});

test('la pantalla valida el reparto igual que el servidor', () => {
  const totales = [0, 10000, 23000, 0.3, 12345.67];
  const montos = [0, 0.1, 0.2, 1, 8000, 10000, 12345.67, 23000, -5];
  let casos = 0;
  for (const total of totales) for (const e of montos) for (const t of montos) {
    const ui = pc.validarReparto(total, e, t);
    const srv = repartirCobro({ pago_efectivo: e, pago_transferencia: t }, Math.round(total * 100));
    assert.equal(!!ui.error, !!srv.error, `total ${total}: ${e} + ${t}`);
    if (!ui.error) assert.deepEqual([ui.efectivo * 100, ui.transferencia * 100].map(Math.round), [srv.efectivo, srv.transferencia]);
    casos++;
  }
  assert.ok(casos > 200);
});

test('los avisos y los errores', () => {
  assert.deepEqual(pc.erroresDe(['a', 'b']), ['a', 'b']);
  assert.match(pc.erroresDe(new TypeError('x'))[0], /conexión/);
  assert.equal(pc.pesosTexto(1234.5), '$1.234,50');
});

test('panel-comun.js no tiene errores de sintaxis', () => {
  const f = path.join(__dirname, '..', 'public', 'static', 'panel-comun.js');
  assert.doesNotThrow(() => new vm.Script(fs.readFileSync(f, 'utf8'), { filename: f }));
});
