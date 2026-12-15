const Product = require('./Product');

const toMinutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Una promo es un producto con restricciones extra (vigencia por día y horario). */
class Promotion extends Product {
  constructor({ active = true, schedule = null, ...rest }) {
    super(rest);
    this.active = active;
    this.schedule = schedule;
    this.type = 'promotion';
  }

  isAvailableAt(date = new Date()) {
    if (!this.schedule) return true;
    const { days, from, to } = this.schedule;
    const minutes = date.getHours() * 60 + date.getMinutes();
    return days.includes(date.getDay()) && minutes >= toMinutes(from) && minutes <= toMinutes(to);
  }

  get isSellable() { return this.active && this.inStock && this.isAvailableAt(); }

  get scheduleLabel() {
    if (!this.schedule) return null;
    const names = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
    const { days, from, to } = this.schedule;
    const { formatClock } = require('../utils/format');
    return `${days.map((d) => names[d]).join(', ')} de ${formatClock(from, { hint: false })} a ${formatClock(to, { hint: false })}`;
  }
}
module.exports = Promotion;
