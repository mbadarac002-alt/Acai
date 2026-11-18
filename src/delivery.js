// Módulo de delivery: acceso a datos y rutas (las reglas puras están en delivery-reglas.js).
// Se monta bajo /api/admin/delivery, ya protegido por el acceso del panel.
const express = require('express');
const { db, getConfig } = require('./db');
const { ahoraLocal } = require('./reglas');
const { aCentavos, aPesos, fechaValida } = require('./caja-reglas');
const { validarDatosPedido, calcularPedido, errorDescuento, errorPreciosFaltantes } = require('./delivery-reglas');

const ahoraTexto = () => { const a = ahoraLocal(); return `${a.fecha} ${a.hora}`; };
const normalizarTexto = s => String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const SELECT_PEDIDO = 'SELECT p.*, c.dni FROM pedidos_delivery p JOIN clientes_delivery c ON c.id = p.cliente_id';

/** Un pedido tal como lo devuelve la API: montos en pesos. */
function pedidoParaApi(f) {
  return {
    id: f.id, cliente_id: f.cliente_id, dni: f.dni, nombre: f.nombre, direccion: f.direccion, telefono: f.telefono,
    potes_medio: f.potes_medio, potes_kilo: f.potes_kilo, precio_medio: aPesos(f.precio_medio), precio_kilo: aPesos(f.precio_kilo),
    subtotal: aPesos(f.subtotal), ajuste_tipo: f.ajuste_tipo, ajuste_monto: aPesos(f.ajuste_monto), ajuste_motivo: f.ajuste_motivo,
    total: aPesos(f.total), fecha_entrega: f.fecha_entrega, estado: f.estado,
    pago_efectivo: aPesos(f.pago_efectivo), pago_transferencia: aPesos(f.pago_transferencia),
    fecha_cobro: f.fecha_cobro, cobro_corregido_en: f.cobro_corregido_en, observaciones: f.observaciones,
    creado_en: f.creado_en, actualizado_en: f.actualizado_en, eliminado_en: f.eliminado_en, motivo_eliminacion: f.motivo_eliminacion,
  };
}
const pedidoPorId = id => {
  const f = db.prepare(`${SELECT_PEDIDO} WHERE p.id = ?`).get(id);
  return f ? pedidoParaApi({ ...f }) : null;
};

/** Precios unitarios vigentes de los potes, en centavos (0 si no están configurados). */
function preciosPotes() {
  const c = getConfig();
  return {
    precioMedio: c.precio_pote_medio == null ? 0 : aCentavos(c.precio_pote_medio),
    precioKilo: c.precio_pote_kilo == null ? 0 : aCentavos(c.precio_pote_kilo),
  };
}

const router = express.Router();

// Datos de contacto del último pedido de un DNI, para autocompletar el formulario.
router.get('/clientes/:dni', (req, res) => {
  const dni = String(req.params.dni).replace(/\D/g, '');
  if (!/^\d{7,9}$/.test(dni)) return res.status(400).json({ errores: ['El DNI debe tener entre 7 y 9 dígitos.'] });
  const c = db.prepare('SELECT dni, nombre, direccion, telefono FROM clientes_delivery WHERE dni = ?').get(dni);
  if (!c) return res.status(404).json({ errores: ['No hay pedidos de delivery de ese DNI.'] });
  res.json({ ...c });
});

router.get('/pedidos', (req, res) => {
  const q = k => String(req.query[k] ?? '').trim();
  const dni = q('dni').replace(/\D/g, ''), nombre = q('nombre'), estado = q('estado'), eliminados = q('eliminados');
  const desde = q('desde'), hasta = q('hasta');
  const errores = [];
  if (estado && !['recibido', 'entregado', 'cobrado'].includes(estado)) errores.push('Estado inválido.');
  if (eliminados && !['solo', 'todos'].includes(eliminados)) errores.push('Filtro de eliminados inválido.');
  if (desde && !fechaValida(desde)) errores.push('La fecha "desde" es inválida: usá el formato AAAA-MM-DD.');
  if (hasta && !fechaValida(hasta)) errores.push('La fecha "hasta" es inválida: usá el formato AAAA-MM-DD.');
  if (!errores.length && desde && hasta && desde > hasta) errores.push('La fecha "desde" no puede ser posterior a "hasta".');
  if (errores.length) return res.status(400).json({ errores });

  const where = [], params = [];
  if (dni) { where.push('c.dni LIKE ?'); params.push(`%${dni}%`); }
  if (estado) { where.push('p.estado = ?'); params.push(estado); }
  if (desde) { where.push('p.fecha_entrega >= ?'); params.push(desde); }
  if (hasta) { where.push('p.fecha_entrega <= ?'); params.push(hasta); }
  if (eliminados === '') where.push('p.eliminado_en IS NULL');
  else if (eliminados === 'solo') where.push('p.eliminado_en IS NOT NULL');
  let filas = db.prepare(`${SELECT_PEDIDO} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.fecha_entrega DESC, p.id DESC`).all(...params);
  // El nombre se compara sin mayúsculas ni acentos (SQLite no los normaliza), por eso se filtra acá.
  if (nombre) { const buscado = normalizarTexto(nombre); filas = filas.filter(f => normalizarTexto(f.nombre).includes(buscado)); }
  res.json(filas.map(f => pedidoParaApi({ ...f })));
});

router.post('/pedidos', (req, res) => {
  const { errores, datos } = validarDatosPedido(req.body);
  if (errores.length) return res.status(400).json({ errores });

  const { precioMedio, precioKilo } = preciosPotes();
  const errPrecio = errorPreciosFaltantes({ potesMedio: datos.potesMedio, potesKilo: datos.potesKilo, precioMedio, precioKilo });
  if (errPrecio) return res.status(409).json({ errores: [errPrecio] });

  const { subtotal, total } = calcularPedido({
    potesMedio: datos.potesMedio, potesKilo: datos.potesKilo, precioMedio, precioKilo,
    ajusteTipo: datos.ajuste.tipo, ajusteMonto: datos.ajuste.monto,
  });
  const errDescuento = errorDescuento(datos.ajuste, subtotal);
  if (errDescuento) return res.status(400).json({ errores: [errDescuento] });

  const { dni, nombre, direccion, telefono } = datos.contacto;
  const ahora = ahoraTexto();
  let id;
  // Cliente y pedido se guardan juntos: si algo falla no queda un cliente suelto.
  db.exec('BEGIN IMMEDIATE');
  try {
    const existente = db.prepare('SELECT id FROM clientes_delivery WHERE dni = ?').get(dni);
    let clienteId;
    if (existente) {
      clienteId = existente.id;
      db.prepare('UPDATE clientes_delivery SET nombre = ?, direccion = ?, telefono = ?, actualizado_en = ? WHERE id = ?')
        .run(nombre, direccion, telefono, ahora, clienteId);
    } else {
      clienteId = Number(db.prepare('INSERT INTO clientes_delivery (dni, nombre, direccion, telefono, creado_en, actualizado_en) VALUES (?, ?, ?, ?, ?, ?)')
        .run(dni, nombre, direccion, telefono, ahora, ahora).lastInsertRowid);
    }
    id = Number(db.prepare(`
      INSERT INTO pedidos_delivery (cliente_id, nombre, direccion, telefono, potes_medio, potes_kilo, precio_medio, precio_kilo, subtotal,
        ajuste_tipo, ajuste_monto, ajuste_motivo, total, fecha_entrega, observaciones, creado_en, actualizado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(clienteId, nombre, direccion, telefono, datos.potesMedio, datos.potesKilo, precioMedio, precioKilo, subtotal,
      datos.ajuste.tipo, datos.ajuste.monto, datos.ajuste.motivo, total, datos.fechaEntrega, datos.observaciones, ahora, ahora).lastInsertRowid);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.status(201).json(pedidoPorId(id));
});

module.exports = { router };
