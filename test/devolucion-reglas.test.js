// D1 · Devolución de mercadería: cómo cuenta en la caja y en las utilidades (spec-devolucion §3).
const test = require('node:test');
const assert = require('node:assert');
const srv = require('../src/caja-reglas');
const ui = require('../public/static/caja-calculo.js');

// Ejemplo del spec: fondo 0, ventas 80.000 en efectivo + 20.000 por transferencia, gastos 10.000, devolución 20.000.
const ejemplo = (over = {}) => ({
  fondoInicial: 0, bowlsEfectivo: 8, bowlsTransferencia: 2, precioEfectivo: 1000000, precioTransferencia: 1000000,
  gastos: 1000000, efectivoContado: 9000000, devolucion: 2000000, devolucionMedio: 'efectivo', ...over,
});

test('devolución en efectivo: entra en la caja, no es una venta y suma a la utilidad relativa', () => {
  const c = srv.calcularCierre(ejemplo());
  assert.equal(c.efectivoEsperado, 9000000);
  assert.equal(c.diferencia, 0);
  assert.equal(c.ventas, 10000000);
  assert.equal(c.utilidad, 9000000, 'antes de devoluciones');
  assert.equal(c.utilidadRelativa, 11000000);
});

test('devolución por transferencia: no entra en la caja y la utilidad relativa es la misma', () => {
  const c = srv.calcularCierre(ejemplo({ devolucionMedio: 'transferencia', efectivoContado: 7000000 }));
  assert.equal(c.efectivoEsperado, 7000000);
  assert.equal(c.diferencia, 0);
  assert.equal(c.utilidadRelativa, 11000000);
});

test('sin devolución, la cuenta es la de siempre', () => {
  const { devolucion, devolucionMedio, ...sin } = ejemplo({ efectivoContado: 7000000 });
  const c = srv.calcularCierre(sin);
  assert.deepEqual([c.efectivoEsperado, c.diferencia, c.utilidad, c.utilidadRelativa], [7000000, 0, 9000000, 9000000]);
});

test('la pantalla calcula la devolución igual que el servidor', () => {
  for (const devolucion of [0, 1, 2000000]) for (const devolucionMedio of ['', 'efectivo', 'transferencia']) {
    const e = ejemplo({ devolucion, devolucionMedio });
    assert.deepEqual(ui.calcularCierre(e), srv.calcularCierre(e), JSON.stringify(e));
  }
});

test('resultado del período: la utilidad relativa y el resultado incluyen las devoluciones', () => {
  const r = srv.calcularResultado({ ventasMayorista: 0, ventasMinorista: 10000000, gastosPuntosVenta: 1000000, devoluciones: 2000000, gastosGenerales: 3000000 });
  assert.deepEqual(r, { ventasTotales: 10000000, utilidadRelativa: 11000000, resultado: 8000000 });
});
