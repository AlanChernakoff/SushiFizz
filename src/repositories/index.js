const fs = require('fs');
const path = require('path');
const seed = require('../data/seed');

// Convención: src/public/img/products/<id>.jpg se usa solo si existe. Un imageUrl explícito en el seed tiene prioridad.
const IMG_DIR = path.join(__dirname, '..', 'public', 'img', 'products');
const withImage = (item) => (item.imageUrl || !fs.existsSync(path.join(IMG_DIR, `${item.id}.jpg`))
  ? item
  : { ...item, imageUrl: `/img/products/${item.id}.jpg` });
const ProductRepository = require('./memory/ProductRepository');
const PromotionRepository = require('./memory/PromotionRepository');
const CategoryRepository = require('./memory/CategoryRepository');
const OptionRepository = require('./memory/OptionRepository');
const OrderRepository = require('./memory/OrderRepository');
const CashSessionRepository = require('./memory/CashSessionRepository');
const CashEntryRepository = require('./memory/CashEntryRepository');
const ActivityRepository = require('./memory/ActivityRepository');
const ComandaRepository = require('./memory/ComandaRepository');

// ÚNICO punto donde se decide qué persistencia se usa.
// Los datos del día a día (pedidos, cajas, movimientos, actividad) se persisten aparte: ver store.js (MongoDB o JSON).
function createRepositories() {
  return {
    products: new ProductRepository(seed.products.map(withImage)),
    promotions: new PromotionRepository(seed.promotions.map(withImage)),
    categories: new CategoryRepository(seed.categories),
    options: new OptionRepository({ ...seed.options, tags: seed.tags }),
    orders: new OrderRepository(),
    cashSessions: new CashSessionRepository(),
    cashEntries: new CashEntryRepository(),
    activity: new ActivityRepository(),
    comandas: new ComandaRepository(),
  };
}
module.exports = { createRepositories };
