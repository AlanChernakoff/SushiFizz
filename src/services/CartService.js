const Cart = require('../models/Cart');
const { ValidationError } = require('../utils/errors');
const { maxPerType, clampCounts, normalizeCounts } = require('./extrasPolicy');

/** Opera sobre el carrito guardado en un "store" (hoy la sesión). */
class CartService {
  constructor({ catalogService }) { this.catalog = catalogService; }

  load(store) { return new Cart(store.cart); }
  save(store, cart) { store.cart = cart.toJSON(); }

  async addItem(store, input) {
    // valida stock, horario y variante
    const { item, variant } = await this.catalog.getPurchasableItem(input.itemType, input.itemId, input.variantId);
    const max = maxPerType({ item, variant, quantity: input.quantity });
    const errors = {};
    const over = (counts) => Object.values(counts).some((n) => n > max);
    if (over(input.sauces)) errors.sauces = max ? `Máximo ${max} de cada salsa para esta cantidad` : 'Este producto no lleva salsas';
    if (over(input.cutlery)) errors.cutlery = max ? `Máximo ${max} de cada cubierto para esta cantidad` : 'Este producto no lleva cubiertos';
    if (Object.keys(errors).length) throw new ValidationError(errors);

    const cart = this.load(store);
    cart.add(input);
    this.save(store, cart);
    return cart;
  }

  /** Al bajar la cantidad, las salsas y cubiertos se recortan al nuevo máximo. */
  async updateQuantity(store, lineId, quantity) {
    const cart = this.load(store);
    const line = cart.items.find((l) => l.lineId === lineId);
    if (!line) return;
    if (quantity <= 0) {
      cart.remove(lineId);
    } else {
      const { item, variant } = await this.catalog.getPurchasableItem(line.itemType, line.itemId, line.variantId);
      const max = maxPerType({ item, variant, quantity });
      line.quantity = quantity;
      line.sauces = clampCounts(normalizeCounts(line.sauces), max);
      line.cutlery = clampCounts(normalizeCounts(line.cutlery), max);
    }
    this.save(store, cart);
  }

  removeItem(store, lineId) {
    const cart = this.load(store);
    cart.remove(lineId);
    this.save(store, cart);
  }

  clear(store) { this.save(store, new Cart()); }
}
module.exports = CartService;
