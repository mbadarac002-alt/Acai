// Alta de pedidos mayoristas desde el panel (spec del menú, RP-5 a RP-7). Usa exactamente la misma operación del servidor
// que la página de los clientes (POST /api/pedidos): precio, descuento mensual, fecha de entrega y aviso al propietario
// son los mismos. Acá solo se arma el formulario y se muestra el resultado.
window.PedidoAlta = (() => {
  const { mensaje } = window.PanelComun;
  const el = id => document.getElementById(id);
  let d;               // dependencias del panel
  let clientes = [];   // para autocompletar por DNI

  const soloDigitos = v => String(v || '').replace(/\D/g, '');

  async function cargarClientes() {
    try { clientes = await d.api('/clientes'); } catch (e) { clientes = []; }
  }

  function autocompletar() {
    const dni = soloDigitos(el('pa_dni').value);
    const aviso = el('paConocido');
    const c = /^\d{7,9}$/.test(dni) ? clientes.find(x => x.dni === dni) : null;
    if (!c) { aviso.hidden = true; aviso.textContent = ''; return; }
    el('pa_nombre').value = c.nombre; el('pa_direccion').value = c.direccion; el('pa_telefono').value = c.telefono;
    aviso.textContent = `Cliente conocido: ${c.baldes_mes} balde(s) ya pedidos este mes (cuentan para el descuento).`;
    aviso.hidden = false;
  }

  /** Muestra el pedido que quedó registrado, con los mismos datos que ve el cliente en su confirmación. */
  function confirmacion(r) {
    const partes = [
      `Pedido #${r.pedido_id} cargado${r.cliente_nuevo ? ' (cliente nuevo)' : ''}: ${r.cantidad} balde(s) de ${r.cliente.nombre}.`,
      r.descuento_pct > 0 ? `Descuento ${r.descuento_pct}% (${r.baldes_acumulados} baldes acumulados en el mes): -${d.pesos(r.descuento_monto)}.` : 'Sin descuento.',
      `Total ${d.pesos(r.total)}. Entrega: ${d.ddmm(r.fecha_entrega)}.`,
    ];
    mensaje(el('paMsg'), 'ok', partes.join(' '));
  }

  async function guardar(e) {
    e.preventDefault();
    const msg = el('paMsg'); msg.innerHTML = '';
    const boton = el('paGuardar'); boton.disabled = true;
    const datos = {
      nombre: el('pa_nombre').value, dni: el('pa_dni').value, direccion: el('pa_direccion').value,
      telefono: el('pa_telefono').value, cantidad: Number(el('pa_cantidad').value), comentarios: el('pa_comentarios').value,
    };
    try {
      const r = await fetch('/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(datos) });
      const res = await r.json();
      if (!r.ok) throw res.errores || ['Error inesperado.'];
      cerrar();
      confirmacion(res);
      cargarClientes();
      d.alCrear();
    } catch (errs) {
      mensaje(msg, 'error', Array.isArray(errs) ? errs : ['No se pudo cargar el pedido. Revisá la conexión e intentá de nuevo.']);
    } finally { boton.disabled = false; }
  }

  /** El formulario está plegado: se abre con el botón "Cargar pedido" y se cierra al guardar o cancelar. */
  function abrir() {
    el('paMsg').innerHTML = '';
    el('paForm').hidden = false; el('paAbrir').hidden = true;
    el('pa_dni').focus();
  }
  function cerrar() {
    el('paForm').reset(); el('pa_cantidad').value = 1; el('paConocido').hidden = true;
    el('paForm').hidden = true; el('paAbrir').hidden = false;
  }

  function mostrar() { cargarClientes(); }

  function iniciar(dependencias) {
    d = dependencias;
    el('paForm').addEventListener('submit', guardar);
    el('paAbrir').addEventListener('click', abrir);
    el('paCancelar').addEventListener('click', () => { cerrar(); el('paMsg').innerHTML = ''; });
    el('pa_dni').addEventListener('input', autocompletar);
  }

  return { iniciar, mostrar };
})();
