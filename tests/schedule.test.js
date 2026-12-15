const test = require('node:test');
const assert = require('node:assert');
const { buildSlots, resolveWhen, whenLabel, slotsWith } = require('../src/utils/schedule');
const { createContainer } = require('../src/container');

const opts = { hours: '11:30-15:30,19:30-23:30', days: 3, leadMinutes: 45, step: 30 };

test('turnos: solo dentro del horario de atención y con anticipación', () => {
  const now = new Date(2026, 11, 14, 20, 10); // lunes 20:10
  const slots = buildSlots(opts, now);
  assert.strictEqual(slots[0].title, 'Hoy');
  assert.strictEqual(slots[0].times[0], '21:00'); // 20:10 + 45 min → 20:55 → primer turno 21:00
  assert.strictEqual(slots[0].times.at(-1), '23:30');
  assert.strictEqual(slots[1].title, 'Mañana');
  assert.deepStrictEqual(slots[1].times.slice(0, 2), ['11:30', '12:00']);
  assert.ok(!slots[1].times.includes('17:00'));

  // Ya cerró hoy: el primer día disponible es mañana.
  assert.strictEqual(buildSlots(opts, new Date(2026, 11, 14, 23, 20))[0].title, 'Mañana');
});

test('elegir horario: valida y arma la fecha; rechaza lo que ya pasó', () => {
  const now = new Date(2026, 11, 14, 20, 10);
  assert.strictEqual(resolveWhen({ mode: 'now' }, opts, { now }), null);
  const at = resolveWhen({ mode: 'later', day: '2026-12-15', time: '13:00' }, opts, { now });
  assert.strictEqual(at.getHours(), 13);
  assert.throws(() => resolveWhen({ mode: 'later', day: '2026-12-14', time: '20:30' }, opts, { now }), (e) => /ya no está disponible/.test(e.details.schedule));
  assert.throws(() => resolveWhen({ mode: 'later', day: '2026-12-15', time: '17:00' }, opts, { now }), (e) => /ya no está disponible/.test(e.details.schedule));
  // Un pedido que ya tenía ese horario lo puede conservar aunque ya esté cerca.
  const keep = new Date(2026, 11, 14, 20, 30);
  assert.strictEqual(resolveWhen({ mode: 'later', day: '2026-12-14', time: '20:30' }, opts, { now, keep }).getTime(), keep.getTime());
  assert.ok(slotsWith(buildSlots(opts, now), keep)[0].times.includes('20:30'));

  assert.strictEqual(whenLabel(null), 'Lo antes posible');
  assert.strictEqual(whenLabel(new Date(2026, 11, 15, 13, 0), now), 'Mañana a las 01:00 p. m.');
  assert.strictEqual(whenLabel(new Date(2026, 11, 19, 21, 30), now), 'Sáb 19/12 a las 09:30 p. m.');
});

test('el pedido guarda para cuándo y el cliente lo puede cambiar mientras no fue aceptado', async () => {
  const c = createContainer();
  const store = {};
  await c.cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: {}, cutlery: {} });
  const when = new Date(Date.now() + 26 * 3600e3);
  const o = await c.orderService.placeOrder(store, { customer: { name: 'Ana', phone: '1155556666' }, deliveryMethod: 'retiro', address: null, paymentMethod: 'efectivo', wantedFor: when });
  assert.strictEqual(o.wantedFor.getTime(), when.getTime());
  const log = await c.activityService.list();
  assert.ok(log.some((e) => e.action === 'pedido.nuevo' && /Programado/.test(e.detail)));

  const edited = await c.orderService.editOrder(o.id, { items: [{ ...o.lines[0] }], by: 'cliente', wantedFor: null });
  assert.strictEqual(edited.wantedFor, null);
  assert.ok(edited.lastChange.changes.some((x) => /Para cuándo: .* → Lo antes posible/.test(x)));

  await c.orderService.accept(o.id);
  await assert.rejects(() => c.orderService.editOrder(o.id, { items: [{ ...o.lines[0] }], by: 'cliente', wantedFor: when }), /ya no se puede modificar/);
});

test('horas con a. m. / p. m.: medianoche, mediodía y la madrugada no se confunden', () => {
  const { formatTime, formatClock, formatDateTime } = require('../src/utils/format');
  const at = (h, m) => new Date(2026, 11, 15, h, m);
  assert.strictEqual(formatTime(at(0, 30)), '12:30 a. m. (medianoche)');
  assert.strictEqual(formatTime(at(12, 30)), '12:30 p. m. (mediodía)');
  assert.strictEqual(formatTime(at(2, 30)), '02:30 a. m.');
  assert.strictEqual(formatTime(at(14, 30)), '02:30 p. m.');
  assert.strictEqual(formatTime(at(23, 59)), '11:59 p. m.');
  assert.strictEqual(formatTime(at(11, 59)), '11:59 a. m.');
  assert.strictEqual(formatClock('00:30'), '12:30 a. m. (medianoche)');
  assert.strictEqual(formatClock('14:30', { hint: false }), '02:30 p. m.');
  assert.strictEqual(formatDateTime(at(0, 36)), '15/12/26, 12:36 a. m. (medianoche)');
  // El horario elegido (valor 24 h) y lo que se muestra son la misma hora.
  const opts = { hours: '00:00-23:59', days: 2, leadMinutes: 0, step: 30 };
  const now = new Date(2026, 11, 14, 23, 50);
  const midnight = resolveWhen({ mode: 'later', day: '2026-12-15', time: '00:30' }, opts, { now });
  assert.strictEqual(midnight.getHours(), 0);
  assert.strictEqual(whenLabel(midnight, now), 'Mañana a las 12:30 a. m. (medianoche)');
  const noon = resolveWhen({ mode: 'later', day: '2026-12-15', time: '12:30' }, opts, { now });
  assert.strictEqual(noon.getHours(), 12);
  assert.strictEqual(whenLabel(noon, now), 'Mañana a las 12:30 p. m. (mediodía)');
});
