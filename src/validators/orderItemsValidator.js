const { ValidationError } = require('../utils/errors');
const { parseCounts } = require('./cartValidator');

/**
 * Líneas de un pedido cargado o modificado con el editor (llegan como JSON en un campo oculto):
 * [{ lineId?, itemType, itemId, variantId, quantity, sauces: { soja: 2 }, cutlery: { palitos: 1 }, notes }]
 * Los precios NO vienen del navegador: los calcula PricingService.
 */
function parseOrderItems(raw, { sauces, cutlery }) {
  let list;
  try {
    list = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
  } catch {
    throw new ValidationError({ items: 'No se pudo leer el pedido. Recargá la página e intentá de nuevo.' });
  }
  if (!Array.isArray(list) || !list.length) throw new ValidationError({ items: 'Agregá al menos un producto' });
  if (list.length > 60) throw new ValidationError({ items: 'Demasiados productos en un mismo pedido' });

  return list.map((l) => {
    const errors = {};
    const quantity = Number.parseInt(l?.quantity, 10);
    if (!l || typeof l.itemId !== 'string' || !l.itemId) errors.items = 'Producto inválido';
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) errors.items = 'Cantidad entre 1 y 50';
    const sauceCounts = parseCounts(l?.sauces || {}, sauces, 'Salsa', errors, 'items');
    const cutleryCounts = parseCounts(l?.cutlery || {}, cutlery, 'Cubierto', errors, 'items');
    if (Object.keys(errors).length) throw new ValidationError(errors);
    return {
      lineId: typeof l.lineId === 'string' && /^[\w-]{1,64}$/.test(l.lineId) ? l.lineId : null,
      itemType: l.itemType === 'promotion' ? 'promotion' : 'product',
      itemId: String(l.itemId).slice(0, 80),
      variantId: l.variantId ? String(l.variantId).slice(0, 40) : null,
      quantity,
      sauces: sauceCounts,
      cutlery: cutleryCounts,
      notes: String(l.notes || '').slice(0, 200),
    };
  });
}
module.exports = { parseOrderItems };
