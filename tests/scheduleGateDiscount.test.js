const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');

const line = (itemId, variantId, quantity = 1) => ({ itemType: 'product', itemId, variantId, quantity, sauces: {}, cutlery: {}, notes: '' });
const hidden = async (c, action) => (await c.activityService.list({ hidden: true })).filter((e) => e.action === action);

test('programado: no se acepta hasta 90 min antes; el cliente lo puede modificar mientras tanto', async () => {
  const c = createContainer();
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const wantedFor = new Date(Date.now() + 3 * 3600e3); // dentro de 3 h → se habilita en 1 h 30
  const o = await c.orderService.placeOrder(store, { customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'retiro', paymentMethod: 'transferencia', wantedFor });
  assert.strictEqual(o.acceptFrom.getTime(), wantedFor.getTime() - 90 * 60e3);
  assert.ok(o.isWaitingSchedule);
  assert.strictEqual(o.statusLabel, 'Programado');
  await assert.rejects(() => c.orderService.accept(o.id), /se puede aceptar desde las/);

  // El cliente lo cambia a "dentro de 1 hora": ya queda habilitado para aceptar.
  const soon = new Date(Date.now() + 60 * 60e3);
  const edited = await c.orderService.editOrder(o.id, { items: [{ ...o.lines[0] }], by: 'cliente', wantedFor: soon });
  assert.ok(!edited.isWaitingSchedule);
  const accepted = await c.orderService.accept(o.id);
  assert.strictEqual(accepted.status, 'confirmado');
  const log = await hidden(c, 'pedido.programado');
  assert.ok(log.some((e) => /Pasó a Activos/.test(e.detail)));
  assert.ok(log.some((e) => /Cambio de horario/.test(e.detail)));
});

test('panel: pedido programado no entra a Activos aunque se marque aceptar; bagel suelto a $ 0 solo en el panel', async () => {
  const c = createContainer();
  const o = await c.orderService.createManual({
    customer: { name: 'Cocina', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo',
    items: [line('bagel-suelto', 'unica', 2)], accept: true, wantedFor: new Date(Date.now() + 4 * 3600e3),
  });
  assert.strictEqual(o.total, 0);
  assert.strictEqual(o.status, 'pendiente');
  assert.ok(o.isWaitingSchedule);
  assert.ok((await hidden(c, 'pedido.cocina')).some((e) => /2× Bagel suelto/.test(e.detail)));
  // No está en la web ni se puede agregar al carrito; sí en el buscador del panel.
  await assert.rejects(() => c.cartService.addItem({}, { itemType: 'product', itemId: 'bagel-suelto', variantId: 'unica', quantity: 1, sauces: {}, cutlery: {} }));
  assert.ok(!(await c.catalogService.getEditorCatalog()).items.some((i) => i.itemId === 'bagel-suelto'));
  assert.ok((await c.catalogService.getEditorCatalog({ internal: true })).items.some((i) => i.itemId === 'bagel-suelto' && i.price === 0));
});

test('descuento: solo en Activos, fijo o porcentaje, ajusta el cobro y queda en el historial reservado', async () => {
  const c = createContainer();
  const pending = await c.orderService.createManual({ customer: { name: 'X', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', items: [line('philadelphia', 'x10', 2)] });
  await assert.rejects(() => c.orderService.applyDiscount(pending.id, { kind: 'fijo', value: 1000, reason: 'Cortesía del local' }), /solo a pedidos en Activos/);
  await assert.rejects(() => c.orderService.createManual({ customer: { name: 'X', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', items: [line('philadelphia', 'x10')], discount: { kind: 'fijo', value: 500, reason: 'Otro', note: 'x' } }),
    (e) => /solo a pedidos aceptados/.test(e.details.discount));

  const o = await c.orderService.createManual({
    customer: { name: 'Lu', phone: '' }, deliveryMethod: 'delivery', address: 'Calle 123', paymentMethod: 'efectivo', items: [line('philadelphia', 'x10', 2)],
    accept: true, discount: { kind: 'porcentaje', value: 10, reason: 'Cliente frecuente', by: 'Lucía' },
  });
  assert.strictEqual(o.subtotal, 23000);
  assert.strictEqual(o.discount.amount, 2300);
  assert.strictEqual(o.total, 23000 + c.config.deliveryFee - 2300);
  assert.strictEqual(o.paidTotal, o.total);

  // Sin motivo no se puede; "Otro" pide detalle.
  await assert.rejects(() => c.orderService.applyDiscount(o.id, { kind: 'fijo', value: 1000 }), (e) => /motivo/.test(e.details.discount));
  await assert.rejects(() => c.orderService.applyDiscount(o.id, { kind: 'fijo', value: 1000, reason: 'Otro' }), (e) => /motivo/.test(e.details.discount));

  const fixed = await c.orderService.applyDiscount(o.id, { kind: 'fijo', value: 3000, reason: 'Demora en la entrega', by: 'Lucía' });
  assert.strictEqual(fixed.total, 23000 + c.config.deliveryFee - 3000);
  assert.strictEqual(fixed.paidWith('efectivo'), fixed.total);

  // Modificar en Activos recalcula el porcentaje; el fijo se mantiene.
  const more = await c.orderService.editOrder(o.id, { items: [...fixed.lines, line('gaseosa', null)], by: 'local' });
  assert.strictEqual(more.discount.amount, 3000);
  const none = await c.orderService.applyDiscount(o.id, { kind: 'ninguno' });
  assert.strictEqual(none.discount, null);
  assert.strictEqual(none.total, none.subtotal + none.deliveryFee);
  const log = await hidden(c, 'pedido.descuento');
  assert.strictEqual(log.length, 3);
  assert.ok(log.some((e) => /Descuento quitado/.test(e.detail)));
  assert.ok(log.some((e) => /10% \(Cliente frecuente\)/.test(e.detail)));
});
