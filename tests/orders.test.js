const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');

async function place(container, { name = 'Juan', deliveryMethod = 'delivery', paymentMethod = 'efectivo' } = {}) {
  const store = {};
  await container.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  return container.orderService.placeOrder(store, {
    customer: { name, phone: '1155556666' }, deliveryMethod, address: deliveryMethod === 'delivery' ? 'Calle 123' : null, paymentMethod,
  });
}

test('circuito delivery: aceptar → listo → enviado → entregado', async () => {
  const c = createContainer();
  const s = c.orderService;
  const o = await place(c);
  await assert.rejects(() => s.markReady(o.id), /No se puede/);
  await s.accept(o.id);
  await assert.rejects(() => s.markPaid(o.id).then(() => s.markDelivered(o.id)), /No se puede/);
  await s.markReady(o.id);
  await assert.rejects(() => s.markPaid(o.id).then(() => s.markDelivered(o.id)), /No se puede/); // delivery: primero enviado
  await s.markSent(o.id);
  const done = await s.markPaid(o.id).then(() => s.markDelivered(o.id));
  assert.strictEqual(done.status, 'entregado');
  assert.ok(done.deliveredAt);
});

test('retiro: de listo pasa directo a entregado', async () => {
  const c = createContainer();
  const o = await place(c, { deliveryMethod: 'retiro' });
  await c.orderService.accept(o.id);
  await c.orderService.markReady(o.id);
  await assert.rejects(() => c.orderService.markSent(o.id), /retirar/);
  assert.strictEqual((await c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id))).status, 'entregado');
});

test('caja: solo entregados, totales por método y filtros', async () => {
  const c = createContainer();
  const s = c.orderService;
  const deliver = async (o) => { await s.accept(o.id); await s.markReady(o.id); await s.markPaid(o.id).then(() => s.markDelivered(o.id)); };
  const a = await place(c, { name: 'Ana', deliveryMethod: 'retiro', paymentMethod: 'efectivo' });
  const b = await place(c, { name: 'Bruno', deliveryMethod: 'retiro', paymentMethod: 'transferencia' });
  await place(c, { name: 'Carla' }); // pendiente: no suma
  await deliver(a); await deliver(b);

  let r = await s.cashReport();
  assert.strictEqual(r.totals.count, 2);
  assert.strictEqual(r.totals.cash, a.total);
  assert.strictEqual(r.totals.transfer, b.total);

  await s.changePaymentMethod(b.id, 'efectivo');
  r = await s.cashReport({ paymentMethod: 'efectivo' });
  assert.strictEqual(r.totals.cash, a.total + b.total);
  assert.strictEqual(r.totals.transfer, 0);

  assert.strictEqual((await s.cashReport({ name: 'ana' })).totals.count, 1);
  assert.strictEqual((await s.cashReport({ from: new Date(2000, 0, 1), to: new Date(2000, 0, 2) })).totals.count, 0);
  await assert.rejects(() => s.changePaymentMethod(a.id, 'bitcoin'), /Datos inválidos/);
});

test('pago dividido: cada parte suma en su método y tiene que dar el total', async () => {
  const c = createContainer();
  const s = c.orderService;
  const o = await place(c, { name: 'Dani', deliveryMethod: 'retiro', paymentMethod: 'efectivo' }); // 11.500
  await s.accept(o.id); await s.markReady(o.id); await s.markPaid(o.id).then(() => s.markDelivered(o.id));

  const updated = await s.setPayments(o.id, { efectivo: 6500, transferencia: 5000 });
  assert.ok(updated.isSplitPayment);
  assert.strictEqual(updated.paymentMethod, 'efectivo'); // el de mayor monto

  const all = await s.cashReport();
  assert.strictEqual(all.totals.cash, 6500);
  assert.strictEqual(all.totals.transfer, 5000);
  assert.strictEqual(all.totals.total, 11500);

  const onlyTransfer = await s.cashReport({ paymentMethod: 'transferencia' });
  assert.strictEqual(onlyTransfer.totals.total, 5000);
  assert.strictEqual(onlyTransfer.orders[0].counted, 5000);

  await s.changePaymentMethod(o.id, 'transferencia');
  assert.strictEqual((await s.cashReport()).totals.transfer, 11500);
});

test('cobro distinto al total: guarda sobrante o restante y la caja suma lo cobrado', async () => {
  const c = createContainer();
  const s = c.orderService;
  const o = await place(c, { name: 'Fede', deliveryMethod: 'retiro', paymentMethod: 'efectivo' }); // 11.500
  await s.accept(o.id); await s.markReady(o.id); await s.markPaid(o.id).then(() => s.markDelivered(o.id));

  let u = await s.setPayments(o.id, { efectivo: 11400, transferencia: 0 });
  assert.strictEqual(u.paymentDiff, -100); // restante
  let r = await s.cashReport();
  assert.strictEqual(r.totals.cash, 11400);
  assert.strictEqual(r.totals.paymentDiff, -100);

  u = await s.setPayments(o.id, { efectivo: 10000, transferencia: 2000 });
  assert.strictEqual(u.paymentDiff, 500); // sobrante
  r = await s.cashReport();
  assert.strictEqual(r.totals.transfer, 2000);
  assert.strictEqual(r.totals.total, 12000);
  await assert.rejects(() => s.setPayments(o.id, { efectivo: 0, transferencia: 0 }), /Datos inválidos/);
});

test('cambiar pago: "paga con" se puede corregir o quitar, y el vuelto se recalcula', async () => {
  const c = createContainer();
  const s = c.orderService;
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const o = await s.placeOrder(store, { customer: { name: 'Gabriel', phone: '1145458756' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'efectivo', cashGiven: 150000 });
  assert.strictEqual(o.change, 150000 - o.total);

  // Sin informar "paga con" no se toca (así funciona el cambio de pago desde la caja).
  assert.strictEqual((await s.setPayments(o.id, { efectivo: o.total })).change, 150000 - o.total);
  // Vacío: paga justo, sin vuelto.
  let u = await s.setPayments(o.id, { efectivo: o.total }, { cashGiven: null });
  assert.strictEqual(u.cashGiven, null);
  assert.strictEqual(u.change, 0);
  // Otro billete: vuelto nuevo.
  u = await s.setPayments(o.id, { efectivo: o.total }, { cashGiven: o.total + 500 });
  assert.strictEqual(u.change, 500);
  // Un monto que no supera lo que paga en efectivo, o todo por transferencia: sin vuelto.
  assert.strictEqual((await s.setPayments(o.id, { efectivo: o.total }, { cashGiven: o.total })).cashGiven, null);
  assert.strictEqual((await s.setPayments(o.id, { transferencia: o.total }, { cashGiven: 150000 })).cashGiven, null);
  await assert.rejects(() => s.setPayments(o.id, { efectivo: o.total }, { cashGiven: NaN }), /Datos inválidos/);
});

test('cambiar pago: quita el vuelto pero la propina ya asignada se mantiene', async () => {
  const c = createContainer();
  const s = c.orderService;
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const o = await s.placeOrder(store, { customer: { name: 'Ana', phone: '1145458756' }, deliveryMethod: 'delivery', address: 'Calle 123', paymentMethod: 'efectivo', cashGiven: 50000 });
  await c.repos.orders.update(o.id, { changeHandling: { mode: 'propina', tip: 1000, transfer: 0, courier: 'Juan' } });
  const u = await s.setPayments(o.id, { efectivo: o.total }, { cashGiven: null });
  assert.strictEqual(u.changeTip, 1000);
  assert.strictEqual(u.change, 1000); // del vuelto queda solo la propina
  assert.strictEqual(u.changeHandling.courier, 'Juan');
  // Dividido: la propina sigue.
  const v = await s.setPayments(o.id, { efectivo: 5000, transferencia: o.total - 5000 }, { cashGiven: null });
  assert.strictEqual(v.changeTip, 1000);
  // Todo por transferencia la borraría: no se permite.
  await assert.rejects(() => s.setPayments(o.id, { transferencia: o.total }, { cashGiven: null }), /propina/);
  assert.strictEqual((await s.getById(o.id)).changeTip, 1000);
  const logs = (await c.activityService.list({ hidden: true })).filter((e) => e.action === 'pedido.pago');
  assert.ok(logs.some((e) => /se mantiene la propina/.test(e.detail)));
});
