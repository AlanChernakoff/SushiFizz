const crypto = require('crypto');

/**
 * El carrito solo guarda QUÉ eligió el cliente (ids + opciones), nunca precios.
 * Los precios se calculan siempre en el servidor con PricingService.
 * Se persiste como objeto plano (en sesión hoy; en Redis/DB mañana).
 */
class Cart {
  constructor(data = {}) {
    this.items = Array.isArray(data.items) ? data.items : [];
  }

  add({ itemType, itemId, variantId, quantity, sauces, cutlery, notes }) {
    const line = { lineId: crypto.randomUUID(), itemType, itemId, variantId, quantity, sauces, cutlery, notes };
    this.items.push(line);
    return line;
  }

  updateQuantity(lineId, quantity) {
    const line = this.items.find((l) => l.lineId === lineId);
    if (line) line.quantity = quantity;
  }

  remove(lineId) {
    this.items = this.items.filter((l) => l.lineId !== lineId);
  }

  clear() { this.items = []; }
  get isEmpty() { return this.items.length === 0; }
  get count() { return this.items.reduce((acc, l) => acc + l.quantity, 0); }
  toJSON() { return { items: this.items }; }
}
module.exports = Cart;
