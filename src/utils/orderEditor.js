const { normalizeCounts } = require('../services/extrasPolicy');

/** Líneas de un pedido → formato del editor (con nombre y precio ya calculados por el servidor). */
const toEditorLines = (lines = []) => lines.map((l) => ({
  lineId: l.lineId, itemType: l.itemType, itemId: l.itemId, variantId: l.variantId, quantity: l.quantity,
  sauces: normalizeCounts(l.sauces), cutlery: normalizeCounts(l.cutlery), notes: l.notes || '',
  name: l.name, lineTotal: l.lineTotal,
  detail: [l.sauceNames?.length ? l.sauceNames.join(', ') : 'sin salsas', l.cutleryName || 'sin cubiertos'].join(' · '),
}));

/**
 * Si el formulario vuelve con un error, se re-muestran las líneas que había cargado la persona.
 * Las que ya eran del pedido conservan nombre y precio; las nuevas las arma el editor con el menú.
 */
function postedEditorLines(raw, existing = []) {
  let list;
  try { list = JSON.parse(raw || '[]'); } catch { return toEditorLines(existing); }
  if (!Array.isArray(list)) return toEditorLines(existing);
  const known = new Map(toEditorLines(existing).map((l) => [l.lineId, l]));
  return list.slice(0, 60).map((l) => known.get(l?.lineId) || l).filter((l) => l && typeof l === 'object');
}

module.exports = { toEditorLines, postedEditorLines };
