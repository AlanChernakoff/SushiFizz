const config = require('./config');
const { createRepositories } = require('./repositories');
const CatalogService = require('./services/CatalogService');
const PricingService = require('./services/PricingService');
const CartService = require('./services/CartService');
const OrderService = require('./services/OrderService');
const CashService = require('./services/CashService');
const { ActivityService } = require('./services/ActivityService');
const ComandaService = require('./services/ComandaService');

/**
 * Inyección de dependencias manual: se arma todo el grafo en un solo lugar.
 * Facilita testear (pasás repos falsos) y reemplazar piezas.
 */
function createContainer(overrides = {}) {
  const repos = { ...createRepositories(), ...overrides };
  const catalogService = new CatalogService(repos);
  const pricingService = new PricingService({ catalogService, config });
  const cartService = new CartService({ catalogService });
  const activityService = new ActivityService({ activity: repos.activity });
  const orderService = new OrderService({ orders: repos.orders, pricingService, cartService, catalogService, activityService, config });
  const cashService = new CashService({ cashSessions: repos.cashSessions, cashEntries: repos.cashEntries, orderService, activityService, config });
  const comandaService = new ComandaService({ comandas: repos.comandas, activityService });
  return { config, repos, catalogService, pricingService, cartService, orderService, cashService, activityService, comandaService };
}
module.exports = { createContainer };
