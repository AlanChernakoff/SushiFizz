const dates = require('../../utils/dateRange');
const { parseMoney } = require('../../utils/money');
const { AppError } = require('../../utils/errors');
const { formatPrice } = require('../../utils/format');
const { ACTIONS } = require('../../services/ActivityService');

module.exports = ({ cashService, orderService, activityService, config }) => {
  // Adónde volver después de cargar un vuelto/propina: el arqueo (/caja…) o la lista de pedidos (/?filtro=…).
  const safeBack = (b) => (/^\/(caja(\/registro\/[\w-]+)?|\?filtro=\w+&canal=\w+)$/.test(b || '') ? b : '/caja');

  // Los errores de formulario vuelven a la pantalla con el mensaje, en vez de ir a una página de error.
  const form = (fn, backTo) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      const msg = err.details ? Object.values(err.details).join(' · ') : err.message;
      res.redirect(`${backTo}?error=${encodeURIComponent(msg)}`);
    }
  };
  const messages = (req) => ({ msg: req.query.msg || null, error: req.query.error || null });

  const { ENTRY_KINDS: K } = require('../../models/CashEntry');
  // Gastos y movimientos de caja comparten lógica; cambia qué tipos muestran y a dónde vuelven.
  const ENTRY_PAGES = {
    gastos: { kinds: [K.EXPENSE], view: 'admin/cash/expenses', tab: 'gastos', path: '/caja/gastos' },
    'movimientos-caja': { kinds: [K.IN, K.OUT], view: 'admin/cash/moves', tab: 'movimientos-caja', path: '/caja/movimientos-de-caja' },
  };
  const entryList = (page) => async (req, res) => {
    const { CASH, TRANSFER } = config.paymentMethods;
    const filters = {
      day: dates.isDay(req.query.dia) ? req.query.dia : '',
      method: [CASH, TRANSFER].includes(req.query.metodo) ? req.query.metodo : '',
    };
    const { entries, totals } = await cashService.listEntries({ kinds: page.kinds, ...filters });
    const session = await cashService.current();
    res.render(page.view, { entries, totals, filters, session, presets: dates.presets(), tab: page.tab, ...messages(req) });
  };
  const entryAdd = (page, kindFrom) => form(async (req, res) => {
    const e = await cashService.addEntry({
      kind: kindFrom(req), method: req.body.method, amount: parseMoney(req.body.amount),
      description: req.body.description, category: req.body.category, createdBy: req.body.createdBy,
    });
    const label = e.kind === K.EXPENSE ? 'Gasto' : e.kind === K.IN ? 'Ingreso' : 'Egreso';
    res.redirect(`${page.path}?msg=${encodeURIComponent(`${label} registrado en la caja #${e.sessionNumber}`)}`);
  }, page.path);

  return {
    expenses: entryList(ENTRY_PAGES.gastos),
    addExpense: entryAdd(ENTRY_PAGES.gastos, () => K.EXPENSE),
    moves: entryList(ENTRY_PAGES['movimientos-caja']),
    addMove: entryAdd(ENTRY_PAGES['movimientos-caja'], (req) => (req.body.kind === K.IN ? K.IN : req.body.kind === K.OUT ? K.OUT : '')),
    removeEntry: async (req, res) => {
      const back = req.body.back === '/caja/gastos' ? '/caja/gastos' : '/caja/movimientos-de-caja';
      try {
        await cashService.removeEntry(req.params.id);
        res.redirect(`${back}?msg=${encodeURIComponent('Registro eliminado')}`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        res.redirect(`${back}?error=${encodeURIComponent(err.message)}`);
      }
    },

    // Borrar un pedido desde el arqueo de la caja abierta: deja de sumar en el arqueo.
    removeOrder: form(async (req, res) => {
      const { order, session } = await cashService.deleteOrder(req.params.id, { reason: req.body.reason || '', by: req.body.by || '' });
      const msg = session
        ? `Pedido #${order.number} borrado: se descontó ${formatPrice(order.paidTotal)} del arqueo de la caja #${session.number}`
        : `Pedido #${order.number} borrado`;
      res.redirect(`/caja?msg=${encodeURIComponent(msg)}`);
    }, '/caja'),

    // Vuelto de un pedido de la caja abierta: devuelto en efectivo, transferido o propina al repartidor.
    async settleChange(req, res) {
      // Vuelve a donde se tocó: el arqueo (/caja…) o la lista de pedidos (/?filtro=…).
      const back = safeBack(req.body.back);
      const join = back.includes('?') ? '&' : '?';
      const anchor = back.startsWith('/caja') ? 'vuelto' : 'pedido';
      try {
        const o = await cashService.settleChange(req.params.id, {
          // Un monto negativo ("-500") se rechaza, no se lee como 500.
          mode: req.body.mode, tip: /^\s*-/.test(String(req.body.tip || '')) ? -1 : parseMoney(req.body.tip),
          // Con propina (delivery) el resto del vuelto siempre se le transfiere al cliente.
          rest: req.body.mode === 'propina' ? 'transferencia' : req.body.rest, courier: req.body.courier || '', by: req.body.by || '',
        });
        const { describeChange } = require('../../services/OrderService');
        res.redirect(`${back}${join}msg=${encodeURIComponent(`Pedido #${o.number}: vuelto ${describeChange(o)}`)}#${anchor}-${o.id}`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        const msg = err.details ? Object.values(err.details).join(' · ') : err.message;
        res.redirect(`${back}${join}error=${encodeURIComponent(msg)}`);
      }
    },

    // Cambiar el pago de un pedido desde el arqueo (efectivo, transferencia o las dos cosas).
    async orderPayment(req, res) {
      const back = safeBack(req.body.back);
      const join = back.includes('?') ? '&' : '?';
      try {
        const { CASH, TRANSFER } = config.paymentMethods;
        const o = await orderService.setPayments(req.params.id, {
          [CASH]: parseMoney(req.body.efectivo || '0'),
          [TRANSFER]: parseMoney(req.body.transferencia || '0'),
        });
        res.redirect(`${back}${join}msg=${encodeURIComponent(`Pedido #${o.number}: se guardó el pago`)}#fila-${o.id}`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        const msg = err.details ? Object.values(err.details).join(' · ') : err.message;
        res.redirect(`${back}${join}error=${encodeURIComponent(msg)}`);
      }
    },

    // Formulario de propina de un pedido (el mismo del popup). Se usa solo si el popup no pudo abrirse.
    async tipForm(req, res) {
      const order = await orderService.getById(req.params.id);
      const back = safeBack(req.query.back);
      if (order.deliveryMethod !== 'delivery') return res.redirect(`${back}${back.includes('?') ? '&' : '?'}error=${encodeURIComponent(`El pedido #${order.number} es de mostrador: no lleva propina de repartidor`)}`);
      if (order.status !== 'enviado') return res.redirect(`${back}${back.includes('?') ? '&' : '?'}error=${encodeURIComponent(`El pedido #${order.number} está ${order.statusLabel.toLowerCase()}: la propina solo se carga cuando está enviado`)}`);
      if (!(order.change > 0)) return res.redirect(`${back}${back.includes('?') ? '&' : '?'}error=${encodeURIComponent(`El pedido #${order.number} no tiene vuelto`)}`);
      const tips = await cashService.tipsReport();
      res.render('admin/tipForm', { o: order, back, courierNames: tips.names });
    },

    // Propinas de los repartidores, día por día.
    async tips(req, res) {
      // Resumen del turno ACTUAL: lo que hay que pagarle a cada repartidor, con las direcciones.
      const { pending, names } = await cashService.tipsReport();
      res.render('admin/tips', { pending, names, ...messages(req) });
    },

    // Registro de actividad: todo lo que pasó con pedidos y caja, con fecha y hora.
    async activity(req, res) {
      const filters = {
        day: dates.isDay(req.query.dia) ? req.query.dia : '',
        area: ['pedidos', 'caja'].includes(req.query.area) ? req.query.area : '',
        q: (req.query.q || '').toString().slice(0, 80),
      };
      const events = await activityService.list(filters);
      res.render('admin/activity', { events, filters, presets: dates.presets(), ACTIONS });
    },

    // Turno actual: abrir caja, o ver el arqueo en vivo y cerrarla.
    async current(req, res) {
      const session = await cashService.current();
      const summary = session ? await cashService.summary(session, { tipsDetail: true }) : null;
      const [last] = (await cashService.list()).filter((s) => !s.isOpen);
      const uncounted = session ? [] : await cashService.uncounted();
      const tips = session ? await cashService.tipsReport() : null;
      res.render('admin/cash/current', { session, summary, last, uncounted, courierNames: tips ? tips.names : [], pendingTips: tips ? tips.pending : null, tab: 'turno', ...messages(req) });
    },

    open: form(async (req, res) => {
      const s = await cashService.open({
        openTime: req.body.openTime || '',
        openingCash: parseMoney(req.body.openingCash),
        openingTransfer: parseMoney(req.body.openingTransfer),
        openedBy: req.body.openedBy || '',
        note: req.body.note || '',
      });
      res.redirect(`/caja?msg=${encodeURIComponent(`Caja #${s.number} abierta`)}`);
    }, '/caja'),

    close: form(async (req, res) => {
      const s = await cashService.close(req.params.id, {
        closeTime: req.body.closeTime || '',
        countedCash: parseMoney(req.body.countedCash),
        countedTransfer: parseMoney(req.body.countedTransfer, { negative: true }),
        closedBy: req.body.closedBy || '',
        note: req.body.note || '',
      });
      res.redirect(`/caja/registro?cerrada=${s.id}&msg=${encodeURIComponent(`Caja #${s.number} cerrada. Arqueo guardado.`)}`);
    }, '/caja'),

    // Borrar un arqueo (abierto o cerrado): sus pedidos y movimientos quedan libres para otra caja.
    async removeSession(req, res) {
      try {
        const { session, summary } = await cashService.deleteSession(req.params.id, { reason: req.body.reason || '', by: req.body.by || '' });
        const msg = `Arqueo de la caja #${session.number} borrado (${summary.count} pedidos quedan sin caja). Podés abrir otra caja con el horario que corresponda.`;
        res.redirect(`/caja/registro?msg=${encodeURIComponent(msg)}`);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        res.redirect(`/caja/registro?error=${encodeURIComponent(err.message)}`);
      }
    },

    // Registro de todas las cajas con su arqueo.
    async history(req, res) {
      const sessions = await cashService.list();
      const rows = await Promise.all(sessions.map((s) => cashService.summary(s)));
      // Recién cerrada: se muestra su arqueo completo arriba y se resalta en la tabla.
      const justClosed = rows.find((r) => r.session.id === req.query.cerrada && !r.session.isOpen) || null;
      if (justClosed) justClosed.tipsDetail = await cashService.tipsOfSession(justClosed.session);
      res.render('admin/cash/history', { rows, justClosed, tab: 'registro', ...messages(req) });
    },

    async detail(req, res) {
      const session = await cashService.getById(req.params.id);
      const summary = await cashService.summary(session, { tipsDetail: true });
      const courierNames = session.isOpen ? (await cashService.tipsReport()).names : [];
      res.render('admin/cash/session', { summary, courierNames, tab: 'registro', ...messages(req) });
    },

    // Ventas: pedidos entregados con filtros (por fecha de entrega).
    async movements(req, res) {
      const { CASH, TRANSFER } = config.paymentMethods;
      const day = dates.isDay(req.query.dia) ? req.query.dia : '';
      const filters = {
        day,
        from: day || (dates.isDay(req.query.desde) ? req.query.desde : ''),
        to: day || (dates.isDay(req.query.hasta) ? req.query.hasta : ''),
        paymentMethod: [CASH, TRANSFER].includes(req.query.metodo) ? req.query.metodo : '',
        name: (req.query.nombre || '').toString().slice(0, 80),
      };
      const report = await orderService.cashReport({
        from: filters.from ? dates.dayRange(filters.from).from : null,
        to: filters.to ? dates.dayRange(filters.to).to : null,
        paymentMethod: filters.paymentMethod,
        name: filters.name,
      });
      res.render('admin/cash/sales', { ...report, filters, presets: dates.presets(), tab: 'ventas' });
    },
  };
};
