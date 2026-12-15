const test = require('node:test');
const assert = require('node:assert');
const { createContainer } = require('../src/container');
const Cart = require('../src/models/Cart');
const Promotion = require('../src/models/Promotion');

test('calcula variantes, extras con costo y envío desde el servidor', async () => {
  const { pricingService, config } = createContainer();
  const cart = new Cart();
  // Philadelphia x10 = 11500 x 2 = 23000, + 2 maracuyá (800 c/u) = 24600
  cart.add({ itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 2, sauces: { soja: 2, maracuya: 2 }, cutlery: { palitos: 2 } });
  // Combo 20 = 24000
  cart.add({ itemType: 'promotion', itemId: 'combo-20', quantity: 1, sauces: {}, cutlery: { tenedor: 1 } });

  const pickup = await pricingService.price(cart, { deliveryMethod: 'retiro' });
  assert.strictEqual(pickup.subtotal, 48600);
  assert.strictEqual(pickup.deliveryFee, 0);

  const delivery = await pricingService.price(cart, { deliveryMethod: 'delivery' });
  assert.strictEqual(delivery.total, 48600 + config.deliveryFee);
});

test('rechaza productos inexistentes y variantes inválidas', async () => {
  const { pricingService } = createContainer();
  await assert.rejects(() => pricingService.price(new Cart({ items: [{ itemType: 'product', itemId: 'nope', quantity: 1 }] })), /no existe/);
  await assert.rejects(() => pricingService.price(new Cart({ items: [{ itemType: 'product', itemId: 'philadelphia', variantId: 'x99', quantity: 1 }] })), /presentación/);
});

test('promo de mediodía solo se puede pedir en su horario', () => {
  const promo = new Promotion({ id: 'p', name: 'P', price: 1, schedule: { days: [1, 2, 3, 4, 5], from: '11:30', to: '15:30' } });
  assert.strictEqual(promo.isAvailableAt(new Date(2026, 11, 14, 13, 0)), true);  // lunes 13:00
  assert.strictEqual(promo.isAvailableAt(new Date(2026, 11, 14, 21, 0)), false); // lunes 21:00
  assert.strictEqual(promo.isAvailableAt(new Date(2026, 11, 13, 13, 0)), false); // domingo
});

const { maxPerType } = require('../src/services/extrasPolicy');

test('salsas y cubiertos: 2 de cada tipo cada 10 piezas', async () => {
  const { catalogService } = createContainer();
  const max = async (type, id, variantId, quantity) => maxPerType({ ...(await catalogService.getPurchasableItem(type, id, variantId)), quantity });
  assert.strictEqual(await max('product', 'philadelphia', 'x5', 1), 2);   // 5 piezas
  assert.strictEqual(await max('product', 'philadelphia', 'x10', 2), 4);  // 20 piezas
  assert.strictEqual(await max('promotion', 'combo-40', null, 1), 8);      // 40 piezas
  assert.strictEqual(await max('product', 'wok-pollo', null, 3), 6);       // sin piezas: 2 por unidad
  assert.strictEqual(await max('product', 'agua', null, 2), 0);            // bebidas no llevan
});

test('rechaza más salsas de las permitidas y recorta al bajar la cantidad', async () => {
  const { cartService, pricingService } = createContainer();
  const store = {};
  await assert.rejects(() => cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 1, sauces: { soja: 3 }, cutlery: {} }), /Datos inválidos/);
  await cartService.addItem(store, { itemType: 'product', itemId: 'philadelphia', variantId: 'x10', quantity: 2, sauces: { soja: 4, wasabi: 1 }, cutlery: { palitos: 4 } });
  const { lineId } = store.cart.items[0];
  await cartService.updateQuantity(store, lineId, 1);
  assert.deepStrictEqual(store.cart.items[0].sauces, { soja: 2, wasabi: 1 });
  const { lines } = await pricingService.price(cartService.load(store));
  assert.deepStrictEqual(lines[0].sauceNames, ['2× Soja', '1× Wasabi']);
  assert.strictEqual(lines[0].cutleryName, '2× Palitos');
  assert.strictEqual(lines[0].totalPieces, 10);
});
