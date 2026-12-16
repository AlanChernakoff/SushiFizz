const ORDER_STATUS = Object.freeze({
  PENDING: 'pendiente',
  RESCHEDULED: 'reprogramado',
  CONFIRMED: 'confirmado',
  READY: 'listo',
  SENT: 'enviado',
  DELIVERED: 'entregado',
  REJECTED: 'rechazado',
  CANCELLED: 'cancelado',
});

const STATUS_LABELS = Object.freeze({
  pendiente: 'Pendiente',
  reprogramado: 'Reprogramado',
  confirmado: 'Aceptado',
  listo: 'Listo para entregar',
  enviado: 'Enviado',
  entregado: 'Entregado',
  rechazado: 'Rechazado',
  cancelado: 'Cancelado',
});

class Order {
  constructor({
    id, number, customer, deliveryMethod, address = null, paymentMethod, lines, subtotal, deliveryFee, total,
    payments = null, cashGiven = null, status = ORDER_STATUS.PENDING, scheduledFor = null, adminNote = null,
    acceptedAt = null, readyAt = null, sentAt = null, deliveredAt = null,
    deletedAt = null, deletedBy = null, deleteReason = null,
    source = 'web', notes = null, modifiedAt = null, lastChange = null, wantedFor = null, acceptFrom = null, discount = null,
    rescheduledAt = null, rescheduledBy = null, previousWantedFor = null, rescheduledAfterAccept = false, readyFrom = null, paidMarkAt = null, changeHandling = null,
    kitchenSentAt = null, kitchenSentBy = null,
    createdAt = new Date(), updatedAt = createdAt,
  }) {
    Object.assign(this, {
      id, number, customer, deliveryMethod, address, paymentMethod, lines, subtotal, deliveryFee, total,
      status, scheduledFor, adminNote, acceptedAt, readyAt, sentAt, deliveredAt, createdAt, updatedAt,
      // Borrado: el pedido sale de los listados y de la caja, pero queda guardado para el registro de actividad.
      deletedAt, deletedBy, deleteReason,
      // source: 'web' (lo hizo el cliente) o 'local' (cargado desde el panel).
      source, notes,
      // Última modificación: { at, by: 'cliente' | 'local', changes: [...], oldTotal, newTotal, seen }.
      // Si la hizo el cliente, la tarjeta del panel muestra "Modificado" hasta que el local la marca como vista.
      modifiedAt, lastChange,
      // Programado por el cliente: para cuándo lo quiere (null = lo antes posible).
      wantedFor,
      // Programado: desde cuándo se puede aceptar (horario − PROGRAMAR_HABILITAR_MIN). Antes queda en "Programados".
      acceptFrom,
      // Descuento (solo en Activos): { kind: 'fijo' | 'porcentaje', value, amount, reason, note, by, at }. total ya lo descuenta.
      discount,
      // Reprogramado (por el cliente o el local): cuándo, quién y qué horario tenía antes.
      rescheduledAt, rescheduledBy, previousWantedFor,
      // true si se reprogramó cuando ya estaba aceptado (sigue aceptado, en Activos).
      rescheduledAfterAccept,
      // Reprogramado después de aceptado: desde cuándo se puede marcar "listo para entregar" (nuevo horario − 45 min).
      readyFrom,
      // "Pedido pago": el cliente ya lo abonó antes de la entrega (solo una marca; al arqueo entra recién al entregarse).
      paidMarkAt,
      // Qué se hizo con el vuelto: { mode: 'efectivo' | 'transferencia' | 'propina', transfer, tip, at, by }.
      // null = todavía no se definió (se toma como devuelto en efectivo: no suma ni resta).
      changeHandling,
      // Comanda adelantada a cocina antes de aceptarlo (pedidos programados grandes): cuándo y quién la mandó.
      // No cambia el estado del pedido ni toca la caja.
      kitchenSentAt, kitchenSentBy,
    });
    // Cuánto se paga con cada método: { efectivo: 15000, transferencia: 5000 }.
    // Por defecto, todo con el método elegido en el checkout.
    this.payments = payments || { [paymentMethod]: total };
    // Efectivo: con cuánto dijo el cliente que abona (p. ej. 60.000 para un pedido de 55.000).
    this.cashGiven = cashGiven;
  }

  /** Monto pagado con un método (0 si no se usó). */
  paidWith(method) { return Number(this.payments?.[method]) || 0; }

  /** Lo que se cobró en total (puede no coincidir con el total del pedido). */
  get paidTotal() { return Math.round(Object.values(this.payments || {}).reduce((a, n) => a + (Number(n) || 0), 0) * 100) / 100; }

  /** Cobrado − total: positivo = sobrante, negativo = restante (faltó cobrar). */
  get paymentDiff() { return Math.round((this.paidTotal - this.total) * 100) / 100; }

  /** Vuelto a dar: lo que entrega el cliente menos lo que paga en efectivo (0 si paga justo o no paga en efectivo). */
  get change() {
    const cash = this.paidWith('efectivo');
    return this.cashGiven && cash > 0 ? Math.max(0, Math.round((this.cashGiven - cash) * 100) / 100) : 0;
  }

  /** Parte del vuelto que se le transfirió al cliente: ese efectivo queda en la caja y sale de la cuenta. */
  /** Delivery: el vuelto no se devuelve en mano; lo que no es propina se le transfiere al cliente (automático). */
  get changeIsTransferred() { return this.deliveryMethod === 'delivery'; }
  get changeTransfer() {
    if (this.changeIsTransferred) return Math.round((this.change - this.changeTip) * 100) / 100;
    return Math.min(this.change, Number(this.changeHandling?.transfer) || 0);
  }

  /** Parte del vuelto que quedó de propina para el repartidor (sale de la caja en efectivo). */
  get changeTip() {
    const tip = Number(this.changeHandling?.tip) || 0;
    if (this.changeIsTransferred) return Math.min(this.change, tip);
    return Math.min(this.change - this.changeTransfer, tip);
  }

  /** Parte del vuelto devuelta en efectivo al cliente. */
  get changeCash() { return Math.round((this.change - this.changeTransfer - this.changeTip) * 100) / 100; }

  /** true si el pago está repartido entre más de un método. */
  get isSplitPayment() { return Object.values(this.payments || {}).filter((n) => n > 0).length > 1; }

  /** Programado y todavía no llegó la hora de pasarlo a "para aceptar". */
  get isWaitingSchedule() {
    return [ORDER_STATUS.PENDING, ORDER_STATUS.RESCHEDULED].includes(this.status)
      && Boolean(this.acceptFrom) && new Date(this.acceptFrom).getTime() > Date.now();
  }

  /** Monto descontado (0 si no tiene descuento). */
  get discountAmount() { return Number(this.discount?.amount) || 0; }

  /** Se puede modificar (cliente o local) mientras el local no lo aceptó. */
  get isEditable() { return [ORDER_STATUS.PENDING, ORDER_STATUS.RESCHEDULED].includes(this.status); }

  /** El local lo puede modificar también ya aceptado (Activos); desde "Listo para entregar" ya no. */
  get isEditableByLocal() { return this.isEditable || this.status === ORDER_STATUS.CONFIRMED; }

  /** El cliente lo cambió y el local todavía no lo vio. */
  get hasUnseenChange() { return Boolean(this.lastChange && this.lastChange.by === 'cliente' && !this.lastChange.seen); }

  get statusLabel() {
    if (this.isWaitingSchedule && this.status === ORDER_STATUS.PENDING) return 'Programado';
    return STATUS_LABELS[this.status] || this.status;
  }

  /** Aceptado y reprogramado: todavía es temprano para marcarlo "listo para entregar". */
  get isMarkedPaid() { return Boolean(this.paidMarkAt); }
  /** Ya se le adelantó la comanda a cocina. */
  get isInKitchen() { return Boolean(this.kitchenSentAt); }
  get isWaitingReady() { return this.status === ORDER_STATUS.CONFIRMED && Boolean(this.readyFrom) && new Date(this.readyFrom).getTime() > Date.now(); }

  /** Clase de color del estado (programado en espera tiene la suya). */
  get statusKey() { return this.isWaitingSchedule && this.status === ORDER_STATUS.PENDING ? 'programado' : this.status; }
}
module.exports = { Order, ORDER_STATUS, STATUS_LABELS };
