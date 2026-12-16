const { AppError, NotFoundError, ValidationError } = require('../utils/errors');
const { ORDER_STATUS: S } = require('../models/Order');
const crypto = require('crypto');
const { formatPrice, formatTime } = require('../utils/format');
const { maxPerType } = require('./extrasPolicy');
const { whenLabel } = require('../utils/schedule');

const PAY_LABELS = { efectivo: 'efectivo', transferencia: 'transferencia' };
/** "efectivo $ 15.000 + transferencia $ 5.000" */
const describePayments = (o) => Object.entries(o.payments || {}).filter(([, n]) => n > 0)
  .map(([m, n]) => `${PAY_LABELS[m] || m} ${formatPrice(n)}`).join(' + ') || 'sin pago';
const describeItems = (o) => (o.lines || []).map((l) => `${l.quantity}× ${l.name}`).join(', ');

const extrasKey = (l) => JSON.stringify([l.sauces || {}, l.cutlery || {}, l.notes || '']);
/** Qué cambió entre dos listas de líneas: ["+1× California", "−2× Philadelphia", "Ebi: 1× → 2×", "Ebi: salsas/cubiertos"]. */
function diffLines(before, after) {
  const prev = new Map(before.map((l) => [l.lineId, l]));
  const out = [];
  for (const l of after) {
    const old = prev.get(l.lineId);
    if (!old) { out.push(`+${l.quantity}× ${l.name}`); continue; }
    prev.delete(l.lineId);
    if (old.quantity !== l.quantity) out.push(`${l.name}: ${old.quantity}× → ${l.quantity}×`);
    if (extrasKey(old) !== extrasKey(l)) out.push(`${l.name}: cambió salsas/cubiertos`);
  }
  for (const l of prev.values()) out.push(`−${l.quantity}× ${l.name}`);
  return out;
}

/**
 * Nuevo total → nuevo cobro. Si se cobraba justo el total, la diferencia va al método principal.
 * Si tenía un sobrante/restante cargado a mano, se respeta lo cobrado.
 */
function adjustPayments(order, newTotal) {
  const payments = { ...order.payments };
  if (Math.abs(order.paidTotal - order.total) > 0.005) return payments;
  const main = order.paymentMethod;
  const amount = Math.round(((payments[main] || 0) + (newTotal - order.total)) * 100) / 100;
  if (amount > 0) payments[main] = amount;
  else delete payments[main];
  return Object.keys(payments).length ? payments : { [main]: newTotal };
}

// Descuentos (solo pedidos en Activos): fijo en pesos o porcentaje sobre los productos (no el envío).
const DISCOUNT_REASONS = Object.freeze([
  'Cliente frecuente', 'Demora en la entrega', 'Error en el pedido', 'Producto faltante o cambiado',
  'Promoción del día', 'Cortesía del local', 'Personal / familiar', 'Otro',
]);
const round2 = (n) => Math.round(n * 100) / 100;
/** Cuánto descuenta, recalculado sobre el subtotal actual (el fijo nunca supera el subtotal). */
const discountAmountOf = (d, subtotal) => {
  if (!d) return 0;
  const raw = d.kind === 'porcentaje' ? Math.round((subtotal * d.value) / 100) : d.value;
  return round2(Math.min(Math.max(raw, 0), subtotal));
};
/** Precios + descuento → total final. */
const withDiscount = (priced, discount) => {
  if (!discount) return { ...priced, discount: null };
  const amount = discountAmountOf(discount, priced.subtotal);
  return { ...priced, discount: { ...discount, amount }, total: round2(priced.subtotal + priced.deliveryFee - amount) };
};
/** Texto de qué se hizo con el vuelto de un pedido. */
const describeChange = (o) => {
  const h = o.changeHandling;
  if (o.changeIsTransferred && !o.changeTip) return `se le transfiere al cliente (${formatPrice(o.changeTransfer)} quedan en efectivo en la caja)`;
  if (!h) return 'sin definir (se toma como devuelto en efectivo)';
  if (h.mode === 'efectivo') return 'devuelto en efectivo (no suma ni resta)';
  if (h.mode === 'transferencia') return `transferido al cliente (+${formatPrice(o.changeTransfer)} en efectivo, −${formatPrice(o.changeTransfer)} en la cuenta)`;
  const rest = o.change - o.changeTip;
  return [`propina ${formatPrice(o.changeTip)}${h.courier ? ` para ${h.courier}` : ' para el repartidor'}`,
    rest > 0 && (o.changeTransfer ? `${formatPrice(rest)} transferido al cliente (+${formatPrice(rest)} en efectivo)` : `${formatPrice(rest)} devuelto en efectivo`)].filter(Boolean).join(' · ');
};
const describeDiscount = (d) => (d ? `${d.kind === 'porcentaje' ? `${d.value}%` : formatPrice(d.value)} (${d.reason}${d.note ? `: ${d.note}` : ''})` : 'sin descuento');
// Códigos para cocina (ítems internos de $ 0, p. ej. "Bagel suelto").
const KITCHEN_IDS = new Set(['bagel-suelto']);
const kitchenText = (lines) => lines.filter((l) => KITCHEN_IDS.has(l.itemId)).map((l) => `${l.quantity}× ${l.name}${l.notes ? ` (${l.notes})` : ''}`).join(', ');
const minutesText = (ms) => { const m = Math.max(0, Math.round(ms / 60_000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const hhmm = (d) => formatTime(d);

// "Muñoz", "MUÑOZ" y "munoz" se consideran iguales al buscar (sin tildes, ñ → n, minúsculas).
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

class OrderService {
  constructor({ orders, pricingService, cartService, catalogService, activityService = null, config }) {
    Object.assign(this, { orders, pricing: pricingService, carts: cartService, catalog: catalogService, activity: activityService, config });
  }

  /** Programado: desde cuándo se puede aceptar (horario − PROGRAMAR_HABILITAR_MIN). */
  #acceptFrom(wantedFor) {
    if (!wantedFor) return null;
    const minutes = this.config.schedule?.unlockMinutes ?? 90;
    return new Date(new Date(wantedFor).getTime() - minutes * 60_000);
  }

  /**
   * Descuento pedido desde el panel → { kind, value, reason, note, by, at } o null (sin descuento).
   * input: { kind: 'fijo' | 'porcentaje' | 'ninguno', value, reason, note, by }.
   */
  #normalizeDiscount(input, subtotal) {
    if (!input || input.kind === 'ninguno' || !input.kind) return null;
    const value = Number(input.value);
    if (!['fijo', 'porcentaje'].includes(input.kind)) throw new ValidationError({ discount: 'Elegí descuento fijo o porcentaje' });
    if (!Number.isFinite(value) || value <= 0) throw new ValidationError({ discount: 'Ingresá cuánto se descuenta' });
    if (input.kind === 'porcentaje' && value > 100) throw new ValidationError({ discount: 'El porcentaje va de 1 a 100' });
    if (input.kind === 'fijo' && value > subtotal) throw new ValidationError({ discount: `El descuento no puede superar los productos (${formatPrice(subtotal)})` });
    const reason = DISCOUNT_REASONS.includes(input.reason) ? input.reason : null;
    if (!reason) throw new ValidationError({ discount: 'Elegí el motivo del descuento' });
    const note = String(input.note || '').trim().slice(0, 120);
    if (reason === 'Otro' && note.length < 3) throw new ValidationError({ discount: 'Contá brevemente el motivo' });
    return { kind: input.kind, value: round2(value), reason, note: note || null, by: String(input.by || '').trim().slice(0, 60) || null, at: new Date() };
  }

  /** Deja constancia con fecha y hora de cada cambio de un pedido. */
  #log(action, order, { title, detail = null, amount = null, by = null } = {}) {
    if (!this.activity) return null;
    return this.activity.log(action, {
      title: title || `Pedido #${order.number} · ${order.customer.name}`,
      detail, amount, by, orderId: order.id,
    });
  }

  /**
   * transferPart: el cliente paga en efectivo pero no le alcanza y transfiere esa parte
   * (p. ej. total 20.000 → 15.000 en efectivo + 5.000 por transferencia).
   */
  async placeOrder(store, { customer, deliveryMethod, address, paymentMethod, cashGiven = null, transferPart = 0, wantedFor = null }) {
    const cart = this.carts.load(store);
    if (cart.isEmpty) throw new AppError('El carrito está vacío');

    const { lines, subtotal, deliveryFee, total } = await this.pricing.price(cart, { deliveryMethod });
    const isCash = paymentMethod === this.config.paymentMethods.CASH;
    const split = isCash && transferPart > 0;
    if (split && transferPart >= total) {
      throw new ValidationError({ cashGiven: 'La transferencia cubre todo el pedido: elegí pagar por transferencia' });
    }
    const { payments, paymentMethod: mainMethod } = this.#resolvePayments(
      split ? { mode: 'dividido', efectivo: null, transferencia: transferPart } : { mode: paymentMethod }, total,
    );
    const cashDue = payments.efectivo || 0;
    if (isCash && cashGiven !== null && cashGiven < cashDue) {
      throw new ValidationError({
        cashGiven: `Con ${formatPrice(cashGiven)} no alcanza: ${split ? 'en efectivo pagás' : 'el total es'} ${formatPrice(cashDue)}. Podés pagar el resto por transferencia.`,
      });
    }
    const order = await this.orders.create({
      customer, deliveryMethod, address, paymentMethod: mainMethod, payments, lines, subtotal, deliveryFee, total,
      cashGiven: isCash ? cashGiven : null, wantedFor, acceptFrom: this.#acceptFrom(wantedFor),
    });

    this.carts.clear(store);
    const giving = isCash && cashGiven ? ` · abona con ${formatPrice(cashGiven)} (vuelto ${formatPrice(order.change)})` : '';
    await this.#log('pedido.nuevo', order, {
      detail: `${wantedFor ? `🗓 Programado: ${whenLabel(wantedFor)} · ` : ''}${describeItems(order)} · ${formatPrice(total)} · ${describePayments(order)}${giving}`,
    });
    if (split) await this.#log('pedido.pago', order, { detail: `Pago dividido al hacer el pedido (cliente) · ${describePayments(order)} · total ${formatPrice(total)}`, by: 'Cliente' });
    if (wantedFor) await this.#logSchedule(order, 'Programado por el cliente', 'Cliente');
    // El pedido queda "pendiente" y aparece en el panel de administración (puerto ADMIN_PORT).
    return order;
  }

  /**
   * payment: { mode: 'efectivo' | 'transferencia' | 'dividido', efectivo, transferencia }.
   * Dividido: si efectivo es null se toma el resto del total. Lo cobrado puede no sumar el total
   * (queda sobrante o restante, igual que en "Cambiar pago"). Devuelve { payments, paymentMethod }.
   */
  #resolvePayments(payment, total) {
    const { CASH, TRANSFER } = this.config.paymentMethods;
    const round2 = (n) => Math.round(n * 100) / 100;
    if (payment.mode !== 'dividido') {
      if (![CASH, TRANSFER].includes(payment.mode)) throw new ValidationError({ paymentMethod: 'Elegí efectivo o transferencia' });
      return { payments: { [payment.mode]: total }, paymentMethod: payment.mode };
    }
    const transfer = Number(payment.transferencia);
    const cash = payment.efectivo === null || payment.efectivo === undefined ? round2(total - transfer) : Number(payment.efectivo);
    if (![transfer, cash].every(Number.isFinite) || transfer < 0 || cash < 0) throw new ValidationError({ payments: 'Montos de pago inválidos' });
    if (!transfer || !cash) throw new ValidationError({ payments: 'Para dividir el pago cargá un monto en efectivo y otro por transferencia' });
    return { payments: { [CASH]: round2(cash), [TRANSFER]: round2(transfer) }, paymentMethod: cash >= transfer ? CASH : TRANSFER };
  }

  /** "Abona con" menor a lo que paga en efectivo (panel): se anota lo que entregó y el resto queda como restante. */
  #applyTendered(payments, cashGiven) {
    const cashDue = payments.efectivo || 0;
    if (!cashDue || cashGiven === null || cashGiven === undefined || cashGiven >= cashDue) return payments;
    const next = { ...payments, efectivo: cashGiven };
    if (!next.efectivo) delete next.efectivo;
    return Object.keys(next).length ? next : payments;
  }

  /** Deja en el historial reservado cómo se cobra un pedido cargado/modificado cuando no es "todo justo con un método". */
  async #logPaymentSetup(order, context, by) {
    if (!order.isSplitPayment && !order.paymentDiff) return;
    const diff = order.paymentDiff;
    const diffText = diff ? ` · ${diff > 0 ? 'sobrante' : 'restante'} ${formatPrice(Math.abs(diff))}` : '';
    await this.#log('pedido.pago', order, {
      detail: `${order.isSplitPayment ? 'Pago dividido' : 'Pago parcial'} ${context} · ${describePayments(order)} · total ${formatPrice(order.total)}${diffText}`,
      by,
    });
  }

  // --- Cargar y modificar pedidos con el editor (panel y cliente) ----------

  /**
   * Valida y calcula las líneas del editor. Las líneas nuevas tienen que poder comprarse ahora
   * (stock, horario de promo); las que ya estaban en el pedido se respetan aunque la promo haya terminado.
   * Controla el tope de salsas y cubiertos (2 de cada tipo cada 10 piezas).
   */
  async #buildLines(items, { deliveryMethod, previous = [], internal = false }) {
    if (!items.length) throw new ValidationError({ items: 'Agregá al menos un producto' });
    const prevIds = new Set(previous.map((l) => l.lineId));
    const lines = [];
    for (const raw of items) {
      const isNew = !raw.lineId || !prevIds.has(raw.lineId);
      const { item, variant } = isNew
        ? await this.catalog.getPurchasableItem(raw.itemType, raw.itemId, raw.variantId, { internal })
        : await this.catalog.getItemVariant(raw.itemType, raw.itemId, raw.variantId);
      const max = maxPerType({ item, variant, quantity: raw.quantity });
      const over = (counts) => Object.values(counts).some((n) => n > max);
      if (over(raw.sauces) || over(raw.cutlery)) {
        throw new ValidationError({ items: max ? `${item.name}: máximo ${max} de cada salsa y cubierto` : `${item.name} no lleva salsas ni cubiertos` });
      }
      lines.push({ ...raw, variantId: variant.id, lineId: isNew ? crypto.randomUUID() : raw.lineId });
    }
    return this.pricing.price({ items: lines }, { deliveryMethod, lenient: true });
  }

  /** Pedido cargado desde el panel (mostrador o delivery). accept: queda directamente aceptado. */
  /**
   * Pedido cargado desde el panel (mostrador o delivery). accept: queda directamente aceptado.
   * payment: { mode, efectivo, transferencia } (ver #resolvePayments); sin payment, todo con paymentMethod.
   * Si "abona con" no alcanza, no se bloquea: se anota lo que entregó y queda el restante (el panel avisa antes).
   */
  async createManual({ customer, deliveryMethod, address = null, paymentMethod, payment = null, cashGiven = null, items, accept = false, notes = '', by = '', wantedFor = null, discount = null }) {
    const acceptFrom = this.#acceptFrom(wantedFor);
    // Programado: no se puede aceptar hasta que se habilita (queda en "Programados").
    const waiting = Boolean(acceptFrom && acceptFrom.getTime() > Date.now());
    const accepted = accept && !waiting;
    const base = await this.#buildLines(items, { deliveryMethod, internal: true });
    const wantsDiscount = discount && discount.kind && discount.kind !== 'ninguno';
    if (wantsDiscount && !accepted) {
      throw new ValidationError({
        discount: waiting
          ? `El pedido queda programado (se puede aceptar desde las ${hhmm(acceptFrom)}): el descuento se aplica cuando esté en Activos`
          : 'El descuento se aplica solo a pedidos aceptados: marcá "Aceptar el pedido al guardarlo"',
      });
    }
    const priced = withDiscount(base, this.#normalizeDiscount(discount, base.subtotal));
    const resolved = this.#resolvePayments(payment || { mode: paymentMethod }, priced.total);
    const payments = this.#applyTendered(resolved.payments, cashGiven);
    const order = await this.orders.create({
      customer, deliveryMethod, address, paymentMethod: resolved.paymentMethod, payments, ...priced,
      cashGiven: payments.efectivo ? cashGiven : null, source: 'local', notes: String(notes || '').trim().slice(0, 200) || null,
      status: accepted ? S.CONFIRMED : S.PENDING, acceptedAt: accepted ? new Date() : null, wantedFor, acceptFrom,
    });
    const where = deliveryMethod === this.config.deliveryMethods.DELIVERY ? 'delivery' : 'mostrador';
    await this.#log('pedido.nuevo', order, {
      detail: `Cargado en el local (${where}) · ${describeItems(order)} · ${formatPrice(order.total)}`,
      by,
    });
    await this.#logPaymentSetup(order, 'al cargar el pedido', by);
    if (wantedFor) await this.#logSchedule(order, 'Programado en el local', by);
    if (kitchenText(order.lines)) await this.#log('pedido.cocina', order, { detail: `Código para cocina: ${kitchenText(order.lines)}`, by });
    if (accepted) await this.#log('pedido.aceptado', order, { by });
    if (order.discount) await this.#logDiscount(order, { before: null, oldTotal: base.total, oldPayments: null, by });
    return order;
  }

  /**
   * Modifica un pedido. by: 'cliente' (hasta que el local lo acepta) o 'local' (hasta Activos; desde "Listo" ya no).
   * Recalcula el total y ajusta el cobro (si se cobraba el total justo, pasa a cobrarse el nuevo total).
   * Si lo cambia el cliente, la tarjeta del panel queda marcada como "Modificado".
   */
  async editOrder(id, { items, by = 'local', staff = '', customer = null, deliveryMethod = null, address, cashGiven, payment = null, wantedFor } = {}) {
    const order = await this.getById(id);
    const isClient = by === 'cliente';
    if (isClient ? !order.isEditable : !order.isEditableByLocal) {
      throw new AppError(isClient
        ? `El local ya ${order.status === S.REJECTED ? 'rechazó' : 'tomó'} tu pedido: ya no se puede modificar.`
        : `El pedido #${order.number} está ${order.statusLabel.toLowerCase()}: solo se puede modificar hasta que está en Activos`);
    }
    const D = this.config.deliveryMethods;
    const method = Object.values(D).includes(deliveryMethod) ? deliveryMethod : order.deliveryMethod;
    const newAddress = method === D.DELIVERY ? String(address ?? order.address ?? '').trim() : null;
    if (method === D.DELIVERY && newAddress.length < 5) throw new ValidationError({ address: 'Ingresá la dirección de entrega' });
    const base = await this.#buildLines(items, { deliveryMethod: method, previous: order.lines, internal: !isClient });
    // El descuento (si tiene) se recalcula sobre los productos nuevos.
    const priced = withDiscount(base, order.discount);

    const changes = diffLines(order.lines, priced.lines);
    if (method !== order.deliveryMethod) changes.push(method === D.DELIVERY ? `Pasa a delivery (${newAddress})` : 'Pasa a retiro en el local');
    else if (method === D.DELIVERY && newAddress !== order.address) changes.push(`Nueva dirección: ${newAddress}`);
    const newCustomer = customer ? { ...order.customer, ...customer } : order.customer;
    if (newCustomer.name !== order.customer.name) changes.push(`Nombre: ${order.customer.name} → ${newCustomer.name}`);
    if (newCustomer.phone !== order.customer.phone) changes.push(`Teléfono: ${order.customer.phone} → ${newCustomer.phone}`);
    // Para cuándo (undefined = no se toca; null = lo antes posible).
    const newWanted = wantedFor === undefined ? order.wantedFor : wantedFor;
    const sameWhen = (newWanted ? new Date(newWanted).getTime() : 0) === (order.wantedFor ? new Date(order.wantedFor).getTime() : 0);
    if (!sameWhen) changes.push(`Para cuándo: ${whenLabel(order.wantedFor)} → ${whenLabel(newWanted)}`);

    // Cobro: si viene "payment" (método o dividido) se usa ese; si no, se ajusta el que tenía al nuevo total.
    const resolved = payment
      ? this.#resolvePayments(payment, priced.total)
      : { payments: adjustPayments(order, priced.total), paymentMethod: order.paymentMethod };
    let payments = resolved.payments;
    const cashDue = payments.efectivo || 0;
    // "Con cuánto abonás": el cliente tiene que llegar (o pagar el resto por transferencia); en el panel se anota lo que entregó.
    let newCashGiven = cashGiven !== undefined ? cashGiven : order.cashGiven;
    if (!cashDue) newCashGiven = null;
    if (cashDue && newCashGiven !== null && newCashGiven < cashDue) {
      if (isClient) {
        throw new ValidationError({
          cashGiven: `Con ${formatPrice(newCashGiven)} no alcanza: ${payments.transferencia ? 'en efectivo pagás' : 'el nuevo total es'} ${formatPrice(cashDue)}. Podés pagar el resto por transferencia.`,
        });
      }
      payments = this.#applyTendered(payments, newCashGiven);
    }
    if (newCashGiven !== order.cashGiven) changes.push(newCashGiven ? `Abona con ${formatPrice(newCashGiven)}` : 'Sin indicar con cuánto abona');

    const oldTotal = order.total;
    const oldPayments = describePayments(order);
    const newPayments = describePayments({ payments });
    // "Cambio de pago" = distinto de lo que daría el ajuste automático al nuevo total (dividir, cambiar método, entregó menos…).
    const paymentChanged = newPayments !== describePayments({ payments: adjustPayments(order, priced.total) });
    if (!changes.length && priced.total === oldTotal && oldPayments === newPayments) return order;
    // La tarjeta muestra también el cambio de cobro; el registro general no (va al historial reservado).
    const cardChanges = paymentChanged ? [...changes, `Pago: ${newPayments}`] : changes;

    const wasSplit = order.isSplitPayment;
    const oldDiscount = order.discountAmount;
    const oldWhenText = whenLabel(order.wantedFor);
    const prevLineIds = new Set(order.lines.map((l) => l.lineId));
    const now = new Date();
    const updated = await this.orders.update(id, {
      ...priced, payments, paymentMethod: resolved.paymentMethod, cashGiven: newCashGiven, wantedFor: newWanted,
      acceptFrom: sameWhen ? order.acceptFrom : this.#acceptFrom(newWanted),
      ...(sameWhen ? {} : {
        status: S.RESCHEDULED, scheduledFor: newWanted, rescheduledAt: now,
        rescheduledBy: isClient ? 'cliente' : 'local', previousWantedFor: order.wantedFor,
      }),
      deliveryMethod: method, address: newAddress, customer: newCustomer,
      modifiedAt: now,
      lastChange: { at: now, by: isClient ? 'cliente' : 'local', changes: cardChanges, oldTotal, newTotal: priced.total, seen: !isClient },
    });

    const who = isClient ? 'Cliente' : staff;
    const totalText = oldTotal !== priced.total ? ` · Total ${formatPrice(oldTotal)} → ${formatPrice(priced.total)}` : '';
    if (changes.length || oldTotal !== priced.total) {
      await this.#log('pedido.modificado', updated, {
        title: `Pedido #${updated.number} · ${updated.customer.name} (${isClient ? 'lo cambió el cliente' : 'cambiado en el local'})`,
        detail: `${changes.join(' · ') || 'Cambió el total'}${totalText}`, by: who,
      });
    }
    const where = isClient ? 'Modificado por el cliente' : 'Modificado en el local';
    if (oldTotal !== priced.total) {
      await this.#log('pedido.valor', updated, {
        detail: `Total ${formatPrice(oldTotal)} → ${formatPrice(priced.total)} · Cobro: ${oldPayments} → ${newPayments} · ${where}`,
        amount: Math.round((priced.total - oldTotal) * 100) / 100, by: who,
      });
    } else if (paymentChanged) {
      const kind = updated.isSplitPayment && !wasSplit ? 'Pago dividido' : 'Cambio de pago';
      await this.#log('pedido.pago', updated, { detail: `${kind} · Antes: ${oldPayments} → ahora: ${newPayments} · ${where}`, by: who });
    }
    if (!sameWhen) await this.#logSchedule(updated, `Cambio de horario (${where.toLowerCase()}) · antes: ${oldWhenText}`, who);
    const kitchenAdded = kitchenText(priced.lines.filter((l) => !prevLineIds.has(l.lineId)));
    if (kitchenAdded) await this.#log('pedido.cocina', updated, { detail: `Código para cocina agregado: ${kitchenAdded}`, by: who });
    if (updated.discount && updated.discountAmount !== oldDiscount) {
      await this.#log('pedido.descuento', updated, { detail: `Descuento recalculado por la modificación: ${describeDiscount(updated.discount)} · −${formatPrice(oldDiscount)} → −${formatPrice(updated.discountAmount)}`, by: who });
    }
    return updated;
  }

  /**
   * Qué se hizo con el vuelto de un pedido entregado:
   *  - 'efectivo': se le devolvió en efectivo (quitar vuelto: no suma ni resta al arqueo).
   *  - 'transferencia': se le transfirió → ese efectivo queda en la caja (+) y sale de la cuenta (−).
   *  - 'propina': tip (≤ vuelto) queda para el repartidor (courier); el resto se transfiere o se devuelve en efectivo (rest).
   */
  async settleChange(id, { mode, tip = 0, rest = 'efectivo', courier = '', by = '' } = {}) {
    const order = await this.getById(id);
    if ([S.PENDING, S.RESCHEDULED, S.REJECTED, S.CANCELLED].includes(order.status)) throw new AppError(`El pedido #${order.number} está ${order.statusLabel.toLowerCase()}: el vuelto se define cuando sale o se entrega`);
    // La propina solo se carga con el pedido ENVIADO (en viaje con el repartidor), antes de marcarlo entregado.
    // Mostrador (retiro en el local): no hay repartidor, no lleva propina.
    if (mode === 'propina' && order.deliveryMethod !== this.config.deliveryMethods.DELIVERY) throw new AppError(`El pedido #${order.number} es de mostrador: no lleva propina de repartidor`);
    if (mode === 'propina' && order.status !== S.SENT) throw new AppError(`El pedido #${order.number} está ${order.statusLabel.toLowerCase()}: la propina solo se carga cuando está enviado`);
    const change = order.change;
    if (!(change > 0)) throw new AppError(`El pedido #${order.number} no tiene vuelto`);
    const name = String(courier || '').trim().slice(0, 40);
    let handling;
    if (mode === 'efectivo') handling = { mode, transfer: 0, tip: 0 };
    else if (mode === 'transferencia') handling = { mode, transfer: change, tip: 0 };
    else if (mode === 'propina') {
      const t = tip === null || tip === '' || tip === undefined ? NaN : Math.round(Number(tip) * 100) / 100;
      if (!Number.isFinite(t)) throw new ValidationError({ tip: 'Poné cuánto le queda al repartidor' });
      if (t < 0) throw new ValidationError({ tip: 'La propina no puede ser negativa' });
      if (t > change) throw new ValidationError({ tip: `La propina no puede ser más que el vuelto (${formatPrice(change)})` });
      // 0 = sin propina: el vuelto se devuelve en efectivo.
      if (t === 0) handling = { mode: 'efectivo', transfer: 0, tip: 0 };
      else {
        if (!name) throw new ValidationError({ courier: 'Poné el nombre del repartidor' });
        const left = Math.round((change - t) * 100) / 100;
        handling = { mode, tip: t, transfer: rest === 'transferencia' ? left : 0, restMode: left ? (rest === 'transferencia' ? 'transferencia' : 'efectivo') : null, courier: name || null };
      }
    } else throw new ValidationError({ mode: 'Elegí qué se hace con el vuelto' });

    const before = order.changeHandling ? describeChange(order) : null;
    const updated = await this.orders.update(id, { changeHandling: { ...handling, at: new Date(), by: String(by || '').trim().slice(0, 60) || null } });
    await this.#log('caja.vuelto', updated, {
      detail: [`Vuelto ${formatPrice(change)}: ${describeChange(updated)}`, before && `Antes: ${before}`].filter(Boolean).join(' · '),
      amount: updated.changeTransfer || null, by,
    });
    return updated;
  }

  /** El local vio la modificación del cliente: se quita el aviso "Modificado" de la tarjeta. */
  async markChangeSeen(id) {
    const order = await this.getById(id);
    if (!order.lastChange) return order;
    return this.orders.update(id, { lastChange: { ...order.lastChange, seen: true } });
  }

  async getById(id) {
    const order = await this.orders.findById(id);
    if (!order || order.deletedAt) throw new NotFoundError('Pedido no encontrado');
    return order;
  }

  listAll() { return this.orders.findAll(); }

  // --- Acciones del administrador ---
  // Circuito: pendiente/reprogramado → aceptado → listo → enviado (delivery) → entregado.
  // Los pedidos de retiro pasan de "listo" a "entregado" directamente.

  async accept(id, { by = null } = {}) {
    const order = await this.#assertStatus(id, [S.PENDING, S.RESCHEDULED], 'aceptar');
    if (order.isWaitingSchedule) {
      throw new AppError(`El pedido #${order.number} está programado para ${whenLabel(order.wantedFor).replace(/^./, (c) => c.toLowerCase())}: se puede aceptar desde las ${hhmm(order.acceptFrom)}`);
    }
    const now = new Date();
    const done = await this.orders.update(id, { status: S.CONFIRMED, acceptedAt: now });
    await this.#log('pedido.aceptado', done, { by, detail: done.wantedFor ? `Programado para ${whenLabel(done.wantedFor)} · pasó a Activos ${minutesText(now - new Date(done.createdAt))} después de hecho el pedido` : null });
    if (done.wantedFor) {
      await this.#log('pedido.programado', done, {
        detail: `Pasó a Activos · programado para ${whenLabel(done.wantedFor)} · habilitado desde las ${hhmm(done.acceptFrom)} · esperó ${minutesText(now - new Date(done.createdAt))} desde que se hizo`,
        by,
      });
    }
    return done;
  }

  /**
   * Adelanta la comanda a cocina de un pedido que todavía no se puede aceptar (programado: se acepta recién
   * 90 min antes). Es solo un aviso: el pedido sigue en su estado, el cliente lo puede seguir modificando
   * y no entra a la caja. Si se vuelve a mandar (p. ej. porque cambió), queda registrado de nuevo.
   */
  async sendToKitchen(id, { by = '' } = {}) {
    const order = await this.#assertStatus(id, [S.PENDING, S.RESCHEDULED], 'adelantar a cocina');
    const again = order.isInKitchen;
    const done = await this.orders.update(id, { kitchenSentAt: new Date(), kitchenSentBy: String(by || '').trim().slice(0, 60) || null });
    await this.#log('pedido.comanda', done, {
      detail: `${again ? 'Comanda reenviada' : 'Comanda adelantada'} a cocina antes de aceptarlo · ${done.wantedFor ? `sale ${whenLabel(done.wantedFor).replace(/^./, (c) => c.toLowerCase())}` : 'lo antes posible'} · ${describeItems(done)}`,
      by,
    });
    return done;
  }

  /**
   * Descuento a un pedido en Activos. discount: { kind: 'fijo' | 'porcentaje' | 'ninguno', value, reason, note, by }.
   * 'ninguno' (o valor 0) lo quita. El cobro se ajusta al nuevo total. Queda en el historial reservado.
   */
  async applyDiscount(id, discount) {
    const order = await this.getById(id);
    if (order.status !== S.CONFIRMED) throw new AppError(`El descuento se aplica solo a pedidos en Activos (el #${order.number} está ${order.statusLabel.toLowerCase()})`);
    const next = this.#normalizeDiscount(discount, order.subtotal);
    if (!next && !order.discount) return order;
    const before = order.discount;
    const oldTotal = order.total;
    const oldPayments = describePayments(order);
    const priced = withDiscount({ subtotal: order.subtotal, deliveryFee: order.deliveryFee, total: round2(order.subtotal + order.deliveryFee) }, next);
    const payments = adjustPayments(order, priced.total);
    const updated = await this.orders.update(id, { discount: priced.discount, total: priced.total, payments });
    await this.#logDiscount(updated, { before, oldTotal, oldPayments, by: next?.by || discount?.by || null });
    return updated;
  }

  async #logDiscount(order, { before, oldTotal, oldPayments, by }) {
    const d = order.discount;
    const what = !d ? `Descuento quitado (era ${describeDiscount(before)})`
      : before ? `Descuento cambiado: ${describeDiscount(before)} → ${describeDiscount(d)}`
      : `Descuento ${describeDiscount(d)}`;
    const pay = oldPayments ? ` · Cobro: ${oldPayments} → ${describePayments(order)}` : '';
    await this.#log('pedido.descuento', order, {
      detail: `${what}${d ? ` · −${formatPrice(d.amount)}` : ''} · Total ${formatPrice(oldTotal)} → ${formatPrice(order.total)}${pay}`,
      amount: round2(order.total - oldTotal) || null, by,
    });
  }

  async #logSchedule(order, what, by) {
    await this.#log('pedido.programado', order, {
      detail: order.wantedFor
        ? `${what} · para ${whenLabel(order.wantedFor)} · se puede aceptar desde las ${hhmm(order.acceptFrom)}`
        : `${what} · ahora es para lo antes posible`,
      by,
    });
  }

  async reject(id, reason = '') {
    await this.#assertStatus(id, [S.PENDING, S.RESCHEDULED, S.CONFIRMED], 'rechazar');
    return this.#logged('pedido.rechazado', await this.orders.update(id, { status: S.REJECTED, adminNote: reason.trim() || null }),
      { detail: reason.trim() ? `Motivo: ${reason.trim()}` : null });
  }

  /**
   * Reprograma el pedido: nuevo horario (null = lo antes posible). Lo puede hacer el cliente (hasta que el local lo acepta)
   * o el local (hasta Activos). Queda "Reprogramado" y el contador se mueve con el horario:
   * se puede aceptar desde (nuevo horario − PROGRAMAR_HABILITAR_MIN). Si ya estaba aceptado (Activos) sigue aceptado:
   * solo cambia el horario y queda marcado "reprogramado después de aceptado".
   */
  async reschedule(id, { wantedFor = null, by = 'local', staff = '', note = '' } = {}) {
    const order = await this.getById(id);
    const isClient = by === 'cliente';
    const allowed = isClient ? order.isEditable : [S.PENDING, S.RESCHEDULED, S.CONFIRMED].includes(order.status);
    if (!allowed) {
      throw new AppError(isClient
        ? 'El local ya tomó tu pedido: para cambiar el horario escribinos por WhatsApp.'
        : `No se puede reprogramar el pedido #${order.number}: está ${order.statusLabel.toLowerCase()}`);
    }
    const date = wantedFor ? new Date(wantedFor) : null;
    if (date && Number.isNaN(date.getTime())) throw new ValidationError({ schedule: 'Fecha y hora inválidas' });
    if (date && date.getTime() < Date.now() - 60_000) throw new ValidationError({ schedule: 'El nuevo horario tiene que ser futuro' });
    const time = (d) => (d ? new Date(d).getTime() : 0);
    const cleanNote = String(note || '').trim().slice(0, 200);
    if (time(date) === time(order.wantedFor) && (isClient || cleanNote === (order.adminNote || ''))) return order;

    // El repositorio actualiza el mismo objeto: se guarda cómo estaba antes.
    const before = order.wantedFor;
    const beforeText = whenLabel(before);
    const wasActive = order.status === S.CONFIRMED;
    const now = new Date();
    const change = `Reprogramado: ${beforeText} → ${whenLabel(date)}`;
    const updated = await this.orders.update(id, {
      // Ya aceptado: se queda en Activos (no vuelve a "Para aceptar").
      ...(wasActive
        ? { rescheduledAfterAccept: true, readyFrom: date ? new Date(date.getTime() - (this.config.schedule.readyMinutes || 45) * 60_000) : null }
        : { status: S.RESCHEDULED, acceptedAt: null, rescheduledAfterAccept: false, readyFrom: null }),
      wantedFor: date, acceptFrom: this.#acceptFrom(date), scheduledFor: date,
      adminNote: isClient ? order.adminNote : cleanNote || null,
      rescheduledAt: now, rescheduledBy: isClient ? 'cliente' : 'local', previousWantedFor: before,
      modifiedAt: now,
      lastChange: { at: now, by: isClient ? 'cliente' : 'local', changes: [change], oldTotal: order.total, newTotal: order.total, seen: !isClient },
    });
    const who = isClient ? 'Cliente' : String(staff || '').trim() || null;
    await this.#log('pedido.reprogramado', updated, {
      detail: [
        `${beforeText} → ${whenLabel(date)}`,
        isClient ? 'lo reprogramó el cliente' : 'lo reprogramó el local',
        !wasActive && updated.acceptFrom && `se puede aceptar desde las ${hhmm(updated.acceptFrom)}`,
        wasActive && 'reprogramado después de aceptado: sigue aceptado (en Activos)',
        wasActive && updated.readyFrom && `se puede marcar listo desde las ${hhmm(updated.readyFrom)}`,
        cleanNote && !isClient && `Mensaje: ${cleanNote}`,
      ].filter(Boolean).join(' · '),
      by: who,
    });
    await this.#logSchedule(updated, `Reprogramado por ${isClient ? 'el cliente' : 'el local'}${wasActive ? ' después de aceptado' : ''} · antes: ${beforeText}`, who);
    return updated;
  }

  async markReady(id) {
    const order = await this.#assertStatus(id, [S.CONFIRMED], 'marcar como listo');
    // Reprogramado después de aceptado: no se prepara antes de tiempo.
    if (order.isWaitingReady) {
      throw new AppError(`El pedido #${order.number} está reprogramado para ${whenLabel(order.wantedFor).replace(/^./, (ch) => ch.toLowerCase())}: se puede marcar listo desde las ${hhmm(order.readyFrom)} (${this.config.schedule.readyMinutes || 45} min antes)`);
    }
    return this.#logged('pedido.listo', await this.orders.update(id, { status: S.READY, readyAt: new Date() }));
  }

  /**
   * "Pedido pago": marca (o desmarca) que el cliente ya abonó un pedido listo para entregar.
   * Es solo un tilde en la tarjeta: la caja lo suma recién cuando pasa a entregado.
   */
  async markPaid(id, paid = true) {
    // Transferencia: se puede marcar pago ya en Activos (el cliente transfiere antes). Sigue el mismo camino
    // (Activo → Listo → Enviado → Entregado) y suma a la caja recién al entregarse.
    const order = await this.getById(id);
    const early = order.paidWith(this.config.paymentMethods.TRANSFER) > 0 || (!paid && order.isMarkedPaid);
    await this.#assertStatus(id, [S.READY, S.SENT, ...(early ? [S.CONFIRMED] : [])], paid ? 'marcar como pago' : 'quitar la marca de pago');
    return this.#logged(paid ? 'pedido.pagado' : 'pedido.pago_quitado', await this.orders.update(id, { paidMarkAt: paid ? new Date() : null }));
  }

  async markSent(id) {
    const order = await this.#assertStatus(id, [S.READY], 'marcar como enviado');
    if (order.deliveryMethod !== this.config.deliveryMethods.DELIVERY) {
      throw new AppError(`El pedido #${order.number} es para retirar en el local: marcalo como entregado`);
    }
    return this.#logged('pedido.enviado', await this.orders.update(id, { status: S.SENT, sentAt: new Date() }));
  }

  /** Al entregarse, el pedido pasa a contar en la caja. */
  async markDelivered(id) {
    const order = await this.getById(id);
    const isPickup = order.deliveryMethod !== this.config.deliveryMethods.DELIVERY;
    await this.#assertStatus(id, isPickup ? [S.READY, S.SENT] : [S.SENT], 'marcar como entregado');
    // Solo se entrega (y entra a la caja) un pedido marcado como pago.
    if (!order.isMarkedPaid) throw new AppError(`El pedido #${order.number} no está marcado como pago: tocá "Pedido pago" antes de entregarlo`);
    const done = await this.orders.update(id, { status: S.DELIVERED, deliveredAt: new Date() });
    return this.#logged('pedido.entregado', done, { detail: `Suma a caja: ${describePayments(done)}`, amount: done.paidTotal });
  }

  /** Pasa todo el pago a un solo método. */
  async changePaymentMethod(id, paymentMethod) {
    if (!Object.values(this.config.paymentMethods).includes(paymentMethod)) {
      throw new ValidationError({ paymentMethod: 'Método de pago inválido' });
    }
    const order = await this.getById(id);
    return this.setPayments(id, { [paymentMethod]: order.total });
  }

  /**
   * Registra lo cobrado con cada método, p. ej. { efectivo: 15000, transferencia: 5000 }.
   * Puede no coincidir con el total (redondeos, pagó de más o de menos): la diferencia queda
   * como sobrante o restante del pedido, y la caja suma lo cobrado de verdad.
   */
  async setPayments(id, amounts, { cashGiven } = {}) {
    const order = await this.getById(id);
    if ([S.REJECTED, S.CANCELLED].includes(order.status)) throw new AppError(`El pedido #${order.number} está ${order.statusLabel.toLowerCase()}`);
    const methods = Object.values(this.config.paymentMethods);
    const payments = {};
    for (const [method, raw] of Object.entries(amounts)) {
      if (!methods.includes(method)) throw new ValidationError({ paymentMethod: 'Método de pago inválido' });
      const n = Number(raw);
      if (raw === null || !Number.isFinite(n) || n < 0) throw new ValidationError({ payments: `Monto inválido en ${method}` });
      if (n > 0) payments[method] = Math.round(n * 100) / 100;
    }
    if (!Object.keys(payments).length) throw new ValidationError({ payments: 'Ingresá al menos un monto cobrado' });
    // El método "principal" es el de mayor monto (es el que se muestra cuando hace falta uno solo).
    const paymentMethod = Object.entries(payments).sort((a, b) => b[1] - a[1])[0][0];
    const before = describePayments(order);
    const methodsBefore = Object.keys(order.payments).filter((m) => order.payments[m] > 0).sort().join('+');
    // El repositorio actualiza el mismo objeto: se guarda cómo estaba antes.
    const wasSplit = order.isSplitPayment;
    const paidBefore = order.paidTotal;
    // "Paga con": undefined = no se toca. Si se informa, reemplaza al anterior; vacío, o un monto que
    // no supera lo que paga en efectivo, significa que paga justo (sin vuelto).
    const patch = { payments, paymentMethod };
    const changeBefore = order.change;
    const tipBefore = order.changeTip;
    if (cashGiven !== undefined) {
      const given = Number(cashGiven);
      if (cashGiven !== null && (!Number.isFinite(given) || given < 0)) throw new ValidationError({ cashGiven: 'Monto inválido en "Paga con"' });
      const cash = payments[this.config.paymentMethods.CASH] || 0;
      patch.cashGiven = cashGiven !== null && cash > 0 && given > cash ? Math.round(given * 100) / 100 : null;
      if (patch.cashGiven === null && tipBefore > 0) {
        // La propina ya asignada al repartidor no se borra nunca: del vuelto queda solo esa parte.
        if (!cash) throw new AppError(`El pedido #${order.number} tiene una propina de ${formatPrice(tipBefore)} que sale del efectivo: dejá una parte en efectivo o cambiá primero la propina`);
        patch.cashGiven = Math.round((cash + tipBefore) * 100) / 100;
        patch.changeHandling = { ...order.changeHandling, tip: tipBefore, transfer: 0 };
      } else if (patch.cashGiven === null && order.changeHandling) {
        // Sin vuelto ni propina no queda nada que repartir.
        patch.changeHandling = null;
      }
    }
    const updated = await this.orders.update(id, patch);
    const changeText = updated.change !== changeBefore
      ? ` · vuelto: ${formatPrice(changeBefore)} → ${updated.change ? `${formatPrice(updated.change)} (paga con ${formatPrice(updated.cashGiven)})` : 'sin vuelto'}${tipBefore > 0 ? ` · se mantiene la propina de ${formatPrice(updated.changeTip)}` : ''}`
      : '';
    const methodsAfter = Object.keys(payments).sort().join('+');
    // Qué tipo de cambio fue: dividido, cambio de método o solo el monto.
    const kind = updated.isSplitPayment && !wasSplit ? 'Pago dividido'
      : methodsBefore !== methodsAfter ? 'Cambio de método de pago'
      : 'Monto cobrado actualizado';
    const diff = updated.paymentDiff;
    const diffText = diff ? ` · ${diff > 0 ? 'sobrante' : 'restante'} ${formatPrice(Math.abs(diff))}` : '';
    return this.#logged('pedido.pago', updated, {
      detail: `${kind} · Antes: ${before} → ahora: ${describePayments(updated)} · total del pedido ${formatPrice(updated.total)}${diffText}${changeText}`,
      amount: Math.round((updated.paidTotal - paidBefore) * 100) / 100 || null,
    });
  }

  /**
   * Borra un pedido en cualquier estado. No se elimina del todo: queda marcado como borrado
   * (con fecha, hora, quién y por qué) y sale de los listados y de la caja.
   * extra: texto adicional para el registro (p. ej. de qué arqueo se descontó).
   */
  async remove(id, { reason = '', by = '', extra = '' } = {}) {
    const order = await this.getById(id);
    // Un pedido que ya salió del local (enviado) o se entregó no se borra: ya es una venta hecha.
    if ([S.SENT, S.DELIVERED].includes(order.status)) {
      throw new AppError(`El pedido #${order.number} está ${order.statusLabel.toLowerCase()}: no se puede borrar`);
    }
    const statusBefore = order.statusLabel;
    const deleted = await this.orders.update(id, {
      deletedAt: new Date(), deletedBy: String(by).trim() || null, deleteReason: String(reason).trim() || null,
    });
    const parts = [
      `Estaba: ${statusBefore.toLowerCase()}`,
      describeItems(order),
      `Total ${formatPrice(order.total)} · cobrado: ${describePayments(order)}`,
      deleted.deleteReason && `Motivo: ${deleted.deleteReason}`,
      extra,
    ].filter(Boolean);
    await this.#log('pedido.borrado', deleted, {
      detail: parts.join(' · '), by: deleted.deletedBy,
      amount: order.status === S.DELIVERED ? -order.paidTotal : null,
    });
    return deleted;
  }

  async #logged(action, order, opts) {
    await this.#log(action, order, opts);
    return order;
  }

  /**
   * Caja: pedidos entregados entre dos momentos (Date, según la hora de ENTREGA),
   * filtrables por método de pago y nombre del cliente. Devuelve los pedidos y los totales por método.
   */
  async cashReport({ from = null, to = null, paymentMethod, name } = {}) {
    const needle = fold(name);
    const all = await this.orders.findAll();
    const orders = all.filter((o) => o.status === S.DELIVERED && o.deliveredAt
      && (!from || new Date(o.deliveredAt) >= from)
      && (!to || new Date(o.deliveredAt) <= to)
      && (!paymentMethod || o.paidWith(paymentMethod) > 0)
      && (!needle || fold(o.customer.name).includes(needle)));

    // Un pedido con pago dividido suma cada parte en su método.
    const { CASH, TRANSFER } = this.config.paymentMethods;
    const sumOf = (method) => orders.reduce((acc, o) => acc + o.paidWith(method), 0);
    const countOf = (method) => orders.filter((o) => o.paidWith(method) > 0).length;
    const cash = sumOf(CASH);
    const transfer = sumOf(TRANSFER);
    // Con filtro de método, cada pedido cuenta solo la parte pagada con ese método.
    const counted = (o) => (paymentMethod ? o.paidWith(paymentMethod) : o.paidTotal);
    return {
      orders: orders
        .sort((a, b) => new Date(b.deliveredAt) - new Date(a.deliveredAt))
        .map((o) => Object.assign(Object.create(o), { counted: counted(o) })),
      totals: {
        cash, cashCount: countOf(CASH),
        transfer, transferCount: countOf(TRANSFER),
        total: paymentMethod ? sumOf(paymentMethod) : cash + transfer,
        // Suma de sobrantes (+) y restantes (−) de los pedidos: ya está incluida en lo cobrado.
        paymentDiff: Math.round(orders.reduce((acc, o) => acc + o.paymentDiff, 0) * 100) / 100,
        // Vueltos dados en efectivo: se recibió (cash + change) y se devolvió change.
        change: Math.round(orders.reduce((acc, o) => acc + o.change, 0) * 100) / 100,
        // De esos vueltos: cuánto se transfirió al cliente (queda el efectivo en caja) y cuánto fue propina.
        changeTransfer: Math.round(orders.reduce((acc, o) => acc + o.changeTransfer, 0) * 100) / 100,
        tips: Math.round(orders.reduce((acc, o) => acc + o.changeTip, 0) * 100) / 100,
        count: orders.length,
      },
    };
  }

  async #assertStatus(id, allowed, action) {
    const order = await this.getById(id);
    if (!allowed.includes(order.status)) {
      throw new AppError(`No se puede ${action} el pedido #${order.number}: está ${order.statusLabel.toLowerCase()}`);
    }
    return order;
  }
}
module.exports = OrderService;
module.exports.DISCOUNT_REASONS = DISCOUNT_REASONS;
module.exports.describeChange = describeChange;
