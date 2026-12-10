// Herramientas de CARGA del asistente de la propietaria (plan de agentes, D2).
// Ninguna guarda: validan y calculan con el modo "simular" del servidor (mismas reglas que el panel) y crean una PROPUESTA.
// El dato recién se guarda cuando la propietaria toca Confirmar en la aplicación (ver confirmacion.js). El modelo no puede confirmar.

const { ahoraLocal } = require('../reglas');

/** Fecha y hora del negocio, para que el modelo no informe el vencimiento en UTC. */
const horaLocal = (iso) => { const a = ahoraLocal(new Date(iso)); return `${a.fecha} ${a.hora.slice(0, 5)}`; };

// Campos que acepta cada carga: todo lo demás que mande el modelo se descarta.
const CAMPOS = {
  cierre: ['punto_venta_id', 'fecha', 'tipo', 'motivo', 'fondo_inicial', 'bowls_efectivo', 'bowls_transferencia', 'gastos', 'nota_gastos', 'efectivo_contado', 'nota_diferencia', 'devolucion', 'devolucion_medio', 'devolucion_motivo'],
  gasto: ['fecha', 'monto', 'categoria_id', 'nota'],
  delivery: ['dni', 'nombre', 'direccion', 'telefono', 'potes_medio', 'potes_kilo', 'fecha_entrega', 'observaciones', 'ajuste_tipo', 'ajuste_monto', 'ajuste_motivo'],
};
// Lo que se muestra a la propietaria para que lo compare antes de confirmar.
const RESUMEN = {
  cierre: ['punto_venta', 'fecha', 'tipo', 'motivo', 'bowls_efectivo', 'bowls_transferencia', 'ingresos_efectivo', 'ingresos_transferencia', 'fondo_inicial', 'gastos', 'efectivo_esperado', 'efectivo_contado', 'diferencia', 'nota_diferencia', 'ventas', 'devolucion', 'devolucion_medio', 'devolucion_motivo', 'utilidad_antes_devoluciones', 'utilidad_relativa'],
  gasto: ['fecha', 'monto', 'categoria', 'tipo', 'nota'],
  delivery: ['nombre', 'dni', 'potes_medio', 'potes_kilo', 'subtotal', 'ajuste_tipo', 'ajuste_monto', 'ajuste_motivo', 'total', 'fecha_entrega', 'cliente_nuevo', 'observaciones'],
};

const elegir = (obj, campos) => Object.fromEntries(campos.filter(c => obj[c] !== undefined).map(c => [c, obj[c]]));
const num = (descripcion) => ({ type: ['number', 'string'], description: descripcion });
const fecha = (descripcion) => ({ type: 'string', description: `${descripcion} Formato AAAA-MM-DD.` });

function crearHerramientasCarga({ simularCierre, simularGasto, simularPedido, propuestas }) {
  const definiciones = [
    {
      name: 'proponer_cierre',
      description: 'Prepara (NO guarda) el cierre diario de un punto de venta, para que la propietaria lo confirme. Pedí los datos que falten antes de llamar; no inventes montos. En un día "trabajado" hacen falta bowls vendidos y el efectivo contado; si no coincide con el esperado, hace falta la nota de la diferencia. Chapadmalal puede traer una devolución de mercadería del socio (monto, medio de pago y motivo): no es una venta.',
      input_schema: { type: 'object', properties: {
        punto_venta_id: { type: 'integer', description: 'Id del punto de venta (ver la lista en las instrucciones).' },
        fecha: fecha('Día del cierre.'),
        tipo: { type: 'string', enum: ['trabajado', 'no_trabajado', 'fin_temporada'] },
        motivo: { type: 'string', description: 'Solo si no se trabajó (por ejemplo lluvia).' },
        fondo_inicial: num('Efectivo con el que se abrió la caja, en pesos.'),
        bowls_efectivo: { type: 'integer', description: 'Bowls vendidos en efectivo.' },
        bowls_transferencia: { type: 'integer', description: 'Bowls vendidos por transferencia.' },
        gastos: num('Gastos pagados desde la caja ese día, en pesos.'),
        nota_gastos: { type: 'string' },
        efectivo_contado: num('Efectivo contado al cerrar, en pesos.'),
        nota_diferencia: { type: 'string', description: 'Explicación si el efectivo contado no coincide con el esperado.' },
        devolucion: num('Solo Chapadmalal: devolución de mercadería que entregó el socio, en pesos. Omitir si no hubo.'),
        devolucion_medio: { type: 'string', enum: ['efectivo', 'transferencia'], description: 'Cómo entregó la devolución. En efectivo está incluida en el efectivo contado.' },
        devolucion_motivo: { type: 'string', description: 'Motivo de la devolución.' },
      }, required: ['punto_venta_id', 'fecha', 'tipo'] },
    },
    {
      name: 'proponer_gasto',
      description: 'Prepara (NO guarda) un gasto general para que la propietaria lo confirme. La fecha no puede ser futura.',
      input_schema: { type: 'object', properties: {
        fecha: fecha('Día del gasto.'), monto: num('Monto en pesos, mayor a 0.'),
        categoria_id: { type: 'integer', description: 'Id de la categoría (ver la lista en las instrucciones).' }, nota: { type: 'string' },
      }, required: ['fecha', 'monto', 'categoria_id'] },
    },
    {
      name: 'proponer_delivery',
      description: 'Prepara (NO guarda) un pedido de delivery para que la propietaria lo confirme. Hace falta DNI, nombre, dirección, teléfono, al menos un pote y la fecha de entrega. Los precios los calcula el sistema.',
      input_schema: { type: 'object', properties: {
        dni: { type: 'string' }, nombre: { type: 'string' }, direccion: { type: 'string' }, telefono: { type: 'string' },
        potes_medio: { type: 'integer', description: 'Potes de medio kilo.' }, potes_kilo: { type: 'integer', description: 'Potes de un kilo.' },
        fecha_entrega: fecha('Día de entrega.'), observaciones: { type: 'string' },
        ajuste_tipo: { type: 'string', enum: ['descuento', 'cargo'] }, ajuste_monto: num('Monto del descuento o cargo, en pesos.'), ajuste_motivo: { type: 'string' },
      }, required: ['dni', 'nombre', 'direccion', 'telefono', 'fecha_entrega'] },
    },
  ];

  const SIMULAR = { cierre: simularCierre, gasto: simularGasto, delivery: simularPedido };
  const TIPO_DE = { proponer_cierre: 'cierre', proponer_gasto: 'gasto', proponer_delivery: 'delivery' };

  /** contexto: { canal, propuestasCreadas: [] }. Nunca lanza: un error se devuelve como { error }. */
  function ejecutar(nombre, entrada, contexto = {}) {
    const tipo = Object.prototype.hasOwnProperty.call(TIPO_DE, nombre) ? TIPO_DE[nombre] : null;
    if (!tipo) return { error: [`La herramienta "${nombre}" no existe o no está disponible.`] };
    const creadas = contexto.propuestasCreadas || (contexto.propuestasCreadas = []);
    if (creadas.length >= 1) return { error: ['Una carga por vez: terminá primero con la propuesta que ya está armada.'] };
    try {
      const datos = elegir(entrada && typeof entrada === 'object' ? entrada : {}, CAMPOS[tipo]);
      const sim = SIMULAR[tipo](datos);
      if (sim.status !== 200) return { error: sim.cuerpo.errores };
      const resumen = elegir(sim.cuerpo, RESUMEN[tipo]);
      const canal = contexto.canal || 'panel';
      // Si ya hay una igual esperando, se vuelve a mostrar esa: dos propuestas iguales permitirían guardar el dato dos veces.
      let p = propuestas.buscarPendiente({ tipo, datos, canal });
      if (!p) {
        p = propuestas.crear({ tipo, datos, resumen, canal });
        propuestas.registrarActividad({ canal: p.canal, accion: 'propuesta_creada', resultado: 'ok', detalle: `Propuesta de ${tipo}`, referencia: { tipo: 'propuesta', id: p.id } });
      }
      creadas.push(p);
      return {
        propuesta_id: p.id, estado: 'pendiente', vence: horaLocal(p.vence_en), resumen,
        aviso: 'Todavía NO está guardado. Mostrale este resumen a la propietaria: se guarda solo cuando toque Confirmar en la aplicación.',
      };
    } catch (e) {
      return { error: ['No se pudo preparar la carga.'] };
    }
  }

  return { definiciones, ejecutar };
}

/** Une grupos de herramientas: cada nombre se ejecuta en el grupo que lo define. */
function combinarHerramientas(...grupos) {
  const definiciones = grupos.flatMap(g => g.definiciones);
  const dueno = new Map();
  for (const g of grupos) for (const d of g.definiciones) dueno.set(d.name, g);
  return {
    definiciones,
    ejecutar(nombre, entrada, contexto) {
      const g = dueno.get(nombre);
      return g ? g.ejecutar(nombre, entrada, contexto) : { error: [`La herramienta "${nombre}" no existe o no está disponible.`] };
    },
  };
}

module.exports = { crearHerramientasCarga, combinarHerramientas };
