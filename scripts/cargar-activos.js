// Carga 50 pedidos EN CURSO (ninguno entregado) usando la página de verdad: el checkout de la tienda y los
// formularios del panel, contra un servidor que está corriendo. No necesita reiniciar nada: aparecen al instante.
//
//   npm run datos:activos                                  (servidor local: npm start)
//   npm run datos:activos -- --url https://mi-sitio.onrender.com --panel /admin
//
// Qué deja (los productos de cada pedido son al azar):
//   ·  9 para aceptar   · web y cargados en el local, 2 modificados por el cliente (aviso "Modificado")
//   ·  9 programados    · mañana / otros días; uno reprogramado por el cliente y otro por el local
//   · 12 activos        · con descuentos (% y fijo), uno modificado por el local, uno reprogramado ya aceptado,
//                         uno con cambio de método de pago
//   · 10 listos         · mostrador y delivery, algunos marcados "pedido pago", vueltos devueltos y transferidos
//   · 10 enviados       · propina total, propina parcial (resto transferido o en efectivo), vuelto transferido
//                         sin propina, vuelto sin definir, pago justo, transferencia y pago dividido
// Formas de pago: efectivo justo, efectivo con vuelto, transferencia y efectivo + transferencia.
// Usuario y contraseña del panel: ADMIN_USER / ADMIN_PASSWORD (del .env o del entorno).

const config = require('../src/config');
const { createContainer } = require('../src/container');
const { buildSlots } = require('../src/utils/schedule');

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const base = (arg('url') || '').replace(/\/+$/, '');
const SHOP = base || `http://localhost:${config.port}`;
const ADMIN = base ? base + (arg('panel') || '/admin').replace(/\/+$/, '') : `http://localhost:${config.adminPort}`;
const AUTH = `Basic ${Buffer.from(`${config.adminUser}:${config.adminPassword}`).toString('base64')}`;
const pricing = createContainer().pricingService; // solo para calcular totales (mismos precios del menú)

// ---------------------------------------------------------------- utilidades
const problems = [];
const flaw = (msg) => { problems.push(msg); console.log(`   ⚠️  ${msg}`); };
const rand = Math.random;
const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
const pick = (list) => list[Math.floor(rand() * list.length)];

function form(body) {
  const out = new URLSearchParams();
  const add = (key, value) => {
    if (value === undefined || value === null || value === false) return;
    if (typeof value === 'object') Object.entries(value).forEach(([k, v]) => add(`${key}[${k}]`, v));
    else out.append(key, String(value));
  };
  Object.entries(body).forEach(([k, v]) => add(k, v));
  return out;
}

async function http(root, path, { method = 'GET', body, jar, admin = false } = {}) {
  const headers = {};
  if (admin) headers.Authorization = AUTH;
  if (jar?.cookie) headers.Cookie = jar.cookie;
  if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  let res;
  for (let attempt = 1; ; attempt++) {
    try {
      res = await fetch(root + path, { method, headers, body: body ? form(body) : undefined, redirect: 'manual', signal: AbortSignal.timeout(90_000) });
      break;
    } catch (err) {
      // Solo se reintenta lo que no cambia nada (un POST repetido podría duplicar el pedido).
      if (method !== 'GET' || attempt >= 3) throw new Error(`${method} ${path}: ${err.message}`);
    }
  }
  const text = await res.text();
  const cookies = res.headers.getSetCookie?.() || [];
  if (jar && cookies.length) jar.cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  const location = res.headers.get('location') || '';
  if (res.status >= 500) flaw(`${method} ${path} → error ${res.status}`);
  return { status: res.status, location, text };
}
const errorIn = (r) => {
  const q = r.location.match(/[?&]error=([^&#]+)/);
  if (q) return decodeURIComponent(q[1]);
  if (r.status === 422 || r.status >= 400) return (r.text.match(/class="(?:error|notice notice-error)"[^>]*>([^<]+)/) || [])[1] || `HTTP ${r.status}`;
  return null;
};

const NAMES = ['Lucía Fernández', 'Martín Gómez', 'Sofía Rodríguez', 'Juan Pérez', 'Valentina López', 'Mateo Díaz', 'Camila Martínez', 'Tomás Sánchez',
  'Agustina Romero', 'Nicolás Torres', 'Florencia Álvarez', 'Santiago Ruiz', 'Micaela Castro', 'Facundo Morales', 'Julieta Ortiz', 'Bruno Silva',
  'Carolina Núñez', 'Ignacio Herrera', 'Paula Medina', 'Lautaro Aguirre', 'Rocío Benítez', 'Franco Molina', 'Antonella Ramos', 'Gonzalo Vega',
  'Milagros Acosta', 'Joaquín Cabrera', 'Abril Domínguez', 'Ezequiel Sosa', 'Candela Ríos', 'Ramiro Peralta'];
const STREETS = ['Av. San Martín', 'Belgrano', 'Mitre', 'Rivadavia', 'Sarmiento', 'Moreno', 'Av. Libertador', 'Urquiza', 'Alem', 'España'];
const STAFF = ['Lucía', 'Marcos', 'Caro'];
const NOTES = ['Sin wasabi', 'Tocar timbre 2B', 'Sin sésamo', 'Lo pasa a buscar la hija', 'Llamar al llegar'];
const person = () => ({ name: pick(NAMES), phone: `11${int(30000000, 69999999)}`, address: `${pick(STREETS)} ${int(100, 3900)}` });

// Ítems: P(producto, variante, cantidad, salsas, cubiertos) · PR(promo)
const P = (itemId, variantId = null, quantity = 1, sauces = {}, cutlery = {}) => ({ itemType: 'product', itemId, variantId, quantity, sauces, cutlery, notes: '' });
const PR = (itemId, quantity = 1, sauces = {}, cutlery = {}) => ({ itemType: 'promotion', itemId, variantId: null, quantity, sauces, cutlery, notes: '' });
const ROLLS = ['philadelphia', 'new-york', 'california', 'ebi', 'acevichado', 'teriyaki-roll', 'spicy-roll', 'hot-phila', 'hot-maracuya', 'veggie-palta', 'veggie-mango'];
const SINGLES = ['bastones-salmon', 'langostinos-tempura', 'gyozas', 'niguiri-salmon', 'niguiri-langostino', 'sashimi-salmon', 'geisha', 'temaki-phila', 'temaki-langostino', 'wok-pollo', 'wok-langostinos', 'wok-veggie'];
const DRINKS = ['gaseosa', 'agua'];
const roll = () => (rand() < 0.65 ? P(pick(ROLLS), 'x10', 1, pick([{}, { soja: 1 }, { soja: 2 }, { soja: 2, teriyaki: 1 }]), pick([{}, { palitos: 2 }])) : P(pick(ROLLS), 'x5', 1, pick([{}, { soja: 1 }])));
const SHAPES = [
  () => [roll()],
  () => [roll(), P(pick(DRINKS))],
  () => [roll(), roll(), P(pick(DRINKS), null, 2)],
  () => [P(pick(SINGLES)), roll()],
  () => [P(pick(SINGLES), null, int(1, 2)), P(pick(DRINKS))],
  () => [P(pick(['poke-salmon', 'poke-veggie']), pick(['chica', 'grande'])), P(pick(DRINKS))],
  () => [PR('combo-20', 1, { soja: 2 }, { palitos: 2 })],
  () => [PR('combo-20', 1, { soja: 2, maracuya: 1 }, { palitos: 2 }), P(pick(SINGLES)), P('gaseosa', null, 2)],
  () => [PR('combo-40', 1, { soja: 4, spicy: 1 }, { palitos: 4 }), P(pick(DRINKS), null, int(2, 4))],
  () => [roll(), roll(), roll(), P(pick(SINGLES)), P(pick(DRINKS), null, 3)],
];
function someItems() {
  const seen = new Set();
  return pick(SHAPES)().filter((it) => { const k = `${it.itemId}/${it.variantId}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
const totalOf = async (items, delivery) => (await pricing.price({ items }, { deliveryMethod: delivery ? 'delivery' : 'retiro', lenient: true })).total;

// Turnos para programar: los que hoy ofrece la tienda (mismo horario de atención que el servidor).
const SLOTS = buildSlots(config.schedule).flatMap((d) => d.times.map((time) => ({ whenDay: d.date, whenTime: time, title: d.title })));
const laterSlots = SLOTS.filter((s) => s.title !== 'Hoy');
const slotOn = (title) => pick(laterSlots.filter((s) => s.title === title).length ? laterSlots.filter((s) => s.title === title) : laterSlots);
const slotOtherDay = () => pick(laterSlots.filter((s) => s.title !== 'Mañana').length ? laterSlots.filter((s) => s.title !== 'Mañana') : laterSlots);

// ---------------------------------------------------------------- el cliente (tienda)
async function webOrder(spec, label) {
  const { delivery, pay, when } = spec;
  const who = person();
  const items = someItems();
  const jar = {};
  await http(SHOP, '/', { jar });
  for (const it of items) {
    const r = await http(SHOP, '/carrito/items', { method: 'POST', jar, body: { itemType: it.itemType, itemId: it.itemId, variantId: it.variantId || '', quantity: it.quantity, sauces: it.sauces, cutlery: it.cutlery } });
    if (r.status !== 302) flaw(`${label}: no se pudo agregar ${it.itemId} al carrito (${errorIn(r)})`);
  }
  if (when) await http(SHOP, '/carrito/horario', { method: 'POST', jar, body: { when: 'later', ...when } });
  const total = await totalOf(items, delivery);
  const given = Math.ceil(total / 10000) * 10000 + (total % 10000 === 0 ? 5000 : pick([0, 0, 5000, 10000]));
  // "No me alcanza el efectivo": una parte en efectivo y el resto por transferencia.
  const splitCash = pay === 'dividido' ? Math.max(1000, Math.floor((total * 0.6) / 1000) * 1000) : undefined;
  const r = await http(SHOP, '/pedidos', {
    method: 'POST', jar,
    body: {
      name: who.name, phone: who.phone, deliveryMethod: delivery ? 'delivery' : 'retiro', address: delivery ? who.address : '',
      paymentMethod: pay === 'transferencia' ? 'transferencia' : 'efectivo',
      cashGiven: splitCash || (pay === 'vuelto' ? given : undefined), transferPart: splitCash ? total - splitCash : undefined,
    },
  });
  const id = (r.location.match(/\/pedidos\/([A-F0-9]{8})/) || [])[1];
  if (!id) { flaw(`${label}: el checkout no creó el pedido (${errorIn(r) || r.status})`); return null; }
  return { id, jar, total, label, delivery, who, change: pay === 'vuelto' ? given - total : 0, done: 0 };
}

/** El cliente agrega algo desde "Modificar pedido": en el panel queda el aviso "Modificado". */
async function clientModify(o, extra) {
  const page = await http(SHOP, `/pedidos/${o.id}/modificar`, { jar: o.jar });
  const initial = page.text.match(/data-editor-initial>([\s\S]*?)<\/script>/);
  if (!initial) { flaw(`${o.label}: no abrió "Modificar pedido"`); return; }
  const whenDay = (page.text.match(/name="whenDay" value="([^"]+)" checked/) || [])[1];
  const whenTime = (page.text.match(/name="whenTime" value="([^"]+)" checked/) || [])[1];
  const later = /name="when" value="later" checked/.test(page.text);
  const r = await http(SHOP, `/pedidos/${o.id}/modificar`, {
    method: 'POST', jar: o.jar,
    body: { items: JSON.stringify([...JSON.parse(initial[1]), extra]), deliveryMethod: o.delivery ? 'delivery' : 'retiro', when: later ? 'later' : 'now', whenDay, whenTime },
  });
  if (!/modificado=1/.test(r.location)) flaw(`${o.label}: la modificación del cliente falló (${errorIn(r)})`);
}

async function clientReschedule(o, when) {
  const r = await http(SHOP, `/pedidos/${o.id}/reprogramar`, { method: 'POST', jar: o.jar, body: { when: 'later', ...when } });
  if (!/reprogramado=1/.test(r.location)) flaw(`${o.label}: el cliente no pudo reprogramar (${errorIn(r)})`);
}

// ---------------------------------------------------------------- el local (panel)
async function localOrder(spec, label) {
  const { delivery, pay, accept = true, when, discount } = spec;
  const who = person();
  const items = someItems();
  const total = await totalOf(items, delivery);
  const given = Math.ceil(total / 10000) * 10000 + (total % 10000 === 0 ? 5000 : pick([0, 0, 5000, 10000]));
  const half = Math.max(1000, Math.floor((total * 0.5) / 1000) * 1000);
  const by = pick(STAFF);
  const body = {
    deliveryMethod: delivery ? 'delivery' : 'retiro', name: delivery || rand() < 0.6 ? who.name : '', phone: delivery ? who.phone : '',
    address: delivery ? who.address : '', items: JSON.stringify(items), payTouched: '1', notes: rand() < 0.3 ? pick(NOTES) : '',
    payMode: pay === 'transferencia' ? 'transferencia' : pay === 'dividido' ? 'dividido' : 'efectivo',
    payCash: pay === 'dividido' ? half : undefined, payTransfer: pay === 'dividido' ? total - half : undefined,
    cashGiven: pay === 'vuelto' ? given : undefined, accept: accept ? '1' : undefined,
    when: when ? 'later' : 'now', ...(when || {}), by,
    ...(discount ? { discountKind: discount.kind, discountValue: discount.value, discountReason: discount.reason } : {}),
  };
  const r = await http(ADMIN, `/pedidos/nuevo?filtro=pendientes&canal=${delivery ? 'delivery' : 'mostrador'}`, { method: 'POST', admin: true, body });
  const id = (r.location.match(/#pedido-([A-F0-9]{8})/) || [])[1];
  if (!id) { flaw(`${label}: no se pudo cargar en el panel (${errorIn(r) || r.status})`); return null; }
  return { id, total, label, delivery, who, by, change: pay === 'vuelto' ? given - total : 0, done: accept && !when ? 1 : 0 };
}

async function act(o, action, body = {}) {
  const r = await http(ADMIN, `/pedidos/${o.id}/${action}?filtro=todos&canal=todos`, { method: 'POST', admin: true, body });
  const err = errorIn(r);
  if (err) flaw(`${o.label}: "${action}" falló → ${err}`);
  return !err;
}
/** Lleva el pedido hasta una etapa: activo | listo | enviado (nunca "entregado"). */
async function advance(o, stage) {
  const steps = ['aceptar', 'listo', 'enviado'];
  const upto = { activo: 1, listo: 2, enviado: 3 }[stage] || 0;
  for (const s of steps.slice(o.done, upto)) await act(o, s, { by: pick(STAFF) });
  o.done = Math.max(o.done, upto);
}
/** Qué se hace con el vuelto: { mode: 'efectivo' | 'transferencia' | 'propina', tip, rest, courier }. */
async function settle(o, data) {
  const r = await http(ADMIN, `/caja/pedidos/${o.id}/vuelto`, { method: 'POST', admin: true, body: { back: '/caja', by: pick(STAFF), ...data } });
  const err = errorIn(r);
  if (err) flaw(`${o.label}: vuelto (${data.mode}) falló → ${err}`);
}
/** El local modifica el pedido desde "Editar" (agrega un producto). */
async function localModify(o, extra) {
  const page = await http(ADMIN, `/pedidos/${o.id}/editar`, { admin: true });
  const initial = page.text.match(/data-editor-initial>([\s\S]*?)<\/script>/);
  if (!initial) { flaw(`${o.label}: no abrió "Editar pedido" en el panel`); return; }
  const r = await http(ADMIN, `/pedidos/${o.id}/editar?filtro=activos&canal=todos`, {
    method: 'POST', admin: true,
    body: { items: JSON.stringify([...JSON.parse(initial[1]), extra]), deliveryMethod: o.delivery ? 'delivery' : 'retiro', name: o.who.name, phone: o.delivery ? o.who.phone : '', address: o.delivery ? o.who.address : '', by: o.by || pick(STAFF) },
  });
  const err = errorIn(r);
  if (err || !/msg=/.test(r.location)) flaw(`${o.label}: la modificación del local falló (${err || r.status})`);
}

// ---------------------------------------------------------------- los 50 pedidos
// via: web | local · pay: efectivo (justo) | vuelto | transferencia | dividido · stage: hasta dónde llega.
// then(o): lo que se hace después con ese pedido (descuento, propina, modificar, reprogramar...).
const TIP = (o, part) => Math.max(500, Math.min(o.change, part));
const PLAN = [
  // --- Para aceptar (9)
  { via: 'web', delivery: false, pay: 'efectivo' },
  { via: 'web', delivery: true, pay: 'vuelto' },
  { via: 'web', delivery: true, pay: 'transferencia' },
  { via: 'web', delivery: false, pay: 'dividido' },
  { via: 'web', delivery: true, pay: 'vuelto', note: 'el cliente agrega bebidas', then: (o) => clientModify(o, P('gaseosa', null, 2)) },
  { via: 'web', delivery: false, pay: 'transferencia', note: 'el cliente agrega un roll', then: (o) => clientModify(o, P('california', 'x5')) },
  { via: 'local', delivery: false, pay: 'efectivo', accept: false },
  { via: 'local', delivery: true, pay: 'vuelto', accept: false },
  { via: 'web', delivery: false, pay: 'vuelto' },
  // --- Programados (9)
  { via: 'web', delivery: false, pay: 'transferencia', when: () => slotOn('Mañana') },
  { via: 'web', delivery: true, pay: 'vuelto', when: () => slotOn('Mañana') },
  { via: 'web', delivery: true, pay: 'efectivo', when: slotOtherDay },
  { via: 'web', delivery: false, pay: 'dividido', when: () => slotOn('Mañana') },
  { via: 'web', delivery: true, pay: 'transferencia', when: () => slotOn('Mañana'), note: 'el cliente lo reprograma', then: (o) => clientReschedule(o, slotOtherDay()) },
  { via: 'web', delivery: false, pay: 'efectivo', when: () => slotOn('Mañana'), note: 'el local lo reprograma', then: (o) => act(o, 'reprogramar', { when: 'later', ...slotOtherDay(), by: 'Caro', note: 'Pidió cambiarlo por teléfono' }) },
  { via: 'local', delivery: true, pay: 'transferencia', when: () => slotOn('Mañana') },
  { via: 'local', delivery: false, pay: 'vuelto', when: slotOtherDay },
  { via: 'local', delivery: false, pay: 'dividido', when: () => slotOn('Mañana') },
  // --- Activos (12)
  { via: 'web', delivery: false, pay: 'efectivo', stage: 'activo' },
  { via: 'web', delivery: true, pay: 'vuelto', stage: 'activo' },
  { via: 'web', delivery: true, pay: 'transferencia', stage: 'activo' },
  { via: 'web', delivery: false, pay: 'dividido', stage: 'activo' },
  { via: 'local', delivery: false, pay: 'efectivo', stage: 'activo', note: 'descuento 10% al cargarlo', discount: { kind: 'porcentaje', value: 10, reason: 'Cliente frecuente' } },
  { via: 'local', delivery: true, pay: 'vuelto', stage: 'activo' },
  { via: 'local', delivery: true, pay: 'dividido', stage: 'activo' },
  { via: 'local', delivery: false, pay: 'transferencia', stage: 'activo', note: 'descuento fijo $ 2.000', then: (o) => act(o, 'descuento', { discountKind: 'fijo', discountValue: '2000', discountReason: 'Cortesía del local', by: 'Lucía' }) },
  { via: 'web', delivery: true, pay: 'efectivo', stage: 'activo', note: 'descuento 15% por demora', then: (o) => act(o, 'descuento', { discountKind: 'porcentaje', discountValue: '15', discountReason: 'Demora en la entrega', by: 'Marcos' }) },
  { via: 'local', delivery: false, pay: 'efectivo', stage: 'activo', note: 'el local le agrega un agua', then: (o) => localModify(o, P('agua', null, 1)) },
  { via: 'web', delivery: false, pay: 'transferencia', stage: 'activo', note: 'reprogramado ya aceptado', then: (o) => act(o, 'reprogramar', { when: 'later', ...slotOn('Mañana'), by: 'Lucía', note: 'Lo retira mañana' }) },
  { via: 'local', delivery: true, pay: 'efectivo', stage: 'activo', note: 'cambia a transferencia', then: (o) => act(o, 'pago', { efectivo: '0', transferencia: String(o.total) }) },
  // --- Listos para entregar (10)
  { via: 'web', delivery: false, pay: 'efectivo', stage: 'listo' },
  { via: 'web', delivery: false, pay: 'vuelto', stage: 'listo', note: 'vuelto devuelto en efectivo', then: (o) => settle(o, { mode: 'efectivo' }) },
  { via: 'local', delivery: false, pay: 'vuelto', stage: 'listo', note: 'vuelto transferido al cliente', then: (o) => settle(o, { mode: 'transferencia' }) },
  { via: 'web', delivery: true, pay: 'vuelto', stage: 'listo' },
  { via: 'local', delivery: true, pay: 'transferencia', stage: 'listo', note: 'marcado pago', then: (o) => act(o, 'pagado') },
  { via: 'web', delivery: false, pay: 'transferencia', stage: 'listo', note: 'marcado pago', then: (o) => act(o, 'pagado') },
  { via: 'local', delivery: false, pay: 'dividido', stage: 'listo' },
  { via: 'web', delivery: true, pay: 'dividido', stage: 'listo' },
  { via: 'local', delivery: false, pay: 'efectivo', stage: 'listo', note: 'marcado pago', then: (o) => act(o, 'pagado') },
  { via: 'local', delivery: true, pay: 'vuelto', stage: 'listo' },
  // --- Enviados (10): todos delivery
  { via: 'web', delivery: true, pay: 'vuelto', stage: 'enviado', note: 'todo el vuelto de propina (Juan)', then: (o) => settle(o, { mode: 'propina', tip: String(o.change), courier: 'Juan' }) },
  { via: 'local', delivery: true, pay: 'vuelto', stage: 'enviado', note: 'propina + resto transferido (Mica)', then: (o) => settle(o, { mode: 'propina', tip: String(TIP(o, 1000)), rest: 'transferencia', courier: 'Mica' }) },
  { via: 'web', delivery: true, pay: 'vuelto', stage: 'enviado', note: 'propina + resto en efectivo (Pedro)', then: (o) => settle(o, { mode: 'propina', tip: String(TIP(o, 500)), rest: 'efectivo', courier: 'Pedro' }) },
  { via: 'local', delivery: true, pay: 'vuelto', stage: 'enviado', note: 'vuelto transferido, sin propina', then: (o) => settle(o, { mode: 'transferencia' }) },
  { via: 'web', delivery: true, pay: 'vuelto', stage: 'enviado', note: 'vuelto sin definir' },
  { via: 'web', delivery: true, pay: 'efectivo', stage: 'enviado', note: 'marcado pago', then: (o) => act(o, 'pagado') },
  { via: 'local', delivery: true, pay: 'transferencia', stage: 'enviado', note: 'marcado pago', then: (o) => act(o, 'pagado') },
  { via: 'web', delivery: true, pay: 'dividido', stage: 'enviado' },
  { via: 'local', delivery: true, pay: 'vuelto', stage: 'enviado', note: 'propina (Juan) y marcado pago', then: async (o) => { await settle(o, { mode: 'propina', tip: String(TIP(o, 2000)), rest: 'transferencia', courier: 'Juan' }); await act(o, 'pagado'); } },
  { via: 'web', delivery: true, pay: 'transferencia', stage: 'enviado' },
];

async function tabCounts() {
  const out = {};
  for (const tab of ['programados', 'pendientes', 'activos', 'listos', 'enviados', 'entregados']) {
    const page = (await http(ADMIN, `/?filtro=${tab}&canal=todos`, { admin: true })).text;
    out[tab] = new Set(page.match(/id="pedido-[A-F0-9]{8}"/g) || []).size;
  }
  return out;
}

async function main() {
  console.log(`🛒 Tienda: ${SHOP}\n🔐 Panel:  ${ADMIN}`);
  const ping = await http(ADMIN, '/', { admin: true }).catch(() => null);
  if (!ping) throw new Error(`No responde ${ADMIN}. ¿Está corriendo el servidor?`);
  if (ping.status === 401) throw new Error('El panel rechazó el usuario/contraseña (ADMIN_USER / ADMIN_PASSWORD).');
  if (!laterSlots.length) throw new Error('No hay horarios para programar (revisá HORARIO_PEDIDOS).');
  const before = await tabCounts();
  const t0 = Date.now();
  let created = 0;

  for (const [i, spec] of PLAN.entries()) {
    const when = spec.when ? spec.when() : null;
    const where = spec.when ? 'programado' : spec.stage || 'para aceptar';
    const label = `${String(i + 1).padStart(2, '0')} ${where} · ${spec.via} · ${spec.delivery ? 'delivery' : 'mostrador'} · ${spec.pay}${spec.note ? ` · ${spec.note}` : ''}`;
    const o = spec.via === 'web' ? await webOrder({ ...spec, when }, label) : await localOrder({ ...spec, when }, label);
    if (!o) continue;
    created++;
    if (spec.stage) await advance(o, spec.stage);
    if (spec.then) await spec.then(o);
    console.log(`   ✔ ${label}`);
  }

  const after = await tabCounts();
  const delta = (k) => after[k] - before[k];
  console.log(`\n✅ ${created} pedidos cargados en ${((Date.now() - t0) / 1000).toFixed(0)} s. En el panel ahora:`);
  console.log(`   Programados ${after.programados} (+${delta('programados')}) · Para aceptar ${after.pendientes} (+${delta('pendientes')}) · Activos ${after.activos} (+${delta('activos')}) · `
    + `Listos ${after.listos} (+${delta('listos')}) · Enviados ${after.enviados} (+${delta('enviados')}) · Entregados ${after.entregados} (+${delta('entregados')})`);
  if (problems.length) { console.log(`\n⚠️  ${problems.length} problema(s):\n - ${problems.join('\n - ')}`); process.exitCode = 1; } else console.log('👍 Sin errores.');
}

main().catch((err) => { console.error(`❌ ${err.message}`); process.exit(1); });
