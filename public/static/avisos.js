// Tarjeta "Últimos avisos" de Configuración: cómo salió cada aviso de pedido nuevo (mail y Telegram).
// La parte pura funciona también en Node (module.exports) para poder probarla.
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Avisos = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const CANALES = { mail: 'Mail', telegram: 'Telegram' };
  const ESTADOS = { pendiente: 'Enviando', enviado: 'Enviado', fallido: 'Falló', no_configurado: 'Sin configurar', interrumpido: 'Interrumpido' };

  function motivoTexto(motivo) {
    if (motivo === 'tiempo_agotado') return 'sin respuesta';
    if (motivo === 'red') return 'sin conexión';
    if (/^http_5/.test(motivo)) return 'el servicio no funciona';
    if (/^http_4/.test(motivo)) return 'rechazado: revisar la configuración';
    return motivo;
  }

  /** Celdas de una fila: fecha, pedido, canal, estado e intentos. */
  function filaAviso(a, ddmm) {
    const estado = ESTADOS[a.estado] || String(a.estado ?? '');
    return [ddmm(a.momento), `Pedido #${a.pedido_id}`, CANALES[a.canal] || a.canal,
      a.estado === 'fallido' && a.motivo ? `${estado} (${motivoTexto(a.motivo)})` : estado,
      `${a.intentos} ${a.intentos === 1 ? 'intento' : 'intentos'}`];
  }

  let d = null; // { api, ddmm }, lo entrega admin.html
  const nodo = (tipo, clase, texto) => { const n = document.createElement(tipo); if (clase) n.className = clase; if (texto !== undefined) n.textContent = texto; return n; };

  async function cargar() {
    const cont = document.getElementById('avisosLista');
    try {
      const lista = await d.api('/avisos');
      cont.innerHTML = '';
      if (!lista.length) { cont.appendChild(nodo('p', 'vacio', 'Todavía no hay avisos.')); return; }
      const tabla = nodo('table'); const cuerpo = nodo('tbody');
      for (const a of lista) {
        const fila = nodo('tr');
        filaAviso(a, d.ddmm).forEach((texto, i) => fila.appendChild(nodo('td', i === 3 && a.estado === 'fallido' ? 'act-error' : null, texto)));
        cuerpo.appendChild(fila);
      }
      tabla.appendChild(cuerpo);
      const envoltorio = nodo('div', 'tabla-wrap'); envoltorio.appendChild(tabla); cont.appendChild(envoltorio);
    } catch (errs) { cont.textContent = 'No se pudo cargar. Tocá Actualizar para intentar de nuevo.'; }
  }

  function iniciar(dependencias) {
    d = dependencias;
    document.getElementById('avisosActualizar').addEventListener('click', cargar);
  }

  return { filaAviso, iniciar, cargar };
});
