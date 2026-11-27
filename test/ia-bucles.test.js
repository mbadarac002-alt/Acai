// D6a · Corte de bucles del agente (spec 10, INV-08). Modelo y herramientas simulados.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { crearAgentePropietaria } = require('../src/ia/agente-propietaria');
const { crearModeloSimulado } = require('../src/ia/cliente');
const { crearControlUso } = require('../src/ia/uso');
const { crearPropuestas } = require('../src/ia/propuestas');

function armar(respuestas) {
  const db = new DatabaseSync(':memory:');
  const uso = crearControlUso(db, { topeTokensMes: 100000, maxMensajesHora: 50 });
  const propuestas = crearPropuestas(db);
  const ia = crearModeloSimulado(respuestas);
  const ejecutadas = [];
  const herramientas = {
    definiciones: [{ name: 'resumen_caja', description: 'x', input_schema: { type: 'object' } }],
    ejecutar(nombre, entrada) { ejecutadas.push([nombre, entrada]); return { ok: true }; },
  };
  const agente = crearAgentePropietaria({ ia, herramientas, uso, propuestas });
  const conversar = () => agente.conversar({ mensajes: [{ role: 'user', content: '¿cómo vamos?' }], canal: 'panel' });
  return { conversar, ia, ejecutadas, propuestas };
}
const pide = (...entradas) => ({ llamadasHerramientas: entradas.map((entrada, i) => ({ id: 't' + i, nombre: 'resumen_caja', entrada })) });
const dia = { desde: '2026-11-25', hasta: '2026-11-25' };

test('si repite la misma herramienta con los mismos parámetros, no la ejecuta otra vez ni vuelve a llamar al modelo', async () => {
  const a = armar(() => pide(dia));
  const r = await a.conversar();
  assert.equal(a.ia.llamadas.length, 2);
  assert.equal(a.ejecutadas.length, 1);
  assert.match(r.texto, /No pude terminar la consulta/);
  assert.equal(a.propuestas.listarActividad()[0].resultado, 'error');
});

test('el orden de los parámetros no importa para detectar la repetición', async () => {
  const a = armar([pide({ desde: '2026-11-25', hasta: '2026-11-26' }), pide({ hasta: '2026-11-26', desde: '2026-11-25' })]);
  await a.conversar();
  assert.equal(a.ejecutadas.length, 1);
});

test('dos pedidos iguales en una misma respuesta: se ejecuta uno solo y se corta', async () => {
  const a = armar([pide(dia, dia)]);
  await a.conversar();
  assert.equal(a.ia.llamadas.length, 1);
  assert.equal(a.ejecutadas.length, 1);
});

test('con parámetros distintos no se corta antes de las 5 llamadas al modelo', async () => {
  let n = 0;
  const a = armar(() => pide({ desde: `2026-11-0${++n}` }));
  const r = await a.conversar();
  assert.equal(a.ia.llamadas.length, 5);
  assert.equal(a.ejecutadas.length, 5);
  assert.match(r.texto, /No pude terminar/);
});

test('repetir una consulta que no es la inmediata anterior está permitido', async () => {
  const a = armar([pide({ desde: 'a' }), pide({ desde: 'b' }), pide({ desde: 'a' }), { texto: 'listo' }]);
  assert.equal((await a.conversar()).texto, 'listo');
  assert.equal(a.ejecutadas.length, 3);
});
