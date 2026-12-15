const crypto = require('crypto');

/** Registro de actividad: solo se agrega, nunca se modifica ni se borra. */
class MemoryActivityRepository {
  constructor() { this.items = []; this.onChange = null; }
  load({ items = [] } = {}) { this.items = items.map((e) => Object.freeze(e)); }
  dump() { return { items: this.items }; }
  async add(data) {
    const event = Object.freeze({ ...data, id: crypto.randomUUID().slice(0, 8).toUpperCase(), at: data.at || new Date() });
    this.items.push(event);
    this.onChange?.();
    return event;
  }
  /** Más recientes primero. */
  async findAll() { return [...this.items].reverse().sort((a, b) => b.at - a.at); } // empates: lo último agregado primero
}
module.exports = MemoryActivityRepository;
