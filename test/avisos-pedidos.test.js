// R2 · El pedido responde sin esperar los avisos (spec-avisos, INV-07). Mail por Resend y Telegram interceptados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-avisos-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'duena@example.com';
process.env.RESEND_API_KEY = 'clave-de-prueba';
process.env.TELEGRAM_BOT_TOKEN = 'token-de-prueba';
const app = require('../src/server');
const { db, setConfig } = require('../src/db');
const avisos = app.locals.avisos;

let base, server;
const fetchReal = global.fetch;
const llamadas = [];
let responder; // (canal, n) => Response | Promise
const ok = (canal) => (canal === 'mail' ? new Response('{"id":"1"}') : new Response('{"ok":true,"result":{}}'));

test.before(async () => {
  global.fetch = async (url, opciones) => {
    const u = String(url);
    const canal = u.startsWith('https://api.resend.com/') ? 'mail' : u.startsWith('https://api.telegram.org/') ? 'telegram' : null;
    if (!canal) return fetchReal(url, opciones);
    llamadas.push({ canal, opciones });
    return responder(canal, llamadas.filter(l => l.canal === canal).length);
  };
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
});
test.after(() => { global.fetch = fetchReal; server.close(); });
test.beforeEach(() => { llamadas.length = 0; responder = ok; setConfig({ canal_notificacion: 'ambos', telegram_chat_id: '123456789', email_propietario: 'duena@example.com' }); });

const pedir = () => fetchReal(base + '/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ nombre: 'Ana Pérez', dni: '30123456', direccion: 'Mitre 100', telefono: '223 555-1234', cantidad: 1 }), signal: AbortSignal.timeout(2000) });
const filas = (pedidoId) => Object.fromEntries(avisos.listar().filter(f => f.pedido_id === pedidoId).map(f => [f.canal, [f.estado, f.intentos, f.motivo]]));
const de = (canal) => llamadas.filter(l => l.canal === canal);

test('responde 201 sin esperar a servicios que no contestan, y el pedido queda guardado', async () => {
  const pendientes = [];
  responder = (canal) => new Promise(r => pendientes.push(() => r(ok(canal))));
  const r = await pedir();
  assert.equal(r.status, 201);
  const { pedido_id } = await r.json();
  assert.ok(db.prepare('SELECT 1 FROM pedidos WHERE id = ?').get(pedido_id));
  assert.deepEqual(filas(pedido_id), { mail: ['pendiente', 0, ''], telegram: ['pendiente', 0, ''] });
  pendientes.forEach(soltar => soltar());
  await avisos.esperar();
  assert.deepEqual(filas(pedido_id), { mail: ['enviado', 1, ''], telegram: ['enviado', 1, ''] });
});

test('si el mail falla con 503 se reintenta con la misma clave de no repetición, y Telegram sale una sola vez', async () => {
  responder = (canal, n) => (canal === 'mail' && n === 1 ? new Response('caído', { status: 503 }) : ok(canal));
  const { pedido_id } = await (await pedir()).json();
  await avisos.esperar();
  assert.deepEqual(filas(pedido_id), { mail: ['enviado', 2, ''], telegram: ['enviado', 1, ''] });
  assert.equal(de('telegram').length, 1);
  const claves = de('mail').map(l => l.opciones.headers['Idempotency-Key']);
  assert.match(claves[0], /^aviso-/);
  assert.equal(claves[0], claves[1]);
  assert.ok(de('mail')[0].opciones.signal instanceof AbortSignal);
});

test('un rechazo de Resend o de Telegram queda fallido en un intento', async () => {
  responder = (canal) => (canal === 'mail' ? new Response('{"message":"destinatario no permitido"}', { status: 403 })
    : new Response('{"ok":false,"description":"Forbidden"}', { status: 403 }));
  const r = await pedir();
  assert.equal(r.status, 201);
  const { pedido_id } = await r.json();
  await avisos.esperar();
  assert.deepEqual(filas(pedido_id), { mail: ['fallido', 1, 'http_403'], telegram: ['fallido', 1, 'http_403'] });
});

test('un canal sin datos queda no_configurado', async () => {
  setConfig({ telegram_chat_id: '' });
  const { pedido_id } = await (await pedir()).json();
  await avisos.esperar();
  assert.deepEqual(filas(pedido_id), { mail: ['enviado', 1, ''], telegram: ['no_configurado', 0, ''] });
});

test('la consulta de avisos exige contraseña y devuelve los últimos, nuevos primero', async () => {
  assert.equal((await fetchReal(base + '/api/admin/avisos')).status, 401);
  const { pedido_id } = await (await pedir()).json();
  await avisos.esperar();
  const r = await fetchReal(base + '/api/admin/avisos', { headers: { Authorization: 'Basic ' + Buffer.from('admin:admin').toString('base64') } });
  assert.equal(r.status, 200);
  const lista = await r.json();
  assert.equal(lista[0].pedido_id, pedido_id);
  assert.doesNotMatch(JSON.stringify(lista), /Ana|duena@|123456789/, 'sin datos del cliente ni destinatario');
});
