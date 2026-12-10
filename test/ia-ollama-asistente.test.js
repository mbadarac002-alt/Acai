// O4 · El asistente de la propietaria atendido por Ollama, de punta a punta (spec-ia-compose, regla 5 y criterios automáticos).
// Servidor real, base real y herramientas reales; lo único simulado es el servidor de Ollama (un fetch falso que responde
// en el formato de OpenAI). Ninguna prueba necesita Ollama ni red.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-ollama-asistente-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
delete process.env.ANTHROPIC_API_KEY;
const app = require('../src/server');
const asistente = require('../src/asistente');
const { db } = require('../src/db');
const { crearClienteOllama } = require('../src/ia/cliente-ollama');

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
const hablar = (texto) => adm('/asistente/mensaje', 'POST', { mensajes: [{ role: 'user', content: texto }] });

/** Servidor de Ollama falso: responde en orden lo que se le indique (o llama a una función con el pedido) y guarda lo recibido. */
function ollamaFalso(respuestas) {
  let i = 0;
  const f = async (url, opciones) => {
    const cuerpo = JSON.parse(opciones.body);
    f.llamadas.push({ url, cuerpo });
    const r = typeof respuestas === 'function' ? respuestas(cuerpo, f.llamadas.length) : respuestas[i++];
    if (r instanceof Error) throw r;
    return { ok: true, status: 200, json: async () => r };
  };
  f.llamadas = [];
  return f;
}
const texto = (t) => ({ choices: [{ message: { role: 'assistant', content: t }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
const pide = (id, nombre, argumentos) => ({
  choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: nombre, arguments: typeof argumentos === 'string' ? argumentos : JSON.stringify(argumentos) } }] } }],
  usage: { prompt_tokens: 100, completion_tokens: 20 },
});
const usarOllama = (f) => asistente.usarModelo(crearClienteOllama({ url: 'http://ollama:11434/v1', modelo: 'qwen2.5:3b', fetchFn: f }));

test('el panel informa el modelo local en uso', async () => {
  usarOllama(ollamaFalso([]));
  const e = await (await adm('/asistente/estado')).json();
  assert.equal(e.configurado, true);
  assert.equal(e.modelo, 'qwen2.5:3b');
});

test('una consulta con herramienta: el modelo pide el resumen, el agente lo ejecuta y le devuelve el resultado en formato OpenAI', async () => {
  const f = ollamaFalso([pide('call_1', 'resumen_caja', { desde: '2026-11-01', hasta: '2026-11-30' }), texto('En noviembre no hay ventas cargadas.')]);
  usarOllama(f);
  const r = await hablar('¿Cómo estuvo noviembre?');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).texto, 'En noviembre no hay ventas cargadas.');

  assert.equal(f.llamadas.length, 2);
  assert.ok(f.llamadas.every(l => l.url === 'http://ollama:11434/v1/chat/completions'), 'solo se habló con Ollama');
  // primer pedido: instrucciones y herramientas reales en formato OpenAI
  const primero = f.llamadas[0].cuerpo;
  assert.equal(primero.model, 'qwen2.5:3b');
  assert.equal(primero.messages[0].role, 'system');
  assert.match(primero.messages[0].content, /asistente de la propietaria/);
  const nombres = primero.tools.map(t => t.function.name);
  for (const n of ['resumen_caja', 'listar_cierres', 'proponer_gasto', 'proponer_cierre', 'proponer_delivery']) assert.ok(nombres.includes(n), n);
  assert.ok(primero.tools.every(t => t.type === 'function' && t.function.parameters.type === 'object'));
  // segundo pedido: la llamada del modelo y el resultado real de la herramienta, apuntando a la misma llamada
  const segundo = f.llamadas[1].cuerpo.messages.slice(-3);
  assert.deepEqual(segundo.map(m => m.role), ['user', 'assistant', 'tool']);
  assert.equal(segundo[1].tool_calls[0].id, 'call_1');
  assert.equal(segundo[2].tool_call_id, 'call_1');
  const resultado = JSON.parse(segundo[2].content);
  assert.ok('ventas_totales' in resultado || 'periodos' in resultado, JSON.stringify(resultado).slice(0, 200));
});

test('una carga queda como propuesta pendiente: no se guarda nada hasta que se toca Confirmar', async () => {
  const f = ollamaFalso([
    pide('call_1', 'proponer_gasto', { fecha: '2026-11-17', monto: 5000, categoria_id: 1, nota: 'bolsas' }),
    texto('Dejé preparado el gasto. Confirmalo con el botón.'),
  ]);
  usarOllama(f);
  const antes = contar('gastos_generales');
  const c = await (await hablar('cargá un gasto de 5000 en mercadería de ayer')).json();
  assert.equal(c.propuestas.length, 1);
  assert.equal(c.propuestas[0].tipo, 'gasto');
  assert.equal(c.propuestas[0].estado, 'pendiente');
  assert.equal(contar('gastos_generales'), antes, 'el modelo local no guarda nada por su cuenta');
  const ok = await adm(`/asistente/propuestas/${c.propuestas[0].id}/confirmar`, 'POST');
  assert.equal(ok.status, 201);
  assert.equal(contar('gastos_generales'), antes + 1, 'solo el botón guarda');
});

test('argumentos ilegibles del modelo: la herramienta pide lo que falta y el modelo puede corregirse', async () => {
  const f = ollamaFalso([
    pide('call_1', 'proponer_gasto', '{esto no es json'),
    texto('Me falta el monto y la fecha: ¿de cuánto fue el gasto?'),
  ]);
  usarOllama(f);
  const antes = contar('gastos_generales');
  const c = await (await hablar('cargá un gasto')).json();
  assert.match(c.texto, /monto/);
  assert.deepEqual(c.propuestas, []);
  assert.equal(contar('gastos_generales'), antes);
  const mensajeTool = f.llamadas[1].cuerpo.messages.at(-1);
  assert.equal(mensajeTool.role, 'tool');
  assert.ok('error' in JSON.parse(mensajeTool.content), 'el modelo recibe el motivo del error');
});

test('el corte por repetición sigue funcionando con Ollama', async () => {
  const f = ollamaFalso(() => pide('c', 'resumen_caja', { desde: '2026-11-25', hasta: '2026-11-25' }));
  usarOllama(f);
  const c = await (await hablar('¿cómo vamos?')).json();
  assert.match(c.texto, /No pude terminar la consulta/);
  assert.equal(f.llamadas.length, 2, 'la segunda vez que repite, no se ejecuta ni se vuelve a llamar al modelo');
});

test('Ollama apagado: responde 200 con el aviso de siempre, no guarda nada y el panel sigue andando', async () => {
  usarOllama(ollamaFalso(() => new Error('connect ECONNREFUSED ollama:11434')));
  const antes = [contar('gastos_generales'), contar('cierres_caja')];
  const r = await hablar('¿cómo vamos?');
  assert.equal(r.status, 200);
  const c = await r.json();
  assert.match(c.texto, /no está disponible/i);
  assert.deepEqual([contar('gastos_generales'), contar('cierres_caja')], antes);
  assert.equal((await adm('/config')).status, 200);
});

test('el modelo local no recibe datos de contacto de los clientes (INV-09)', async () => {
  // un pedido de delivery con teléfono y dirección reconocibles
  const alta = await adm('/delivery/pedidos', 'POST', { dni: '30999888', nombre: 'Marta Díaz', direccion: 'Alsina 5555', telefono: '11 7777-8888', potes_medio: 1, potes_kilo: 0, fecha_entrega: '2026-11-20' });
  assert.equal(alta.status, 201);
  const f = ollamaFalso([pide('call_1', 'listar_pedidos_delivery', {}), texto('Hay un pedido de delivery.')]);
  usarOllama(f);
  await hablar('¿qué pedidos de delivery hay?');
  const todo = JSON.stringify(f.llamadas.map(l => l.cuerpo));
  assert.ok(!todo.includes('Alsina 5555'), 'la dirección no se envía');
  assert.ok(!todo.includes('7777-8888'), 'el teléfono no se envía');
  assert.ok(!todo.includes('30999888'), 'el DNI no se envía');
});

test('con Ollama el uso se registra igual (tokens y mensajes)', async () => {
  usarOllama(ollamaFalso([texto('Hola')]));
  const antes = contar('ia_uso');
  await hablar('hola');
  assert.equal(contar('ia_uso'), antes + 1);
});
