// Documentación OpenAPI de la API del panel (se muestra con Swagger UI en /api-docs, solo para el propietario).
// Cubre configuración, puntos de venta, caja, delivery y el asistente. Los pedidos mayoristas todavía no están incluidos.
// test/api-docs.test.js comprueba que esté al día con las rutas reales y que los ejemplos funcionen.

const ref = nombre => ({ $ref: `#/components/schemas/${nombre}` });
const resp = nombre => ({ $ref: `#/components/responses/${nombre}` });
const json = (schema, example) => ({ 'application/json': { schema, ...(example !== undefined ? { example } : {}) } });
const cuerpo = (schema, descripcion, example) => ({ required: true, description: descripcion, content: json(ref(schema), example) });
const ok = (descripcion, schema) => ({ description: descripcion, content: json(schema) });
const lista = nombre => ({ type: 'array', items: ref(nombre) });
const id = descripcion => ({ name: 'id', in: 'path', required: true, description: descripcion, schema: { type: 'integer', minimum: 1 }, example: 1 });
const consulta = (name, description, schema = { type: 'string' }, extra = {}) => ({ name, in: 'query', required: false, description, schema, ...extra });

const fecha = { type: 'string', format: 'date' };
const pesos = descripcion => ({ type: 'number', description: descripcion, example: 23000 });
const idPropuesta = { name: 'id', in: 'path', required: true, description: 'Identificador de la propuesta', schema: { type: 'string', format: 'uuid' }, example: '00000000-0000-4000-8000-000000000000' };
const filtroEliminados = consulta('eliminados', 'Vacío: solo los activos. `solo`: solo los eliminados. `todos`: activos y eliminados.', { type: 'string', enum: ['solo', 'todos'] });

const comunes = { 401: resp('NoAutorizado') };
const conErrores = (...codigos) => Object.fromEntries(codigos.map(c => [c, resp({ 400: 'Invalido', 404: 'NoEncontrado', 409: 'Conflicto' }[c])]));

// ---------- Ejemplos de cuerpos (los verifica el test: tienen que funcionar contra el servidor) ----------
const ejConfig = {
  precio_balde: 10000, umbral_baldes: 20, descuento_pct: 10, hora_corte: '12:00', email_propietario: 'dueno@example.com',
  precio_bowl_efectivo: 4000, precio_bowl_transferencia: 4500, precio_bowl_desde: '2025-01-01',
  precio_pote_medio: 6000, precio_pote_kilo: 11000,
};
const ejPedido = { dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234', potes_medio: 2, potes_kilo: 1, fecha_entrega: '2025-11-20', observaciones: 'Tocar timbre 2B' };
const ejCierre = { punto_venta_id: 1, fecha: '2025-11-10', tipo: 'trabajado', fondo_inicial: 5000, bowls_efectivo: 5, bowls_transferencia: 2, gastos: 3000, nota_gastos: 'hielo y nafta', efectivo_contado: 22000 };
const ejGasto = { fecha: '2025-11-10', monto: 50000, categoria_id: 1, nota: '10 baldes de açaí' };

module.exports = {
  openapi: '3.0.3',
  info: {
    title: 'Açaí · API del panel del propietario',
    version: '1.0.0',
    description: [
      'Funciones del backend que usa el panel `/admin`: configuración, puntos de venta, caja, delivery y asistente. Sirve para **probar cada función a mano**, con datos reales, antes de usarla desde una pantalla.',
      '',
      '**Cómo probar:** abrí una operación, tocá **Try it out**, completá los datos (ya vienen ejemplos) y tocá **Execute**. El navegador usa el mismo usuario y contraseña con los que entraste al panel.',
      '',
      '**Ojo:** estas pruebas escriben en la base de datos que esté usando el servidor. Si es la de producción, lo que cargues queda cargado.',
      '',
      '**Formato:** los montos van y vuelven en **pesos** (con hasta 2 decimales) y las fechas como `AAAA-MM-DD`. Los errores (400, 404 y 409) devuelven `{ "errores": ["mensaje en español", ...] }`.',
      '',
      '**Todavía no incluye** los pedidos mayoristas ni los clientes mayoristas.',
    ].join('\n'),
  },
  servers: [{ url: '/api/admin', description: 'Esta misma aplicación' }],
  security: [{ basicAuth: [] }],
  tags: [
    { name: 'Configuración', description: 'Precios, descuentos y avisos. Incluye los precios del bowl (caja) y de los potes (delivery).' },
    { name: 'Puntos de venta', description: 'Los tres puntos de venta de la playa.' },
    { name: 'Caja · cierres', description: 'Cierre diario de cada punto de venta: trabajó, no trabajó o fin de temporada.' },
    { name: 'Caja · gastos', description: 'Gastos generales del negocio.' },
    { name: 'Caja · resumen', description: 'Ventas totales, utilidad relativa y resultado de un rango de fechas.' },
    { name: 'Delivery', description: 'Pedidos a domicilio de potes de medio kilo y de un kilo.' },
    { name: 'Asistente', description: 'Asistente de IA de la propietaria. Usar `/asistente/mensaje` **consume la clave de la IA**. Por Telegram entra por `POST /api/telegram/webhook` (fuera de esta API), protegido por su clave secreta y el ID de chat.' },
  ],
  paths: {
    // ---------------- Configuración ----------------
    '/config': {
      get: {
        tags: ['Configuración'], summary: 'Ver la configuración',
        description: 'Devuelve la configuración actual. Los precios del bowl son los **vigentes hoy** (o `null` si no hay) y los de los potes son `null` mientras no estén configurados.',
        responses: { 200: ok('Configuración actual', ref('Config')), ...comunes },
      },
      put: {
        tags: ['Configuración'], summary: 'Guardar la configuración',
        description: 'Guarda la configuración. Los precios del **bowl** y de los **potes** son opcionales: si se omiten (o vienen vacíos) no se modifican.\n\n- **Bowl:** hay que mandar los dos precios juntos. Se agrega un cambio al historial con la fecha de vigencia `precio_bowl_desde` (hoy por defecto); no se pisan los anteriores.\n- **Potes:** cada precio es independiente y tiene que ser mayor a 0.\n\nSi hay un error en cualquier campo no se guarda nada.',
        requestBody: cuerpo('ConfigEntrada', 'Configuración a guardar', ejConfig),
        responses: { 200: ok('Configuración guardada', ref('Config')), ...conErrores(400), ...comunes },
      },
    },
    '/respaldo': {
      get: {
        tags: ['Configuración'], summary: 'Descargar una copia de seguridad',
        description: 'La base completa (SQLite) en un archivo `acai-copia-AAAA-MM-DD-HHMM.db`. **Contiene datos personales de los clientes.** No incluye claves ni contraseñas.',
        responses: { 200: { description: 'El archivo', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }, ...comunes },
      },
    },
    '/respaldo/estado': {
      get: {
        tags: ['Configuración'], summary: 'Última copia descargada',
        description: 'Cuándo se descargó la última copia y si conviene hacer otra (nunca, o hace más de 7 días).',
        responses: { 200: ok('Estado', ref('EstadoRespaldo')), ...comunes },
      },
    },
    '/avisos': {
      get: {
        tags: ['Configuración'], summary: 'Últimos avisos de pedidos',
        description: 'Los últimos 20 avisos de pedidos nuevos (uno por pedido y canal), con su estado e intentos. Se envían en segundo plano, con hasta 3 reintentos. No incluye destinatario, texto ni datos del cliente; se borran a los 90 días.',
        responses: { 200: ok('Avisos', lista('Aviso')), ...comunes },
      },
    },
    '/puntos-venta': {
      get: {
        tags: ['Puntos de venta'], summary: 'Listar los puntos de venta',
        description: 'Miramar 1, Miramar 2 y Chapadmalal.',
        responses: { 200: ok('Puntos de venta', lista('PuntoVenta')), ...comunes },
      },
    },

    // ---------------- Caja ----------------
    '/caja/precios': {
      get: {
        tags: ['Caja · cierres'], summary: 'Historial de precios del bowl',
        description: 'Del cambio más reciente al más antiguo. Cada cierre usa el precio que regía el día al que corresponde.',
        responses: { 200: ok('Historial de precios', lista('PrecioBowl')), ...comunes },
      },
    },
    '/caja/categorias': {
      get: {
        tags: ['Caja · gastos'], summary: 'Categorías de gasto general',
        description: 'Las siete categorías fijas. `stock` son las compras de mercadería y envases; el resto son gastos corrientes.',
        responses: { 200: ok('Categorías', lista('Categoria')), ...comunes },
      },
    },
    '/caja/cierres': {
      get: {
        tags: ['Caja · cierres'], summary: 'Listar los cierres de caja',
        description: 'Orden: fecha descendente. Cada cierre trae sus ventas y la utilidad relativa del día.',
        parameters: [consulta('desde', 'Fecha desde (inclusive)', fecha), consulta('hasta', 'Fecha hasta (inclusive)', fecha),
          consulta('punto_venta_id', 'Solo este punto de venta (1, 2 o 3)', { type: 'integer' }), filtroEliminados],
        responses: { 200: ok('Cierres', lista('Cierre')), ...conErrores(400), ...comunes },
      },
      post: {
        tags: ['Caja · cierres'], summary: 'Cargar un cierre de caja',
        description: 'Un cierre por punto de venta y fecha. Para un día **trabajado** el servidor calcula los ingresos con el precio del bowl vigente ese día, el efectivo esperado (`fondo + efectivo − gastos`) y la diferencia con lo contado; si la diferencia no es cero hay que explicarla en `nota_diferencia`. Un día **no trabajado** exige `motivo`; **fin de temporada** lo admite opcional.\n\n**409** si ya hay un cierre de ese punto y fecha, o si no hay precio del bowl para esa fecha.',
        parameters: [consulta('simular', 'Con `1` solo se valida y se calcula: responde 200 con lo que se guardaría y no guarda nada', { type: 'string', enum: ['1'] })],
        requestBody: cuerpo('CierreEntrada', 'Datos del cierre', ejCierre),
        responses: { 201: ok('Cierre creado, con los campos calculados', ref('Cierre')), ...conErrores(400, 404, 409), ...comunes },
      },
    },
    '/caja/cierres/{id}': {
      put: {
        tags: ['Caja · cierres'], summary: 'Corregir un cierre',
        description: 'Mismos campos que el alta. Se recalcula todo con los precios que el cierre ya tenía (o con los de la fecha nueva, si se cambia la fecha). Se puede cambiar de tipo.',
        parameters: [id('Número del cierre')],
        requestBody: cuerpo('CierreEntrada', 'Datos corregidos', { ...ejCierre, bowls_efectivo: 6, efectivo_contado: 26000 }),
        responses: { 200: ok('Cierre corregido', ref('Cierre')), ...conErrores(400, 404, 409), ...comunes },
      },
      delete: {
        tags: ['Caja · cierres'], summary: 'Eliminar un cierre',
        description: 'Borrado lógico: el cierre deja de contarse y la fecha queda libre. **Exige el motivo en el cuerpo.**',
        parameters: [id('Número del cierre')],
        requestBody: cuerpo('MotivoEntrada', 'Motivo de la eliminación', { motivo: 'Cargado por error' }),
        responses: { 200: ok('Cierre eliminado', ref('Cierre')), ...conErrores(400, 404), ...comunes },
      },
    },
    '/caja/gastos': {
      get: {
        tags: ['Caja · gastos'], summary: 'Listar los gastos generales',
        description: 'Orden: fecha descendente.',
        parameters: [consulta('desde', 'Fecha desde (inclusive)', fecha), consulta('hasta', 'Fecha hasta (inclusive)', fecha),
          consulta('categoria_id', 'Solo esta categoría (ver `/caja/categorias`)', { type: 'integer' }), filtroEliminados],
        responses: { 200: ok('Gastos', lista('Gasto')), ...conErrores(400), ...comunes },
      },
      post: {
        tags: ['Caja · gastos'], summary: 'Cargar un gasto general',
        description: 'El gasto cuenta entero en el día de su fecha. La fecha no puede ser futura y el monto debe ser mayor a 0.',
        parameters: [consulta('simular', 'Con `1` solo se valida y se calcula: responde 200 con lo que se guardaría y no guarda nada', { type: 'string', enum: ['1'] })],
        requestBody: cuerpo('GastoEntrada', 'Datos del gasto', ejGasto),
        responses: { 201: ok('Gasto creado', ref('Gasto')), ...conErrores(400), ...comunes },
      },
    },
    '/caja/gastos/{id}': {
      put: {
        tags: ['Caja · gastos'], summary: 'Corregir un gasto',
        description: 'Mismos campos que el alta.',
        parameters: [id('Número del gasto')],
        requestBody: cuerpo('GastoEntrada', 'Datos corregidos', { ...ejGasto, monto: 48000, nota: '10 baldes de açaí (corregido)' }),
        responses: { 200: ok('Gasto corregido', ref('Gasto')), ...conErrores(400, 404), ...comunes },
      },
      delete: {
        tags: ['Caja · gastos'], summary: 'Eliminar un gasto',
        description: 'Borrado lógico. **Exige el motivo en el cuerpo.**',
        parameters: [id('Número del gasto')],
        requestBody: cuerpo('MotivoEntrada', 'Motivo de la eliminación', { motivo: 'Cargado por error' }),
        responses: { 200: ok('Gasto eliminado', ref('Gasto')), ...conErrores(400, 404), ...comunes },
      },
    },
    '/caja/resumen': {
      get: {
        tags: ['Caja · resumen'], summary: 'Resumen de un rango de fechas',
        description: 'Suma tres unidades: **mayorista** (pedidos cobrados), **minorista** (cierres de los puntos de venta) y **delivery** (pedidos cobrados), todas por fecha de cobro o de cierre.\n\n- `ventas_totales` = mayorista + minorista + delivery\n- `utilidad_relativa` = ventas totales − gastos de los puntos de venta + devoluciones de mercadería\n- `resultado` = utilidad relativa − gastos generales del período\n\nCon `agrupar` = `dia`, `semana` o `mes` se devuelve un período por cada uno del rango (también los que no tuvieron movimientos). El rango máximo es de 366 días. Además informa los **avisos** de días sin cierre y los días no trabajados.',
        parameters: [
          consulta('desde', 'Fecha desde (inclusive)', fecha, { required: true, example: '2025-11-01' }),
          consulta('hasta', 'Fecha hasta (inclusive)', fecha, { required: true, example: '2025-11-30' }),
          consulta('agrupar', 'Cómo agrupar los períodos', { type: 'string', enum: ['total', 'dia', 'semana', 'mes'], default: 'total' }),
        ],
        responses: { 200: ok('Resumen', ref('Resumen')), ...conErrores(400), ...comunes },
      },
    },

    // ---------------- Delivery ----------------
    '/delivery/clientes/{dni}': {
      get: {
        tags: ['Delivery'], summary: 'Datos de un cliente para autocompletar',
        description: 'Devuelve nombre, dirección y teléfono del último pedido de ese DNI. Se descartan los caracteres que no son números. **400** si el DNI no tiene entre 7 y 9 dígitos; **404** si no hay pedidos de ese DNI.',
        parameters: [{ name: 'dni', in: 'path', required: true, description: 'DNI del cliente', schema: { type: 'string' }, example: '30123456' }],
        responses: { 200: ok('Datos de contacto', ref('ClienteDelivery')), ...conErrores(400, 404), ...comunes },
      },
    },
    '/delivery/pedidos': {
      get: {
        tags: ['Delivery'], summary: 'Listar los pedidos de delivery',
        description: 'Orden: fecha de entrega descendente. Los filtros se combinan.',
        parameters: [
          consulta('dni', 'Contiene estos números (por ejemplo, `3012`)', { type: 'string' }),
          consulta('nombre', 'Contiene este texto, sin distinguir mayúsculas ni acentos (por ejemplo, `perez`)', { type: 'string' }),
          consulta('estado', 'Estado del pedido', { type: 'string', enum: ['recibido', 'entregado', 'cobrado'] }),
          consulta('desde', 'Fecha de entrega desde (inclusive)', fecha), consulta('hasta', 'Fecha de entrega hasta (inclusive)', fecha), filtroEliminados,
        ],
        responses: { 200: ok('Pedidos', lista('PedidoDelivery')), ...conErrores(400), ...comunes },
      },
      post: {
        tags: ['Delivery'], summary: 'Cargar un pedido de delivery',
        description: 'El servidor calcula el **subtotal** (cantidades × precios de los potes, que se guardan en el pedido) y el **total** (subtotal menos el descuento o más el cargo). Un `total` que se mande se ignora. El total puede ser 0 (regalo), pero un descuento no puede superar el subtotal.\n\nCrea el cliente si el DNI es nuevo, o actualiza sus datos de contacto. **409** si falta el precio de algún tipo de pote que se pide.',
        parameters: [consulta('simular', 'Con `1` solo se valida y se calcula: responde 200 con lo que se guardaría y no guarda nada', { type: 'string', enum: ['1'] })],
        requestBody: cuerpo('PedidoDeliveryEntrada', 'Datos del pedido', ejPedido),
        responses: { 201: ok('Pedido creado, con subtotal y total', ref('PedidoDelivery')), ...conErrores(400, 409), ...comunes },
      },
    },
    '/delivery/pedidos/{id}': {
      put: {
        tags: ['Delivery'], summary: 'Editar un pedido que no está cobrado',
        description: 'Mismos campos que el alta. Se recalcula el total con los precios que el pedido ya tenía y con su ajuste; el estado no cambia. **409** si el pedido ya está cobrado (en ese caso se corrige el cobro o se elimina y se vuelve a cargar).',
        parameters: [id('Número del pedido')],
        requestBody: cuerpo('PedidoDeliveryEntrada', 'Datos corregidos', { ...ejPedido, direccion: 'Calle 1 125', observaciones: 'Portón verde' }),
        responses: { 200: ok('Pedido editado', ref('PedidoDelivery')), ...conErrores(400, 404, 409), ...comunes },
      },
      patch: {
        tags: ['Delivery'], summary: 'Cambiar el estado (y cobrar)',
        description: 'Estados: `recibido`, `entregado` y `cobrado`. Para pasar a **cobrado** hay que informar cómo se pagó: `pago_efectivo` y `pago_transferencia` (uno puede omitirse) que **deben sumar exactamente el total**; un pedido de total 0 se cobra sin montos. **Cobrado es final:** después solo se puede corregir el cobro (**409**).',
        parameters: [id('Número del pedido')],
        requestBody: cuerpo('CambioEstadoDelivery', 'Nuevo estado y, si es cobrado, el reparto del pago', { estado: 'cobrado', pago_efectivo: 15000, pago_transferencia: 8000 }),
        responses: { 200: ok('Pedido actualizado', ref('PedidoDelivery')), ...conErrores(400, 404, 409), ...comunes },
      },
      delete: {
        tags: ['Delivery'], summary: 'Eliminar un pedido',
        description: 'Borrado lógico: deja de contarse en el resumen. **Exige el motivo en el cuerpo.** También se puede eliminar un pedido cobrado.',
        parameters: [id('Número del pedido')],
        requestBody: cuerpo('MotivoEntrada', 'Motivo de la eliminación', { motivo: 'Lo cargué dos veces' }),
        responses: { 200: ok('Pedido eliminado', ref('PedidoDelivery')), ...conErrores(400, 404), ...comunes },
      },
    },
    '/delivery/pedidos/{id}/cobro': {
      patch: {
        tags: ['Delivery'], summary: 'Corregir el cobro de un pedido cobrado',
        description: 'Cambia el reparto entre efectivo y transferencia (tiene que sumar el total). El estado y la fecha de cobro no cambian y se registra cuándo se corrigió. **409** si el pedido no está cobrado o si su total es 0.',
        parameters: [id('Número del pedido')],
        requestBody: cuerpo('CobroEntrada', 'Nuevo reparto del cobro', { pago_efectivo: 8000, pago_transferencia: 15000 }),
        responses: { 200: ok('Cobro corregido', ref('PedidoDelivery')), ...conErrores(400, 404, 409), ...comunes },
      },
    },

    // ---------------- Asistente ----------------
    '/asistente/estado': {
      get: {
        tags: ['Asistente'], summary: 'Ver si está configurado y cuánto se usó',
        description: 'Indica si hay clave de IA, el modelo y el uso del mes frente al tope.',
        responses: { 200: ok('Estado', ref('EstadoAsistente')), ...comunes },
      },
    },
    '/asistente/mensaje': {
      post: {
        tags: ['Asistente'], summary: 'Enviar un mensaje al asistente',
        description: 'Recibe la conversación (hasta 20 mensajes de hasta 2000 caracteres, que empiece y termine con uno de la propietaria). Responde texto y, si preparó una carga, la **propuesta** pendiente: no se guarda nada hasta confirmarla. Si la IA falla, no está configurada o se llegó a un tope, responde 200 explicándolo. **Consume la clave de la IA.**',
        requestBody: cuerpo('MensajeEntrada', 'Conversación', { mensajes: [{ role: 'user', content: '¿cuánto vendimos ayer?' }] }),
        responses: { 200: ok('Respuesta', ref('RespuestaAsistente')), ...conErrores(400), ...comunes },
      },
    },
    '/asistente/propuestas/{id}': {
      get: {
        tags: ['Asistente'], summary: 'Ver una propuesta',
        description: 'Estado actual de una propuesta (pendiente, confirmada, cancelada, fallida o vencida).',
        parameters: [idPropuesta],
        responses: { 200: ok('Propuesta', ref('Propuesta')), ...conErrores(404), ...comunes },
      },
    },
    '/asistente/propuestas/{id}/confirmar': {
      post: {
        tags: ['Asistente'], summary: 'Confirmar y guardar una propuesta',
        description: 'Guarda **exactamente lo propuesto**, una sola vez, con las mismas validaciones del panel (el cuerpo se ignora). **409** si ya fue resuelta o el servidor la rechaza; **410** si venció (15 minutos).',
        parameters: [idPropuesta],
        responses: { 201: ok('Guardado', ref('PropuestaConfirmada')), ...conErrores(400, 404, 409), 410: { description: 'La propuesta venció.', content: json(ref('Errores')) }, ...comunes },
      },
    },
    '/asistente/propuestas/{id}/cancelar': {
      post: {
        tags: ['Asistente'], summary: 'Cancelar una propuesta',
        description: 'No guarda nada. **409** si ya fue resuelta; **410** si venció.',
        parameters: [idPropuesta],
        responses: { 200: ok('Cancelada', ref('PropuestaCancelada')), ...conErrores(404, 409), 410: { description: 'La propuesta venció.', content: json(ref('Errores')) }, ...comunes },
      },
    },
    '/asistente/actividad': {
      get: {
        tags: ['Asistente'], summary: 'Registro de actividad',
        description: 'Qué se consultó o cargó, por qué canal y con qué resultado (lo más nuevo primero).',
        parameters: [consulta('limite', 'Cantidad (por defecto 50, máximo 500)', { type: 'integer', minimum: 1, maximum: 500 })],
        responses: { 200: ok('Actividad', lista('Actividad')), ...comunes },
      },
    },
    '/asistente/auditoria': {
      get: {
        tags: ['Asistente'], summary: 'Auditoría de ejecuciones',
        description: 'Las últimas 20 ejecuciones: origen, herramientas, pasos, duración y estado. El texto va protegido (sin teléfonos ni DNI; nada en delivery) y los registros se borran a los 90 días.',
        responses: { 200: ok('Ejecuciones', lista('Ejecucion')), ...comunes },
      },
    },
  },

  components: {
    securitySchemes: { basicAuth: { type: 'http', scheme: 'basic', description: 'El usuario y la contraseña del panel (`ADMIN_USER` y `ADMIN_PASSWORD`).' } },
    responses: {
      NoAutorizado: { description: 'Falta el usuario y la contraseña, o son incorrectos.' },
      Invalido: { description: 'Datos inválidos: el mensaje explica qué corregir. No se guardó nada.', content: json(ref('Errores'), { errores: ['El monto debe ser mayor a 0.'] }) },
      NoEncontrado: { description: 'No existe, o ya fue eliminado.', content: json(ref('Errores'), { errores: ['No se encontró el pedido. Puede que ya haya sido eliminado: actualizá el listado.'] }) },
      Conflicto: { description: 'La operación choca con el estado actual (por ejemplo, un pedido ya cobrado, un cierre duplicado o un precio sin configurar).', content: json(ref('Errores'), { errores: ['Este pedido ya está cobrado, por eso no se puede cambiar su estado.'] }) },
    },
    schemas: {
      Errores: { type: 'object', required: ['errores'], properties: { errores: { type: 'array', items: { type: 'string' } } } },

      // --- Asistente ---
      EstadoAsistente: { type: 'object', properties: { configurado: { type: 'boolean' }, modelo: { type: 'string', nullable: true }, uso: { type: 'object', properties: {
        mes: { type: 'string' }, tokens: { type: 'integer' }, tope: { type: 'integer' }, porcentaje: { type: 'integer' }, aviso: { type: 'boolean' }, mensajes: { type: 'integer' } } } } },
      MensajeEntrada: { type: 'object', required: ['mensajes'], properties: { mensajes: { type: 'array', maxItems: 20, items: { type: 'object', required: ['role', 'content'], properties: {
        role: { type: 'string', enum: ['user', 'assistant'] }, content: { type: 'string', maxLength: 2000 } } } } } },
      RespuestaAsistente: { type: 'object', properties: { texto: { type: 'string' }, propuestas: lista('Propuesta'), avisoUso: { type: 'boolean' }, bloqueado: { type: 'string', enum: ['tope_mensual', 'limite_horario'] } } },
      Propuesta: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, tipo: { type: 'string', enum: ['cierre', 'gasto', 'delivery'] }, canal: { type: 'string', enum: ['panel', 'telegram'] },
        datos: { type: 'object' }, resumen: { type: 'object' }, estado: { type: 'string', enum: ['pendiente', 'confirmada', 'cancelada', 'fallida', 'vencida'] },
        creada_en: { type: 'string' }, vence_en: { type: 'string' }, resuelta_en: { type: 'string', nullable: true }, referencia: { type: 'integer', nullable: true } } },
      PropuestaConfirmada: { type: 'object', properties: { propuesta: ref('Propuesta'), creado: { type: 'object', description: 'El cierre, gasto o pedido guardado' } } },
      PropuestaCancelada: { type: 'object', properties: { propuesta: ref('Propuesta') } },
      Actividad: { type: 'object', properties: { id: { type: 'integer' }, momento: { type: 'string' }, canal: { type: 'string' }, accion: { type: 'string' },
        resultado: { type: 'string', enum: ['ok', 'error', 'cancelado'] }, detalle: { type: 'string' }, referencia: { type: 'object', nullable: true } } },
      Ejecucion: { type: 'object', properties: { id: { type: 'integer' }, momento: { type: 'string' }, origen: { type: 'string', enum: ['panel', 'telegram'] }, mensaje: { type: 'string' },
        herramientas: { type: 'array', items: { type: 'string' } }, pasos: { type: 'integer' }, latencia_ms: { type: 'integer' }, estado: { type: 'string', enum: ['ok', 'error', 'circuit_breaker'] }, motivo: { type: 'string' } } },
      MotivoEntrada: { type: 'object', required: ['motivo'], properties: { motivo: { type: 'string', description: 'Obligatorio', example: 'Cargado por error' } } },

      // --- Configuración ---
      Config: {
        type: 'object',
        properties: {
          precio_balde: pesos('Precio del balde (mayorista)'), umbral_baldes: { type: 'integer' }, descuento_pct: { type: 'number' },
          hora_corte: { type: 'string', example: '12:00' }, email_propietario: { type: 'string' }, telegram_chat_id: { type: 'string' },
          canal_notificacion: { type: 'string', enum: ['mail', 'telegram', 'ambos'] },
          precio_pote_medio: { ...pesos('Precio del pote de ½ kilo; null si no está configurado'), nullable: true },
          precio_pote_kilo: { ...pesos('Precio del pote de 1 kilo; null si no está configurado'), nullable: true },
          precio_bowl_efectivo: { ...pesos('Precio del bowl en efectivo vigente hoy; null si no hay'), nullable: true },
          precio_bowl_transferencia: { ...pesos('Precio del bowl por transferencia vigente hoy; null si no hay'), nullable: true },
          precio_bowl_vigente_desde: { type: 'string', format: 'date', nullable: true },
        },
      },
      ConfigEntrada: {
        type: 'object', required: ['precio_balde', 'umbral_baldes', 'descuento_pct', 'hora_corte'],
        properties: {
          precio_balde: pesos('Mayor a 0'), umbral_baldes: { type: 'integer', minimum: 0 }, descuento_pct: { type: 'number', minimum: 0, maximum: 100 },
          hora_corte: { type: 'string', example: '12:00' }, email_propietario: { type: 'string' }, telegram_chat_id: { type: 'string' },
          canal_notificacion: { type: 'string', enum: ['mail', 'telegram', 'ambos'] },
          precio_bowl_efectivo: { ...pesos('Opcional; va junto con el de transferencia'), example: 4000 },
          precio_bowl_transferencia: { ...pesos('Opcional; va junto con el de efectivo'), example: 4500 },
          precio_bowl_desde: { ...fecha, description: 'Desde cuándo rigen los precios del bowl (hoy si se omite)' },
          precio_pote_medio: { ...pesos('Opcional, mayor a 0'), example: 6000 }, precio_pote_kilo: { ...pesos('Opcional, mayor a 0'), example: 11000 },
        },
      },
      EstadoRespaldo: { type: 'object', properties: { ultima: { type: 'string', nullable: true, example: '2026-11-30 10:15' }, dias: { type: 'integer', nullable: true }, avisar: { type: 'boolean' } } },
      Aviso: { type: 'object', properties: { id: { type: 'integer' }, momento: { type: 'string', example: '2026-11-29 14:05' }, pedido_id: { type: 'integer' },
        canal: { type: 'string', enum: ['mail', 'telegram'] }, estado: { type: 'string', enum: ['pendiente', 'enviado', 'fallido', 'no_configurado', 'interrumpido'] },
        intentos: { type: 'integer', minimum: 0, maximum: 4 }, motivo: { type: 'string', example: 'http_503' } } },
      PuntoVenta: { type: 'object', properties: { id: { type: 'integer' }, nombre: { type: 'string', example: 'Miramar 1' }, activo: { type: 'integer', enum: [0, 1] } } },

      // --- Caja ---
      PrecioBowl: {
        type: 'object', properties: {
          vigente_desde: fecha, precio_efectivo: pesos('Precio en efectivo'), precio_transferencia: pesos('Precio por transferencia'), creado_en: { type: 'string', example: '2025-11-01 09:00' },
        },
      },
      Categoria: { type: 'object', properties: { id: { type: 'integer' }, nombre: { type: 'string', example: 'mercadería' }, tipo: { type: 'string', enum: ['stock', 'corriente'] } } },
      CierreEntrada: {
        type: 'object', required: ['punto_venta_id', 'fecha', 'tipo'],
        properties: {
          punto_venta_id: { type: 'integer', example: 1 }, fecha, tipo: { type: 'string', enum: ['trabajado', 'no_trabajado', 'fin_temporada'] },
          fondo_inicial: pesos('Solo día trabajado'), bowls_efectivo: { type: 'integer', minimum: 0, description: 'Solo día trabajado' },
          bowls_transferencia: { type: 'integer', minimum: 0, description: 'Solo día trabajado' }, gastos: pesos('Gastos del día, pagados en efectivo. Solo día trabajado'),
          nota_gastos: { type: 'string' }, efectivo_contado: pesos('Efectivo contado al cerrar, incluido el fondo. Solo día trabajado'),
          nota_diferencia: { type: 'string', description: 'Obligatoria si el efectivo contado no coincide con el esperado' },
          motivo: { type: 'string', description: 'Obligatorio si no trabajó; opcional en fin de temporada' },
          devolucion: pesos('Devolución de mercadería del socio. Opcional; solo Chapadmalal en día trabajado. No es una venta'),
          devolucion_medio: { type: 'string', enum: ['efectivo', 'transferencia'], description: 'Obligatorio si hay devolución. En efectivo suma al esperado en caja' },
          devolucion_motivo: { type: 'string', description: 'Obligatorio si hay devolución' },
        },
      },
      Cierre: {
        type: 'object', properties: {
          id: { type: 'integer' }, punto_venta_id: { type: 'integer' }, punto_venta: { type: 'string' }, fecha, tipo: { type: 'string' }, motivo: { type: 'string' },
          fondo_inicial: { type: 'number' }, bowls_efectivo: { type: 'integer' }, bowls_transferencia: { type: 'integer' },
          precio_bowl_efectivo: { type: 'number', nullable: true }, precio_bowl_transferencia: { type: 'number', nullable: true },
          ingresos_efectivo: { type: 'number' }, ingresos_transferencia: { type: 'number' }, gastos: { type: 'number' }, nota_gastos: { type: 'string' },
          efectivo_esperado: { type: 'number' }, efectivo_contado: { type: 'number' }, diferencia: { type: 'number', description: 'Contado − esperado (negativa = faltante)' },
          nota_diferencia: { type: 'string' }, ventas: { type: 'number' },
          devolucion: { type: 'number' }, devolucion_medio: { type: 'string' }, devolucion_motivo: { type: 'string' },
          utilidad_antes_devoluciones: { type: 'number', description: 'Ventas − gastos del día' }, utilidad_relativa: { type: 'number', description: 'Ventas − gastos del día + devolución' },
          creado_en: { type: 'string' }, actualizado_en: { type: 'string' }, corregido_en: { type: 'string', nullable: true },
          eliminado_en: { type: 'string', nullable: true }, motivo_eliminacion: { type: 'string', nullable: true },
        },
      },
      GastoEntrada: {
        type: 'object', required: ['fecha', 'monto', 'categoria_id'],
        properties: { fecha, monto: pesos('Mayor a 0'), categoria_id: { type: 'integer', example: 1 }, nota: { type: 'string' } },
      },
      Gasto: {
        type: 'object', properties: {
          id: { type: 'integer' }, fecha, monto: { type: 'number' }, categoria_id: { type: 'integer' }, categoria: { type: 'string' }, tipo: { type: 'string', enum: ['stock', 'corriente'] },
          nota: { type: 'string' }, creado_en: { type: 'string' }, actualizado_en: { type: 'string' }, corregido_en: { type: 'string', nullable: true },
          eliminado_en: { type: 'string', nullable: true }, motivo_eliminacion: { type: 'string', nullable: true },
        },
      },
      Resumen: {
        type: 'object', properties: {
          desde: fecha, hasta: fecha, agrupar: { type: 'string', enum: ['total', 'dia', 'semana', 'mes'] },
          periodos: { type: 'array', items: ref('PeriodoResumen') },
          avisos: { type: 'array', description: 'Días sin cierre por punto de venta (informativo)', items: { type: 'object', properties: {
            punto_venta_id: { type: 'integer' }, nombre: { type: 'string' }, dias_sin_cierre: { type: 'integer' }, fechas: { type: 'array', items: fecha } } } },
          no_trabajados: { type: 'array', description: 'Días no trabajados y fines de temporada, con su motivo', items: { type: 'object', properties: {
            punto_venta_id: { type: 'integer' }, nombre: { type: 'string' }, fecha, tipo: { type: 'string', enum: ['no_trabajado', 'fin_temporada'] }, motivo: { type: 'string' } } } },
        },
      },
      PeriodoResumen: {
        type: 'object', properties: {
          periodo: { type: 'string', example: '2025-W46', description: '`total`, una fecha, una semana (`AAAA-Wnn`) o un mes (`AAAA-MM`)' }, desde: fecha, hasta: fecha,
          mayorista: { type: 'object', properties: { efectivo: { type: 'number' }, transferencia: { type: 'number' }, total: { type: 'number' }, pedidos: { type: 'integer' } } },
          delivery: { type: 'object', description: 'Total neto de ajustes; `descuentos` y `cargos` son informativos', properties: {
            efectivo: { type: 'number' }, transferencia: { type: 'number' }, total: { type: 'number' }, pedidos: { type: 'integer' }, descuentos: { type: 'number' }, cargos: { type: 'number' } } },
          minorista: { type: 'object', properties: {
            bowls_efectivo: { type: 'integer' }, bowls_transferencia: { type: 'integer' }, ventas_efectivo: { type: 'number' }, ventas_transferencia: { type: 'number' },
            ventas_total: { type: 'number' }, gastos: { type: 'number' }, devoluciones: { type: 'number' }, utilidad_antes_devoluciones: { type: 'number' }, utilidad_relativa: { type: 'number' },
            puntos: { type: 'array', items: { type: 'object', description: 'Lo mismo, por punto de venta, con días trabajados y no trabajados y la diferencia de caja', properties: {
              punto_venta_id: { type: 'integer' }, nombre: { type: 'string' }, ventas_total: { type: 'number' }, gastos: { type: 'number' }, devoluciones: { type: 'number' }, utilidad_antes_devoluciones: { type: 'number' }, utilidad_relativa: { type: 'number' },
              dias_trabajados: { type: 'integer' }, dias_no_trabajados: { type: 'integer' }, diferencia_caja: { type: 'number' } } } } } },
          ventas_totales: { type: 'number', description: 'Mayorista + minorista + delivery' }, gastos_puntos_venta: { type: 'number' },
          utilidad_antes_devoluciones: { type: 'number', description: 'Ventas totales − gastos de los puntos de venta' },
          devoluciones: { type: 'number', description: 'Devoluciones de mercadería de los cierres del período (no son ventas)' },
          utilidad_relativa: { type: 'number', description: 'Ventas totales − gastos de los puntos de venta + devoluciones' },
          gastos_generales: { type: 'object', properties: { corrientes: { type: 'number' }, stock: { type: 'number' }, total: { type: 'number' },
            por_categoria: { type: 'array', items: { type: 'object', properties: { categoria: { type: 'string' }, tipo: { type: 'string' }, monto: { type: 'number' } } } } } },
          resultado: { type: 'number', description: 'Utilidad relativa − gastos generales' },
        },
      },

      // --- Delivery ---
      ClienteDelivery: { type: 'object', properties: { dni: { type: 'string', example: '30123456' }, nombre: { type: 'string' }, direccion: { type: 'string' }, telefono: { type: 'string' } } },
      PedidoDeliveryEntrada: {
        type: 'object', required: ['dni', 'nombre', 'direccion', 'telefono', 'fecha_entrega'],
        properties: {
          dni: { type: 'string', description: '7 a 9 dígitos', example: '30123456' }, nombre: { type: 'string' }, direccion: { type: 'string' },
          telefono: { type: 'string', example: '11 5555-1234' },
          potes_medio: { type: 'integer', minimum: 0, maximum: 50, description: 'Potes de ½ kilo. Tiene que haber al menos un pote en total' },
          potes_kilo: { type: 'integer', minimum: 0, maximum: 50, description: 'Potes de 1 kilo' },
          fecha_entrega: { ...fecha, description: 'Cualquier fecha válida, pasada o futura' },
          ajuste_tipo: { type: 'string', enum: ['descuento', 'cargo'], description: 'Opcional. Va junto con el monto y el motivo' },
          ajuste_monto: { ...pesos('Opcional. Monto fijo en pesos, mayor a 0'), example: 3000 }, ajuste_motivo: { type: 'string', maxLength: 100, description: 'Obligatorio si hay ajuste', example: 'familiar' },
          observaciones: { type: 'string', maxLength: 300 },
        },
      },
      PedidoDelivery: {
        type: 'object', properties: {
          id: { type: 'integer' }, cliente_id: { type: 'integer' }, dni: { type: 'string' }, nombre: { type: 'string' }, direccion: { type: 'string' }, telefono: { type: 'string' },
          potes_medio: { type: 'integer' }, potes_kilo: { type: 'integer' }, precio_medio: { type: 'number', description: 'Precio del pote de ½ kilo usado en este pedido' },
          precio_kilo: { type: 'number', description: 'Precio del pote de 1 kilo usado en este pedido' }, subtotal: { type: 'number' },
          ajuste_tipo: { type: 'string', enum: ['descuento', 'cargo'], nullable: true }, ajuste_monto: { type: 'number' }, ajuste_motivo: { type: 'string' },
          total: { type: 'number', description: 'Subtotal menos el descuento o más el cargo; puede ser 0' }, fecha_entrega: fecha,
          estado: { type: 'string', enum: ['recibido', 'entregado', 'cobrado'] }, pago_efectivo: { type: 'number' }, pago_transferencia: { type: 'number' },
          fecha_cobro: { type: 'string', nullable: true }, cobro_corregido_en: { type: 'string', nullable: true }, observaciones: { type: 'string' },
          creado_en: { type: 'string' }, actualizado_en: { type: 'string' }, eliminado_en: { type: 'string', nullable: true }, motivo_eliminacion: { type: 'string', nullable: true },
        },
      },
      CambioEstadoDelivery: {
        type: 'object', required: ['estado'],
        properties: {
          estado: { type: 'string', enum: ['recibido', 'entregado', 'cobrado'] },
          pago_efectivo: { ...pesos('Solo al cobrar. Junto con la transferencia, suma el total'), example: 15000 },
          pago_transferencia: { ...pesos('Solo al cobrar. Junto con el efectivo, suma el total'), example: 8000 },
        },
      },
      CobroEntrada: {
        type: 'object', properties: {
          pago_efectivo: { ...pesos('Junto con la transferencia, suma el total'), example: 8000 },
          pago_transferencia: { ...pesos('Junto con el efectivo, suma el total'), example: 15000 },
        },
      },
    },
  },
};
