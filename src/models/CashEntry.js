/**
 * Dinero que entra o sale de la caja sin ser una venta:
 *  - gasto:   compra de insumos, servicios, etc. (resta)
 *  - ingreso: p. ej. cambio que se trae al local (suma)
 *  - egreso:  p. ej. retiro de efectivo (resta)
 * Queda asociado a la caja abierta en ese momento y afecta su arqueo en el método elegido.
 */
const ENTRY_KINDS = Object.freeze({ EXPENSE: 'gasto', IN: 'ingreso', OUT: 'egreso' });

class CashEntry {
  constructor({ id, kind, method, amount, description, category = null, sessionId, sessionNumber, createdBy = null, at = new Date() }) {
    Object.assign(this, { id, kind, method, amount, description, category, sessionId, sessionNumber, createdBy, at });
  }

  /** +monto si suma a la caja, −monto si resta. */
  get signedAmount() { return this.kind === ENTRY_KINDS.IN ? this.amount : -this.amount; }
}
module.exports = { CashEntry, ENTRY_KINDS };
