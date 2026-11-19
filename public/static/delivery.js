// Pestaña "Delivery" del panel (spec 10.6): cargar pedidos a domicilio y administrarlos. El total en vivo es solo una vista
// previa (DeliveryCalculo); quien valida y guarda es el servidor, y sus mensajes de error se muestran tal cual.
window.Delivery = (function () {
  const D = window.DeliveryCalculo;
  const { mensaje, erroresDe, pedirMotivo, pedirCobro } = window.PanelComun;
  let d = null;                              // dependencias del panel: { api, $, pesos, ddmm, irAConfiguracion }
  let precios = { medio: 0, kilo: 0 };       // precios vigentes de los potes, en centavos (0 = sin configurar)
  let editando = null;                       // pedido que se está editando (null = alta)
  let dniAutocompletado = '';                // último DNI cuyos datos se completaron solos
  let temporizador;

  const el = id => document.getElementById(id);
  const ddmmaa = iso => iso.split('-').reverse().join('/');
  const fechaLocal = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  };
  const centavosAPesos = c => d.pesos(c / 100);
  const soloDigitos = t => String(t).replace(/\D/g, '');

  function tdl(etiqueta, texto, clase) {
    const c = document.createElement('td');
    c.textContent = texto; c.dataset.label = etiqueta;
    if (clase) c.className = clase;
    return c;
  }

  // ---- Precios y cuenta en vivo ----

  /** Precios (centavos) que usa el pedido: si se edita, los que ya tenía (o el vigente si de ese pote no tenía). */
  function preciosEnUso() {
    if (!editando) return precios;
    return {
      medio: editando.precio_medio > 0 ? D.aCentavos(editando.precio_medio) : precios.medio,
      kilo: editando.precio_kilo > 0 ? D.aCentavos(editando.precio_kilo) : precios.kilo,
    };
  }

  function ajusteActual() {
    const tipo = el('dl_ajuste_tipo').value;
    return { tipo: tipo || null, monto: tipo ? D.aCentavos(el('dl_ajuste_monto').value || 0) : 0 };
  }

  function recalcular() {
    const p = preciosEnUso();
    const tipoAjuste = el('dl_ajuste_tipo').value;
    el('dl_ajuste_monto_box').hidden = !tipoAjuste;
    el('dl_ajuste_motivo_box').hidden = !tipoAjuste;
    el('dl_precio_medio').textContent = p.medio > 0 ? `× ${centavosAPesos(p.medio)} c/u` : 'sin precio configurado';
    el('dl_precio_kilo').textContent = p.kilo > 0 ? `× ${centavosAPesos(p.kilo)} c/u` : 'sin precio configurado';

    const potesMedio = D.cantidadDe(el('dl_medio').value), potesKilo = D.cantidadDe(el('dl_kilo').value);
    const ajuste = ajusteActual();
    const { subtotal, total } = D.calcularPedido({
      potesMedio, potesKilo, precioMedio: p.medio, precioKilo: p.kilo, ajusteTipo: ajuste.tipo, ajusteMonto: ajuste.monto,
    });
    const errPrecio = D.errorPreciosFaltantes({ potesMedio, potesKilo, precioMedio: p.medio, precioKilo: p.kilo });
    const errDescuento = D.errorDescuento(ajuste, subtotal);

    el('dk_subtotal').textContent = centavosAPesos(subtotal);
    el('dk_ajuste').textContent = !ajuste.tipo ? '—' : (ajuste.tipo === 'descuento' ? '− ' : '+ ') + centavosAPesos(ajuste.monto);
    el('dk_total').textContent = errDescuento ? '—' : centavosAPesos(total);

    const aviso = el('dlAviso');
    aviso.hidden = true; aviso.textContent = '';
    if (errDescuento) { aviso.hidden = false; aviso.textContent = errDescuento; }
    else if (errPrecio) { aviso.hidden = false; aviso.textContent = errPrecio; }
    else if (potesMedio + potesKilo > 0 && total === 0) { aviso.hidden = false; aviso.textContent = 'El total es $0,00: es un pedido sin cargo (regalo).'; }

    // Aviso fijo si todavía no hay ningún precio de pote cargado.
    const sin = el('dlSinPrecios');
    if (p.medio > 0 || p.kilo > 0) sin.hidden = true;
    else {
      sin.hidden = false; sin.textContent = '';
      sin.append('Todavía no hay precios de los potes cargados. Cargalos en ');
      const a = document.createElement('a'); a.href = '#'; a.textContent = 'Configuración';
      a.addEventListener('click', ev => { ev.preventDefault(); d.irAConfiguracion(); });
      sin.append(a, ' para poder guardar pedidos.');
    }
  }

  async function cargarPrecios() {
    const c = await d.api('/config');
    precios = { medio: c.precio_pote_medio == null ? 0 : D.aCentavos(c.precio_pote_medio), kilo: c.precio_pote_kilo == null ? 0 : D.aCentavos(c.precio_pote_kilo) };
    recalcular();
  }

  // ---- Autocompletar por DNI ----

  async function autocompletar() {
    if (editando) return;
    const dni = soloDigitos(el('dl_dni').value);
    const aviso = el('dlConocido');
    if (!/^\d{7,9}$/.test(dni)) { dniAutocompletado = ''; aviso.hidden = true; return; }
    if (dni === dniAutocompletado) return;
    dniAutocompletado = dni;
    try {
      const c = await d.api('/delivery/clientes/' + dni);
      if (soloDigitos(el('dl_dni').value) !== dni) return;   // mientras tanto cambió el DNI
      el('dl_nombre').value = c.nombre; el('dl_direccion').value = c.direccion; el('dl_telefono').value = c.telefono;
      aviso.hidden = false; aviso.textContent = 'Cliente conocido: completé sus últimos datos de contacto. Podés cambiarlos.';
    } catch (e) { aviso.hidden = true; }                       // 404: cliente nuevo
  }

  // ---- Formulario de alta y edición ----

  function limpiarFormulario() {
    ['dl_dni', 'dl_nombre', 'dl_telefono', 'dl_direccion', 'dl_medio', 'dl_kilo', 'dl_ajuste_monto', 'dl_ajuste_motivo', 'dl_obs'].forEach(i => { el(i).value = ''; });
    el('dl_ajuste_tipo').value = '';
    el('dl_fecha').value = fechaLocal();
    el('dlConocido').hidden = true; dniAutocompletado = '';
  }

  function salirDeEdicion() {
    editando = null;
    el('dlTitulo').textContent = 'Cargar pedido de delivery';
    el('dlGuardar').textContent = 'Guardar pedido';
    el('dlCancelar').hidden = true;
  }

  function cancelarEdicion() {
    salirDeEdicion(); limpiarFormulario();
    el('dlMsg').innerHTML = '';
    recalcular();
  }

  function editar(p) {
    editando = p;
    el('dlMsg').innerHTML = '';
    el('dlTitulo').textContent = `Editar pedido de delivery #${p.id} · ${p.nombre}`;
    el('dlGuardar').textContent = 'Guardar cambios';
    el('dlCancelar').hidden = false;
    el('dlConocido').hidden = true;
    el('dl_dni').value = p.dni; el('dl_nombre').value = p.nombre; el('dl_telefono').value = p.telefono; el('dl_direccion').value = p.direccion;
    el('dl_medio').value = p.potes_medio || ''; el('dl_kilo').value = p.potes_kilo || '';
    el('dl_fecha').value = p.fecha_entrega; el('dl_obs').value = p.observaciones;
    el('dl_ajuste_tipo').value = p.ajuste_tipo || '';
    el('dl_ajuste_monto').value = p.ajuste_tipo ? p.ajuste_monto : ''; el('dl_ajuste_motivo').value = p.ajuste_motivo;
    recalcular();
    el('dlTitulo').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function guardar(ev) {
    ev.preventDefault();
    const body = {
      dni: el('dl_dni').value, nombre: el('dl_nombre').value, direccion: el('dl_direccion').value, telefono: el('dl_telefono').value,
      potes_medio: el('dl_medio').value, potes_kilo: el('dl_kilo').value, fecha_entrega: el('dl_fecha').value, observaciones: el('dl_obs').value,
    };
    if (el('dl_ajuste_tipo').value) {
      Object.assign(body, { ajuste_tipo: el('dl_ajuste_tipo').value, ajuste_monto: el('dl_ajuste_monto').value, ajuste_motivo: el('dl_ajuste_motivo').value });
    }
    const era = editando;
    try {
      const p = await d.api(era ? '/delivery/pedidos/' + era.id : '/delivery/pedidos', { method: era ? 'PUT' : 'POST', body: JSON.stringify(body) });
      mensaje(el('dlMsg'), 'ok', `${era ? 'Pedido corregido' : 'Pedido guardado'}: #${p.id} de ${p.nombre}, total ${d.pesos(p.total)}.`);
      const texto = el('dlMsg').innerHTML;
      salirDeEdicion(); limpiarFormulario(); recalcular();
      el('dlMsg').innerHTML = texto;
      cargarLista();
    } catch (e) {
      mensaje(el('dlMsg'), 'error', erroresDe(e));
    }
  }

  // ---- Listado ----

  const textoAjuste = p => (p.ajuste_tipo
    ? `${p.ajuste_tipo === 'descuento' ? 'Descuento −' : 'Cargo +'}${d.pesos(p.ajuste_monto)} (${p.ajuste_motivo})` : '—');
  const textoPago = p => {
    const partes = [];
    if (p.pago_efectivo > 0) partes.push('Contado ' + d.pesos(p.pago_efectivo));
    if (p.pago_transferencia > 0) partes.push('Transf. ' + d.pesos(p.pago_transferencia));
    return partes.join(' · ') || 'Sin cargo';
  };
  const ESTADOS = { recibido: 'Recibido', entregado: 'Entregado', cobrado: 'Cobrado' };

  async function cambiarEstado(p, sel) {
    const body = { estado: sel.value };
    if (sel.value === 'cobrado') {
      const pago = await pedirCobro({
        titulo: `Registrar cobro del pedido de delivery #${p.id}`,
        detalle: `${p.nombre} · Total a cobrar: ${d.pesos(p.total)}`,
        total: p.total, confirmar: 'Confirmar cobro',
      });
      if (!pago) { sel.value = p.estado; return; }   // canceló: no se cambia nada
      Object.assign(body, pago);
    }
    try { await d.api('/delivery/pedidos/' + p.id, { method: 'PATCH', body: JSON.stringify(body) }); }
    catch (e) { alert(erroresDe(e).join('\n')); }
    cargarLista();
  }

  async function corregirCobro(p) {
    const pago = await pedirCobro({
      titulo: `Corregir cobro del pedido de delivery #${p.id}`,
      detalle: `${p.nombre} · Total a cobrar: ${d.pesos(p.total)}`,
      total: p.total, confirmar: 'Guardar corrección', previo: { ef: Number(p.pago_efectivo), tr: Number(p.pago_transferencia) },
    });
    if (!pago) return;
    try { await d.api(`/delivery/pedidos/${p.id}/cobro`, { method: 'PATCH', body: JSON.stringify(pago) }); }
    catch (e) { alert(erroresDe(e).join('\n')); }
    cargarLista();
  }

  async function eliminar(p) {
    const motivo = await pedirMotivo({
      titulo: 'Eliminar pedido de delivery',
      detalle: `#${p.id} · ${p.nombre} · ${d.pesos(p.total)}. Dejará de contarse en el resumen de la caja.`,
    });
    if (!motivo) return;
    try {
      await d.api('/delivery/pedidos/' + p.id, { method: 'DELETE', body: JSON.stringify({ motivo }) });
      if (editando && editando.id === p.id) cancelarEdicion();
    } catch (e) { alert(erroresDe(e).join('\n')); }
    cargarLista();
  }

  function filaPedido(p) {
    const tr = document.createElement('tr');
    if (p.eliminado_en) tr.className = 'eliminado';
    tr.appendChild(tdl('Entrega', ddmmaa(p.fecha_entrega)));
    const cliente = tdl('Cliente', p.nombre, 'ancho-texto');
    if (p.observaciones) { const n = document.createElement('div'); n.className = 'nota'; n.textContent = p.observaciones; cliente.appendChild(n); }
    tr.appendChild(cliente);
    tr.appendChild(tdl('DNI', p.dni));
    tr.appendChild(tdl('Teléfono', p.telefono));
    tr.appendChild(tdl('Dirección', p.direccion, 'ancho-texto'));
    tr.appendChild(tdl('½ kilo', p.potes_medio, 'num'));
    tr.appendChild(tdl('1 kilo', p.potes_kilo, 'num'));
    tr.appendChild(tdl('Subtotal', d.pesos(p.subtotal), 'num'));
    tr.appendChild(tdl('Ajuste', textoAjuste(p), 'ancho-texto'));
    tr.appendChild(tdl('Total', d.pesos(p.total), 'num'));

    const estado = document.createElement('td'); estado.dataset.label = 'Estado';
    const sel = document.createElement('select');
    Object.entries(ESTADOS).forEach(([v, l]) => sel.add(new Option(l, v, false, v === p.estado)));
    sel.className = 'badge ' + p.estado;
    sel.disabled = p.estado === 'cobrado' || !!p.eliminado_en;   // cobrado es final: solo se corrige la forma de pago
    sel.setAttribute('aria-label', `Estado del pedido #${p.id}`);
    sel.addEventListener('change', () => cambiarEstado(p, sel));
    estado.appendChild(sel);
    if (p.estado === 'cobrado') {
      const n = document.createElement('div'); n.className = 'nota';
      n.textContent = textoPago(p) + (p.cobro_corregido_en ? ' (corregido ' + d.ddmm(p.cobro_corregido_en) + ')' : '');
      estado.appendChild(n);
    }
    tr.appendChild(estado);

    const acc = document.createElement('td'); acc.className = 'acciones-fila';
    if (p.eliminado_en) {
      acc.textContent = `Eliminado el ${d.ddmm(p.eliminado_en)}: ${p.motivo_eliminacion}`;
      acc.classList.add('nota');
    } else {
      const boton = (texto, clase, fn) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = clase; b.textContent = texto;
        b.addEventListener('click', fn); return b;
      };
      if (p.estado !== 'cobrado') acc.appendChild(boton('Editar', 'secundario', () => editar(p)));
      if (p.estado === 'cobrado' && p.total > 0) acc.appendChild(boton('Corregir cobro', 'secundario', () => corregirCobro(p)));
      acc.appendChild(boton('Eliminar', 'peligro', () => eliminar(p)));
    }
    tr.appendChild(acc);
    return tr;
  }

  async function cargarLista() {
    const params = new URLSearchParams();
    new FormData(el('dlFiltros')).forEach((v, k) => { if (String(v).trim()) params.set(k, v); });
    const msg = el('dlFiltrosMsg'); msg.innerHTML = '';
    let filas;
    try { filas = await d.api('/delivery/pedidos' + (params.toString() ? '?' + params : '')); }
    catch (e) { mensaje(msg, 'error', erroresDe(e)); return; }
    const tb = el('dlPedidos'); tb.innerHTML = '';
    el('dlVacio').hidden = filas.length > 0;
    // El resumen cuenta solo los pedidos activos; los eliminados se informan aparte.
    const activos = filas.filter(p => !p.eliminado_en);
    const potes = activos.reduce((s, p) => s + p.potes_medio + p.potes_kilo, 0);
    const total = activos.reduce((s, p) => s + D.aCentavos(p.total), 0);
    const eliminados = filas.length - activos.length;
    el('dlResumen').textContent = `${activos.length} pedido(s) · ${potes} pote(s) · ${centavosAPesos(total)}` +
      (eliminados ? ` · ${eliminados} eliminado(s) (no incluidos en los totales)` : '');
    filas.forEach(p => tb.appendChild(filaPedido(p)));
  }

  // ---- Arranque ----

  async function mostrar() {
    try { await cargarPrecios(); } catch (e) { mensaje(el('dlMsg'), 'error', erroresDe(e)); }
    cargarLista();
  }

  function iniciar(dependencias) {
    d = dependencias;
    el('dl_fecha').value = fechaLocal();
    el('dlForm').addEventListener('submit', guardar);
    el('dlForm').addEventListener('input', recalcular);
    el('dlForm').addEventListener('change', recalcular);
    el('dl_dni').addEventListener('input', autocompletar);
    el('dlCancelar').addEventListener('click', cancelarEdicion);
    el('dlFiltros').addEventListener('input', () => { clearTimeout(temporizador); temporizador = setTimeout(cargarLista, 250); });
    el('dlFiltros').addEventListener('submit', e => e.preventDefault());
    el('dlLimpiar').addEventListener('click', () => { el('dlFiltros').reset(); cargarLista(); });
    recalcular();
  }

  return { iniciar, mostrar };
})();
