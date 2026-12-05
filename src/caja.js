// Módulo de caja: acceso a datos y rutas (las reglas puras están en caja-reglas.js).
const express = require('express');
const { db } = require('./db');
const { ahoraLocal } = require('./reglas');
const { simula } = require('./simular');
const { aCentavos, aPesos, precioVigente, calcularCierre, calcularResultado, PUNTO_CON_DEVOLUCION, fechaValida, validarFecha, validarRango, periodosDelRango, diasSinCierre, AGRUPACIONES } = require('./caja-reglas');

// ---------- Precios del bowl (RN-C2) ----------

/** Historial de precios en centavos, del más reciente al más antiguo. */
function historialPreciosCentavos() {
  return db.prepare('SELECT vigente_desde, precio_efectivo, precio_transferencia, creado_en FROM precios_bowl ORDER BY vigente_desde DESC').all()
    .map(f => ({ ...f }));
}

/** Los campos de precio del bowl que se agregan a la configuración (en pesos; null si todavía no hay precios vigentes hoy). */
function preciosBowlParaConfig() {
  const v = precioVigente(historialPreciosCentavos(), ahoraLocal().fecha);
  return {
    precio_bowl_efectivo: v ? aPesos(v.precio_efectivo) : null,
    precio_bowl_transferencia: v ? aPesos(v.precio_transferencia) : null,
    precio_bowl_vigente_desde: v ? v.vigente_desde : null,
  };
}

const vacio = v => v === undefined || v === null || String(v).trim() === '';

/**
 * Valida los campos de precio del bowl del body de la configuración. Son opcionales (el panel anterior no los mandaba):
 * si no viene ninguno de los dos precios, no hay cambio. Devuelve { errores, cambio } con cambio = null o
 * { efectivo, transferencia, desde } en centavos y fecha.
 */
function validarPreciosBowl(body) {
  const errores = [];
  const hayEfectivo = !vacio(body.precio_bowl_efectivo);
  const hayTransferencia = !vacio(body.precio_bowl_transferencia);
  if (!hayEfectivo && !hayTransferencia) return { errores, cambio: null };
  if (hayEfectivo !== hayTransferencia) {
    return { errores: ['Cargá los dos precios del bowl (en efectivo y por transferencia) o ninguno.'], cambio: null };
  }
  const efectivo = aCentavos(body.precio_bowl_efectivo);
  const transferencia = aCentavos(body.precio_bowl_transferencia);
  if (!(efectivo > 0)) errores.push('El precio del bowl en efectivo debe ser mayor a 0.');
  if (!(transferencia > 0)) errores.push('El precio del bowl por transferencia debe ser mayor a 0.');
  const desde = vacio(body.precio_bowl_desde) ? ahoraLocal().fecha : String(body.precio_bowl_desde).trim();
  if (!fechaValida(desde)) errores.push('La fecha desde la que rigen los precios del bowl es inválida: usá el formato AAAA-MM-DD.');
  return { errores, cambio: errores.length ? null : { efectivo, transferencia, desde } };
}

/**
 * Agrega un cambio de precios al historial. Si ya hay un cambio con esa misma fecha, lo reemplaza (corrección de un error de carga).
 * Si los precios ya son los vigentes en esa fecha, no hace nada (así guardar la configuración sin tocar los precios no ensucia el historial).
 */
function guardarPrecioBowl({ efectivo, transferencia, desde }) {
  const v = precioVigente(historialPreciosCentavos(), desde);
  if (v && v.precio_efectivo === efectivo && v.precio_transferencia === transferencia) return false;
  const a = ahoraLocal();
  db.prepare(`
    INSERT INTO precios_bowl (vigente_desde, precio_efectivo, precio_transferencia, creado_en) VALUES (?, ?, ?, ?)
    ON CONFLICT(vigente_desde) DO UPDATE SET precio_efectivo = excluded.precio_efectivo,
      precio_transferencia = excluded.precio_transferencia, creado_en = excluded.creado_en
  `).run(desde, efectivo, transferencia, `${a.fecha} ${a.hora}`);
  return true;
}

// ---------- Cierres de caja (RN-C3) ----------

const TIPOS_CIERRE = ['trabajado', 'no_trabajado', 'fin_temporada'];
const MAX_MONTO_PESOS = 1e9;
const MAX_BOWLS = 100000;

const montoPesos = (errores, valor, etiqueta) => {
  const n = vacio(valor) ? NaN : Number(valor);
  if (!(Number.isFinite(n) && n >= 0 && n <= MAX_MONTO_PESOS)) {
    errores.push(`${etiqueta} debe ser un monto mayor o igual a 0 (y no superar ${MAX_MONTO_PESOS.toLocaleString('es-AR')}).`);
    return null;
  }
  return aCentavos(n);
};
const cantidadBowls = (errores, valor, etiqueta) => {
  const n = vacio(valor) ? NaN : Number(valor);
  if (!(Number.isInteger(n) && n >= 0 && n <= MAX_BOWLS)) {
    errores.push(`La cantidad de bowls vendidos ${etiqueta} debe ser un número entero mayor o igual a 0 (máximo ${MAX_BOWLS}).`);
    return null;
  }
  return n;
};

/**
 * Valida y normaliza el body de un cierre (alta y corrección). Los montos salen en centavos.
 * Para un día no trabajado o un fin de temporada se ignoran los montos que vengan: quedan en cero.
 */
function validarDatosCierre(body, hoy) {
  const errores = [];
  const b = body || {};
  const pvTexto = String(b.punto_venta_id ?? '').trim();
  const punto_venta_id = /^\d+$/.test(pvTexto) ? Number(pvTexto) : null;
  if (punto_venta_id === null) errores.push('Elegí el punto de venta.');
  const errFecha = validarFecha(b.fecha, hoy);
  if (errFecha) errores.push(errFecha);
  if (!TIPOS_CIERRE.includes(b.tipo)) errores.push('El tipo de cierre debe ser: trabajado, no_trabajado o fin_temporada.');

  const datos = { punto_venta_id, fecha: b.fecha, tipo: b.tipo, motivo: '', fondo: 0, bowlsE: 0, bowlsT: 0, gastos: 0, nota_gastos: '', contado: 0, nota_diferencia: '',
    devolucion: 0, devolucion_medio: '', devolucion_motivo: '' };
  const texto = v => String(v ?? '').trim();
  if (b.tipo === 'trabajado') {
    datos.fondo = montoPesos(errores, b.fondo_inicial, 'El fondo inicial');
    datos.bowlsE = cantidadBowls(errores, b.bowls_efectivo, 'en efectivo');
    datos.bowlsT = cantidadBowls(errores, b.bowls_transferencia, 'por transferencia');
    datos.gastos = montoPesos(errores, b.gastos, 'Los gastos del día');
    datos.contado = montoPesos(errores, b.efectivo_contado, 'El efectivo contado');
    datos.nota_gastos = texto(b.nota_gastos);
    datos.nota_diferencia = texto(b.nota_diferencia);
  } else if (b.tipo === 'no_trabajado') {
    datos.motivo = texto(b.motivo);
    if (!datos.motivo) errores.push('Indicá el motivo por el que no se trabajó ese día.');
  } else if (b.tipo === 'fin_temporada') {
    datos.motivo = texto(b.motivo) || 'Fin de temporada';
  }

  // Devolución de mercadería: sin monto, el medio y el motivo se ignoran.
  if (!vacio(b.devolucion) && Number(b.devolucion) !== 0) {
    const monto = montoPesos(errores, b.devolucion, 'La devolución de mercadería');
    if (b.tipo !== 'trabajado') errores.push('La devolución de mercadería solo se carga en un día trabajado. Para guardar, volvé a «Trabajó» y borrala.');
    else if (monto > 0) {
      datos.devolucion = monto;
      datos.devolucion_medio = texto(b.devolucion_medio);
      datos.devolucion_motivo = texto(b.devolucion_motivo);
      if (!['efectivo', 'transferencia'].includes(datos.devolucion_medio)) errores.push('Indicá el medio de pago de la devolución: efectivo o transferencia.');
      if (!datos.devolucion_motivo) errores.push('Escribí el motivo de la devolución.');
    }
  }
  return { errores, datos };
}

/**
 * Arma los campos que se guardan de un cierre (centavos). Para un día trabajado calcula ingresos, esperado y diferencia
 * con el precio dado; si la diferencia no es cero, la nota es obligatoria (devuelve errores).
 */
function armarFilaCierre(datos, precio) {
  const fila = {
    tipo: datos.tipo, motivo: datos.motivo, fondo_inicial: 0, bowls_efectivo: 0, bowls_transferencia: 0,
    precio_bowl_efectivo: null, precio_bowl_transferencia: null, ingresos_efectivo: 0, ingresos_transferencia: 0,
    gastos: 0, nota_gastos: '', efectivo_esperado: 0, efectivo_contado: 0, diferencia: 0, nota_diferencia: '',
    devolucion: 0, devolucion_medio: '', devolucion_motivo: '',
  };
  if (datos.tipo !== 'trabajado') return { errores: [], fila };
  const c = calcularCierre({
    fondoInicial: datos.fondo, bowlsEfectivo: datos.bowlsE, bowlsTransferencia: datos.bowlsT,
    precioEfectivo: precio.precio_efectivo, precioTransferencia: precio.precio_transferencia,
    gastos: datos.gastos, efectivoContado: datos.contado,
    devolucion: datos.devolucion, devolucionMedio: datos.devolucion_medio,
  });
  if (c.diferencia !== 0 && !datos.nota_diferencia) {
    const signo = c.diferencia < 0 ? 'faltante' : 'sobrante';
    return { errores: [`El efectivo contado no coincide con el esperado (${signo} de ${pesosTexto(Math.abs(c.diferencia))}): explicá la diferencia en la nota.`], fila };
  }
  Object.assign(fila, {
    fondo_inicial: datos.fondo, bowls_efectivo: datos.bowlsE, bowls_transferencia: datos.bowlsT,
    precio_bowl_efectivo: precio.precio_efectivo, precio_bowl_transferencia: precio.precio_transferencia,
    ingresos_efectivo: c.ingresosEfectivo, ingresos_transferencia: c.ingresosTransferencia,
    gastos: datos.gastos, nota_gastos: datos.nota_gastos, efectivo_esperado: c.efectivoEsperado,
    efectivo_contado: datos.contado, diferencia: c.diferencia, nota_diferencia: datos.nota_diferencia,
    devolucion: datos.devolucion, devolucion_medio: datos.devolucion_medio, devolucion_motivo: datos.devolucion_motivo,
  });
  return { errores: [], fila };
}

/** Mensaje de error si el cierre trae devolución en un punto de venta que no la admite; null si está bien. */
const errorDevolucion = (datos, pv) => (datos.devolucion > 0 && pv.nombre !== PUNTO_CON_DEVOLUCION
  ? `La devolución de mercadería es solo de ${PUNTO_CON_DEVOLUCION}: borrala para guardar en ${pv.nombre}.` : null);

const pesosTexto = centavos => '$' + aPesos(centavos).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ahoraTexto = () => { const a = ahoraLocal(); return `${a.fecha} ${a.hora}`; };
const opcional = c => (c === null ? null : aPesos(c));

/** Un cierre tal como lo devuelve la API: montos en pesos y los totales calculados (ventas y utilidades). */
function cierreParaApi(f) {
  const ventas = f.ingresos_efectivo + f.ingresos_transferencia;
  return {
    id: f.id, punto_venta_id: f.punto_venta_id, punto_venta: f.punto_venta, fecha: f.fecha, tipo: f.tipo, motivo: f.motivo,
    fondo_inicial: aPesos(f.fondo_inicial), bowls_efectivo: f.bowls_efectivo, bowls_transferencia: f.bowls_transferencia,
    precio_bowl_efectivo: opcional(f.precio_bowl_efectivo), precio_bowl_transferencia: opcional(f.precio_bowl_transferencia),
    ingresos_efectivo: aPesos(f.ingresos_efectivo), ingresos_transferencia: aPesos(f.ingresos_transferencia),
    gastos: aPesos(f.gastos), nota_gastos: f.nota_gastos, efectivo_esperado: aPesos(f.efectivo_esperado),
    efectivo_contado: aPesos(f.efectivo_contado), diferencia: aPesos(f.diferencia), nota_diferencia: f.nota_diferencia,
    devolucion: aPesos(f.devolucion), devolucion_medio: f.devolucion_medio, devolucion_motivo: f.devolucion_motivo,
    ventas: aPesos(ventas), utilidad_antes_devoluciones: aPesos(ventas - f.gastos), utilidad_relativa: aPesos(ventas - f.gastos + f.devolucion),
    creado_en: f.creado_en, actualizado_en: f.actualizado_en, corregido_en: f.corregido_en,
    eliminado_en: f.eliminado_en, motivo_eliminacion: f.motivo_eliminacion,
  };
}

const SELECT_CIERRE = `SELECT c.*, p.nombre AS punto_venta FROM cierres_caja c JOIN puntos_venta p ON p.id = c.punto_venta_id`;
const cierrePorId = id => {
  const f = db.prepare(`${SELECT_CIERRE} WHERE c.id = ?`).get(id);
  return f ? cierreParaApi({ ...f }) : null;
};

const MSG_DUPLICADO = 'Ya hay un cierre cargado para ese punto de venta en esa fecha. Corregilo o eliminalo si hace falta.';
const MSG_SIN_PRECIO = 'No hay un precio del bowl configurado para esa fecha. Configurá los precios (con la fecha desde la que rigen) antes de cargar el cierre.';

// ---------- Rutas (se montan bajo /api/admin/caja, ya protegidas por el acceso del panel) ----------
const router = express.Router();

/** Lista de cierres con filtros. Devuelve { status, cuerpo }; la usan la ruta y el asistente. */
function listarCierres(query) {
  const q = k => String(query[k] ?? '').trim();
  const desde = q('desde'), hasta = q('hasta'), pv = q('punto_venta_id'), eliminados = q('eliminados');
  const errores = [];
  if (desde && !fechaValida(desde)) errores.push('La fecha "desde" es inválida: usá el formato AAAA-MM-DD.');
  if (hasta && !fechaValida(hasta)) errores.push('La fecha "hasta" es inválida: usá el formato AAAA-MM-DD.');
  if (!errores.length && desde && hasta && desde > hasta) errores.push('La fecha "desde" no puede ser posterior a "hasta".');
  if (pv && !/^\d+$/.test(pv)) errores.push('Punto de venta inválido.');
  if (eliminados && !['solo', 'todos'].includes(eliminados)) errores.push('Filtro de eliminados inválido.');
  if (errores.length) return { status: 400, cuerpo: { errores } };

  const where = [], params = [];
  if (desde) { where.push('c.fecha >= ?'); params.push(desde); }
  if (hasta) { where.push('c.fecha <= ?'); params.push(hasta); }
  if (pv) { where.push('c.punto_venta_id = ?'); params.push(Number(pv)); }
  if (eliminados === '') where.push('c.eliminado_en IS NULL');
  else if (eliminados === 'solo') where.push('c.eliminado_en IS NOT NULL');
  const filas = db.prepare(`${SELECT_CIERRE} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.fecha DESC, c.punto_venta_id, c.id DESC`).all(...params);
  return { status: 200, cuerpo: filas.map(f => cierreParaApi({ ...f })) };
}

router.get('/cierres', (req, res) => {
  const r = listarCierres(req.query);
  res.status(r.status).json(r.cuerpo);
});

/** Alta de un cierre. Devuelve { status, cuerpo }; con simular=true valida y calcula sin guardar. La usan la ruta y la confirmación del asistente. */
function procesarCierre(body, simular) {
  const { errores, datos } = validarDatosCierre(body, ahoraLocal().fecha);
  if (errores.length) return { status: 400, cuerpo: { errores } };

  const pv = db.prepare('SELECT id, nombre FROM puntos_venta WHERE id = ? AND activo = 1').get(datos.punto_venta_id);
  if (!pv) return { status: 404, cuerpo: { errores: ['No se encontró el punto de venta, o está inactivo.'] } };
  const existente = db.prepare('SELECT id FROM cierres_caja WHERE punto_venta_id = ? AND fecha = ? AND eliminado_en IS NULL').get(datos.punto_venta_id, datos.fecha);
  if (existente) return { status: 409, cuerpo: { errores: [MSG_DUPLICADO] } };
  const noAdmite = errorDevolucion(datos, pv);
  if (noAdmite) return { status: 400, cuerpo: { errores: [noAdmite] } };

  const precio = datos.tipo === 'trabajado' ? precioVigente(historialPreciosCentavos(), datos.fecha) : null;
  if (datos.tipo === 'trabajado' && !precio) return { status: 409, cuerpo: { errores: [MSG_SIN_PRECIO] } };

  const armado = armarFilaCierre(datos, precio);
  if (armado.errores.length) return { status: 400, cuerpo: { errores: armado.errores } };

  const f = armado.fila, ahora = ahoraTexto();
  if (simular) {
    return { status: 200, cuerpo: { simulado: true, ...cierreParaApi({ ...f, id: null, punto_venta_id: pv.id, punto_venta: pv.nombre, fecha: datos.fecha,
      creado_en: null, actualizado_en: null, corregido_en: null, eliminado_en: null, motivo_eliminacion: null }) } };
  }
  let id;
  try {
    id = Number(db.prepare(`
      INSERT INTO cierres_caja (punto_venta_id, fecha, tipo, motivo, fondo_inicial, bowls_efectivo, bowls_transferencia,
        precio_bowl_efectivo, precio_bowl_transferencia, ingresos_efectivo, ingresos_transferencia, gastos, nota_gastos,
        efectivo_esperado, efectivo_contado, diferencia, nota_diferencia, devolucion, devolucion_medio, devolucion_motivo,
        creado_en, actualizado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(datos.punto_venta_id, datos.fecha, f.tipo, f.motivo, f.fondo_inicial, f.bowls_efectivo, f.bowls_transferencia,
      f.precio_bowl_efectivo, f.precio_bowl_transferencia, f.ingresos_efectivo, f.ingresos_transferencia, f.gastos, f.nota_gastos,
      f.efectivo_esperado, f.efectivo_contado, f.diferencia, f.nota_diferencia,
      f.devolucion, f.devolucion_medio, f.devolucion_motivo, ahora, ahora).lastInsertRowid);
  } catch (e) {
    if (/UNIQUE/.test(String(e.message))) return { status: 409, cuerpo: { errores: [MSG_DUPLICADO] } }; // carga simultánea
    throw e;
  }
  return { status: 201, cuerpo: cierrePorId(id) };
}

router.post('/cierres', (req, res) => {
  const r = procesarCierre(req.body, simula(req));
  res.status(r.status).json(r.cuerpo);
});

const cierreActivo = id => (/^\d+$/.test(String(id)) ? db.prepare('SELECT * FROM cierres_caja WHERE id = ? AND eliminado_en IS NULL').get(Number(id)) : undefined);
const MSG_CIERRE_NO_ENCONTRADO = 'No se encontró el cierre. Puede que ya haya sido eliminado: actualizá el listado.';

router.put('/cierres/:id', (req, res) => {
  const actual = cierreActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_CIERRE_NO_ENCONTRADO] });

  const { errores, datos } = validarDatosCierre(req.body, ahoraLocal().fecha);
  if (errores.length) return res.status(400).json({ errores });

  const pv = db.prepare('SELECT id, nombre FROM puntos_venta WHERE id = ? AND activo = 1').get(datos.punto_venta_id);
  if (!pv) return res.status(404).json({ errores: ['No se encontró el punto de venta, o está inactivo.'] });
  const otro = db.prepare('SELECT id FROM cierres_caja WHERE punto_venta_id = ? AND fecha = ? AND eliminado_en IS NULL AND id <> ?').get(datos.punto_venta_id, datos.fecha, actual.id);
  if (otro) return res.status(409).json({ errores: [MSG_DUPLICADO] });
  const noAdmite = errorDevolucion(datos, pv);
  if (noAdmite) return res.status(400).json({ errores: [noAdmite] });

  // Se conservan los precios que el cierre ya tenía, salvo que cambie la fecha o que antes no tuviera (no trabajado).
  let precio = null;
  if (datos.tipo === 'trabajado') {
    if (actual.precio_bowl_efectivo !== null && datos.fecha === actual.fecha) {
      precio = { precio_efectivo: actual.precio_bowl_efectivo, precio_transferencia: actual.precio_bowl_transferencia };
    } else {
      precio = precioVigente(historialPreciosCentavos(), datos.fecha);
      if (!precio) return res.status(409).json({ errores: [MSG_SIN_PRECIO] });
    }
  }
  const armado = armarFilaCierre(datos, precio);
  if (armado.errores.length) return res.status(400).json({ errores: armado.errores });

  const f = armado.fila, ahora = ahoraTexto();
  try {
    db.prepare(`
      UPDATE cierres_caja SET punto_venta_id = ?, fecha = ?, tipo = ?, motivo = ?, fondo_inicial = ?, bowls_efectivo = ?,
        bowls_transferencia = ?, precio_bowl_efectivo = ?, precio_bowl_transferencia = ?, ingresos_efectivo = ?,
        ingresos_transferencia = ?, gastos = ?, nota_gastos = ?, efectivo_esperado = ?, efectivo_contado = ?, diferencia = ?,
        nota_diferencia = ?, devolucion = ?, devolucion_medio = ?, devolucion_motivo = ?, actualizado_en = ?, corregido_en = ?
      WHERE id = ?
    `).run(datos.punto_venta_id, datos.fecha, f.tipo, f.motivo, f.fondo_inicial, f.bowls_efectivo, f.bowls_transferencia,
      f.precio_bowl_efectivo, f.precio_bowl_transferencia, f.ingresos_efectivo, f.ingresos_transferencia, f.gastos, f.nota_gastos,
      f.efectivo_esperado, f.efectivo_contado, f.diferencia, f.nota_diferencia,
      f.devolucion, f.devolucion_medio, f.devolucion_motivo, ahora, ahora, actual.id);
  } catch (e) {
    if (/UNIQUE/.test(String(e.message))) return res.status(409).json({ errores: [MSG_DUPLICADO] });
    throw e;
  }
  res.json(cierrePorId(actual.id));
});

router.delete('/cierres/:id', (req, res) => {
  const actual = cierreActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_CIERRE_NO_ENCONTRADO] });
  const motivo = String(req.body?.motivo ?? '').trim();
  if (!motivo) return res.status(400).json({ errores: ['Indicá el motivo por el que se elimina el cierre.'] });
  db.prepare('UPDATE cierres_caja SET eliminado_en = ?, motivo_eliminacion = ?, actualizado_en = ? WHERE id = ?')
    .run(ahoraTexto(), motivo, ahoraTexto(), actual.id);
  res.json(cierrePorId(actual.id));
});

// ---------- Gastos generales (RN-C5) ----------

/** Valida y normaliza el body de un gasto general (alta y corrección). El monto sale en centavos. */
function validarDatosGasto(body, hoy) {
  const errores = [];
  const b = body || {};
  const montoNum = vacio(b.monto) ? NaN : Number(b.monto);
  const monto = Number.isFinite(montoNum) ? aCentavos(montoNum) : NaN;
  if (!(monto > 0 && montoNum <= MAX_MONTO_PESOS)) {
    errores.push(`El monto debe ser mayor a 0 (y no superar ${MAX_MONTO_PESOS.toLocaleString('es-AR')}).`);
  }
  const catTexto = String(b.categoria_id ?? '').trim();
  const categoria = /^\d+$/.test(catTexto)
    ? db.prepare('SELECT id FROM categorias_gasto WHERE id = ?').get(Number(catTexto)) : undefined;
  if (!categoria) errores.push('Elegí una categoría de gasto válida.');
  const errFecha = validarFecha(b.fecha, hoy);
  if (errFecha) errores.push(errFecha);
  return { errores, datos: { fecha: b.fecha, monto, categoria_id: categoria ? categoria.id : null, nota: String(b.nota ?? '').trim() } };
}

const SELECT_GASTO = `SELECT g.*, c.nombre AS categoria, c.tipo FROM gastos_generales g JOIN categorias_gasto c ON c.id = g.categoria_id`;

function gastoParaApi(f) {
  return {
    id: f.id, fecha: f.fecha, monto: aPesos(f.monto), categoria_id: f.categoria_id, categoria: f.categoria, tipo: f.tipo, nota: f.nota,
    creado_en: f.creado_en, actualizado_en: f.actualizado_en, corregido_en: f.corregido_en,
    eliminado_en: f.eliminado_en, motivo_eliminacion: f.motivo_eliminacion,
  };
}
const gastoPorId = id => {
  const f = db.prepare(`${SELECT_GASTO} WHERE g.id = ?`).get(id);
  return f ? gastoParaApi({ ...f }) : null;
};

router.get('/categorias', (req, res) => {
  res.json(db.prepare('SELECT id, nombre, tipo FROM categorias_gasto ORDER BY id').all().map(c => ({ ...c })));
});

/** Lista de gastos con filtros. Devuelve { status, cuerpo }. */
function listarGastos(query) {
  const q = k => String(query[k] ?? '').trim();
  const desde = q('desde'), hasta = q('hasta'), cat = q('categoria_id'), eliminados = q('eliminados');
  const errores = [];
  if (desde && !fechaValida(desde)) errores.push('La fecha "desde" es inválida: usá el formato AAAA-MM-DD.');
  if (hasta && !fechaValida(hasta)) errores.push('La fecha "hasta" es inválida: usá el formato AAAA-MM-DD.');
  if (!errores.length && desde && hasta && desde > hasta) errores.push('La fecha "desde" no puede ser posterior a "hasta".');
  if (cat && !/^\d+$/.test(cat)) errores.push('Categoría inválida.');
  if (eliminados && !['solo', 'todos'].includes(eliminados)) errores.push('Filtro de eliminados inválido.');
  if (errores.length) return { status: 400, cuerpo: { errores } };

  const where = [], params = [];
  if (desde) { where.push('g.fecha >= ?'); params.push(desde); }
  if (hasta) { where.push('g.fecha <= ?'); params.push(hasta); }
  if (cat) { where.push('g.categoria_id = ?'); params.push(Number(cat)); }
  if (eliminados === '') where.push('g.eliminado_en IS NULL');
  else if (eliminados === 'solo') where.push('g.eliminado_en IS NOT NULL');
  const filas = db.prepare(`${SELECT_GASTO} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY g.fecha DESC, g.id DESC`).all(...params);
  return { status: 200, cuerpo: filas.map(f => gastoParaApi({ ...f })) };
}

router.get('/gastos', (req, res) => {
  const r = listarGastos(req.query);
  res.status(r.status).json(r.cuerpo);
});

/** Alta de un gasto general. Devuelve { status, cuerpo }; con simular=true no guarda. */
function procesarGasto(body, simular) {
  const { errores, datos } = validarDatosGasto(body, ahoraLocal().fecha);
  if (errores.length) return { status: 400, cuerpo: { errores } };
  const ahora = ahoraTexto();
  if (simular) {
    const cat = db.prepare('SELECT nombre, tipo FROM categorias_gasto WHERE id = ?').get(datos.categoria_id);
    return { status: 200, cuerpo: { simulado: true, ...gastoParaApi({ id: null, fecha: datos.fecha, monto: datos.monto, categoria_id: datos.categoria_id,
      categoria: cat.nombre, tipo: cat.tipo, nota: datos.nota, creado_en: null, actualizado_en: null, corregido_en: null,
      eliminado_en: null, motivo_eliminacion: null }) } };
  }
  const id = Number(db.prepare(`
    INSERT INTO gastos_generales (fecha, monto, categoria_id, nota, creado_en, actualizado_en) VALUES (?, ?, ?, ?, ?, ?)
  `).run(datos.fecha, datos.monto, datos.categoria_id, datos.nota, ahora, ahora).lastInsertRowid);
  return { status: 201, cuerpo: gastoPorId(id) };
}

router.post('/gastos', (req, res) => {
  const r = procesarGasto(req.body, simula(req));
  res.status(r.status).json(r.cuerpo);
});

const gastoActivo = id => (/^\d+$/.test(String(id)) ? db.prepare('SELECT * FROM gastos_generales WHERE id = ? AND eliminado_en IS NULL').get(Number(id)) : undefined);
const MSG_GASTO_NO_ENCONTRADO = 'No se encontró el gasto. Puede que ya haya sido eliminado: actualizá el listado.';

router.put('/gastos/:id', (req, res) => {
  const actual = gastoActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_GASTO_NO_ENCONTRADO] });
  const { errores, datos } = validarDatosGasto(req.body, ahoraLocal().fecha);
  if (errores.length) return res.status(400).json({ errores });
  const ahora = ahoraTexto();
  db.prepare('UPDATE gastos_generales SET fecha = ?, monto = ?, categoria_id = ?, nota = ?, actualizado_en = ?, corregido_en = ? WHERE id = ?')
    .run(datos.fecha, datos.monto, datos.categoria_id, datos.nota, ahora, ahora, actual.id);
  res.json(gastoPorId(actual.id));
});

router.delete('/gastos/:id', (req, res) => {
  const actual = gastoActivo(req.params.id);
  if (!actual) return res.status(404).json({ errores: [MSG_GASTO_NO_ENCONTRADO] });
  const motivo = String(req.body?.motivo ?? '').trim();
  if (!motivo) return res.status(400).json({ errores: ['Indicá el motivo por el que se elimina el gasto.'] });
  const ahora = ahoraTexto();
  db.prepare('UPDATE gastos_generales SET eliminado_en = ?, motivo_eliminacion = ?, actualizado_en = ? WHERE id = ?').run(ahora, motivo, ahora, actual.id);
  res.json(gastoPorId(actual.id));
});

// ---------- Resumen (RN-C1, RN-C6) ----------

/**
 * Resumen de un período [desde, hasta] (inclusive). Todo se calcula en centavos y sale en pesos.
 * - Mayorista: pedidos cobrados y no eliminados, por fecha de cobro.
 * - Minorista: cierres activos de días trabajados (los demás tipos solo cuentan como días no trabajados).
 * - Gastos generales: por la fecha del gasto (imputación por caja).
 */
function resumenDePeriodo({ periodo, desde, hasta }) {
  let mayEfectivo = 0, mayTransferencia = 0;
  const pedidos = db.prepare(`
    SELECT pago_efectivo, pago_transferencia FROM pedidos
    WHERE estado = 'cobrado' AND eliminado_en IS NULL AND substr(fecha_cobro, 1, 10) BETWEEN ? AND ?
  `).all(desde, hasta);
  for (const p of pedidos) { mayEfectivo += aCentavos(p.pago_efectivo); mayTransferencia += aCentavos(p.pago_transferencia); }

  // Delivery: pedidos cobrados y no eliminados, por fecha de cobro. Los montos ya están en centavos; el total es neto del ajuste
  // (un pedido regalado, de total 0, cuenta como un pedido de $0 y su subtotal figura en los descuentos).
  const del = { ...db.prepare(`
    SELECT COALESCE(SUM(pago_efectivo), 0) AS efectivo, COALESCE(SUM(pago_transferencia), 0) AS transferencia, COALESCE(SUM(total), 0) AS total,
           COUNT(*) AS pedidos,
           COALESCE(SUM(CASE WHEN ajuste_tipo = 'descuento' THEN ajuste_monto ELSE 0 END), 0) AS descuentos,
           COALESCE(SUM(CASE WHEN ajuste_tipo = 'cargo' THEN ajuste_monto ELSE 0 END), 0) AS cargos
    FROM pedidos_delivery
    WHERE estado = 'cobrado' AND eliminado_en IS NULL AND substr(fecha_cobro, 1, 10) BETWEEN ? AND ?
  `).get(desde, hasta) };

  const cierres = db.prepare(`
    SELECT punto_venta_id, tipo, bowls_efectivo, bowls_transferencia, ingresos_efectivo, ingresos_transferencia, gastos, diferencia, devolucion
    FROM cierres_caja WHERE eliminado_en IS NULL AND fecha BETWEEN ? AND ?
  `).all(desde, hasta);
  const puntos = db.prepare('SELECT id, nombre FROM puntos_venta WHERE activo = 1 ORDER BY id').all().map(pv => {
    const x = { bowlsE: 0, bowlsT: 0, ventasE: 0, ventasT: 0, gastos: 0, devoluciones: 0, diferencia: 0, trabajados: 0, noTrabajados: 0 };
    for (const c of cierres.filter(c => c.punto_venta_id === pv.id)) {
      if (c.tipo === 'trabajado') {
        x.trabajados++; x.bowlsE += c.bowls_efectivo; x.bowlsT += c.bowls_transferencia;
        x.ventasE += c.ingresos_efectivo; x.ventasT += c.ingresos_transferencia; x.gastos += c.gastos; x.diferencia += c.diferencia; x.devoluciones += c.devolucion;
      } else x.noTrabajados++;
    }
    return { pv, x };
  });
  const suma = campo => puntos.reduce((s, { x }) => s + x[campo], 0);
  const minorista = {
    bowls_efectivo: suma('bowlsE'), bowls_transferencia: suma('bowlsT'),
    ventas_efectivo: suma('ventasE'), ventas_transferencia: suma('ventasT'), gastos: suma('gastos'), devoluciones: suma('devoluciones'),
  };
  minorista.ventas_total = minorista.ventas_efectivo + minorista.ventas_transferencia;

  const porCategoria = db.prepare(`
    SELECT c.nombre AS categoria, c.tipo, SUM(g.monto) AS monto
    FROM gastos_generales g JOIN categorias_gasto c ON c.id = g.categoria_id
    WHERE g.eliminado_en IS NULL AND g.fecha BETWEEN ? AND ?
    GROUP BY c.id ORDER BY c.id
  `).all(desde, hasta).map(f => ({ ...f }));
  const generales = { corrientes: 0, stock: 0 };
  for (const f of porCategoria) generales[f.tipo === 'stock' ? 'stock' : 'corrientes'] += f.monto;
  const gastosGenerales = generales.corrientes + generales.stock;

  const mayoristaTotal = mayEfectivo + mayTransferencia;
  const r = calcularResultado({ ventasMayorista: mayoristaTotal, ventasMinorista: minorista.ventas_total, ventasDelivery: del.total, gastosPuntosVenta: minorista.gastos, devoluciones: minorista.devoluciones, gastosGenerales });

  return {
    periodo, desde, hasta,
    mayorista: { efectivo: aPesos(mayEfectivo), transferencia: aPesos(mayTransferencia), total: aPesos(mayoristaTotal), pedidos: pedidos.length },
    delivery: {
      efectivo: aPesos(del.efectivo), transferencia: aPesos(del.transferencia), total: aPesos(del.total), pedidos: del.pedidos,
      descuentos: aPesos(del.descuentos), cargos: aPesos(del.cargos),
    },
    minorista: {
      bowls_efectivo: minorista.bowls_efectivo, bowls_transferencia: minorista.bowls_transferencia,
      ventas_efectivo: aPesos(minorista.ventas_efectivo), ventas_transferencia: aPesos(minorista.ventas_transferencia),
      ventas_total: aPesos(minorista.ventas_total), gastos: aPesos(minorista.gastos),
      devoluciones: aPesos(minorista.devoluciones),
      utilidad_antes_devoluciones: aPesos(minorista.ventas_total - minorista.gastos),
      utilidad_relativa: aPesos(minorista.ventas_total - minorista.gastos + minorista.devoluciones),
      puntos: puntos.map(({ pv, x }) => ({
        punto_venta_id: pv.id, nombre: pv.nombre, bowls_efectivo: x.bowlsE, bowls_transferencia: x.bowlsT,
        ventas_efectivo: aPesos(x.ventasE), ventas_transferencia: aPesos(x.ventasT), ventas_total: aPesos(x.ventasE + x.ventasT),
        gastos: aPesos(x.gastos), devoluciones: aPesos(x.devoluciones),
        utilidad_antes_devoluciones: aPesos(x.ventasE + x.ventasT - x.gastos),
        utilidad_relativa: aPesos(x.ventasE + x.ventasT - x.gastos + x.devoluciones),
        dias_trabajados: x.trabajados, dias_no_trabajados: x.noTrabajados, diferencia_caja: aPesos(x.diferencia),
      })),
    },
    ventas_totales: aPesos(r.ventasTotales),
    gastos_puntos_venta: aPesos(minorista.gastos),
    utilidad_antes_devoluciones: aPesos(r.ventasTotales - minorista.gastos),
    devoluciones: aPesos(minorista.devoluciones),
    utilidad_relativa: aPesos(r.utilidadRelativa),
    gastos_generales: {
      corrientes: aPesos(generales.corrientes), stock: aPesos(generales.stock), total: aPesos(gastosGenerales),
      por_categoria: porCategoria.map(f => ({ categoria: f.categoria, tipo: f.tipo, monto: aPesos(f.monto) })),
    },
    resultado: aPesos(r.resultado),
  };
}

/**
 * Informativo (RN-C7): por punto de venta, los días del rango sin cierre (no bloquea nada) y, aparte, los días
 * no trabajados y fines de temporada con su motivo. Los avisos se calculan con todos los cierres del punto de venta,
 * porque dependen del primer cierre y de los fines de temporada anteriores al rango.
 */
function avisosDelRango(desde, hasta) {
  const hoy = ahoraLocal().fecha;
  const avisos = [];
  for (const pv of db.prepare('SELECT id, nombre FROM puntos_venta WHERE activo = 1 ORDER BY id').all()) {
    const cierres = db.prepare('SELECT fecha, tipo FROM cierres_caja WHERE punto_venta_id = ? AND eliminado_en IS NULL').all(pv.id).map(c => ({ ...c }));
    const fechas = diasSinCierre({ cierres, desde, hasta, hoy });
    if (fechas.length) avisos.push({ punto_venta_id: pv.id, nombre: pv.nombre, dias_sin_cierre: fechas.length, fechas });
  }
  const no_trabajados = db.prepare(`
    SELECT c.punto_venta_id, p.nombre, c.fecha, c.tipo, c.motivo
    FROM cierres_caja c JOIN puntos_venta p ON p.id = c.punto_venta_id
    WHERE c.eliminado_en IS NULL AND c.tipo <> 'trabajado' AND p.activo = 1 AND c.fecha BETWEEN ? AND ?
    ORDER BY c.fecha, c.punto_venta_id
  `).all(desde, hasta).map(f => ({ ...f }));
  return { avisos, no_trabajados };
}

/** Resumen de caja de un rango. Devuelve { status, cuerpo }. */
function resumenCaja(query) {
  const q = k => String(query[k] ?? '').trim();
  const desde = q('desde'), hasta = q('hasta'), agrupar = q('agrupar') || 'total';
  const errores = [];
  const errRango = validarRango(desde, hasta);
  if (errRango) errores.push(errRango);
  if (!AGRUPACIONES.includes(agrupar)) errores.push(`La agrupación debe ser: ${AGRUPACIONES.join(', ')}.`);
  if (errores.length) return { status: 400, cuerpo: { errores } };
  // Un período por cada día, semana o mes del rango (los que no tuvieron movimientos salen en cero).
  const periodos = periodosDelRango(desde, hasta, agrupar).map(resumenDePeriodo);
  return { status: 200, cuerpo: { desde, hasta, agrupar, periodos, ...avisosDelRango(desde, hasta) } };
}

router.get('/resumen', (req, res) => {
  const r = resumenCaja(req.query);
  res.status(r.status).json(r.cuerpo);
});

function listarPuntosVenta(req, res) {
  res.json(db.prepare('SELECT id, nombre, activo FROM puntos_venta ORDER BY id').all().map(p => ({ ...p, admite_devolucion: p.nombre === PUNTO_CON_DEVOLUCION })));
}

router.get('/precios', (req, res) => {
  res.json(historialPreciosCentavos().map(f => ({
    vigente_desde: f.vigente_desde,
    precio_efectivo: aPesos(f.precio_efectivo),
    precio_transferencia: aPesos(f.precio_transferencia),
    creado_en: f.creado_en,
  })));
});

module.exports = { router, procesarCierre, procesarGasto, listarCierres, listarGastos, resumenCaja, listarPuntosVenta, preciosBowlParaConfig, validarPreciosBowl, guardarPrecioBowl };
