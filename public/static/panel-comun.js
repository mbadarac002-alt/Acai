// Piezas de pantalla que comparten las pestañas del panel (Pedidos, Caja, Delivery): avisos, diálogo de motivo y
// diálogo de cobro. Se cargan antes que caja.js y delivery.js (window.PanelComun). También funciona en Node
// (module.exports) para poder probar la cuenta del reparto del cobro, que es lógica pura.
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.PanelComun = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const el = id => document.getElementById(id);
  const centavos = pesos => Math.round(Number(pesos) * 100);
  const pesosTexto = n => '$' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // ---------- Cuenta del reparto del cobro (pura) ----------

  /** Forma de pago que corresponde a un reparto: 'contado' (todo efectivo), 'transferencia' (todo transferencia) o 'combinado'. */
  function formaDe(efectivo, transferencia) {
    if (Number(efectivo) > 0 && Number(transferencia) > 0) return 'combinado';
    return Number(transferencia) > 0 ? 'transferencia' : 'contado';
  }

  /** En una combinación, al cargar un monto el otro se completa con lo que falta (nunca menos de 0). Todo en pesos. */
  function completarResto(total, ingresado) {
    return Math.max(0, (centavos(total) - centavos(ingresado)) / 100);
  }

  /**
   * Valida el reparto contra el total (comparado en centavos). Los montos vacíos valen 0.
   * Devuelve { efectivo, transferencia } en pesos, o { error }.
   */
  function validarReparto(total, efectivo, transferencia) {
    const e = centavos(efectivo === '' || efectivo == null ? 0 : efectivo);
    const t = centavos(transferencia === '' || transferencia == null ? 0 : transferencia);
    if (!Number.isFinite(e) || !Number.isFinite(t) || e < 0 || t < 0 || e + t !== centavos(total)) {
      return { error: `El efectivo y la transferencia deben sumar ${pesosTexto(total)}.` };
    }
    return { efectivo: e / 100, transferencia: t / 100 };
  }

  // ---------- Avisos ----------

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

  // ---------- Diálogos ----------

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

  /**
   * Diálogo de cobro (pedidos mayoristas y de delivery). `total` en pesos; `previo` = { ef, tr } para precargar el pago
   * al corregir un cobro. Devuelve { pago_efectivo, pago_transferencia } o null si se cancela.
   * Con total 0 no hay nada que cobrar: solo pide confirmar.
   */
  function pedirCobro({ titulo, detalle, total, confirmar, previo = null }) {
    const dlg = el('dlgCobro'), forma = el('cobroForma'), ef = el('cobroEfectivo'), tr = el('cobroTransf');
    total = centavos(total) / 100;
    el('cobroTitulo').textContent = titulo;
    el('cobroConfirmar').textContent = confirmar;
    el('cobroTotal').textContent = detalle;
    el('cobroMsg').innerHTML = '';
    forma.value = previo ? formaDe(previo.ef, previo.tr) : 'contado';
    const sinCobro = total === 0;
    const aplicar = () => {
      forma.disabled = sinCobro;
      ef.disabled = sinCobro || forma.value !== 'combinado'; tr.disabled = sinCobro || forma.value !== 'combinado';
      if (sinCobro) { ef.value = 0; tr.value = 0; return; }
      if (forma.value === 'contado') { ef.value = total; tr.value = 0; }
      if (forma.value === 'transferencia') { ef.value = 0; tr.value = total; }
      if (forma.value === 'combinado') { ef.value = previo ? previo.ef : ''; tr.value = previo ? previo.tr : ''; }
    };
    const resto = (src, dst) => { if (forma.value === 'combinado' && src.value !== '') dst.value = completarResto(total, src.value); };
    forma.onchange = aplicar; ef.oninput = () => resto(ef, tr); tr.oninput = () => resto(tr, ef);
    aplicar();
    if (sinCobro) mensaje(el('cobroMsg'), 'ok', 'Este pedido es sin cargo (total $0,00): no hay nada que cobrar. Confirmá para marcarlo como cobrado.');
    return new Promise(resolve => {
      let resultado = null;
      el('cobroCancelar').onclick = () => dlg.close();
      el('formCobro').onsubmit = e => {
        e.preventDefault();
        const r = validarReparto(total, ef.value, tr.value);
        if (r.error) { mensaje(el('cobroMsg'), 'error', r.error); return; }
        resultado = { pago_efectivo: r.efectivo, pago_transferencia: r.transferencia };
        dlg.close();
      };
      dlg.onclose = () => resolve(resultado);
      dlg.showModal();
    });
  }

  return { centavos, pesosTexto, formaDe, completarResto, validarReparto, mensaje, erroresDe, pedirMotivo, pedirCobro };
});
