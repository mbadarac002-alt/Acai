// D11 · Criterios de 10.7 que no tenían cobertura directa en los tests de cada tarea.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-delivery-criterios-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); });

const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
const precios = (medio, kilo) => adm('/config', 'PUT', { ...cfgBase, precio_pote_medio: medio, precio_pote_kilo: kilo });

test('un pedido con ajuste conserva su subtotal, su ajuste y su total aunque cambien los precios de los potes', async () => {
  await precios(6000, 11000);
  const r = await adm('/delivery/pedidos', 'POST', {
    dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234',
    potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20', ajuste_tipo: 'descuento', ajuste_monto: 3000, ajuste_motivo: 'familiar',
  });
  assert.equal(r.status, 201);
  const creado = await r.json();
  await precios(9000, 15000);
  const f = (await (await adm('/delivery/pedidos?dni=30123456')).json()).find(p => p.id === creado.id);
  assert.deepEqual([f.subtotal, f.ajuste_tipo, f.ajuste_monto, f.total], [23000, 'descuento', 3000, 20000]);
});

test('cargar y cobrar delivery no cambia los números de mayorista, minorista ni gastos del resumen', async () => {
  const hoy = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const resumen = async () => (await (await adm(`/caja/resumen?desde=${hoy}&hasta=${hoy}`)).json()).periodos[0];
  await adm('/caja/gastos', 'POST', { fecha: hoy, monto: 4000, categoria_id: 1, nota: 'general' });
  const antes = await resumen();
  const r = await adm('/delivery/pedidos', 'POST', {
    dni: '31999888', nombre: 'Luis Gil', direccion: 'Mitre 10', telefono: '223 555-0000', potes_medio: 0, potes_kilo: 2, fecha_entrega: hoy,
  });
  const p = await r.json();
  await adm(`/delivery/pedidos/${p.id}`, 'PATCH', { estado: 'cobrado', pago_efectivo: p.total, pago_transferencia: 0 });
  const despues = await resumen();
  for (const k of Object.keys(antes).filter(k => !['delivery', 'ventas_totales', 'utilidad_antes_devoluciones', 'utilidad_relativa', 'resultado'].includes(k))) {
    assert.deepEqual(despues[k], antes[k], k);
  }
  assert.equal(despues.delivery.total, p.total);
  assert.equal(despues.ventas_totales, antes.ventas_totales + p.total);
  assert.equal(despues.resultado, antes.resultado + p.total);
});
