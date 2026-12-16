const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');

const H = 3600e3;
async function scheduledOrder(c, inMs) {
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  return c.orderService.placeOrder(store, { customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'retiro', paymentMethod: 'transferencia', wantedFor: new Date(Date.now() + inMs) });
}

test('el cliente reprograma: queda Reprogramado, el contador se mueve y el local ve el aviso', async () => {
  const c = createContainer();
  const o = await scheduledOrder(c, 3 * H);
  const later = new Date(Date.now() + 5 * H);
  const r = await c.orderService.reschedule(o.id, { wantedFor: later, by: 'cliente' });
  assert.strictEqual(r.status, 'reprogramado');
  assert.strictEqual(r.statusLabel, 'Reprogramado');
  assert.strictEqual(r.acceptFrom.getTime(), later.getTime() - 90 * 60e3);
  assert.ok(r.isWaitingSchedule);
  assert.strictEqual(r.rescheduledBy, 'cliente');
  assert.ok(r.previousWantedFor);
  assert.ok(r.hasUnseenChange);
  assert.match(r.lastChange.changes[0], /^Reprogramado: .* → /);
  await assert.rejects(() => c.orderService.accept(o.id), /se puede aceptar desde las/);
  const log = (await c.activityService.list()).filter((e) => e.action === 'pedido.reprogramado');
  assert.ok(log.some((e) => /lo reprogramó el cliente/.test(e.detail)));
});

test('el local reprograma un pedido ya aceptado: sigue aceptado (Activos) y queda marcado "reprogramado después de aceptado"', async () => {
  const c = createContainer();
  const o = await scheduledOrder(c, 60 * 60e3); // dentro de 1 h: ya se puede aceptar
  const accepted = await c.orderService.accept(o.id);
  const acceptedAt = accepted.acceptedAt;
  await assert.rejects(() => c.orderService.reschedule(o.id, { wantedFor: new Date(Date.now() + 4 * H), by: 'cliente' }), /escribinos por WhatsApp/);

  const when = new Date(Date.now() + 4 * H);
  const r = await c.orderService.reschedule(o.id, { wantedFor: when, by: 'local', staff: 'Lucía', note: 'mucha demanda' });
  assert.strictEqual(r.status, 'confirmado', 'no vuelve a Para aceptar');
  assert.strictEqual(r.acceptedAt, acceptedAt);
  assert.ok(!r.isWaitingSchedule);
  assert.strictEqual(r.rescheduledAfterAccept, true);
  assert.strictEqual(new Date(r.wantedFor).getTime(), when.getTime());
  assert.ok(r.rescheduledAt);
  assert.strictEqual(r.adminNote, 'mucha demanda');
  const log = (await c.activityService.list()).filter((e) => e.action === 'pedido.reprogramado');
  assert.ok(log.some((e) => /después de aceptado/.test(e.detail) && e.by === 'Lucía'));
  // No se puede pasar a listo hasta 45 min antes del nuevo horario.
  assert.strictEqual(new Date(r.readyFrom).getTime(), when.getTime() - 45 * 60e3);
  assert.ok(r.isWaitingReady);
  await assert.rejects(() => c.orderService.markReady(o.id), /se puede marcar listo desde las/);
  assert.strictEqual((await c.orderService.getById(o.id)).status, 'confirmado');
  // Faltando menos de 45 min (se reprograma para dentro de 40): ya se puede.
  const soon = await c.orderService.reschedule(o.id, { wantedFor: new Date(Date.now() + 40 * 60e3), by: 'local' });
  assert.ok(!soon.isWaitingReady);
  assert.strictEqual((await c.orderService.markReady(o.id)).status, 'listo');
  await assert.rejects(() => c.orderService.reschedule(o.id, { wantedFor: null }), /No se puede reprogramar/);

  // Uno sin aceptar: queda Reprogramado, sin la marca.
  const p = await scheduledOrder(c, 60 * 60e3);
  const rp = await c.orderService.reschedule(p.id, { wantedFor: new Date(Date.now() + 5 * H), by: 'local' });
  assert.strictEqual(rp.status, 'reprogramado');
  assert.strictEqual(rp.rescheduledAfterAccept, false);
});

test('aceptado sin reprogramar, o reprogramado a "lo antes posible": se puede pasar a listo enseguida', async () => {
  const c = createContainer();
  const o = await scheduledOrder(c, 60 * 60e3);
  await c.orderService.accept(o.id);
  const p = await scheduledOrder(c, 60 * 60e3);
  await c.orderService.accept(p.id);
  await c.orderService.reschedule(p.id, { wantedFor: new Date(Date.now() + 5 * H), by: 'local' });
  await assert.rejects(() => c.orderService.markReady(p.id), /se puede marcar listo desde/);
  const asap = await c.orderService.reschedule(p.id, { wantedFor: null, by: 'local' });
  assert.strictEqual(asap.readyFrom, null);
  assert.strictEqual((await c.orderService.markReady(p.id)).status, 'listo');
  assert.strictEqual((await c.orderService.markReady(o.id)).status, 'listo');
});

test('pedido pago: se marca en listo/enviado (y en activos si es transferencia), queda el tilde y no entra al arqueo hasta entregarse', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - H), openingCash: 0, openingTransfer: 0 });
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const o = await c.orderService.placeOrder(store, { customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'retiro', paymentMethod: 'transferencia' });
  await c.orderService.accept(o.id);
  // Transferencia: se puede marcar pago ya en Activos; sigue el camino normal y no suma hasta entregarse.
  assert.ok((await c.orderService.markPaid(o.id)).isMarkedPaid);
  assert.strictEqual((await c.orderService.getById(o.id)).status, 'confirmado');
  assert.strictEqual((await c.cashService.summary(s)).orders.length, 0);
  assert.ok(!(await c.orderService.markPaid(o.id, false)).isMarkedPaid);
  // En efectivo no: en Activos todavía no se cobró.
  const cashOrder = await c.orderService.createManual({ customer: { name: 'Efe', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', accept: true, items: [{ itemType: 'product', itemId: 'agua', variantId: null, quantity: 1, sauces: {}, cutlery: {}, notes: '' }] });
  await assert.rejects(() => c.orderService.markPaid(cashOrder.id), /marcar como pago/);
  await c.orderService.markReady(o.id);
  const p = await c.orderService.markPaid(o.id);
  assert.ok(p.isMarkedPaid);
  let sum = await c.cashService.summary(s);
  assert.strictEqual(sum.orders.length, 0);
  assert.strictEqual(sum.transfer.expected, 0);
  assert.ok(!(await c.orderService.markPaid(o.id, false)).isMarkedPaid);
  await assert.rejects(() => c.orderService.markDelivered(o.id), /no está marcado como pago/);
  await c.orderService.markPaid(o.id);
  // En enviado también se puede marcar.
  (await c.orderService.getById(o.id)).status = 'enviado';
  assert.ok(!(await c.orderService.markPaid(o.id, false)).isMarkedPaid);
  assert.ok((await c.orderService.markPaid(o.id)).isMarkedPaid);
  const d = await c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));
  sum = await c.cashService.summary(s);
  assert.strictEqual(sum.orders.length, 1);
  assert.strictEqual(sum.transfer.expected, d.total);
});
