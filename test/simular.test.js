// C1 · Modo "simular" (spec del asistente de la propietaria, RA-1): con ?simular=1 las cargas se validan y se calculan
// exactamente igual que al guardar, pero no se guarda nada. Es lo que usa el asistente para armar la propuesta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-simular-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const { ahoraLocal } = require('../src/reglas');
const { db } = require('../src/db');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); });

const hoy = ahoraLocal().fecha;
const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
const contar = (t) => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
const config = (extra) => adm('/config', 'PUT', { ...cfgBase, ...extra });

const cierre = (over = {}) => ({ punto_venta_id: 1, fecha: '2026-11-10', tipo: 'trabajado', fondo_inicial: 0, bowls_efectivo: 1, bowls_transferencia: 1, gastos: 0, efectivo_contado: 2000, ...over });
const gasto = (over = {}) => ({ fecha: hoy, monto: 5000, categoria_id: 1, nota: 'bolsas', ...over });
const delivery = (over = {}) => ({ dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234', potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20', ...over });

// Precios que usan los tres ejemplos (bowl $2.000 en efectivo y transferencia; potes de ½ kilo $6.000 y de 1 kilo $11.000).
test.before(async () => {
  await new Promise(r => { const esperar = () => (base ? r() : setImmediate(esperar)); esperar(); });
  await config({ precio_bowl_efectivo: 2000, precio_bowl_transferencia: 2000, precio_bowl_desde: '2026-01-01', precio_pote_medio: 6000, precio_pote_kilo: 11000 });
});

// ---------- Cierres ----------
test('cierre: simular devuelve 200 con lo que se calcularía y no guarda nada', async () => {
  const antes = contar('cierres_caja');
  const r = await adm('/caja/cierres?simular=1', 'POST', cierre());
  assert.equal(r.status, 200);
  const c = await r.json();
  assert.equal(c.simulado, true);
  assert.equal(c.id, null);
  assert.equal(c.punto_venta, 'Miramar 1');
  assert.equal(c.ingresos_efectivo, 2000);
  assert.equal(c.efectivo_esperado, 2000);
  assert.equal(c.diferencia, 0);
  assert.equal(c.ventas, 4000);
  assert.equal(contar('cierres_caja'), antes);
});

test('cierre: lo simulado es igual a lo que se guarda después', async () => {
  const s = await (await adm('/caja/cierres?simular=1', 'POST', cierre())).json();
  const g = await (await adm('/caja/cierres', 'POST', cierre())).json();
  const { simulado, id, creado_en, actualizado_en, ...restoS } = s;
  const { id: id2, creado_en: c2, actualizado_en: a2, ...restoG } = g;
  assert.deepEqual(restoS, restoG);
  assert.ok(id2);
});

test('cierre: simular da los mismos errores que guardar (duplicado 409, diferencia sin nota 400, datos inválidos 400)', async () => {
  const antes = contar('cierres_caja');
  let r = await adm('/caja/cierres?simular=1', 'POST', cierre());           // ya existe uno de ese día
  assert.equal(r.status, 409);
  r = await adm('/caja/cierres?simular=1', 'POST', cierre({ fecha: '2026-11-11', efectivo_contado: 1000 }));
  assert.equal(r.status, 400);
  assert.match((await r.json()).errores.join(' '), /diferencia/i);
  r = await adm('/caja/cierres?simular=1', 'POST', cierre({ punto_venta_id: 99, fecha: '2026-11-12' }));
  assert.equal(r.status, 404);
  r = await adm('/caja/cierres?simular=1', 'POST', cierre({ fecha: 'mañana' }));
  assert.equal(r.status, 400);
  assert.equal(contar('cierres_caja'), antes);
});

// ---------- Gastos ----------
test('gasto: simular devuelve 200 con la categoría y el tipo, y no guarda nada', async () => {
  const antes = contar('gastos_generales');
  const r = await adm('/caja/gastos?simular=1', 'POST', gasto());
  assert.equal(r.status, 200);
  const g = await r.json();
  assert.equal(g.simulado, true);
  assert.equal(g.id, null);
  assert.equal(g.monto, 5000);
  assert.ok(g.categoria && g.tipo);
  assert.equal(contar('gastos_generales'), antes);
});

test('gasto: simular da los mismos errores que guardar', async () => {
  const antes = contar('gastos_generales');
  const r = await adm('/caja/gastos?simular=1', 'POST', gasto({ monto: -3, categoria_id: 999 }));
  assert.equal(r.status, 400);
  assert.ok((await r.json()).errores.length >= 2);
  assert.equal(contar('gastos_generales'), antes);
});

// ---------- Delivery ----------
test('delivery: simular devuelve 200 con subtotal y total, avisa si el cliente es nuevo, y no guarda nada (ni el cliente)', async () => {
  const antes = [contar('pedidos_delivery'), contar('clientes_delivery')];
  const r = await adm('/delivery/pedidos?simular=1', 'POST', delivery());
  assert.equal(r.status, 200);
  const p = await r.json();
  assert.equal(p.simulado, true);
  assert.equal(p.id, null);
  assert.equal(p.subtotal, 23000);
  assert.equal(p.total, 23000);
  assert.equal(p.estado, 'recibido');
  assert.equal(p.cliente_nuevo, true);
  assert.deepEqual([contar('pedidos_delivery'), contar('clientes_delivery')], antes);
});

test('delivery: con un cliente que ya existe, cliente_nuevo es false; y simular da los mismos errores que guardar', async () => {
  assert.equal((await adm('/delivery/pedidos', 'POST', delivery())).status, 201);
  const antes = contar('pedidos_delivery');
  const ok = await (await adm('/delivery/pedidos?simular=1', 'POST', delivery())).json();
  assert.equal(ok.cliente_nuevo, false);
  const mal = await adm('/delivery/pedidos?simular=1', 'POST', delivery({ potes_medio: 0, potes_kilo: 0 }));
  assert.equal(mal.status, 400);
  const sinPrecio = await adm('/delivery/pedidos?simular=1', 'POST', delivery({ ajuste_tipo: 'descuento', ajuste_monto: 99999, ajuste_motivo: 'x' }));
  assert.equal(sinPrecio.status, 400);
  assert.equal(contar('pedidos_delivery'), antes);
});

// ---------- Común ----------
test('sin el parámetro simular, todo sigue guardando (201); simular=0 o vacío no simula', async () => {
  const antes = contar('gastos_generales');
  assert.equal((await adm('/caja/gastos', 'POST', gasto())).status, 201);
  assert.equal((await adm('/caja/gastos?simular=0', 'POST', gasto())).status, 201);
  assert.equal(contar('gastos_generales'), antes + 2);
});

test('simular también exige autenticación', async () => {
  const r = await fetch(base + '/api/admin/caja/gastos?simular=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(gasto()) });
  assert.equal(r.status, 401);
});
