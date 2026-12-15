const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const line = (itemId, variantId) => ({ itemType: 'product', itemId, variantId, quantity: 1, sauces: {}, cutlery: {}, notes: '' });
// Pedido de $11.500 en efectivo, el cliente paga con cashGiven.
async function delivered(c, name, cashGiven = null, extra = {}) {
  const o = await c.orderService.createManual({ customer: { name, phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', cashGiven, items: [line('philadelphia', 'x10')], accept: true, ...extra });
  await c.orderService.markReady(o.id);
  return c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));
}

// La propina solo se carga en un DELIVERY y con el pedido ENVIADO. Los tests de cuentas usan pedidos ya
// entregados (sin costo de envío, para que los números sean redondos): se carga como si se hubiera hecho
// en viaje (un momento como delivery enviado) y se restaura.
async function tipSent(c, id, data) {
  const o = await c.orderService.getById(id);
  if (o.status !== 'entregado') return c.cashService.settleChange(id, data);
  const was = { status: o.status, deliveryMethod: o.deliveryMethod };
  await c.repos.orders.update(id, { status: 'enviado', deliveryMethod: 'delivery' });
  try { return await c.cashService.settleChange(id, data); } finally { await c.repos.orders.update(id, was); }
}

test('vuelto sin definir o "quitar vuelto": no suma ni resta al arqueo', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 1000, openingTransfer: 0 });
  const o = await delivered(c, 'Ana', 15000);
  assert.strictEqual(o.change, 3500);
  let sum = await c.cashService.summary(s);
  assert.strictEqual(sum.cash.received, 15000);
  assert.strictEqual(sum.cash.change, 3500);
  assert.strictEqual(sum.cash.expected, 1000 + 11500);
  const done = await c.cashService.settleChange(o.id, { mode: 'efectivo', by: 'Lu' });
  assert.strictEqual(done.changeHandling.mode, 'efectivo');
  sum = await c.cashService.summary(s);
  assert.strictEqual(sum.cash.expected, 1000 + 11500);
  assert.strictEqual(sum.transfer.expected, 0);
});

test('vuelto transferido: el efectivo queda entero en la caja y sale de la cuenta', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 50000 });
  const o = await delivered(c, 'Beto', 13500); // vuelto 2.000
  await c.cashService.settleChange(o.id, { mode: 'transferencia' });
  const sum = await c.cashService.summary(s);
  assert.strictEqual(sum.cash.expected, 13500); // 11.500 + 2.000
  assert.strictEqual(sum.cash.change, 0);
  // Transferencia: lo cobrado por transferencia menos el vuelto transferido.
  assert.strictEqual(sum.transfer.change, 2000);
  assert.strictEqual(sum.transfer.expected, 48000);
  assert.strictEqual(sum.changeTransfer, 2000);
  assert.strictEqual(sum.changeTransfer, 2000);
});

test('propina al repartidor: 5.000 de vuelto → 3.000 transferidos (suman) y 2.000 de propina (no suman)', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  const o = await delivered(c, 'Caro', 16500);
  assert.strictEqual(o.change, 5000);
  await assert.rejects(() => tipSent(c, o.id, { mode: 'propina', tip: 6000, courier: 'Juan' }), (e) => /más que el vuelto/.test(Object.values(e.details).join()));
  await assert.rejects(() => tipSent(c, o.id, { mode: 'propina', tip: -1 }), (e) => /negativa/.test(Object.values(e.details).join()));
  await assert.rejects(() => tipSent(c, o.id, { mode: 'propina', tip: null }), (e) => /cuánto le queda/.test(Object.values(e.details).join()));
  const t = await tipSent(c, o.id, { mode: 'propina', tip: 2000, rest: 'transferencia', courier: 'Juan' });
  assert.deepStrictEqual([t.changeTip, t.changeTransfer, t.changeCash], [2000, 3000, 0]);
  let sum = await c.cashService.summary(s);
  assert.strictEqual(sum.tips, 2000);
  assert.strictEqual(sum.cash.expected, 11500 + 3000);
  assert.strictEqual(sum.transfer.expected, -3000);
  assert.strictEqual(sum.changeTransfer, 3000);

  // Con lo esperado en transferencia negativo se puede cargar un contado negativo (solo en transferencia).
  {
    const c2 = createContainer();
    const s2 = await c2.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
    const o2 = await delivered(c2, 'Dani', 16500);
    await tipSent(c2, o2.id, { mode: 'propina', tip: 2000, rest: 'transferencia', courier: 'Juan' });
    await assert.rejects(() => c2.cashService.close(s2.id, { closedAt: new Date(), countedCash: -100, countedTransfer: -3000 }), /Datos inválidos/);
    const closed = await c2.cashService.close(s2.id, { closedAt: new Date(), countedCash: 14500, countedTransfer: -3000 });
    const sum2 = await c2.cashService.summary(closed);
    assert.strictEqual(sum2.transfer.counted, -3000);
    assert.strictEqual(sum2.transfer.diff, 0);
    // Si lo esperado no es negativo, no se acepta.
    const c3 = createContainer();
    const s3 = await c3.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
    await assert.rejects(() => c3.cashService.close(s3.id, { closedAt: new Date(), countedCash: 0, countedTransfer: -500 }), /solo puede ser negativa/);
  }

  // Cambia de idea: el resto se le devuelve en efectivo.
  await tipSent(c, o.id, { mode: 'propina', tip: 2000, rest: 'efectivo', courier: 'Juan' });
  sum = await c.cashService.summary(s);
  assert.strictEqual(sum.cash.expected, 11500);
  assert.strictEqual(sum.cash.change, 3000);
  assert.strictEqual(sum.transfer.expected, 0);
  const log = (await c.activityService.list()).filter((e) => e.action === 'caja.vuelto');
  assert.strictEqual(log.length, 2);
  assert.ok(log.some((e) => /Antes: propina/.test(e.detail)));
});

test('caja cerrada: el arqueo guarda vueltos y propinas, y ya no se pueden cambiar', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 10000 });
  const a = await delivered(c, 'Dani', 20000); // vuelto 8.500
  const b = await delivered(c, 'Eli', 12000);  // vuelto 500
  const nada = await delivered(c, 'Fede');      // sin vuelto
  await assert.rejects(() => c.cashService.settleChange(nada.id, { mode: 'efectivo' }), /no tiene vuelto/);
  await tipSent(c, a.id, { mode: 'propina', tip: 1500, courier: 'Juan', rest: 'transferencia' });
  await tipSent(c, b.id, { mode: 'propina', tip: 500, courier: 'Mica' });
  await sleep(5);
  const closed = await c.cashService.close(s.id, { closedAt: new Date(), countedCash: 41500, countedTransfer: 3000 });
  const sum = await c.cashService.summary(closed);
  assert.strictEqual(sum.cash.expected, 34500 + 7000);
  assert.strictEqual(sum.cash.diff, 0);
  assert.strictEqual(sum.transfer.diff, 0);
  assert.strictEqual(sum.tips, 2000);
  await assert.rejects(() => c.cashService.settleChange(a.id, { mode: 'efectivo' }), /ya está cerrada/);

  const report = await c.cashService.tipsReport();
  assert.strictEqual(report.total, 2000);
  assert.strictEqual(report.days.length, 1);
  assert.deepStrictEqual(report.days[0].couriers.map((x) => [x.name, x.total]), [['Juan', 1500], ['Mica', 500]]);
  assert.deepStrictEqual(report.names, [], 'al cerrar la caja se borran los repartidores cargados');
  const detail = await c.cashService.tipsOfSession(closed);
  assert.deepStrictEqual(detail.couriers.map((x) => [x.name, x.total]), [['Juan', 1500], ['Mica', 500]], 'el detalle queda dentro de la caja cerrada');
  assert.strictEqual((await c.cashService.tipsReport({ courier: 'mic' })).total, 500);
  assert.strictEqual((await c.cashService.tipsReport({ day: '2001-01-01' })).days.length, 0);
});

test('pago dividido: el vuelto es sobre la parte en efectivo', async () => {
  const c = createContainer();
  await c.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  const o = await delivered(c, 'Gabi', 10000, { payment: { mode: 'dividido', efectivo: 6500, transferencia: 5000 } });
  assert.strictEqual(o.change, 3500);
  const t = await c.cashService.settleChange(o.id, { mode: 'transferencia' });
  assert.strictEqual(t.changeTransfer, 3500);
});

test('tres cajas en el mismo minuto: la tercera arranca después de la segunda (no se superponen)', async () => {
  const c = createContainer();
  const cash = c.cashService;
  const minute = new Date(); minute.setSeconds(0, 0);
  const t = `${String(minute.getHours()).padStart(2, '0')}:${String(minute.getMinutes()).padStart(2, '0')}`;
  const s1 = await cash.open({ openTime: t, openingCash: 0, openingTransfer: 0 });
  await delivered(c, 'Uno');
  await sleep(3);
  await cash.close(s1.id, { closeTime: t, countedCash: 11500, countedTransfer: 0 });
  await sleep(3);
  const s2 = await cash.open({ openTime: t, openingCash: 0, openingTransfer: 0 });
  const b = await delivered(c, 'Dos');
  await sleep(3);
  await cash.close(s2.id, { closeTime: t, countedCash: 11500, countedTransfer: 0 });
  await sleep(3);
  const s3 = await cash.open({ openTime: t, openingCash: 0, openingTransfer: 0 });
  const s2c = (await cash.list()).find((s) => s.id === s2.id);
  assert.ok(s3.openedAt > s2c.closedAt);
  const live = await cash.summary(s3);
  assert.strictEqual(live.count, 0);
  assert.ok(!live.orders.some((o) => o.id === b.id));
});

test('historial de propinas: separa por día y por repartidor', async () => {
  const c = createContainer();
  await c.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  const a = await delivered(c, 'Ana', 15000);
  const b = await delivered(c, 'Beto', 15000);
  await tipSent(c, a.id, { mode: 'propina', tip: 1000, courier: 'Juan' });
  await tipSent(c, b.id, { mode: 'propina', tip: 3500, courier: 'juan ' });
  // Uno de ayer (se mueve la fecha de entrega a mano).
  const ayer = new Date(Date.now() - 24 * 3600e3);
  await c.repos.orders.update(a.id, { deliveredAt: ayer });
  const r = await c.cashService.tipsReport();
  assert.strictEqual(r.days.length, 2);
  assert.deepStrictEqual(r.days.map((d) => d.total), [3500, 1000]);
  assert.strictEqual(r.days[0].couriers.length, 1);
  assert.strictEqual(r.total, 4500);
});

test('propina: todo el vuelto, el nombre es obligatorio, 0 la quita, y se puede cargar con el pedido enviado', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  // Delivery en efectivo con vuelto: se carga la propina cuando sale (enviado), antes de entregarlo.
  const o = await c.orderService.createManual({ customer: { name: 'Hugo', phone: '1' }, deliveryMethod: 'delivery', address: 'Mitre 123', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: true });
  await c.orderService.markReady(o.id);
  await c.orderService.markSent(o.id);
  const sent = await c.orderService.getById(o.id);
  const change = sent.change;
  assert.ok(change > 0);
  await assert.rejects(() => tipSent(c, o.id, { mode: 'propina', tip: change }), (e) => /nombre del repartidor/.test(Object.values(e.details).join()));
  const all = await tipSent(c, o.id, { mode: 'propina', tip: change, courier: 'Rafa' });
  assert.strictEqual(all.changeTip, change);
  assert.strictEqual(all.changeHandling.courier, 'Rafa');
  await c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));
  let sum = await c.cashService.summary(s);
  assert.strictEqual(sum.tips, change);
  assert.strictEqual(sum.cash.expected, sent.total);
  const r = await c.cashService.tipsReport();
  assert.strictEqual(r.couriers[0].name, 'Rafa');
  assert.strictEqual(r.pending.total, change);
  assert.strictEqual(r.couriers[0].orders[0].address, 'Mitre 123');
  // 0 = sin propina.
  const none = await tipSent(c, o.id, { mode: 'propina', tip: 0 });
  assert.strictEqual(none.changeTip, 0);
  assert.strictEqual(none.changeHandling.mode, 'efectivo');
  sum = await c.cashService.summary(s);
  assert.strictEqual(sum.tips, 0);
});

test('propina: no se carga en un pedido que todavía no se aceptó', async () => {
  const c = createContainer();
  const o = await c.orderService.createManual({ customer: { name: 'Ivi', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: false });
  await assert.rejects(() => tipSent(c, o.id, { mode: 'propina', tip: 100 }), /cuando sale o se entrega/);
});

test('al cerrar la caja las propinas de todos vuelven a 0 (pasan a "turnos cerrados") y no se pagan dos veces', async () => {
  const c = createContainer();
  const cash = c.cashService;
  const s1 = await cash.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  const a = await delivered(c, 'Ana', 15000);
  const b = await delivered(c, 'Beto', 15000);
  await tipSent(c, a.id, { mode: 'propina', tip: 1000, courier: 'Juan' });
  await tipSent(c, b.id, { mode: 'propina', tip: 2000, courier: 'Mica' });
  let r = await cash.tipsReport();
  assert.strictEqual(r.pending.total, 3000);
  assert.strictEqual(r.pending.session.id, s1.id);
  await sleep(5);
  await cash.close(s1.id, { closedAt: new Date(), countedCash: 20000, countedTransfer: 0 });
  r = await cash.tipsReport();
  assert.strictEqual(r.pending.total, 0);
  assert.deepStrictEqual(r.pending.couriers, []);
  assert.strictEqual(r.sessions.length, 1);
  assert.strictEqual(r.sessions[0].total, 3000);
  assert.deepStrictEqual(r.sessions[0].couriers.map((x) => [x.name, x.total]), [['Mica', 2000], ['Juan', 1000]]);
  const closeLog = (await c.activityService.list()).find((e) => e.action === 'caja.cerrada');
  assert.match(closeLog.detail, /Propinas pagadas \(vuelven a \$ 0\): .*Juan .*1\.000/);
  assert.match(closeLog.detail, /Mica .*2\.000/);

  // Juan hace doble turno: en la caja nueva arranca de 0 y solo suma lo nuevo.
  await sleep(5);
  await cash.open({ openedAt: new Date(), openingCash: 0, openingTransfer: 0 });
  const d = await delivered(c, 'Dani', 12500);
  await tipSent(c, d.id, { mode: 'propina', tip: 500, courier: 'juan' });
  r = await cash.tipsReport();
  assert.deepStrictEqual(r.pending.couriers.map((x) => [x.name, x.total]), [['juan', 500]]);
  assert.strictEqual(r.sessions[0].total, 3000);
  assert.strictEqual(r.total, 3500);
});

test('al cerrar la caja vuelven a 0 también las propinas de pedidos que todavía no se entregaron', async () => {
  const c = createContainer();
  const cash = c.cashService;
  const s1 = await cash.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  // Sale con el repartidor (enviado) y se carga la propina, pero la caja se cierra antes de marcarlo entregado.
  const o = await c.orderService.createManual({ customer: { name: 'Lola', phone: '1' }, deliveryMethod: 'delivery', address: 'Sarmiento 50', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: true });
  await c.orderService.markReady(o.id);
  await c.orderService.markSent(o.id);
  await tipSent(c, o.id, { mode: 'propina', tip: 1500, courier: 'Pedro' });
  const a = await delivered(c, 'Ana', 15000);
  await tipSent(c, a.id, { mode: 'propina', tip: 700, courier: 'Pedro' });
  assert.strictEqual((await cash.tipsReport()).pending.total, 2200);
  await sleep(5);
  await cash.close(s1.id, { closedAt: new Date(), countedCash: 0, countedTransfer: 0 });

  let r = await cash.tipsReport();
  assert.strictEqual(r.pending.total, 0, 'Pedro vuelve a $ 0');
  assert.deepStrictEqual(r.sessions[0].couriers.map((x) => [x.name, x.total]), [['Pedro', 2200]]);
  const closeLog = (await c.activityService.list()).find((e) => e.action === 'caja.cerrada');
  assert.match(closeLog.detail, /Pedro .*2\.200/);
  // La propina ya pagada no se puede cambiar.
  await assert.rejects(() => cash.settleChange(o.id, { mode: 'efectivo' }), /ya se pagó al cerrar la caja #1/);

  // Turno siguiente: el pedido se entrega ahora, pero la propina no vuelve a sumar a Pedro.
  await sleep(5);
  const s2 = await cash.open({ openedAt: new Date(), openingCash: 0, openingTransfer: 0 });
  await c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));
  r = await cash.tipsReport();
  assert.strictEqual(r.pending.total, 0);
  assert.strictEqual(r.pending.session.id, s2.id);
  assert.strictEqual(r.total, 2200);
  // Arqueos: la caja 1 descontó las dos propinas (2.200); la caja 2 no la descuenta de nuevo:
  // el repartidor ya cobró, así que trae el total del pedido + los 1.500 que antes eran su propina.
  assert.strictEqual((await cash.summary(await cash.getById(s1.id))).tips, 2200);
  const sum2 = await cash.summary(s2);
  assert.strictEqual(sum2.tips, 0);
  // Delivery: el resto del vuelto se le transfiere al cliente, así que queda en la caja todo lo que entregó (20.000).
  assert.strictEqual(sum2.cash.expected, 20000);
  assert.strictEqual(sum2.changeTransfer, 20000 - (await c.orderService.getById(o.id)).total - 1500);
});

test('módulo propinas: arqueo con el total del turno (incluye las de pedidos sin entregar) y detalle por repartidor', async () => {
  const c = createContainer();
  const cash = c.cashService;
  const s = await cash.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  // 2 propinas: una en un pedido entregado y otra en uno que sigue en viaje.
  const a = await delivered(c, 'Ana', 20000);
  await tipSent(c, a.id, { mode: 'propina', tip: 3000, courier: 'Juan' });
  const o = await c.orderService.createManual({ customer: { name: 'Hugo', phone: '1' }, deliveryMethod: 'delivery', address: 'Mitre 123', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: true });
  await c.orderService.markReady(o.id);
  await c.orderService.markSent(o.id);
  await tipSent(c, o.id, { mode: 'propina', tip: 2000, courier: 'Mica' });
  // Otro pedido del mismo repartidor: se suma en su tarjeta.
  const b = await delivered(c, 'Beto', 15000);
  await tipSent(c, b.id, { mode: 'propina', tip: 500, courier: 'juan' });

  const sum = await cash.summary(s, { tipsDetail: true });
  assert.strictEqual(sum.tips, 5500, 'el arqueo suma TODAS las propinas del turno, también las de pedidos sin entregar');
  // Efectivo esperado: lo cobrado de Ana y Beto (2 × 11.500) menos las 3 propinas (Mica se paga de esta caja).
  assert.strictEqual(sum.cash.expected, 23000 - 2000);
  assert.strictEqual(sum.tipsDetail.total, 5500, 'y el detalle muestra TODAS las propinas del turno');
  assert.strictEqual(sum.tipsDetail.count, 3);
  assert.deepStrictEqual(sum.tipsDetail.couriers.map((x) => [x.name, x.total, x.orders.length]), [['Juan', 3500, 2], ['Mica', 2000, 1]]);
  assert.strictEqual(sum.tipsDetail.couriers[1].orders[0].address, 'Mitre 123');
  assert.deepStrictEqual((await cash.tipsReport()).names, ['Juan', 'Mica']);

  // Al cerrar: se borran de "turno actual" y repartidores; el histórico queda dentro del arqueo cerrado.
  await sleep(5);
  const closed = await cash.close(s.id, { closedAt: new Date(), countedCash: 0, countedTransfer: 0 });
  const after = await cash.tipsReport();
  assert.strictEqual(after.pending.total, 0);
  assert.deepStrictEqual(after.pending.couriers, []);
  assert.deepStrictEqual(after.names, []);
  const hist = await cash.summary(closed, { tipsDetail: true });
  assert.strictEqual(hist.tipsDetail.total, 5500);
  assert.deepStrictEqual(hist.tipsDetail.couriers.map((x) => [x.name, x.total]), [['Juan', 3500], ['Mica', 2000]]);

  // Caja nueva: arranca limpia.
  await sleep(5);
  const s2 = await cash.open({ openedAt: new Date(), openingCash: 0, openingTransfer: 0 });
  const empty = await cash.summary(s2, { tipsDetail: true });
  assert.strictEqual(empty.tipsDetail.total, 0);
  assert.strictEqual((await cash.summary(closed, { tipsDetail: true })).tipsDetail.total, 5500, 'el histórico de la caja cerrada no cambia');
});

test('módulo propinas: validaciones del monto y el nombre', async () => {
  const c = createContainer();
  const cash = c.cashService;
  await cash.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  const a = await delivered(c, 'Ana', 20000); // vuelto 8.500
  const change = (await c.orderService.getById(a.id)).change;
  assert.ok(change > 0);
  const msg = (e) => Object.values(e.details || {}).join(' ') + e.message;
  await assert.rejects(() => tipSent(c, a.id, { mode: 'propina', tip: change + 1, courier: 'Juan' }), (e) => /más que el vuelto/.test(msg(e)));
  await assert.rejects(() => tipSent(c, a.id, { mode: 'propina', tip: -1, courier: 'Juan' }), (e) => /negativa/.test(msg(e)));
  await assert.rejects(() => tipSent(c, a.id, { mode: 'propina', tip: NaN, courier: 'Juan' }), (e) => /cuánto/.test(msg(e)));
  await assert.rejects(() => tipSent(c, a.id, { mode: 'propina', tip: 100, courier: '  ' }), (e) => /nombre del repartidor/.test(msg(e)));
  assert.strictEqual((await cash.tipsReport()).pending.total, 0, 'nada se cargó con datos inválidos');
  const ok = await tipSent(c, a.id, { mode: 'propina', tip: change, courier: 'Juan' });
  assert.strictEqual(ok.changeTip, change);
  assert.strictEqual(ok.changeCash, 0);
  // Un pedido rechazado no suma propinas.
  const rej = await c.orderService.createManual({ customer: { name: 'Rita', phone: '1' }, deliveryMethod: 'delivery', address: 'X 1', paymentMethod: 'efectivo', cashGiven: 30000, items: [line('philadelphia', 'x10')], accept: true });
  await c.orderService.reject(rej.id);
  await assert.rejects(() => tipSent(c, rej.id, { mode: 'propina', tip: 100, courier: 'Pedro' }));
  assert.strictEqual((await cash.tipsReport()).pending.total, change);
});

test('la propina solo se puede cargar con el pedido enviado (ni activo, ni listo, ni entregado)', async () => {
  const c = createContainer();
  const cash = c.cashService;
  await cash.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  const o = await c.orderService.createManual({ customer: { name: 'Hugo', phone: '1' }, deliveryMethod: 'delivery', address: 'Mitre 123', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: true });
  const tip = () => cash.settleChange(o.id, { mode: 'propina', tip: 1000, courier: 'Juan' });
  await assert.rejects(tip, /en preparación|activo|aceptado|solo se carga cuando está enviado/i);
  await c.orderService.markReady(o.id);
  await assert.rejects(tip, /solo se carga cuando está enviado/);
  await c.orderService.markSent(o.id);
  assert.strictEqual((await tip()).changeTip, 1000);
  await c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));
  await assert.rejects(tip, /entregado: la propina solo se carga cuando está enviado/);
  await assert.rejects(() => cash.settleChange(o.id, { mode: 'propina', tip: 0 }), /solo se carga cuando está enviado/);
  assert.strictEqual((await cash.tipsReport()).pending.total, 1000, 'la propina cargada en viaje queda');
  // Retiro en el local: nunca pasa por enviado, no lleva propina.
  const r = await delivered(c, 'Ana', 20000);
  await assert.rejects(() => cash.settleChange(r.id, { mode: 'propina', tip: 500, courier: 'Juan' }), /es de mostrador: no lleva propina/);
  // Ni siquiera antes de entregarlo (activo o listo).
  const m = await c.orderService.createManual({ customer: { name: 'Mora', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: true });
  await assert.rejects(() => cash.settleChange(m.id, { mode: 'propina', tip: 500, courier: 'Juan' }), /es de mostrador/);
  await c.orderService.markReady(m.id);
  await assert.rejects(() => cash.settleChange(m.id, { mode: 'propina', tip: 500, courier: 'Juan' }), /es de mostrador/);
});

test('delivery: el vuelto siempre se transfiere (menos la propina); mostrador: se devuelve en efectivo', async () => {
  const c = createContainer();
  const cash = c.cashService;
  const s = await cash.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 });
  // Delivery: total 41.000 no; acá 11.500 (sin envío en los tests) y paga con 20.000 → vuelto 8.500.
  const d = await c.orderService.createManual({ customer: { name: 'Brenda', phone: '1' }, deliveryMethod: 'delivery', address: 'Mitre 1290', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: true });
  await c.orderService.markReady(d.id);
  await c.orderService.markSent(d.id);
  // Aunque se pida "resto en efectivo", en delivery el resto se transfiere.
  const t = await cash.settleChange(d.id, { mode: 'propina', tip: 3000, rest: 'efectivo', courier: 'Mica' });
  assert.deepStrictEqual([t.changeTip, t.changeTransfer, t.changeCash], [3000, t.change - 3000, 0]);
  await c.orderService.markPaid(d.id).then(() => c.orderService.markDelivered(d.id));
  // Delivery sin propina: todo el vuelto se transfiere, sin tocar nada.
  const d2 = await c.orderService.createManual({ customer: { name: 'Hernán', phone: '1' }, deliveryMethod: 'delivery', address: 'Sarmiento 845', paymentMethod: 'efectivo', cashGiven: 20000, items: [line('philadelphia', 'x10')], accept: true });
  await c.orderService.markReady(d2.id);
  await c.orderService.markSent(d2.id);
  const del2 = await c.orderService.markPaid(d2.id).then(() => c.orderService.markDelivered(d2.id));
  assert.deepStrictEqual([del2.changeTransfer, del2.changeCash], [del2.change, 0]);
  // Mostrador: el vuelto se devuelve en mano.
  const m = await delivered(c, 'Ana', 20000);
  assert.deepStrictEqual([m.changeTransfer, m.changeCash], [0, m.change]);

  const sum = await cash.summary(s);
  // Efectivo: lo que entregaron los 3 (60.000) − vuelto en mano de mostrador − propina.
  assert.strictEqual(sum.cash.expected, 60000 - m.change - 3000);
  assert.strictEqual(sum.changeTransfer, (t.change - 3000) + del2.change);
  // Transferencia: lo cobrado por transferencia (0) menos los vueltos transferidos a clientes.
  assert.strictEqual(sum.transfer.change, sum.changeTransfer);
  assert.strictEqual(sum.transfer.expected, -sum.changeTransfer);
});
