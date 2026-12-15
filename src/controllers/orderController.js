const { validateCheckout } = require('../validators/orderValidator');
const { ValidationError, AppError, NotFoundError } = require('../utils/errors');
const trackToken = require('../utils/trackToken');
const { parseOrderItems } = require('../validators/orderItemsValidator');
const { toEditorLines, postedEditorLines } = require('../utils/orderEditor');
const { parseMoney } = require('../utils/money');
const { buildSlots, slotsWith, resolveWhen, readWhen, whenValue } = require('../utils/schedule');

module.exports = ({ cartService, pricingService, orderService, catalogService, config }) => {
  // Solo puede modificar un pedido quien lo hizo (desde el mismo navegador/sesión).
  const owns = (req, order) => (req.session.myOrders || []).includes(order.id);

  async function renderEdit(req, res, order, { errors = {}, values = {}, lines } = {}) {
    const catalog = await catalogService.getEditorCatalog();
    res.status(Object.keys(errors).length ? 422 : 200).render('orders/edit', {
      order, catalog, errors, lines: lines ?? toEditorLines(order.lines),
      slots: slotsWith(buildSlots(config.schedule), order.wantedFor),
      when: values.when ? readWhen(values) : whenValue(order.wantedFor),
      values: { deliveryMethod: order.deliveryMethod, address: order.address || '', cashGiven: order.cashGiven || '', ...values },
    });
  }
  async function renderCheckout(req, res, { errors = {}, values = {} } = {}) {
    const cart = cartService.load(req.session);
    if (cart.isEmpty) return res.redirect('/carrito');
    const deliveryMethod = values.deliveryMethod || config.deliveryMethods.PICKUP;
    const pricing = await pricingService.price(cart, { deliveryMethod });
    // ¿Para cuándo? (lo eligió en el carrito). Si ya pasó, se avisa acá.
    let wantedFor = null;
    try { wantedFor = resolveWhen(req.session.when, config.schedule); } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      errors = { ...errors, schedule: err.details.schedule };
    }
    res.status(Object.keys(errors).length ? 422 : 200)
      .render('checkout/index', { pricing, errors, wantedFor, values: { deliveryMethod, ...values } });
  }

  return {
    checkout: (req, res) => renderCheckout(req, res),

    async create(req, res) {
      try {
        const data = validateCheckout(req.body, config);
        const wantedFor = resolveWhen(req.session.when, config.schedule);
        const order = await orderService.placeOrder(req.session, { ...data, wantedFor });
        delete req.session.when;
        req.session.myOrders = [...(req.session.myOrders || []), order.id].slice(-20);
        req.session.tracking = { id: order.id, number: order.number, at: Date.now() };
        res.redirect(`/pedidos/${order.id}?nuevo=1`);
      } catch (err) {
        if (err instanceof ValidationError) return renderCheckout(req, res, { errors: err.details, values: req.body });
        throw err;
      }
    },

    async show(req, res) {
      const order = await orderService.getById(req.params.id);
      // Link de seguimiento: solo se muestra a quien hizo el pedido (o entró por su link).
      const trackUrl = owns(req, order) ? `${req.protocol}://${req.get('host')}/seguimiento/${order.id}/${trackToken.sign(order.id, config.sessionSecret)}` : null;
      res.render('orders/show', {
        trackUrl,
        order, autoOpen: req.query.nuevo === '1' || req.query.modificado === '1', canEdit: owns(req, order) && order.isEditable,
        justEdited: req.query.modificado === '1', blocked: req.query.bloqueado === '1', justRescheduled: req.query.reprogramado === '1',
      });
    },

    // Entrar por el link de seguimiento (desde otro celular, otro navegador o después de cerrar la página).
    async track(req, res) {
      if (!trackToken.isValid(req.params.id, req.params.token, config.sessionSecret)) throw new NotFoundError('El link de seguimiento no es válido');
      const order = await orderService.getById(req.params.id);
      if (!owns(req, order)) req.session.myOrders = [...(req.session.myOrders || []), order.id].slice(-20);
      req.session.tracking = { id: order.id, number: order.number, at: Date.now() };
      res.redirect(`/pedidos/${order.id}`);
    },

    // El cliente modifica su pedido (agrega o quita productos, salsas, cubiertos…) mientras el local no lo aceptó.
    async editForm(req, res) {
      const order = await orderService.getById(req.params.id);
      if (!owns(req, order)) return res.redirect(`/pedidos/${order.id}`);
      if (!order.isEditable) return res.redirect(`/pedidos/${order.id}?bloqueado=1`);
      return renderEdit(req, res, order);
    },

    async update(req, res) {
      const order = await orderService.getById(req.params.id);
      if (!owns(req, order)) return res.redirect(`/pedidos/${order.id}`);
      // Si el local lo aceptó mientras lo editaba, ya no se puede: se le avisa en su pedido.
      if (!order.isEditable) return res.redirect(`/pedidos/${order.id}?bloqueado=1`);
      const D = config.deliveryMethods;
      const body = req.body;
      try {
        const deliveryMethod = Object.values(D).includes(body.deliveryMethod) ? body.deliveryMethod : order.deliveryMethod;
        const rawCash = String(body.cashGiven || '').trim();
        const cashGiven = order.paymentMethod === config.paymentMethods.CASH ? (rawCash ? parseMoney(rawCash) : null) : undefined;
        if (rawCash && cashGiven === null) throw new ValidationError({ cashGiven: 'Monto inválido' });
        // "Pagar el resto por transferencia": efectivo + transferencia (el efectivo es el resto del total).
        const transferPart = cashGiven !== undefined && body.transferPart ? parseMoney(body.transferPart) : 0;
        const payment = transferPart > 0 ? { mode: 'dividido', efectivo: null, transferencia: transferPart } : null;
        const items = parseOrderItems(body.items, await catalogService.getOptions());
        const wantedFor = resolveWhen(readWhen(body), config.schedule, { keep: order.wantedFor });
        await orderService.editOrder(order.id, { items, by: 'cliente', deliveryMethod, address: body.address, cashGiven, payment, wantedFor });
        res.redirect(`/pedidos/${order.id}?modificado=1`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        if (!(await orderService.getById(order.id)).isEditable) return res.redirect(`/pedidos/${order.id}?bloqueado=1`);
        const errors = err instanceof ValidationError ? err.details : { form: err.message };
        return renderEdit(req, res, await orderService.getById(order.id), { errors, values: body, lines: postedEditorLines(body.items, order.lines) });
      }
    },

    // Reprogramar (cliente): solo el día y el horario, mientras el local no lo aceptó.
    async rescheduleForm(req, res) {
      const order = await orderService.getById(req.params.id);
      if (!owns(req, order)) return res.redirect(`/pedidos/${order.id}`);
      if (!order.isEditable) return res.redirect(`/pedidos/${order.id}?bloqueado=1`);
      res.render('orders/reschedule', {
        order, errors: {}, slots: slotsWith(buildSlots(config.schedule), order.wantedFor), when: whenValue(order.wantedFor),
      });
    },

    async reschedule(req, res) {
      const order = await orderService.getById(req.params.id);
      if (!owns(req, order)) return res.redirect(`/pedidos/${order.id}`);
      if (!order.isEditable) return res.redirect(`/pedidos/${order.id}?bloqueado=1`);
      try {
        const wantedFor = resolveWhen(readWhen(req.body), config.schedule, { keep: order.wantedFor });
        await orderService.reschedule(order.id, { wantedFor, by: 'cliente' });
        res.redirect(`/pedidos/${order.id}?reprogramado=1`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        if (!(await orderService.getById(order.id)).isEditable) return res.redirect(`/pedidos/${order.id}?bloqueado=1`);
        res.status(422).render('orders/reschedule', {
          order, errors: err instanceof ValidationError ? err.details : { schedule: err.message },
          slots: slotsWith(buildSlots(config.schedule), order.wantedFor), when: readWhen(req.body),
        });
      }
    },

    // Para que la página del pedido se entere cuando el local lo acepta, rechaza o reprograma.
    // Todos los pedidos hechos desde este navegador, cada uno con su estado.
    async mine(req, res) {
      res.render('orders/mine', { version: res.locals.myOrdersVersion });
    },
    async mineStatus(req, res) {
      res.json({ version: res.locals.myOrdersVersion });
    },

    async status(req, res) {
      const order = await orderService.getById(req.params.id);
      res.json({ status: order.status, version: new Date(order.updatedAt).getTime() });
    },
  };
};
