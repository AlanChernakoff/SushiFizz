const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');

const minutesAgo = (m) => new Date(Date.now() - m * 60_000);

async function deliveredOrder(c, { name, paymentMethod, deliveredAt }) {
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} }); // 11.500
  const o = await c.orderService.placeOrder(store, { customer: { name, phone: '1155556666' }, deliveryMethod: 'retiro', address: null, paymentMethod });
  await c.orderService.accept(o.id); await c.orderService.markReady(o.id); await c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));
  await c.repos.orders.update(o.id, { deliveredAt }); // simula la hora de entrega
  return o;
}

test('abrir y cerrar caja: cuenta solo lo entregado en la franja y guarda el arqueo', async () => {
  const c = createContainer();
  const cash = c.cashService;
  await deliveredOrder(c, { name: 'Antes', paymentMethod: 'efectivo', deliveredAt: minutesAgo(120) }); // fuera del turno
  await deliveredOrder(c, { name: 'Ana', paymentMethod: 'efectivo', deliveredAt: minutesAgo(50) });
  await deliveredOrder(c, { name: 'Beto', paymentMethod: 'transferencia', deliveredAt: minutesAgo(40) });
  await deliveredOrder(c, { name: 'Tarde', paymentMethod: 'efectivo', deliveredAt: minutesAgo(5) });   // después del cierre

  const s = await cash.open({ openedAt: minutesAgo(60), openingCash: 10000, openingTransfer: 0 });
  await assert.rejects(() => cash.open({ openedAt: new Date(), openingCash: 0, openingTransfer: 0 }), /Ya hay una caja abierta/);

  const live = await cash.summary(s);
  assert.strictEqual(live.count, 3); // Ana, Beto y Tarde (en vivo, hasta ahora)

  const closed = await cash.close(s.id, { closedAt: minutesAgo(30), countedCash: 21000, countedTransfer: 11500 });
  const sum = await cash.summary(closed);
  assert.strictEqual(sum.count, 2); // solo Ana y Beto
  assert.strictEqual(sum.cash.expected, 21500);   // 10.000 inicial + 11.500
  assert.strictEqual(sum.cash.diff, -500);        // faltante
  assert.strictEqual(sum.transfer.expected, 11500);
  assert.strictEqual(sum.transfer.diff, 0);

  // Cambio de turno: no se puede abrir antes del cierre anterior; "Tarde" cuenta en el turno siguiente.
  await assert.rejects(() => cash.open({ openedAt: minutesAgo(35), openingCash: 0, openingTransfer: 0 }), /cae dentro de la caja #1/);
  assert.strictEqual((await cash.uncounted()).length, 1);
  const next = await cash.open({ openedAt: minutesAgo(30), openingCash: 21000, openingTransfer: 0 });
  assert.strictEqual((await cash.summary(next)).count, 1);
  assert.strictEqual((await cash.list()).length, 2);
});

test('valida montos y horarios', async () => {
  const { cashService: cash } = createContainer();
  await assert.rejects(() => cash.open({ openedAt: new Date(), openingCash: null, openingTransfer: 0 }), /Datos inválidos/);
  await assert.rejects(() => cash.open({ openedAt: new Date(Date.now() + 3_600_000), openingCash: 0, openingTransfer: 0 }), /futuro/);
  const s = await cash.open({ openedAt: minutesAgo(10), openingCash: 0, openingTransfer: 0 });
  await assert.rejects(() => cash.close(s.id, { closedAt: minutesAgo(20), countedCash: 0, countedTransfer: 0 }), /después de la apertura/);
});

test('abrir/cerrar con hora HH:MM obligatoria; el día lo pone el sistema', async () => {
  const { cashService: cash } = createContainer();
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  await assert.rejects(() => cash.open({ openTime: '', openingCash: 0, openingTransfer: 0 }), /Datos inválidos/);
  await assert.rejects(() => cash.open({ openTime: '25:00', openingCash: 0, openingTransfer: 0 }), /Datos inválidos/);
  const opened = await cash.open({ openTime: hhmm(minutesAgo(30)), openingCash: 5000, openingTransfer: 0 });
  assert.strictEqual(opened.openedAt.toDateString(), minutesAgo(30).toDateString());
  await assert.rejects(() => cash.close(opened.id, { closeTime: '', countedCash: 0, countedTransfer: 0 }), /Datos inválidos/);
  await assert.rejects(() => cash.close(opened.id, { closeTime: hhmm(new Date()), countedCash: 5000, countedTransfer: null }), /Datos inválidos/);
  const closed = await cash.close(opened.id, { closeTime: hhmm(new Date()), countedCash: 5000, countedTransfer: 0 });
  assert.ok(closed.closedAt <= new Date());
});

test('gastos y movimientos de caja ajustan el arqueo según el método', async () => {
  const c = createContainer();
  const cash = c.cashService;
  await assert.rejects(() => cash.addEntry({ kind: 'gasto', method: 'efectivo', amount: 100, description: 'x' }), /No hay una caja abierta/);
  const s = await cash.open({ openedAt: minutesAgo(10), openingCash: 10000, openingTransfer: 5000 });

  await cash.addEntry({ kind: 'gasto', method: 'efectivo', amount: 2000, description: 'Salmón', category: 'Insumos' });
  await cash.addEntry({ kind: 'gasto', method: 'transferencia', amount: 1500, description: 'Internet' });
  await cash.addEntry({ kind: 'ingreso', method: 'efectivo', amount: 3000, description: 'Cambio del banco' });
  const out = await cash.addEntry({ kind: 'egreso', method: 'efectivo', amount: 500, description: 'Retiro' });
  await assert.rejects(() => cash.addEntry({ kind: 'gasto', method: 'efectivo', amount: 0, description: 'x' }), /Datos inválidos/);
  await assert.rejects(() => cash.addEntry({ kind: 'gasto', method: 'efectivo', amount: 10, description: '' }), /Datos inválidos/);

  let sum = await cash.summary(s);
  assert.strictEqual(sum.cash.expected, 10000 - 2000 + 3000 - 500);   // 10.500
  assert.strictEqual(sum.transfer.expected, 5000, 'Transferencia: solo lo cobrado; el gasto por transferencia no se descuenta');
  assert.strictEqual(sum.transfer.expenses, 0);

  await cash.removeEntry(out.id);                                      // se puede mientras la caja está abierta
  sum = await cash.summary(s);
  assert.strictEqual(sum.cash.expected, 11000);

  const { entries, totals } = await cash.listEntries({ kinds: ['gasto'] });
  assert.strictEqual(entries.length, 2);
  assert.strictEqual(totals.all, -3500);

  const closed = await cash.close(s.id, { closedAt: new Date(), countedCash: 11000, countedTransfer: 5000 });
  sum = await cash.summary(closed);
  assert.strictEqual(sum.cash.diff, 0);
  assert.strictEqual(sum.transfer.diff, 0);
  const [anyEntry] = (await cash.listEntries({ kinds: ['gasto'] })).entries;
  await assert.rejects(() => cash.removeEntry(anyEntry.id), /ya está cerrada/);
});

test('efectivo: con cuánto abona, vuelto y su efecto en el arqueo', async () => {
  const c = createContainer();
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} }); // 11.500
  const base = { customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'efectivo' };
  await assert.rejects(() => c.orderService.placeOrder(store, { ...base, cashGiven: 10000 }), /Datos inválidos/);
  const s = await c.cashService.open({ openedAt: minutesAgo(5), openingCash: 5000, openingTransfer: 0 });
  const o = await c.orderService.placeOrder(store, { ...base, cashGiven: 20000 });
  assert.strictEqual(o.change, 8500);
  await c.orderService.accept(o.id); await c.orderService.markReady(o.id); await c.orderService.markPaid(o.id).then(() => c.orderService.markDelivered(o.id));

  const sum = await c.cashService.summary(s);
  assert.strictEqual(sum.cash.received, 20000);  // lo que entregó el cliente
  assert.strictEqual(sum.cash.change, 8500);     // vuelto devuelto
  assert.strictEqual(sum.cash.expected, 5000 + 11500);
});

test('borrar pedidos: no se borran los enviados ni entregados; los demás sí y quedan en el registro', async () => {
  const c = createContainer();
  const cash = c.cashService;
  const s = await cash.open({ openedAt: minutesAgo(60), openingCash: 1000, openingTransfer: 0 });
  const ana = await deliveredOrder(c, { name: 'Ana', paymentMethod: 'efectivo', deliveredAt: minutesAgo(30) });
  assert.strictEqual((await cash.summary(s)).cash.expected, 1000 + 11500);

  // Entregado: no se puede borrar (ni desde la caja ni desde Pedidos) y sigue sumando en el arqueo.
  await assert.rejects(() => cash.deleteOrder(ana.id, { reason: 'duplicado' }), /entregado: no se puede borrar/);
  await assert.rejects(() => c.orderService.remove(ana.id), /no se puede borrar/);
  assert.strictEqual((await cash.summary(s)).cash.expected, 1000 + 11500);

  // Enviado: tampoco.
  const sent = await c.orderService.createManual({ customer: { name: 'Hugo', phone: '1' }, deliveryMethod: 'delivery', address: 'Mitre 1', paymentMethod: 'efectivo', items: [{ itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {}, notes: '' }], accept: true });
  await c.orderService.markReady(sent.id);
  await c.orderService.markSent(sent.id);
  await assert.rejects(() => cash.deleteOrder(sent.id, { reason: 'prueba' }), /enviado: no se puede borrar/);

  // Pendiente y "listo": se pueden borrar y no tocan la caja. Queda en el registro reservado, con motivo y responsable.
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const pend = await c.orderService.placeOrder(store, { customer: { name: 'Caro', phone: '1' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'transferencia' });
  assert.strictEqual((await cash.deleteOrder(pend.id, { reason: 'duplicado', by: 'Lucía' })).session, null);
  const ready = await c.orderService.createManual({ customer: { name: 'Eli', phone: '1' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', items: [{ itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {}, notes: '' }], accept: true });
  await c.orderService.markReady(ready.id);
  // El motivo es obligatorio.
  await assert.rejects(() => cash.deleteOrder(ready.id), /hay que escribir el motivo/);
  await assert.rejects(() => cash.deleteOrder(ready.id, { reason: '   ' }), /hay que escribir el motivo/);
  assert.ok((await c.orderService.listAll()).some((o) => o.id === ready.id), 'sin motivo no se borra');
  await cash.deleteOrder(ready.id, { reason: 'se cayó la bandeja' });
  assert.strictEqual((await c.orderService.listAll()).some((o) => o.id === pend.id || o.id === ready.id), false);
  const log = await c.activityService.list();
  const reserved = await c.activityService.list({ hidden: true });
  assert.strictEqual(log.some((e) => e.action === 'pedido.borrado'), false); // no se ve en el registro general
  const deleted = reserved.find((e) => e.action === 'pedido.borrado' && e.orderId === pend.id);
  assert.ok(deleted.at instanceof Date);
  assert.strictEqual(deleted.by, 'Lucía');
  assert.match(deleted.detail, /Motivo: duplicado/);
  for (const action of ['caja.abierta', 'pedido.nuevo', 'pedido.aceptado', 'pedido.listo', 'pedido.entregado']) {
    assert.ok(log.some((e) => e.action === action), action);
  }
  assert.strictEqual(reserved.filter((e) => e.action === 'pedido.borrado').length, 2);
  await cash.close(s.id, { closedAt: minutesAgo(1), countedCash: 12500, countedTransfer: 0 });
  assert.ok((await c.activityService.list({ area: 'caja' })).some((e) => e.action === 'caja.cerrada'));
});
