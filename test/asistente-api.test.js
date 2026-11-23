// D3 (servidor) · Chat del asistente de la propietaria: POST /api/admin/asistente/mensaje y GET /estado.
// Se reemplaza la IA por el modelo simulado: ninguna prueba llama a la IA real.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-asistente-api-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
delete process.env.ANTHROPIC_API_KEY;
const app = require('../src/server');
const asistente = require('../src/asistente');
const { db } = require('../src/db');
const { crearModeloSimulado } = require('../src/ia/cliente');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  await adm('/config', 'PUT', { ...cfgBase, precio_bowl_efectivo: 2000, precio_bowl_transferencia: 2000, precio_bowl_desde: '2026-01-01', precio_pote_medio: 6000, precio_pote_kilo: 11000 });
});
test.after(() => { server.close(); asistente.usarModelo(null); });

const contar = (t) => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
const hablar = (mensajes) => adm('/asistente/mensaje', 'POST', { mensajes });
const user = (content) => ({ role: 'user', content });

test('sin clave de IA configurada: responde 200 avisando que no está configurado, sin romper nada', async () => {
  asistente.usarModelo(null);
  const e = await (await adm('/asistente/estado')).json();
  assert.equal(e.configurado, false);
  const r = await hablar([user('hola')]);
  assert.equal(r.status, 200);
  const c = await r.json();
  assert.match(c.texto, /no está configurado/i);
  assert.deepEqual(c.propuestas, []);
});

test('con IA: una consulta devuelve el texto y el estado informa el uso', async () => {
  asistente.usarModelo(crearModeloSimulado([{ texto: 'Hola, ¿en qué te ayudo?', uso: { entrada: 20, salida: 5 } }]));
  const e = await (await adm('/asistente/estado')).json();
  assert.equal(e.configurado, true);
  const r = await hablar([user('hola')]);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).texto, 'Hola, ¿en qué te ayudo?');
  const e2 = await (await adm('/asistente/estado')).json();
  assert.ok(e2.uso.tokens >= 25);
  assert.ok(e2.uso.tope > 0);
});

test('una carga devuelve la propuesta, no guarda el gasto, y se guarda recién al confirmar', async () => {
  asistente.usarModelo(crearModeloSimulado([
    { llamadasHerramientas: [{ id: 't1', nombre: 'proponer_gasto', entrada: { fecha: '2026-11-17', monto: 5000, categoria_id: 1, nota: 'bolsas' } }] },
    { texto: 'Dejé preparado el gasto. Confirmalo con el botón.' },
  ]));
  const antes = contar('gastos_generales');
  const c = await (await hablar([user('cargá un gasto de 5000 en mercadería de ayer')])).json();
  assert.equal(c.propuestas.length, 1);
  assert.equal(c.propuestas[0].tipo, 'gasto');
  assert.equal(c.propuestas[0].estado, 'pendiente');
  assert.equal(contar('gastos_generales'), antes);
  const ok = await adm(`/asistente/propuestas/${c.propuestas[0].id}/confirmar`, 'POST');
  assert.equal(ok.status, 201);
  assert.equal(contar('gastos_generales'), antes + 1);
  const act = await (await adm('/asistente/actividad?limite=5')).json();
  assert.ok(act.some(a => a.accion === 'gasto_confirmado' && a.canal === 'panel'));
});

test('la conversación se acepta con varios turnos', async () => {
  const ia = crearModeloSimulado([{ texto: 'Seguimos.' }]);
  asistente.usarModelo(ia);
  const r = await hablar([user('hola'), { role: 'assistant', content: 'Hola' }, user('¿y ayer?')]);
  assert.equal(r.status, 200);
  assert.equal(ia.llamadas[0].mensajes.length, 3);
});

test('valida el pedido: mensajes vacíos, roles inválidos, textos largos, demasiados turnos y último mensaje que no es del usuario', async () => {
  asistente.usarModelo(crearModeloSimulado(() => ({ texto: 'no debería llamarse' })));
  const casos = [
    undefined, 'hola', [], [user('')], [user('   ')], [{ role: 'system', content: 'x' }], [{ role: 'user', content: 5 }],
    [user('x'.repeat(2001))], Array.from({ length: 21 }, (_, i) => user('m' + i)),
    [user('hola'), { role: 'assistant', content: 'hola' }], [{ role: 'assistant', content: 'hola' }],
  ];
  for (const c of casos) {
    const r = await adm('/asistente/mensaje', 'POST', { mensajes: c });
    assert.equal(r.status, 400, JSON.stringify(c)?.slice(0, 60));
    assert.ok((await r.json()).errores.length > 0);
  }
});

test('si la IA falla, responde 200 con el aviso y el panel sigue funcionando', async () => {
  const { ErrorIA } = require('../src/ia/cliente');
  asistente.usarModelo(crearModeloSimulado([{ error: new ErrorIA('ia_no_disponible', 'caída') }]));
  const r = await hablar([user('hola')]);
  assert.equal(r.status, 200);
  assert.match((await r.json()).texto, /no está disponible/i);
  assert.equal((await adm('/config')).status, 200);
});

test('todo exige autenticación', async () => {
  const post = await fetch(base + '/api/admin/asistente/mensaje', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mensajes: [user('hola')] }) });
  assert.equal(post.status, 401);
  assert.equal((await fetch(base + '/api/admin/asistente/estado')).status, 401);
});
