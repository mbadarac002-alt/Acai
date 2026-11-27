// D2 · Asistente de la propietaria, cargas: las herramientas de carga SOLO crean propuestas (P1, P2, RA-1, RA-2, RA-3 y RA-7).
// Nada se guarda hasta que la aplicación confirme la propuesta. Modelo simulado: no se llama a la IA real.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-ia-carga-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const caja = require('../src/caja');
const delivery = require('../src/delivery');
const { listarPedidosMayoristas } = require('../src/pedidos-lectura');
const { db, getConfig } = require('../src/db');
const { crearHerramientasLectura } = require('../src/ia/herramientas-lectura');
const { crearHerramientasCarga, combinarHerramientas } = require('../src/ia/herramientas-carga');
const { crearConfirmacion } = require('../src/ia/confirmacion');
const { crearAgentePropietaria } = require('../src/ia/agente-propietaria');
const { crearModeloSimulado } = require('../src/ia/cliente');
const { crearControlUso } = require('../src/ia/uso');
const { crearPropuestas } = require('../src/ia/propuestas');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  await adm('/config', 'PUT', { ...cfgBase, precio_bowl_efectivo: 2000, precio_bowl_transferencia: 2000, precio_bowl_desde: '2026-01-01', precio_pote_medio: 6000, precio_pote_kilo: 11000 });
});
test.after(() => { server.close(); });

const contar = (t) => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
const reloj = () => new Date('2026-11-18T15:00:00Z');
const gasto = { fecha: '2026-11-17', monto: 5000, categoria_id: 1, nota: 'bolsas' };
const cierre = { punto_venta_id: 2, fecha: '2026-11-17', tipo: 'trabajado', fondo_inicial: 0, bowls_efectivo: 1, bowls_transferencia: 1, gastos: 0, efectivo_contado: 2000 };
const pedido = { dni: '30999888', nombre: 'Marta Díaz', direccion: 'Calle 5 55', telefono: '11 5000-1111', potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20' };

function armar(respuestas) {
  const dbMem = new DatabaseSync(':memory:');
  const propuestas = crearPropuestas(db, { ahora: reloj });
  const lectura = crearHerramientasLectura({
    resumenCaja: caja.resumenCaja, listarCierres: caja.listarCierres, listarGastos: caja.listarGastos,
    listarPedidosDelivery: delivery.listarPedidosDelivery, listarPedidosMayoristas, configuracion: () => ({ ...getConfig(), ...caja.preciosBowlParaConfig() }),
  });
  const carga = crearHerramientasCarga({ simularCierre: (b) => caja.procesarCierre(b, true), simularGasto: (b) => caja.procesarGasto(b, true), simularPedido: (b) => delivery.procesarPedido(b, true), propuestas });
  const herramientas = combinarHerramientas(lectura, carga);
  const uso = crearControlUso(dbMem, { topeTokensMes: 100000, maxMensajesHora: 100, ahora: reloj });
  const ia = crearModeloSimulado(respuestas);
  const catalogos = () => ({ puntos_venta: [{ id: 1, nombre: 'Miramar 1' }, { id: 2, nombre: 'Miramar 2' }], categorias: [{ id: 1, nombre: 'mercadería', tipo: 'stock' }] });
  const agente = crearAgentePropietaria({ ia, herramientas, uso, propuestas, ahora: reloj, catalogos });
  return { agente, ia, propuestas, carga, herramientas, confirmacion: crearConfirmacion(propuestas) };
}
const ctx = (canal = 'panel') => ({ canal, propuestasCreadas: [] });
const pregunta = (t) => [{ role: 'user', content: t }];

// ---------- Herramientas ----------
test('hay una herramienta por cada carga y ninguna confirma, elimina ni corrige', () => {
  const { carga } = armar([]);
  assert.deepEqual(carga.definiciones.map(d => d.name).sort(), ['proponer_cierre', 'proponer_delivery', 'proponer_gasto']);
  for (const d of carga.definiciones) assert.ok(!/(confirmar|eliminar|borrar|corregir|cancelar)/i.test(d.name + d.description.slice(0, 60)), d.name);
});

test('proponer un gasto crea una propuesta pendiente con el resumen y NO guarda el gasto', () => {
  const { carga, propuestas } = armar([]);
  const antes = [contar('gastos_generales'), contar('ia_propuestas')];
  const c = ctx('telegram');
  const r = carga.ejecutar('proponer_gasto', gasto, c);
  assert.equal(r.error, undefined);
  assert.equal(r.estado, 'pendiente');
  assert.equal(r.resumen.monto, 5000);
  assert.equal(r.resumen.categoria, 'mercadería');
  assert.equal(contar('gastos_generales'), antes[0]);
  assert.equal(contar('ia_propuestas'), antes[1] + 1);
  const p = propuestas.obtener(r.propuesta_id);
  assert.deepEqual([p.tipo, p.canal, p.estado], ['gasto', 'telegram', 'pendiente']);
  assert.equal(c.propuestasCreadas.length, 1);
  assert.equal(propuestas.listarActividad()[0].accion, 'propuesta_creada');
});

test('el resumen de un cierre trae lo que calcula el servidor: esperado, diferencia y ventas', () => {
  const { carga } = armar([]);
  const r = carga.ejecutar('proponer_cierre', cierre, ctx());
  assert.equal(r.resumen.punto_venta, 'Miramar 2');
  assert.equal(r.resumen.efectivo_esperado, 2000);
  assert.equal(r.resumen.diferencia, 0);
  assert.equal(r.resumen.ventas, 4000);
});

test('un pedido de delivery propuesto avisa si el cliente es nuevo y muestra el total', () => {
  const { carga } = armar([]);
  const r = carga.ejecutar('proponer_delivery', pedido, ctx());
  assert.equal(r.resumen.total, 23000);
  assert.equal(r.resumen.cliente_nuevo, true);
});

test('si el servidor rechaza los datos, devuelve el motivo y NO crea propuesta (RA-3)', () => {
  const { carga } = armar([]);
  const antes = contar('ia_propuestas');
  const c = ctx();
  const r = carga.ejecutar('proponer_gasto', { ...gasto, monto: -5 }, c);
  assert.ok(Array.isArray(r.error) && r.error.length > 0);
  assert.equal(contar('ia_propuestas'), antes);
  assert.equal(c.propuestasCreadas.length, 0);
});

test('un cierre repetido se rechaza al proponer, con el mismo mensaje que el panel', async () => {
  await adm('/caja/cierres', 'POST', { ...cierre, punto_venta_id: 3 });
  const { carga } = armar([]);
  const r = carga.ejecutar('proponer_cierre', { ...cierre, punto_venta_id: 3 }, ctx());
  assert.match(r.error.join(' '), /Ya hay un cierre/);
});

test('solo se guardan los campos de la carga: lo demás que mande el modelo se descarta', () => {
  const { carga, propuestas } = armar([]);
  const r = carga.ejecutar('proponer_gasto', { ...gasto, id: 99, eliminado_en: '2026-01-01', creado_en: 'x' }, ctx());
  assert.deepEqual(Object.keys(propuestas.obtener(r.propuesta_id).datos).sort(), ['categoria_id', 'fecha', 'monto', 'nota']);
});

test('una sola propuesta por vez: la segunda en el mismo turno se rechaza (sin acciones en lote)', () => {
  const { carga } = armar([]);
  const c = ctx();
  assert.equal(carga.ejecutar('proponer_gasto', gasto, c).error, undefined);
  const antes = contar('ia_propuestas');
  const r = carga.ejecutar('proponer_gasto', { ...gasto, monto: 100 }, c);
  assert.match(r.error.join(' '), /una carga por vez/i);
  assert.equal(contar('ia_propuestas'), antes);
});

test('combinar: las herramientas de lectura y de carga se ejecutan por su nombre', () => {
  const { herramientas } = armar([]);
  assert.equal(herramientas.definiciones.length, 9);
  assert.ok(herramientas.ejecutar('ver_precios', {}, ctx()).precio_balde);
  assert.ok(herramientas.ejecutar('proponer_gasto', gasto, ctx()).propuesta_id);
  assert.ok(herramientas.ejecutar('eliminar_todo', {}, ctx()).error);
});

// ---------- Agente ----------
test('el agente devuelve las propuestas creadas, para mostrarlas con Confirmar y Cancelar', async () => {
  const { agente } = armar([
    { llamadasHerramientas: [{ id: 't1', nombre: 'proponer_gasto', entrada: gasto }] },
    { texto: 'Armé el gasto de $5.000 en mercadería. Confirmalo para guardarlo.' },
  ]);
  const r = await agente.conversar({ mensajes: pregunta('cargá un gasto de 5000 de bolsas, mercadería, ayer'), canal: 'panel' });
  assert.match(r.texto, /Confirmalo/);
  assert.equal(r.propuestas.length, 1);
  assert.equal(r.propuestas[0].tipo, 'gasto');
  assert.equal(r.propuestas[0].resumen.monto, 5000);
  assert.ok(r.propuestas[0].id && r.propuestas[0].vence_en);
});

test('el modelo no puede confirmar: aunque diga "sí, guardalo" no se guarda nada hasta confirmar con la aplicación', async () => {
  const { agente, confirmacion } = armar([
    { llamadasHerramientas: [{ id: 't1', nombre: 'proponer_gasto', entrada: { ...gasto, nota: 'una sola vez' } }] },
    { texto: 'Listo, confirmalo.' },
    { texto: 'Ya lo guardé.' },    // el modelo miente: no tiene cómo guardar
  ]);
  const antes = contar('gastos_generales');
  const r = await agente.conversar({ mensajes: pregunta('cargá un gasto'), canal: 'panel' });
  await agente.conversar({ mensajes: [...pregunta('cargá un gasto'), { role: 'assistant', content: r.texto }, { role: 'user', content: 'sí, guardalo' }], canal: 'panel' });
  assert.equal(contar('gastos_generales'), antes, 'sin confirmar no hay gasto');
  const ok = confirmacion.confirmar(r.propuestas[0].id);
  assert.equal(ok.status, 201);
  assert.equal(contar('gastos_generales'), antes + 1);
});

test('el agente no puede crear dos propuestas en una misma respuesta', async () => {
  const { agente, ia } = armar([
    { llamadasHerramientas: [{ id: 'a', nombre: 'proponer_gasto', entrada: gasto }, { id: 'b', nombre: 'proponer_gasto', entrada: { ...gasto, monto: 7000 } }] },
    { texto: 'Armé solo el primero.' },
  ]);
  const r = await agente.conversar({ mensajes: pregunta('cargá dos gastos'), canal: 'panel' });
  assert.equal(r.propuestas.length, 1);
  const resultados = ia.llamadas[1].mensajes.at(-1).content;
  assert.equal(resultados[1].is_error, true);
});

test('las instrucciones traen los puntos de venta y categorías, la fecha de hoy y la regla de la confirmación', async () => {
  const { agente, ia } = armar([{ texto: 'ok' }]);
  await agente.conversar({ mensajes: pregunta('hola'), canal: 'panel' });
  const s = ia.llamadas[0].system;
  assert.match(s, /Miramar 2/);
  assert.match(s, /mercadería/);
  assert.match(s, /2026-11-18/);
  assert.match(s, /Confirmar/);
  assert.match(s, /nunca digas que guardaste/i);
  assert.equal(ia.llamadas[0].herramientas.length, 9);
});

// ---------- Ajustes surgidos de la evaluación con la IA real ----------
test('el vencimiento se le informa al modelo en hora local del negocio, no en UTC', () => {
  const { carga } = armar([]);
  const r = carga.ejecutar('proponer_gasto', { ...gasto, monto: 111 }, ctx());
  assert.equal(r.vence, '2026-11-18 12:15');   // el reloj de prueba marca las 15:00 UTC = 12:00 en Argentina
  assert.equal(r.vence_en, undefined);
});

test('pedir otra vez la misma carga pendiente devuelve la misma propuesta: no se puede guardar dos veces', () => {
  const { carga, confirmacion } = armar([]);
  const datos = { ...gasto, monto: 222 };
  const antes = contar('ia_propuestas');
  const a = carga.ejecutar('proponer_gasto', datos, ctx());
  const c = ctx();
  const b = carga.ejecutar('proponer_gasto', { nota: datos.nota, categoria_id: 1, monto: 222, fecha: datos.fecha }, c);
  assert.equal(b.propuesta_id, a.propuesta_id);
  assert.equal(c.propuestasCreadas.length, 1, 'se vuelve a mostrar con sus botones');
  assert.equal(contar('ia_propuestas'), antes + 1);
  // Otro canal, otros datos, o ya resuelta: es una propuesta nueva.
  assert.notEqual(carga.ejecutar('proponer_gasto', datos, ctx('telegram')).propuesta_id, a.propuesta_id);
  assert.notEqual(carga.ejecutar('proponer_gasto', { ...datos, monto: 223 }, ctx()).propuesta_id, a.propuesta_id);
  assert.equal(confirmacion.confirmar(a.propuesta_id).status, 201);
  assert.notEqual(carga.ejecutar('proponer_gasto', datos, ctx()).propuesta_id, a.propuesta_id);
});

test('las instrucciones dicen qué día de la semana es cada fecha reciente y que "sí" no pide otra carga', async () => {
  const { agente, ia } = armar([{ texto: 'ok' }]);
  await agente.conversar({ mensajes: pregunta('hola'), canal: 'panel' });
  const s = ia.llamadas[0].system;
  assert.match(s, /Hoy es miércoles 2026-11-18/);
  assert.match(s, /martes 2026-11-17/);
  assert.match(s, /jueves 2026-11-12/);
  assert.match(s, /no prepares otra/i);
});
