// Fechas en hora local del servidor (TZ del .env). Formatos de los inputs HTML: día YYYY-MM-DD, mes YYYY-MM.
const pad = (n) => String(n).padStart(2, '0');
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(new Date(`${v}T00:00:00`).getTime());
const isMonth = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v || '');

const toDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMonth = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

function dayRange(day) {
  return { from: new Date(`${day}T00:00:00`), to: new Date(`${day}T23:59:59.999`) };
}
function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  return { from: new Date(y, m - 1, 1), to: new Date(y, m, 0, 23, 59, 59, 999) };
}
const inRange = (date, range) => !range || (date && new Date(date) >= range.from && new Date(date) <= range.to);

/** Atajos para los botones "Hoy / Ayer / Este mes". */
function presets(now = new Date()) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return { today: toDay(now), yesterday: toDay(yesterday), month: toMonth(now) };
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const dayLabel = (day) => { const [y, m, d] = day.split('-'); return `${d}/${m}/${y}`; };
const monthLabel = (month) => { const [y, m] = month.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };

module.exports = { isDay, isMonth, toDay, toMonth, dayRange, monthRange, inRange, presets, dayLabel, monthLabel };
