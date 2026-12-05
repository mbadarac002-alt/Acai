// Resúmenes de cada unidad del panel (Inicio y la parte de arriba de cada gestión). Todos comparten el período elegido
// (Hoy, Esta semana, Este mes) y salen del resumen de la caja, así que coinciden con el Resumen general.
// Las cifras las arma inicio-calculo.js; acá solo se piden los datos y se dibujan.
window.Inicio = (() => {
  const I = window.InicioCalculo, C = window.CajaCalculo;
  let d;                                  // dependencias del panel (api, pesos, ddmm, ir)
  let periodo = I.PERIODO_POR_DEFECTO;
  const destinos = [];                    // { tipo, id }: contenedores que se dibujan con el período elegido
  let secuencia = 0;                      // descarta respuestas viejas si se cambia de período rápido

  const fechaLocal = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  };
  const el = id => document.getElementById(id);
  const nodo = (tag, clase, texto) => { const e = document.createElement(tag); if (clase) e.className = clase; if (texto !== undefined) e.textContent = texto; return e; };
  const dato = (valor, etiqueta, clase = '') => { const s = nodo('div', 'stat'); s.append(nodo('div', 'v ' + clase, valor), nodo('div', 'l', etiqueta)); return s; };
  const claseSigno = n => (n < 0 ? 'dif-falta' : '');
  const pesosConSigno = n => (n < 0 ? '-' : '') + d.pesos(Math.abs(n));

  /** Botones de período + el rango de fechas elegido. */
  function selector() {
    const caja = nodo('div', 'periodo-selector');
    const botones = nodo('div', 'tabs');
    for (const p of I.PERIODOS) {
      const b = nodo('button', p.id === periodo ? 'activo' : '', p.nombre);
      b.type = 'button';
      b.addEventListener('click', () => { periodo = p.id; refrescar(); });
      botones.appendChild(b);
    }
    const r = C.rangoPreset(periodo, fechaLocal());
    const rango = r.desde === r.hasta ? d.ddmm(r.desde) : `${d.ddmm(r.desde)} al ${d.ddmm(r.hasta)}`;
    caja.append(botones, nodo('p', 'hint', 'Período: ' + rango));
    return caja;
  }

  function cuerpoPedidos(t) {
    const g = nodo('div', 'stats');
    g.append(dato(d.pesos(t.total), `Cobrado (${t.cobrados} pedido${t.cobrados === 1 ? '' : 's'})`),
      dato(d.pesos(t.efectivo), 'En efectivo'), dato(d.pesos(t.transferencia), 'Por transferencia'),
      dato(t.porEstado.recibido + t.porEstado.en_proceso + t.porEstado.entregado, 'Pedidos sin cobrar'));
    return g;
  }

  function cuerpoDelivery(t) {
    const g = nodo('div', 'stats');
    g.append(dato(d.pesos(t.total), `Cobrado (${t.cobrados} pedido${t.cobrados === 1 ? '' : 's'})`),
      dato(d.pesos(t.efectivo), 'En efectivo'), dato(d.pesos(t.transferencia), 'Por transferencia'),
      dato(d.pesos(t.descuentos), 'Descontado'), dato(d.pesos(t.cargos), 'Cargos'));
    return g;
  }

  function cuerpoCarros(t) {
    const caja = nodo('div');
    const g = nodo('div', 'stats');
    g.append(dato(d.pesos(t.ventas), 'Ventas'), dato(d.pesos(t.gastos), 'Gastos de los puntos de venta'),
      ...(t.devoluciones ? [dato(d.pesos(t.devoluciones), 'Devoluciones de mercadería')] : []),
      dato(pesosConSigno(t.utilidad), 'Utilidad', claseSigno(t.utilidad)),
      dato(t.diasSinCierre, t.diasSinCierre === 1 ? 'Día sin cierre' : 'Días sin cierre', t.diasSinCierre ? 'dif-falta' : ''));
    caja.appendChild(g);
    if (t.puntos.length) {
      caja.appendChild(nodo('p', 'hint', t.puntos.map(x => `${x.nombre}: ventas ${d.pesos(x.ventas)} · gastos ${d.pesos(x.gastos)} · utilidad ${pesosConSigno(x.utilidad)}`).join('  |  ')));
    }
    return caja;
  }

  const cuerpos = { pedidos: cuerpoPedidos, delivery: cuerpoDelivery, carros: cuerpoCarros };

  /** Dibuja el resumen de un tipo dentro de su contenedor. */
  function pintar(destino, datos) {
    const c = el(destino.id);
    if (!c) return;
    c.innerHTML = '';
    c.appendChild(selector());
    if (!datos) { c.appendChild(nodo('p', 'vacio', 'No se pudo cargar el resumen. Revisá la conexión e intentá de nuevo.')); return; }
    if (destino.tipo === 'inicio') {
      const grilla = nodo('div', 'inicio-grilla');
      [['pedidos', 'Pedidos', 'pedidos'], ['delivery', 'Delivery', 'delivery'], ['carros', 'Carros', 'carros']].forEach(([tipo, titulo, seccion]) => {
        const tarjeta = nodo('section', 'card');
        tarjeta.appendChild(nodo('h2', '', titulo));
        tarjeta.appendChild(cuerpos[tipo](datos[tipo]));
        const ir = nodo('button', 'secundario', 'Ir a ' + { pedidos: 'Gestión pedidos', delivery: 'Gestión delivery', carros: 'Gestión carros' }[tipo]);
        ir.type = 'button';
        ir.addEventListener('click', () => d.ir(seccion));
        tarjeta.appendChild(ir);
        grilla.appendChild(tarjeta);
      });
      c.appendChild(grilla);
      return;
    }
    c.appendChild(cuerpos[destino.tipo](datos[destino.tipo]));
  }

  /** Pide los datos del período a la caja (y la lista de pedidos) y vuelve a dibujar todos los resúmenes registrados. */
  async function refrescar() {
    const mia = ++secuencia;
    let datos = null;
    try {
      const r = C.rangoPreset(periodo, fechaLocal());
      const [res, pedidos] = await Promise.all([
        d.api(`/caja/resumen?desde=${r.desde}&hasta=${r.hasta}&agrupar=total`),
        d.api('/pedidos'),
      ]);
      const p = res.periodos[0];
      datos = { pedidos: I.tarjetaPedidos(p, pedidos), delivery: I.tarjetaDelivery(p), carros: I.tarjetaCarros(p, res) };
    } catch (e) { /* se muestra el aviso en cada resumen */ }
    if (mia !== secuencia) return;
    destinos.forEach(x => pintar(x, datos));
  }

  /** Registra un contenedor (id) que muestra el resumen de `tipo`: 'inicio', 'pedidos', 'delivery' o 'carros'. */
  function registrar(tipo, id) { destinos.push({ tipo, id }); }

  function iniciar(dependencias) { d = dependencias; }

  return { iniciar, registrar, refrescar };
})();
