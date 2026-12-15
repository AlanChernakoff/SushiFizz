const { AppError, NotFoundError } = require('../utils/errors');
const Product = require('../models/Product');

// Ítems internos: solo se cargan desde el panel, no aparecen en la web.
// "Bagel suelto" ($ 0) se usa como código para pedirle a cocina.
const INTERNAL_ITEMS = new Map([
  ['bagel-suelto', new Product({ id: 'bagel-suelto', categoryId: null, name: 'Bagel suelto', description: 'Pedido a cocina', price: 0, extras: false })],
].map(([id, p]) => [id, Object.assign(p, { internal: true })]));

class CatalogService {
  constructor({ products, promotions, categories, options }) {
    Object.assign(this, { products, promotions, categories, options });
  }

  async getCatalog({ categoryId, tag } = {}) {
    const [categories, allProducts, promotions, tags] = await Promise.all([
      this.categories.findAll(),
      this.products.findAll({ categoryId }),
      this.promotions.findActive(),
      this.options.getTags(),
    ]);
    const products = tag ? allProducts.filter((p) => p.tags.includes(tag)) : allProducts;
    return { categories, products, promotions, tags };
  }

  /** Devuelve un producto o promoción comprable, sin importar su tipo. */
  async getSellableItem(itemType, itemId) {
    const item = itemType === 'promotion'
      ? await this.promotions.findById(itemId)
      : INTERNAL_ITEMS.get(itemId) || await this.products.findById(itemId);
    if (!item) throw new NotFoundError('El producto no existe');
    return item;
  }

  /** Producto + variante, sin exigir que se pueda comprar ahora (para re-calcular líneas ya pedidas). */
  async getItemVariant(itemType, itemId, variantId) {
    const item = await this.getSellableItem(itemType, itemId);
    const variant = item.findVariant(variantId) || (!item.hasVariants ? item.variants[0] : null);
    if (!variant) throw new AppError(`"${item.name}": presentación inválida`);
    return { item, variant };
  }

  /**
   * Menú "plano" para cargar o modificar pedidos: una opción por producto/promo y presentación,
   * con los mismos nombres y precios de la web. Solo lo que se puede pedir ahora.
   */
  async getEditorCatalog({ internal = false } = {}) {
    const [{ categories, products, promotions }, { sauces, cutlery }] = await Promise.all([this.getCatalog(), this.getOptions()]);
    const catName = new Map(categories.map((c) => [c.id, c.name]));
    const items = [];
    const push = (item, group) => item.isSellable && item.variants.forEach((v) => items.push({
      key: `${item.type}:${item.id}:${v.id}`,
      itemType: item.type, itemId: item.id, variantId: v.id,
      name: item.hasVariants ? `${item.name} (${v.name})` : item.name,
      group, price: v.price, pieces: v.pieces ?? item.pieces ?? null, extras: item.extras !== false,
    }));
    if (internal) INTERNAL_ITEMS.forEach((p) => push(p, 'Cocina'));
    promotions.forEach((p) => push(p, 'Promociones'));
    products.forEach((p) => push(p, catName.get(p.categoryId) || 'Otros'));
    return { items, sauces, cutlery };
  }

  /** Igual que getSellableItem pero exige que se pueda comprar ahora (stock, horario de promo). */
  async getPurchasableItem(itemType, itemId, variantId, { internal = false } = {}) {
    const item = await this.getSellableItem(itemType, itemId);
    if (item.internal && !internal) throw new NotFoundError('El producto no existe');
    if (!item.isSellable) throw new AppError(`"${item.name}" no está disponible en este momento`);
    const variant = item.findVariant(variantId) || (!item.hasVariants ? item.variants[0] : null);
    if (!variant) throw new AppError('Elegí una presentación válida');
    return { item, variant };
  }

  async getOptions() {
    const [sauces, cutlery, tags] = await Promise.all([
      this.options.getSauces(), this.options.getCutlery(), this.options.getTags(),
    ]);
    return { sauces, cutlery, tags };
  }
}
module.exports = CatalogService;
