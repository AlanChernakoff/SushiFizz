const money = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const pad = (n) => String(n).padStart(2, '0');

/**
 * Hora en un solo formato para todo el sistema: 12 h con a. m. / p. m., sin ambigüedades.
 *   00:30 → "12:30 a. m. (medianoche)" · 12:30 → "12:30 p. m. (mediodía)" · 14:30 → "02:30 p. m." · 02:30 → "02:30 a. m."
 * (La franja de las 12 lleva la aclaración porque es la que más se confunde.)
 * Se arma a mano (sin Intl) para que no dependa de la configuración de idioma de la PC o del servidor.
 */
function clockLabel(hours, minutes, { seconds = null, hint = true } = {}) {
  const h = Number(hours);
  const suffix = h < 12 ? 'a. m.' : 'p. m.';
  const h12 = h % 12 || 12;
  const sec = seconds === null ? '' : `:${pad(seconds)}`;
  const note = hint && h === 0 ? ' (medianoche)' : hint && h === 12 ? ' (mediodía)' : '';
  return `${pad(h12)}:${pad(minutes)}${sec} ${suffix}${note}`;
}

/** Date → "02:30 p. m." */
const formatTime = (d, opts = {}) => {
  if (!d) return '';
  const date = new Date(d);
  return clockLabel(date.getHours(), date.getMinutes(), { ...opts, seconds: opts.seconds ? date.getSeconds() : null });
};

/** "14:30" (valor de un horario) → "02:30 p. m." */
const formatClock = (hhmm, opts = {}) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? clockLabel(m[1], m[2], opts) : String(hhmm || '');
};

/** Date → "15/12/26, 12:36 a. m. (medianoche)" */
const formatDateTime = (d, opts = {}) => {
  if (!d) return '';
  const date = new Date(d);
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${String(date.getFullYear()).slice(-2)}, ${formatTime(date, opts)}`;
};

// Valor para <input type=datetime-local> en hora local (YYYY-MM-DDTHH:mm).
const toInputDateTime = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

module.exports = {
  formatPrice: (n) => money.format(n),
  formatDateTime, formatTime, formatClock, clockLabel,
  toInputDateTime,
};
