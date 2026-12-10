// Control de uso de la IA: tope mensual y límite de mensajes por hora (plan de agentes, A2).
// Usa una base en memoria: no toca los datos reales.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { configuracionUso, crearControlUso } = require('../src/ia/uso');

// Reloj controlable: 2026-11-18 12:00 en Buenos Aires (15:00 UTC).
const reloj = (iso = '2026-11-18T15:00:00Z') => {
  let t = new Date(iso).getTime();
  const f = () => new Date(t);
  f.avanzarMinutos = (m) => { t += m * 60000; };
  f.irA = (nuevo) => { t = new Date(nuevo).getTime(); };
  return f;
};
const nuevo = (opciones = {}, ahora = reloj()) =>
  crearControlUso(new DatabaseSync(':memory:'), { topeTokensMes: 1000, maxMensajesHora: 5, avisoPct: 80, ahora, ...opciones });

test('configuración: valores por defecto y variables de entorno', () => {
  const d = configuracionUso({});
  assert.ok(d.topeTokensMes > 0 && d.maxMensajesHora > 0);
  assert.equal(d.avisoPct, 80);
  const c = configuracionUso({ IA_TOPE_TOKENS_MES: '500000', IA_MAX_MENSAJES_HORA: '20' });
  assert.equal(c.topeTokensMes, 500000);
  assert.equal(c.maxMensajesHora, 20);
  assert.equal(configuracionUso({ IA_TOPE_TOKENS_MES: 'x' }).topeTokensMes, d.topeTokensMes);
});

test('sin uso: se puede consultar y no hay aviso', () => {
  const u = nuevo();
  const v = u.verificar();
  assert.equal(v.ok, true);
  assert.equal(v.aviso, false);
  assert.deepEqual(u.resumen(), { mes: '2026-11', tokensEntrada: 0, tokensSalida: 0, tokens: 0, mensajes: 0, tokensLocales: 0, tope: 1000, porcentaje: 0, aviso: false, mensajesUltimaHora: 0, maxMensajesHora: 5 });
});

test('registrar suma tokens y mensajes del mes', () => {
  const u = nuevo();
  u.registrar({ canal: 'panel', uso: { entrada: 100, salida: 20 } });
  u.registrar({ canal: 'telegram', uso: { entrada: 50, salida: 10 } });
  const r = u.resumen();
  assert.equal(r.tokensEntrada, 150);
  assert.equal(r.tokensSalida, 30);
  assert.equal(r.tokens, 180);
  assert.equal(r.mensajes, 2);
  assert.equal(r.porcentaje, 18);
});

test('al llegar al 80% del tope avisa pero todavía deja usar', () => {
  const u = nuevo();
  u.registrar({ canal: 'panel', uso: { entrada: 700, salida: 100 } });
  const v = u.verificar();
  assert.equal(v.ok, true);
  assert.equal(v.aviso, true);
  assert.equal(v.porcentaje, 80);
});

test('al llegar al tope mensual se bloquea con el motivo tope_mensual', () => {
  const u = nuevo();
  u.registrar({ canal: 'panel', uso: { entrada: 900, salida: 100 } });
  const v = u.verificar();
  assert.equal(v.ok, false);
  assert.equal(v.motivo, 'tope_mensual');
});

test('el tope se reinicia al empezar el mes siguiente', () => {
  const ahora = reloj('2026-11-30T15:00:00Z');
  const u = nuevo({}, ahora);
  u.registrar({ canal: 'panel', uso: { entrada: 900, salida: 100 } });
  assert.equal(u.verificar().ok, false);
  ahora.irA('2026-12-01T15:00:00Z');
  assert.equal(u.verificar().ok, true);
  assert.equal(u.resumen().tokens, 0);
  assert.equal(u.resumen().mes, '2026-12');
});

test('el mes se cuenta con la hora del negocio, no con la UTC', () => {
  // 2026-12-01 01:00 UTC todavía es 30 de noviembre a las 22:00 en Buenos Aires.
  const u = nuevo({}, reloj('2026-12-01T01:00:00Z'));
  assert.equal(u.resumen().mes, '2026-11');
});

test('límite de mensajes por hora: se bloquea con limite_horario y se libera pasada la hora', () => {
  const ahora = reloj();
  const u = nuevo({}, ahora);
  for (let i = 0; i < 5; i++) u.registrar({ canal: 'panel', uso: { entrada: 1, salida: 1 } });
  const v = u.verificar();
  assert.equal(v.ok, false);
  assert.equal(v.motivo, 'limite_horario');
  ahora.avanzarMinutos(61);
  assert.equal(u.verificar().ok, true);
});

test('si se cumplen los dos límites, avisa el tope mensual', () => {
  const u = nuevo();
  for (let i = 0; i < 5; i++) u.registrar({ canal: 'panel', uso: { entrada: 300, salida: 0 } });
  assert.equal(u.verificar().motivo, 'tope_mensual');
});

test('el uso queda guardado en la base y lo ve otra instancia', () => {
  const db = new DatabaseSync(':memory:');
  const a = crearControlUso(db, { topeTokensMes: 1000, maxMensajesHora: 5, ahora: reloj() });
  a.registrar({ canal: 'panel', uso: { entrada: 10, salida: 5 } });
  const b = crearControlUso(db, { topeTokensMes: 1000, maxMensajesHora: 5, ahora: reloj() });
  assert.equal(b.resumen().tokens, 15);
});

test('un uso con valores raros no rompe la cuenta', () => {
  const u = nuevo();
  u.registrar({ canal: 'panel', uso: { entrada: -5, salida: NaN } });
  u.registrar({ canal: 'panel' });
  assert.equal(u.resumen().tokens, 0);
  assert.equal(u.resumen().mensajes, 2);
});
