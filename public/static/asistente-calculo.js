// Lógica pura de la pestaña Asistente: cómo se muestra cada propuesta, qué historial se envía y cómo se describe el registro.
// Funciona en el navegador (window.AsistenteCalculo) y en Node (module.exports) para poder probarla.
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.AsistenteCalculo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_HISTORIAL = 20;
  const TITULOS = { cierre: 'Cierre diario', gasto: 'Gasto general', delivery: 'Pedido de delivery' };

  const pesos = (n) => {
    const x = Number(n);
    return (x < 0 ? '-' : '') + '$' + Math.abs(x).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const fechaTexto = (f) => (/^\d{4}-\d{2}-\d{2}$/.test(String(f)) ? String(f).split('-').reverse().join('/') : String(f ?? ''));
  const tieneTexto = (t) => String(t ?? '').trim() !== '';

  const tituloDe = (tipo) => TITULOS[tipo] || 'Carga';

  /** Líneas [etiqueta, valor] con las que la propietaria compara lo que entendió el asistente antes de confirmar. */
  function lineasResumen(tipo, r) {
    r = r || {};
    const l = [];
    if (tipo === 'gasto') {
      l.push(['Fecha', fechaTexto(r.fecha)], ['Monto', pesos(r.monto)], ['Categoría', String(r.categoria ?? '')]);
      if (tieneTexto(r.nota)) l.push(['Nota', r.nota]);
    } else if (tipo === 'cierre') {
      const dia = { trabajado: 'Trabajado', no_trabajado: 'No se trabajó', fin_temporada: 'Fin de temporada' }[r.tipo] || String(r.tipo ?? '');
      l.push(['Punto de venta', String(r.punto_venta ?? '')], ['Fecha', fechaTexto(r.fecha)], ['Día', dia]);
      if (r.tipo === 'trabajado') {
        l.push(['Bowls en efectivo', String(r.bowls_efectivo ?? 0)], ['Bowls por transferencia', String(r.bowls_transferencia ?? 0)],
          ['Ventas', pesos(r.ventas)], ['Efectivo esperado', pesos(r.efectivo_esperado)], ['Efectivo contado', pesos(r.efectivo_contado)]);
        const d = Number(r.diferencia) || 0;
        l.push(['Diferencia', d === 0 ? 'Sin diferencia' : d < 0 ? `${pesos(d)} (faltante)` : `${pesos(d)} (sobrante)`]);
        if (tieneTexto(r.nota_diferencia)) l.push(['Nota de la diferencia', r.nota_diferencia]);
        if (Number(r.devolucion) > 0) {
          const medio = r.devolucion_medio === 'efectivo' ? 'en efectivo' : 'por transferencia';
          l.push(['Devolución de mercadería', `${pesos(r.devolucion)} ${medio}: ${r.devolucion_motivo}`],
            ['Utilidad antes de devoluciones', pesos(r.utilidad_antes_devoluciones)], ['Utilidad relativa', pesos(r.utilidad_relativa)]);
        }
      } else if (tieneTexto(r.motivo)) l.push(['Motivo', r.motivo]);
    } else if (tipo === 'delivery') {
      l.push(['Cliente', `${r.nombre ?? ''} (DNI ${r.dni ?? ''})${r.cliente_nuevo ? ' · cliente nuevo' : ''}`]);
      if (Number(r.potes_medio) > 0) l.push(['Potes de ½ kilo', String(r.potes_medio)]);
      if (Number(r.potes_kilo) > 0) l.push(['Potes de 1 kilo', String(r.potes_kilo)]);
      l.push(['Subtotal', pesos(r.subtotal)]);
      if (r.ajuste_tipo) l.push(['Ajuste', `${r.ajuste_tipo === 'descuento' ? 'Descuento' : 'Cargo'} de ${pesos(r.ajuste_monto)}`]);
      l.push(['Total', pesos(r.total)], ['Entrega', fechaTexto(r.fecha_entrega)]);
      if (tieneTexto(r.observaciones)) l.push(['Observaciones', r.observaciones]);
    }
    return l;
  }

  const ESTADOS = {
    pendiente: { texto: 'Pendiente: confirmala para guardarla', clase: 'pendiente' },
    confirmada: { texto: 'Guardada', clase: 'ok' },
    cancelada: { texto: 'Cancelada, no se guardó nada', clase: 'cancelada' },
    vencida: { texto: 'Venció, pedila de nuevo', clase: 'cancelada' },
    fallida: { texto: 'No se pudo guardar: el sistema la rechazó', clase: 'error' },
  };
  const estadoDe = (estado) => ESTADOS[estado] || { texto: String(estado ?? ''), clase: '' };

  /** Lo que se manda al servidor: los últimos mensajes, solo rol y texto, empezando por uno de la propietaria. */
  function historialParaEnviar(mensajes) {
    const h = (mensajes || []).filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => ({ role: m.role, content: m.content })).slice(-MAX_HISTORIAL);
    while (h.length && h[0].role !== 'user') h.shift();
    return h;
  }

  const NOMBRES_CARGA = { cierre: 'Cierre', gasto: 'Gasto', delivery: 'Pedido de delivery' };
  /** Una línea del registro de actividad, en palabras. */
  function textoActividad(a) {
    const m = /^(cierre|gasto|delivery)_(confirmado|cancelado)$/.exec(a.accion || '');
    if (m) {
      const nombre = NOMBRES_CARGA[m[1]];
      if (m[2] === 'cancelado') return `${nombre}: cancelado`;
      return a.resultado === 'error' ? `${nombre}: no se pudo guardar` : `${nombre} guardado`;
    }
    if (a.accion === 'consulta') return `Consulta: ${a.detalle || ''}`.trim();
    if (a.accion === 'propuesta_creada') return String(a.detalle || '').replace(/^Propuesta de /, 'Preparó una propuesta de ');
    return String(a.accion || '');
  }
  const textoCanal = (canal) => (canal === 'telegram' ? 'Telegram' : 'Panel');

  const ESTADOS_EJECUCION = { ok: 'Correcta', error: 'Error', circuit_breaker: 'Cortada' };
  const MOTIVOS = {
    repeticion: 'pedido repetido', max_vueltas: 'demasiados pasos', tope_mensual: 'tope mensual', limite_horario: 'límite por hora',
    ia_no_disponible: 'IA no disponible', ia_no_configurada: 'IA sin configurar', ia_error: 'error de la IA', sin_texto: 'respuesta vacía', error_interno: 'error interno',
  };
  /** Celdas de una fila de la auditoría: origen, pasos, duración y estado. */
  function filaAuditoria(a) {
    const estado = ESTADOS_EJECUCION[a.estado] || String(a.estado ?? '');
    return [textoCanal(a.origen), `${a.pasos} ${a.pasos === 1 ? 'paso' : 'pasos'}`,
      `${(Number(a.latencia_ms) / 1000).toLocaleString('es-AR', { maximumFractionDigits: 1 })} s`,
      a.motivo ? `${estado} (${MOTIVOS[a.motivo] || a.motivo})` : estado,
      a.motor || '—'];   // motor: 'proveedor/modelo' (vacío en ejecuciones anteriores a INV-11)
  }

  const NOMBRES_MOTOR = { anthropic: 'Claude', ollama: 'Local, sin internet', simulado: 'Simulado' };
  /** Con qué motor responde el asistente, para mostrarlo en la pestaña. */
  function etiquetaMotor(e) {
    if (!e || !e.proveedor) return '';
    const nombre = NOMBRES_MOTOR[e.proveedor] || e.proveedor;
    return e.modelo ? `${nombre} (${e.modelo})` : nombre;
  }

  return { filaAuditoria, etiquetaMotor, lineasResumen, tituloDe, estadoDe, historialParaEnviar, textoActividad, textoCanal };
});
