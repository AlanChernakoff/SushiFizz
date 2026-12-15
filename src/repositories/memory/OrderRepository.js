const crypto = require('crypto');
const { Order } = require('../../models/Order');

class MemoryOrderRepository {
  constructor({ firstNumber = 1001 } = {}) {
    this.items = [];
    this.nextNumber = firstNumber;
    this.onChange = null; // lo usa el guardado en JSON (repositories/jsonStore.js)
  }
  /** Datos guardados → repositorio (al arrancar). */
  load({ items = [], nextNumber } = {}) {
    this.items = items.map((o) => new Order(o));
    this.nextNumber = Math.max(nextNumber || 0, ...this.items.map((o) => o.number + 1), this.nextNumber);
  }
  dump() { return { nextNumber: this.nextNumber, items: this.items }; }
  async create(data) {
    const order = new Order({ ...data, id: crypto.randomUUID().slice(0, 8).toUpperCase(), number: this.nextNumber++ });
    this.items.push(order);
    this.onChange?.();
    return order;
  }
  async findById(id) { return this.items.find((o) => o.id === id) || null; }
  /** Pedidos vigentes (los borrados no aparecen en ningún listado ni en la caja). */
  async findAll() { return this.items.filter((o) => !o.deletedAt).reverse(); }
  async update(id, patch) {
    const order = await this.findById(id);
    if (!order) return null;
    Object.assign(order, patch, { updatedAt: new Date() });
    this.onChange?.();
    return order;
  }
}
module.exports = MemoryOrderRepository;
