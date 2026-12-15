/**
 * Un producto puede tener variantes (x5/x10, chica/grande).
 * Si viene solo "price", se crea una variante única para que todo el sistema trate igual a ambos casos.
 */
class Product {
  constructor({ id, categoryId, name, description, price, pieces = null, extras = true, variants, tags = [], imageUrl = null, inStock = true, available = true }) {
    Object.assign(this, { id, categoryId, name, description, pieces, extras, tags, imageUrl, inStock, available });
    this.variants = variants?.length ? variants : [{ id: 'unica', name: 'Única', price, pieces }];
    this.type = 'product';
  }
  get fromPrice() { return Math.min(...this.variants.map((v) => v.price)); }
  get hasVariants() { return this.variants.length > 1; }
  get isSellable() { return this.available && this.inStock; }
  findVariant(id) { return this.variants.find((v) => v.id === id) || null; }
}
module.exports = Product;
