// O3 · Elección del proveedor de IA por entorno (spec-ia-compose, reglas 1 a 3). Sin red ni Ollama: fetch es falso.
const test = require('node:test');
const assert = require('node:assert');
const { configuracion, clienteDesdeEntorno, crearModeloSimulado, ErrorIA } = require('../src/ia/cliente');
const ErrorIAOrigen = require('../src/ia/error-ia');

const CLAVE = 'sk-ant-clave-de-prueba';

function fetchFalso(cuerpo) {
  const f = async (url, opciones) => { f.llamadas.push({ url, opciones, cuerpo: JSON.parse(opciones.body) }); return { ok: true, status: 200, json: async () => cuerpo }; };
  f.llamadas = [];
  return f;
}
const respuestaOpenAI = { choices: [{ message: { content: 'hola' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
const respuestaClaude = { content: [{ type: 'text', text: 'hola' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' };
const pedido = { mensajes: [{ role: 'user', content: 'hola' }] };

// ---- Configuración ----
test('sin variables el proveedor es anthropic y lo que ya existía no cambia', () => {
  const c = configuracion({});
  assert.equal(c.proveedor, 'anthropic');
  assert.equal(c.apiKey, null);
  assert.equal(c.modelo, 'claude-haiku-5-5');
  assert.equal(c.timeoutMs, 30000);
});

test('IA_PROVEEDOR: ollama o anthropic, sin importar mayúsculas ni espacios; vacío vale anthropic', () => {
  assert.equal(configuracion({ IA_PROVEEDOR: 'ollama' }).proveedor, 'ollama');
  assert.equal(configuracion({ IA_PROVEEDOR: '  Ollama ' }).proveedor, 'ollama');
  assert.equal(configuracion({ IA_PROVEEDOR: 'ANTHROPIC' }).proveedor, 'anthropic');
  assert.equal(configuracion({ IA_PROVEEDOR: '' }).proveedor, 'anthropic');
  assert.equal(configuracion({ IA_PROVEEDOR: 'chatgpt' }).proveedor, 'chatgpt', 'se conserva para poder avisar que no es válido');
});

test('valores por defecto de Ollama: modelo liviano, 3 minutos y la URL según esté o no en el contenedor', () => {
  const fuera = configuracion({ IA_PROVEEDOR: 'ollama' }).ollama;
  assert.deepEqual(fuera, { url: 'http://localhost:11434/v1', modelo: 'qwen2.5:3b', timeoutMs: 180000 });
  assert.equal(configuracion({ IA_PROVEEDOR: 'ollama', ACAI_CONTENEDOR: '1' }).ollama.url, 'http://ollama:11434/v1');
});

test('OLLAMA_URL, OLLAMA_MODELO y OLLAMA_TIMEOUT_MS se pueden cambiar; un tiempo inválido vuelve al de 3 minutos', () => {
  const c = configuracion({ IA_PROVEEDOR: 'ollama', ACAI_CONTENEDOR: '1', OLLAMA_URL: 'http://otra-pc:11434/v1', OLLAMA_MODELO: 'llama3.2:3b', OLLAMA_TIMEOUT_MS: '90000' }).ollama;
  assert.deepEqual(c, { url: 'http://otra-pc:11434/v1', modelo: 'llama3.2:3b', timeoutMs: 90000 });
  for (const malo of ['abc', '0', '-5', '']) assert.equal(configuracion({ OLLAMA_TIMEOUT_MS: malo }).ollama.timeoutMs, 180000, malo);
});

test('el tiempo máximo de Claude y el de Ollama son independientes', () => {
  const c = configuracion({ IA_TIMEOUT_MS: '12000', OLLAMA_TIMEOUT_MS: '240000' });
  assert.equal(c.timeoutMs, 12000);
  assert.equal(c.ollama.timeoutMs, 240000);
});

// ---- Elección del cliente ----
test('por defecto, sin clave no hay cliente (el asistente queda "no configurado"), como hoy', () => {
  assert.equal(clienteDesdeEntorno({}), null);
});

test('con anthropic y clave, el cliente es el de Claude de siempre y llama a su servicio', async () => {
  const f = fetchFalso(respuestaClaude);
  const c = clienteDesdeEntorno({ ANTHROPIC_API_KEY: CLAVE }, { fetchFn: f });
  assert.equal(c.proveedor, 'anthropic');
  assert.equal(c.modelo, 'claude-haiku-5-5');
  await c.responder(pedido);
  assert.equal(f.llamadas[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(f.llamadas[0].opciones.headers['x-api-key'], CLAVE);
});

test('elegir anthropic explícitamente es lo mismo que no elegir nada', () => {
  const a = clienteDesdeEntorno({ IA_PROVEEDOR: 'anthropic', ANTHROPIC_API_KEY: CLAVE });
  assert.equal(a.proveedor, 'anthropic');
  assert.equal(clienteDesdeEntorno({ IA_PROVEEDOR: 'anthropic' }), null, 'sin clave sigue sin haber cliente');
});

test('con ollama el cliente es el local: no necesita clave y llama solo a la URL configurada con el modelo configurado', async () => {
  const f = fetchFalso(respuestaOpenAI);
  const c = clienteDesdeEntorno({ IA_PROVEEDOR: 'ollama', OLLAMA_URL: 'http://ollama:11434/v1', OLLAMA_MODELO: 'qwen2.5:3b' }, { fetchFn: f });
  assert.equal(c.proveedor, 'ollama');
  assert.equal(c.modelo, 'qwen2.5:3b');
  await c.responder(pedido);
  assert.equal(f.llamadas[0].url, 'http://ollama:11434/v1/chat/completions');
  assert.equal(f.llamadas[0].cuerpo.model, 'qwen2.5:3b');
});

test('con ollama no se usa la clave de Anthropic aunque esté cargada', async () => {
  const f = fetchFalso(respuestaOpenAI);
  const c = clienteDesdeEntorno({ IA_PROVEEDOR: 'ollama', ANTHROPIC_API_KEY: CLAVE }, { fetchFn: f });
  await c.responder(pedido);
  assert.ok(!f.llamadas[0].url.includes('anthropic'));
  assert.ok(!JSON.stringify(f.llamadas[0].opciones).includes(CLAVE));
});

test('con ollama se respeta el tiempo máximo propio', () => {
  assert.equal(clienteDesdeEntorno({ IA_PROVEEDOR: 'ollama', OLLAMA_TIMEOUT_MS: '45000' }).timeoutMs, 45000);
  assert.equal(clienteDesdeEntorno({ IA_PROVEEDOR: 'ollama' }).timeoutMs, 180000);
});

test('un proveedor inválido deja el asistente sin configurar y lo avisa, sin romper nada', () => {
  const avisos = [];
  const c = clienteDesdeEntorno({ IA_PROVEEDOR: 'chatgpt', ANTHROPIC_API_KEY: CLAVE }, { avisar: (m) => avisos.push(m) });
  assert.equal(c, null);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /IA_PROVEEDOR/);
  assert.match(avisos[0], /chatgpt/);
  assert.match(avisos[0], /anthropic/);
  assert.match(avisos[0], /ollama/);
  assert.ok(!avisos[0].includes(CLAVE), 'el aviso no muestra la clave');
});

// ---- Piezas compartidas ----
test('el modelo simulado de los tests se identifica como "simulado"', () => {
  const m = crearModeloSimulado([]);
  assert.equal(m.proveedor, 'simulado');
  assert.equal(m.modelo, 'simulado');
});

test('ErrorIA es la misma clase se la importe desde cliente.js o desde su propio archivo', () => {
  assert.equal(ErrorIA, ErrorIAOrigen);
  assert.ok(new ErrorIA('ia_error', 'x') instanceof ErrorIAOrigen);
});
