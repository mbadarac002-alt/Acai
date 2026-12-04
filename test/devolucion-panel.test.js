// D3 · Devolución de mercadería en el panel: campos, y la tarjeta de carros de Inicio (spec-devolucion §2 y §4).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const I = require('../public/static/inicio-calculo.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');

test('el formulario del cierre tiene los datos de la devolución y las dos utilidades', () => {
  for (const id of ['c_devolucion_box', 'c_devolucion', 'c_devolucion_medio', 'c_devolucion_motivo', 'c_devolucion_aviso', 'k_devolucion', 'k_utilidad_relativa']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
});

test('Inicio: la tarjeta de carros informa las devoluciones solo si las hay', () => {
  const periodo = devoluciones => ({ minorista: { ventas_total: 100000, gastos: 10000, devoluciones, utilidad_relativa: 90000 + devoluciones, puntos: [] } });
  const con = I.tarjetaCarros(periodo(20000), {});
  assert.deepEqual([con.devoluciones, con.utilidad], [20000, 110000]);
  assert.equal('devoluciones' in I.tarjetaCarros(periodo(0), {}), false);
});
