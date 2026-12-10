// Rutas del asistente de la propietaria (se montan bajo /api/admin/asistente, ya protegidas por el acceso del panel):
// el chat, el estado de uso, ver / confirmar / cancelar propuestas, el registro de actividad y la auditoría.
const express = require('express');
const { db, getConfig } = require('./db');
const caja = require('./caja');
const delivery = require('./delivery');
const { listarPedidosMayoristas } = require('./pedidos-lectura');
const { uso, propuestas, auditoria } = require('./ia');
const { crearConfirmacion } = require('./ia/confirmacion');
const { clienteDesdeEntorno, crearClienteIA } = require('./ia/cliente');
const { crearHerramientasLectura } = require('./ia/herramientas-lectura');
const { crearHerramientasCarga, combinarHerramientas } = require('./ia/herramientas-carga');
const { crearAgentePropietaria } = require('./ia/agente-propietaria');

const MAX_MENSAJES = 20;
const MAX_LARGO = 2000;

const confirmacion = crearConfirmacion(propuestas);

// Modelo de IA: el real si hay ANTHROPIC_API_KEY; si no, uno que responde "no configurado". Los tests lo reemplazan.
let modelo = clienteDesdeEntorno();
const modeloActual = () => modelo || crearClienteIA({ apiKey: null });
function usarModelo(nuevo) { modelo = nuevo; }

const catalogos = () => ({
  puntos_venta: db.prepare('SELECT id, nombre FROM puntos_venta WHERE activo = 1 ORDER BY id').all().map(p => ({ ...p })),
  categorias: db.prepare('SELECT id, nombre, tipo FROM categorias_gasto ORDER BY id').all().map(c => ({ ...c })),
});

function armarAgente() {
  const lectura = crearHerramientasLectura({
    resumenCaja: caja.resumenCaja, listarCierres: caja.listarCierres, listarGastos: caja.listarGastos,
    listarPedidosDelivery: delivery.listarPedidosDelivery, listarPedidosMayoristas,
    configuracion: () => ({ ...getConfig(), ...caja.preciosBowlParaConfig() }),
  });
  const carga = crearHerramientasCarga({
    simularCierre: (b) => caja.procesarCierre(b, true), simularGasto: (b) => caja.procesarGasto(b, true),
    simularPedido: (b) => delivery.procesarPedido(b, true), propuestas,
  });
  return crearAgentePropietaria({ ia: modeloActual(), herramientas: combinarHerramientas(lectura, carga), uso, propuestas, auditoria, catalogos });
}

/** Valida la conversación que manda el panel. Devuelve la lista de errores (vacía si está bien). */
function validarMensajes(mensajes) {
  if (!Array.isArray(mensajes) || mensajes.length === 0) return ['Escribí un mensaje.'];
  if (mensajes.length > MAX_MENSAJES) return [`La conversación es demasiado larga (máximo ${MAX_MENSAJES} mensajes). Empezá una nueva.`];
  for (const m of mensajes) {
    if (!m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string') return ['Mensaje inválido.'];
    if (!m.content.trim()) return ['Escribí un mensaje.'];
    if (m.content.length > MAX_LARGO) return [`El mensaje es demasiado largo (máximo ${MAX_LARGO} caracteres).`];
  }
  if (mensajes[0].role !== 'user' || mensajes.at(-1).role !== 'user') return ['La conversación debe empezar y terminar con un mensaje tuyo.'];
  return [];
}

/** Un turno de conversación, igual para el panel y Telegram. mensajes: [{ role, content }]; canal: 'panel' | 'telegram'. */
const conversar = ({ mensajes, canal }) => armarAgente().conversar({ mensajes, canal });

const router = express.Router();

router.get('/estado', (req, res) => {
  res.json({ configurado: Boolean(modelo), proveedor: modelo ? modelo.proveedor || null : null, modelo: modelo ? modelo.modelo : null, uso: uso.resumen() });
});

router.post('/mensaje', async (req, res, next) => {
  try {
    const mensajes = req.body && req.body.mensajes;
    const errores = validarMensajes(mensajes);
    if (errores.length) return res.status(400).json({ errores });
    const r = await conversar({ mensajes: mensajes.map(m => ({ role: m.role, content: m.content.trim() })), canal: 'panel' });
    res.json(r);
  } catch (e) { next(e); }
});

router.get('/propuestas/:id', (req, res) => {
  const p = propuestas.obtener(req.params.id);
  if (!p) return res.status(404).json({ errores: ['No se encontró la propuesta.'] });
  res.json(p);
});

router.post('/propuestas/:id/confirmar', (req, res) => {
  const r = confirmacion.confirmar(req.params.id);   // se ignora el cuerpo: solo se guarda lo propuesto
  res.status(r.status).json(r.cuerpo);
});

router.post('/propuestas/:id/cancelar', (req, res) => {
  const r = confirmacion.cancelar(req.params.id);
  res.status(r.status).json(r.cuerpo);
});

router.get('/actividad', (req, res) => {
  res.json(propuestas.listarActividad({ limite: req.query.limite }));
});

router.get('/auditoria', (req, res) => {
  res.json(auditoria.listar());   // últimas 20 ejecuciones (spec 10, INV-09)
});

module.exports = { router, usarModelo, conversar, confirmacion, obtenerPropuesta: propuestas.obtener, MAX_LARGO };
