/**
 * Comanda suelta ("pedido futuro"): un aviso para cocina cargado a mano, para adelantar un pedido grande
 * que sale más tarde u otro día. NO es un pedido: no tiene precios, no pasa por la caja ni por el arqueo.
 */
class Comanda {
  constructor({
    id, number, customerName, phone = null, address = null, dueAt, items = [], extras = null, notes = null,
    createdBy = null, createdAt = new Date(), doneAt = null, doneBy = null, deletedAt = null, deletedBy = null,
  }) {
    Object.assign(this, { id, number, customerName, phone, address, dueAt, items, extras, notes, createdBy, createdAt, doneAt, doneBy, deletedAt, deletedBy });
  }

  /** Cocina ya la preparó. */
  get isDone() { return Boolean(this.doneAt); }
}
module.exports = Comanda;
