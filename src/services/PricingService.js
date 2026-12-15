const { normalizeCounts } = require('./extrasPolicy');

/**
 * Toda la lógica de precios vive acá: variantes, extras (salsas/cubiertos con costo),
 * envío y, a futuro, descuentos o cupones. Nunca se confía en precios del cliente.
 */
class PricingService {
  constructor({ catalogService, config }) {
    this.catalog = catalogService;
    this.config = config;
  }

  /** lenient: re-calcula líneas ya pedidas aunque hoy no se puedan comprar (p. ej. promo fuera de horario). */
  async price(cart, { deliveryMethod, lenient = false } = {}) {
    const { sauces, cutlery } = await this.catalog.getOptions();
    const sauceMap = new Map(sauces.map((s) => [s.id, s]));
    const cutleryMap = new Map(cutlery.map((c) => [c.id, c]));
    // [{ option, count }] respetando el orden del menú de opciones
    const pick = (counts, map) => Object.entries(normalizeCounts(counts))
      .map(([id, count]) => ({ option: map.get(id), count: Number(count) }))
      .filter((x) => x.option && x.count > 0);
    const describe = (picked) => picked.map(({ option, count }) => `${count}× ${option.name}`);

    const lines = await Promise.all(cart.items.map(async (line) => {
      const { item, variant } = lenient
        ? await this.catalog.getItemVariant(line.itemType, line.itemId, line.variantId)
        : await this.catalog.getPurchasableItem(line.itemType, line.itemId, line.variantId);
      const pickedSauces = pick(line.sauces, sauceMap);
      const pickedCutlery = pick(line.cutlery, cutleryMap);
      // Las salsas y cubiertos se piden para toda la línea (no por unidad): su precio se suma una vez por cada una.
      const extras = [...pickedSauces, ...pickedCutlery].reduce((acc, { option, count }) => acc + option.price * count, 0);
      const pieces = variant.pieces ?? item.pieces;
      return {
        ...line,
        name: item.hasVariants ? `${item.name} (${variant.name})` : item.name,
        basePrice: variant.price,
        extras,
        totalPieces: pieces ? pieces * line.quantity : null,
        sauceNames: describe(pickedSauces),
        cutleryName: pickedCutlery.length ? describe(pickedCutlery).join(', ') : 'sin cubiertos',
        unitPrice: variant.price,
        lineTotal: variant.price * line.quantity + extras,
      };
    }));

    const subtotal = lines.reduce((acc, l) => acc + l.lineTotal, 0);
    const deliveryFee = deliveryMethod === this.config.deliveryMethods.DELIVERY && lines.length
      ? this.config.deliveryFee
      : 0;

    return { lines, subtotal, deliveryFee, total: subtotal + deliveryFee };
  }
}
module.exports = PricingService;
