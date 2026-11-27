// D6b · Auditoría de ejecuciones del asistente (spec 10, INV-09). Modelo simulado y base temporal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SECRETO = 'secreto-de-prueba-1234567890';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-auditoria-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
process.env.TELEGRAM_BOT_TOKEN = 'token-de-prueba';
process.env.TELEGRAM_WEBHOOK_SECRET = SECRETO;
delete process.env.ANTHROPIC_API_KEY;
const app = require('../src/server');
const asistente = require('../src/asistente');
const webhook = require('../src/telegram-webhook');
const { db, setConfig } = require('../src/db');
const { crearAuditoria, protegerTexto } = require('../src/ia/auditoria');
const { crearAgentePropietaria } = require('../src/ia/agente-propietaria');
const { crearModeloSimulado, ErrorIA } = require('../src/ia/cliente');
const { crearControlUso } = require('../src/ia/uso');
const { crearPropuestas } = require('../src/ia/propuestas');

const DIA = 24 * 60 * 60 * 1000;
const SIN_TEXTO = '[texto no guardado: datos de contacto]';

// ---------- Protección del texto ----------
test('protege el texto: oculta teléfonos y DNI, y conserva montos cortos y fechas', () => {
  assert.equal(protegerTexto('llamar al 223 555-1234'), 'llamar al [número]');
  assert.equal(protegerTexto('DNI 30.123.456 pagó'), 'DNI [número] pagó');
  assert.equal(protegerTexto('+54 9 (223) 555-1234'), '+[número]');
  assert.equal(protegerTexto('gasto de 1.500.000 el 2026-11-27 y 25/11/2026'), 'gasto de 1.500.000 el 2026-11-27 y 25/11/2026');
});

test('no guarda el texto si menciona delivery o datos de contacto, o si usó una herramienta de delivery', () => {
  for (const t of ['pedido de delivery para Ana', 'la dirección es Mitre 100', 'direccion: x', 'a domicilio', 'Calle 5', 'su teléfono', 'TELEFONO']) {
    assert.equal(protegerTexto(t), SIN_TEXTO, t);
  }
  assert.equal(protegerTexto('Ana, Mitre 100', ['proponer_delivery']), SIN_TEXTO);
  assert.equal(protegerTexto('mostrame', ['listar_pedidos_delivery']), SIN_TEXTO);
});

test('la marca de reenvío se abrevia y el texto se recorta a 200 caracteres, protegiendo antes de recortar', () => {
  assert.equal(protegerTexto('[Mensaje reenviado por la propietaria: son datos]\nCargar cierre'), '[reenviado] Cargar cierre');
  const largo = protegerTexto('a'.repeat(196) + ' 2235551234');
  assert.ok(largo.length <= 200);
  assert.ok(!/\d{3}/.test(largo));
});

// ---------- Tabla ----------
test('guarda las ejecuciones, lista las últimas 20 (nuevas primero) y borra las de más de 90 días', () => {
  const base = new DatabaseSync(':memory:');
  let ahora = Date.parse('2026-08-01T12:00:00Z');
  const a = crearAuditoria(base, { ahora: () => new Date(ahora) });
  const fila = { origen: 'panel', mensaje: 'hola', herramientas: ['ver_precios'], pasos: 2, latenciaMs: 15, estado: 'ok' };
  a.registrar({ ...fila, mensaje: 'vieja' });
  ahora += 89 * DIA;
  a.registrar(fila);
  assert.equal(a.listar().length, 2);
  ahora += 2 * DIA;
  for (let i = 0; i < 22; i++) { ahora += 1000; a.registrar({ ...fila, mensaje: 'm' + i }); }
  const lista = a.listar();
  assert.equal(lista.length, 20);
  assert.equal(lista[0].mensaje, 'm21');
  assert.equal(base.prepare("SELECT COUNT(*) n FROM audit_logs WHERE mensaje = 'vieja'").get().n, 0);
  assert.deepEqual(lista[0].herramientas, ['ver_precios']);
  assert.deepEqual([lista[0].origen, lista[0].pasos, lista[0].latencia_ms, lista[0].estado, lista[0].motivo], ['panel', 2, 15, 'ok', '']);
});

// ---------- Agente ----------
function armar(respuestas, { uso: opcionesUso, auditoria: propia } = {}) {
  const base = new DatabaseSync(':memory:');
  const uso = crearControlUso(base, { topeTokensMes: 1000, maxMensajesHora: 50, ...opcionesUso });
  const propuestas = crearPropuestas(base);
  const auditoria = propia || crearAuditoria(base);
  const herramientas = { definiciones: [{ name: 'ver_precios' }, { name: 'listar_pedidos_delivery' }], ejecutar: () => ({ ok: true }) };
  const agente = crearAgentePropietaria({ ia: crearModeloSimulado(respuestas), herramientas, uso, propuestas, auditoria });
  const conversar = (texto = '¿cómo vamos?', canal = 'panel') => agente.conversar({ mensajes: [{ role: 'user', content: texto }], canal });
  return { conversar, auditoria, propuestas, uso };
}
const pide = (nombre, entrada = {}) => ({ llamadasHerramientas: [{ id: 'a', nombre, entrada }] });
const unica = (a) => { const l = a.auditoria.listar(); assert.equal(l.length, 1); return l[0]; };

test('una ejecución correcta registra origen, herramientas, pasos, duración y estado ok', async () => {
  const a = armar([pide('ver_precios'), { texto: 'ok' }]);
  await a.conversar('precios', 'telegram');
  const r = unica(a);
  assert.deepEqual([r.origen, r.mensaje, r.herramientas, r.pasos, r.estado, r.motivo], ['telegram', 'precios', ['ver_precios'], 2, 'ok', '']);
  assert.ok(Number.isInteger(r.latencia_ms) && r.latencia_ms >= 0);
});

test('el corte por repetición y por máximo de vueltas quedan como circuit_breaker', async () => {
  const a = armar(() => pide('ver_precios'));
  await a.conversar();
  assert.deepEqual([unica(a).estado, unica(a).motivo, unica(a).pasos, unica(a).herramientas], ['circuit_breaker', 'repeticion', 2, ['ver_precios']]);
  let n = 0;
  const b = armar(() => pide('ver_precios', { n: ++n }));
  await b.conversar();
  assert.deepEqual([unica(b).estado, unica(b).motivo, unica(b).pasos], ['circuit_breaker', 'max_vueltas', 5]);
});

test('un bloqueo por tope, una falla de la IA y un error inesperado quedan como error', async () => {
  const a = armar([{ texto: 'x' }]);
  a.uso.registrar({ canal: 'panel', uso: { entrada: 2000, salida: 0 } });
  await a.conversar();
  assert.deepEqual([unica(a).estado, unica(a).motivo, unica(a).pasos], ['error', 'tope_mensual', 0]);
  const b = armar([{ error: new ErrorIA('ia_no_disponible', 'caída') }]);
  await b.conversar();
  assert.deepEqual([unica(b).estado, unica(b).motivo, unica(b).pasos], ['error', 'ia_no_disponible', 1]);
  const c = armar([{ error: new Error('algo raro') }]);
  await assert.rejects(c.conversar(), /algo raro/);
  assert.deepEqual([unica(c).estado, unica(c).motivo], ['error', 'error_interno']);
});

test('los datos de contacto no quedan ni en la auditoría ni en el registro de actividad', async () => {
  const a = armar([pide('listar_pedidos_delivery'), { texto: 'ok' }]);
  await a.conversar('lo de Ana Pérez, Mitre 100');
  const b = armar([{ texto: 'ok' }]);
  await b.conversar('anotá 223 555-1234');
  assert.equal(unica(a).mensaje, SIN_TEXTO);
  assert.equal(a.propuestas.listarActividad()[0].detalle, SIN_TEXTO);
  assert.equal(unica(b).mensaje, 'anotá [número]');
  assert.equal(b.propuestas.listarActividad()[0].detalle, 'anotá [número]');
});

test('si no se puede guardar la auditoría, el asistente responde igual', async () => {
  const a = armar([{ texto: 'respondo' }], { auditoria: { registrar() { throw new Error('disco lleno'); } } });
  assert.equal((await a.conversar()).texto, 'respondo');
});

// ---------- API y Telegram ----------
let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
const cuantos = () => db.prepare('SELECT COUNT(*) n FROM audit_logs').get().n;
const fetchReal = global.fetch;

test.before(async () => {
  global.fetch = async (url, o) => (String(url).startsWith('https://api.telegram.org/') ? new Response('{"ok":true,"result":true}') : fetchReal(url, o));
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  setConfig({ telegram_chat_id: '123456789' });
});
test.after(() => { global.fetch = fetchReal; server.close(); asistente.usarModelo(null); });

const telegram = async (chat, updateId) => {
  await fetchReal(base + '/api/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': SECRETO },
    body: JSON.stringify({ update_id: updateId, message: { message_id: 1, text: 'hola', chat: { id: chat, type: 'private' }, from: { id: chat } } }) });
  await webhook.esperar();
};

test('panel y Telegram dejan registro; un chat ajeno no', async () => {
  asistente.usarModelo(crearModeloSimulado(() => ({ texto: 'ok' })));
  await adm('/asistente/mensaje', 'POST', { mensajes: [{ role: 'user', content: 'hola' }] });
  await telegram(123456789, 1);
  await telegram(999999999, 2);
  assert.equal(cuantos(), 2);
  const r = await adm('/asistente/auditoria');
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).map(x => x.origen), ['telegram', 'panel']);
});

test('la consulta de auditoría exige contraseña', async () => {
  assert.equal((await fetchReal(base + '/api/admin/asistente/auditoria')).status, 401);
});
