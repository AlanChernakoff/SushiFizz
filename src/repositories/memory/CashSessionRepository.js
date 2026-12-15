const crypto = require('crypto');
const CashSession = require('../../models/CashSession');

class MemoryCashSessionRepository {
  constructor() { this.items = []; this.nextNumber = 1; this.onChange = null; }
  load({ items = [], nextNumber } = {}) {
    this.items = items.map((s) => new CashSession(s));
    this.nextNumber = Math.max(nextNumber || 0, ...this.items.map((s) => s.number + 1), 1);
  }
  dump() { return { nextNumber: this.nextNumber, items: this.items }; }
  async create(data) {
    const session = new CashSession({ ...data, id: crypto.randomUUID().slice(0, 8).toUpperCase(), number: this.nextNumber++ });
    this.items.push(session);
    this.onChange?.();
    return session;
  }
  async findById(id) { return this.items.find((s) => s.id === id) || null; }
  async findOpen() { return this.items.find((s) => s.isOpen && !s.deletedAt) || null; }
  /** Más recientes primero (sin las borradas). */
  /** Solo las borradas (para recuperar sus pedidos en otra caja). */
  async findDeleted() { return this.items.filter((s) => s.deletedAt); }
  async findAll() { return this.items.filter((s) => !s.deletedAt).sort((a, b) => b.openedAt - a.openedAt); }
  async update(id, patch) {
    const session = await this.findById(id);
    if (!session) return null;
    Object.assign(session, patch);
    this.onChange?.();
    return session;
  }
}
module.exports = MemoryCashSessionRepository;
