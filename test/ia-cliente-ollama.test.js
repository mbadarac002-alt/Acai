// O2 · Cliente de Ollama (spec-ia-compose, reglas 3, 6 y 7). Ninguna prueba necesita Ollama ni red: fetch se reemplaza por uno falso.
const test = require('node:test');
const assert = require('node:assert');
const { crearClienteOllama } = require('../src/ia/cliente-ollama');
const { ErrorIA } = require('../src/ia/cliente');

const URL_OLLAMA = 'http://ollama:11434/v1';

/** fetch falso: guarda lo pedido y responde con el estado y el cuerpo indicados. */
function fetchFalso(status, cuerpo) {
  const f = async (url, opciones) => {
    f.llamadas.push({ url, opciones, cuerpo: JSON.parse(opciones.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => (cuerpo instanceof Error ? Promise.reject(cuerpo) : cuerpo) };
  };
  f.llamadas = [];
  return f;
}
const ok = (mensaje, finish = 'stop') => ({ choices: [{ message: mensaje, finish_reason: finish }], usage: { prompt_tokens: 50, completion_tokens: 10 } });
const cliente = (fetchFn, extra = {}) => crearClienteOllama({ url: URL_OLLAMA, modelo: 'qwen2.5:3b', fetchFn, ...extra });
const definiciones = [{ name: 'resumen_caja', description: 'Resumen', input_schema: { type: 'object', properties: { desde: { type: 'string' } } } }];

test('identifica al proveedor y al modelo', () => {
  const c = cliente(fetchFalso(200, ok({ content: 'hola' })));
  assert.equal(c.proveedor, 'ollama');
  assert.equal(c.modelo, 'qwen2.5:3b');
  assert.equal(typeof c.responder, 'function');
});

test('llama a <URL>/chat/completions con el modelo, los mensajes traducidos y las herramientas', async () => {
  const f = fetchFalso(200, ok({ role: 'assistant', content: 'Vendiste $500.000.' }));
  const r = await cliente(f).responder({ system: 'Sos el asistente.', mensajes: [{ role: 'user', content: '¿Cuánto vendí?' }], herramientas: definiciones, maxTokens: 512 });
  assert.equal(f.llamadas.length, 1);
  const { url, opciones, cuerpo } = f.llamadas[0];
  assert.equal(url, 'http://ollama:11434/v1/chat/completions');
  assert.equal(opciones.method, 'POST');
  assert.equal(opciones.headers['content-type'], 'application/json');
  assert.equal(cuerpo.model, 'qwen2.5:3b');
  assert.equal(cuerpo.max_tokens, 512);
  assert.equal(cuerpo.stream, false);
  assert.deepEqual(cuerpo.messages, [{ role: 'system', content: 'Sos el asistente.' }, { role: 'user', content: '¿Cuánto vendí?' }]);
  assert.equal(cuerpo.tools[0].type, 'function');
  assert.equal(cuerpo.tools[0].function.name, 'resumen_caja');
  assert.deepEqual(r, { texto: 'Vendiste $500.000.', llamadasHerramientas: [], uso: { entrada: 50, salida: 10 }, motivoParada: 'end_turn' });
});

test('sin herramientas no manda el campo tools, y por defecto pide hasta 1024 tokens', async () => {
  const f = fetchFalso(200, ok({ content: 'ok' }));
  await cliente(f).responder({ mensajes: [{ role: 'user', content: 'hola' }] });
  assert.equal('tools' in f.llamadas[0].cuerpo, false);
  assert.equal(f.llamadas[0].cuerpo.max_tokens, 1024);
});

test('una barra al final de la URL no genera una doble barra', async () => {
  const f = fetchFalso(200, ok({ content: 'ok' }));
  await cliente(f, { url: 'http://localhost:11434/v1/' }).responder({ mensajes: [{ role: 'user', content: 'hola' }] });
  assert.equal(f.llamadas[0].url, 'http://localhost:11434/v1/chat/completions');
});

test('devuelve las herramientas que pide el modelo, en el formato del agente', async () => {
  const f = fetchFalso(200, ok({ role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'resumen_caja', arguments: '{"desde":"2026-11-01"}' } }] }, 'tool_calls'));
  const r = await cliente(f).responder({ mensajes: [{ role: 'user', content: 'caja' }], herramientas: definiciones });
  assert.deepEqual(r.llamadasHerramientas, [{ id: 'c1', nombre: 'resumen_caja', entrada: { desde: '2026-11-01' } }]);
  assert.equal(r.motivoParada, 'tool_use');
});

// ---- Solo habla con Ollama ----
test('no usa la clave de Anthropic ni nombra a su servicio: solo va a la URL configurada', async () => {
  const f = fetchFalso(200, ok({ content: 'ok' }));
  const previa = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-clave-que-no-se-debe-usar';
  try {
    await cliente(f).responder({ system: 's', mensajes: [{ role: 'user', content: 'hola' }] });
  } finally {
    if (previa === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = previa;
  }
  const { url, opciones } = f.llamadas[0];
  assert.ok(url.startsWith(URL_OLLAMA), url);
  assert.ok(!/anthropic/i.test(url + JSON.stringify(opciones.headers) + opciones.body));
  assert.equal(opciones.headers['x-api-key'], undefined);
  assert.equal(opciones.headers.authorization, undefined);
  assert.ok(f.llamadas.every(l => l.url.startsWith(URL_OLLAMA)));
});

// ---- Tiempo máximo propio ----
test('el tiempo máximo por defecto es de 3 minutos (no los 30 segundos de Claude) y se puede cambiar', async () => {
  const f = fetchFalso(200, ok({ content: 'ok' }));
  await cliente(f).responder({ mensajes: [{ role: 'user', content: 'hola' }] });
  assert.ok(f.llamadas[0].opciones.signal instanceof AbortSignal);
  assert.equal(cliente(f).timeoutMs, 180000);
  assert.equal(cliente(f, { timeoutMs: 5000 }).timeoutMs, 5000);
});

test('si Ollama tarda más que el tiempo máximo, responde ia_no_disponible', async () => {
  const colgado = (url, opciones) => new Promise((_, rechazar) => opciones.signal.addEventListener('abort', () => rechazar(new Error('timeout'))));
  const t0 = Date.now();
  await assert.rejects(
    cliente(colgado, { timeoutMs: 60 }).responder({ mensajes: [{ role: 'user', content: 'hola' }] }),
    (e) => e instanceof ErrorIA && e.codigo === 'ia_no_disponible',
  );
  assert.ok(Date.now() - t0 < 3000);
});

// ---- Errores ----
test('Ollama apagado o inalcanzable: ia_no_disponible, sin datos de la petición en el mensaje', async () => {
  const caido = async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:11434 con el texto secreto del pedido'); };
  await assert.rejects(
    cliente(caido).responder({ mensajes: [{ role: 'user', content: 'texto secreto del pedido' }] }),
    (e) => e instanceof ErrorIA && e.codigo === 'ia_no_disponible' && !/secreto|ECONNREFUSED|10\.0\.0\.5/.test(e.message),
  );
});

test('error de respuesta: ia_error con el número de estado y sin datos de la petición', async () => {
  const f = fetchFalso(500, { error: 'falló con el texto secreto' });
  await assert.rejects(
    cliente(f).responder({ mensajes: [{ role: 'user', content: 'texto secreto' }] }),
    (e) => e instanceof ErrorIA && e.codigo === 'ia_error' && e.status === 500 && !/secreto/.test(e.message),
  );
});

test('modelo no descargado (404): ia_error con una pista de qué hacer', async () => {
  const f = fetchFalso(404, { error: { message: 'model "qwen2.5:3b" not found' } });
  await assert.rejects(
    cliente(f).responder({ mensajes: [{ role: 'user', content: 'hola' }] }),
    (e) => e instanceof ErrorIA && e.codigo === 'ia_error' && e.status === 404 && /ollama pull qwen2\.5:3b/.test(e.message),
  );
});

test('una respuesta que no es JSON o que no trae mensaje es ia_error', async () => {
  for (const cuerpo of [new Error('no es json'), {}, { choices: [] }]) {
    await assert.rejects(
      cliente(fetchFalso(200, cuerpo)).responder({ mensajes: [{ role: 'user', content: 'hola' }] }),
      (e) => e instanceof ErrorIA && e.codigo === 'ia_error',
      String(cuerpo),
    );
  }
});
