const path = require('path');
const express = require('express');
// Versión de los archivos estáticos: cambia en cada arranque para que el navegador no use un JS/CSS viejo.
const ASSET_V = Date.now().toString(36);
const { Router } = require('express');
const h = require('../utils/asyncHandler');
const basicAuth = require('../middlewares/basicAuth');
const { AppError } = require('../utils/errors');
const { formatPrice, formatDateTime, formatTime, formatClock, toInputDateTime } = require('../utils/format');
const { STATUS_LABELS } = require('../models/Order');
const { whenLabel } = require('../utils/schedule');
const orderAdminCtrl = require('../controllers/admin/orderAdminController');
const cashAdminCtrl = require('../controllers/admin/cashAdminController');
const comandaAdminCtrl = require('../controllers/admin/comandaAdminController');

/**
 * Panel de administración. Es otra app Express (otro puerto) que comparte el mismo
 * container que la tienda: ve los mismos pedidos porque usa los mismos repositorios.
 */
function createAdminApp(container) {
  const app = express();
  const { config } = container;
  const orders = orderAdminCtrl(container);
  const cash = cashAdminCtrl(container);
  const comandas = comandaAdminCtrl(container);

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));

  app.use(basicAuth({ user: config.adminUser, password: config.adminPassword, realm: `${config.storeName} admin` }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use(express.urlencoded({ extended: true }));
  // Las páginas del panel nunca se guardan en caché: el celular siempre ve la versión actual (botones, popups).
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use((req, res, next) => {
    res.locals.currentPath = req.path;
    res.locals.assetV = ASSET_V;
    Object.assign(res.locals, {
      storeName: config.storeName, config, formatPrice, formatDateTime, formatTime, formatClock, toInputDateTime, STATUS_LABELS, whenLabel: (d) => whenLabel(d),
      // Diferencia de arqueo → clase y texto ("✓ Cuadra", "+$500 sobrante", "−$300 faltante").
      diffInfo: (d) => (d === null || d === undefined ? { cls: '', text: '—' }
        : d === 0 ? { cls: 'diff-ok', text: '✓ Cuadra' }
        : { cls: d > 0 ? 'diff-over' : 'diff-short', text: `${d > 0 ? '+' : '−'}${formatPrice(Math.abs(d))} ${d > 0 ? 'sobrante' : 'faltante'}` }),
    });
    next();
  });

  const router = Router();
  router.get('/', h(orders.index));
  router.get('/api/pedidos/estado', h(orders.status));
  router.get('/pedidos/nuevo', h(orders.newForm));
  router.post('/pedidos/nuevo', h(orders.create));
  router.get('/pedidos/:id/editar', h(orders.editForm));
  router.post('/pedidos/:id/editar', h(orders.update));
  router.post('/pedidos/:id/visto', h(orders.seen));
  router.get('/reservado', h(orders.audit));
  router.post('/pedidos/:id/aceptar', h(orders.accept));
  router.post('/pedidos/:id/descuento', h(orders.discount));
  router.post('/pedidos/:id/rechazar', h(orders.reject));
  router.post('/pedidos/:id/reprogramar', h(orders.reschedule));
  router.post('/pedidos/:id/listo', h(orders.ready));
  router.post('/pedidos/:id/enviado', h(orders.sent));
  router.post('/pedidos/:id/pagado', h(orders.paid));
  router.post('/pedidos/:id/entregado', h(orders.delivered));
  router.post('/pedidos/:id/pago', h(orders.payment));
  router.post('/pedidos/:id/eliminar', h(orders.remove));
  // Comandera: ticket y comanda de un pedido en PDF (para imprimir o descargar) y adelanto de la comanda a cocina.
  router.get('/pedidos/:id/ticket.pdf', h(orders.pdf));
  router.post('/pedidos/:id/cocina', h(orders.kitchen));
  // Comandas sueltas (pedidos futuros): solo para cocina, fuera de la caja.
  router.get('/comandas', h(comandas.index));
  router.post('/comandas', h(comandas.create));
  router.get('/comandas/:id/comanda.pdf', h(comandas.pdf));
  router.post('/comandas/:id/hecha', h(comandas.done));
  router.post('/comandas/:id/eliminar', h(comandas.remove));
  router.get('/caja', h(cash.current));
  router.post('/caja/abrir', h(cash.open));
  router.post('/caja/:id/cerrar', h(cash.close));
  router.post('/caja/:id/eliminar', h(cash.removeSession));
  router.get('/caja/registro', h(cash.history));
  router.get('/caja/registro/:id', h(cash.detail));
  router.get('/caja/ventas', h(cash.movements));
  router.get('/caja/movimientos', (req, res) => res.redirect(301, `/caja/ventas${req.url.slice(req.path.length)}`));
  router.get('/caja/gastos', h(cash.expenses));
  router.post('/caja/gastos', h(cash.addExpense));
  router.get('/caja/movimientos-de-caja', h(cash.moves));
  router.post('/caja/movimientos-de-caja', h(cash.addMove));
  router.post('/caja/registros/:id/eliminar', h(cash.removeEntry));
  router.post('/caja/pedidos/:id/eliminar', h(cash.removeOrder));
  router.get('/caja/pedidos/:id/propina', h(cash.tipForm));
  router.post('/caja/pedidos/:id/vuelto', h(cash.settleChange));
  router.post('/caja/pedidos/:id/pago', h(cash.orderPayment));
  router.get('/propinas', h(cash.tips));
  router.get('/caja/propinas', (req, res) => res.redirect(301, `/propinas${req.url.slice(req.path.length)}`));
  router.get('/actividad', h(cash.activity));
  app.use(router);

  app.use((req, res) => res.status(404).render('admin/error', { status: 404, message: 'No encontrado' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err instanceof AppError ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).render('admin/error', { status, message: status === 500 ? 'Algo salió mal' : err.message });
  });
  return app;
}
module.exports = { createAdminApp };
