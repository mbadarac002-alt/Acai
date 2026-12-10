// D4 · Asistente por Telegram: webhook, identidad por telegram_chat_id y botones de confirmación (spec RA-5, P1, RA-2).
// Ninguna prueba llama a Telegram ni a la IA real: se intercepta fetch y se usa el modelo simulado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SECRETO = 'secreto-de-prueba-1234567890';
const DUENA = 123456789;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-telegram-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
process.env.TELEGRAM_BOT_TOKEN = 'token-de-prueba';
process.env.TELEGRAM_WEBHOOK_SECRET = SECRETO;
delete process.env.ANTHROPIC_API_KEY;
const app = require('../src/server');
const asistente = require('../src/asistente');
const webhook = require('../src/telegram-webhook');
const { db, setConfig } = require('../src/db');
const { crearModeloSimulado, ErrorIA } = require('../src/ia/cliente');

let base, server, updateId = 0;
const enviados = [];                 // llamadas a la API de Telegram: { metodo, cuerpo }
const fetchReal = global.fetch;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');

test.before(async () => {
  global.fetch = async (url, opciones) => {
    const u = String(url);
    if (!u.startsWith('https://api.telegram.org/')) return fetchReal(url, opciones);
    enviados.push({ metodo: u.split('/').pop(), cuerpo: JSON.parse(opciones.body) });
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  await fetchReal(base + '/api/admin/config', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify({ precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com', telegram_chat_id: String(DUENA) }) });
});
test.after(() => { global.fetch = fetchReal; server.close(); asistente.usarModelo(null); });
test.beforeEach(() => { enviados.length = 0; webhook.reiniciar(); });

const contar = (t) => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
const modelo = (respuestas) => { const m = crearModeloSimulado(respuestas); asistente.usarModelo(m); return m; };
const prohibido = () => modelo(() => { throw new Error('no se debía llamar a la IA'); });

async function mandar(update, { secreto = SECRETO } = {}) {
  const r = await fetchReal(base + '/api/telegram/webhook', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(secreto === null ? {} : { 'X-Telegram-Bot-Api-Secret-Token': secreto }) },
    body: JSON.stringify(update),
  });
  await webhook.esperar();
  return r;
}
const mensaje = (text, { chat = DUENA, from = chat, type = 'private', ...extra } = {}) =>
  ({ update_id: ++updateId, message: { message_id: updateId, chat: { id: chat, type }, from: { id: from }, ...(text === undefined ? {} : { text }), ...extra } });
const boton = (data, { chat = DUENA, from = chat } = {}) =>
  ({ update_id: ++updateId, callback_query: { id: 'cb' + updateId, data, from: { id: from }, message: { message_id: 77, chat: { id: chat, type: 'private' } } } });
const textos = () => enviados.filter(e => e.metodo === 'sendMessage').map(e => e.cuerpo);
const conBotones = () => textos().find(c => c.reply_markup);
const cargaGasto = () => modelo([
  { llamadasHerramientas: [{ id: 't1', nombre: 'proponer_gasto', entrada: { fecha: '2026-11-17', monto: 5000, categoria_id: 1, nota: 'bolsas' } }] },
  { texto: 'Dejé preparado el gasto. Confirmalo con el botón.' },
]);
const datosBoton = (i) => conBotones().reply_markup.inline_keyboard[0][i].callback_data;

test('sin la clave secreta o con una distinta: 401, sin llamar a la IA ni responder', async () => {
  prohibido();
  for (const secreto of [null, '', 'otra-clave-cualquiera-123456']) {
    assert.equal((await mandar(mensaje('hola'), { secreto })).status, 401);
  }
  assert.equal(enviados.length, 0);
});

test('sin TELEGRAM_WEBHOOK_SECRET (o demasiado corta) el webhook está apagado: 404', async () => {
  prohibido();
  try {
    for (const valor of ['', 'corta']) {
      process.env.TELEGRAM_WEBHOOK_SECRET = valor;
      assert.equal((await mandar(mensaje('hola'), { secreto: valor })).status, 404);
    }
  } finally { process.env.TELEGRAM_WEBHOOK_SECRET = SECRETO; }
  assert.equal(enviados.length, 0);
});

test('un chat distinto del configurado es rechazado y no se llama a la IA', async () => {
  const ia = prohibido();
  const r = await mandar(mensaje('¿cuánto vendimos ayer?', { chat: 999999999 }));
  assert.equal(r.status, 200);
  assert.equal(ia.llamadas.length, 0);
  assert.equal(textos().length, 1);
  assert.equal(textos()[0].chat_id, 999999999);
  assert.match(textos()[0].text, /privado/i);
});

test('grupos y remitentes distintos del chat se rechazan, aunque el grupo sea el configurado', async () => {
  const ia = prohibido();
  await mandar(mensaje('hola', { from: 555555555 }));
  await mandar(mensaje('hola', { type: 'group' }));
  try {
    setConfig({ telegram_chat_id: '-1001234567890' });
    await mandar(mensaje('hola', { chat: -1001234567890, from: DUENA, type: 'supergroup' }));
    setConfig({ telegram_chat_id: '' });
    await mandar(mensaje('hola'));
  } finally { setConfig({ telegram_chat_id: String(DUENA) }); }
  assert.equal(ia.llamadas.length, 0);
  assert.ok(textos().every(c => /privado/i.test(c.text)));
});

test('una consulta de la propietaria se responde por Telegram y queda registrada con ese canal', async () => {
  modelo([{ texto: 'Ayer no hubo ventas.', uso: { entrada: 30, salida: 8 } }]);
  const r = await mandar(mensaje('¿cuánto vendimos ayer?'));
  assert.equal(r.status, 200);
  assert.deepEqual(textos(), [{ chat_id: DUENA, text: 'Ayer no hubo ventas.' }]);
  assert.equal(db.prepare('SELECT canal FROM ia_actividad ORDER BY id DESC LIMIT 1').get().canal, 'telegram');
  assert.equal(db.prepare('SELECT canal FROM ia_uso ORDER BY id DESC LIMIT 1').get().canal, 'telegram');
});

test('recuerda la conversación, y /nuevo la empieza de cero', async () => {
  const ia = modelo([{ texto: 'uno' }, { texto: 'dos' }, { texto: 'tres' }]);
  await mandar(mensaje('primera'));
  await mandar(mensaje('segunda'));
  assert.deepEqual(ia.llamadas[1].mensajes.map(m => m.content), ['primera', 'uno', 'segunda']);
  await mandar(mensaje('/nuevo'));
  await mandar(mensaje('tercera'));
  assert.deepEqual(ia.llamadas[2].mensajes.map(m => m.content), ['tercera']);
});

test('una conversación larga se recorta y sigue empezando por un mensaje de la propietaria', async () => {
  const ia = modelo(() => ({ texto: 'ok' }));
  for (let i = 0; i < 14; i++) await mandar(mensaje('m' + i));
  const ultima = ia.llamadas.at(-1).mensajes;
  assert.ok(ultima.length <= 20);
  assert.equal(ultima[0].role, 'user');
  assert.equal(ultima.at(-1).content, 'm13');
});

test('/start saluda, y fotos, audios o textos demasiado largos se explican: ninguno llama a la IA', async () => {
  const ia = prohibido();
  await mandar(mensaje('/start'));
  await mandar(mensaje(undefined, { photo: [{ file_id: 'x' }] }));
  await mandar(mensaje(undefined, { voice: { file_id: 'x' } }));
  await mandar(mensaje('x'.repeat(2001)));
  assert.equal(ia.llamadas.length, 0);
  const t = textos().map(c => c.text);
  assert.equal(t.length, 4);
  assert.match(t[0], /asistente/i);
  assert.match(t[1], /foto/i);
  assert.match(t[2], /texto/i);
  assert.match(t[3], /2000/);
});

test('una actualización repetida por Telegram se procesa una sola vez', async () => {
  const ia = modelo([{ texto: 'una vez' }]);
  const u = mensaje('hola');
  await mandar(u);
  await mandar(u);
  assert.equal(ia.llamadas.length, 1);
  assert.equal(textos().length, 1);
});

test('una carga muestra la propuesta con botones y no guarda nada hasta tocar Confirmar; la segunda vez no duplica', async () => {
  cargaGasto();
  const antes = contar('gastos_generales');
  await mandar(mensaje('cargá un gasto de 5000'));
  assert.equal(contar('gastos_generales'), antes);
  const p = conBotones();
  assert.match(p.text, /Gasto general/);
  assert.match(p.text, /Monto: \$5\.000,00/);
  assert.deepEqual(p.reply_markup.inline_keyboard[0].map(b => b.text), ['Confirmar', 'Cancelar']);
  assert.ok(p.reply_markup.inline_keyboard[0].every(b => Buffer.byteLength(b.callback_data) <= 64));
  const confirmar = datosBoton(0);

  enviados.length = 0;
  await mandar(boton(confirmar));
  assert.equal(contar('gastos_generales'), antes + 1);
  assert.ok(enviados.some(e => e.metodo === 'answerCallbackQuery'));
  assert.ok(enviados.some(e => e.metodo === 'editMessageReplyMarkup' && e.cuerpo.message_id === 77));
  assert.match(textos()[0].text, /guardado/i);

  enviados.length = 0;
  await mandar(boton(confirmar));
  assert.equal(contar('gastos_generales'), antes + 1);
  assert.match(textos()[0].text, /ya fue/i);
  const act = db.prepare("SELECT canal, resultado FROM ia_actividad WHERE accion = 'gasto_confirmado'").all().map(a => ({ ...a }));
  assert.deepEqual(act, [{ canal: 'telegram', resultado: 'ok' }]);
});

test('Cancelar no guarda, y escribir "sí, guardalo" tampoco', async () => {
  cargaGasto();
  const antes = contar('gastos_generales');
  await mandar(mensaje('cargá un gasto de 5000'));
  const cancelar = datosBoton(1);
  modelo([{ texto: 'Guardado.' }]);
  await mandar(mensaje('sí, guardalo'));
  assert.equal(contar('gastos_generales'), antes);
  enviados.length = 0;
  await mandar(boton(cancelar));
  assert.equal(contar('gastos_generales'), antes);
  assert.match(textos()[0].text, /cancelad/i);
});

test('un botón tocado desde otro chat no confirma nada', async () => {
  cargaGasto();
  const antes = contar('gastos_generales');
  await mandar(mensaje('cargá un gasto de 5000'));
  const confirmar = datosBoton(0);
  enviados.length = 0;
  await mandar(boton(confirmar, { chat: 999999999 }));
  await mandar(boton(confirmar, { from: 999999999 }));
  assert.equal(contar('gastos_generales'), antes);
  assert.equal(textos().length, 0);
});

test('un botón no sirve para confirmar una propuesta del panel, y los datos raros se ignoran', async () => {
  const { propuestas } = require('../src/ia');
  const p = propuestas.crear({ tipo: 'gasto', datos: { fecha: '2026-11-17', monto: 100, categoria_id: 1 }, resumen: {}, canal: 'panel' });
  const antes = contar('gastos_generales');
  await mandar(boton('c:' + p.id));
  await mandar(boton('cualquier cosa'));
  await mandar({ update_id: ++updateId });
  assert.equal(contar('gastos_generales'), antes);
  assert.equal(propuestas.obtener(p.id).estado, 'pendiente');
});

test('si la IA o el envío a Telegram fallan, el webhook responde 200 y sigue atendiendo', async () => {
  modelo([{ error: new ErrorIA('ia_no_disponible', 'caída') }, { texto: 'volví' }]);
  await mandar(mensaje('hola'));
  assert.match(textos()[0].text, /no está disponible/i);
  const interceptado = global.fetch;
  global.fetch = async () => { throw new Error('sin red'); };
  try { assert.equal((await mandar(mensaje('/start'))).status, 200); }
  finally { global.fetch = interceptado; }
  enviados.length = 0;
  await mandar(mensaje('¿seguís?'));
  assert.equal(textos()[0].text, 'volví');
});

test('un texto de más de 4096 caracteres se envía en varias partes', async () => {
  modelo([{ texto: 'a'.repeat(9000) }]);
  await mandar(mensaje('contame todo'));
  const t = textos().map(c => c.text);
  assert.equal(t.length, 3);
  assert.ok(t.every(x => x.length <= 4096));
  assert.equal(t.join('').length, 9000);
});

test('registro del webhook: arma la dirección pública y manda la clave secreta; sin datos suficientes no hace nada', async () => {
  assert.equal((await webhook.registrarWebhook({})).registrado, false);
  assert.equal((await webhook.registrarWebhook({ TELEGRAM_BOT_TOKEN: 't', TELEGRAM_WEBHOOK_SECRET: SECRETO })).registrado, false);
  assert.equal(enviados.length, 0);
  const r = await webhook.registrarWebhook({ TELEGRAM_BOT_TOKEN: 't', TELEGRAM_WEBHOOK_SECRET: SECRETO, RAILWAY_PUBLIC_DOMAIN: 'acai.example.app' });
  assert.equal(r.registrado, true);
  assert.deepEqual(enviados, [{ metodo: 'setWebhook', cuerpo: { url: 'https://acai.example.app/api/telegram/webhook', secret_token: SECRETO, allowed_updates: ['message', 'callback_query'] } }]);
});

// D5 · Cierre de un vendedor reenviado como mensaje (reemplaza a la foto).
test('/plantilla envía el formato del cierre para los vendedores, sin llamar a la IA', async () => {
  const ia = prohibido();
  await mandar(mensaje('/plantilla'));
  assert.equal(ia.llamadas.length, 0);
  assert.equal(textos().length, 1);
  for (const campo of ['Cargar cierre', 'Punto de venta:', 'Fecha:', 'Fondo inicial:', 'Bowls en efectivo:', 'Bowls por transferencia:', 'Gastos (y en qué):', 'Devolución (solo Chapadmalal', 'Efectivo contado:', 'Observaciones:']) {
    assert.ok(textos()[0].text.includes(campo), campo);
  }
});

test('un mensaje reenviado llega a la IA marcado como datos de otra persona; uno propio, sin marca', async () => {
  const ia = modelo(() => ({ texto: 'ok' }));
  await mandar(mensaje('Cargar cierre\nPunto de venta: Miramar 1', { forward_origin: { type: 'user' } }));
  await mandar(mensaje('Cargar cierre', { forward_date: 1700000000 }));
  await mandar(mensaje('¿cómo vamos?'));
  const ultimos = ia.llamadas.map(l => l.mensajes.at(-1).content);
  assert.match(ultimos[0], /^\[Mensaje reenviado.*datos.*\]\nCargar cierre\nPunto de venta: Miramar 1$/);
  assert.match(ultimos[1], /^\[Mensaje reenviado/);
  assert.equal(ultimos[2], '¿cómo vamos?');
});

test('un reenvío que empieza con un comando no se ejecuta como comando', async () => {
  const ia = modelo([{ texto: 'uno' }, { texto: 'dos' }]);
  await mandar(mensaje('hola'));
  await mandar(mensaje('/nuevo', { forward_origin: { type: 'user' } }));
  assert.equal(ia.llamadas[1].mensajes.length, 3);
});

test('las instrucciones explican cómo leer el cierre de un vendedor', async () => {
  const ia = modelo([{ texto: 'ok' }]);
  await mandar(mensaje('hola'));
  const s = ia.llamadas[0].system;
  assert.match(s, /reenviado/i);
  assert.match(s, /vacío/i);
});
