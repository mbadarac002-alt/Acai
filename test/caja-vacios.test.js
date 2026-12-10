// En el panel, un casillero de monto o de bowls que queda vacío vale 0 (salvo el efectivo contado).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ui = require('../public/static/caja-calculo.js');

test('vacío vale 0; lo escrito se respeta; algo mal escrito no se convierte en 0', () => {
  assert.equal(ui.vacioEsCero('', false), '0');
  assert.equal(ui.vacioEsCero('   ', false), '0');
  assert.equal(ui.vacioEsCero('8', false), '8');
  assert.equal(ui.vacioEsCero('', true), '', 'el navegador deja vacío el valor de un número mal escrito: lo rechaza el servidor');
});

test('el panel lo aplica a fondo, bowls y gastos, y no al efectivo contado', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'static', 'caja.js'), 'utf8');
  for (const id of ['c_fondo', 'c_bowls_ef', 'c_bowls_tr', 'c_gastos']) assert.ok(js.includes(`oCero('${id}')`), id);
  assert.ok(!js.includes("oCero('c_contado')"));
});

test('el listado muestra el detalle de los gastos', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'static', 'caja.js'), 'utf8');
  assert.ok(js.includes('n.textContent = c.nota_gastos'));
});

test('al cambiar un dato del cierre se borra el mensaje anterior, que ya no corresponde', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'static', 'caja.js'), 'utf8');
  assert.ok(js.includes("el('cierreForm').addEventListener('input', () => { el('cierreMsg').innerHTML = ''; });"));
});
