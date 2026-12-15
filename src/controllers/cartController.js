const { validateAddToCart } = require('../validators/cartValidator');
const { buildSlots, resolveWhen, readWhen, whenLabel } = require('../utils/schedule');
const { ValidationError } = require('../utils/errors');

module.exports = ({ cartService, pricingService, catalogService, config }) => ({
  async show(req, res) {
    const cart = cartService.load(req.session);
    const pricing = await pricingService.price(cart);
    // Si lo que había elegido ya pasó, vuelve a "para ahora".
    let when = req.session.when || { mode: 'now' };
    try { resolveWhen(when, config.schedule); } catch { when = { mode: 'now' }; req.session.when = when; }
    res.render('cart/index', { pricing, slots: buildSlots(config.schedule), when });
  },

  // "Para ahora" o programado (día y horario). Se guarda al tocar; el checkout lo vuelve a validar.
  async setWhen(req, res) {
    const when = readWhen(req.body);
    const wantsJson = (req.get('accept') || '').includes('application/json');
    try {
      const at = resolveWhen(when, config.schedule);
      req.session.when = when;
      if (wantsJson) return res.json({ ok: true, label: whenLabel(at) });
      return res.redirect('/carrito');
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      if (wantsJson) return res.status(422).json({ ok: false, error: err.details.schedule });
      req.session.flash = err.details.schedule;
      return res.redirect('/carrito');
    }
  },

  async add(req, res) {
    const input = await validateAddToCart(req.body, await catalogService.getOptions());
    await cartService.addItem(req.session, input);
    req.session.flash = 'Agregado al carrito';
    res.redirect('/carrito');
  },

  async updateQuantity(req, res) {
    await cartService.updateQuantity(req.session, req.params.lineId, Number.parseInt(req.body.quantity, 10) || 0);
    res.redirect('/carrito');
  },

  async remove(req, res) {
    cartService.removeItem(req.session, req.params.lineId);
    res.redirect('/carrito');
  },
});
