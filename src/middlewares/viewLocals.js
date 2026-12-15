const { formatPrice, formatDateTime, formatTime, formatClock } = require('../utils/format');
const Cart = require('../models/Cart');
const { whenLabel } = require('../utils/schedule');
// Versión de los archivos estáticos: cambia en cada arranque para que el navegador no use un JS/CSS viejo.
const ASSET_V = Date.now().toString(36);

// Variables disponibles en todas las vistas.
module.exports = (config) => (req, res, next) => {
  res.locals.storeName = config.storeName;
  res.locals.formatPrice = formatPrice;
  res.locals.formatDateTime = formatDateTime;
  res.locals.formatTime = formatTime;
  res.locals.formatClock = formatClock;
  res.locals.whenLabel = (d) => whenLabel(d);
  res.locals.cartCount = new Cart(req.session.cart).count;
  res.locals.currentPath = req.path;
  res.locals.assetV = ASSET_V;
  // Último pedido hecho en este navegador (24 h): acceso directo a su seguimiento en la barra de arriba.
  const t = req.session.tracking;
  res.locals.tracking = t && Date.now() - t.at < 24 * 3600e3 ? t : null;
  res.locals.config = config;
  res.locals.flash = req.session.flash;
  delete req.session.flash;
  next();
};
