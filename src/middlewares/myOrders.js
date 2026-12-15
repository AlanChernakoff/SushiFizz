const { ORDER_STATUS } = require('../models/Order');

const FINAL = [ORDER_STATUS.DELIVERED, ORDER_STATUS.REJECTED, ORDER_STATUS.CANCELLED];
const DAY = 24 * 3600e3;

/**
 * Pedidos hechos desde este navegador (req.session.myOrders), para mostrarlos todos con su estado:
 * los que siguen en curso y los terminados en las últimas 24 h. El más nuevo primero.
 * Queda en res.locals.myOrders (todas las vistas) y res.locals.myOrdersVersion (para recargar al cambiar un estado).
 */
module.exports = ({ orderService }) => async (req, res, next) => {
  try {
    const ids = req.session?.myOrders || [];
    const found = await Promise.all(ids.map((id) => orderService.getById(id).catch(() => null))); // borrados: se saltean
    const list = found
      .filter((o) => o && (!FINAL.includes(o.status) || Date.now() - new Date(o.createdAt).getTime() < DAY))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.locals.myOrders = list;
    res.locals.myOrdersVersion = `${list.length}:${Math.max(0, ...list.map((o) => new Date(o.updatedAt).getTime()))}`;
    next();
  } catch (err) { next(err); }
};
