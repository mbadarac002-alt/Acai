// Módulo de delivery: acceso a datos y rutas (las reglas puras están en delivery-reglas.js).
// Se monta bajo /api/admin/delivery, ya protegido por el acceso del panel.
const express = require('express');
const { db, getConfig } = require('./db');
const { ahoraLocal } = require('./reglas');
const { simula } = require('./simular');
const { aCentavos, aPesos, fechaValida } = require('./caja-reglas');
const { validarDatosPedido, calcularPedido, errorDescuento, errorPreciosFaltantes, repartirCobro } = require('./delivery-reglas');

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

/** Lista de pedidos de delivery con filtros. Devuelve { status, cuerpo }. */
function listarPedidosDelivery(query) {
  const q = k => String(query[k] ?? '').trim();
  const dni = q('dni').replace(/\D/g, ''), nombre = q('nombre'), estado = q('estado'), eliminados = q('eliminados');
  const desde = q('desde'), hasta = q('hasta');
  const errores = [];
  if (estado && !['recibido', 'entregado', 'cobrado'].includes(estado)) errores.push('Estado inválido.');
  if (eliminados && !['solo', 'todos'].includes(eliminados)) errores.push('Filtro de eliminados inválido.');
  if (desde && !fechaValida(desde)) errores.push('La fecha "desde" es inválida: usá el formato AAAA-MM-DD.');
  if (hasta && !fechaValida(hasta)) errores.push('La fecha "hasta" es inválida: usá el formato AAAA-MM-DD.');
  if (!errores.length && desde && hasta && desde > hasta) errores.push('La fecha "desde" no puede ser posterior a "hasta".');
  if (errores.length) return { status: 400, cuerpo: { errores } };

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
  return { status: 200, cuerpo: filas.map(f => pedidoParaApi({ ...f })) };
}

router.get('/pedidos', (req, res) => {
  const r = listarPedidosDelivery(req.query);
  res.status(r.status).json(r.cuerpo);
});

/** Alta de un pedido de delivery. Devuelve { status, cuerpo }; con simular=true no guarda (ni el cliente). */
function procesarPedido(body, simular) {
  const { errores, datos } = validarDatosPedido(body);
  if (errores.length) return { status: 400, cuerpo: { errores } };

  const { precioMedio, precioKilo } = preciosPotes();
  const errPrecio = errorPreciosFaltantes({ potesMedio: datos.potesMedio, potesKilo: datos.potesKilo, precioMedio, precioKilo });
  if (errPrecio) return { status: 409, cuerpo: { errores: [errPrecio] } };

  const { subtotal, total } = calcularPedido({
    potesMedio: datos.potesMedio, potesKilo: datos.potesKilo, precioMedio, precioKilo,
    ajusteTipo: datos.ajuste.tipo, ajusteMonto: datos.ajuste.monto,
  });
  const errDescuento = errorDescuento(datos.ajuste, subtotal);
  if (errDescuento) return { status: 400, cuerpo: { errores: [errDescuento] } };

  const { dni, nombre, direccion, telefono } = datos.contacto;
  const ahora = ahoraTexto();
  if (simular) {
    const cliente = db.prepare('SELECT id FROM clientes_delivery WHERE dni = ?').get(dni);
    return { status: 200, cuerpo: { simulado: true, cliente_nuevo: !cliente, ...pedidoParaApi({
      id: null, cliente_id: cliente ? cliente.id : null, dni, nombre, direccion, telefono, potes_medio: datos.potesMedio, potes_kilo: datos.potesKilo,
      precio_medio: precioMedio, precio_kilo: precioKilo, subtotal, ajuste_tipo: datos.ajuste.tipo, ajuste_monto: datos.ajuste.monto,
      ajuste_motivo: datos.ajuste.motivo, total, fecha_entrega: datos.fechaEntrega, estado: 'recibido', pago_efectivo: 0, pago_transferencia: 0,
      fecha_cobro: null, cobro_corregido_en: null, observaciones: datos.observaciones, creado_en: null, actualizado_en: null,
      eliminado_en: null, motivo_eliminacion: null }) } };
  }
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
  return { status: 201, cuerpo: pedidoPorId(id) };
}

router.post('/pedidos', (req, res) => {
  const r = procesarPedido(req.body, simula(req));
  res.status(r.status).json(r.cuerpo);
});

const pedidoActivo = id => (/^\d+$/.test(String(id)) ? db.prepare('SELECT * FROM pedidos_delivery WHERE id = ? AND eliminado_en IS NULL').get(Number(id)) : undefined);
const MSG_NO_ENCONTRADO = 'No se encontró el pedido. Puede que ya haya sido eliminado: actualizá el listado.';
const MSG_COBRADO = 'Este pedido ya está cobrado, por eso no se puede editar. Si cargaste mal el pago, usá "Corregir cobro"; si cargaste mal el pedido, eliminalo y volvé a cargarlo.';

// Edita un pedido que no está cobrado. Conserva los precios con los que se cargó; si de un tipo de pote no había precio,
// toma el vigente (y si tampoco hay, 409). El estado no cambia.
router.put('/pedidos/:id', (req, res) => {
  const actual = pedidoActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_NO_ENCONTRADO] });
  if (actual.estado === 'cobrado') return res.status(409).json({ errores: [MSG_COBRADO] });

  const { errores, datos } = validarDatosPedido(req.body);
  if (errores.length) return res.status(400).json({ errores });

  const vigentes = preciosPotes();
  const precioMedio = actual.precio_medio > 0 ? actual.precio_medio : vigentes.precioMedio;
  const precioKilo = actual.precio_kilo > 0 ? actual.precio_kilo : vigentes.precioKilo;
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
  db.exec('BEGIN IMMEDIATE');
  try {
    // El cliente se busca por DNI (se crea si es nuevo). Sus datos de contacto, que se usan para autocompletar, solo se
    // actualizan si este es su pedido más reciente: corregir un pedido viejo no debe pisar los datos más nuevos.
    const existente = db.prepare('SELECT id FROM clientes_delivery WHERE dni = ?').get(dni);
    let clienteId;
    if (existente) {
      clienteId = existente.id;
      const otro = db.prepare('SELECT MAX(id) AS m FROM pedidos_delivery WHERE cliente_id = ? AND eliminado_en IS NULL AND id <> ?').get(clienteId, actual.id);
      if (!otro.m || actual.id > otro.m) {
        db.prepare('UPDATE clientes_delivery SET nombre = ?, direccion = ?, telefono = ?, actualizado_en = ? WHERE id = ?')
          .run(nombre, direccion, telefono, ahora, clienteId);
      }
    } else {
      clienteId = Number(db.prepare('INSERT INTO clientes_delivery (dni, nombre, direccion, telefono, creado_en, actualizado_en) VALUES (?, ?, ?, ?, ?, ?)')
        .run(dni, nombre, direccion, telefono, ahora, ahora).lastInsertRowid);
    }
    db.prepare(`
      UPDATE pedidos_delivery SET cliente_id = ?, nombre = ?, direccion = ?, telefono = ?, potes_medio = ?, potes_kilo = ?,
        precio_medio = ?, precio_kilo = ?, subtotal = ?, ajuste_tipo = ?, ajuste_monto = ?, ajuste_motivo = ?, total = ?,
        fecha_entrega = ?, observaciones = ?, actualizado_en = ?
      WHERE id = ?
    `).run(clienteId, nombre, direccion, telefono, datos.potesMedio, datos.potesKilo, precioMedio, precioKilo, subtotal,
      datos.ajuste.tipo, datos.ajuste.monto, datos.ajuste.motivo, total, datos.fechaEntrega, datos.observaciones, ahora, actual.id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.json(pedidoPorId(actual.id));
});

// Borrado lógico: exige motivo. También se puede eliminar un pedido cobrado (por ejemplo, si se cargó mal).
router.delete('/pedidos/:id', (req, res) => {
  const actual = pedidoActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_NO_ENCONTRADO] });
  const motivo = String(req.body?.motivo ?? '').trim();
  if (!motivo) return res.status(400).json({ errores: ['Indicá el motivo por el que se elimina el pedido.'] });
  const ahora = ahoraTexto();
  db.prepare('UPDATE pedidos_delivery SET eliminado_en = ?, motivo_eliminacion = ?, actualizado_en = ? WHERE id = ?').run(ahora, motivo, ahora, actual.id);
  res.json(pedidoPorId(actual.id));
});

const ESTADOS = ['recibido', 'entregado', 'cobrado'];
const MSG_YA_COBRADO = 'Este pedido ya está cobrado, por eso no se puede cambiar su estado. Si cargaste mal el pago, usá "Corregir cobro".';

// Cambia el estado. Para pasar a cobrado hace falta el reparto del cobro entre efectivo y transferencia (suma el total del
// pedido; con total 0 no hacen falta montos). `cobrado` es final: después solo se puede corregir el reparto del cobro.
router.patch('/pedidos/:id', (req, res) => {
  const estado = req.body?.estado;
  if (!ESTADOS.includes(estado)) return res.status(400).json({ errores: ['Estado inválido.'] });
  const actual = pedidoActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_NO_ENCONTRADO] });
  if (actual.estado === 'cobrado') return res.status(409).json({ errores: [MSG_YA_COBRADO] });

  const ahora = ahoraTexto();
  if (estado === 'cobrado') {
    const pago = repartirCobro(req.body, actual.total);
    if (pago.error) return res.status(400).json({ errores: [pago.error] });
    db.prepare('UPDATE pedidos_delivery SET estado = ?, pago_efectivo = ?, pago_transferencia = ?, fecha_cobro = ?, actualizado_en = ? WHERE id = ?')
      .run('cobrado', pago.efectivo, pago.transferencia, ahora, ahora, actual.id);
  } else {
    // Los montos que vengan con un estado distinto de cobrado se ignoran (los pagos solo existen en un pedido cobrado).
    db.prepare('UPDATE pedidos_delivery SET estado = ?, actualizado_en = ? WHERE id = ?').run(estado, ahora, actual.id);
  }
  res.json(pedidoPorId(actual.id));
});

// Corrige el reparto del cobro de un pedido cobrado: el estado y la fecha de cobro no cambian y se registra cobro_corregido_en.
router.patch('/pedidos/:id/cobro', (req, res) => {
  const actual = pedidoActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_NO_ENCONTRADO] });
  if (actual.estado !== 'cobrado') {
    return res.status(409).json({ errores: ['Este pedido todavía no está cobrado, así que no hay un cobro para corregir. Primero pasalo a "Cobrado".'] });
  }
  if (actual.total === 0) {
    return res.status(409).json({ errores: ['Este pedido no tenía nada que cobrar (total $0,00), así que no hay un cobro para corregir.'] });
  }
  const pago = repartirCobro(req.body, actual.total);
  if (pago.error) return res.status(400).json({ errores: [pago.error] });
  const ahora = ahoraTexto();
  db.prepare('UPDATE pedidos_delivery SET pago_efectivo = ?, pago_transferencia = ?, cobro_corregido_en = ?, actualizado_en = ? WHERE id = ?')
    .run(pago.efectivo, pago.transferencia, ahora, ahora, actual.id);
  res.json(pedidoPorId(actual.id));
});

module.exports = { router, procesarPedido, listarPedidosDelivery };
