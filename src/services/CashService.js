const { AppError, NotFoundError, ValidationError } = require('../utils/errors');
const { formatDateTime, formatPrice } = require('../utils/format');
const { ORDER_STATUS } = require('../models/Order');
const { ENTRY_KINDS } = require('../models/CashEntry');
const dates = require('../utils/dateRange');

const round = (n) => Math.round(n * 100) / 100;
/** "Propinas pagadas: Juan $ 1.000, Mica $ 500" (null si no hubo). */
const tipsText = (orders) => {
  const by = new Map();
  for (const o of orders.filter((x) => x.changeTip > 0)) {
    const name = o.changeHandling.courier || 'Sin nombre';
    by.set(name, round((by.get(name) || 0) + o.changeTip));
  }
  return by.size ? `Propinas pagadas (vuelven a $ 0): ${[...by].map(([n, t]) => `${n} ${formatPrice(t)}`).join(', ')}` : null;
};
const TOLERANCE_MS = 90_000; // se permite cargar "ahora" (y el final del minuto actual) aunque el reloj esté un poco adelantado
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Apertura y cierre de caja (turnos) con arqueo.
 * Esperado = inicial + lo que entró según el sistema. Diferencia = contado − esperado.
 */
class CashService {
  constructor({ cashSessions, cashEntries, orderService, activityService = null, config }) {
    Object.assign(this, { sessions: cashSessions, entries: cashEntries, orders: orderService, activity: activityService, config });
  }

  #log(action, data) { return this.activity ? this.activity.log(action, data) : null; }

  current() { return this.sessions.findOpen(); }
  list() { return this.sessions.findAll(); }

  async getById(id) {
    const session = await this.sessions.findById(id);
    if (!session || session.deletedAt) throw new NotFoundError('Caja no encontrada');
    return session;
  }

  /**
   * openTime: hora "HH:MM" que carga el usuario (el día es el de hoy). openedAt (Date) se acepta para tests.
   */
  async open({ openTime, openedAt, openingCash, openingTransfer, openedBy = '', note = '' }) {
    const open = await this.current();
    if (open) throw new AppError(`Ya hay una caja abierta (caja #${open.number}, desde ${formatDateTime(open.openedAt)}). Cerrala antes de abrir otra.`);
    let when = openTime !== undefined ? this.#atTime(openTime, 'apertura') : this.#parseTime(openedAt, 'apertura');
    this.#assertAmounts({ openingCash, openingTransfer });

    // No se puede superponer con otra caja: un pedido no puede contar en dos arqueos.
    // (Si se borró un arqueo, se puede volver a abrir una caja en ese horario.)
    const closed = (await this.sessions.findAll()).filter((s) => !s.isOpen);
    // Abrir en el mismo minuto del cierre anterior: arranca justo después del cierre. Se repite por si en ese
    // minuto hubo varias cajas (abrir 12:40 cuando la #1 y la #2 cerraron a las 12:40 → después de la #2).
    for (let inside = closed.find((s) => when >= s.openedAt && when < s.closedAt); inside; inside = closed.find((s) => when >= s.openedAt && when < s.closedAt)) {
      const closeMinute = new Date(inside.closedAt); closeMinute.setSeconds(0, 0);
      if (when >= closeMinute) when = new Date(inside.closedAt.getTime() + 1);
      else throw new AppError(`La apertura cae dentro de la caja #${inside.number} (de ${formatDateTime(inside.openedAt)} a ${formatDateTime(inside.closedAt)}). Elegí otra hora o borrá ese arqueo.`);
    }
    const session = await this.sessions.create({
      openedAt: when, openingCash: round(openingCash), openingTransfer: round(openingTransfer),
      openedBy: openedBy.trim() || null, openNote: note.trim() || null,
    });
    const adopted = await this.#adoptLooseEntries(session);
    await this.#log('caja.abierta', {
      title: `Caja #${session.number} abierta a las ${formatDateTime(when)}`,
      detail: [
        `Inicial: efectivo ${formatPrice(session.openingCash)} · transferencia ${formatPrice(session.openingTransfer)}`,
        adopted && `Toma ${adopted} gasto(s)/movimiento(s) de un arqueo borrado`,
        session.openNote,
      ].filter(Boolean).join(' · '),
      by: session.openedBy, sessionId: session.id,
    });
    return session;
  }

  /** closeTime: hora "HH:MM" obligatoria (el día es el de hoy). closedAt (Date) se acepta para tests. */
  async close(id, { closeTime, closedAt, countedCash, countedTransfer, closedBy = '', note = '' }) {
    const session = await this.getById(id);
    if (!session.isOpen) throw new AppError(`La caja #${session.number} ya está cerrada`);
    let when = closeTime !== undefined ? this.#atTime(closeTime, 'cierre') : this.#parseTime(closedAt, 'cierre');
    // El cierre "a las 22:47" incluye todo ese minuto (hasta 22:47:59), sin pasarse de ahora.
    if (closeTime !== undefined) when = new Date(Math.min(when.getTime() + 59_999, Math.max(Date.now(), when.getTime())));
    if (when <= session.openedAt) throw new AppError(`El cierre tiene que ser después de la apertura (${formatDateTime(session.openedAt)})`);
    const next = await this.#nextSession(session);
    if (next && when >= next.openedAt) {
      const openMinute = new Date(next.openedAt); openMinute.setSeconds(0, 0);
      if (closeTime !== undefined && when.getTime() - 59_999 <= openMinute.getTime()) when = new Date(next.openedAt.getTime() - 1);
      else throw new AppError(`El cierre no puede pasar la apertura de la caja #${next.number} (${formatDateTime(next.openedAt)})`);
    }
    this.#assertAmounts({ countedCash });
    // Transferencia contada en negativo: solo si lo esperado es negativo (se transfirieron más vueltos de lo que entró).
    if (Number.isFinite(Number(countedTransfer)) && Number(countedTransfer) < 0) {
      const expected = (await this.summary(session)).transfer.expected;
      if (!(expected < 0)) throw new AppError('La transferencia contada solo puede ser negativa cuando lo esperado en transferencia es negativo');
    } else this.#assertAmounts({ countedTransfer });

    const { orders, totals } = await this.orders.cashReport({ from: session.openedAt, to: when });
    // Propinas que se pagan con este cierre: TODAS las pendientes (aunque el pedido todavía no esté entregado).
    // Quedan en esta caja y vuelven a $ 0 para el turno siguiente (así no se pagan dos veces).
    const paidTips = (await this.tipsReport()).pending.couriers.flatMap((c) => c.orders);
    const closed = await this.sessions.update(id, {
      closedAt: when, countedCash: round(countedCash), countedTransfer: round(countedTransfer),
      closedBy: closedBy.trim() || null, closeNote: note.trim() || null,
      system: { cash: totals.cash, transfer: totals.transfer, total: totals.total, count: totals.count, paymentDiff: totals.paymentDiff, change: totals.change, changeTransfer: totals.changeTransfer, tips: totals.tips, tipsPaid: round(paidTips.reduce((acc, o) => acc + o.changeTip, 0)), orderIds: orders.map((o) => o.id), tipOrderIds: paidTips.map((o) => o.id) },
    });
    const s = await this.summary(closed);
    const diff = (d) => (d === 0 ? 'cuadra' : `${d > 0 ? '+' : '−'}${formatPrice(Math.abs(d))}`);
    await this.#log('caja.cerrada', {
      title: `Caja #${closed.number} cerrada a las ${formatDateTime(when)}`,
      detail: [
        `${s.count} pedidos`,
        `Efectivo: esperado ${formatPrice(s.cash.expected)}, contado ${formatPrice(s.cash.counted)} (${diff(s.cash.diff)})`,
        `Transferencia: esperado ${formatPrice(s.transfer.expected)}, contado ${formatPrice(s.transfer.counted)} (${diff(s.transfer.diff)})`,
        tipsText(paidTips),
        closed.closeNote,
      ].filter(Boolean).join(' · '),
      by: closed.closedBy, sessionId: closed.id,
    });
    return closed;
  }

  /**
   * Qué pasa con la caja si se borra este pedido:
   *  { blocked: caja cerrada que lo incluye } | { session: caja abierta de la que se descuenta } | {}.
   */
  async orderCashImpact(order, sessions = null) {
    const all = sessions || await this.sessions.findAll();
    const closed = all.find((s) => !s.isOpen && s.system?.orderIds?.includes(order.id));
    if (closed) return { blocked: closed };
    const open = all.find((s) => s.isOpen);
    const next = open && all.filter((s) => s.openedAt > open.openedAt).sort((a, b) => a.openedAt - b.openedAt)[0];
    if (open && order.status === ORDER_STATUS.DELIVERED && order.deliveredAt >= open.openedAt && (!next || order.deliveredAt < next.openedAt)) return { session: open };
    return {};
  }

  /**
   * Vuelto de un pedido de la caja abierta: devuelto en efectivo, transferido o propina para el repartidor.
   * Si el pedido ya cuenta en una caja cerrada no se puede cambiar: ese arqueo quedó guardado.
   */
  async settleChange(orderId, data) {
    const order = await this.orders.getById(orderId);
    const { blocked } = await this.orderCashImpact(order);
    if (blocked) throw new AppError(`No se puede cambiar el vuelto del pedido #${order.number}: cuenta en la caja #${blocked.number}, que ya está cerrada`);
    const paidIn = (await this.sessions.findAll()).find((s) => !s.isOpen && s.system?.tipOrderIds?.includes(order.id));
    if (paidIn) throw new AppError(`No se puede cambiar el vuelto del pedido #${order.number}: su propina ya se pagó al cerrar la caja #${paidIn.number}`);
    return this.orders.settleChange(orderId, data);
  }

  /**
   * Propinas de los repartidores.
   *  - pending: las del turno actual (todavía no se cerró la caja): es lo que hay que pagarle a cada uno.
   *    Al cerrar la caja vuelven a 0: pasan a "sessions" (turnos cerrados, ya pagados), así no se paga dos veces.
   *  - sessions: por cada caja cerrada, cuánto le tocó a cada repartidor.
   *  - days: lo mismo agrupado por día. names: repartidores usados (para sugerir).
   * Con day ('AAAA-MM-DD') solo lo entregado ese día; courier filtra por nombre.
   */
  async tipsReport({ day = '', courier = '' } = {}) {
    const range = day ? dates.dayRange(day) : null;
    const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const needle = fold(courier);
    const nameOf = (o) => o.changeHandling.courier || 'Sin nombre';
    const all = (await this.orders.listAll()).filter((o) => !o.deletedAt && o.changeTip > 0
      && ![ORDER_STATUS.REJECTED, ORDER_STATUS.CANCELLED].includes(o.status));
    const when = (o) => o.deliveredAt || o.sentAt || o.updatedAt;
    const tipped = all.filter((o) => (!needle || fold(nameOf(o)).includes(needle)) && (!range || dates.inRange(when(o), range)));

    /** Agrupa pedidos por repartidor: [{ name, total, orders }], el que más suma primero. */
    const byCourier = (orders) => {
      const people = new Map();
      for (const o of orders.sort((x, y) => (new Date(when(x)) - new Date(when(y))) || (x.number - y.number))) {
        const id = fold(nameOf(o));
        if (!people.has(id)) people.set(id, { name: nameOf(o), total: 0, orders: [] });
        const p = people.get(id);
        p.total = round(p.total + o.changeTip);
        p.orders.push(o);
      }
      return [...people.values()].sort((x, y) => y.total - x.total);
    };
    const group = (orders) => ({ couriers: byCourier(orders), total: round(orders.reduce((acc, o) => acc + o.changeTip, 0)), count: orders.length });

    // Turnos cerrados: cada pedido cuenta en la caja que lo incluyó al cerrar.
    const closed = (await this.sessions.findAll()).filter((x) => !x.isOpen).sort((x, y) => y.closedAt - x.closedAt);
    const inSession = new Map();
    // Una propina es de la caja que la pagó al cerrar (tipOrderIds); las cajas viejas sin ese dato, por sus pedidos.
    for (const sess of closed) for (const id of sess.system?.tipOrderIds || []) if (!inSession.has(id)) inSession.set(id, sess);
    for (const sess of closed) for (const id of sess.system?.orderIds || []) if (!inSession.has(id)) inSession.set(id, sess);
    const sessions = closed
      .map((sess) => ({ session: sess, ...group(tipped.filter((o) => inSession.get(o.id) === sess)) }))
      .filter((g) => g.count);
    const pending = { session: await this.current(), ...group(tipped.filter((o) => !inSession.has(o.id))) };

    // Repartidores cargados = los del turno actual. Al cerrar la caja se borran (quedan en el detalle de esa caja).
    const names = pending.couriers.map((c) => c.name).filter((n) => n !== 'Sin nombre').sort((x, y) => x.localeCompare(y, 'es'));

    const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
    const byDay = new Map();
    for (const o of tipped) { const k = dayKey(when(o)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(o); }
    const days = [...byDay.entries()].sort((x, y) => (x[0] < y[0] ? 1 : -1)).map(([key, orders]) => ({ day: key, ...group(orders) }));

    const overall = group(tipped);
    return { pending, sessions, days, couriers: overall.couriers, total: overall.total, names };
  }

  /** Propinas de una caja: las del turno actual si está abierta; las que se pagaron al cerrar si ya está cerrada. */
  async tipsOfSession(session) {
    const r = await this.tipsReport();
    if (session.isOpen) return r.pending;
    return r.sessions.find((g) => g.session.id === session.id) || { couriers: [], total: 0, count: 0 };
  }

  /**
   * Borra un pedido (en cualquier estado). Si estaba entregado dentro de la caja abierta, deja de
   * sumar en su arqueo. Si ya cuenta en una caja cerrada no se puede: ese arqueo quedó guardado.
   */
  async deleteOrder(id, { reason = '', by = '' } = {}) {
    const order = await this.orders.getById(id);
    if (!String(reason || '').trim()) throw new AppError(`Para borrar el pedido #${order.number} hay que escribir el motivo`);
    const { blocked, session } = await this.orderCashImpact(order);
    if (blocked) throw new AppError(`No se puede borrar el pedido #${order.number}: cuenta en la caja #${blocked.number}, que ya está cerrada`);
    const extra = session ? `Se descontó ${formatPrice(order.paidTotal)} del arqueo de la caja #${session.number}` : '';
    const deleted = await this.orders.remove(id, { reason, by, extra });
    return { order: deleted, session: session || null };
  }

  /**
   * Arqueo de una caja. Abierta: con lo entregado hasta ahora (en vivo). Cerrada: con lo guardado al cerrar.
   * Devuelve también los pedidos incluidos.
   */
  async summary(session, { tipsDetail = false } = {}) {
    let system;
    let orders;
    if (session.isOpen) {
      const next = await this.#nextSession(session);
      const report = await this.orders.cashReport({ from: session.openedAt, to: next ? new Date(next.openedAt.getTime() - 1) : new Date() });
      system = report.totals;
      orders = report.orders;
    } else {
      system = session.system;
      orders = (await Promise.all(session.system.orderIds.map((id) => this.orders.getById(id).catch(() => null)))).filter(Boolean);
    }
    // Gastos y movimientos de caja de esta caja, por método.
    const entries = await this.entries.findBySession(session.id);
    const sumEntries = (kind, method) => round(entries.filter((e) => e.kind === kind && e.method === method).reduce((a, e) => a + e.amount, 0));
    const { CASH, TRANSFER } = this.config.paymentMethods;

    // received = lo que entregaron los clientes; change = vueltos que salen de ese método; tips = propinas al repartidor.
    // system = received − change − tips (neto). Esperado = inicial + system − gastos + ingresos − egresos.
    // Vuelto transferido: el efectivo que dio el cliente queda entero en la caja y el vuelto sale de la cuenta.
    // onlyReceived (Transferencia): lo cobrado por ese método menos los vueltos transferidos; no descuenta gastos ni movimientos.
    const line = (method, opening, received, counted, { change = 0, tips = 0, changeTransferred = 0, onlyReceived = false } = {}) => {
      const sys = round(received - change - tips);
      const expenses = onlyReceived ? 0 : sumEntries(ENTRY_KINDS.EXPENSE, method);
      const movIn = onlyReceived ? 0 : sumEntries(ENTRY_KINDS.IN, method);
      const movOut = onlyReceived ? 0 : sumEntries(ENTRY_KINDS.OUT, method);
      const expected = round(opening + sys - expenses + movIn - movOut);
      return {
        opening, received: round(received), change: round(change), tips: round(tips), changeTransferred: round(changeTransferred),
        system: sys, expenses, movIn, movOut, expected, counted, diff: counted === null ? null : round(counted - expected),
      };
    };
    const allChange = system.change || 0;
    const changeTransfer = system.changeTransfer || 0;
    // Propinas del arqueo = TODAS las del turno (también las de pedidos que todavía no se entregaron): se le pagan
    // al repartidor con plata de esta caja. deliveredTips = las que venían dentro de los vueltos de lo entregado
    // (si una ya se pagó en una caja anterior, acá no se vuelve a descontar: el repartidor trae ese efectivo).
    const deliveredTips = system.tips || 0;
    const tips = session.isOpen ? (await this.tipsOfSession(session)).total : (system.tipsPaid ?? deliveredTips);
    return {
      session,
      orders,
      count: system.count,
      paymentDiff: system.paymentDiff || 0,
      entries,
      tips,
      tipsDetail: tipsDetail ? await this.tipsOfSession(session) : null,
      changeTransfer,
      cash: line(CASH, session.openingCash, system.cash + allChange, session.countedCash, { change: round(allChange - changeTransfer - deliveredTips), tips, changeTransferred: changeTransfer }),
      transfer: line(TRANSFER, session.openingTransfer, system.transfer, session.countedTransfer, { change: changeTransfer, onlyReceived: true }),
    };
  }

  /**
   * Borra un arqueo (abierto o cerrado). No se elimina del todo: queda marcado con fecha, hora, quién y por qué,
   * y el registro guarda sus números. Sus pedidos y gastos/movimientos quedan libres: si se abre otra caja
   * en ese horario, los toma.
   */
  async deleteSession(id, { reason = '', by = '' } = {}) {
    const session = await this.getById(id);
    const s = await this.summary(session);
    const entries = await this.entries.findBySession(session.id);
    for (const e of entries) await this.entries.update(e.id, { sessionId: null, sessionNumber: null });
    const deleted = await this.sessions.update(id, {
      deletedAt: new Date(), deletedBy: String(by).trim().slice(0, 60) || null, deleteReason: String(reason).trim().slice(0, 200) || null,
    });
    const range = `de ${formatDateTime(session.openedAt)} a ${session.closedAt ? formatDateTime(session.closedAt) : 'ahora (estaba abierta)'}`;
    await this.#log('caja.borrada', {
      title: `Arqueo de la caja #${session.number} borrado`,
      detail: [range, `${s.count} pedidos`, entries.length && `${entries.length} gasto(s)/movimiento(s) quedan sin caja`, deleted.deleteReason && `Motivo: ${deleted.deleteReason}`].filter(Boolean).join(' · '),
      by: deleted.deletedBy, sessionId: session.id,
    });
    const counted = (line) => (line.counted === null ? 'sin contar' : `contado ${formatPrice(line.counted)}`);
    await this.#log('caja.arqueo_borrado', {
      title: `Arqueo de la caja #${session.number} borrado`,
      detail: [
        range,
        `Inicial: efectivo ${formatPrice(session.openingCash)} · transferencia ${formatPrice(session.openingTransfer)}`,
        `Efectivo: esperado ${formatPrice(s.cash.expected)}, ${counted(s.cash)}`,
        `Transferencia: esperado ${formatPrice(s.transfer.expected)}, ${counted(s.transfer)}`,
        `${s.count} pedidos: ${s.orders.map((o) => '#' + o.number).join(', ') || 'ninguno'}`,
        deleted.deleteReason && `Motivo: ${deleted.deleteReason}`,
      ].filter(Boolean).join(' · '),
      by: deleted.deletedBy, sessionId: session.id,
    });
    return { session: deleted, summary: s };
  }

  /** La caja que empieza después de esta (si se recreó una caja anterior), o null. */
  async #nextSession(session) {
    return (await this.sessions.findAll())
      .filter((s) => s.id !== session.id && s.openedAt > session.openedAt)
      .sort((a, b) => a.openedAt - b.openedAt)[0] || null;
  }

  /** Gastos/movimientos sin caja (de un arqueo borrado) que caen en el horario de esta caja. */
  async #adoptLooseEntries(session) {
    const next = await this.#nextSession(session);
    const loose = (await this.entries.findAll()).filter((e) => !e.sessionId && e.at >= session.openedAt && (!next || e.at < next.openedAt));
    for (const e of loose) await this.entries.update(e.id, { sessionId: session.id, sessionNumber: session.number });
    return loose.length;
  }

  // --- Gastos y movimientos de caja ---------------------------------------

  /**
   * Registra un gasto, ingreso o egreso en la caja abierta. Sin caja abierta no se puede:
   * así nunca queda dinero afuera de un arqueo.
   */
  async addEntry({ kind, method, amount, description, category = '', createdBy = '' }) {
    const session = await this.current();
    if (!session) throw new AppError('No hay una caja abierta. Abrí la caja para registrar gastos o movimientos.');
    const errors = {};
    if (!Object.values(ENTRY_KINDS).includes(kind)) errors.kind = 'Elegí si es ingreso o egreso';
    if (!Object.values(this.config.paymentMethods).includes(method)) errors.method = 'Elegí efectivo o transferencia';
    if (amount === null || amount === undefined || !Number.isFinite(Number(amount)) || Number(amount) <= 0) errors.amount = 'Ingresá un monto mayor a 0';
    if (!String(description || '').trim()) errors.description = kind === ENTRY_KINDS.EXPENSE ? 'Ingresá en qué se gastó' : 'Ingresá el motivo';
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const entry = await this.entries.create({
      kind, method, amount: round(Number(amount)), description: String(description).trim().slice(0, 120),
      category: String(category || '').trim().slice(0, 40) || null, createdBy: String(createdBy || '').trim().slice(0, 60) || null,
      sessionId: session.id, sessionNumber: session.number, at: new Date(),
    });
    await this.#log(`caja.${kind}`, {
      title: `${entry.description} (caja #${session.number})`,
      detail: [`${method === this.config.paymentMethods.TRANSFER ? 'Transferencia' : 'Efectivo'}`, entry.category].filter(Boolean).join(' · '),
      amount: entry.signedAmount, method, by: entry.createdBy, sessionId: session.id,
    });
    return entry;
  }

  /** Solo se puede borrar mientras su caja siga abierta (una caja cerrada no se modifica). */
  async removeEntry(id) {
    const entry = await this.entries.findById(id);
    if (!entry) throw new NotFoundError('Registro no encontrado');
    const session = await this.sessions.findById(entry.sessionId);
    if (session && !session.isOpen) throw new AppError(`No se puede borrar: la caja #${session.number} ya está cerrada`);
    await this.entries.remove(id);
    const label = { gasto: 'Gasto', ingreso: 'Ingreso', egreso: 'Egreso' }[entry.kind];
    await this.#log('caja.registro_borrado', {
      title: `${label} borrado: ${entry.description} (caja #${entry.sessionNumber})`,
      detail: `Era ${entry.signedAmount > 0 ? '+' : '−'}${formatPrice(Math.abs(entry.signedAmount))} en ${entry.method}; deja de contar en el arqueo`,
      amount: -entry.signedAmount, method: entry.method, sessionId: entry.sessionId,
    });
    return entry;
  }

  /** Lista gastos (kinds = ['gasto']) o movimientos (['ingreso','egreso']) con filtros de día y método. */
  async listEntries({ kinds, day = '', method = '' } = {}) {
    const range = day ? dates.dayRange(day) : null;
    const list = (await this.entries.findAll()).filter((e) => kinds.includes(e.kind)
      && (!method || e.method === method)
      && dates.inRange(e.at, range));
    const { CASH, TRANSFER } = this.config.paymentMethods;
    const total = (m) => round(list.filter((e) => e.method === m).reduce((a, e) => a + e.signedAmount, 0));
    return { entries: list, totals: { cash: total(CASH), transfer: total(TRANSFER), all: round(total(CASH) + total(TRANSFER)) } };
  }

  /** Pedidos entregados que todavía no cuentan en ninguna caja (después del último cierre o de un arqueo borrado). */
  async uncounted() {
    if (await this.current()) return [];
    const sessions = await this.sessions.findAll();
    const counted = new Set(sessions.flatMap((s) => s.system?.orderIds || []));
    const [last] = sessions.filter((s) => !s.isOpen).sort((a, b) => b.closedAt - a.closedAt);
    // Franjas a revisar: después del último cierre y el horario de los arqueos borrados.
    const ranges = [[last ? last.closedAt : null, null],
      ...(await this.sessions.findDeleted()).map((s) => [s.openedAt, s.closedAt || s.deletedAt])];
    const inRanges = (d) => ranges.some(([from, to]) => (!from || d > from) && (!to || d <= to));
    return (await this.orders.cashReport()).orders.filter((o) => !counted.has(o.id) && inRanges(o.deliveredAt));
  }

  /**
   * "HH:MM" → fecha de hoy a esa hora. Si esa hora todavía no llegó (p. ej. son las 00:20 y cargan 23:50),
   * se toma la de ayer: sirve para turnos que cruzan la medianoche.
   */
  #atTime(value, label) {
    const m = HHMM.exec(String(value || '').trim());
    if (!m) throw new ValidationError({ time: `Ingresá la hora de ${label}` });
    const date = new Date();
    date.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (date.getTime() > Date.now() + TOLERANCE_MS) date.setDate(date.getDate() - 1);
    return date;
  }

  #parseTime(value, label) {
    const date = value instanceof Date ? value : new Date(value);
    if (!value || Number.isNaN(date.getTime())) throw new ValidationError({ time: `Ingresá la fecha y hora de ${label}` });
    if (date.getTime() > Date.now() + TOLERANCE_MS) throw new AppError(`La hora de ${label} no puede ser en el futuro`);
    return date;
  }

  #assertAmounts(amounts) {
    for (const [key, n] of Object.entries(amounts)) {
      if (n === null || n === undefined || !Number.isFinite(Number(n)) || Number(n) < 0) {
        throw new ValidationError({ [key]: `Ingresá el monto de ${/Cash/.test(key) ? 'efectivo' : 'transferencia'}` });
      }
    }
  }
}
module.exports = CashService;
