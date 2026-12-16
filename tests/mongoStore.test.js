const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');
const { attachMongoStore, dbNameFromUri } = require('../src/repositories/mongoStore');

const quiet = { log() {}, error() {} };
const line = (itemId, variantId, quantity = 1) => ({ itemType: 'product', itemId, variantId, quantity, sauces: {}, cutlery: {}, notes: '' });
const clone = (v) => structuredClone(v); // como la base: guarda una copia (las fechas siguen siendo Date)

/**
 * Cliente de MongoDB falso (en memoria) con lo que usa mongoStore. Cuenta las escrituras y puede "cortarse".
 * Con MONGODB_URI_TEST definida, el mismo test corre además contra un MongoDB de verdad.
 */
function fakeClient() {
  const data = new Map();
  const state = { writes: 0, fail: false };
  const collection = (name) => {
    if (!data.has(name)) data.set(name, new Map());
    const docs = data.get(name);
    const guard = () => { if (state.fail) throw new Error('sin conexión'); };
    const put = (doc) => { state.writes++; docs.set(doc._id, clone(doc)); };
    return {
      find: () => ({ sort() { return this; }, toArray: async () => { guard(); return [...docs.values()].map(clone).sort((a, b) => (a._seq || 0) - (b._seq || 0)); } }),
      bulkWrite: async (ops) => {
        guard();
        for (const op of ops) {
          if (op.replaceOne) put({ ...op.replaceOne.replacement, _id: op.replaceOne.filter._id });
          else { state.writes++; docs.delete(op.deleteOne.filter._id); }
        }
      },
      updateOne: async (filter, update) => { guard(); put({ ...(docs.get(filter._id) || {}), _id: filter._id, ...update.$set }); },
      deleteMany: async () => { guard(); docs.clear(); },
    };
  };
  return { client: { db: () => ({ collection }) }, state, data };
}

async function scenario(clientFor, t) {
  const a = createContainer();
  const storeA = await attachMongoStore(a.repos, null, { client: clientFor(), delayMs: 5, log: quiet, handleSignals: false });
  assert.ok(!storeA.loaded);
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
  const gasto = await a.cashService.addEntry({ kind: 'gasto', method: 'efectivo', amount: 3000, description: 'Hielo' });
  const borrar = await a.cashService.addEntry({ kind: 'egreso', method: 'efectivo', amount: 500, description: 'Se borra' });
  await storeA.flush();
  await a.cashService.removeEntry(borrar.id);
  await storeA.flush();
  const activityA = (await a.repos.activity.findAll()).map((e) => e.id);

  // "Reinicio": un container nuevo carga todo de la base, igual que estaba.
  const b = createContainer();
  const storeB = await attachMongoStore(b.repos, null, { client: clientFor(), delayMs: 5, log: quiet, handleSignals: false });
  assert.ok(storeB.loaded);
  assert.deepStrictEqual(storeB.counts, { orders: 2, cashSessions: 1, cashEntries: 1, activity: activityA.length, comandas: 0 });
  const o2 = await b.orderService.getById(o.id);
  assert.strictEqual(o2.status, 'entregado');
  assert.ok(o2.deliveredAt instanceof Date);
  assert.ok(o2.discount.at instanceof Date);
  assert.strictEqual(o2.discount.amount, 1150);
  assert.strictEqual(o2.change, 20000 - o2.total);
  assert.ok((await b.orderService.getById(prog.id)).isWaitingSchedule);
  const s2 = await b.cashService.current();
  assert.strictEqual(s2.id, session.id);
  assert.strictEqual((await b.cashService.summary(s2)).count, 1);
  assert.deepStrictEqual((await b.repos.cashEntries.findAll()).map((e) => e.id), [gasto.id]);
  // El registro de actividad vuelve en el mismo orden (aunque varios registros tengan la misma hora).
  assert.deepStrictEqual((await b.repos.activity.findAll()).map((e) => e.id), activityA);
  // La numeración sigue donde quedó.
  const next = await b.orderService.createManual({ customer: { name: 'C', phone: '' }, deliveryMethod: 'retiro', paymentMethod: 'efectivo', items: [line('agua', null)] });
  assert.strictEqual(next.number, prog.number + 1);
  await storeB.flush();
  await t?.(b, storeB, next);

  // Borrar todo: la base queda vacía y el próximo arranque empieza de cero.
  await storeB.clear();
  const d = createContainer();
  const storeD = await attachMongoStore(d.repos, null, { client: clientFor(), log: quiet, handleSignals: false });
  assert.ok(!storeD.loaded);
  assert.strictEqual((await d.orderService.listAll()).length, 0);
}

test('guardado en MongoDB: pedidos, caja, gastos e historial vuelven igual al reiniciar', async () => {
  const fake = fakeClient();
  await scenario(() => fake.client, async (b, store, order) => {
    // Solo se graba lo que cambió: aceptar un pedido = ese pedido + sus registros de actividad (no las 4 colecciones enteras).
    const before = fake.state.writes;
    await b.orderService.accept(order.id);
    await store.flush();
    assert.ok(fake.state.writes - before <= 3, `se grabaron ${fake.state.writes - before} documentos`);
    await store.flush();
    assert.strictEqual(fake.state.writes - before <= 3, true);

    // Se corta la conexión: el cambio queda pendiente y se graba cuando vuelve.
    fake.state.fail = true;
    await b.orderService.markReady(order.id);
    await assert.rejects(() => store.flush(), /sin conexión/);
    assert.strictEqual(fake.data.get('pedidos').get(order.id).status, 'confirmado');
    fake.state.fail = false;
    await store.flush();
    assert.strictEqual(fake.data.get('pedidos').get(order.id).status, 'listo');
  });
});

test('guardado en MongoDB de verdad (solo con MONGODB_URI_TEST)', { skip: !process.env.MONGODB_URI_TEST }, async () => {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(process.env.MONGODB_URI_TEST, { ignoreUndefined: true });
  await client.connect();
  const real = { db: () => client.db(`sushifizz_test_${process.pid}`) };
  try { await scenario(() => real); } finally { await real.db().dropDatabase(); await client.close(); }
});

test('nombre de la base según la URI', () => {
  assert.strictEqual(dbNameFromUri('mongodb+srv://u:p@cluster0.abc.mongodb.net/sushifizz?retryWrites=true'), 'sushifizz');
  assert.strictEqual(dbNameFromUri('mongodb+srv://u:p@cluster0.abc.mongodb.net/?retryWrites=true'), null);
  assert.strictEqual(dbNameFromUri('mongodb://localhost:27017'), null);
});
