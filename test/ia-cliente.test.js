// Cliente de la API de Claude y modelo simulado (plan de agentes, A1).
// Ninguna prueba llama a la IA real: se reemplaza fetch por una función falsa.
const test = require('node:test');
const assert = require('node:assert');
const { configuracion, crearClienteIA, crearModeloSimulado, ErrorIA } = require('../src/ia/cliente');

const CLAVE = 'sk-ant-clave-secreta-de-prueba';

/** fetch falso: guarda lo que se le pidió y devuelve la respuesta indicada. */
function fetchFalso(status, cuerpo) {
  const f = async (url, opciones) => {
    f.llamadas.push({ url, opciones, cuerpo: JSON.parse(opciones.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => cuerpo, text: async () => JSON.stringify(cuerpo) };
  };
  f.llamadas = [];
  return f;
}

test('configuración: sin variables no hay clave y se usa el modelo por defecto', () => {
  const c = configuracion({});
  assert.equal(c.apiKey, null);
  assert.equal(c.modelo, 'claude-haiku-5-5');
  assert.equal(c.timeoutMs, 30000);
});

test('configuración: toma la clave y el modelo de las variables de entorno', () => {
  const c = configuracion({ ANTHROPIC_API_KEY: CLAVE, IA_MODELO: 'claude-sonnet-5-5', IA_TIMEOUT_MS: '5000' });
  assert.equal(c.apiKey, CLAVE);
  assert.equal(c.modelo, 'claude-sonnet-5-5');
  assert.equal(c.timeoutMs, 5000);
});

test('configuración: un tiempo máximo inválido vuelve al valor por defecto', () => {
  assert.equal(configuracion({ IA_TIMEOUT_MS: 'abc' }).timeoutMs, 30000);
  assert.equal(configuracion({ IA_TIMEOUT_MS: '-5' }).timeoutMs, 30000);
});

test('cliente real: arma el pedido a la API de Claude con la clave en el encabezado', async () => {
  const f = fetchFalso(200, { content: [{ type: 'text', text: 'Hola' }], usage: { input_tokens: 12, output_tokens: 3 }, stop_reason: 'end_turn' });
  const ia = crearClienteIA({ apiKey: CLAVE, modelo: 'claude-haiku-5-5', timeoutMs: 1000, fetchFn: f });
  await ia.responder({ system: 'Sos un asistente.', mensajes: [{ role: 'user', content: '¿Qué tal?' }], maxTokens: 200 });
  const { url, opciones, cuerpo } = f.llamadas[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(opciones.method, 'POST');
  assert.equal(opciones.headers['x-api-key'], CLAVE);
  assert.ok(opciones.headers['anthropic-version']);
  assert.equal(cuerpo.model, 'claude-haiku-5-5');
  assert.equal(cuerpo.max_tokens, 200);
  assert.equal(cuerpo.system, 'Sos un asistente.');
  assert.deepEqual(cuerpo.messages, [{ role: 'user', content: '¿Qué tal?' }]);
  assert.equal(cuerpo.tools, undefined, 'sin herramientas no se envía el campo');
});

test('cliente real: devuelve el texto, el uso de tokens y el motivo de parada', async () => {
  const f = fetchFalso(200, { content: [{ type: 'text', text: 'Vendimos ' }, { type: 'text', text: '$1000' }], usage: { input_tokens: 12, output_tokens: 3 }, stop_reason: 'end_turn' });
  const ia = crearClienteIA({ apiKey: CLAVE, fetchFn: f });
  const r = await ia.responder({ mensajes: [{ role: 'user', content: 'hola' }] });
  assert.equal(r.texto, 'Vendimos $1000');
  assert.deepEqual(r.llamadasHerramientas, []);
  assert.deepEqual(r.uso, { entrada: 12, salida: 3 });
  assert.equal(r.motivoParada, 'end_turn');
});

test('cliente real: envía las herramientas y devuelve las que el modelo quiere usar', async () => {
  const herramientas = [{ name: 'resumen', description: 'Resumen del período', input_schema: { type: 'object', properties: { desde: { type: 'string' } } } }];
  const f = fetchFalso(200, {
    content: [{ type: 'text', text: 'Consulto.' }, { type: 'tool_use', id: 'tu_1', name: 'resumen', input: { desde: '2026-11-01' } }],
    usage: { input_tokens: 40, output_tokens: 10 }, stop_reason: 'tool_use',
  });
  const ia = crearClienteIA({ apiKey: CLAVE, fetchFn: f });
  const r = await ia.responder({ mensajes: [{ role: 'user', content: 'ventas?' }], herramientas });
  assert.deepEqual(f.llamadas[0].cuerpo.tools, herramientas);
  assert.deepEqual(r.llamadasHerramientas, [{ id: 'tu_1', nombre: 'resumen', entrada: { desde: '2026-11-01' } }]);
  assert.equal(r.motivoParada, 'tool_use');
});

test('cliente real: sin clave configurada no llama a la API y avisa que la IA no está configurada', async () => {
  const f = fetchFalso(200, {});
  const ia = crearClienteIA({ apiKey: null, fetchFn: f });
  await assert.rejects(() => ia.responder({ mensajes: [] }), (e) => e instanceof ErrorIA && e.codigo === 'ia_no_configurada');
  assert.equal(f.llamadas.length, 0);
});

test('cliente real: si la API responde con error lanza un error que no contiene la clave', async () => {
  const f = fetchFalso(401, { error: { type: 'authentication_error', message: `invalid x-api-key ${CLAVE}` } });
  const ia = crearClienteIA({ apiKey: CLAVE, fetchFn: f });
  await assert.rejects(() => ia.responder({ mensajes: [{ role: 'user', content: 'hola' }] }), (e) => {
    assert.ok(e instanceof ErrorIA);
    assert.equal(e.codigo, 'ia_error');
    assert.equal(e.status, 401);
    assert.ok(!e.message.includes(CLAVE), 'el mensaje no debe contener la clave');
    return true;
  });
});

test('cliente real: si no se puede conectar o se agota el tiempo, la IA figura como no disponible', async () => {
  const caido = async () => { throw new TypeError(`fetch failed ${CLAVE}`); };
  const ia = crearClienteIA({ apiKey: CLAVE, fetchFn: caido });
  await assert.rejects(() => ia.responder({ mensajes: [{ role: 'user', content: 'hola' }] }), (e) => {
    assert.ok(e instanceof ErrorIA);
    assert.equal(e.codigo, 'ia_no_disponible');
    assert.ok(!e.message.includes(CLAVE));
    return true;
  });
});

test('modelo simulado: devuelve las respuestas en orden y guarda lo que se le pidió', async () => {
  const ia = crearModeloSimulado([{ texto: 'uno' }, { texto: 'dos', llamadasHerramientas: [{ id: 'a', nombre: 'resumen', entrada: {} }] }]);
  const pedido = { system: 'S', mensajes: [{ role: 'user', content: 'hola' }] };
  const r1 = await ia.responder(pedido);
  const r2 = await ia.responder(pedido);
  assert.equal(r1.texto, 'uno');
  assert.deepEqual(r1.llamadasHerramientas, []);
  assert.deepEqual(r1.uso, { entrada: 0, salida: 0 });
  assert.equal(r2.llamadasHerramientas[0].nombre, 'resumen');
  assert.equal(ia.llamadas.length, 2);
  assert.deepEqual(ia.llamadas[0], pedido);
});

test('modelo simulado: si se piden más respuestas de las previstas falla, para detectar tests mal armados', async () => {
  const ia = crearModeloSimulado([{ texto: 'uno' }]);
  await ia.responder({ mensajes: [] });
  await assert.rejects(() => ia.responder({ mensajes: [] }), /sin respuestas/);
});

test('modelo simulado: puede ser una función que decide según el pedido', async () => {
  const ia = crearModeloSimulado((pedido) => ({ texto: `eco: ${pedido.mensajes[0].content}` }));
  const r = await ia.responder({ mensajes: [{ role: 'user', content: 'hola' }] });
  assert.equal(r.texto, 'eco: hola');
});

test('modelo simulado: puede simular una caída de la IA', async () => {
  const ia = crearModeloSimulado([{ error: new ErrorIA('ia_no_disponible', 'caída simulada') }]);
  await assert.rejects(() => ia.responder({ mensajes: [] }), (e) => e.codigo === 'ia_no_disponible');
});
