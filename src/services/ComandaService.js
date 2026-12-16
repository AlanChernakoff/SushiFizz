const { NotFoundError, ValidationError } = require('../utils/errors');
const { formatDateTime } = require('../utils/format');

const text = (value, max) => String(value || '').replace(/\r/g, '').trim().slice(0, max);

/**
 * Comandas sueltas ("pedidos futuros"): avisos a cocina cargados a mano. Reemplazan el truco de cargar un
 * "bagel suelto" con el pedido escrito en los comentarios. No tienen precios ni tocan la caja.
 */
class ComandaService {
  constructor({ comandas, activityService = null }) { Object.assign(this, { repo: comandas, activity: activityService }); }

  #log(action, comanda, detail, by) {
    return this.activity ? this.activity.log(action, { title: `Comanda C-${comanda.number} · ${comanda.customerName}`, detail, by }) : null;
  }

  /**
   * day 'AAAA-MM-DD' + time 'HH:MM' = cuándo sale. itemsText: un renglón por producto ("10 x New York").
   * No se exige que el horario sea futuro: a veces se carga tarde, igual sirve para imprimirla.
   */
  async create({ customerName, phone = '', address = '', day, time, itemsText, extras = '', notes = '', by = '' }) {
    const errors = {};
    const name = text(customerName, 80);
    if (name.length < 2) errors.customerName = 'Ingresá el nombre del cliente';
    const dueAt = /^\d{4}-\d{2}-\d{2}$/.test(day || '') && /^\d{2}:\d{2}$/.test(time || '') ? new Date(`${day}T${time}:00`) : null;
    if (!dueAt || Number.isNaN(dueAt.getTime())) errors.dueAt = 'Elegí el día y la hora en que sale';
    const items = text(itemsText, 2000).split('\n').map((l) => l.trim().slice(0, 120)).filter(Boolean).slice(0, 60);
    if (!items.length) errors.items = 'Escribí qué hay que preparar (un producto por renglón)';
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const comanda = await this.repo.create({
      customerName: name, phone: text(phone, 20) || null, address: text(address, 160) || null, dueAt, items,
      extras: text(extras, 300).replace(/\n+/g, ' · ') || null, notes: text(notes, 300).replace(/\n+/g, ' · ') || null,
      createdBy: text(by, 60) || null,
    });
    await this.#log('comanda.creada', comanda, `Sale ${formatDateTime(dueAt)} · ${items.join(', ')}`, comanda.createdBy);
    return comanda;
  }

  async getById(id) {
    const comanda = await this.repo.findById(id);
    if (!comanda || comanda.deletedAt) throw new NotFoundError('Comanda no encontrada');
    return comanda;
  }

  /** { pending: las que faltan preparar (la que sale primero arriba), done: las últimas hechas }. */
  async list() {
    const all = await this.repo.findAll();
    return {
      pending: all.filter((c) => !c.isDone),
      done: all.filter((c) => c.isDone).sort((a, b) => b.doneAt - a.doneAt).slice(0, 30),
    };
  }

  /** Marca (o desmarca) que cocina ya la preparó. */
  async markDone(id, { done = true, by = '' } = {}) {
    const comanda = await this.getById(id);
    const updated = await this.repo.update(id, { doneAt: done ? new Date() : null, doneBy: done ? text(by, 60) || null : null });
    await this.#log(done ? 'comanda.hecha' : 'comanda.creada', comanda, done ? 'Cocina la preparó' : 'Vuelve a pendiente', by);
    return updated;
  }

  async remove(id, { by = '' } = {}) {
    const comanda = await this.getById(id);
    const deleted = await this.repo.update(id, { deletedAt: new Date(), deletedBy: text(by, 60) || null });
    await this.#log('comanda.borrada', comanda, `Salía ${formatDateTime(comanda.dueAt)} · ${comanda.items.join(', ')}`, by);
    return deleted;
  }
}
module.exports = ComandaService;
