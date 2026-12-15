module.exports = ({ catalogService }) => ({
  async index(req, res) {
    const categoryId = req.query.categoria || null;
    const tag = req.query.etiqueta || null;
    const catalog = await catalogService.getCatalog({ categoryId, tag });
    res.render('catalog/index', { ...catalog, currentCategory: categoryId, currentTag: tag });
  },

  async show(req, res) {
    const itemType = req.params.type === 'promociones' ? 'promotion' : 'product';
    const item = await catalogService.getSellableItem(itemType, req.params.id);
    const options = await catalogService.getOptions();
    res.render('catalog/item', { item, ...options });
  },
});
