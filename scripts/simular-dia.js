// Simula una jornada de trabajo contra el servidor que está corriendo (npm start), usando las mismas
// pantallas y formularios que el local y los clientes. Todo queda guardado (datos/db.json) como si fuera real:
// después se borra con  npm run datos:borrar  (con el servidor parado).
//
//   npm run simular
//
// Caja 1 (cerrada, 20 pedidos entregados, se cierra con EXCEDENTE: se cuenta de más) ·
// Caja 2 (queda abierta, 20 pedidos en todos los estados; sus sobrantes/restantes de cobro dan exactamente +$ 340).
// Pedidos aleatorios: chicos y grandes, para ahora y programados, retiro y delivery, efectivo, transferencia,
// efectivo + transferencia, con vuelto, sobrante y restante. Vueltos: quitados (devueltos en efectivo),
// transferidos al cliente, con propina al repartidor (todo o una parte) y sin definir. Al final revisa las pantallas
// y comprueba los números del arqueo y de las propinas.
//
// Si es de madrugada (fuera del horario de pedidos) arrancá el servidor con HORARIO_PEDIDOS=00:00-23:59
// para poder simular pedidos programados.

const config = require('../src/config');
const { createContainer } = require('../src/container');

const SHOP = `http://localhost:${config.port}`;
const ADMIN = `http://localhost:${config.adminPort}`;
const AUTH = `Basic ${Buffer.from(`${config.adminUser}:${config.adminPassword}`).toString('base64')}`;
const pricing = createContainer().pricingService; // solo para calcular totales (precios del menú)

// ---------------------------------------------------------------- utilidades
const problems = [];
const timings = [];
const flaw = (msg) => { problems.push(msg); console.log(`   ⚠️  ${msg}`); };
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const money = (n) => `$ ${Math.round(n).toLocaleString('es-AR')}`;
let seed = 20261215;
const rand = () => { seed = (seed * 1664525 + 1013904223) % 2 ** 32; return seed / 2 ** 32; };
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

async function http(base, path, { method = 'GET', body, jar, admin = false } = {}) {
  const headers = {};
  if (admin) headers.Authorization = AUTH;
  if (jar?.cookie) headers.Cookie = jar.cookie;
  if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const t0 = performance.now();
  const res = await fetch(base + path, { method, headers, body: body ? form(body) : undefined, redirect: 'manual' });
  const text = await res.text();
  const ms = performance.now() - t0;
  const cookies = res.headers.getSetCookie?.() || [];
  if (jar && cookies.length) jar.cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  timings.push({ url: `${admin ? 'admin' : 'web'} ${method} ${path.replace(/[A-F0-9]{8}/g, ':id').split('?')[0]}`, ms, status: res.status, kb: text.length / 1024 });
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

/** Turno "en N minutos" redondeado a la media hora → { whenDay, whenTime }. */
function slot(minutes) {
  const d = new Date(Date.now() + minutes * 60_000);
  d.setSeconds(0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 30) * 30);
  return { whenDay: d.toLocaleDateString('sv-SE'), whenTime: hhmm(d) };
}

// Ítems: P(producto, variante, cantidad, salsas, cubiertos) · PR(promo)
const P = (itemId, variantId = null, quantity = 1, sauces = {}, cutlery = {}) => ({ itemType: 'product', itemId, variantId, quantity, sauces, cutlery, notes: '' });
const PR = (itemId, quantity = 1, sauces = {}, cutlery = {}) => ({ itemType: 'promotion', itemId, variantId: null, quantity, sauces, cutlery, notes: '' });
const totalOf = async (items, delivery) => (await pricing.price({ items }, { deliveryMethod: delivery ? 'delivery' : 'retiro', lenient: true })).total;

const NAMES = ['Lucía Fernández', 'Martín Gómez', 'Sofía Rodríguez', 'Juan Pérez', 'Valentina López', 'Mateo Díaz', 'Camila Martínez', 'Tomás Sánchez',
  'Agustina Romero', 'Nicolás Torres', 'Florencia Álvarez', 'Santiago Ruiz', 'Micaela Castro', 'Facundo Morales', 'Julieta Ortiz', 'Bruno Silva',
  'Carolina Núñez', 'Ignacio Herrera', 'Paula Medina', 'Lautaro Aguirre', 'Rocío Benítez', 'Franco Molina', 'Antonella Ramos', 'Gonzalo Vega'];
const STREETS = ['Av. San Martín', 'Belgrano', 'Mitre', 'Rivadavia', 'Sarmiento', 'Moreno', 'Av. Libertador', 'Urquiza', 'Alem', 'España'];
const person = () => ({ name: pick(NAMES), phone: `11${Math.floor(10000000 + rand() * 89999999)}`, address: `${pick(STREETS)} ${100 + Math.floor(rand() * 3800)}` });

// Pedidos chicos, medianos y grandes.
const SMALL = [
  () => [P('california', 'x5'), P('agua')],
  () => [P('philadelphia', 'x5', 1, { soja: 1 })],
  () => [P('temaki-phila'), P('gaseosa')],
  () => [P('niguiri-salmon', null, 2), P('geisha')],
  () => [P('gyozas', null, 1, { soja: 2 })],
];
const MEDIUM = [
  () => [P('philadelphia', 'x10', 1, { soja: 2, teriyaki: 1 }, { palitos: 2 }), P('gaseosa')],
  () => [PR('combo-20', 1, { soja: 2, maracuya: 1 }, { palitos: 2 })],
  () => [P('wok-pollo'), P('hot-phila', 'x10', 1, { teriyaki: 2 }), P('agua', null, 2)],
  () => [P('poke-salmon', 'grande'), P('ebi', 'x10', 1, { soja: 2 })],
  () => [P('acevichado', 'x10', 1, { spicy: 1, soja: 1 }, { palitos: 2 }), P('langostinos-tempura')],
];
const LARGE = [
  () => [PR('combo-40', 2, { soja: 6, maracuya: 2, spicy: 2 }, { palitos: 6 }), P('gaseosa', null, 4)],
  () => [PR('combo-20', 2, { soja: 4 }, { palitos: 4 }), P('wok-langostinos'), P('temaki-langostino', null, 2), P('gaseosa', null, 3)],
  () => [P('philadelphia', 'x10', 3, { soja: 6 }, { palitos: 6 }), P('hot-maracuya', 'x10', 2, { maracuya: 4 }), P('bastones-salmon', null, 2)],
];
const someItems = () => (rand() < 0.35 ? pick(SMALL) : rand() < 0.75 ? pick(MEDIUM) : pick(LARGE))();

// ---------------------------------------------------------------- acciones del cliente (web)
async function webOrder({ who = person(), items = someItems(), delivery = rand() < 0.5, pay = 'efectivo', cashGiven, splitCash, when = null, label }) {
  const jar = {};
  await http(SHOP, '/', { jar });
  for (const it of items) {
    const r = await http(SHOP, '/carrito/items', { method: 'POST', jar, body: { itemType: it.itemType, itemId: it.itemId, variantId: it.variantId || '', quantity: it.quantity, sauces: it.sauces, cutlery: it.cutlery } });
    if (r.status !== 302) flaw(`${label}: no se pudo agregar ${it.itemId} al carrito (${errorIn(r)})`);
  }
  if (when !== null) {
    const r = await http(SHOP, '/carrito/horario', { method: 'POST', jar, body: { when: 'later', ...slot(when) } });
    if (errorIn(r) || /no está disponible/.test(r.text)) flaw(`${label}: no aceptó el horario programado`);
  }
  const total = await totalOf(items, delivery);
  // Efectivo que no alcanza → el resto por transferencia (lo que hace el popup "¿Con cuánto abonás?").
  const transferPart = splitCash ? total - splitCash : undefined;
  const r = await http(SHOP, '/pedidos', {
    method: 'POST', jar,
    body: {
      name: who.name, phone: who.phone, deliveryMethod: delivery ? 'delivery' : 'retiro', address: delivery ? who.address : '',
      paymentMethod: pay, cashGiven: splitCash || cashGiven, transferPart,
    },
  });
  const id = (r.location.match(/\/pedidos\/([A-F0-9]{8})/) || [])[1];
  if (!id) { flaw(`${label}: el checkout no creó el pedido (${errorIn(r) || r.status})`); return null; }
  const page = await http(SHOP, `/pedidos/${id}?nuevo=1`, { jar });
  if (!/data-track-url/.test(page.text)) flaw(`${label}: la página del pedido no muestra el link de seguimiento`);
  return { id, jar, total, label, delivery };
}

/** El cliente agrega algo desde "Modificar pedido". */
async function clientModify(o, extra) {
  const page = await http(SHOP, `/pedidos/${o.id}/modificar`, { jar: o.jar });
  const initial = page.text.match(/data-editor-initial>([\s\S]*?)<\/script>/);
  if (!initial) { flaw(`${o.label}: no abrió "Modificar pedido"`); return; }
  const lines = JSON.parse(initial[1]);
  const whenDay = (page.text.match(/name="whenDay" value="([^"]+)" checked/) || [])[1];
  const whenTime = (page.text.match(/name="whenTime" value="([^"]+)" checked/) || [])[1];
  const later = /name="when" value="later" checked/.test(page.text);
  const r = await http(SHOP, `/pedidos/${o.id}/modificar`, {
    method: 'POST', jar: o.jar,
    body: { items: JSON.stringify([...lines, extra]), deliveryMethod: o.delivery ? 'delivery' : 'retiro', when: later ? 'later' : 'now', whenDay, whenTime },
  });
  if (!/modificado=1/.test(r.location)) flaw(`${o.label}: la modificación del cliente falló (${errorIn(r)})`);
}

async function clientReschedule(o, minutes) {
  const r = await http(SHOP, `/pedidos/${o.id}/reprogramar`, { method: 'POST', jar: o.jar, body: { when: 'later', ...slot(minutes) } });
  if (!/reprogramado=1/.test(r.location)) flaw(`${o.label}: el cliente no pudo reprogramar (${errorIn(r)})`);
}

// ---------------------------------------------------------------- acciones del local (admin)
async function localOrder({ who = person(), items = someItems(), delivery = rand() < 0.4, pay = { mode: 'efectivo' }, accept = true, when = null, discount = null, by = pick(['Lucía', 'Marcos', 'Caro']), label }) {
  const body = {
    deliveryMethod: delivery ? 'delivery' : 'retiro', name: delivery || rand() < 0.5 ? who.name : '', phone: delivery ? who.phone : '',
    address: delivery ? who.address : '', items: JSON.stringify(items), payTouched: '1',
    payMode: pay.mode, payCash: pay.cash, payTransfer: pay.transfer, cashGiven: pay.given, accept: accept ? '1' : undefined,
    when: when === null ? 'now' : 'later', ...(when === null ? {} : slot(when)), by,
    ...(discount ? { discountKind: discount.kind, discountValue: discount.value, discountReason: discount.reason, discountNote: discount.note } : {}),
  };
  const r = await http(ADMIN, `/pedidos/nuevo?filtro=pendientes&canal=${delivery ? 'delivery' : 'mostrador'}`, { method: 'POST', admin: true, body });
  const id = (r.location.match(/#pedido-([A-F0-9]{8})/) || [])[1];
  if (!id) { flaw(`${label}: no se pudo cargar en el panel (${errorIn(r) || r.status})`); return null; }
  // Cargado con "aceptar al guardar" (y sin esperar un horario programado): ya está en Activos.
  return { id, total: await totalOf(items, delivery), label, delivery, done: accept && (when === null || when < 90) ? 1 : 0 };
}

async function act(o, action, body = {}) {
  if (!o) return;
  const r = await http(ADMIN, `/pedidos/${o.id}/${action}?filtro=todos&canal=todos`, { method: 'POST', admin: true, body });
  const err = errorIn(r);
  if (err) flaw(`${o.label}: "${action}" falló → ${err}`);
  return r;
}
/** Lleva el pedido hasta una etapa: activo | listo | enviado | entregado. */
async function advance(o, stage) {
  if (!o) return;
  const steps = ['aceptar', 'listo', ...(o.delivery ? ['enviado'] : []), 'pagado', 'entregado'];
  const upto = { activo: 1, listo: 2, enviado: o.delivery ? 3 : 2, entregado: steps.length }[stage];
  for (const s of steps.slice(o.done || 0, upto)) await act(o, s);
  o.done = Math.max(o.done || 0, upto);
}
const setPaid = (o, efectivo, transferencia = 0) => act(o, 'pago', { efectivo, transferencia });

async function cashForm(path, body, what) {
  const r = await http(ADMIN, path, { method: 'POST', admin: true, body });
  const err = errorIn(r);
  if (err) flaw(`${what}: ${err}`);
  return r;
}
async function expected() {
  const page = (await http(ADMIN, '/caja', { admin: true })).text;
  const get = (m) => Number((page.match(new RegExp(`data-method="${m}" data-expected="([\\d.]+)"`)) || [])[1]);
  return { cash: get('cash'), transfer: get('transfer'), sessionId: (page.match(/action="\/caja\/([A-F0-9]{8})\/cerrar"/) || [])[1] };
}

// ---------------------------------------------------------------- vueltos y propinas
const COURIERS = ['Juan', 'Mica', 'Pedro'];
const tipsExpected = {}; // repartidor → total
let changeTransferred = 0;
let deliveryChanges = 0;
async function settle(o, data) {
  const r = await http(ADMIN, `/caja/pedidos/${o.id}/vuelto`, { method: 'POST', admin: true, body: { back: '/caja', ...data } });
  const err = errorIn(r);
  if (err) { flaw(`${o.label}: vuelto (${data.mode}) falló → ${err}`); return false; }
  return true;
}
/** Decide al azar qué se hace con el vuelto (allowPending: puede quedar sin definir). */
async function randomSettle(o, allowPending) {
  if (!(o.change > 0) || o.settled) return;
  let r = rand();
  // Los deliveries con vuelto alternan propina / transferido / quitado, así siempre hay propinas para ver.
  if (o.delivery) r = [0.9, 0.4, 0.9, 0.1][deliveryChanges++ % 4];
  if (allowPending && !o.delivery && r < 0.2) { o.settled = 'sin definir'; return; }
  if (r < 0.3) { if (await settle(o, { mode: 'efectivo' })) o.settled = 'quitado'; return; }
  if (r < 0.5 || !o.delivery) { if (await settle(o, { mode: 'transferencia' })) { o.settled = 'transferido'; changeTransferred += o.change; } return; }
  // Propina al repartidor: todo el vuelto o una parte; el resto se transfiere o se devuelve en efectivo.
  const courier = pick(COURIERS);
  const options = [o.change, 500, 1000, 2000, 3000].filter((n) => n <= o.change);
  const tip = pick(options);
  const rest = rand() < 0.6 ? 'transferencia' : 'efectivo';
  if (await settle(o, { mode: 'propina', tip: String(tip), rest, courier })) {
    o.settled = `propina ${tip} (${courier})`;
    tipsExpected[courier] = (tipsExpected[courier] || 0) + tip;
    if (rest === 'transferencia') changeTransferred += o.change - tip;
  }
}

/** Un pedido aleatorio. kind: efectivo | vuelto | transferencia | split | dividido. */
async function randomOrder(label, { kind, stage, delivery = rand() < 0.5, when = null }) {
  const items = someItems();
  const total = await totalOf(items, delivery);
  const given = Math.ceil(total / 10000) * 10000 + pick([0, 5000, 10000]);
  const viaWeb = kind !== 'dividido' && rand() < 0.6;
  let o;
  if (viaWeb) {
    o = await webOrder({
      label, items, delivery, when,
      pay: kind === 'transferencia' ? 'transferencia' : 'efectivo',
      cashGiven: kind === 'vuelto' ? given : undefined,
      splitCash: kind === 'split' ? Math.floor(total * 0.6 / 1000) * 1000 : undefined,
    });
  } else {
    const half = Math.floor(total * 0.5 / 1000) * 1000;
    const pay = kind === 'transferencia' ? { mode: 'transferencia' }
      : kind === 'dividido' || kind === 'split' ? { mode: 'dividido', cash: half, transfer: total - half }
      : kind === 'vuelto' ? { mode: 'efectivo', given } : { mode: 'efectivo' };
    o = await localOrder({ label, items, delivery, pay, accept: stage !== 'pendiente', when });
  }
  if (!o) return null;
  o.kind = kind;
  o.change = kind === 'vuelto' && given > total ? given - total : 0;
  // La propina solo se carga con el pedido ENVIADO: los deliveries con vuelto se definen en viaje, antes de entregarlos.
  if (stage === 'entregado' && o.delivery && o.change > 0) { await advance(o, 'enviado'); await randomSettle(o, false); }
  if (stage && stage !== 'pendiente') await advance(o, stage);
  return o;
}

/** Sobrantes (+) y restantes (−) de cobro: se cargan con "Cambiar pago" en pedidos en efectivo sin vuelto. */
async function applyDiffs(orders, diffs) {
  const pool = orders.filter((o) => o.kind === 'efectivo' && o.stageDone === 'entregado');
  diffs.forEach((d, i) => { if (!pool[i]) flaw(`No hay pedidos para cargar el ${d > 0 ? "sobrante" : "restante"} ${d}`); });
  for (let i = 0; i < diffs.length && pool[i]; i++) {
    await setPaid(pool[i], pool[i].total + diffs[i]);
    pool[i].label += diffs[i] > 0 ? ` · sobrante ${diffs[i]}` : ` · restante ${-diffs[i]}`;
  }
}

async function payDiffOnPage() {
  const page = (await http(ADMIN, '/caja', { admin: true })).text;
  const m = page.match(/Lo recibido incluye <span[^>]*>([+−])\$\s*([\d.]+) de (sobrantes|restantes)/);
  return m ? (m[1] === '+' ? 1 : -1) * Number(m[2].replace(/\./g, '')) : 0;
}

/** Un turno de caja cerrado: count pedidos entregados al azar, sobrantes/restantes y diferencia al contar. */
async function closedTurn(n, { count, diffs, countedDiff, openingCash, openedBy, note }) {
  console.log(`
🟢 Caja ${n}: apertura`);
  await cashForm('/caja/abrir', { openTime: hhmm(new Date()), openingCash: String(openingCash), openingTransfer: '0', openedBy, note }, `Abrir caja ${n}`);
  const list = [];
  const KINDS = ['efectivo', 'vuelto', 'vuelto', 'transferencia', 'split', 'dividido', 'efectivo', 'vuelto'];
  for (let i = 0; i < count; i++) {
    const kind = KINDS[Math.floor(rand() * KINDS.length)];
    const o = await randomOrder(`C${n}-${pad(i + 1)} ${kind}`, { kind, stage: 'entregado', delivery: kind === 'vuelto' && i % 2 === 0 ? true : undefined });
    if (o) { o.stageDone = 'entregado'; list.push(o); }
  }
  // Uno rechazado y un programado que se entrega igual en el turno.
  const rej = await randomOrder(`C${n}-x rechazado`, { kind: 'efectivo' });
  await act(rej, 'rechazar', { reason: pick(['Sin stock de salmón', 'Fuera de la zona de delivery']) });
  await applyDiffs(list, diffs);
  for (const o of list) await randomSettle(o, false);
  await cashForm('/caja/gastos', { method: 'efectivo', amount: String(pick([2500, 3500, 4800])), description: pick(['Hielo y bolsas', 'Palitos y servilletas', 'Nafta moto']), category: 'Insumos', createdBy: openedBy }, 'Gasto');
  await cashForm('/caja/movimientos-de-caja', { kind: 'egreso', method: 'efectivo', amount: '20000', description: 'Retiro del dueño' }, 'Egreso');

  const e = await expected();
  const pd = await payDiffOnPage();
  const want = diffs.reduce((a, b) => a + b, 0);
  if (pd !== want) flaw(`Caja ${n}: sobrantes/restantes en pantalla ${pd}, esperado ${want}`);
  const counted = e.cash + countedDiff;
  console.log(`   ${list.length} pedidos · cobros ${want > 0 ? "+" : ""}${money(want)} · esperado efectivo ${money(e.cash)} / transf. ${money(e.transfer)} → se cuentan ${money(counted)} (${countedDiff > 0 ? "sobran" : "faltan"} ${money(Math.abs(countedDiff))})`);
  await cashForm(`/caja/${e.sessionId}/cerrar`, { closeTime: hhmm(new Date()), countedCash: String(counted), countedTransfer: String(Math.max(0, e.transfer)), closedBy: openedBy, note: countedDiff > 0 ? 'Sobró plata: propina no anotada' : 'Faltante por vuelto mal dado' }, `Cerrar caja ${n}`);
  const hist = (await http(ADMIN, '/caja/registro', { admin: true })).text;
  const word = countedDiff > 0 ? 'sobrante' : 'faltante';
  if (!new RegExp(`${countedDiff > 0 ? "\\+" : "−"}\\$\\s*${Math.abs(countedDiff).toLocaleString("es-AR").replace(".", "\\.")}`).test(hist)) flaw(`Caja ${n}: el registro no muestra el ${word} de ${money(Math.abs(countedDiff))}`);
  console.log(`🔒 Caja ${n} cerrada con ${word} de ${money(Math.abs(countedDiff))}`);
  return { list, counted };
}

// ---------------------------------------------------------------- la jornada
async function main() {
  const ping = await fetch(SHOP).catch(() => null);
  if (!ping) { console.error(`No responde ${SHOP}. Arrancá el servidor (npm start) y volvé a correr npm run simular.`); process.exit(1); }
  const already = await http(ADMIN, '/caja', { admin: true });
  if (/action="\/caja\/[A-F0-9]{8}\/cerrar"/.test(already.text)) { console.error('Ya hay una caja abierta: cerrala (o borrá los datos) antes de simular.'); process.exit(1); }
  const t0 = Date.now();

  // ===== CAJA 1 (cerrada) =====
  const t1 = await closedTurn(1, { count: 20, diffs: [1500, 700, -400], countedDiff: 1200, openingCash: 20000, openedBy: 'Lucía', note: 'Turno mañana (simulado)' });

  // ===== CAJA 2 (abierta) =====
  console.log('\n🟢 Caja 2: apertura (queda abierta)');
  await cashForm('/caja/abrir', { openTime: hhmm(new Date()), openingCash: String(t1.counted), openingTransfer: '0', openedBy: 'Caro', note: 'Turno tarde-noche (simulado)' }, 'Abrir caja 2');
  const c3 = [];
  const STAGES = [...Array(11).fill('entregado'), 'activo', 'activo', 'activo', 'listo', 'listo', 'enviado', 'enviado', 'pendiente', 'pendiente']; // 11 + 9 = 20 pedidos (+ el bagel suelto entregado y 2 programados)
  const KINDS3 = ['efectivo', 'vuelto', 'transferencia', 'vuelto', 'split', 'vuelto', 'dividido', 'vuelto'];
  for (let i = 0; i < STAGES.length; i++) {
    const stage = STAGES[i];
    const kind = i < 4 ? 'efectivo' : stage === 'enviado' ? 'vuelto' : KINDS3[i % KINDS3.length]; // los primeros, en efectivo justo (para sobrante/restante)
    const o = await randomOrder(`C2-${pad(i + 1)} ${stage} · ${kind}`, { kind, stage, delivery: stage === 'enviado' || (kind === 'vuelto' && i % 2 === 0) ? true : undefined });
    if (o) { o.stageDone = stage; c3.push(o); }
  }
  // Sobrantes y restantes de cobro de la caja abierta: +1.840 − 1.500 = +340.
  await applyDiffs(c3, [1840, -1500]);
  // El primer vuelto de la caja abierta queda sin definir (para ver los botones en el arqueo).
  const firstChange = c3.find((x) => x.stageDone === 'entregado' && x.change > 0 && !x.settled);
  if (firstChange) firstChange.settled = 'sin definir';
  for (const o of c3.filter((x) => x.stageDone === 'entregado' && x !== firstChange)) await randomSettle(o, true);
  // Los que ya salieron con el repartidor (enviado): la propina se puede cargar antes de entregarlos.
  for (const o of c3.filter((x) => x.stageDone === 'enviado' && x.change > 0)) await randomSettle(o, false);
  // Activos con descuento; uno para aceptar lo modifica el cliente.
  const actives = c3.filter((o) => o.stageDone === 'activo');
  await act(actives[0], 'descuento', { discountKind: 'porcentaje', discountValue: '10', discountReason: 'Cliente frecuente', by: 'Caro' });
  const pend = c3.filter((o) => o.stageDone === 'pendiente' && o.jar);
  if (pend[0]) await clientModify(pend[0], P('agua', null, 2));
  // Programados y reprogramaciones.
  const p1 = await randomOrder('C2-p1 programado en 3 h', { kind: 'transferencia', when: 180, delivery: true });
  const p2 = await randomOrder('C2-p2 programado en 5 h (el cliente lo reprograma)', { kind: 'efectivo', when: 300 });
  if (p1) { const r = await http(ADMIN, `/pedidos/${p1.id}/aceptar`, { method: 'POST', admin: true }); if (!/error=/.test(r.location)) flaw('Se pudo aceptar un pedido programado antes de tiempo'); }
  if (p2?.jar) await clientReschedule(p2, 420);
  const kitchen = await localOrder({ label: 'C2-cocina bagel suelto', items: [P('bagel-suelto', null, 2)], delivery: false });
  if (kitchen) await advance(kitchen, 'entregado');
  await cashForm('/caja/gastos', { method: 'efectivo', amount: '3800', description: 'Bolsas térmicas', category: 'Insumos', createdBy: 'Caro' }, 'Gasto');

  // Errores que la caja tiene que frenar.
  const anyDelivered = c3.find((o) => o.stageDone === 'entregado' && !(o.change > 0));
  if (anyDelivered) { const r = await http(ADMIN, `/caja/pedidos/${anyDelivered.id}/vuelto`, { method: 'POST', admin: true, body: { mode: 'efectivo' } }); if (!errorIn(r)) flaw('Se pudo definir el vuelto de un pedido sin vuelto'); }
  const oldTip = t1.list.find((o) => o.change > 0);
  if (oldTip) { const r = await http(ADMIN, `/caja/pedidos/${oldTip.id}/vuelto`, { method: 'POST', admin: true, body: { mode: 'efectivo' } }); if (!/cerrada/.test(errorIn(r) || '')) flaw('Se pudo cambiar el vuelto de un pedido de una caja cerrada'); }
  const bigTip = c3.find((o) => o.change > 0 && o.stageDone === 'enviado');
  const lateTip = c3.find((o) => o.change > 0 && o.stageDone === 'entregado');
  if (lateTip) { const r = await http(ADMIN, `/caja/pedidos/${lateTip.id}/vuelto`, { method: 'POST', admin: true, body: { mode: 'propina', tip: '100', courier: 'Juan' } }); if (!/solo se carga cuando está enviado/.test(errorIn(r) || '')) flaw('Se pudo cargar una propina en un pedido entregado'); }
  if (bigTip) { const r = await http(ADMIN, `/caja/pedidos/${bigTip.id}/vuelto`, { method: 'POST', admin: true, body: { mode: 'propina', tip: String(bigTip.change + 100000), courier: 'Juan' } }); if (!/más que el vuelto/.test(errorIn(r) || '')) flaw('Se aceptó una propina mayor al vuelto'); }

  const pd3 = await payDiffOnPage();
  if (pd3 !== 340) flaw(`Caja 2: los sobrantes/restantes dan ${pd3}, se esperaba +340`);

  // ===== revisar pantallas =====
  console.log('\n🔎 Revisando pantallas…');
  const pages = [
    ...['programados', 'pendientes', 'activos', 'listos', 'enviados', 'entregados', 'todos'].flatMap((f) => ['todos', 'mostrador', 'delivery'].map((c) => `/?filtro=${f}&canal=${c}`)),
    '/caja', '/caja/registro', '/caja/ventas', '/propinas', '/caja/gastos', '/caja/movimientos-de-caja', '/actividad', '/reservado', '/pedidos/nuevo?canal=delivery',
  ];
  for (const p of pages) {
    const r = await http(ADMIN, p, { admin: true });
    if (r.status !== 200) flaw(`Panel ${p} → HTTP ${r.status}`);
  }
  const reg = await http(ADMIN, '/caja/registro', { admin: true });
  for (const id of new Set(reg.text.match(/\/caja\/registro\/[A-F0-9]{8}/g) || [])) await http(ADMIN, id, { admin: true });
  for (const o of c3.filter((x) => x.jar)) await http(SHOP, `/pedidos/${o.id}`, { jar: o.jar });

  // Propinas: el resumen del turno actual (/propinas) y el detalle de cada arqueo ("Ver propina") tienen que dar lo cargado.
  const tipsPage = (await http(ADMIN, '/propinas', { admin: true })).text;
  const tipsTotal = Object.values(tipsExpected).reduce((acc, n) => acc + n, 0);
  const pendingShown = Number((tipsPage.match(/data-pending-total="([\d.]+)"/) || [])[1] || 0);
  let detailsShown = 0;
  let openDetail = 0;
  for (const id of new Set(reg.text.match(/\/caja\/registro\/[A-F0-9]{8}/g) || [])) {
    const page = (await http(ADMIN, id, { admin: true })).text;
    const t = Number((page.match(/data-tips-total="([\d.]+)"/) || [])[1] || 0);
    detailsShown += t;
  }
  // La caja abierta se ve en /caja (el registro solo lista las cerradas con su arqueo).
  openDetail = Number(((await http(ADMIN, '/caja', { admin: true })).text.match(/data-tips-total="([\d.]+)"/) || [])[1] || 0);
  detailsShown += openDetail;
  if (detailsShown !== tipsTotal) flaw(`Propinas: los arqueos suman ${detailsShown}, se cargaron ${tipsTotal}`);
  if (pendingShown !== openDetail) flaw(`Propinas: el resumen del turno actual dice ${pendingShown} y el arqueo abierto ${openDetail}`);

  // ===== resumen =====
  const all = [...t1.list, ...c3];
  const changes = all.filter((o) => o.change > 0);
  const by = (k) => changes.filter((o) => String(o.settled || '').startsWith(k)).length;
  console.log(`
✅ Listo en ${((Date.now() - t0) / 1000).toFixed(1)} s: caja 1 cerrada (${t1.list.length} pedidos, excedente) · caja 2 abierta (${c3.length} pedidos en distintos estados + bagel suelto + 2 programados, cobros +$ 340).`);
  console.log(`   Vueltos: ${changes.length} → ${by("quitado")} quitados, ${by("transferido")} transferidos, ${by("propina")} con propina, ${by("sin definir")} sin definir · vuelto transferido ${money(changeTransferred)}`);
  console.log(`   Propinas: ${Object.entries(tipsExpected).map(([n, t]) => `${n} ${money(t)}`).join(" · ") || "ninguna"} (total ${money(tipsTotal)})`);
  const slow = Object.values(timings.reduce((acc, t) => {
    const k = acc[t.url] || (acc[t.url] = { url: t.url, n: 0, ms: 0, max: 0, kb: 0 });
    k.n++; k.ms += t.ms; k.max = Math.max(k.max, t.ms); k.kb = Math.max(k.kb, t.kb);
    return acc;
  }, {})).sort((a, b) => b.max - a.max).slice(0, 8);
  console.log('\n⏱  Pantallas/acciones más lentas (máx · promedio · tamaño):');
  slow.forEach((x) => console.log(`   ${x.url.padEnd(42)} ${x.max.toFixed(0).padStart(5)} ms · ${(x.ms / x.n).toFixed(0).padStart(4)} ms · ${x.kb.toFixed(0)} KB`));
  console.log(problems.length ? `\n⚠️  ${problems.length} problema(s):\n - ${problems.join('\n - ')}` : '\n👍 Sin errores en el recorrido.');
}

main().catch((err) => { console.error(err); process.exit(1); });
