// D8 · El total en vivo de la pantalla de delivery tiene que dar exactamente lo mismo que el servidor (que es quien guarda).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = require('../public/static/delivery-calculo.js');
const srv = require('../src/delivery-reglas');

test('la pantalla calcula igual que el servidor en muchos casos', () => {
  let casos = 0;
  for (const potesMedio of [0, 1, 2, 7, 50]) for (const potesKilo of [0, 1, 3, 50])
    for (const [precioMedio, precioKilo] of [[600000, 1100000], [123456, 99999], [1, 1]])
      for (const [ajusteTipo, ajusteMonto] of [[null, 0], ['descuento', 300000], ['descuento', 1], ['cargo', 200000], ['cargo', 12345]]) {
        const e = { potesMedio, potesKilo, precioMedio, precioKilo, ajusteTipo, ajusteMonto };
        assert.deepEqual(ui.calcularPedido(e), srv.calcularPedido(e), JSON.stringify(e));
        casos++;
      }
  assert.equal(casos, 300);
});

test('ejemplos del spec: 2 × 6.000 + 11.000 = 23.000; descuento 3.000 → 20.000; cargo 2.000 → 25.000', () => {
  const base = { potesMedio: 2, potesKilo: 1, precioMedio: 600000, precioKilo: 1100000 };
  assert.deepEqual(ui.calcularPedido({ ...base, ajusteTipo: null, ajusteMonto: 0 }), { subtotal: 2300000, total: 2300000 });
  assert.equal(ui.calcularPedido({ ...base, ajusteTipo: 'descuento', ajusteMonto: 300000 }).total, 2000000);
  assert.equal(ui.calcularPedido({ ...base, ajusteTipo: 'cargo', ajusteMonto: 200000 }).total, 2500000);
  assert.equal(ui.calcularPedido({ ...base, ajusteTipo: 'descuento', ajusteMonto: 2300000 }).total, 0);
});

test('un descuento mayor al subtotal da el mismo error que el servidor; igual al subtotal se acepta', () => {
  for (const [monto, subtotal] of [[2300001, 2300000], [2300000, 2300000], [1, 0], [0, 0], [500, 2300000]]) {
    const a = { tipo: 'descuento', monto };
    assert.equal(ui.errorDescuento(a, subtotal), srv.errorDescuento(a, subtotal), `${monto} / ${subtotal}`);
  }
  assert.equal(ui.errorDescuento({ tipo: 'cargo', monto: 9e9 }, 100), null);
  assert.equal(ui.errorDescuento({ tipo: null, monto: 0 }, 100), null);
});

test('los precios faltantes dan el mismo aviso que el servidor', () => {
  for (const potesMedio of [0, 2]) for (const potesKilo of [0, 1])
    for (const precioMedio of [0, 600000]) for (const precioKilo of [0, 1100000]) {
      const e = { potesMedio, potesKilo, precioMedio, precioKilo };
      assert.equal(ui.errorPreciosFaltantes(e), srv.errorPreciosFaltantes(e), JSON.stringify(e));
    }
});

test('conversión de pesos a centavos igual que el servidor', () => {
  const { aCentavos } = require('../src/caja-reglas');
  for (const v of [0, 1, 6000, 1234.56, '2500.5', 0.1 + 0.2, '12.345']) assert.equal(ui.aCentavos(v), aCentavos(v), String(v));
});

test('las cantidades del formulario: enteros positivos, lo demás cuenta como 0', () => {
  assert.equal(ui.cantidadDe('3'), 3);
  assert.equal(ui.cantidadDe(' 12 '), 12);
  for (const v of ['', '  ', null, undefined, 'x', '-2', '1.5', '0']) assert.equal(ui.cantidadDe(v), 0, String(v));
});

test('los archivos JavaScript de la pantalla no tienen errores de sintaxis', () => {
  const dir = path.join(__dirname, '..', 'public', 'static');
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    assert.doesNotThrow(() => new vm.Script(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f }), f);
  }
});
