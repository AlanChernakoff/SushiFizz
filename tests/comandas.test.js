const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');
const { orderPdf, comandaPdf, extrasOf, whenOf } = require('../src/services/ticketPdf');

const H = 3600e3;
const line = (itemId, variantId, quantity = 1, sauces = {}, cutlery = {}) => ({ itemType: 'product', itemId, variantId, quantity, sauces, cutlery, notes: '' });
const pages = (pdf) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;

test('comanda suelta (pedido futuro): se crea, no toca pedidos ni caja, se marca hecha y se borra', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - H), openingCash: 1000, openingTransfer: 0 });
  await assert.rejects(() => c.comandaService.create({ customerName: '', day: '2026-12-16', time: '19:00', itemsText: '' }), (e) => Boolean(e.details.customerName && e.details.items));
  await assert.rejects(() => c.comandaService.create({ customerName: 'Ana', day: 'mañana', time: '19', itemsText: 'x' }), (e) => Boolean(e.details.dueAt));
  const a = await c.comandaService.create({ customerName: 'Helena Hacovic', day: '2026-12-16', time: '19:00', itemsText: '10 x New York\n\n10 x Philadelphia\n5 x Niguiri', extras: '5 Soja 6 Teriyaki', by: 'Lucía' });
  const b = await c.comandaService.create({ customerName: 'Beto', day: '2026-12-16', time: '13:00', itemsText: '40 piezas surtidas' });
  assert.strictEqual(a.number, 1);
  assert.deepStrictEqual(a.items, ['10 x New York', '10 x Philadelphia', '5 x Niguiri']);
  assert.strictEqual(a.dueAt.getHours(), 19);
  // La que sale primero va arriba.
  assert.deepStrictEqual((await c.comandaService.list()).pending.map((x) => x.id), [b.id, a.id]);
  // No es un pedido: no aparece en la lista ni en el arqueo.
  assert.strictEqual((await c.orderService.listAll()).length, 0);
  const sum = await c.cashService.summary(s);
  assert.strictEqual(sum.count, 0);
  assert.strictEqual(sum.cash.expected, 1000);

  await c.comandaService.markDone(b.id, { by: 'Cocina' });
  let list = await c.comandaService.list();
  assert.deepStrictEqual([list.pending.length, list.done.length], [1, 1]);
  await c.comandaService.markDone(b.id, { done: false });
  await c.comandaService.remove(b.id, { by: 'Lucía' });
  list = await c.comandaService.list();
  assert.deepStrictEqual([list.pending.length, list.done.length], [1, 0]);
  await assert.rejects(() => c.comandaService.getById(b.id), /no encontrada/);
  assert.ok((await c.activityService.list()).some((e) => e.action === 'comanda.creada'));

  const pdf = await comandaPdf(a);
  assert.strictEqual(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.strictEqual(pages(pdf), 1);
});

test('adelantar a cocina un pedido programado: no cambia el estado ni entra a la caja', async () => {
  const c = createContainer();
  const s = await c.cashService.open({ openedAt: new Date(Date.now() - H), openingCash: 0, openingTransfer: 0 });
  const o = await c.orderService.createManual({
    customer: { name: 'Grande', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', accept: true,
    items: [line('philadelphia', 'x10', 3)], wantedFor: new Date(Date.now() + 20 * H),
  });
  assert.ok(o.isWaitingSchedule);
  await assert.rejects(() => c.orderService.accept(o.id), /se puede aceptar desde/);
  const sent = await c.orderService.sendToKitchen(o.id, { by: 'Caro' });
  assert.ok(sent.isInKitchen);
  assert.strictEqual(sent.kitchenSentBy, 'Caro');
  assert.strictEqual(sent.status, 'pendiente');
  assert.ok(sent.isWaitingSchedule && sent.isEditable);
  assert.strictEqual((await c.cashService.summary(s)).count, 0);
  assert.ok((await c.activityService.list()).some((e) => e.action === 'pedido.comanda' && /adelantada/.test(e.detail)));
  // Ya aceptado no hace falta adelantarlo.
  const now = await c.orderService.createManual({ customer: { name: 'Ya', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', accept: true, items: [line('agua', null)] });
  await assert.rejects(() => c.orderService.sendToKitchen(now.id), /adelantar a cocina/);
});

test('PDF de la comandera: comanda + ticket, cada parte en su hoja; salsas sumadas; "sale" según el horario', async () => {
  const c = createContainer();
  const wantedFor = new Date(2026, 11, 16, 19, 0);
  const o = await c.orderService.createManual({
    customer: { name: 'Helena Hacovic 🍣', phone: '1155556666' }, deliveryMethod: 'delivery', address: 'Belgrano 1234', paymentMethod: 'efectivo', cashGiven: 50000,
    items: [line('philadelphia', 'x10', 1, { soja: 2, teriyaki: 1 }, { palitos: 2 }), line('new-york', 'x10', 1, { soja: 2 })], notes: 'Sin sésamo',
  });
  o.wantedFor = wantedFor;
  assert.deepStrictEqual(extrasOf(o.lines), ['4 Soja', '1 Teriyaki', '2 Palitos']);
  assert.strictEqual(whenOf(o).main, 'SALE 19:00 hs');
  assert.strictEqual(whenOf({ createdAt: new Date() }).main, 'LO ANTES POSIBLE');
  const both = await orderPdf(o, c.config);
  assert.strictEqual(both.subarray(0, 5).toString(), '%PDF-');
  assert.strictEqual(pages(both), 2);
  assert.strictEqual(pages(await orderPdf(o, c.config, { parts: ['ticket'] })), 1);
  assert.strictEqual(pages(await orderPdf(o, c.config, { parts: ['comanda'] })), 1);
  // Marcado pago: el ticket cambia (lleva el cartel PAGADO); sin la marca, no se dice nada del pago.
  const unpaid = await orderPdf(o, c.config, { parts: ['ticket'] });
  o.paidMarkAt = new Date();
  const paid = await orderPdf(o, c.config, { parts: ['ticket'] });
  assert.ok(paid.length > unpaid.length);
});

test('las comandas quedan guardadas igual que los pedidos', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { attachJsonStore } = require('../src/repositories/jsonStore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sushi-comandas-'));
  const file = path.join(dir, 'db.json');
  const quiet = { log() {}, error() {} };
  const a = createContainer();
  const storeA = attachJsonStore(a.repos, file, { delayMs: 5, log: quiet });
  const made = await a.comandaService.create({ customerName: 'Ana', day: '2026-12-16', time: '20:30', itemsText: '20 piezas' });
  storeA.flush();
  const b = createContainer();
  attachJsonStore(b.repos, file, { delayMs: 5, log: quiet });
  const back = await b.comandaService.getById(made.id);
  assert.ok(back.dueAt instanceof Date);
  assert.strictEqual(back.dueAt.getTime(), made.dueAt.getTime());
  assert.strictEqual((await b.comandaService.create({ customerName: 'Beto', day: '2026-12-17', time: '12:00', itemsText: 'x' })).number, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
