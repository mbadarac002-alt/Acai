// Cálculo en vivo de la pantalla de delivery. Es solo una vista previa: el que guarda y valida es el servidor
// (src/delivery-reglas.js), y test/delivery-calculo-ui.test.js comprueba que dan exactamente lo mismo.
// Funciona en el navegador (window.DeliveryCalculo) y en Node (module.exports).
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.DeliveryCalculo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  /** Pesos (número o texto) a centavos enteros. */
  function aCentavos(pesos) { return Math.round(Number(pesos) * 100); }

  const pesosTexto = centavos => '$' + (centavos / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /** Subtotal y total (centavos): potes × precio, menos el descuento o más el cargo. Sin ajuste, el total es el subtotal. */
  function calcularPedido({ potesMedio, potesKilo, precioMedio, precioKilo, ajusteTipo, ajusteMonto }) {
    const subtotal = potesMedio * precioMedio + potesKilo * precioKilo;
    let total = subtotal;
    if (ajusteTipo === 'descuento') total = subtotal - ajusteMonto;
    else if (ajusteTipo === 'cargo') total = subtotal + ajusteMonto;
    return { subtotal, total };
  }

  /** Un descuento puede igualar el subtotal (el pedido queda en 0) pero no superarlo. Devuelve el mensaje o null. */
  function errorDescuento(ajuste, subtotal) {
    if (ajuste.tipo === 'descuento' && ajuste.monto > subtotal) {
      return `El descuento (${pesosTexto(ajuste.monto)}) no puede superar el subtotal (${pesosTexto(subtotal)}).`;
    }
    return null;
  }

  /** Para cargar un pedido tiene que estar el precio de cada tipo de pote que se pide. Devuelve el mensaje o null. */
  function errorPreciosFaltantes({ potesMedio, potesKilo, precioMedio, precioKilo }) {
    const faltan = [];
    if (potesMedio > 0 && !(precioMedio > 0)) faltan.push('½ kilo');
    if (potesKilo > 0 && !(precioKilo > 0)) faltan.push('1 kilo');
    return faltan.length ? `Configurá el precio del pote de ${faltan.join(' y del pote de ')} en Configuración antes de cargar el pedido.` : null;
  }

  /** Cantidad de potes escrita en el formulario: entero ≥ 0 (vacío o inválido = 0 para la vista previa; el servidor valida). */
  function cantidadDe(texto) {
    const n = Number(String(texto ?? '').trim() || 0);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

  return { aCentavos, pesosTexto, calcularPedido, errorDescuento, errorPreciosFaltantes, cantidadDe };
});
