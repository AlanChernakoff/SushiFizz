const dates = require('./dateRange');
const { ValidationError } = require('./errors');
const { formatTime } = require('./format');

// Pedidos programados: el cliente elige día y horario dentro del horario de atención (config.schedule).
const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const pad = (n) => String(n).padStart(2, '0');
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const timeOf = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** "11:30-15:30,19:30-23:30" → [[690, 930], [1170, 1410]] (minutos del día). */
function parseHours(text) {
  return String(text || '').split(',').map((r) => r.trim()).filter(Boolean).map((r) => {
    const [a, b] = r.split('-').map((s) => s.trim());
    if (!/^\d{1,2}:\d{2}$/.test(a || '') || !/^\d{1,2}:\d{2}$/.test(b || '')) throw new Error(`Horario inválido: "${r}" (usá HH:MM-HH:MM)`);
    const to = toMin(b) === 0 ? 24 * 60 - 1 : toMin(b); // "…-00:00" = hasta la medianoche
    return [toMin(a), to];
  });
}

/**
 * Días y horarios que se pueden elegir, desde ahora + anticipación mínima.
 * → [{ date: 'YYYY-MM-DD', title: 'Hoy' | 'Mañana' | 'Sáb', sub: '20/12', times: ['20:00', '20:30', …] }]
 */
function buildSlots({ hours, days, leadMinutes, step }, now = new Date()) {
  const ranges = parseHours(hours);
  const earliest = now.getTime() + leadMinutes * 60_000;
  const out = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() + i);
    const times = [];
    for (const [from, to] of ranges) {
      for (let m = Math.ceil(from / step) * step; m <= to && m < 24 * 60; m += step) {
        const at = new Date(day);
        at.setHours(0, m, 0, 0);
        if (at.getTime() >= earliest) times.push(fromMin(m));
      }
    }
    if (times.length) {
      out.push({
        date: dates.toDay(day),
        title: i === 0 ? 'Hoy' : i === 1 ? 'Mañana' : DAY_NAMES[day.getDay()],
        sub: `${pad(day.getDate())}/${pad(day.getMonth() + 1)}`,
        times,
      });
    }
  }
  return out;
}

/** Agrega a los turnos el horario que ya tenía el pedido (para poder dejarlo igual aunque ya esté cerca). */
function slotsWith(slots, current) {
  if (!current) return slots;
  const d = new Date(current);
  const date = dates.toDay(d);
  const time = timeOf(d);
  const copy = slots.map((s) => ({ ...s, times: [...s.times] }));
  const day = copy.find((s) => s.date === date);
  if (day) { if (!day.times.includes(time)) day.times = [...day.times, time].sort(); return copy; }
  return [{ date, title: whenDayTitle(d), sub: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`, times: [time] }, ...copy];
}

/**
 * Lo que eligió el cliente ({ mode: 'now' } o { mode: 'later', day, time }) → null (lo antes posible) o Date.
 * keep: horario que ya tenía el pedido (se acepta aunque ya no esté en la lista).
 */
function resolveWhen(when, options, { now = new Date(), keep = null } = {}) {
  if (!when || when.mode !== 'later') return null;
  if (!dates.isDay(when.day) || !/^\d{2}:\d{2}$/.test(when.time || '')) throw new ValidationError({ schedule: 'Elegí el día y el horario' });
  const at = new Date(`${when.day}T${when.time}:00`);
  if (keep && new Date(keep).getTime() === at.getTime()) return at;
  const day = buildSlots(options, now).find((s) => s.date === when.day);
  if (!day || !day.times.includes(when.time)) throw new ValidationError({ schedule: 'Ese horario ya no está disponible. Elegí otro.' });
  return at;
}

function whenDayTitle(d, now = new Date()) {
  const day = dates.toDay(d);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (day === dates.toDay(now)) return 'Hoy';
  if (day === dates.toDay(tomorrow)) return 'Mañana';
  return `${DAY_NAMES[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

/** "Hoy a las 09:30 p. m." · "Mañana a las 01:00 p. m." · "Sáb 20/12 a las 12:30 a. m. (medianoche)" · "Lo antes posible". */
function whenLabel(date, now = new Date()) {
  if (!date) return 'Lo antes posible';
  const d = new Date(date);
  return `${whenDayTitle(d, now)} a las ${formatTime(d)}`;
}

/** Valor para el selector a partir de una fecha guardada. */
const whenValue = (date) => (date ? { mode: 'later', day: dates.toDay(new Date(date)), time: timeOf(new Date(date)) } : { mode: 'now' });

/** Lee los campos del selector (when / whenDay / whenTime). */
const readWhen = (body) => (body.when === 'later'
  ? { mode: 'later', day: String(body.whenDay || ''), time: String(body.whenTime || '') }
  : { mode: 'now' });

module.exports = { parseHours, buildSlots, slotsWith, resolveWhen, whenLabel, whenValue, readWhen };
