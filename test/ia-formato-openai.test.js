// O1 · Traducción entre el formato de Claude (el que usa el agente) y el de OpenAI (el que habla Ollama). spec-ia-compose, regla 4.
// Son funciones puras: no llaman a ninguna IA ni a la red.
const test = require('node:test');
const assert = require('node:assert');
const { herramientasAOpenAI, mensajesAOpenAI, respuestaDesdeOpenAI } = require('../src/ia/formato-openai');

const esquema = { type: 'object', properties: { desde: { type: 'string' }, hasta: { type: 'string' } }, required: ['desde', 'hasta'] };

// ---- Definiciones de herramientas ----
test('herramientas: input_schema pasa a function.parameters y no se modifica la lista original', () => {
  const definiciones = [{ name: 'resumen_caja', description: 'Resumen de un rango de fechas', input_schema: esquema }];
  const copia = JSON.parse(JSON.stringify(definiciones));
  assert.deepEqual(herramientasAOpenAI(definiciones), [
    { type: 'function', function: { name: 'resumen_caja', description: 'Resumen de un rango de fechas', parameters: esquema } },
  ]);
  assert.deepEqual(definiciones, copia, 'no se toca la entrada');
});

test('herramientas: sin herramientas no se manda nada', () => {
  assert.equal(herramientasAOpenAI(undefined), undefined);
  assert.equal(herramientasAOpenAI([]), undefined);
});

test('herramientas: una herramienta sin descripción ni esquema recibe valores por defecto válidos', () => {
  assert.deepEqual(herramientasAOpenAI([{ name: 'estado' }]), [
    { type: 'function', function: { name: 'estado', description: '', parameters: { type: 'object', properties: {} } } },
  ]);
});

// ---- Mensajes ----
test('mensajes: el system va primero como mensaje propio; sin system no se agrega', () => {
  const conSystem = mensajesAOpenAI('Sos el asistente.', [{ role: 'user', content: 'Hola' }]);
  assert.deepEqual(conSystem, [{ role: 'system', content: 'Sos el asistente.' }, { role: 'user', content: 'Hola' }]);
  assert.deepEqual(mensajesAOpenAI('', [{ role: 'user', content: 'Hola' }]), [{ role: 'user', content: 'Hola' }]);
  assert.deepEqual(mensajesAOpenAI(undefined, [{ role: 'user', content: 'Hola' }]), [{ role: 'user', content: 'Hola' }]);
});

test('mensajes: turnos de texto de la persona y del asistente', () => {
  assert.deepEqual(mensajesAOpenAI(null, [
    { role: 'user', content: '¿Cuánto vendí?' }, { role: 'assistant', content: 'Vendiste $100.000.' }, { role: 'user', content: 'Gracias' },
  ]), [
    { role: 'user', content: '¿Cuánto vendí?' }, { role: 'assistant', content: 'Vendiste $100.000.' }, { role: 'user', content: 'Gracias' },
  ]);
});

test('mensajes: el asistente que pide una herramienta pasa a tool_calls con los argumentos como texto JSON', () => {
  const r = mensajesAOpenAI(null, [{ role: 'assistant', content: [
    { type: 'text', text: 'Reviso la caja.' },
    { type: 'tool_use', id: 'toolu_1', name: 'resumen_caja', input: { desde: '2026-11-01', hasta: '2026-11-30' } },
  ] }]);
  assert.deepEqual(r, [{
    role: 'assistant', content: 'Reviso la caja.',
    tool_calls: [{ id: 'toolu_1', type: 'function', function: { name: 'resumen_caja', arguments: '{"desde":"2026-11-01","hasta":"2026-11-30"}' } }],
  }]);
});

test('mensajes: sin texto el contenido queda vacío (nunca ausente) y puede haber varias herramientas a la vez', () => {
  const r = mensajesAOpenAI(null, [{ role: 'assistant', content: [
    { type: 'tool_use', id: 'a', name: 'listar_cierres', input: {} },
    { type: 'tool_use', id: 'b', name: 'listar_gastos', input: { desde: '2026-11-01' } },
  ] }]);
  assert.equal(r.length, 1);
  assert.equal(r[0].content, '');
  assert.deepEqual(r[0].tool_calls.map(t => [t.id, t.function.name, t.function.arguments]), [['a', 'listar_cierres', '{}'], ['b', 'listar_gastos', '{"desde":"2026-11-01"}']]);
});

test('mensajes: los resultados de herramientas pasan a mensajes "tool", uno por resultado y en el mismo orden', () => {
  const r = mensajesAOpenAI(null, [{ role: 'user', content: [
    { type: 'tool_result', tool_use_id: 'a', content: '{"cierres":[]}' },
    { type: 'tool_result', tool_use_id: 'b', content: '{"error":"Falta la fecha."}', is_error: true },
  ] }]);
  assert.deepEqual(r, [
    { role: 'tool', tool_call_id: 'a', content: '{"cierres":[]}' },
    { role: 'tool', tool_call_id: 'b', content: '{"error":"Falta la fecha."}' },
  ]);
});

test('mensajes: un resultado que no es texto se convierte a JSON', () => {
  const r = mensajesAOpenAI(null, [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: { total: 5 } }] }]);
  assert.deepEqual(r, [{ role: 'tool', tool_call_id: 'a', content: '{"total":5}' }]);
});

test('mensajes: una conversación completa con una herramienta, de punta a punta', () => {
  const r = mensajesAOpenAI('Sos el asistente.', [
    { role: 'user', content: '¿Cuánto vendí en noviembre?' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'resumen_caja', input: { desde: '2026-11-01', hasta: '2026-11-30' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"ventas_totales":500000}' }] },
  ]);
  assert.deepEqual(r.map(m => m.role), ['system', 'user', 'assistant', 'tool']);
  assert.equal(r[2].tool_calls[0].id, r[3].tool_call_id, 'el resultado apunta a la llamada que lo pidió');
});

test('mensajes: no se modifica la lista original', () => {
  const original = [{ role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'x', input: { n: 1 } }] }];
  const copia = JSON.parse(JSON.stringify(original));
  mensajesAOpenAI('s', original);
  assert.deepEqual(original, copia);
});

// ---- Respuesta ----
const respuesta = (mensaje, extra = {}) => ({ choices: [{ message: mensaje, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 30 }, ...extra });

test('respuesta: solo texto', () => {
  assert.deepEqual(respuestaDesdeOpenAI(respuesta({ role: 'assistant', content: 'Vendiste $500.000.' })), {
    texto: 'Vendiste $500.000.', llamadasHerramientas: [], uso: { entrada: 120, salida: 30 }, motivoParada: 'end_turn',
  });
});

test('respuesta: una herramienta con los argumentos como texto JSON', () => {
  const r = respuestaDesdeOpenAI({
    choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [
      { id: 'call_1', type: 'function', function: { name: 'resumen_caja', arguments: '{"desde":"2026-11-01","hasta":"2026-11-30"}' } }] } }],
    usage: { prompt_tokens: 200, completion_tokens: 15 },
  });
  assert.equal(r.texto, '');
  assert.deepEqual(r.llamadasHerramientas, [{ id: 'call_1', nombre: 'resumen_caja', entrada: { desde: '2026-11-01', hasta: '2026-11-30' } }]);
  assert.equal(r.motivoParada, 'tool_use');
  assert.deepEqual(r.uso, { entrada: 200, salida: 15 });
});

test('respuesta: texto junto con varias herramientas, y argumentos que ya vienen como objeto', () => {
  const r = respuestaDesdeOpenAI(respuesta({ role: 'assistant', content: 'Consulto dos cosas.', tool_calls: [
    { id: 'a', type: 'function', function: { name: 'listar_cierres', arguments: { desde: '2026-11-01' } } },
    { id: 'b', type: 'function', function: { name: 'listar_gastos', arguments: '{}' } },
  ] }));
  assert.equal(r.texto, 'Consulto dos cosas.');
  assert.deepEqual(r.llamadasHerramientas.map(l => [l.id, l.nombre, l.entrada]), [['a', 'listar_cierres', { desde: '2026-11-01' }], ['b', 'listar_gastos', {}]]);
  assert.equal(r.motivoParada, 'tool_use', 'si hay herramientas, el motivo es tool_use aunque el modelo diga "stop"');
});

test('respuesta: argumentos inválidos o ausentes quedan como objeto vacío (la herramienta pedirá lo que falte)', () => {
  const r = respuestaDesdeOpenAI(respuesta({ content: null, tool_calls: [
    { id: 'a', function: { name: 'x', arguments: '{esto no es json' } },
    { id: 'b', function: { name: 'y' } },
    { id: 'c', function: { name: 'z', arguments: '"texto suelto"' } },
  ] }));
  assert.deepEqual(r.llamadasHerramientas.map(l => l.entrada), [{}, {}, {}]);
  assert.equal(r.texto, '', 'content null es texto vacío');
});

test('respuesta: si una llamada no trae identificador se le asigna uno propio y único', () => {
  const r = respuestaDesdeOpenAI(respuesta({ content: '', tool_calls: [
    { function: { name: 'a', arguments: '{}' } }, { id: '', function: { name: 'b', arguments: '{}' } }, { id: 'real', function: { name: 'c', arguments: '{}' } },
  ] }));
  const ids = r.llamadasHerramientas.map(l => l.id);
  assert.equal(new Set(ids).size, 3);
  assert.equal(ids[2], 'real');
  assert.ok(ids[0] && ids[1]);
});

test('respuesta: los identificadores sirven para volver a armar la conversación (ida y vuelta)', () => {
  const r = respuestaDesdeOpenAI(respuesta({ content: '', tool_calls: [{ function: { name: 'x', arguments: '{"n":1}' } }] }));
  const l = r.llamadasHerramientas[0];
  const vuelta = mensajesAOpenAI(null, [
    { role: 'assistant', content: [{ type: 'tool_use', id: l.id, name: l.nombre, input: l.entrada }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: l.id, content: '{"ok":true}' }] },
  ]);
  assert.equal(vuelta[0].tool_calls[0].id, vuelta[1].tool_call_id);
  assert.equal(vuelta[0].tool_calls[0].function.arguments, '{"n":1}');
});

test('respuesta: motivos de parada y uso de tokens', () => {
  assert.equal(respuestaDesdeOpenAI({ choices: [{ finish_reason: 'length', message: { content: 'cortado' } }] }).motivoParada, 'max_tokens');
  assert.equal(respuestaDesdeOpenAI({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }).motivoParada, 'end_turn');
  assert.equal(respuestaDesdeOpenAI({ choices: [{ message: { content: 'ok' } }] }).motivoParada, 'end_turn', 'sin motivo se asume que terminó');
  // sin datos de uso, o con datos inválidos, cuentan 0
  assert.deepEqual(respuestaDesdeOpenAI({ choices: [{ message: { content: 'ok' } }] }).uso, { entrada: 0, salida: 0 });
  assert.deepEqual(respuestaDesdeOpenAI({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 'x', completion_tokens: -3 } }).uso, { entrada: 0, salida: 0 });
});

test('respuesta: una respuesta sin mensaje se marca como "sin_respuesta" para que el cliente la trate como error', () => {
  for (const datos of [{}, { choices: [] }, { choices: [{}] }, null, undefined]) {
    const r = respuestaDesdeOpenAI(datos);
    assert.equal(r.motivoParada, 'sin_respuesta', JSON.stringify(datos));
    assert.deepEqual([r.texto, r.llamadasHerramientas], ['', []]);
  }
});
