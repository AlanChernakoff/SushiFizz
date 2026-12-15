const Product = require('../../models/Product');

// Implementación en memoria. Para pasar a SQL/Mongo creás otra clase con los MISMOS métodos.
class MemoryProductRepository {
  constructor(seed = []) { this.items = seed.map((p) => new Product(p)); }
  async findAll({ categoryId } = {}) {
    // Los sin stock se muestran (con badge) pero no se pueden comprar.
    return this.items.filter((p) => p.available && (!categoryId || p.categoryId === categoryId));
  }
  async findById(id) { return this.items.find((p) => p.id === id) || null; }
}
module.exports = MemoryProductRepository;
