const Promotion = require('../../models/Promotion');

class MemoryPromotionRepository {
  constructor(seed = []) { this.items = seed.map((p) => new Promotion(p)); }
  async findActive() { return this.items.filter((p) => p.active); }
  async findById(id) { return this.items.find((p) => p.id === id) || null; }
}
module.exports = MemoryPromotionRepository;
