const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContainer } = require('../src/container');
const { attachJsonStore } = require('../src/repositories/jsonStore');

const quiet = { log() {}, error() {} };
const line = (itemId, variantId, quantity = 1) => ({ itemType: 'product', itemId, variantId, quantity, sauces: {}, cutlery: {}, notes: '' });

test('guardado en JSON: pedidos, caja, gastos e historial vuelven igual al reiniciar', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sushi-db-'));
  const file = path.join(dir, 'db.json');

  const a = createContainer();
  const storeA = attachJsonStore(a.repos, file, { delayMs: 5, log: quiet });
  const session = await a.cashService.open({ openedAt: new Date(Date.now() - 3600e3), openingCash: 20000, openingTransfer: 0 });
  const o = await a.orderService.createManual({
    customer: { name: 'Ana', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', cashGiven: 20000,
    items: [line('philadelphia', 'x10')], accept: true, discount: { kind: 'porcentaje', value: 10, reason: 'Cliente frecuente' },
  });
  await a.orderService.markReady(o.id);
  await a.orderService.markPaid(o.id).then(() => a.orderService.markDelivered(o.id));
  const prog = await a.orderService.createManual({
    customer: { name: 'Beto', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'transferencia',
    items: [line('gaseosa', null)], wantedFor: new Date(Date.now() + 5 * 3600e3),
  });
  await a.cashService.addEntry({ kind: 'gasto', method: 'efectivo', amount: 3000, description: 'Hielo' });
  storeA.flush();
  assert.ok(fs.existsSync(file));
  assert.ok(fs.readdirSync(path.join(dir, 'respaldos')).length === 1);

  // "Reinicio": un container nuevo carga el archivo.
  const b = createContainer();
  const storeB = attachJsonStore(b.repos, file, { delayMs: 5, log: quiet });
  assert.ok(storeB.loaded);
  const o2 = await b.orderService.getById(o.id);
  assert.strictEqual(o2.status, 'entregado');
  assert.ok(o2.deliveredAt instanceof Date);
  assert.strictEqual(o2.discount.amount, 1150);
  assert.strictEqual(o2.change, 20000 - o2.total);
  assert.ok((await b.orderService.getById(prog.id)).isWaitingSchedule);
  const s2 = await b.cashService.current();
  assert.strictEqual(s2.id, session.id);
  const summary = await b.cashService.summary(s2);
  assert.strictEqual(summary.count, 1);
  assert.strictEqual((await b.repos.cashEntries.findAll()).length, 1);
  assert.ok((await b.activityService.list({ hidden: true })).some((e) => e.action === 'pedido.descuento'));
  // La numeración sigue donde quedó.
  const next = await b.orderService.createManual({ customer: { name: 'C', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', items: [line('agua', null)] });
  assert.strictEqual(next.number, prog.number + 1);
  storeB.flush();

  // Archivo dañado: se aparta y se arranca vacío, sin perderlo.
  fs.writeFileSync(file, '{ roto');
  const c = createContainer();
  const storeC = attachJsonStore(c.repos, file, { log: quiet });
  assert.ok(!storeC.loaded);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.danado-')));
  fs.rmSync(dir, { recursive: true, force: true });
});
