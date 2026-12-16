const { AppError, ValidationError } = require('../../utils/errors');
const { comandaPdf } = require('../../services/ticketPdf');

const pad = (n) => String(n).padStart(2, '0');
const toDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Comandas sueltas ("pedidos futuros"): solo para cocina, fuera de la caja. */
module.exports = ({ comandaService }) => {
  async function page(req, res, { values = null, errors = {} } = {}) {
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    const { pending, done } = await comandaService.list();
    res.status(Object.keys(errors).length ? 422 : 200).render('admin/comandas/index', {
      pending, done, errors, msg: req.query.msg || null, error: req.query.error || null,
      values: { customerName: '', phone: '', address: '', day: toDay(tomorrow), time: '19:00', itemsText: '', extras: '', notes: '', by: '', ...(values || {}) },
      today: toDay(new Date()),
    });
  }
  // Los errores vuelven a la lista con el mensaje, en vez de ir a una página de error.
  const act = (fn, text) => async (req, res) => {
    try {
      const comanda = await fn(req);
      res.redirect(`/comandas?msg=${encodeURIComponent(`Comanda C-${comanda.number} ${text}`)}`);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      res.redirect(`/comandas?error=${encodeURIComponent(err.message)}`);
    }
  };

  return {
    index: (req, res) => page(req, res),

    async create(req, res) {
      try {
        const comanda = await comandaService.create(req.body);
        // imprimir=…: admin.js manda la comanda a la impresora apenas carga la página.
        res.redirect(`/comandas?msg=${encodeURIComponent(`Comanda C-${comanda.number} creada: se manda a imprimir`)}&imprimir=suelta-${comanda.id}#comanda-${comanda.id}`);
      } catch (err) {
        if (!(err instanceof ValidationError)) throw err;
        await page(req, res, { values: req.body, errors: err.details });
      }
    },

    done: act((req) => comandaService.markDone(req.params.id, { done: req.body.done !== '0', by: req.body.by }), 'actualizada'),
    remove: act((req) => comandaService.remove(req.params.id, { by: req.body.by }), 'borrada'),

    /** PDF para la comandera. ?descargar=1 lo baja en vez de abrirlo. */
    async pdf(req, res) {
      const comanda = await comandaService.getById(req.params.id);
      const file = await comandaPdf(comanda);
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${req.query.descargar ? 'attachment' : 'inline'}; filename="comanda-C${comanda.number}.pdf"` });
      res.send(file);
    },
  };
};
