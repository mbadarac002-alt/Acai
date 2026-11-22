// Carga datos de ejemplo en un servidor que esté andando, para probar el panel sin cargar todo a mano.
//   npm run demo                      -> usa http://localhost:3000
//   npm run demo -- http://localhost:3001
// Usuario y clave del panel: ADMIN_USER / ADMIN_PASSWORD (por defecto admin / admin).
// Para no mezclar ejemplos con datos reales, se niega a cargar si el servidor ya tiene pedidos, cierres, gastos o delivery.
// Con --forzar los carga igual.

const base = (process.argv.find(a => /^https?:\/\//.test(a)) || 'http://localhost:3000').replace(/\/$/, '');
const forzar = process.argv.includes('--forzar');
const auth = 'Basic ' + Buffer.from(`${process.env.ADMIN_USER || 'admin'}:${process.env.ADMIN_PASSWORD || 'admin'}`).toString('base64');

async function llamar(metodo, ruta, cuerpo, { publica = false } = {}) {
  const r = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(publica ? {} : { Authorization: auth }) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos; try { datos = JSON.parse(texto); } catch { datos = texto; }
  if (!r.ok) throw new Error(`${metodo} ${ruta} -> ${r.status}: ${JSON.stringify(datos)}`);
  return datos;
}
const admin = (m, ruta, cuerpo) => llamar(m, '/api/admin' + ruta, cuerpo);

// Hora local del negocio (Argentina, sin horario de verano).
const hoy = new Date(Date.now() - 3 * 3600 * 1000);
const dia = (atras = 0, adelante = 0) => new Date(hoy.getTime() - atras * 86400000 + adelante * 86400000).toISOString().slice(0, 10);

async function main() {
  console.log(`Servidor: ${base}`);
  let configActual;
  try { configActual = await admin('GET', '/config'); }
  catch (e) {
    console.error(`No pude entrar al panel: ${e.message}\n¿Está andando el servidor? ¿Son correctos ADMIN_USER y ADMIN_PASSWORD?`);
    process.exit(1);
  }

  if (!forzar) {
    const ocupado = [
      ['pedidos mayoristas', (await admin('GET', '/pedidos?eliminados=todos')).length],
      ['pedidos de delivery', (await admin('GET', '/delivery/pedidos?eliminados=todos')).length],
      ['cierres de caja', (await admin('GET', '/caja/cierres?eliminados=todos')).length],
      ['gastos', (await admin('GET', '/caja/gastos?eliminados=todos')).length],
    ].filter(([, n]) => n > 0);
    if (ocupado.length) {
      console.error('Este servidor ya tiene datos (' + ocupado.map(([t, n]) => `${n} ${t}`).join(', ') + ').\n' +
        'Para no mezclar los ejemplos con datos reales no cargo nada. Usá una base vacía (ver instrucciones) o agregá --forzar.');
      process.exit(1);
    }
  }

  // ---- Configuración ----
  await admin('PUT', '/config', {
    precio_balde: 10000, umbral_baldes: 20, descuento_pct: 10, hora_corte: '12:00',
    // Si ya hay un email configurado se respeta; solo se pone uno de ejemplo si estaba vacío.
    ...(configActual.email_propietario ? {} : { email_propietario: 'propietaria@ejemplo.com' }),
    precio_bowl_efectivo: 4000, precio_bowl_transferencia: 4500, precio_bowl_desde: dia(30),
    precio_pote_medio: 6000, precio_pote_kilo: 11000,
  });
  console.log('Configuración: balde $10.000, bowl $4.000/$4.500, potes $6.000/$11.000');

  // ---- Pedidos mayoristas (por la página pública, como los haría un cliente) ----
  const clientes = [
    ['Panadería La Espiga', '27111222', 'Av. Independencia 1500', '223 444-1111'],
    ['Kiosco El Faro', '30222333', 'Calle 14 e/ 21 y 23', '223 444-2222'],
    ['Heladería Polo Sur', '28333444', 'Bv. Marítimo 2200', '223 444-3333'],
  ];
  const mayoristas = [];
  for (const [i, [nombre, dni, direccion, telefono]] of clientes.entries()) {
    const p = await llamar('POST', '/api/pedidos', { nombre, dni, direccion, telefono, cantidad: [4, 12, 8][i], comentarios: i === 1 ? 'Entregar por la puerta lateral' : '' }, { publica: true });
    mayoristas.push(p);
  }
  // Un segundo pedido que lleva a la heladería al umbral de 20 baldes (descuento del 10%).
  mayoristas.push(await llamar('POST', '/api/pedidos', { nombre: clientes[2][0], dni: clientes[2][1], direccion: clientes[2][2], telefono: clientes[2][3], cantidad: 12 }, { publica: true }));
  await admin('PATCH', `/pedidos/${mayoristas[0].pedido_id}`, { estado: 'en_proceso' });
  await admin('PATCH', `/pedidos/${mayoristas[1].pedido_id}`, { estado: 'cobrado', pago_efectivo: mayoristas[1].total / 2, pago_transferencia: mayoristas[1].total / 2 });
  console.log('Mayoristas: 4 pedidos de 3 clientes (uno con descuento, uno cobrado, uno en proceso)');

  // ---- Caja: cierres de los últimos días y gastos generales ----
  const cierre = (pv, atras, bE, bT, gastos, fondo = 5000, extra = {}) => {
    const esperado = fondo + bE * 4000 - gastos;
    return admin('POST', '/caja/cierres', { punto_venta_id: pv, fecha: dia(atras), tipo: 'trabajado', fondo_inicial: fondo, bowls_efectivo: bE, bowls_transferencia: bT, gastos, nota_gastos: gastos ? 'hielo y nafta' : '', efectivo_contado: esperado, ...extra });
  };
  for (const atras of [3, 2, 1]) {
    await cierre(1, atras, 18 + atras, 7, 3000);
    await cierre(3, atras, 9 + atras, 4, 1500);
  }
  await admin('POST', '/caja/cierres', { punto_venta_id: 2, fecha: dia(2), tipo: 'no_trabajado', motivo: 'Lluvia' });
  await cierre(2, 1, 12, 5, 0, 5000, { efectivo_contado: 5000 + 12 * 4000 - 800, nota_diferencia: 'Faltaron $800: vuelto mal dado' });  // un faltante explicado
  await admin('POST', '/caja/gastos', { fecha: dia(3), monto: 120000, categoria_id: 1, nota: '12 baldes de açaí' });
  await admin('POST', '/caja/gastos', { fecha: dia(1), monto: 18000, categoria_id: 2, nota: 'Envases' });
  console.log('Caja: 8 cierres de 3 días (uno no trabajado, uno con faltante) y 2 gastos generales');

  // ---- Delivery ----
  const entrega = dia(0);
  const base_ = { fecha_entrega: entrega };
  const d1 = await admin('POST', '/delivery/pedidos', { ...base_, dni: '31444555', nombre: 'Lucía Fernández', direccion: 'Alsina 2345 4°B', telefono: '223 555-0101', potes_medio: 2, potes_kilo: 1, observaciones: 'Tocar timbre 4B' });
  await admin('POST', '/delivery/pedidos', { ...base_, dni: '32555666', nombre: 'Martín Gómez', direccion: 'Güemes 980', telefono: '223 555-0202', potes_medio: 0, potes_kilo: 2 });
  const d3 = await admin('POST', '/delivery/pedidos', { fecha_entrega: dia(1), dni: '33666777', nombre: 'Sofía Rossi', direccion: 'Colón 3100', telefono: '223 555-0303', potes_medio: 3, potes_kilo: 0, ajuste_tipo: 'cargo', ajuste_monto: 1500, ajuste_motivo: 'Distancia' });
  const d4 = await admin('POST', '/delivery/pedidos', { fecha_entrega: dia(1), dni: '31444555', nombre: 'Lucía Fernández', direccion: 'Alsina 2345 4°B', telefono: '223 555-0101', potes_medio: 2, potes_kilo: 1, ajuste_tipo: 'descuento', ajuste_monto: 3000, ajuste_motivo: 'Familiar' });
  const d5 = await admin('POST', '/delivery/pedidos', { fecha_entrega: dia(2), dni: '34777888', nombre: 'Cumpleaños de Tomás', direccion: 'Rivadavia 1200', telefono: '223 555-0404', potes_medio: 1, potes_kilo: 0, ajuste_tipo: 'descuento', ajuste_monto: 6000, ajuste_motivo: 'Regalo' });
  await admin('PATCH', `/delivery/pedidos/${d1.id}`, { estado: 'entregado' });
  await admin('PATCH', `/delivery/pedidos/${d3.id}`, { estado: 'cobrado', pago_efectivo: 10000, pago_transferencia: 9500 });
  await admin('PATCH', `/delivery/pedidos/${d4.id}`, { estado: 'cobrado', pago_efectivo: 0, pago_transferencia: 20000 });
  await admin('PATCH', `/delivery/pedidos/${d5.id}`, { estado: 'cobrado' });  // total 0: no hay nada que cobrar
  console.log('Delivery: 5 pedidos (uno recibido, uno entregado, tres cobrados: con cargo, con descuento y uno regalado)');

  const r = await admin('GET', `/caja/resumen?desde=${dia(3)}&hasta=${dia(0)}`);
  const p = r.periodos[0];
  console.log(`\nListo. Resumen de los últimos 4 días: ventas totales ${p.ventas_totales}, utilidad relativa ${p.utilidad_relativa}, resultado ${p.resultado}.`);
  console.log(`Abrí ${base}/admin (usuario: ${process.env.ADMIN_USER || 'admin'}).`);
}

main().catch(e => { console.error('Falló la carga:', e.message); process.exit(1); });
