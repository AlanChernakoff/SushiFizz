const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const line = (itemId, variantId) => ({ itemType: 'product', itemId, variantId, quantity: 1, sauces: {}, cutlery: {}, notes: '' });
async function delivered(c, name, method = 'efectivo') {
  const o = await c.orderService.createManual({ customer: { name, phone: '' }, deliveryMethod: 'retiro', paymentMethod: method, items: [line('philadelphia', 'x10')], accept: true });
  await c.orderService.markReady(o.id);
  return c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));
}

test('borrar un arqueo y volver a abrir la caja en ese horario: toma sus pedidos y gastos', async () => {
  const c = createContainer();
  const cash = c.cashService;
  const s1 = await cash.open({ openedAt: new Date(Date.now() - 2 * 3600e3), openingCash: 10000, openingTransfer: 0 });
  const a = await delivered(c, 'Ana');
  await cash.addEntry({ kind: 'gasto', method: 'efectivo', amount: 2000, description: 'Hielo' });
  await sleep(5);
  const close1 = new Date();
  await cash.close(s1.id, { closedAt: close1, countedCash: 21000, countedTransfer: 0 });
  await sleep(5);
  const s2 = await cash.open({ openedAt: new Date(), openingCash: 21000, openingTransfer: 0 });
  const b = await delivered(c, 'Beto', 'transferencia');
  await sleep(5);
  await cash.close(s2.id, { closedAt: new Date(), countedCash: 21000, countedTransfer: 11500 });

  // Con la caja 1 cerrada, su pedido no se puede borrar…
  await assert.rejects(() => cash.deleteOrder(a.id, { reason: 'prueba' }), /ya está cerrada|no se puede borrar/);
  // …ni abrir una caja que se superponga.
  await assert.rejects(() => cash.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 0, openingTransfer: 0 }), /cae dentro de la caja #1/);

  const { session, summary } = await cash.deleteSession(s1.id, { reason: 'Mal contado', by: 'Lucía' });
  assert.ok(session.deletedAt);
  assert.strictEqual(summary.count, 1);
  assert.deepStrictEqual((await cash.list()).map((s) => s.number), [2]);
  assert.deepStrictEqual((await cash.uncounted()).map((o) => o.id), [a.id]);
  assert.strictEqual((await c.repos.cashEntries.findAll())[0].sessionId, null);
  const visible = (await c.activityService.list()).find((e) => e.action === 'caja.borrada');
  assert.match(visible.detail, /Motivo: Mal contado/);
  assert.ok((await c.activityService.list({ hidden: true })).some((e) => e.action === 'caja.arqueo_borrado' && /esperado/.test(e.detail)));

  // Nueva caja con la hora que corresponde: toma el pedido de Ana y el gasto, no el de Beto (caja #2).
  const s3 = await cash.open({ openedAt: new Date(s1.openedAt), openingCash: 10000, openingTransfer: 0 });
  assert.strictEqual(s3.number, 3);
  const live = await cash.summary(s3);
  assert.deepStrictEqual(live.orders.map((o) => o.id), [a.id]);
  assert.strictEqual(live.cash.expenses, 2000);
  assert.strictEqual(live.cash.expected, 10000 + 11500 - 2000);
  // No puede cerrar pasando la apertura de la caja #2.
  await assert.rejects(() => cash.close(s3.id, { closedAt: new Date(), countedCash: 0, countedTransfer: 0 }), /no puede pasar la apertura de la caja #2/);
  const closed = await cash.close(s3.id, { closedAt: close1, countedCash: 19500, countedTransfer: 0 });
  assert.deepStrictEqual(closed.system.orderIds, [a.id]);
  assert.ok(!(await cash.summary(s2)).orders.some((o) => o.id === a.id));
  assert.ok(b);
});
