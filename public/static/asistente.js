// Pestaña "Asistente" del panel: chat con el asistente de la propietaria, propuestas con Confirmar / Cancelar y registro de
// actividad. El asistente solo PREPARA las cargas: se guardan cuando se toca Confirmar (el servidor lo hace, no el modelo).
window.Asistente = (() => {
  const A = window.AsistenteCalculo;
  const el = id => document.getElementById(id);
  let d;                  // dependencias del panel (api)
  let mensajes = [];      // { role: 'user'|'assistant'|'error', content, propuestas? }
  let enviando = false;

  function nodo(tag, clase, texto) {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  }

  // ---------- Propuestas ----------
  function horaDe(iso) { return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }); }

  function tarjetaPropuesta(p) {
    const caja = nodo('div', 'propuesta');
    const refrescar = () => {
      caja.innerHTML = '';
      caja.appendChild(nodo('h3', null, A.tituloDe(p.tipo)));
      const dl = nodo('dl', 'propuesta-lineas');
      for (const [etiqueta, valor] of A.lineasResumen(p.tipo, p.resumen)) { dl.appendChild(nodo('dt', null, etiqueta)); dl.appendChild(nodo('dd', null, valor)); }
      caja.appendChild(dl);
      const est = A.estadoDe(p.estado);
      caja.appendChild(nodo('p', 'propuesta-estado ' + est.clase, est.texto + (p.estado === 'pendiente' ? ` (vence a las ${horaDe(p.vence_en)})` : '')));
      if (p.error) { const e = nodo('div', 'msg error'); e.textContent = p.error; caja.appendChild(e); }
      if (p.estado === 'pendiente') {
        const acciones = nodo('div', 'acciones');
        const cancelar = nodo('button', 'secundario', 'Cancelar'); cancelar.type = 'button';
        const confirmar = nodo('button', null, 'Confirmar'); confirmar.type = 'button';
        cancelar.addEventListener('click', () => resolver('cancelar', cancelar, confirmar));
        confirmar.addEventListener('click', () => resolver('confirmar', cancelar, confirmar));
        acciones.append(cancelar, confirmar);
        caja.appendChild(acciones);
      }
    };
    async function resolver(accion, ...botones) {
      botones.forEach(b => { b.disabled = true; });
      p.error = '';
      try {
        const r = await d.api(`/asistente/propuestas/${p.id}/${accion}`, { method: 'POST' });
        p.estado = r.propuesta.estado;
      } catch (errs) {
        // 409 (ya resuelta o rechazada), 410 (venció) y 404: se vuelve a pedir el estado real a la aplicación.
        p.error = Array.isArray(errs) ? errs.join(' ') : 'No se pudo completar la acción. Revisá la conexión.';
        try { p.estado = (await d.api(`/asistente/propuestas/${p.id}`)).estado; } catch (e) { /* queda como estaba */ }
      }
      refrescar();
      cargarActividad();
    }
    refrescar();
    return caja;
  }

  // ---------- Chat ----------
  function dibujar() {
    const chat = el('asChat');
    chat.innerHTML = '';
    if (!mensajes.length) chat.appendChild(nodo('p', 'vacio', 'Todavía no hay mensajes. Preguntá por tus ventas o pedile que prepare un cierre, un gasto o un delivery.'));
    for (const m of mensajes) {
      const burbuja = nodo('div', 'burbuja ' + m.role);
      burbuja.appendChild(nodo('p', null, m.content));
      for (const p of m.propuestas || []) burbuja.appendChild(tarjetaPropuesta(p));
      chat.appendChild(burbuja);
    }
    if (enviando) chat.appendChild(nodo('div', 'burbuja assistant pensando', 'Pensando…'));
    chat.scrollTop = chat.scrollHeight;
  }

  async function enviar(e) {
    e.preventDefault();
    const caja = el('asTexto');
    const texto = caja.value.trim();
    if (!texto || enviando) return;
    mensajes.push({ role: 'user', content: texto });
    caja.value = '';
    enviando = true; el('asEnviar').disabled = true; dibujar();
    try {
      const r = await d.api('/asistente/mensaje', { method: 'POST', body: JSON.stringify({ mensajes: A.historialParaEnviar(mensajes) }) });
      mensajes.push({ role: 'assistant', content: r.texto, propuestas: r.propuestas || [] });
      if (r.avisoUso) mostrarEstado();
    } catch (errs) {
      mensajes.push({ role: 'error', content: Array.isArray(errs) ? errs.join(' ') : 'No se pudo enviar el mensaje. Revisá la conexión e intentá de nuevo.' });
    } finally {
      enviando = false; el('asEnviar').disabled = false; dibujar(); cargarActividad(); cargarAuditoria(); caja.focus();
    }
  }

  // ---------- Estado y actividad ----------
  async function mostrarEstado() {
    const caja = el('asEstado');
    try {
      const e = await d.api('/asistente/estado');
      el('asEnviar').disabled = enviando || !e.configurado;
      if (!e.configurado) { caja.textContent = 'El asistente todavía no está configurado (falta la clave de la IA). El resto del panel funciona igual.'; caja.className = 'msg error'; return; }
      caja.className = 'hint';
      const motor = A.etiquetaMotor(e);
      caja.textContent = (motor ? `Motor: ${motor}. ` : '') + (e.proveedor === 'ollama'
        ? 'Modelo local: no consume el tope de gasto.'
        : `Uso de este mes: ${e.uso.porcentaje}% del tope.` + (e.uso.aviso ? ' Te estás acercando al límite.' : ''));
    } catch (errs) { caja.className = 'hint'; caja.textContent = ''; }
  }

  async function cargarActividad() {
    const cont = el('asActividad');
    try {
      const lista = await d.api('/asistente/actividad?limite=20');
      cont.innerHTML = '';
      if (!lista.length) { cont.appendChild(nodo('p', 'vacio', 'Todavía no hay actividad.')); return; }
      const tabla = nodo('table'); const cuerpo = nodo('tbody');
      for (const a of lista) {
        const fila = nodo('tr');
        fila.append(nodo('td', null, d.ddmm(a.momento.slice(0, 10)) + a.momento.slice(10)), nodo('td', null, A.textoCanal(a.canal)),
          nodo('td', null, A.textoActividad(a)), nodo('td', a.resultado === 'error' ? 'act-error' : null, a.resultado === 'error' ? 'Error' : a.resultado === 'cancelado' ? 'Cancelado' : 'Listo'));
        cuerpo.appendChild(fila);
      }
      tabla.appendChild(cuerpo);
      const envoltorio = nodo('div', 'tabla-wrap'); envoltorio.appendChild(tabla); cont.appendChild(envoltorio);
    } catch (errs) { cont.textContent = ''; }
  }

  async function cargarAuditoria() {
    const cont = el('asAuditoria');
    try {
      const lista = await d.api('/asistente/auditoria');
      cont.innerHTML = '';
      if (!lista.length) { cont.appendChild(nodo('p', 'vacio', 'Todavía no hay ejecuciones.')); return; }
      const tabla = nodo('table'); const cuerpo = nodo('tbody');
      for (const a of lista) {
        const fila = nodo('tr');
        fila.appendChild(nodo('td', null, d.ddmm(a.momento.slice(0, 10)) + a.momento.slice(10)));
        A.filaAuditoria(a).forEach((texto, i) => fila.appendChild(nodo('td', i === 3 && a.estado !== 'ok' ? 'act-error' : null, texto)));
        fila.title = [a.mensaje, a.herramientas.join(', ')].filter(Boolean).join(' · ');
        cuerpo.appendChild(fila);
      }
      tabla.appendChild(cuerpo);
      const envoltorio = nodo('div', 'tabla-wrap'); envoltorio.appendChild(tabla); cont.appendChild(envoltorio);
    } catch (errs) { cont.textContent = 'No se pudo cargar. Tocá Actualizar para intentar de nuevo.'; }
  }

  function mostrar() { dibujar(); mostrarEstado(); cargarActividad(); cargarAuditoria(); }

  function iniciar(dependencias) {
    d = dependencias;
    el('asForm').addEventListener('submit', enviar);
    el('asActualizar').addEventListener('click', cargarAuditoria);
    el('asNueva').addEventListener('click', () => { mensajes = []; dibujar(); el('asTexto').focus(); });
    // Enter envía; Shift+Enter hace un salto de línea.
    el('asTexto').addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); el('asForm').requestSubmit(); } });
  }

  return { iniciar, mostrar };
})();
