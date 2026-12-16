const dates = require('../utils/dateRange');

// Qué se puede registrar. area agrupa para filtrar; label es lo que se ve en la pantalla.
const ACTIONS = Object.freeze({
  'pedido.nuevo': { area: 'pedidos', label: 'Pedido nuevo', tone: 'info' },
  'pedido.aceptado': { area: 'pedidos', label: 'Aceptado', tone: 'ok' },
  'pedido.rechazado': { area: 'pedidos', label: 'Rechazado', tone: 'bad' },
  'pedido.reprogramado': { area: 'pedidos', label: 'Reprogramado', tone: 'warn' },
  'pedido.listo': { area: 'pedidos', label: 'Listo para entregar', tone: 'info' },
  'pedido.pagado': { area: 'pedidos', label: 'Marcado como pago', tone: 'info' },
  'pedido.pago_quitado': { area: 'pedidos', label: 'Se quitó la marca de pago', tone: 'info' },
  'pedido.enviado': { area: 'pedidos', label: 'Enviado', tone: 'info' },
  'pedido.entregado': { area: 'pedidos', label: 'Entregado', tone: 'ok' },
  'pedido.modificado': { area: 'pedidos', label: 'Modificado', tone: 'warn' },
  // Reservados (hidden): solo se ven en el historial reservado, no en el registro general.
  'pedido.pago': { area: 'pedidos', label: 'Cambio de pago', tone: 'warn', hidden: true },
  'pedido.valor': { area: 'pedidos', label: 'Valor actualizado', tone: 'warn', hidden: true },
  'pedido.borrado': { area: 'pedidos', label: 'Pedido borrado', tone: 'bad', hidden: true },
  'pedido.descuento': { area: 'pedidos', label: 'Descuento', tone: 'warn', hidden: true },
  'pedido.programado': { area: 'pedidos', label: 'Programado', tone: 'info', hidden: true },
  'pedido.cocina': { area: 'pedidos', label: 'Pedido a cocina', tone: 'info', hidden: true },
  'pedido.comanda': { area: 'pedidos', label: 'Comanda a cocina', tone: 'info' },
  'comanda.creada': { area: 'pedidos', label: 'Comanda (pedido futuro)', tone: 'info' },
  'comanda.hecha': { area: 'pedidos', label: 'Comanda preparada', tone: 'ok' },
  'comanda.borrada': { area: 'pedidos', label: 'Comanda borrada', tone: 'bad' },
  'caja.abierta': { area: 'caja', label: 'Caja abierta', tone: 'ok' },
  'caja.cerrada': { area: 'caja', label: 'Caja cerrada', tone: 'info' },
  'caja.borrada': { area: 'caja', label: 'Arqueo borrado', tone: 'bad' },
  'caja.arqueo_borrado': { area: 'caja', label: 'Arqueo borrado (detalle)', tone: 'bad', hidden: true },
  'caja.vuelto': { area: 'caja', label: 'Vuelto', tone: 'info' },
  'caja.gasto': { area: 'caja', label: 'Gasto', tone: 'bad' },
  'caja.ingreso': { area: 'caja', label: 'Ingreso', tone: 'ok' },
  'caja.egreso': { area: 'caja', label: 'Egreso', tone: 'bad' },
  'caja.registro_borrado': { area: 'caja', label: 'Registro borrado', tone: 'bad' },
});

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Registro con fecha y hora de todo lo que pasa con pedidos y caja.
 * Es de solo agregar: sirve de auditoría (quién hizo qué y cuándo, incluso lo que se borró).
 */
class ActivityService {
  constructor({ activity }) { this.repo = activity; }

  /** action: clave de ACTIONS. title: resumen corto. detail: texto extra. amount: monto con signo (opcional). */
  log(action, { title, detail = null, amount = null, method = null, by = null, orderId = null, sessionId = null } = {}) {
    const def = ACTIONS[action];
    if (!def) throw new Error(`Acción de registro desconocida: ${action}`);
    return this.repo.add({
      action, area: def.area, hidden: Boolean(def.hidden), title, detail, amount, method,
      by: String(by || '').trim() || null, orderId, sessionId,
    });
  }

  /** hidden: true → solo el historial reservado (borrados, cambios de pago y de valor); false → el registro general. */
  async list({ day = '', area = '', q = '', hidden = false } = {}) {
    const range = day ? dates.dayRange(day) : null;
    const needle = fold(q);
    return (await this.repo.findAll()).filter((e) => Boolean(e.hidden) === hidden
      && (!area || e.area === area)
      && dates.inRange(e.at, range)
      && (!needle || fold(`${e.title} ${e.detail || ''} ${e.by || ''}`).includes(needle)));
  }
}
module.exports = { ActivityService, ACTIONS };
