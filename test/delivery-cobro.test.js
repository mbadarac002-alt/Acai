// D6 · Estados y cobro de pedidos de delivery, y corrección del cobro (spec 10.3 RD-4 y RD-5, y 10.5).
// Ejemplos: pote de ½ kilo $6.000 y pote de 1 kilo $11.000; el pedido de ejemplo es de $23.000.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-delivery-cobro-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const { db } = require('../src/db');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  await adm('/config', 'PUT', { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com', precio_pote_medio: 6000, precio_pote_kilo: 11000 });
});
test.after(() => { server.close(); });

let dniSeq = 40000000;
const crear = async (over = {}) => {
  const r = await adm('/delivery/pedidos', 'POST', {
    dni: String(dniSeq++), nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234',
    potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20', ...over,
  });
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  return r.json();
};
const estado = (id, body) => adm('/delivery/pedidos/' + id, 'PATCH', body);
const corregir = (id, body) => adm('/delivery/pedidos/' + id + '/cobro', 'PATCH', body);
const leer = id => ({ ...db.prepare('SELECT * FROM pedidos_delivery WHERE id = ?').get(id) });
const errores = async r => (await r.json()).errores.join(' | ');

// ---- Estados ----
test('de recibido a entregado y de vuelta, sin tocar los pagos', async () => {
  const p = await crear();
  let r = await estado(p.id, { estado: 'entregado' });
  assert.equal(r.status, 200);
  let n = await r.json();
  assert.deepEqual([n.id, n.estado, n.pago_efectivo, n.pago_transferencia, n.fecha_cobro], [p.id, 'entregado', 0, 0, null]);
  n = await (await estado(p.id, { estado: 'recibido' })).json();
  assert.equal(n.estado, 'recibido');
  assert.equal((await estado(p.id, { estado: 'recibido' })).status, 200, 'repetir el mismo estado es válido');
});

test('los montos enviados con un estado que no es cobrado se ignoran', async () => {
  const p = await crear();
  const n = await (await estado(p.id, { estado: 'entregado', pago_efectivo: 100, pago_transferencia: 50 })).json();
  assert.deepEqual([n.pago_efectivo, n.pago_transferencia], [0, 0]);
});

test('un estado inválido responde 400 y no cambia nada', async () => {
  const p = await crear();
  for (const body of [{ estado: 'en_proceso' }, { estado: 'cancelado' }, {}, { estado: '' }]) {
    assert.equal((await estado(p.id, body)).status, 400, JSON.stringify(body));
  }
  assert.equal(leer(p.id).estado, 'recibido');
});

// ---- Cobro ----
test('cobrar en efectivo: se guarda el pago, la fecha de cobro y el estado cobrado', async () => {
  const p = await crear();
  const r = await estado(p.id, { estado: 'cobrado', pago_efectivo: 23000 });
  assert.equal(r.status, 200);
  const n = await r.json();
  assert.deepEqual([n.estado, n.pago_efectivo, n.pago_transferencia], ['cobrado', 23000, 0]);
  assert.match(n.fecha_cobro, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(n.cobro_corregido_en, null);
  const f = leer(p.id);
  assert.deepEqual([f.pago_efectivo, f.pago_transferencia], [2300000, 0], 'en centavos');
});

test('cobrar por transferencia (el otro monto puede omitirse)', async () => {
  const p = await crear();
  const n = await (await estado(p.id, { estado: 'cobrado', pago_transferencia: 23000 })).json();
  assert.deepEqual([n.pago_efectivo, n.pago_transferencia], [0, 23000]);
});

test('cobrar con una combinación: 15.000 en efectivo + 8.000 por transferencia', async () => {
  const p = await crear();
  const n = await (await estado(p.id, { estado: 'cobrado', pago_efectivo: 15000, pago_transferencia: 8000 })).json();
  assert.deepEqual([n.estado, n.pago_efectivo, n.pago_transferencia], ['cobrado', 15000, 8000]);
});

test('los montos con centavos se comparan sin errores de redondeo (1.200,50 + 1.799,50 = 3.000)', async () => {
  const p = await crear({ ajuste_tipo: 'descuento', ajuste_monto: 20000, ajuste_motivo: 'prueba' }); // total 3.000
  assert.equal(p.total, 3000);
  const n = await (await estado(p.id, { estado: 'cobrado', pago_efectivo: '1200.50', pago_transferencia: 1799.5 })).json();
  assert.deepEqual([n.pago_efectivo, n.pago_transferencia], [1200.5, 1799.5]);
});

test('se puede cobrar desde recibido o desde entregado', async () => {
  const a = await crear();
  assert.equal((await estado(a.id, { estado: 'cobrado', pago_efectivo: 23000 })).status, 200);
  const b = await crear();
  await estado(b.id, { estado: 'entregado' });
  assert.equal((await estado(b.id, { estado: 'cobrado', pago_transferencia: 23000 })).status, 200);
});

test('cobrar sin montos, o con montos que no suman el total, negativos o inválidos, responde 400 y no cambia nada', async () => {
  const p = await crear();
  const casos = [
    [{ estado: 'cobrado' }, /deben sumar el total/i],
    [{ estado: 'cobrado', pago_efectivo: 10000, pago_transferencia: 5000 }, /deben sumar el total/i],
    [{ estado: 'cobrado', pago_efectivo: 24000, pago_transferencia: -1000 }, /mayores o iguales a 0/i],
    [{ estado: 'cobrado', pago_efectivo: 'abc' }, /mayores o iguales a 0/i],
    [{ estado: 'cobrado', pago_efectivo: 23000, pago_transferencia: 1 }, /deben sumar el total/i],
  ];
  for (const [body, patron] of casos) {
    const r = await estado(p.id, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(await errores(r), patron);
  }
  const f = leer(p.id);
  assert.deepEqual([f.estado, f.pago_efectivo, f.pago_transferencia, f.fecha_cobro], ['recibido', 0, 0, null]);
});

test('un pedido regalado (total 0) se cobra sin montos y los pagos quedan en 0', async () => {
  const p = await crear({ ajuste_tipo: 'descuento', ajuste_monto: 23000, ajuste_motivo: 'regalo' });
  assert.equal(p.total, 0);
  // con un monto distinto de 0 no se acepta
  assert.equal((await estado(p.id, { estado: 'cobrado', pago_efectivo: 1000 })).status, 400);
  const r = await estado(p.id, { estado: 'cobrado' });
  assert.equal(r.status, 200);
  const n = await r.json();
  assert.deepEqual([n.estado, n.pago_efectivo, n.pago_transferencia], ['cobrado', 0, 0]);
  assert.match(n.fecha_cobro, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

// ---- Cobrado es final ----
test('un pedido cobrado no cambia de estado ni se vuelve a cobrar (409) y sus pagos no cambian', async () => {
  const p = await crear();
  await estado(p.id, { estado: 'cobrado', pago_efectivo: 15000, pago_transferencia: 8000 });
  const antes = leer(p.id);
  for (const body of [{ estado: 'entregado' }, { estado: 'recibido' }, { estado: 'cobrado', pago_efectivo: 23000 }]) {
    const r = await estado(p.id, body);
    assert.equal(r.status, 409, JSON.stringify(body));
    assert.match(await errores(r), /cobrado.*Corregir cobro/);
  }
  assert.deepEqual(leer(p.id), antes);
});

// ---- Corregir cobro ----
test('corregir el cobro: cambia el reparto, completa cobro_corregido_en y conserva la fecha de cobro', async () => {
  const p = await crear();
  const cobrado = await (await estado(p.id, { estado: 'cobrado', pago_efectivo: 23000 })).json();
  const r = await corregir(p.id, { pago_efectivo: 8000, pago_transferencia: 15000 });
  assert.equal(r.status, 200);
  const n = await r.json();
  assert.deepEqual([n.estado, n.pago_efectivo, n.pago_transferencia], ['cobrado', 8000, 15000]);
  assert.equal(n.fecha_cobro, cobrado.fecha_cobro);
  assert.match(n.cobro_corregido_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(n.total, 23000);
  // se puede corregir de nuevo, también todo a transferencia
  const m = await (await corregir(p.id, { pago_transferencia: 23000 })).json();
  assert.deepEqual([m.pago_efectivo, m.pago_transferencia], [0, 23000]);
});

test('corregir el cobro con montos que no suman el total responde 400 y no cambia nada', async () => {
  const p = await crear();
  await estado(p.id, { estado: 'cobrado', pago_efectivo: 23000 });
  const antes = leer(p.id);
  for (const body of [{}, { pago_efectivo: 10000, pago_transferencia: 5000 }, { pago_efectivo: 24000, pago_transferencia: -1000 }, { pago_efectivo: 'x' }]) {
    assert.equal((await corregir(p.id, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(leer(p.id), antes);
});

test('corregir el cobro de un pedido no cobrado responde 409; el de uno de total 0 también (no hay cobro que corregir)', async () => {
  const p = await crear();
  let r = await corregir(p.id, { pago_efectivo: 23000 });
  assert.equal(r.status, 409);
  assert.match(await errores(r), /todavía no está cobrado/i);

  const regalo = await crear({ ajuste_tipo: 'descuento', ajuste_monto: 23000, ajuste_motivo: 'regalo' });
  await estado(regalo.id, { estado: 'cobrado' });
  r = await corregir(regalo.id, { pago_efectivo: 0 });
  assert.equal(r.status, 409);
  assert.match(await errores(r), /nada que cobrar/i);
});

// ---- 404, listado y autenticación ----
test('un pedido inexistente, eliminado o con id inválido responde 404 al cambiar el estado o corregir el cobro', async () => {
  assert.equal((await estado(99999, { estado: 'entregado' })).status, 404);
  assert.equal((await estado('abc', { estado: 'entregado' })).status, 404);
  assert.equal((await corregir(99999, { pago_efectivo: 1 })).status, 404);
  assert.equal((await corregir('abc', { pago_efectivo: 1 })).status, 404);
  const p = await crear();
  await estado(p.id, { estado: 'cobrado', pago_efectivo: 23000 });
  await adm('/delivery/pedidos/' + p.id, 'DELETE', { motivo: 'prueba' });
  assert.equal((await estado(p.id, { estado: 'entregado' })).status, 404);
  assert.equal((await corregir(p.id, { pago_efectivo: 23000 })).status, 404);
});

test('el listado muestra los pagos de los pedidos cobrados y filtra por estado cobrado', async () => {
  const p = await crear({ dni: '49999999' });
  await estado(p.id, { estado: 'cobrado', pago_efectivo: 15000, pago_transferencia: 8000 });
  const l = await (await adm('/delivery/pedidos?estado=cobrado&dni=49999999')).json();
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].pago_efectivo, l[0].pago_transferencia, l[0].estado], [15000, 8000, 'cobrado']);
});

test('cambiar el estado y corregir el cobro requieren autenticación', async () => {
  const p = await crear();
  const sin = (ruta) => fetch(base + '/api/admin/delivery/pedidos/' + p.id + ruta, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal((await sin('')).status, 401);
  assert.equal((await sin('/cobro')).status, 401);
});
