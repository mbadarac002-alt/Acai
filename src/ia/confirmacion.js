// Confirmar o cancelar una propuesta del asistente (plan de agentes, C3; spec P1 y RA-2).
// Confirma la aplicación, nunca el modelo: guarda exactamente lo propuesto, una sola vez, con las mismas validaciones del panel.
const { procesarCierre, procesarGasto } = require('../caja');
const { procesarPedido } = require('../delivery');

const GUARDAR = {
  cierre: { accion: 'cierre_confirmado', tipoDato: 'cierre', guardar: (datos) => procesarCierre(datos, false) },
  gasto: { accion: 'gasto_confirmado', tipoDato: 'gasto', guardar: (datos) => procesarGasto(datos, false) },
  delivery: { accion: 'delivery_confirmado', tipoDato: 'delivery', guardar: (datos) => procesarPedido(datos, false) },
};
const MOTIVOS = {
  no_existe: { status: 404, errores: ['No se encontró la propuesta.'] },
  vencida: { status: 410, errores: ['La propuesta venció. Pedila de nuevo.'] },
  ya_resuelta: { status: 409, errores: ['Esa propuesta ya fue confirmada, cancelada o rechazada.'] },
};

function crearConfirmacion(propuestas) {
  /** Devuelve { status, cuerpo }. */
  function confirmar(id) {
    const p = propuestas.obtener(id);
    if (!p) return { status: 404, cuerpo: { errores: MOTIVOS.no_existe.errores } };
    const claim = propuestas.resolver(id, 'confirmada');   // atómico: solo una llamada llega a guardar
    if (!claim.ok) return { status: MOTIVOS[claim.motivo].status, cuerpo: { errores: MOTIVOS[claim.motivo].errores } };

    const g = GUARDAR[p.tipo];
    let r;
    try { r = g.guardar(p.datos); } catch (e) { r = { status: 500, cuerpo: { errores: ['No se pudo guardar. Intentá de nuevo desde la pantalla.'] } }; }
    if (r.status !== 201) {
      propuestas.marcarFallida(id);
      propuestas.registrarActividad({ canal: p.canal, accion: g.accion, resultado: 'error', detalle: (r.cuerpo.errores || []).join(' ').slice(0, 300) });
      return { status: r.status, cuerpo: { errores: r.cuerpo.errores, propuesta: propuestas.obtener(id) } };
    }
    propuestas.marcarReferencia(id, r.cuerpo.id);
    propuestas.registrarActividad({ canal: p.canal, accion: g.accion, resultado: 'ok', detalle: `Propuesta ${id}`, referencia: { tipo: g.tipoDato, id: r.cuerpo.id } });
    return { status: 201, cuerpo: { propuesta: propuestas.obtener(id), creado: r.cuerpo } };
  }

  function cancelar(id) {
    const p = propuestas.obtener(id);
    if (!p) return { status: 404, cuerpo: { errores: MOTIVOS.no_existe.errores } };
    const r = propuestas.resolver(id, 'cancelada');
    if (!r.ok) return { status: MOTIVOS[r.motivo].status, cuerpo: { errores: MOTIVOS[r.motivo].errores } };
    propuestas.registrarActividad({ canal: p.canal, accion: `${p.tipo}_cancelado`, resultado: 'cancelado', detalle: `Propuesta ${id}` });
    return { status: 200, cuerpo: { propuesta: propuestas.obtener(id) } };
  }

  return { confirmar, cancelar };
}

module.exports = { crearConfirmacion };
