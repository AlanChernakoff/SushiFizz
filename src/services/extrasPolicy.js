/**
 * Regla de salsas y cubiertos: hasta 2 de cada tipo por cada 10 piezas (redondeando hacia arriba).
 * Ej.: 5 piezas → 2 · 20 piezas → 4 · combo 40 → 8. Sin piezas definidas (woks, pokes): 2 por unidad.
 */
const PER_TEN_PIECES = 2;

function maxPerType({ item, variant, quantity }) {
  if (item.extras === false) return 0;
  const pieces = variant?.pieces ?? item.pieces;
  const blocks = pieces ? Math.ceil((pieces * quantity) / 10) : quantity;
  return PER_TEN_PIECES * Math.max(blocks, 0);
}

/** Recorta cada cantidad al máximo permitido y descarta ceros. */
function clampCounts(counts = {}, max) {
  return Object.fromEntries(Object.entries(counts)
    .map(([id, n]) => [id, Math.min(n, max)])
    .filter(([, n]) => n > 0));
}

/** Acepta el formato nuevo ({ soja: 2 }) y el viejo (['soja'] o 'palitos') de carritos ya guardados. */
function normalizeCounts(value) {
  if (!value) return {};
  if (typeof value === 'string') return { [value]: 1 };
  if (Array.isArray(value)) return Object.fromEntries(value.map((id) => [id, 1]));
  return value;
}

module.exports = { PER_TEN_PIECES, maxPerType, clampCounts, normalizeCounts };
