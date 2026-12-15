class MemoryOptionRepository {
  constructor(seed = { sauces: [], cutlery: [] }) { this.data = seed; }
  async getSauces() { return this.data.sauces; }
  async getCutlery() { return this.data.cutlery; }
  async getTags() { return this.data.tags || {}; }
}
module.exports = MemoryOptionRepository;
