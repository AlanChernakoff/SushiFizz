const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');
const { parseOrderItems } = require('../src/validators/orderItemsValidator');

const line = (itemId, variantId, quantity = 1, extra = {}) => ({ itemType: 'product', itemId, variantId, quantity, sauces: {}, cutlery: {}, notes: '', ...extra });

test('el panel carga un pedido de cero (mostrador y delivery) con los precios del menú', async () => {
  const c = createContainer();
  const o = await c.orderService.createManual({
    customer: { name: 'Cliente mostrador', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', cashGiven: 30000,
    items: [line('philadelphia', 'x10', 2, { sauces: { soja: 4, maracuya: 1 } }), line('gaseosa', null)], accept: true, by: 'Lucía',
  });
  assert.strictEqual(o.total, 11500 * 2 + 800 + 2800);
  assert.strictEqual(o.status, 'confirmado');
  assert.strictEqual(o.source, 'local');
  assert.strictEqual(o.change, 30000 - o.total);

  const d = await c.orderService.createManual({
    customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'delivery', address: 'Av. Siempreviva 742', paymentMethod: 'transferencia',
    items: [line('wok-pollo', 'unica')],
  });
  assert.strictEqual(d.status, 'pendiente');
  assert.strictEqual(d.total, 14000 + c.config.deliveryFee);

  // Tope de salsas: 10 piezas → hasta 2 de cada una.
  await assert.rejects(() => c.orderService.createManual({
    customer: { name: 'X', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', items: [line('philadelphia', 'x10', 1, { sauces: { soja: 3 } })],
  }), (err) => /máximo 2/.test(err.details?.items));
  // Sin productos no se puede.
  assert.throws(() => parseOrderItems('[]', { sauces: [], cutlery: [] }), (err) => /al menos un producto/.test(err.details?.items));
});

test('modificar antes de aceptar: recalcula total y cobro, avisa al panel y deja registro reservado del valor', async () => {
  const c = createContainer();
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const o = await c.orderService.placeOrder(store, { customer: { name: 'Beto', phone: '1155556666' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'efectivo' });
  const [first] = o.lines;

  // El cliente agrega una gaseosa y quita nada.
  const edited = await c.orderService.editOrder(o.id, { items: [{ ...first }, line('gaseosa', null)], by: 'cliente' });
  assert.strictEqual(edited.total, 11500 + 2800);
  assert.deepStrictEqual(edited.payments, { efectivo: 14300 }); // cobraba justo → sigue cobrando justo
  assert.ok(edited.hasUnseenChange);
  assert.deepStrictEqual(edited.lastChange.changes, ['+1× Gaseosa 500 ml']);

  // El local lo vio.
  assert.strictEqual((await c.orderService.markChangeSeen(o.id)).hasUnseenChange, false);

  // El local quita el roll (X) y deja solo la gaseosa.
  const gaseosa = edited.lines.find((l) => l.itemId === 'gaseosa');
  const byLocal = await c.orderService.editOrder(o.id, { items: [{ ...gaseosa }], by: 'local', staff: 'Lucía' });
  assert.strictEqual(byLocal.total, 2800);
  assert.strictEqual(byLocal.hasUnseenChange, false);
  assert.deepStrictEqual(byLocal.lastChange.changes, ['−1× Philadelphia (10 piezas)']);

  // Registro general: "Modificado". Reservado: los cambios de valor.
  const log = await c.activityService.list();
  assert.strictEqual(log.filter((e) => e.action === 'pedido.modificado').length, 2);
  const reserved = await c.activityService.list({ hidden: true });
  assert.strictEqual(reserved.filter((e) => e.action === 'pedido.valor').length, 2);
  assert.strictEqual(log.some((e) => e.hidden), false);

  // Pago dividido / cambio de método → reservado.
  await c.orderService.setPayments(o.id, { efectivo: 1000, transferencia: 1800 });
  await c.orderService.setPayments(o.id, { transferencia: 2800 });
  const pays = (await c.activityService.list({ hidden: true })).filter((e) => e.action === 'pedido.pago');
  assert.match(pays[1].detail, /^Pago dividido/);
  assert.match(pays[0].detail, /^Cambio de método de pago/);

  // Una vez aceptado ya no se puede modificar.
  await c.orderService.accept(o.id);
  await assert.rejects(() => c.orderService.editOrder(o.id, { items: [{ ...gaseosa }], by: 'cliente' }), /ya no se puede modificar/);
  // El local sí puede mientras está en Activos (aceptado)…
  const inActive = await c.orderService.editOrder(o.id, { items: [{ ...gaseosa, quantity: 2 }], by: 'local' });
  assert.strictEqual(inActive.total, 5600);
  assert.strictEqual(inActive.status, 'confirmado');
  // …pero ya no cuando está listo para entregar.
  await c.orderService.markReady(o.id);
  await assert.rejects(() => c.orderService.editOrder(o.id, { items: [{ ...gaseosa }], by: 'local' }), /hasta que está en Activos/);
});

test('si el efectivo no alcanza: avisa (cliente) o permite dividir efectivo + transferencia', async () => {
  const c = createContainer();
  const items = [{ ...line('combo-20', null), itemType: 'promotion' }]; // 24.000 (promo sin horario)
  const base = { customer: { name: 'X', phone: '' }, deliveryMethod: 'retiro', items };

  // Panel: dividido 15.000 efectivo + 9.000 transferencia, abona con 20.000 → vuelto 5.000.
  const split = await c.orderService.createManual({ ...base, payment: { mode: 'dividido', efectivo: 15000, transferencia: 9000 }, cashGiven: 20000 });
  assert.deepStrictEqual(split.payments, { efectivo: 15000, transferencia: 9000 });
  assert.strictEqual(split.paymentDiff, 0);
  assert.strictEqual(split.change, 5000);

  // Panel: efectivo pero entrega menos → no se bloquea, queda restante (el panel lo avisa y pide confirmar).
  const short = await c.orderService.createManual({ ...base, paymentMethod: 'efectivo', cashGiven: 20000 });
  assert.deepStrictEqual(short.payments, { efectivo: 20000 });
  assert.strictEqual(short.paymentDiff, -4000);
  const reserved = await c.activityService.list({ hidden: true });
  assert.ok(reserved.some((e) => e.orderId === split.id && /Pago dividido/.test(e.detail)));
  assert.ok(reserved.some((e) => e.orderId === short.id && /restante/.test(e.detail)));

  // Cliente (checkout): abona 15.000 y transfiere el resto.
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 2, sauces: {}, cutlery: {} }); // 23.000
  const web = await c.orderService.placeOrder(store, { customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'efectivo', cashGiven: 15000, transferPart: 8000 });
  assert.deepStrictEqual(web.payments, { efectivo: 15000, transferencia: 8000 });
  assert.strictEqual(web.isSplitPayment, true);

  // Cliente sin dividir y sin alcanzar: se le avisa.
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 2, sauces: {}, cutlery: {} });
  await assert.rejects(
    () => c.orderService.placeOrder(store, { customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'efectivo', cashGiven: 15000 }),
    (err) => /no alcanza.*transferencia/.test(err.details?.cashGiven),
  );

  // Cliente modificando: agrega una gaseosa, no le alcanza el efectivo y pasa el resto a transferencia.
  const store2 = {};
  await c.cartService.addItem(store2, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const o = await c.orderService.placeOrder(store2, { customer: { name: 'Beto', phone: '1155556666' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'efectivo', cashGiven: 12000 });
  const more = [{ ...o.lines[0] }, line('gaseosa', null)]; // 14.300
  await assert.rejects(() => c.orderService.editOrder(o.id, { items: more, by: 'cliente', cashGiven: 12000 }), (err) => /no alcanza/.test(err.details?.cashGiven));
  const edited = await c.orderService.editOrder(o.id, { items: more, by: 'cliente', cashGiven: 12000, payment: { mode: 'dividido', efectivo: null, transferencia: 2300 } });
  assert.deepStrictEqual(edited.payments, { efectivo: 12000, transferencia: 2300 });
  assert.ok(edited.lastChange.changes.some((c) => /^Pago: efectivo \D+12\.000 \+ transferencia \D+2\.300$/.test(c)));
});
