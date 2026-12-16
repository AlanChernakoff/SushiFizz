// Carga datos de ejemplo en la base (MongoDB si hay MONGODB_URI; si no, datos/db.json):
//   · Caja #1 CERRADA (turno de ayer) con 25 pedidos entregados.
//   · Caja #2 ABIERTA (turno de hoy) con 25 pedidos entregados.
// 50 pedidos aleatorios: web y cargados en el local, retiro y delivery, efectivo justo, con vuelto, transferencia
// y pago dividido, con propinas, descuentos, gastos y movimientos de caja. Se generan con las mismas reglas que
// usa el sistema (precios, arqueo, registro de actividad), con sus horarios repartidos a lo largo de cada turno.
//
//   npm run datos:demo                    (si la base está vacía)
//   npm run datos:demo -- --reemplazar    (borra lo que haya; deja una copia en datos/respaldos/)
//
// IMPORTANTE: con el servidor parado. Si el servidor de Render usa la misma base, reinicialo después
// (Manual Deploy → Restart service) para que lea los datos nuevos.

const config = require('../src/config');
const { createContainer } = require('../src/container');
const { createRepositories } = require('../src/repositories');
const { attachStore } = require('../src/repositories/store');

const PER_SESSION = 25;
const REPLACE = process.argv.includes('--reemplazar');
const quiet = { log() {}, error: console.error };
const money = (n) => `$ ${Math.round(n).toLocaleString('es-AR')}`;

// ---------------------------------------------------------------- reloj simulado
// Cada acción queda con la fecha y hora en que "pasó" (ayer a la noche, hoy hace dos horas...).
const RealDate = Date;
let clock = RealDate.now();
class SimDate extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(clock); }
  static now() { return clock; }
}
const NOW = RealDate.now();
const minutesFromNow = (m) => NOW + m * 60_000;

// ---------------------------------------------------------------- azar
const rand = Math.random;
const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
const pick = (list) => list[Math.floor(rand() * list.length)];
const chance = (p) => rand() < p;

const NAMES = ['Lucía Fernández', 'Martín Gómez', 'Sofía Rodríguez', 'Juan Pérez', 'Valentina López', 'Mateo Díaz', 'Camila Martínez', 'Tomás Sánchez',
  'Agustina Romero', 'Nicolás Torres', 'Florencia Álvarez', 'Santiago Ruiz', 'Micaela Castro', 'Facundo Morales', 'Julieta Ortiz', 'Bruno Silva',
  'Carolina Núñez', 'Ignacio Herrera', 'Paula Medina', 'Lautaro Aguirre', 'Rocío Benítez', 'Franco Molina', 'Antonella Ramos', 'Gonzalo Vega',
  'Milagros Acosta', 'Joaquín Cabrera', 'Abril Domínguez', 'Ezequiel Sosa', 'Candela Ríos', 'Ramiro Peralta'];
const STREETS = ['Av. San Martín', 'Belgrano', 'Mitre', 'Rivadavia', 'Sarmiento', 'Moreno', 'Av. Libertador', 'Urquiza', 'Alem', 'España'];
const STAFF = ['Lucía', 'Marcos', 'Caro'];
const COURIERS = ['Juan', 'Mica', 'Pedro'];
const NOTES = ['Sin wasabi', 'Tocar timbre 2B', 'Sin sésamo', 'Lo pasa a buscar la hija', 'Bien frío por favor'];

// Ítems: P(producto, variante, cantidad, salsas, cubiertos) · PR(promo)
const P = (itemId, variantId = null, quantity = 1, sauces = {}, cutlery = {}) => ({ itemType: 'product', itemId, variantId, quantity, sauces, cutlery, notes: '' });
const PR = (itemId, quantity = 1, sauces = {}, cutlery = {}) => ({ itemType: 'promotion', itemId, variantId: null, quantity, sauces, cutlery, notes: '' });
const ROLLS = ['philadelphia', 'new-york', 'california', 'ebi', 'acevichado', 'teriyaki-roll', 'spicy-roll', 'hot-phila', 'hot-maracuya', 'veggie-palta', 'veggie-mango'];
const SINGLES = ['bastones-salmon', 'langostinos-tempura', 'gyozas', 'niguiri-salmon', 'niguiri-langostino', 'sashimi-salmon', 'geisha', 'temaki-phila', 'temaki-langostino', 'wok-pollo', 'wok-langostinos', 'wok-veggie'];
const DRINKS = ['gaseosa', 'agua'];
const roll = () => (chance(0.65) ? P(pick(ROLLS), 'x10', 1, pick([{}, { soja: 1 }, { soja: 2 }, { soja: 2, teriyaki: 1 }]), pick([{}, { palitos: 2 }])) : P(pick(ROLLS), 'x5', 1, pick([{}, { soja: 1 }])));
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
/** Productos al azar, sin repetir el mismo ítem con la misma variante. */
function randomItems() {
  const seen = new Set();
  return pick(SHAPES)().filter((it) => { const k = `${it.itemId}/${it.variantId}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// ---------------------------------------------------------------- un turno de caja
/**
 * Arma los "sucesos" de un turno (cada uno con su hora) y los ejecuta en orden: abrir la caja, los 25 pedidos
 * con todo su recorrido (hecho → aceptado → listo → enviado → pago → entregado), gastos y, si corresponde, el cierre.
 * openAt / lastOrderAt / closeAt: minutos respecto de ahora (negativos = pasado).
 */
async function runTurn(c, { openAt, lastOrderAt, closeAt = null, openingCash, openedBy, openNote, closeNote, entries }) {
  const events = [];
  const at = (minute, run) => events.push({ time: minutesFromNow(minute), run });
  let session;
  const stats = { delivery: 0, web: 0, kinds: {}, tips: 0 };

  at(openAt, async () => {
    session = await c.cashService.open({ openedAt: new Date(), openingCash, openingTransfer: 0, openedBy, note: openNote });
  });

  for (let i = 0; i < PER_SESSION; i++) {
    const created = openAt + 4 + rand() * (lastOrderAt - openAt - 4);
    const delivery = chance(0.45);
    const viaWeb = chance(0.6);
    const kind = pick(['efectivo', 'vuelto', 'vuelto', 'vuelto', 'transferencia', 'transferencia', 'dividido']);
    const who = { name: pick(NAMES), phone: `11${int(30000000, 69999999)}` };
    const address = delivery ? `${pick(STREETS)} ${int(100, 3900)}` : null;
    const deliveryMethod = delivery ? 'delivery' : 'retiro';
    const by = pick(STAFF);
    const o = {};
    stats.delivery += delivery ? 1 : 0;
    stats.web += viaWeb ? 1 : 0;
    stats.kinds[kind] = (stats.kinds[kind] || 0) + 1;

    at(created, async () => {
      const items = randomItems();
      const { total } = await c.pricingService.price({ items }, { deliveryMethod, lenient: true });
      let given = Math.ceil(total / 10000) * 10000 + pick([0, 0, 5000, 10000]);
      if (given <= total) given += 5000;
      const cashPart = Math.max(1000, Math.floor((total * 0.5) / 1000) * 1000);
      if (viaWeb) {
        const store = {};
        for (const it of items) await c.cartService.addItem(store, it);
        o.order = await c.orderService.placeOrder(store, {
          customer: who, deliveryMethod, address,
          paymentMethod: kind === 'transferencia' ? 'transferencia' : 'efectivo',
          cashGiven: kind === 'vuelto' ? given : null,
          transferPart: kind === 'dividido' ? total - cashPart : 0,
        });
      } else {
        // Algunos pedidos del local sin vuelto llevan descuento.
        const discount = ['efectivo', 'transferencia'].includes(kind) && chance(0.3)
          ? { kind: 'porcentaje', value: pick([10, 15]), reason: pick(['Cliente frecuente', 'Promoción del día', 'Personal / familiar']), by }
          : null;
        o.order = await c.orderService.createManual({
          customer: who, deliveryMethod, address, items, accept: true, by, discount,
          notes: chance(0.25) ? pick(NOTES) : '',
          paymentMethod: kind === 'transferencia' ? 'transferencia' : 'efectivo',
          payment: kind === 'dividido' ? { mode: 'dividido', efectivo: cashPart, transferencia: total - cashPart } : null,
          cashGiven: kind === 'vuelto' ? given : null,
        });
      }
    });

    let t = created;
    if (viaWeb) { t += int(2, 6); at(t, () => c.orderService.accept(o.order.id, { by })); }
    t += int(12, 25);
    at(t, () => c.orderService.markReady(o.order.id));
    if (delivery) {
      t += int(2, 8);
      at(t, () => c.orderService.markSent(o.order.id));
      // En viaje: parte del vuelto puede quedar de propina para el repartidor (el resto se le transfiere al cliente).
      at(t + 1, async () => {
        const change = o.order.change;
        if (!(change > 0) || !chance(0.6)) return;
        const tip = pick([500, 1000, 1500, 2000, change].filter((n) => n <= change));
        await c.cashService.settleChange(o.order.id, { mode: 'propina', tip, rest: 'transferencia', courier: pick(COURIERS), by });
        stats.tips += tip;
      });
      t += int(10, 20);
    } else {
      t += int(3, 15);
    }
    at(t, async () => { await c.orderService.markPaid(o.order.id); await c.orderService.markDelivered(o.order.id); });
    // Mostrador: el vuelto se devuelve en efectivo o se le transfiere al cliente (alguno queda sin definir).
    if (!delivery) {
      at(t + 1, async () => {
        if (!(o.order.change > 0)) return;
        const mode = pick(['efectivo', 'efectivo', 'efectivo', 'transferencia', closeAt === null ? null : 'efectivo']);
        if (mode) await c.cashService.settleChange(o.order.id, { mode, by });
      });
    }
  }

  for (const e of entries) at(e.at, () => c.cashService.addEntry(e));

  let closed = null;
  if (closeAt !== null) {
    at(closeAt, async () => {
      // Se cuenta exactamente lo que el sistema espera: el arqueo cuadra.
      const s = await c.cashService.summary(session);
      closed = await c.cashService.close(session.id, {
        closedAt: new Date(), countedCash: s.cash.expected, countedTransfer: s.transfer.expected, closedBy: openedBy, note: closeNote,
      });
    });
  }

  events.sort((a, b) => a.time - b.time);
  for (const event of events) { clock = event.time; await event.run(); }
  return { session: closed || session, stats };
}

// ---------------------------------------------------------------- principal
async function serverIsUp() {
  try { await fetch(`http://localhost:${config.port}/`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

async function main() {
  if (!config.mongoUri && !config.dataFile) throw new Error('No hay dónde guardar: definí MONGODB_URI (MongoDB) o ARCHIVO_DATOS (archivo JSON) en .env.');
  if (await serverIsUp()) throw new Error(`El servidor está corriendo en el puerto ${config.port}: paralo (Ctrl+C) y volvé a correr este comando.`);

  // 1) ¿Ya hay datos? No se pisan sin pedirlo.
  const before = await attachStore(createRepositories(), config, { log: quiet });
  console.log(`📦 Destino: ${before.where}`);
  if (before.loaded) {
    const n = before.counts;
    if (!REPLACE) {
      await before.close();
      throw new Error(`Ya hay datos guardados (${n.orders} pedidos, ${n.cashSessions} cajas). Para reemplazarlos por los de ejemplo:\n   npm run datos:demo -- --reemplazar\n   (queda una copia de lo actual en datos/respaldos/)`);
    }
    const dest = await before.clear();
    console.log(`🗑  Se quitaron los datos anteriores (${n.orders} pedidos, ${n.cashSessions} cajas).${dest ? ` Copia en: ${dest}` : ''}`);
  }
  await before.close();

  // 2) Generar en memoria, con el reloj simulado.
  const c = createContainer();
  global.Date = SimDate;
  let t1; let t2;
  try {
    // Caja 1: ayer, turno de 5 h 15 min, cerrada y cuadrada.
    t1 = await runTurn(c, {
      openAt: -27 * 60, lastOrderAt: -27 * 60 + 240, closeAt: -27 * 60 + 315,
      openingCash: 20000, openedBy: 'Lucía', openNote: 'Turno de ayer (datos de ejemplo)', closeNote: 'Arqueo sin diferencias',
      entries: [
        { at: -27 * 60 + 95, kind: 'gasto', method: 'efectivo', amount: 3500, description: 'Hielo y bolsas', category: 'Insumos', createdBy: 'Lucía' },
        { at: -27 * 60 + 310, kind: 'egreso', method: 'efectivo', amount: 20000, description: 'Retiro del dueño', createdBy: 'Lucía' },
      ],
    });
    // Caja 2: hoy, abierta hace 3 h 30 min; el último pedido se entregó hace unos minutos.
    t2 = await runTurn(c, {
      openAt: -210, lastOrderAt: -75,
      openingCash: 20000, openedBy: 'Caro', openNote: 'Turno de hoy (datos de ejemplo)',
      entries: [
        { at: -150, kind: 'ingreso', method: 'efectivo', amount: 10000, description: 'Cambio en billetes chicos', createdBy: 'Caro' },
        { at: -60, kind: 'gasto', method: 'efectivo', amount: 4800, description: 'Nafta moto', category: 'Reparto', createdBy: 'Caro' },
      ],
    });
  } finally {
    global.Date = RealDate;
  }

  // 3) Comprobar antes de guardar.
  const s1 = await c.cashService.summary(t1.session);
  const s2 = await c.cashService.summary(t2.session);
  const orders = await c.orderService.listAll();
  const open = await c.cashService.current();
  const problems = [
    orders.length !== PER_SESSION * 2 && `hay ${orders.length} pedidos, se esperaban ${PER_SESSION * 2}`,
    s1.count !== PER_SESSION && `la caja #1 tiene ${s1.count} pedidos`,
    s2.count !== PER_SESSION && `la caja #2 tiene ${s2.count} pedidos`,
    t1.session.isOpen && 'la caja #1 quedó abierta',
    open?.id !== t2.session.id && 'la caja #2 no quedó abierta',
    (s1.cash.diff !== 0 || s1.transfer.diff !== 0) && 'la caja #1 no cuadra',
    orders.some((o) => o.status !== 'entregado') && 'quedaron pedidos sin entregar',
  ].filter(Boolean);
  if (problems.length) throw new Error(`Los datos generados no son los esperados (${problems.join('; ')}). No se guardó nada.`);

  // 4) Guardar.
  const store = await attachStore(c.repos, config, { log: quiet });
  store.save();
  await store.flush();
  await store.close();

  const line = (label, s, t) => console.log(`   ${label}: ${s.count} pedidos (${t.stats.web} web · ${PER_SESSION - t.stats.web} local · ${t.stats.delivery} delivery · ${PER_SESSION - t.stats.delivery} retiro) · `
    + `efectivo esperado ${money(s.cash.expected)} · transferencia ${money(s.transfer.expected)} · propinas ${money(s.tips)}`);
  console.log(`✅ Datos de ejemplo guardados en ${store.where}: ${orders.length} pedidos (#${orders.at(-1).number} a #${orders[0].number}), 2 cajas, `
    + `${(await c.repos.cashEntries.findAll()).length} gastos/movimientos, ${(await c.repos.activity.findAll()).length} registros de actividad.`);
  line(`🔒 Caja #${t1.session.number} cerrada`, s1, t1);
  line(`🟢 Caja #${t2.session.number} abierta`, s2, t2);
  if (store.kind === 'mongo') console.log('ℹ️  Si el servidor de Render usa esta misma base, reinicialo (Manual Deploy → Restart service) para que lea estos datos.');
}

main().then(() => process.exit(0), (err) => { global.Date = RealDate; console.error(`❌ ${err.message}`); process.exit(1); });
