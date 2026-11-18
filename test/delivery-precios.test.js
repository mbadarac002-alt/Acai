// D3 · Precios de los potes en la configuración (spec 10.3 RD-2 y 10.5).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-delivery-precios-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const { validarPreciosPotes } = require('../src/delivery-reglas');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); });

// Lo que manda hoy el panel de configuración, sin los precios de los potes.
const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
const guardar = (extra = {}) => adm('/config', 'PUT', { ...cfgBase, ...extra });
const config = async () => (await adm('/config')).json();

// ---- Regla pura ----
test('validarPreciosPotes: los dos precios válidos, en pesos', () => {
  assert.deepEqual(validarPreciosPotes({ precio_pote_medio: 6000, precio_pote_kilo: '11000' }), { errores: [], cambios: { precio_pote_medio: 6000, precio_pote_kilo: 11000 } });
  assert.deepEqual(validarPreciosPotes({ precio_pote_medio: '6000.50' }).cambios, { precio_pote_medio: 6000.5 });
});
test('validarPreciosPotes: son opcionales e independientes (vacío = no se modifica)', () => {
  assert.deepEqual(validarPreciosPotes({}), { errores: [], cambios: {} });
  assert.deepEqual(validarPreciosPotes(undefined), { errores: [], cambios: {} });
  assert.deepEqual(validarPreciosPotes({ precio_pote_medio: '', precio_pote_kilo: null }), { errores: [], cambios: {} });
  assert.deepEqual(validarPreciosPotes({ precio_pote_kilo: 11000 }).cambios, { precio_pote_kilo: 11000 });
});
test('validarPreciosPotes: errores (0, negativo, texto, menos de un centavo, desmedido)', () => {
  for (const v of [0, -5, 'abc', 0.001, 5000000000]) {
    const r = validarPreciosPotes({ precio_pote_medio: v });
    assert.ok(r.errores.some(e => /pote de ½ kilo/.test(e) && /mayor a 0/.test(e)), String(v));
    assert.deepEqual(r.cambios, {});
  }
  assert.ok(validarPreciosPotes({ precio_pote_kilo: 0 }).errores.some(e => /pote de 1 kilo/.test(e)));
  assert.equal(validarPreciosPotes({ precio_pote_medio: 0, precio_pote_kilo: 0 }).errores.length, 2);
});

// ---- API ----
test('sin precios cargados, la configuración los devuelve como null', async () => {
  const c = await config();
  assert.equal(c.precio_pote_medio, null);
  assert.equal(c.precio_pote_kilo, null);
});

test('guardar la configuración sin los precios de los potes (como el panel anterior) sigue funcionando', async () => {
  assert.equal((await guardar()).status, 200);
  assert.equal((await guardar({ precio_pote_medio: '', precio_pote_kilo: '' })).status, 200);
  const c = await config();
  assert.equal(c.precio_pote_medio, null);
  assert.equal(c.precio_pote_kilo, null);
  assert.equal(c.precio_balde, 1000);
});

test('se guardan los dos precios y la configuración los devuelve', async () => {
  const r = await guardar({ precio_pote_medio: 6000, precio_pote_kilo: 11000 });
  assert.equal(r.status, 200);
  const devuelto = await r.json();
  assert.equal(devuelto.precio_pote_medio, 6000);
  assert.equal(devuelto.precio_pote_kilo, 11000);
  const c = await config();
  assert.deepEqual([c.precio_pote_medio, c.precio_pote_kilo], [6000, 11000]);
});

test('los precios son independientes: cambiar uno no toca el otro, y vacío conserva el valor', async () => {
  await guardar({ precio_pote_medio: 6500 });
  let c = await config();
  assert.deepEqual([c.precio_pote_medio, c.precio_pote_kilo], [6500, 11000]);
  await guardar({ precio_pote_kilo: '11500.50' });
  c = await config();
  assert.deepEqual([c.precio_pote_medio, c.precio_pote_kilo], [6500, 11500.5]);
  await guardar({ precio_pote_medio: '', precio_pote_kilo: '' });
  c = await config();
  assert.deepEqual([c.precio_pote_medio, c.precio_pote_kilo], [6500, 11500.5]);
});

test('validaciones: un precio ≤ 0 o inválido responde 400 y no guarda nada', async () => {
  for (const extra of [{ precio_pote_medio: 0 }, { precio_pote_kilo: -1 }, { precio_pote_medio: 'abc' }, { precio_pote_medio: 6000, precio_pote_kilo: 0 }]) {
    const r = await guardar({ ...extra, precio_balde: 2222 });
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.ok((await r.json()).errores.some(e => /pote de/.test(e) && /mayor a 0/.test(e)));
  }
  const c = await config();
  assert.deepEqual([c.precio_pote_medio, c.precio_pote_kilo, c.precio_balde], [6500, 11500.5, 1000], 'nada cambió, ni siquiera el precio del balde');
});

test('un error en otro campo de la configuración no guarda los precios de los potes', async () => {
  const r = await guardar({ hora_corte: 'mal', precio_pote_medio: 9999, precio_pote_kilo: 9999 });
  assert.equal(r.status, 400);
  const c = await config();
  assert.deepEqual([c.precio_pote_medio, c.precio_pote_kilo], [6500, 11500.5]);
});

test('los precios de los potes no alteran el resto de la configuración ni el precio del bowl', async () => {
  const c = await config();
  assert.equal(c.umbral_baldes, 10);
  assert.equal(c.descuento_pct, 15);
  assert.ok('precio_bowl_efectivo' in c, 'sigue estando el precio del bowl de la caja');
});

test('la configuración requiere autenticación', async () => {
  assert.equal((await fetch(base + '/api/admin/config')).status, 401);
});

// ---- Pantalla ----
test('el panel de configuración tiene los campos de precio de los potes', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  for (const id of ['precio_pote_medio', 'precio_pote_kilo']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*name="${id}"`), id);
  }
  assert.match(html, /id="poteVigente"/);
});
