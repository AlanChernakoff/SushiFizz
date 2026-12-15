const crypto = require('crypto');
const { CashEntry } = require('../../models/CashEntry');

class MemoryCashEntryRepository {
  constructor() { this.items = []; this.onChange = null; }
  load({ items = [] } = {}) { this.items = items.map((e) => new CashEntry(e)); }
  dump() { return { items: this.items }; }
  async create(data) {
    const entry = new CashEntry({ ...data, id: crypto.randomUUID().slice(0, 8).toUpperCase() });
    this.items.push(entry);
    this.onChange?.();
    return entry;
  }
  async findById(id) { return this.items.find((e) => e.id === id) || null; }
  /** Más recientes primero. */
  async findAll() { return [...this.items].sort((a, b) => b.at - a.at); }
  async findBySession(sessionId) { return this.items.filter((e) => e.sessionId === sessionId); }
  async update(id, patch) {
    const entry = await this.findById(id);
    if (!entry) return null;
    Object.assign(entry, patch);
    this.onChange?.();
    return entry;
  }
  async remove(id) { this.items = this.items.filter((e) => e.id !== id); this.onChange?.(); }
}
module.exports = MemoryCashEntryRepository;
