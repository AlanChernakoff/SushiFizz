// Mismo servicio, otra "vista": JSON. Así una app móvil o un front en React reutilizan la lógica.
module.exports = ({ catalogService }) => ({
  async index(req, res) {
    res.json(await catalogService.getCatalog({ categoryId: req.query.categoria || null, tag: req.query.etiqueta || null }));
  },
  async options(req, res) {
    res.json(await catalogService.getOptions());
  },
});
