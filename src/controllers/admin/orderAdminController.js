const { orderPdf } = require('../../services/ticketPdf');
const { ORDER_STATUS: S } = require('../../models/Order');
const dates = require('../../utils/dateRange');
const { parseMoney } = require('../../utils/money');
const { AppError, ValidationError } = require('../../utils/errors');
const { parseOrderItems } = require('../../validators/orderItemsValidator');
const { toEditorLines, postedEditorLines } = require('../../utils/orderEditor');
const { ACTIONS } = require('../../services/ActivityService');
const { DISCOUNT_REASONS } = require('../../services/OrderService');
const { buildSlots, slotsWith, resolveWhen, whenValue, readWhen } = require('../../utils/schedule');

// Pestañas del panel, en el orden del circuito del pedido.
const TABS = [
  // Programados: todavía no llegó la hora de aceptarlos (horario − PROGRAMAR_HABILITAR_MIN).
  { key: 'programados', label: 'Programados', match: (o) => o.isWaitingSchedule },
  { key: 'pendientes', label: 'Para aceptar', match: (o) => [S.PENDING, S.RESCHEDULED].includes(o.status) && !o.isWaitingSchedule },
  { key: 'activos', label: 'Activos', match: (o) => o.status === S.CONFIRMED },
  { key: 'listos', label: 'Listos para entregar', match: (o) => o.status === S.READY },
  { key: 'enviados', label: 'Enviados', match: (o) => o.status === S.SENT },
  { key: 'entregados', label: 'Entregados', match: (o) => o.status === S.DELIVERED },
  { key: 'todos', label: 'Todos', match: () => true },
];
const findTab = (key) => TABS.find((t) => t.key === key) || TABS.find((t) => t.key === 'pendientes');

// Canal: mostrador (retira en el local), delivery (se envía) o todos.
const CHANNELS = [
  { key: 'todos', label: 'Todos', icon: '📋', match: () => true },
  { key: 'mostrador', label: 'Mostrador', icon: '🏪', match: (o) => o.deliveryMethod === 'retiro' },
  { key: 'delivery', label: 'Delivery', icon: '🛵', match: (o) => o.deliveryMethod === 'delivery' },
];
const findChannel = (key) => CHANNELS.find((c) => c.key === key) || CHANNELS[0];
const listQuery = (req) => `filtro=${findTab(req.query.filtro).key}&canal=${findChannel(req.query.canal).key}`;

module.exports = ({ orderService, cashService, catalogService, activityService, config }) => {
  const D = config.deliveryMethods;
  const P = config.paymentMethods;
  const back = (req, res, msg, id = req.params.id) => {
    res.redirect(`/?${listQuery(req)}&msg=${encodeURIComponent(msg)}#pedido-${id}`);
  };

  // Datos del cliente para un pedido cargado en el local. En mostrador el nombre y el teléfono son opcionales.
  const readCustomer = (body, deliveryMethod, errors) => {
    const isDelivery = deliveryMethod === D.DELIVERY;
    const name = String(body.name || '').trim().slice(0, 80);
    const phone = String(body.phone || '').trim().slice(0, 20);
    const address = String(body.address || '').trim().slice(0, 160);
    if (isDelivery && name.length < 2) errors.name = 'Ingresá el nombre del cliente';
    if ((isDelivery || phone) && !/^[0-9+\s-]{6,20}$/.test(phone)) errors.phone = 'Teléfono inválido';
    if (isDelivery && address.length < 5) errors.address = 'Ingresá la dirección de entrega';
    return { customer: { name: name || 'Cliente mostrador', phone }, address: isDelivery ? address : null };
  };
  const readCashGiven = (body, errors) => {
    const raw = String(body.cashGiven || '').trim();
    if (!raw) return null;
    const n = parseMoney(raw);
    if (n === null) errors.cashGiven = 'Monto inválido';
    return n;
  };
  // Forma de pago del formulario: efectivo, transferencia o dividido (monto en cada uno).
  const PAY_MODES = [P.CASH, P.TRANSFER, 'dividido'];
  const readPayment = (body, errors) => {
    const mode = PAY_MODES.includes(body.payMode) ? body.payMode : null;
    if (!mode) { errors.paymentMethod = 'Elegí cómo paga'; return null; }
    if (mode !== 'dividido') return { mode };
    const efectivo = parseMoney(body.payCash || '');
    const transferencia = parseMoney(body.payTransfer || '');
    if (!efectivo || !transferencia) errors.payments = 'Para dividir el pago completá cuánto paga en efectivo y cuánto por transferencia';
    return { mode, efectivo, transferencia };
  };
  // Horarios para programar desde el panel: los mismos días y horarios, sin anticipación mínima.
  const adminSlots = (current = null) => slotsWith(buildSlots({ ...config.schedule, leadMinutes: 0 }), current);
  const readWhenFor = (body, keep = null) => resolveWhen(readWhen(body), { ...config.schedule, leadMinutes: 0 }, { keep });
  const readDiscount = (body, errors) => {
    const kind = ['fijo', 'porcentaje'].includes(body.discountKind) ? body.discountKind : 'ninguno';
    if (kind === 'ninguno') return { kind };
    const value = kind === 'porcentaje' ? Number(String(body.discountValue || '').replace(',', '.').replace('%', '')) : parseMoney(body.discountValue || '');
    if (!value) errors.discount = 'Ingresá cuánto se descuenta';
    return { kind, value, reason: body.discountReason, note: body.discountNote, by: body.by };
  };
  const errorsOf = (err) => (err instanceof ValidationError ? err.details : { form: err.message });

  async function renderForm(req, res, { order = null, values = {}, errors = {}, lines }) {
    const catalog = await catalogService.getEditorCatalog({ internal: true });
    const channel = findChannel(req.query.canal);
    const deliveryMethod = values.deliveryMethod || order?.deliveryMethod || (channel.key === 'delivery' ? D.DELIVERY : D.PICKUP);
    const slots = adminSlots(order?.wantedFor);
    const when = values.when ? readWhen(values) : whenValue(order?.wantedFor);
    res.status(Object.keys(errors).length ? 422 : 200).render('admin/orders/form', {
      order, catalog, slots, when, discountReasons: DISCOUNT_REASONS, errors, lines: lines ?? toEditorLines(order?.lines), listQuery: listQuery(req),
      values: {
        name: order && order.customer.name !== 'Cliente mostrador' ? order.customer.name : '',
        phone: order?.customer.phone || '', address: order?.address || '',
        payMode: !order ? P.CASH : order.isSplitPayment ? 'dividido' : order.paymentMethod,
        payCash: order ? order.paidWith(P.CASH) || '' : '', payTransfer: order ? order.paidWith(P.TRANSFER) || '' : '',
        cashGiven: order?.cashGiven || '', accept: '1', discountKind: 'ninguno', ...values, deliveryMethod,
      },
    });
  }
  // follow: al pasar el pedido de etapa, la pantalla va a la pestaña donde quedó (Activos, Listos, Enviados…).
  // print: 'comanda' (al aceptar o adelantar a cocina) o 'ticket' (al pasar a listo) → al volver a la lista, admin.js lo manda a la impresora.
  const action = (fn, verb, { follow = false, print = null } = {}) => async (req, res) => {
    try {
      const order = await fn(req);
      const tab = follow ? TABS.find((t) => t.key !== 'todos' && t.match(order)) : null;
      const query = tab ? `filtro=${tab.key}&canal=${findChannel(req.query.canal).key}` : listQuery(req);
      res.redirect(`/?${query}&msg=${encodeURIComponent(`Pedido #${order.number} ${verb}`)}${print ? `&imprimir=${print}-${order.id}` : ''}#pedido-${order.id}`);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      const message = err instanceof ValidationError ? Object.values(err.details).join(' · ') : err.message;
      res.redirect(`/?${listQuery(req)}&error=${encodeURIComponent(message)}#pedido-${req.params.id}`);
    }
  };

  return {
    async index(req, res) {
      const tab = findTab(req.query.filtro);
      const channel = findChannel(req.query.canal);
      const everything = await orderService.listAll();
      const channelCounts = Object.fromEntries(CHANNELS.map((c) => [c.key, everything.filter((o) => tab.match(o) && c.match(o)).length]));
      const all = everything.filter(channel.match);
      const counts = Object.fromEntries(TABS.map((t) => [t.key, all.filter(t.match).length]));
      let orders = all.filter(tab.match);

      // Entregados: filtro por fecha de entrega (un día o un mes).
      let period = null;
      if (tab.key === 'entregados') {
        if (dates.isDay(req.query.dia)) period = { day: req.query.dia, label: dates.dayLabel(req.query.dia), range: dates.dayRange(req.query.dia) };
        else if (dates.isMonth(req.query.mes)) period = { month: req.query.mes, label: dates.monthLabel(req.query.mes), range: dates.monthRange(req.query.mes) };
        if (period) orders = orders.filter((o) => dates.inRange(o.deliveredAt, period.range));
        orders.sort((a, b) => new Date(b.deliveredAt) - new Date(a.deliveredAt));
      }
      const periodTotal = orders.reduce((acc, o) => acc + o.total, 0);

      // Para el popup de borrado: si descuenta de la caja abierta o si una caja cerrada lo bloquea.
      const sessions = await cashService.list();
      const impacts = Object.fromEntries(await Promise.all(orders.map(async (o) => [o.id, await cashService.orderCashImpact(o, sessions)])));

      res.render('admin/orders/index', {
        courierNames: (await cashService.tipsReport()).names, impacts, channels: CHANNELS, channel: channel.key, channelCounts,
        orders, tabs: TABS, filter: tab.key, counts, msg: req.query.msg || null, error: req.query.error || null,
        period, periodTotal, presets: dates.presets(), discountReasons: DISCOUNT_REASONS,
        // Reprogramar desde la tarjeta: una sola plantilla de días y horarios por página (se arma al abrirlo).
        reschedSlots: adminSlots(),
      });
    },

    // Usado por el panel para detectar pedidos nuevos o cambios sin recargar a ciegas.
    async status(req, res) {
      const all = await orderService.listAll();
      const pending = all.filter(findTab('pendientes').match).length;
      // Un programado que se habilita para aceptar también cuenta como cambio (pasa de Programados a Para aceptar).
      const now = Date.now();
      const version = all.reduce((acc, o) => {
        const unlocked = o.acceptFrom && new Date(o.acceptFrom).getTime() <= now ? new Date(o.acceptFrom).getTime() : 0;
        return Math.max(acc, new Date(o.updatedAt).getTime(), unlocked);
      }, 0);
      const modified = all.filter((o) => o.hasUnseenChange).map((o) => ({ id: o.id, number: o.number }));
      res.json({ total: all.length, pending, version, modified });
    },

    // Al aceptar sale sola la comanda (cocina) + el ticket.
    accept: action((req) => orderService.accept(req.params.id), 'aceptado: se imprime la comanda', { follow: true, print: 'comanda' }),
    // Adelanta la comanda a cocina sin aceptar el pedido (programados grandes): no cambia el estado ni toca la caja.
    kitchen: action((req) => orderService.sendToKitchen(req.params.id, { by: req.body.by }), 'adelantado a cocina: se imprime la comanda', { print: 'comanda' }),
    /** PDF para la comandera. ?solo=ticket|comanda (sin eso, comanda + ticket) · ?descargar=1 lo baja en vez de abrirlo. */
    async pdf(req, res) {
      const order = await orderService.getById(req.params.id);
      const only = ['ticket', 'comanda'].includes(req.query.solo) ? req.query.solo : null;
      const file = await orderPdf(order, config, { parts: only ? [only] : ['comanda', 'ticket'] });
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${req.query.descargar ? 'attachment' : 'inline'}; filename="pedido-${order.number}${only ? `-${only}` : ''}.pdf"` });
      res.send(file);
    },
    reject: action((req) => orderService.reject(req.params.id, req.body.reason || ''), 'rechazado'),
    // Reprogramar: nuevo día y horario (o "lo antes posible"). El contador se mueve con el horario.
    reschedule: action(async (req) => {
      const order = await orderService.getById(req.params.id);
      const wantedFor = readWhenFor(req.body, order.wantedFor);
      return orderService.reschedule(order.id, { wantedFor, by: 'local', staff: req.body.by, note: req.body.note || '' });
    }, 'reprogramado'),
    ready: action((req) => orderService.markReady(req.params.id), 'listo para entregar: se imprime el ticket', { follow: true, print: 'ticket' }),
    sent: action((req) => orderService.markSent(req.params.id), 'enviado', { follow: true }),
    paid: action((req) => orderService.markPaid(req.params.id, req.body.paid !== '0'), 'actualizado: marca de pago'),
    delivered: action((req) => orderService.markDelivered(req.params.id), 'entregado y sumado a caja', { follow: true }),
    // Pago: montos por método (permite dividir, p. ej. 15.000 en efectivo + 5.000 por transferencia).
    // Lo que se guarda acá es lo cobrado de verdad: el vuelto anotado deja de valer (salvo en un pedido ya
    // entregado, donde el vuelto ya se repartió y está en el arqueo).
    payment: action(async (req) => {
      const { CASH, TRANSFER } = config.paymentMethods;
      const current = await orderService.getById(req.params.id);
      return orderService.setPayments(req.params.id, {
        [CASH]: parseMoney(req.body.efectivo || '0'),
        [TRANSFER]: parseMoney(req.body.transferencia || '0'),
      }, current.status === S.DELIVERED ? {} : { cashGiven: null });
    }, 'actualizado: se guardó el pago'),

    // Borrar un pedido (cualquier estado). Si estaba en la caja abierta, se descuenta del arqueo.
    async remove(req, res) {
      try {
        const { order, session } = await cashService.deleteOrder(req.params.id, { reason: req.body.reason || '', by: req.body.by || '' });
        const msg = `Pedido #${order.number} borrado${session ? ` y descontado del arqueo de la caja #${session.number}` : ''}.`;
        res.redirect(`/?${listQuery(req)}&msg=${encodeURIComponent(msg)}`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        res.redirect(`/?${listQuery(req)}&error=${encodeURIComponent(err.message)}#pedido-${req.params.id}`);
      }
    },

    // --- Cargar un pedido desde el panel / modificar uno antes de aceptarlo ---
    newForm: (req, res) => renderForm(req, res, {}),

    async create(req, res) {
      const body = req.body;
      const deliveryMethod = Object.values(D).includes(body.deliveryMethod) ? body.deliveryMethod : D.PICKUP;
      try {
        const errors = {};
        const { customer, address } = readCustomer(body, deliveryMethod, errors);
        const payment = readPayment(body, errors);
        const cashGiven = payment && payment.mode !== P.TRANSFER ? readCashGiven(body, errors) : null;
        const discount = body.accept === '1' ? readDiscount(body, errors) : null;
        if (Object.keys(errors).length) throw new ValidationError(errors);
        const wantedFor = readWhenFor(body);
        const items = parseOrderItems(body.items, await catalogService.getOptions());
        const order = await orderService.createManual({
          wantedFor, discount,
          customer, deliveryMethod, address, paymentMethod: payment.mode === 'dividido' ? P.CASH : payment.mode, payment, cashGiven, items,
          accept: body.accept === '1', notes: body.notes, by: body.by,
        });
        const tab = order.status === S.CONFIRMED ? 'activos' : order.isWaitingSchedule ? 'programados' : 'pendientes';
        const canal = deliveryMethod === D.DELIVERY ? 'delivery' : 'mostrador';
        // Cargado ya aceptado: sale la comanda + el ticket, igual que al aceptar uno de la web.
        const print = order.status === S.CONFIRMED ? `&imprimir=comanda-${order.id}` : '';
        res.redirect(`/?filtro=${tab}&canal=${canal}&msg=${encodeURIComponent(`Pedido #${order.number} cargado (${order.statusLabel.toLowerCase()})`)}${print}#pedido-${order.id}`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        await renderForm(req, res, { values: { ...body, deliveryMethod }, errors: errorsOf(err), lines: postedEditorLines(body.items) });
      }
    },

    async editForm(req, res) {
      const order = await orderService.getById(req.params.id);
      if (!order.isEditableByLocal) return back(req, res, `El pedido #${order.number} ya está ${order.statusLabel.toLowerCase()}: solo se modifica hasta que está en Activos`);
      return renderForm(req, res, { order });
    },

    async update(req, res) {
      const order = await orderService.getById(req.params.id);
      const body = req.body;
      const deliveryMethod = Object.values(D).includes(body.deliveryMethod) ? body.deliveryMethod : order.deliveryMethod;
      try {
        const errors = {};
        const { customer, address } = readCustomer(body, deliveryMethod, errors);
        // Solo se toca el cobro si se cambió algo en la sección Pago (si no, se ajusta solo al nuevo total).
        const payment = body.payTouched === '1' ? readPayment(body, errors) : null;
        const mode = payment ? payment.mode : order.isSplitPayment ? 'dividido' : order.paymentMethod;
        const cashGiven = mode !== P.TRANSFER ? readCashGiven(body, errors) : null;
        if (Object.keys(errors).length) throw new ValidationError(errors);
        // El horario se cambia mientras no está aceptado (el selector solo aparece en ese caso).
        const wantedFor = order.isEditable && body.when ? readWhenFor(body, order.wantedFor) : undefined;
        const items = parseOrderItems(body.items, await catalogService.getOptions());
        const updated = await orderService.editOrder(order.id, {
          items, by: 'local', staff: body.by, customer, deliveryMethod, address, cashGiven, payment, wantedFor,
        });
        // Si lo había cambiado el cliente, al guardarlo el local ya lo vio.
        if (updated.hasUnseenChange) await orderService.markChangeSeen(order.id);
        back(req, res, `Pedido #${updated.number} modificado · total ${res.locals.formatPrice(updated.total)}`, order.id);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        await renderForm(req, res, { order, values: { ...body, deliveryMethod }, errors: errorsOf(err), lines: postedEditorLines(body.items, order.lines) });
      }
    },

    seen: action((req) => orderService.markChangeSeen(req.params.id), '· modificación vista'),

    // Descuento (solo Activos): fijo o porcentaje, con motivo. Queda en el historial reservado.
    async discount(req, res) {
      try {
        const errors = {};
        const d = readDiscount(req.body, errors);
        if (Object.keys(errors).length) throw new ValidationError(errors);
        const order = await orderService.applyDiscount(req.params.id, d);
        const text = order.discount ? `descuento de ${res.locals.formatPrice(order.discount.amount)} aplicado` : 'sin descuento';
        back(req, res, `Pedido #${order.number}: ${text} · total ${res.locals.formatPrice(order.total)}`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        const message = err instanceof ValidationError ? Object.values(err.details).join(' · ') : err.message;
        res.redirect(`/?${listQuery(req)}&error=${encodeURIComponent(message)}#pedido-${req.params.id}`);
      }
    },

    // Historial reservado: borrados, cambios de método/monto de pago, pagos divididos y cambios de valor.
    // No está en el menú: se abre tocando 3 veces el logo.
    async audit(req, res) {
      const filters = {
        day: dates.isDay(req.query.dia) ? req.query.dia : '',
        q: (req.query.q || '').toString().slice(0, 80),
      };
      const events = await activityService.list({ ...filters, hidden: true });
      res.render('admin/audit', { events, filters, presets: dates.presets(), ACTIONS });
    },
  };
};
