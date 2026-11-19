// Piezas de pantalla que comparten las pestañas del panel (Caja, Delivery): mensajes de aviso y diálogo de motivo.
// Se cargan antes que caja.js y delivery.js y se usan como window.PanelComun.
window.PanelComun = (function () {
  const el = id => document.getElementById(id);

  /** Muestra un aviso ('ok' o 'error') dentro de un contenedor. Con varios mensajes arma una lista. */
  function mensaje(contenedor, clase, contenido) {
    contenedor.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'msg ' + clase;
    if (Array.isArray(contenido) && contenido.length > 1) {
      const ul = document.createElement('ul');
      contenido.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
      box.appendChild(ul);
    } else box.textContent = Array.isArray(contenido) ? contenido[0] : contenido;
    contenedor.appendChild(box);
  }

  /** Los errores del servidor vienen como lista de textos; cualquier otra cosa es una falla de conexión. */
  const erroresDe = e => (Array.isArray(e) ? e : ['No se pudo completar la operación. Revisá la conexión e intentá de nuevo.']);

  /** Diálogo de motivo (eliminaciones). Devuelve el texto o null si se cancela. */
  function pedirMotivo({ titulo, detalle, boton }) {
    const dlg = el('dlgMotivo'), txt = el('motivoTexto');
    el('motivoTitulo').textContent = titulo;
    el('motivoDetalle').textContent = detalle;
    el('motivoConfirmar').textContent = boton || 'Eliminar';
    el('motivoMsg').innerHTML = '';
    txt.value = '';
    return new Promise(resolve => {
      let resultado = null;
      el('motivoCancelar').onclick = () => dlg.close();
      el('formMotivo').onsubmit = e => {
        e.preventDefault();
        const v = txt.value.trim();
        if (!v) { mensaje(el('motivoMsg'), 'error', 'Indicá el motivo.'); return; }
        resultado = v; dlg.close();
      };
      dlg.onclose = () => resolve(resultado);
      dlg.showModal(); txt.focus();
    });
  }

  return { mensaje, erroresDe, pedirMotivo };
})();
