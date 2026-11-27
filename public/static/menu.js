// Menú del panel: qué bloques de pantalla muestra cada sección y cuál está activa según la dirección (/admin#delivery).
// Los datos y la regla de la dirección son puros (testeables en Node); el cambio de pantalla se hace en admin.html.
// Funciona en el navegador (window.Menu) y en Node (module.exports).
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Menu = api;
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * `bloques`: ids de los contenedores que se muestran. `vistaCaja`: qué vista de la caja se abre (cierre, gastos o resumen).
   * Los bloques de la caja (tab-caja) se comparten entre Gestión carros, Gastos generales y Resumen general.
   */
  const SECCIONES = [
    { id: 'inicio', nombre: 'Inicio', bloques: ['tab-inicio'] },
    { id: 'pedidos', nombre: 'Gestión pedidos', bloques: ['tab-pedido-alta', 'tab-pedidos', 'tab-clientes'] },
    { id: 'delivery', nombre: 'Gestión delivery', bloques: ['tab-delivery'] },
    { id: 'carros', nombre: 'Gestión carros', bloques: ['tab-caja'], vistaCaja: 'cierre' },
    { id: 'gastos', nombre: 'Gastos generales', bloques: ['tab-caja'], vistaCaja: 'gastos' },
    { id: 'resumen', nombre: 'Resumen general', bloques: ['tab-caja'], vistaCaja: 'resumen' },
    { id: 'asistente', nombre: 'Asistente', bloques: ['tab-asistente'] },
    { id: 'config', nombre: 'Configuración', bloques: ['tab-config'] },
  ];

  /** Sección que corresponde a la dirección (con o sin #). Cualquier valor desconocido lleva a Inicio. */
  function seccionDeHash(hash) {
    const id = String(hash ?? '').replace(/^#/, '');
    return SECCIONES.some(s => s.id === id) ? id : 'inicio';
  }

  return { SECCIONES, seccionDeHash };
});
