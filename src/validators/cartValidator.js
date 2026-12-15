const { ValidationError } = require('../utils/errors');
const { normalizeCounts } = require('../services/extrasPolicy');

/**
 * Lee cantidades por tipo ({ soja: '2', wasabi: '0' }). El tope por piezas lo controla CartService,
 * que es quien conoce el producto elegido.
 */
function parseCounts(raw, allowed, label, errors, key) {
  const counts = {};
  for (const [id, value] of Object.entries(normalizeCounts(raw))) {
    const n = Number.parseInt(value, 10);
    if (!allowed.find((o) => o.id === id)) { errors[key] = `${label} inválido`; continue; }
    if (!Number.isInteger(n) || n < 0 || n > 99) { errors[key] = `Cantidad de ${label.toLowerCase()} inválida`; continue; }
    if (n > 0) counts[id] = n;
  }
  return counts;
}

async function validateAddToCart(body, { sauces, cutlery }) {
  const errors = {};
  const itemType = body.itemType === 'promotion' ? 'promotion' : 'product';
  const quantity = Number.parseInt(body.quantity, 10);

  if (!body.itemId) errors.itemId = 'Producto requerido';
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) errors.quantity = 'Cantidad entre 1 y 50';
  const sauceCounts = parseCounts(body.sauces, sauces, 'Salsa', errors, 'sauces');
  const cutleryCounts = parseCounts(body.cutlery, cutlery, 'Cubierto', errors, 'cutlery');

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return {
    itemType,
    itemId: String(body.itemId),
    variantId: body.variantId ? String(body.variantId) : null,
    quantity,
    sauces: sauceCounts,
    cutlery: cutleryCounts,
    notes: (body.notes || '').toString().slice(0, 200),
  };
}
module.exports = { validateAddToCart, parseCounts };
