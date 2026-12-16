// Límites por IP y cabeceras de seguridad (spec-protecciones).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-protecciones-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.CABECERA_IP = 'x-prueba-ip';   // cada prueba usa su propia IP
for (const v of ['LIMITE_PEDIDOS', 'LIMITE_CONSULTAS', 'LIMITE_CLAVE_FALLIDA', 'ADMIN_PASSWORD', 'ADMIN_USER']) delete process.env[v];
const app = require('../src/server');
const { crearLimite, ipDe, maximoDe } = require('../src/protecciones');

let base, server;
test.before(async () => { await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }); });
test.after(() => server.close());

const basic = (clave) => 'Basic ' + Buffer.from('admin:' + clave).toString('base64');
const pedir = (ruta, ip, extra = {}) => fetch(base + ruta, { ...extra, headers: { 'x-prueba-ip': ip, ...(extra.headers || {}) } });
const pedido = (ip) => pedir('/api/pedidos', ip, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
const panel = (ip, clave) => pedir('/api/admin/pedidos', ip, clave === undefined ? {} : { headers: { Authorization: basic(clave) } });

test('pedidos: el número 11 desde la misma IP responde 429 con Retry-After, sin afectar a otra IP', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await pedido('1.1.1.1')).status, 400, `pedido ${i + 1}`);
  const r = await pedido('1.1.1.1');
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) > 0);
  assert.ok((await r.json()).errores[0].length > 10);
  assert.equal((await pedido('2.2.2.2')).status, 400);
});

test('consulta por DNI: la número 31 responde 429', async () => {
  for (let i = 0; i < 30; i++) assert.equal((await pedir('/api/mis-pedidos?dni=12345678', '3.3.3.3')).status, 200);
  assert.equal((await pedir('/api/mis-pedidos?dni=12345678', '3.3.3.3')).status, 429);
});

test('panel: tras 10 claves erradas la IP queda bloqueada aun con la clave correcta', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await panel('4.4.4.4', 'mala')).status, 401);
  assert.equal((await panel('4.4.4.4', 'mala')).status, 429);
  assert.equal((await panel('4.4.4.4', 'admin')).status, 429);
  assert.equal((await panel('5.5.5.5', 'admin')).status, 200, 'otra IP entra igual');
});

test('panel: los ingresos correctos y los pedidos sin clave no cuentan como intentos', async () => {
  for (let i = 0; i < 15; i++) assert.equal((await panel('6.6.6.6')).status, 401);
  for (let i = 0; i < 15; i++) assert.equal((await panel('6.6.6.6', 'admin')).status, 200);
});

test('las cabeceras de seguridad están en páginas, API, estáticos y errores', async () => {
  for (const ruta of ['/', '/api/precio', '/static/styles.css', '/admin', '/no-existe']) {
    const r = await pedir(ruta, '7.7.7.7');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', ruta);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', ruta);
  }
});

test('el límite se libera al pasar la ventana', () => {
  let t = 0;
  const l = crearLimite({ max: 2, ventanaMs: 1000, ahora: () => t });
  l.anotar('a'); l.anotar('a');
  assert.equal(l.espera('a'), 1000);
  t = 1001;
  assert.equal(l.espera('a'), 0);
});

test('máximo 0 desactiva; un valor inválido usa el de fábrica', () => {
  assert.equal(maximoDe('0', 10), 0);
  assert.equal(maximoDe('25', 10), 25);
  for (const v of [undefined, '', 'abc', '-3', '2.5']) assert.equal(maximoDe(v, 10), 10, String(v));
  const l = crearLimite({ max: 0, ventanaMs: 1000 });
  l.anotar('a');
  assert.equal(l.espera('a'), 0);
});

test('la IP sale de X-Real-IP solo en Railway; sin configurar se ignoran las cabeceras', () => {
  const req = { headers: { 'x-real-ip': '9.9.9.9' }, socket: { remoteAddress: '10.0.0.1' } };
  assert.equal(ipDe(req, {}), '10.0.0.1');
  assert.equal(ipDe(req, { RAILWAY_ENVIRONMENT: 'production' }), '9.9.9.9');
  assert.equal(ipDe(req, { RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' }), '9.9.9.9');
  assert.equal(ipDe({ ...req, headers: {} }, { RAILWAY_ENVIRONMENT: 'production' }), '10.0.0.1');
});
