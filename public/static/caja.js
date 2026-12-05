// Pestaña "Caja" del panel (spec 9.6). Cierre diario, gastos generales y resumen. Los totales en vivo son solo una vista previa
// (CajaCalculo); quien valida y guarda es el servidor, y sus mensajes de error se muestran tal cual.
window.Caja = (function () {
  const C = window.CajaCalculo;
  let d = null;            // dependencias del panel: { api, $, pesos, ddmm, irAConfiguracion }
  let puntos = [];         // puntos de venta
  let precios = [];        // historial de precios del bowl (en pesos), del más reciente al más antiguo
  let editando = null;     // cierre que se está corrigiendo (null = alta)
  let categorias = [];     // categorías de gasto general
  let editandoGasto = null; // gasto que se está corrigiendo (null = alta)
  let temporizador, temporizadorGastos;

  const el = id => document.getElementById(id);
  const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const diaSemana = iso => DIAS[new Date(iso + 'T12:00:00').getDay()];
  const ddmmaa = iso => iso.split('-').reverse().join('/');
  const fechaLocal = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  };
  const centavosAPesos = c => d.pesos(c / 100);
  const pesosConSigno = n => (n < 0 ? '-' : '') + d.pesos(Math.abs(n));  // -$500,00 en lugar de $-500,00

  const { mensaje, erroresDe, pedirMotivo } = window.PanelComun;  // comunes a las pestañas del panel (panel-comun.js)

  // ---- Formulario de cierre ----
  const tipo = () => document.querySelector('input[name="c_tipo"]:checked').value;
  const num = id => { const v = el(id).value.trim(); return v === '' ? null : Number(v); };
  const monto = id => C.aCentavos(num(id) ?? 0);
  const oCero = id => C.vacioEsCero(el(id).value, el(id).validity.badInput);

  function setTipo(t) {
    document.querySelectorAll('input[name="c_tipo"]').forEach(r => { r.checked = r.value === t; });
  }

  /** Precio del bowl que usará el cierre: el que ya tenía (si se corrige sin cambiar la fecha) o el vigente en la fecha. */
  function precioActual() {
    const fecha = el('c_fecha').value;
    if (editando && editando.tipo === 'trabajado' && editando.precio_bowl_efectivo != null && editando.fecha === fecha) {
      return { precioEfectivo: C.aCentavos(editando.precio_bowl_efectivo), precioTransferencia: C.aCentavos(editando.precio_bowl_transferencia) };
    }
    const v = C.precioVigente(precios.map(p => ({
      vigente_desde: p.vigente_desde, precio_efectivo: C.aCentavos(p.precio_efectivo), precio_transferencia: C.aCentavos(p.precio_transferencia),
    })), fecha);
    return v ? { precioEfectivo: v.precio_efectivo, precioTransferencia: v.precio_transferencia } : null;
  }

  const CLAVES = ['k_precios', 'k_ventas_ef', 'k_ventas_tr', 'k_ventas', 'k_esperado', 'k_dif', 'k_utilidad', 'k_devolucion', 'k_utilidad_relativa'];
  function limpiarCalculo() { CLAVES.forEach(k => { el(k).textContent = '—'; }); el('k_dif').className = 'grande'; }

  /** La devolución se muestra en el punto que la admite; si quedó cargada y se cambió de punto, sigue visible para borrarla. */
  function mostrarDevolucion() {
    const pv = puntos.find(p => String(p.id) === el('c_pv').value);
    const admite = !!(pv && pv.admite_devolucion);
    const cargada = (num('c_devolucion') ?? 0) !== 0;
    el('c_devolucion_box').hidden = !(admite || cargada);
    const aviso = el('c_devolucion_aviso');
    aviso.hidden = admite || !cargada;
    aviso.textContent = aviso.hidden ? '' : 'Este punto de venta no admite devolución de mercadería: borrá el monto para guardar.';
    const hay = (num('c_devolucion') ?? 0) > 0;
    document.querySelectorAll('.k_con_dev').forEach(x => { x.hidden = !hay; });
    el('k_utilidad_titulo').textContent = hay ? 'Utilidad antes de devoluciones' : 'Utilidad del día';
  }

  function recalcular() {
    mostrarDevolucion();
    const aviso = el('cierreSinPrecios');
    document.querySelectorAll('#c_tipo label').forEach(l => l.classList.toggle('activo', l.querySelector('input').checked));
    const t = tipo();
    el('c_trabajado').hidden = t !== 'trabajado';
    el('c_motivo_box').hidden = t === 'trabajado';
    el('c_motivo_label').textContent = t === 'no_trabajado' ? 'Motivo (obligatorio)' : 'Motivo (opcional)';
    if (t !== 'trabajado') { aviso.hidden = true; return; }

    const p = precioActual();
    if (!p) {
      limpiarCalculo();
      el('c_nota_dif_box').hidden = true;
      aviso.hidden = false; aviso.textContent = '';
      aviso.append(`No hay un precio del bowl cargado para el ${el('c_fecha').value ? ddmmaa(el('c_fecha').value) : 'día elegido'}. Cargalo en `);
      const a = document.createElement('a'); a.href = '#'; a.textContent = 'Configuración';
      a.addEventListener('click', ev => { ev.preventDefault(); d.irAConfiguracion(); });
      aviso.append(a, ' (con la fecha desde la que rige) antes de guardar un día trabajado.');
      return;
    }
    aviso.hidden = true;

    const bE = num('c_bowls_ef') ?? 0, bT = num('c_bowls_tr') ?? 0;
    const contadoIngresado = num('c_contado') !== null;
    const r = C.calcularCierre({
      fondoInicial: monto('c_fondo'), bowlsEfectivo: bE, bowlsTransferencia: bT, precioEfectivo: p.precioEfectivo,
      precioTransferencia: p.precioTransferencia, gastos: monto('c_gastos'), efectivoContado: monto('c_contado'),
      devolucion: monto('c_devolucion'), devolucionMedio: el('c_devolucion_medio').value,
    });
    el('k_precios').textContent = `${centavosAPesos(p.precioEfectivo)} efectivo · ${centavosAPesos(p.precioTransferencia)} transf.`;
    el('k_ventas_ef').textContent = centavosAPesos(r.ingresosEfectivo);
    el('k_ventas_tr').textContent = centavosAPesos(r.ingresosTransferencia);
    el('k_ventas').textContent = centavosAPesos(r.ventas);
    el('k_esperado').textContent = centavosAPesos(r.efectivoEsperado);
    el('k_utilidad').textContent = centavosAPesos(r.utilidad);
    el('k_devolucion').textContent = centavosAPesos(r.utilidadRelativa - r.utilidad);
    el('k_utilidad_relativa').textContent = centavosAPesos(r.utilidadRelativa);
    if (contadoIngresado) {
      el('k_dif').textContent = r.diferencia === 0 ? '$0,00 · coincide'
        : (r.diferencia < 0 ? 'Faltan ' : 'Sobran ') + centavosAPesos(Math.abs(r.diferencia));
      el('k_dif').className = 'grande ' + C.claseDiferencia(r.diferencia);
    } else { el('k_dif').textContent = '—'; el('k_dif').className = 'grande'; }
    el('c_nota_dif_box').hidden = !(contadoIngresado && r.diferencia !== 0);
  }

  function limpiarDatos() {
    ['c_fondo', 'c_bowls_ef', 'c_bowls_tr', 'c_gastos', 'c_contado', 'c_nota_gastos', 'c_nota_dif', 'c_motivo', 'c_devolucion', 'c_devolucion_medio', 'c_devolucion_motivo'].forEach(i => { el(i).value = ''; });
  }

  function salirDeCorreccion() {
    editando = null;
    el('cierreTitulo').textContent = 'Cargar cierre del día';
    el('cierreGuardar').textContent = 'Guardar cierre';
    el('cierreCancelar').hidden = true;
  }

  function cancelarCorreccion() {
    salirDeCorreccion(); limpiarDatos(); setTipo('trabajado');
    el('cierreMsg').innerHTML = '';
    recalcular();
  }

  function corregir(c) {
    editando = c;
    el('cierreMsg').innerHTML = '';
    el('cierreTitulo').textContent = `Corregir cierre del ${ddmmaa(c.fecha)} · ${c.punto_venta}`;
    el('cierreGuardar').textContent = 'Guardar corrección';
    el('cierreCancelar').hidden = false;
    limpiarDatos();
    el('c_pv').value = c.punto_venta_id;
    el('c_fecha').value = c.fecha;
    setTipo(c.tipo);
    if (c.tipo === 'trabajado') {
      el('c_fondo').value = c.fondo_inicial; el('c_bowls_ef').value = c.bowls_efectivo; el('c_bowls_tr').value = c.bowls_transferencia;
      el('c_gastos').value = c.gastos; el('c_contado').value = c.efectivo_contado;
      el('c_nota_gastos').value = c.nota_gastos; el('c_nota_dif').value = c.nota_diferencia;
      if (c.devolucion > 0) {
        el('c_devolucion').value = c.devolucion; el('c_devolucion_medio').value = c.devolucion_medio; el('c_devolucion_motivo').value = c.devolucion_motivo;
      }
    } else el('c_motivo').value = c.motivo;
    recalcular();
    el('cierreTitulo').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function guardar(ev) {
    ev.preventDefault();
    const t = tipo();
    const body = { punto_venta_id: el('c_pv').value, fecha: el('c_fecha').value, tipo: t };
    if (t === 'trabajado') {
      Object.assign(body, {
        fondo_inicial: oCero('c_fondo'), bowls_efectivo: oCero('c_bowls_ef'), bowls_transferencia: oCero('c_bowls_tr'),
        gastos: oCero('c_gastos'), nota_gastos: el('c_nota_gastos').value, efectivo_contado: el('c_contado').value,
        nota_diferencia: el('c_nota_dif_box').hidden ? '' : el('c_nota_dif').value,
      });
    } else body.motivo = el('c_motivo').value;
    // Se manda aunque no corresponda: el servidor la rechaza y explica que hay que borrarla (no se pierde en silencio).
    if ((num('c_devolucion') ?? 0) !== 0) {
      Object.assign(body, { devolucion: el('c_devolucion').value, devolucion_medio: el('c_devolucion_medio').value, devolucion_motivo: el('c_devolucion_motivo').value });
    }

    const era = editando;
    const btn = el('cierreGuardar');
    btn.disabled = true;
    try {
      const c = await d.api(era ? '/caja/cierres/' + era.id : '/caja/cierres', { method: era ? 'PUT' : 'POST', body: JSON.stringify(body) });
      salirDeCorreccion(); limpiarDatos(); setTipo('trabajado'); recalcular();
      const resumen = c.tipo === 'trabajado'
        ? `: ventas ${d.pesos(c.ventas)}, esperado ${d.pesos(c.efectivo_esperado)}, diferencia ${pesosConSigno(c.diferencia)}.` : '.';
      mensaje(el('cierreMsg'), 'ok', `${era ? 'Cierre corregido' : 'Cierre guardado'} (${c.punto_venta}, ${ddmmaa(c.fecha)})${resumen}`);
      cargarLista();
    } catch (e) {
      mensaje(el('cierreMsg'), 'error', erroresDe(e));
    } finally { btn.disabled = false; }
  }

  // ---- Listado ----
  function tdl(etiqueta, texto, clase) {
    const c = document.createElement('td');
    c.dataset.label = etiqueta; c.textContent = texto;
    if (clase) c.className = clase;
    return c;
  }
  const textoDia = c => c.tipo === 'trabajado' ? 'Trabajó'
    : c.tipo === 'no_trabajado' ? 'No trabajó: ' + c.motivo
      : 'Fin de temporada' + (c.motivo && c.motivo !== 'Fin de temporada' ? ': ' + c.motivo : '');

  function filaCierre(c) {
    const tr = document.createElement('tr');
    if (c.eliminado_en) tr.className = 'eliminado';
    tr.appendChild(tdl('Fecha', `${diaSemana(c.fecha)} ${c.fecha.slice(8)}/${c.fecha.slice(5, 7)}/${c.fecha.slice(2, 4)}`));
    tr.appendChild(tdl('Punto de venta', c.punto_venta));
    const dia = tdl('Día', textoDia(c), 'ancho-texto');
    if (c.corregido_en) { const n = document.createElement('div'); n.className = 'nota'; n.textContent = 'Corregido el ' + d.ddmm(c.corregido_en); dia.appendChild(n); }
    tr.appendChild(dia);
    if (c.tipo === 'trabajado') {
      tr.appendChild(tdl('Bowls (efectivo + transf.)', `${c.bowls_efectivo} + ${c.bowls_transferencia}`, 'num'));
      tr.appendChild(tdl('Ventas', d.pesos(c.ventas), 'num'));
      const gas = tdl('Gastos', d.pesos(c.gastos), 'num');
      if (c.nota_gastos) { const n = document.createElement('div'); n.className = 'nota'; n.textContent = c.nota_gastos; gas.appendChild(n); gas.classList.add('ancho-texto'); }
      tr.appendChild(gas);
      tr.appendChild(tdl('Esperado', d.pesos(c.efectivo_esperado), 'num'));
      tr.appendChild(tdl('Contado', d.pesos(c.efectivo_contado), 'num'));
      const dif = tdl('Diferencia', pesosConSigno(c.diferencia), 'num ' + C.claseDiferencia(C.aCentavos(c.diferencia)));
      if (c.nota_diferencia) { const n = document.createElement('div'); n.className = 'nota'; n.textContent = c.nota_diferencia; dif.appendChild(n); dif.classList.add('ancho-texto'); }
      tr.appendChild(dif);
      const dev = tdl('Devolución', c.devolucion > 0 ? d.pesos(c.devolucion) : '—', 'num' + (c.devolucion > 0 ? ' ancho-texto' : ' vacio-celda'));
      const ut = tdl('Utilidad', d.pesos(c.utilidad_relativa), 'num');
      if (c.devolucion > 0) {
        const n = document.createElement('div'); n.className = 'nota';
        n.textContent = `${c.devolucion_medio === 'efectivo' ? 'En efectivo' : 'Por transferencia'}: ${c.devolucion_motivo}`; dev.appendChild(n);
        const a = document.createElement('div'); a.className = 'nota'; a.textContent = `Antes de devol.: ${d.pesos(c.utilidad_antes_devoluciones)}`; ut.appendChild(a);
      }
      tr.append(dev, ut);
    } else {
      for (let i = 0; i < 8; i++) tr.appendChild(tdl('', '—', 'num vacio-celda'));
    }
    const acc = document.createElement('td');
    acc.className = 'acciones-fila';
    if (c.eliminado_en) {
      acc.textContent = `Eliminado el ${d.ddmm(c.eliminado_en)}: ${c.motivo_eliminacion}`;
      acc.classList.add('nota');
    } else {
      const bc = document.createElement('button'); bc.type = 'button'; bc.className = 'secundario'; bc.textContent = 'Corregir';
      bc.addEventListener('click', () => corregir(c));
      const be = document.createElement('button'); be.type = 'button'; be.className = 'peligro'; be.textContent = 'Eliminar';
      be.addEventListener('click', () => eliminar(c));
      acc.append(bc, be);
    }
    tr.appendChild(acc);
    return tr;
  }

  async function eliminar(c) {
    const motivo = await pedirMotivo({
      titulo: 'Eliminar cierre',
      detalle: `${c.punto_venta} · ${ddmmaa(c.fecha)}. Dejará de contarse en los resúmenes y la fecha quedará libre para cargarlo de nuevo.`,
    });
    if (!motivo) return;
    try {
      await d.api('/caja/cierres/' + c.id, { method: 'DELETE', body: JSON.stringify({ motivo }) });
      if (editando && editando.id === c.id) cancelarCorreccion();
      cargarLista();
    } catch (e) { alert(erroresDe(e).join('\n')); cargarLista(); }
  }

  async function cargarLista() {
    const params = new URLSearchParams();
    new FormData(el('cierresFiltros')).forEach((v, k) => { if (String(v).trim()) params.set(k, v); });
    const msg = el('cierresFiltrosMsg'); msg.innerHTML = '';
    let filas;
    try { filas = await d.api('/caja/cierres' + (params.toString() ? '?' + params : '')); }
    catch (e) { mensaje(msg, 'error', erroresDe(e)); return; }
    const tb = el('cierres'); tb.innerHTML = '';
    el('cierresVacio').hidden = filas.length > 0;
    filas.forEach(c => tb.appendChild(filaCierre(c)));
  }

  // ---- Gastos generales ----
  const textoTipo = t => (t === 'stock' ? 'Compra de stock' : 'Gasto corriente');

  function salirDeCorreccionGasto() {
    editandoGasto = null;
    el('gastoTitulo').textContent = 'Cargar gasto general';
    el('gastoGuardar').textContent = 'Guardar gasto';
    el('gastoCancelar').hidden = true;
  }

  function limpiarGasto() { ['g_monto', 'g_nota'].forEach(i => { el(i).value = ''; }); }

  function cancelarCorreccionGasto() {
    salirDeCorreccionGasto(); limpiarGasto();
    el('g_fecha').value = fechaLocal();
    el('gastoMsg').innerHTML = '';
  }

  function corregirGasto(g) {
    editandoGasto = g;
    el('gastoMsg').innerHTML = '';
    el('gastoTitulo').textContent = `Corregir gasto del ${ddmmaa(g.fecha)} · ${g.categoria}`;
    el('gastoGuardar').textContent = 'Guardar corrección';
    el('gastoCancelar').hidden = false;
    el('g_fecha').value = g.fecha; el('g_categoria').value = g.categoria_id;
    el('g_monto').value = g.monto; el('g_nota').value = g.nota;
    el('gastoTitulo').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function guardarGasto(ev) {
    ev.preventDefault();
    const body = { fecha: el('g_fecha').value, categoria_id: el('g_categoria').value, monto: el('g_monto').value, nota: el('g_nota').value };
    const era = editandoGasto;
    const btn = el('gastoGuardar');
    btn.disabled = true;
    try {
      const g = await d.api(era ? '/caja/gastos/' + era.id : '/caja/gastos', { method: era ? 'PUT' : 'POST', body: JSON.stringify(body) });
      salirDeCorreccionGasto(); limpiarGasto();
      mensaje(el('gastoMsg'), 'ok', `${era ? 'Gasto corregido' : 'Gasto guardado'}: ${d.pesos(g.monto)} en ${g.categoria} (${ddmmaa(g.fecha)}).`);
      cargarGastos();
    } catch (e) {
      mensaje(el('gastoMsg'), 'error', erroresDe(e));
    } finally { btn.disabled = false; }
  }

  async function eliminarGasto(g) {
    const motivo = await pedirMotivo({
      titulo: 'Eliminar gasto',
      detalle: `${g.categoria} · ${d.pesos(g.monto)} · ${ddmmaa(g.fecha)}. Dejará de contarse en los resúmenes.`,
    });
    if (!motivo) return;
    try {
      await d.api('/caja/gastos/' + g.id, { method: 'DELETE', body: JSON.stringify({ motivo }) });
      if (editandoGasto && editandoGasto.id === g.id) cancelarCorreccionGasto();
      cargarGastos();
    } catch (e) { alert(erroresDe(e).join('\n')); cargarGastos(); }
  }

  function filaGasto(g) {
    const tr = document.createElement('tr');
    if (g.eliminado_en) tr.className = 'eliminado';
    tr.appendChild(tdl('Fecha', `${diaSemana(g.fecha)} ${g.fecha.slice(8)}/${g.fecha.slice(5, 7)}/${g.fecha.slice(2, 4)}`));
    const cat = tdl('Categoría', g.categoria, 'ancho-texto');
    if (g.corregido_en) { const n = document.createElement('div'); n.className = 'nota'; n.textContent = 'Corregido el ' + d.ddmm(g.corregido_en); cat.appendChild(n); }
    tr.appendChild(cat);
    tr.appendChild(tdl('Tipo', textoTipo(g.tipo)));
    tr.appendChild(tdl('Monto', d.pesos(g.monto), 'num'));
    tr.appendChild(tdl('Detalle', g.nota || '—', 'ancho-texto'));
    const acc = document.createElement('td');
    acc.className = 'acciones-fila';
    if (g.eliminado_en) {
      acc.textContent = `Eliminado el ${d.ddmm(g.eliminado_en)}: ${g.motivo_eliminacion}`;
      acc.classList.add('nota');
    } else {
      const bc = document.createElement('button'); bc.type = 'button'; bc.className = 'secundario'; bc.textContent = 'Corregir';
      bc.addEventListener('click', () => corregirGasto(g));
      const be = document.createElement('button'); be.type = 'button'; be.className = 'peligro'; be.textContent = 'Eliminar';
      be.addEventListener('click', () => eliminarGasto(g));
      acc.append(bc, be);
    }
    tr.appendChild(acc);
    return tr;
  }

  async function cargarGastos() {
    const params = new URLSearchParams();
    new FormData(el('gastosFiltros')).forEach((v, k) => { if (String(v).trim()) params.set(k, v); });
    const msg = el('gastosFiltrosMsg'); msg.innerHTML = '';
    let filas;
    try { filas = await d.api('/caja/gastos' + (params.toString() ? '?' + params : '')); }
    catch (e) { mensaje(msg, 'error', erroresDe(e)); return; }
    const tb = el('gastos'); tb.innerHTML = '';
    el('gastosVacio').hidden = filas.length > 0;
    filas.forEach(g => tb.appendChild(filaGasto(g)));
    const t = C.resumirGastos(filas);
    el('gastosTotales').textContent = filas.length === 0 ? '' :
      `${t.cantidad} gasto(s) · Total ${centavosAPesos(t.total)} (compras de stock ${centavosAPesos(t.stock)} · gastos corrientes ${centavosAPesos(t.corrientes)})`
      + (t.eliminados ? ` · ${t.eliminados} eliminado(s) no incluido(s) en los totales` : '');
  }

  // ---- Resumen ----
  const AGRUPA_TITULO = { dia: 'Día por día', semana: 'Semana por semana', mes: 'Mes por mes' };

  function celda(texto, clase) { const x = document.createElement('td'); x.textContent = texto; if (clase) x.className = clase; return x; }

  function filaCuenta(dl, etiqueta, valor, { clase, fuerte, sub, detalle } = {}) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = etiqueta;
    if (detalle) { const h = document.createElement('span'); h.className = 'hint'; h.textContent = ' ' + detalle; dt.appendChild(h); }
    dd.textContent = valor;
    if (fuerte) { dt.classList.add('fuerte'); dd.classList.add('fuerte', 'grande'); }
    if (sub) { dt.classList.add('sub'); dd.classList.add('sub'); }
    if (clase) dd.classList.add(clase);
    dl.append(dt, dd);
  }
  const claseResultado = n => (n < 0 ? 'dif-falta' : n > 0 ? 'dif-ok' : '');

  function pintarDestacados(p) {
    const box = el('r_destacados'); box.innerHTML = '';
    [['Ventas totales', p.ventas_totales, ''], ['Utilidad relativa', p.utilidad_relativa, claseResultado(p.utilidad_relativa)],
      ['Resultado del período', p.resultado, claseResultado(p.resultado)]].forEach(([titulo, valor, clase]) => {
      const s = document.createElement('div'); s.className = 'stat';
      const v = document.createElement('div'); v.className = 'v ' + clase; v.textContent = pesosConSigno(valor);
      const l = document.createElement('div'); l.className = 'l'; l.textContent = titulo;
      s.append(v, l); box.appendChild(s);
    });
  }

  function pintarCuenta(p) {
    const dl = el('r_cuenta'); dl.innerHTML = '';
    const m = p.mayorista, mi = p.minorista, g = p.gastos_generales, dv = p.delivery;
    filaCuenta(dl, 'Ventas mayoristas', d.pesos(m.total), { detalle: `${m.pedidos} pedido(s): ${d.pesos(m.efectivo)} efectivo · ${d.pesos(m.transferencia)} transf.` });
    filaCuenta(dl, 'Ventas minoristas', d.pesos(mi.ventas_total), { detalle: `${mi.bowls_efectivo + mi.bowls_transferencia} bowls: ${mi.bowls_efectivo} en efectivo · ${mi.bowls_transferencia} por transf.` });
    filaCuenta(dl, 'Ventas de delivery', d.pesos(dv.total), {
      detalle: `${dv.pedidos} pedido(s): ${d.pesos(dv.efectivo)} efectivo · ${d.pesos(dv.transferencia)} transf.` +
        (dv.descuentos > 0 || dv.cargos > 0 ? ` · descuentos ${d.pesos(dv.descuentos)} · cargos ${d.pesos(dv.cargos)}` : ''),
    });
    filaCuenta(dl, 'Ventas totales', d.pesos(p.ventas_totales), { fuerte: true });
    filaCuenta(dl, '− Gastos de los puntos de venta', pesosConSigno(-p.gastos_puntos_venta));
    if (p.devoluciones > 0) {
      filaCuenta(dl, 'Utilidad antes de devoluciones', pesosConSigno(p.utilidad_antes_devoluciones), { fuerte: true });
      filaCuenta(dl, '+ Devoluciones de mercadería', d.pesos(p.devoluciones), { detalle: 'del socio de Chapadmalal; no son ventas' });
    }
    filaCuenta(dl, 'Utilidad relativa', pesosConSigno(p.utilidad_relativa), { fuerte: true, clase: claseResultado(p.utilidad_relativa), detalle: 'sin gastos generales' });
    filaCuenta(dl, '− Gastos generales', pesosConSigno(-g.total), { detalle: g.total ? `compras de stock ${d.pesos(g.stock)} · gastos corrientes ${d.pesos(g.corrientes)}` : '' });
    g.por_categoria.forEach(c => filaCuenta(dl, c.categoria + (c.tipo === 'stock' ? ' (stock)' : ''), d.pesos(c.monto), { sub: true }));
    filaCuenta(dl, 'Resultado del período', pesosConSigno(p.resultado), { fuerte: true, clase: claseResultado(p.resultado) });
    el('r_aviso_stock').hidden = !(g.stock > 0);
  }

  function pintarPeriodos(res, agrupar) {
    const card = el('r_periodos_card');
    card.hidden = agrupar === 'total';
    if (agrupar === 'total') return;
    el('r_periodos_titulo').textContent = AGRUPA_TITULO[agrupar];
    const tb = el('r_periodos'); tb.innerHTML = '';
    res.periodos.forEach(p => {
      const tr = document.createElement('tr');
      const vacio = p.ventas_totales === 0 && p.gastos_puntos_venta === 0 && p.gastos_generales.total === 0;
      if (vacio) tr.className = 'sin-mov';
      const eti = tdl('Período', C.etiquetaPeriodo(p, agrupar));
      if (vacio) { const s = document.createElement('span'); s.className = 'solo-celular nota'; s.textContent = ' · sin movimientos'; eti.appendChild(s); }
      tr.appendChild(eti);
      const num = (et, v, extra) => tdl(et, vacio ? '—' : pesosConSigno(v), 'num' + (vacio ? ' vacio-celda' : '') + (extra ? ' ' + extra : ''));
      tr.append(num('Ventas totales', p.ventas_totales), num('Gastos puntos de venta', p.gastos_puntos_venta), num('Devoluciones', p.devoluciones), num('Utilidad relativa', p.utilidad_relativa),
        num('Gastos generales', p.gastos_generales.total), num('Resultado', p.resultado, claseResultado(p.resultado)));
      tb.appendChild(tr);
    });
  }

  /** Por unidad de negocio: ventas, gastos propios y utilidad relativa. Solo el minorista tiene gastos propios y devoluciones; la suma
   *  de las tres utilidades es la utilidad relativa total. */
  function pintarUnidades(p) {
    const tb = el('r_unidades'); tb.innerHTML = '';
    const unidades = [
      ['Mayorista', p.mayorista.total, 0, 0],
      ['Minorista (puntos de venta)', p.minorista.ventas_total, p.minorista.gastos, p.minorista.devoluciones],
      ['Delivery', p.delivery.total, 0, 0],
    ];
    unidades.forEach(([nombre, ventas, gastos, devoluciones]) => {
      const tr = document.createElement('tr');
      tr.append(tdl('Unidad', nombre), tdl('Ventas', d.pesos(ventas), 'num'), tdl('Gastos propios', d.pesos(gastos), 'num'),
        tdl('Devoluciones', d.pesos(devoluciones), 'num'), tdl('Utilidad relativa', pesosConSigno(ventas - gastos + devoluciones), 'num'));
      tb.appendChild(tr);
    });
    const tot = document.createElement('tr');
    tot.style.fontWeight = '700';
    tot.append(tdl('Unidad', 'Total'), tdl('Ventas', d.pesos(p.ventas_totales), 'num'), tdl('Gastos propios', d.pesos(p.gastos_puntos_venta), 'num'),
      tdl('Devoluciones', d.pesos(p.devoluciones), 'num'), tdl('Utilidad relativa', pesosConSigno(p.utilidad_relativa), 'num'));
    tb.appendChild(tot);
  }

  function pintarPuntos(p) {
    const tb = el('r_puntos'); tb.innerHTML = '';
    p.minorista.puntos.forEach(x => {
      const tr = document.createElement('tr');
      tr.append(tdl('Punto de venta', x.nombre), tdl('Bowls (ef. + transf.)', `${x.bowls_efectivo} + ${x.bowls_transferencia}`, 'num'),
        tdl('Ventas', d.pesos(x.ventas_total), 'num'), tdl('Gastos', d.pesos(x.gastos), 'num'),
        tdl('Utilidad antes de devol.', pesosConSigno(x.utilidad_antes_devoluciones), 'num'), tdl('Devoluciones', d.pesos(x.devoluciones), 'num'),
        tdl('Utilidad', pesosConSigno(x.utilidad_relativa), 'num'),
        tdl('Días trabajados', x.dias_trabajados, 'num'), tdl('Días no trabajados', x.dias_no_trabajados, 'num'),
        tdl('Diferencia de caja', pesosConSigno(x.diferencia_caja), 'num ' + C.claseDiferencia(C.aCentavos(x.diferencia_caja))));
      tb.appendChild(tr);
    });
  }

  function pintarAvisos(res) {
    const cont = el('r_avisos'); cont.innerHTML = '';
    if (!res.avisos.length) { const p = document.createElement('p'); p.className = 'vacio'; p.textContent = 'No hay días sin cierre en este rango.'; cont.appendChild(p); }
    res.avisos.forEach(a => {
      const bloque = document.createElement('div'); bloque.className = 'aviso-pv';
      const titulo = document.createElement('div');
      const b = document.createElement('strong'); b.textContent = a.nombre;
      titulo.append(b, `: ${a.dias_sin_cierre} día(s) sin cierre`);
      const chips = document.createElement('div');
      a.fechas.forEach(f => { const s = document.createElement('span'); s.className = 'chip'; s.textContent = C.diaCorto(f); chips.appendChild(s); });
      if (a.fechas.length > 8) {
        const det = document.createElement('details'); const sum = document.createElement('summary'); sum.textContent = 'Ver los días';
        det.append(sum, chips); bloque.append(titulo, det);
      } else bloque.append(titulo, chips);
      cont.appendChild(bloque);
    });
    const nt = el('r_no_trabajados'); nt.innerHTML = '';
    if (!res.no_trabajados.length) { const p = document.createElement('p'); p.className = 'vacio'; p.textContent = 'No hay días no trabajados en este rango.'; nt.appendChild(p); }
    res.no_trabajados.forEach(x => {
      const li = document.createElement('div'); li.className = 'linea';
      li.textContent = `${C.diaCorto(x.fecha)} · ${x.nombre} · ${x.tipo === 'fin_temporada' ? 'Fin de temporada' : 'No trabajó'}${x.motivo && x.motivo !== 'Fin de temporada' ? ': ' + x.motivo : ''}`;
      nt.appendChild(li);
    });
  }

  async function cargarResumen() {
    const msg = el('resumenMsg'); msg.innerHTML = '';
    const desde = el('r_desde').value, hasta = el('r_hasta').value, agrupar = el('r_agrupar').value;
    if (!desde || !hasta) { el('resumenResultado').hidden = true; mensaje(msg, 'error', 'Elegí las fechas "desde" y "hasta".'); return; }
    const url = a => `/caja/resumen?desde=${desde}&hasta=${hasta}&agrupar=${a}`;
    try {
      const [total, agrupado] = await Promise.all([d.api(url('total')), agrupar === 'total' ? null : d.api(url(agrupar))]);
      el('resumenResultado').hidden = false;
      const p = total.periodos[0];
      pintarDestacados(p); pintarCuenta(p); pintarUnidades(p); pintarPuntos(p); pintarAvisos(total);
      pintarPeriodos(agrupado, agrupar);
    } catch (e) {
      el('resumenResultado').hidden = true;
      mensaje(msg, 'error', erroresDe(e));
    }
  }

  function aplicarAtajo(nombre) {
    const r = C.rangoPreset(nombre, fechaLocal());
    el('r_desde').value = r.desde; el('r_hasta').value = r.hasta;
    cargarResumen();
  }

  // ---- Datos base y arranque ----
  function llenarSelect(select, opciones, primera) {
    const actual = select.value;
    select.innerHTML = '';
    if (primera) select.add(new Option(primera, ''));
    opciones.forEach(p => select.add(new Option(p.nombre, p.id)));
    if ([...select.options].some(o => o.value === actual)) select.value = actual;
  }

  async function cargarBase() {
    [puntos, precios, categorias] = await Promise.all([d.api('/puntos-venta'), d.api('/caja/precios'), d.api('/caja/categorias')]);
    llenarSelect(el('c_pv'), puntos.filter(p => p.activo));
    llenarSelect(el('cf_pv'), puntos, 'Todos los puntos');
    const conTipo = categorias.map(c => ({ id: c.id, nombre: c.tipo === 'stock' ? c.nombre + ' (stock)' : c.nombre }));
    llenarSelect(el('g_categoria'), conTipo);
    llenarSelect(el('gf_categoria'), conTipo, 'Todas las categorías');
    const hoy = fechaLocal();
    el('c_fecha').max = hoy; el('g_fecha').max = hoy;
    if (!el('c_fecha').value) el('c_fecha').value = hoy;
    if (!el('g_fecha').value) el('g_fecha').value = hoy;
  }

  function cambiarVista(vista) {
    document.querySelectorAll('#cajaVistas button').forEach(b => b.classList.toggle('activo', b.dataset.vista === vista));
    ['cierre', 'gastos', 'resumen'].forEach(v => { el('vista-' + v).hidden = v !== vista; });
    if (vista === 'gastos') cargarGastos();
    if (vista === 'resumen') { if (!el('r_desde').value) aplicarAtajo('mes'); else cargarResumen(); }
  }

  async function mostrar() {
    try { await cargarBase(); }
    catch (e) { mensaje(el('cierreMsg'), 'error', erroresDe(e)); return; }
    recalcular();
    cargarLista();
  }

  function iniciar(dependencias) {
    d = dependencias;
    el('c_fecha').value = fechaLocal();
    el('cierreForm').addEventListener('submit', guardar);
    el('cierreCancelar').addEventListener('click', cancelarCorreccion);
    el('cierreForm').addEventListener('input', () => { el('cierreMsg').innerHTML = ''; });
    el('cierreForm').addEventListener('input', recalcular);
    el('cierreForm').addEventListener('change', recalcular);
    document.querySelectorAll('#cajaVistas button').forEach(b => b.addEventListener('click', () => cambiarVista(b.dataset.vista)));
    el('cierresFiltros').addEventListener('input', () => { clearTimeout(temporizador); temporizador = setTimeout(cargarLista, 250); });
    el('cierresFiltros').addEventListener('submit', e => e.preventDefault());
    el('g_fecha').value = fechaLocal();
    el('gastoForm').addEventListener('submit', guardarGasto);
    el('gastoCancelar').addEventListener('click', cancelarCorreccionGasto);
    el('gastosFiltros').addEventListener('input', () => { clearTimeout(temporizadorGastos); temporizadorGastos = setTimeout(cargarGastos, 250); });
    el('gastosFiltros').addEventListener('submit', e => e.preventDefault());
    el('resumenForm').addEventListener('submit', e => e.preventDefault());
    el('resumenForm').addEventListener('change', cargarResumen);
    document.querySelectorAll('#r_atajos button').forEach(b => b.addEventListener('click', () => aplicarAtajo(b.dataset.preset)));
  }

  /** Abre una vista de la caja (cierre, gastos o resumen) cargando antes los datos base. */
  async function abrir(vista) {
    await mostrar();
    cambiarVista(vista);
  }

  return { iniciar, mostrar, abrir };
})();
