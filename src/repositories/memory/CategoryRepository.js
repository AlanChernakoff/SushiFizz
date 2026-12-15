class MemoryCategoryRepository {
  constructor(seed = []) { this.items = [...seed]; }
  async findAll() { return this.items; }
  async findById(id) { return this.items.find((c) => c.id === id) || null; }
}
module.exports = MemoryCategoryRepository;
