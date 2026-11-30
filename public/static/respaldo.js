// Tarjeta "Copia de seguridad" de Configuración: descarga la base completa y recuerda cuándo fue la última vez.
// La parte pura funciona también en Node (module.exports) para poder probarla.
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Respaldo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  function textoEstado(e, ddmm) {
    if (!e.ultima) return 'Todavía no descargaste ninguna copia. Descargá una ahora.';
    return `Última copia: ${ddmm(e.ultima)}.${e.avisar ? ' Pasaron más de 7 días: descargá una nueva.' : ''}`;
  }
  const nombreDe = (disposicion) => /filename="([^"]+)"/.exec(disposicion || '')?.[1] || 'acai-copia.db';

  let d = null; // { api, ddmm }, lo entrega admin.html
  const el = (id) => document.getElementById(id);

  async function cargar() {
    const cont = el('respaldoEstado');
    try {
      const e = await d.api('/respaldo/estado');
      cont.textContent = textoEstado(e, d.ddmm);
      cont.className = e.avisar ? 'msg error' : 'hint';
    } catch (errs) { cont.textContent = ''; }
  }

  async function descargar() {
    const boton = el('respaldoBajar'); const msg = el('respaldoMsg');
    boton.disabled = true; msg.textContent = 'Preparando la copia…'; msg.className = 'hint';
    try {
      const r = await fetch('/api/admin/respaldo', { credentials: 'same-origin' });
      if (!r.ok) throw new Error();
      const enlace = document.createElement('a');
      enlace.href = URL.createObjectURL(await r.blob());
      enlace.download = nombreDe(r.headers.get('content-disposition'));
      document.body.appendChild(enlace); enlace.click(); enlace.remove();
      setTimeout(() => URL.revokeObjectURL(enlace.href), 60000);
      msg.textContent = `Copia descargada: ${enlace.download}. Guardala en un lugar privado.`;
    } catch (e) {
      msg.textContent = 'No se pudo descargar la copia. Intentá de nuevo.'; msg.className = 'msg error';
    }
    boton.disabled = false;
    setTimeout(cargar, 1000); // el servidor anota la descarga apenas termina de enviarla
  }

  function iniciar(dependencias) {
    d = dependencias;
    el('respaldoBajar').addEventListener('click', descargar);
  }

  return { textoEstado, nombreDe, iniciar, cargar };
});
