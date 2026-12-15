/**
 * Un turno de caja: se abre con montos iniciales y una hora, y se cierra con lo contado y una hora.
 * Cuentan los pedidos ENTREGADOS entre openedAt y closedAt.
 * Al cerrar se guarda "system": lo que decía el sistema en ese momento (queda como registro del arqueo).
 */
class CashSession {
  constructor({
    id, number, openedAt, openingCash, openingTransfer, openedBy = null, openNote = null,
    closedAt = null, countedCash = null, countedTransfer = null, closedBy = null, closeNote = null,
    system = null, createdAt = new Date(), deletedAt = null, deletedBy = null, deleteReason = null,
  }) {
    Object.assign(this, {
      id, number, openedAt, openingCash, openingTransfer, openedBy, openNote,
      closedAt, countedCash, countedTransfer, closedBy, closeNote, system, createdAt,
      // Arqueo borrado: sale de los listados; sus pedidos y movimientos quedan libres para otra caja.
      deletedAt, deletedBy, deleteReason,
    });
  }

  get isOpen() { return !this.closedAt; }
}
module.exports = CashSession;
