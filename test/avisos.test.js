// R1 · Avisos de pedidos resilientes (spec-avisos, INV-07). Servicios y esperas simulados: no usa la red.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { crearAvisos } = require('../src/avisos');

const DIA = 24 * 60 * 60 * 1000;
const falla = (datos, texto = 'falló') => Object.assign(new Error(texto), datos);
const OK = { enviado: true };

function armar(opciones = {}) {
  const db = opciones.db || new DatabaseSync(':memory:');
  const esperas = [];
  const lineas = [];
  const avisos = crearAvisos(db, { dormir: async (ms) => { esperas.push(ms); }, log: (l) => lineas.push(l), ...opciones });
  return { db, avisos, esperas, lineas };
}
/** Envío simulado: cada elemento es un error (se lanza) o un resultado; el último se repite. */
function servicio(...respuestas) {
  const llamadas = [];
  const enviar = async (opciones) => {
    llamadas.push(opciones);
    const r = respuestas[Math.min(llamadas.length - 1, respuestas.length - 1)];
    if (r instanceof Error) throw r;
    return r;
  };
  return { enviar, llamadas };
}
async function mandar(a, s, canal = 'mail', pedidoId = 7) {
  a.avisos.disparar({ pedidoId, canal, enviar: s.enviar });
  await a.avisos.esperar();
  return a.avisos.listar()[0];
}
const resumen = (f) => [f.pedido_id, f.canal, f.estado, f.intentos, f.motivo];

test('un envío correcto queda como enviado en un intento, sin esperas', async () => {
  const a = armar(), s = servicio(OK);
  assert.deepEqual(resumen(await mandar(a, s)), [7, 'mail', 'enviado', 1, '']);
  assert.deepEqual(a.esperas, []);
});

test('dos errores 503 y luego correcto: 3 intentos con esperas de 1 y 2 s', async () => {
  const a = armar(), s = servicio(falla({ status: 503 }), falla({ status: 503 }), OK);
  assert.deepEqual(resumen(await mandar(a, s)), [7, 'mail', 'enviado', 3, '']);
  assert.equal(s.llamadas.length, 3);
  assert.deepEqual(a.esperas, [1000, 2000]);
});

test('si siempre falla: 4 intentos, esperas de 1, 2 y 4 s, y queda fallido', async () => {
  const a = armar(), s = servicio(falla({ status: 500 }));
  assert.deepEqual(resumen(await mandar(a, s)), [7, 'mail', 'fallido', 4, 'http_500']);
  assert.equal(s.llamadas.length, 4);
  assert.deepEqual(a.esperas, [1000, 2000, 4000]);
});

test('un error de red se reintenta', async () => {
  const a = armar(), s = servicio(new TypeError('fetch failed'), OK);
  assert.deepEqual(resumen(await mandar(a, s)), [7, 'mail', 'enviado', 2, '']);
});

test('un rechazo (HTTP menor a 500) no se reintenta', async () => {
  for (const status of [400, 403, 429]) {
    const a = armar(), s = servicio(falla({ status }));
    assert.deepEqual(resumen(await mandar(a, s)), [7, 'mail', 'fallido', 1, `http_${status}`]);
    assert.deepEqual(a.esperas, []);
  }
});

test('por SMTP, un código 500 o mayor no se reintenta y uno temporal sí', async () => {
  const a = armar(), definitivo = servicio(falla({ responseCode: 550 }));
  assert.deepEqual(resumen(await mandar(a, definitivo)), [7, 'mail', 'fallido', 1, 'smtp_550']);
  const b = armar(), temporal = servicio(falla({ responseCode: 421 }), OK);
  assert.deepEqual(resumen(await mandar(b, temporal)), [7, 'mail', 'enviado', 2, '']);
});

test('un intento que supera el máximo se corta, se avisa al envío y se reintenta', async () => {
  const a = armar({ maximoPorIntentoMs: 20 });
  const senales = [];
  const enviar = ({ signal }) => { senales.push(signal); return new Promise(() => {}); };
  const f = await mandar(a, { enviar });
  assert.deepEqual(resumen(f), [7, 'mail', 'fallido', 4, 'tiempo_agotado']);
  assert.ok(senales.every(s => s.aborted));
});

test('el máximo por intento es 3 segundos si no se indica otro', () => {
  assert.equal(require('../src/avisos').MAXIMO_POR_INTENTO_MS, 3000);
});

test('cada aviso tiene una clave de no repetición, igual en sus reintentos y distinta entre avisos', async () => {
  const a = armar(), uno = servicio(falla({ status: 502 }), OK), otro = servicio(OK);
  await mandar(a, uno);
  await mandar(a, otro);
  assert.equal(uno.llamadas[0].claveUnica, uno.llamadas[1].claveUnica);
  assert.notEqual(uno.llamadas[0].claveUnica, otro.llamadas[0].claveUnica);
});

test('un canal sin datos queda no_configurado, sin intentos', async () => {
  const a = armar(), s = servicio({ enviado: false, motivo: 'sin destinatario' });
  assert.deepEqual(resumen(await mandar(a, s)), [7, 'mail', 'no_configurado', 0, '']);
});

test('los canales son independientes: uno no espera al otro ni lo repite', async () => {
  let soltar;
  const a = armar({ dormir: () => new Promise(r => { soltar = r; }) });
  const mail = servicio(falla({ status: 503 }), OK), telegram = servicio(OK);
  a.avisos.disparar({ pedidoId: 1, canal: 'mail', enviar: mail.enviar });
  a.avisos.disparar({ pedidoId: 1, canal: 'telegram', enviar: telegram.enviar });
  await new Promise(r => setImmediate(r));
  const estados = () => Object.fromEntries(a.avisos.listar().map(f => [f.canal, f.estado]));
  assert.deepEqual(estados(), { mail: 'pendiente', telegram: 'enviado' });
  soltar();
  await a.avisos.esperar();
  assert.deepEqual(estados(), { mail: 'enviado', telegram: 'enviado' });
  assert.equal(telegram.llamadas.length, 1);
});

test('cada intento se anota en el registro del servidor', async () => {
  const a = armar();
  await mandar(a, servicio(falla({ status: 503 }, 'Servicio caído'), OK));
  assert.equal(a.lineas.length, 2);
  assert.match(a.lineas[0], /\[mail\].*pedido #7.*intento 1.*http_503.*Servicio caído/);
  assert.match(a.lineas[1], /intento 2.*enviado/);
});

test('si no se puede guardar el registro, el aviso se envía igual', async () => {
  const a = armar(), s = servicio(falla({ status: 503 }), OK);
  a.db.exec('DROP TABLE avisos');
  a.avisos.disparar({ pedidoId: 7, canal: 'mail', enviar: s.enviar });
  await a.avisos.esperar();
  assert.equal(s.llamadas.length, 2);
});

test('al arrancar, los pendientes anteriores pasan a interrumpido', async () => {
  const a = armar();
  a.avisos.disparar({ pedidoId: 3, canal: 'telegram', enviar: () => new Promise(r => setTimeout(() => r(OK), 20)) });
  assert.equal(a.avisos.listar()[0].estado, 'pendiente');
  const nuevo = armar({ db: a.db });
  nuevo.avisos.marcarInterrumpidos();
  assert.equal(nuevo.avisos.listar()[0].estado, 'interrumpido');
  await a.avisos.esperar();
});

test('lista los últimos 20, nuevos primero, borra los de más de 90 días y no guarda otros datos', async () => {
  let ahora = Date.parse('2026-08-01T15:00:00Z');
  const a = armar({ ahora: () => new Date(ahora) });
  await mandar(a, servicio(OK), 'mail', 1);
  ahora += 89 * DIA;
  await mandar(a, servicio(OK), 'mail', 2);
  assert.equal(a.avisos.listar().length, 2);
  ahora += 2 * DIA;
  for (let i = 0; i < 22; i++) { ahora += 1000; await mandar(a, servicio(OK), 'mail', 100 + i); }
  const lista = a.avisos.listar();
  assert.equal(lista.length, 20);
  assert.equal(lista[0].pedido_id, 121);
  assert.equal(a.db.prepare('SELECT COUNT(*) n FROM avisos WHERE pedido_id = 1').get().n, 0);
  assert.match(lista[0].momento, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual(Object.keys(lista[0]).sort(), ['canal', 'estado', 'id', 'intentos', 'momento', 'motivo', 'pedido_id']);
});
