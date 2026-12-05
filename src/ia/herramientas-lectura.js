// Herramientas de LECTURA del asistente de la propietaria (plan de agentes, D1).
// Llaman a las mismas funciones que las pantallas del panel (mismas reglas y validaciones). Ninguna escribe.
// Lo que sale hacia el modelo se limita a lo necesario (RA-8): sin DNI, teléfono, dirección ni textos libres de los clientes (P5).
const MAX_FILAS = 100;
const NOTA_MAX = 200;
const NOMBRE_MAX = 60;   // el nombre lo escribe el cliente en la página pública: se recorta antes de mandarlo a la IA

const fecha = (descripcion) => ({ type: 'string', description: `${descripcion} Formato AAAA-MM-DD.` });
const recorte = (t) => String(t || '').slice(0, NOTA_MAX);
const nombreCorto = (t) => String(t || '').slice(0, NOMBRE_MAX);

/** La regla en palabras (la misma de calcularPrecio), para que el modelo no la interprete a su manera. */
const reglaDescuento = ({ umbral_baldes: umbral, descuento_pct: pct }) => (umbral > 0 && pct > 0
  ? `${pct}% sobre todo el pedido cuando los baldes del cliente en el mes calendario, contando ese pedido, llegan a ${umbral} o más.`
  : 'No hay descuento por cantidad.');

/** Agrupa por estado: cantidad de pedidos y suma de totales. */
function porEstado(filas) {
  const r = {};
  for (const f of filas) {
    r[f.estado] = r[f.estado] || { pedidos: 0, total: 0 };
    r[f.estado].pedidos += 1;
    r[f.estado].total = Math.round((r[f.estado].total + Number(f.total)) * 100) / 100;
  }
  return r;
}
const recortar = (filas) => ({ cantidad: filas.length, truncado: filas.length > MAX_FILAS, filas: filas.slice(0, MAX_FILAS) });

function crearHerramientasLectura({ resumenCaja, listarCierres, listarGastos, listarPedidosDelivery, listarPedidosMayoristas, configuracion }) {
  const definiciones = [
    {
      name: 'resumen_caja',
      description: 'Resumen del negocio en un rango de fechas: ventas por unidad (mayorista, delivery, carros), gastos, utilidad, devoluciones de mercadería del socio de Chapadmalal (no son ventas; el reparto con el socio se calcula sobre la utilidad antes de devoluciones) y días sin cierre. Usalo para "cuánto vendimos", "cuánto ganamos", etc. Los montos están en pesos.',
      input_schema: { type: 'object', properties: { desde: fecha('Primer día.'), hasta: fecha('Último día.'), agrupar: { type: 'string', enum: ['total', 'dia', 'semana', 'mes'], description: 'Cómo agrupar los períodos (por defecto, todo el rango junto).' } }, required: ['desde', 'hasta'] },
    },
    {
      name: 'listar_cierres',
      description: 'Cierres diarios de caja de los puntos de venta (carros): ventas, gastos, efectivo esperado y contado, diferencia y devolución de mercadería (solo Chapadmalal).',
      input_schema: { type: 'object', properties: { desde: fecha('Primer día.'), hasta: fecha('Último día.'), punto_venta_id: { type: 'integer', description: '1 = Miramar 1, 2 = Miramar 2, 3 = Chapadmalal.' } } },
    },
    {
      name: 'listar_gastos',
      description: 'Gastos generales cargados (mercadería, publicidad, sueldos, etc.).',
      input_schema: { type: 'object', properties: { desde: fecha('Primer día.'), hasta: fecha('Último día.') } },
    },
    {
      name: 'listar_pedidos_mayoristas',
      description: 'Pedidos mayoristas de baldes (hechos por los clientes mayoristas): cliente, cantidad, total, estado y fechas, con el total por estado. No incluye datos de contacto.',
      input_schema: { type: 'object', properties: {
        estado: { type: 'string', enum: ['recibido', 'en_proceso', 'entregado', 'cobrado'] },
        desde: fecha('Pedidos hechos desde.'), hasta: fecha('Pedidos hechos hasta.'),
        entrega_desde: fecha('Entregas desde.'), entrega_hasta: fecha('Entregas hasta.'),
        nombre: { type: 'string', description: 'Parte del nombre del cliente.' },
      } },
    },
    {
      name: 'listar_pedidos_delivery',
      description: 'Pedidos de delivery: cliente, potes, total, estado, fecha de entrega y cobro, con el total por estado. No incluye datos de contacto.',
      input_schema: { type: 'object', properties: {
        estado: { type: 'string', enum: ['recibido', 'entregado', 'cobrado'] },
        desde: fecha('Entregas desde.'), hasta: fecha('Entregas hasta.'),
        nombre: { type: 'string', description: 'Parte del nombre del cliente.' },
      } },
    },
    {
      name: 'ver_precios',
      description: 'Precios y reglas vigentes: precio del balde mayorista, descuento por cantidad, hora de corte, precio del bowl y de los potes de delivery.',
      input_schema: { type: 'object', properties: {} },
    },
  ];

  const lectores = {
    resumen_caja: (e) => {
      const r = resumenCaja({ desde: e.desde, hasta: e.hasta, agrupar: e.agrupar });
      return r.status === 200 ? r.cuerpo : { error: r.cuerpo.errores };
    },
    listar_cierres: (e) => {
      const r = listarCierres({ desde: e.desde, hasta: e.hasta, punto_venta_id: e.punto_venta_id });
      if (r.status !== 200) return { error: r.cuerpo.errores };
      const { cantidad, truncado, filas } = recortar(r.cuerpo);
      return { cantidad, truncado, cierres: filas.map(c => ({
        id: c.id, punto_venta: c.punto_venta, fecha: c.fecha, tipo: c.tipo, motivo: recorte(c.motivo), ventas: c.ventas, gastos: c.gastos,
        efectivo_esperado: c.efectivo_esperado, efectivo_contado: c.efectivo_contado, diferencia: c.diferencia, nota_diferencia: recorte(c.nota_diferencia),
        devolucion: c.devolucion, devolucion_medio: c.devolucion_medio, devolucion_motivo: recorte(c.devolucion_motivo),
        utilidad_antes_devoluciones: c.utilidad_antes_devoluciones, utilidad_relativa: c.utilidad_relativa,
      })) };
    },
    listar_gastos: (e) => {
      const r = listarGastos({ desde: e.desde, hasta: e.hasta });
      if (r.status !== 200) return { error: r.cuerpo.errores };
      const { cantidad, truncado, filas } = recortar(r.cuerpo);
      const total = Math.round(r.cuerpo.reduce((a, g) => a + g.monto, 0) * 100) / 100;
      return { cantidad, truncado, total, gastos: filas.map(g => ({ id: g.id, fecha: g.fecha, monto: g.monto, categoria: g.categoria, tipo: g.tipo, nota: recorte(g.nota) })) };
    },
    listar_pedidos_mayoristas: (e) => {
      const r = listarPedidosMayoristas({ estado: e.estado, desde: e.desde, hasta: e.hasta, entrega_desde: e.entrega_desde, entrega_hasta: e.entrega_hasta, nombre: e.nombre });
      if (r.status !== 200) return { error: r.cuerpo.errores };
      const { cantidad, truncado, filas } = recortar(r.cuerpo);
      return { cantidad, truncado, por_estado: porEstado(r.cuerpo), pedidos: filas.map(p => ({
        id: p.id, cliente: nombreCorto(p.nombre), baldes: p.cantidad, descuento_pct: p.descuento_pct, total: p.total, estado: p.estado,
        fecha_pedido: p.fecha_pedido, fecha_entrega: p.fecha_entrega, pago_efectivo: p.pago_efectivo ?? 0, pago_transferencia: p.pago_transferencia ?? 0,
      })) };
    },
    listar_pedidos_delivery: (e) => {
      const r = listarPedidosDelivery({ estado: e.estado, desde: e.desde, hasta: e.hasta, nombre: e.nombre });
      if (r.status !== 200) return { error: r.cuerpo.errores };
      const { cantidad, truncado, filas } = recortar(r.cuerpo);
      return { cantidad, truncado, por_estado: porEstado(r.cuerpo), pedidos: filas.map(p => ({
        id: p.id, cliente: nombreCorto(p.nombre), potes_medio: p.potes_medio, potes_kilo: p.potes_kilo, ajuste_tipo: p.ajuste_tipo, ajuste_monto: p.ajuste_monto,
        total: p.total, estado: p.estado, fecha_entrega: p.fecha_entrega, pago_efectivo: p.pago_efectivo, pago_transferencia: p.pago_transferencia,
      })) };
    },
    ver_precios: () => {
      const c = configuracion();
      return {
        precio_balde: c.precio_balde, umbral_baldes_descuento: c.umbral_baldes, descuento_pct: c.descuento_pct, regla_descuento: reglaDescuento(c), hora_corte: c.hora_corte,
        precio_bowl_efectivo: c.precio_bowl_efectivo, precio_bowl_transferencia: c.precio_bowl_transferencia,
        precio_pote_medio: c.precio_pote_medio, precio_pote_kilo: c.precio_pote_kilo,
      };
    },
  };

  /** Ejecuta una herramienta. Nunca lanza: un error se devuelve como { error } para que el agente lo explique. */
  function ejecutar(nombre, entrada) {
    const f = Object.prototype.hasOwnProperty.call(lectores, nombre) ? lectores[nombre] : null;
    if (!f) return { error: [`La herramienta "${nombre}" no existe o no está disponible.`] };
    try { return f(entrada && typeof entrada === 'object' ? entrada : {}); } catch (e) { return { error: ['No se pudo consultar ese dato.'] }; }
  }

  return { definiciones, ejecutar };
}

module.exports = { crearHerramientasLectura };
