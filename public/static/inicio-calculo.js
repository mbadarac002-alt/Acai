// Cifras de las tarjetas de Inicio y de los resúmenes de cada gestión. No calculan nada propio: toman lo que ya
// informa el resumen de la caja (/api/admin/caja/resumen), así que coinciden con el Resumen general.
// Funciona en el navegador (window.InicioCalculo) y en Node (module.exports).
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.InicioCalculo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  /** Períodos que se pueden elegir (los atajos coinciden con los de `rangoPreset` de caja-calculo.js). */
  const PERIODOS = [
    { id: 'hoy', nombre: 'Hoy' },
    { id: 'semana', nombre: 'Esta semana' },
    { id: 'mes', nombre: 'Este mes' },
  ];
  const PERIODO_POR_DEFECTO = 'mes';

  /** Pedidos mayoristas: lo cobrado del período y los pendientes por estado (solo pedidos activos). */
  function tarjetaPedidos(p, pedidos) {
    const activos = (pedidos || []).filter(x => !x.eliminado_en);
    const porEstado = { recibido: 0, en_proceso: 0, entregado: 0, cobrado: 0 };
    for (const x of activos) if (x.estado in porEstado) porEstado[x.estado]++;
    const baldesPorEntregar = activos.filter(x => x.estado !== 'entregado' && x.estado !== 'cobrado').reduce((s, x) => s + x.cantidad, 0);
    const m = p.mayorista;
    return { cobrados: m.pedidos, total: m.total, efectivo: m.efectivo, transferencia: m.transferencia, porEstado, baldesPorEntregar };
  }

  /** Delivery: lo cobrado del período. */
  function tarjetaDelivery(p) {
    const d = p.delivery;
    return { cobrados: d.pedidos, efectivo: d.efectivo, transferencia: d.transferencia, total: d.total, descuentos: d.descuentos, cargos: d.cargos };
  }

  /** Carros (puntos de venta minoristas): ventas, gastos, utilidad, detalle por punto y días sin cierre (de los avisos). */
  function tarjetaCarros(p, avisos) {
    const m = p.minorista;
    return {
      ventas: m.ventas_total, gastos: m.gastos, utilidad: m.utilidad_relativa,
      ...(m.devoluciones > 0 ? { devoluciones: m.devoluciones } : {}),
      diasSinCierre: ((avisos && avisos.avisos) || []).reduce((s, a) => s + a.dias_sin_cierre, 0),
      puntos: (m.puntos || []).map(x => ({ nombre: x.nombre, ventas: x.ventas_total, gastos: x.gastos, utilidad: x.utilidad_relativa })),
    };
  }

  /** Ventas de cada unidad; suman las ventas totales del resumen. */
  function ventasPorUnidad(p) {
    return { mayorista: p.mayorista.total, minorista: p.minorista.ventas_total, delivery: p.delivery.total };
  }

  return { PERIODOS, PERIODO_POR_DEFECTO, tarjetaPedidos, tarjetaDelivery, tarjetaCarros, ventasPorUnidad };
});
