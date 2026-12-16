const crypto = require('crypto');
const Comanda = require('../../models/Comanda');

class MemoryComandaRepository {
  constructor() { this.items = []; this.nextNumber = 1; this.onChange = null; }
  load({ items = [], nextNumber } = {}) {
    this.items = items.map((c) => new Comanda(c));
    this.nextNumber = Math.max(nextNumber || 0, ...this.items.map((c) => c.number + 1), 1);
  }
  dump() { return { nextNumber: this.nextNumber, items: this.items }; }
  async create(data) {
    const comanda = new Comanda({ ...data, id: crypto.randomUUID().slice(0, 8).toUpperCase(), number: this.nextNumber++ });
    this.items.push(comanda);
    this.onChange?.();
    return comanda;
  }
  async findById(id) { return this.items.find((c) => c.id === id) || null; }
  /** Vigentes (sin las borradas), la que sale primero arriba. */
  async findAll() { return this.items.filter((c) => !c.deletedAt).sort((a, b) => a.dueAt - b.dueAt); }
  async update(id, patch) {
    const comanda = await this.findById(id);
    if (!comanda) return null;
    Object.assign(comanda, patch);
    this.onChange?.();
    return comanda;
  }
}
module.exports = MemoryComandaRepository;
