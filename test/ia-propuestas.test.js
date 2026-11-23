// C2 · Propuestas del asistente (con vencimiento y estado) y registro de actividad (RA-2 y RA-6).
// Usa una base en memoria: no toca los datos reales.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { crearPropuestas } = require('../src/ia/propuestas');

const reloj = (iso = '2026-11-18T15:00:00Z') => {
  let t = new Date(iso).getTime();
  const f = () => new Date(t);
  f.avanzarMinutos = (m) => { t += m * 60000; };
  return f;
};
const nuevo = (ahora = reloj(), opciones = {}) => crearPropuestas(new DatabaseSync(':memory:'), { ahora, ...opciones });
const gasto = { tipo: 'gasto', datos: { fecha: '2026-11-18', monto: 5000, categoria_id: 1 }, resumen: { monto: 5000, categoria: 'mercadería' }, canal: 'panel' };

test('crear: queda pendiente, con un identificador difícil de adivinar y vence a los 15 minutos', () => {
  const p = nuevo();
  const a = p.crear(gasto), b = p.crear(gasto);
  assert.equal(a.estado, 'pendiente');
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(a.id, b.id);
  assert.equal(new Date(a.vence_en).getTime() - new Date(a.creada_en).getTime(), 15 * 60000);
});

test('obtener: devuelve lo que se guardó, con los datos y el resumen como objetos', () => {
  const p = nuevo();
  const { id } = p.crear(gasto);
  const x = p.obtener(id);
  assert.equal(x.tipo, 'gasto');
  assert.equal(x.canal, 'panel');
  assert.deepEqual(x.datos, gasto.datos);
  assert.deepEqual(x.resumen, gasto.resumen);
  assert.equal(p.obtener('no-existe'), null);
});

test('solo se aceptan los tipos de carga previstos y un canal válido', () => {
  const p = nuevo();
  assert.throws(() => p.crear({ ...gasto, tipo: 'eliminar_pedido' }), /tipo/i);
  assert.throws(() => p.crear({ ...gasto, canal: 'whatsapp' }), /canal/i);
});

test('vencimiento: pasados los 15 minutos figura vencida y no se puede resolver', () => {
  const ahora = reloj();
  const p = nuevo(ahora);
  const { id } = p.crear(gasto);
  ahora.avanzarMinutos(14);
  assert.equal(p.obtener(id).estado, 'pendiente');
  ahora.avanzarMinutos(2);
  assert.equal(p.obtener(id).estado, 'vencida');
  assert.deepEqual(p.resolver(id, 'confirmada', { referencia: 7 }), { ok: false, motivo: 'vencida' });
});

test('resolver: confirmar funciona una sola vez; el segundo intento se rechaza', () => {
  const p = nuevo();
  const { id } = p.crear(gasto);
  const r1 = p.resolver(id, 'confirmada', { referencia: 42 });
  assert.equal(r1.ok, true);
  assert.equal(p.obtener(id).estado, 'confirmada');
  assert.equal(p.obtener(id).referencia, 42);
  assert.deepEqual(p.resolver(id, 'confirmada', { referencia: 43 }), { ok: false, motivo: 'ya_resuelta' });
  assert.equal(p.obtener(id).referencia, 42, 'no se pisa la referencia');
});

test('resolver: una propuesta cancelada no se puede confirmar después, ni al revés', () => {
  const p = nuevo();
  const a = p.crear(gasto), b = p.crear(gasto);
  assert.equal(p.resolver(a.id, 'cancelada').ok, true);
  assert.equal(p.resolver(a.id, 'confirmada').motivo, 'ya_resuelta');
  p.resolver(b.id, 'confirmada');
  assert.equal(p.resolver(b.id, 'cancelada').motivo, 'ya_resuelta');
});

test('resolver: propuesta inexistente y estado inválido', () => {
  const p = nuevo();
  assert.deepEqual(p.resolver('no-existe', 'confirmada'), { ok: false, motivo: 'no_existe' });
  const { id } = p.crear(gasto);
  assert.throws(() => p.resolver(id, 'borrada'), /estado/i);
});

test('las propuestas guardadas las ve otra instancia sobre la misma base', () => {
  const db = new DatabaseSync(':memory:');
  const a = crearPropuestas(db, { ahora: reloj() });
  const { id } = a.crear(gasto);
  const b = crearPropuestas(db, { ahora: reloj() });
  assert.equal(b.obtener(id).tipo, 'gasto');
});

test('actividad: registra canal, acción, resultado y referencia, y lista primero lo más reciente', () => {
  const ahora = reloj();
  const p = nuevo(ahora);
  p.registrarActividad({ canal: 'panel', accion: 'propuesta_creada', resultado: 'ok', detalle: 'Gasto de $5.000', referencia: { tipo: 'propuesta', id: 'abc' } });
  ahora.avanzarMinutos(1);
  p.registrarActividad({ canal: 'telegram', accion: 'gasto_confirmado', resultado: 'ok', detalle: 'Gasto #12', referencia: { tipo: 'gasto', id: 12 } });
  const lista = p.listarActividad();
  assert.equal(lista.length, 2);
  assert.equal(lista[0].canal, 'telegram');
  assert.equal(lista[0].accion, 'gasto_confirmado');
  assert.deepEqual(lista[0].referencia, { tipo: 'gasto', id: 12 });
  assert.equal(lista[1].detalle, 'Gasto de $5.000');
  assert.match(lista[0].momento, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, 'la fecha se muestra con la hora del negocio');
});

test('actividad: acepta resultados de error y respeta el límite del listado', () => {
  const p = nuevo();
  for (let i = 0; i < 5; i++) p.registrarActividad({ canal: 'panel', accion: 'carga_rechazada', resultado: 'error', detalle: `intento ${i}` });
  assert.equal(p.listarActividad({ limite: 3 }).length, 3);
  assert.equal(p.listarActividad()[0].resultado, 'error');
  assert.throws(() => p.registrarActividad({ canal: 'panel', accion: 'x', resultado: 'raro' }), /resultado/i);
});

test('actividad: sin referencia queda en null', () => {
  const p = nuevo();
  p.registrarActividad({ canal: 'panel', accion: 'consulta', resultado: 'ok', detalle: '¿Cuánto vendimos?' });
  assert.equal(p.listarActividad()[0].referencia, null);
});
