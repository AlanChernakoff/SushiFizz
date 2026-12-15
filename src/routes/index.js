const fs = require('fs');
const path = require('path');
const { Router } = require('express');
const h = require('../utils/asyncHandler');
const catalogCtrl = require('../controllers/catalogController');
const cartCtrl = require('../controllers/cartController');
const orderCtrl = require('../controllers/orderController');
const catalogApiCtrl = require('../controllers/api/catalogApiController');

module.exports = (container) => {
  const router = Router();
  const catalog = catalogCtrl(container);
  const cart = cartCtrl(container);
  const orders = orderCtrl(container);
  const api = catalogApiCtrl(container);

  // Catálogo
  router.get('/', h(catalog.index));
  router.get('/:type(productos|promociones)/:id', h(catalog.show));

  // Carrito
  router.get('/carrito', h(cart.show));
  router.post('/carrito/items', h(cart.add));
  router.post('/carrito/items/:lineId/cantidad', h(cart.updateQuantity));
  router.post('/carrito/items/:lineId/eliminar', h(cart.remove));
  router.post('/carrito/horario', h(cart.setWhen));

  // Checkout y pedidos
  router.get('/checkout', h(orders.checkout));
  router.post('/pedidos', h(orders.create));
  router.get('/mis-pedidos', h(orders.mine));
  router.get('/mis-pedidos/estado', h(orders.mineStatus));
  router.get('/pedidos/:id', h(orders.show));
  router.get('/seguimiento/:id/:token', h(orders.track));
  router.get('/pedidos/:id/reprogramar', h(orders.rescheduleForm));
  router.post('/pedidos/:id/reprogramar', h(orders.reschedule));
  router.get('/pedidos/:id/estado', h(orders.status));
  router.get('/pedidos/:id/modificar', h(orders.editForm));
  router.post('/pedidos/:id/modificar', h(orders.update));

  // Créditos de fotos (las licencias CC BY / CC BY-SA exigen atribución)
  router.get('/creditos', (req, res) => {
    const file = path.join(__dirname, '..', 'public', 'img', 'products', 'credits.json');
    const credits = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    res.render('credits', { credits });
  });

  // API JSON versionada
  router.get('/api/v1/catalogo', h(api.index));
  router.get('/api/v1/opciones', h(api.options));

  return router;
};
