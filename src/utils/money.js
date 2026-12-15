/**
 * Lee un monto escrito a mano: "24.500", "24500", "$ 24.500,50", "24500.5".
 * Punto seguido de 3 dígitos = separador de miles (formato argentino). Devuelve null si no es un número.
 * Los negativos ("-7.400") solo se aceptan con { negative: true } (transferencia contada al cerrar la caja).
 */
function parseMoney(raw, { negative = false } = {}) {
  let s = String(raw ?? '').replace(/[$\s]/g, '');
  if (negative && /^[-−]/.test(s)) {
    const n = parseMoney(s.slice(1));
    return n === null ? null : -n || 0;
  }
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
module.exports = { parseMoney };
