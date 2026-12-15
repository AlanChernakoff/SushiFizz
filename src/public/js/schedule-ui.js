// Compartido por la tienda y el panel: selector "¿Para cuándo?" y contadores de pedidos programados.

(() => {
// Igual que src/utils/format.js: "14:30" → "02:30 p. m."; la franja de las 12 aclara medianoche / mediodía.
const clockLabel = (hhmm, hint = true) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  const note = hint && h === 0 ? ' (medianoche)' : hint && h === 12 ? ' (mediodía)' : '';
  return `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}${note}`;
};
window.clockLabel = clockLabel;
// ¿Para cuándo? "Para ahora" o "Programar" (día + horario). En el carrito se guarda al tocar.
// window.initWhenPicker: para selectores que se agregan después (p. ej. "Reprogramar" en el panel, que se arma al abrirlo).
const initWhenPicker = (picker) => {
  const later = picker.querySelector('[data-when-later]');
  const summary = picker.querySelector('[data-when-summary]');
  const mode = () => picker.querySelector('[name="when"]:checked')?.value || 'now';
  const day = () => picker.querySelector('[name="whenDay"]:checked');
  const time = () => picker.querySelector('[name="whenTime"]:checked');
  const lower = (s) => s.replace(/^./, (c) => c.toLowerCase());
  let saved = true;

  const describe = () => {
    if (mode() === 'now') return { ok: true, text: picker.dataset.nowText || '🍣 Lo preparamos apenas el local confirme tu pedido.' };
    const d = day();
    const t = time();
    if (!d || !t) return { ok: false, text: 'Elegí un horario para tu pedido.' };
    const [title, sub] = [...d.nextElementSibling.querySelectorAll('b, small')].map((el) => el.textContent);
    const when = title === 'Hoy' || title === 'Mañana' ? `${title} a las ${clockLabel(t.value)}` : `${title} ${sub} a las ${clockLabel(t.value)}`;
    return { ok: true, text: `🗓 ${picker.dataset.laterText || "Tu pedido queda programado para"} ${lower(when)}.` };
  };

  async function save() {
    const url = picker.dataset.autosave;
    if (!url) return;
    const { ok } = describe();
    if (!ok) return;
    const body = new URLSearchParams({ when: mode() });
    if (mode() === 'later') { body.set('whenDay', day().value); body.set('whenTime', time().value); }
    try {
      const res = await fetch(url, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      const data = await res.json();
      saved = res.ok;
      if (!res.ok) { summary.textContent = data.error || 'No se pudo guardar el horario'; summary.className = 'when-summary is-error'; return; }
      summary.classList.add('is-saved');
    } catch { saved = false; }
  }

  function render() {
    later.hidden = mode() !== 'later';
    if (mode() === 'later' && !day()) picker.querySelector('[name="whenDay"]')?.click();
    const d = day()?.value;
    picker.querySelectorAll('[data-when-times]').forEach((g) => { g.hidden = mode() !== 'later' || g.dataset.whenTimes !== d; });
    const { ok, text } = describe();
    summary.textContent = text;
    summary.className = `when-summary ${ok ? 'is-ok' : 'is-pending'}`;
  }

  picker.addEventListener('change', (e) => {
    // Al cambiar de día se borra el horario elegido (cada día tiene sus horarios).
    if (e.target.name === 'whenDay') picker.querySelectorAll('[name="whenTime"]:checked').forEach((r) => { r.checked = false; });
    saved = false;
    render();
    if (e.target.name === 'whenDay') picker.querySelector(`[data-when-times="${e.target.value}"] .when-time`)?.scrollIntoView({ block: 'nearest', inline: 'start' });
    save();
  });

  // No dejar seguir con "Programar" sin horario.
  const guard = (e) => {
    if (describe().ok) return;
    e.preventDefault();
    render();
    summary.className = 'when-summary is-error';
    picker.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  document.querySelector('[data-cart-continue]')?.addEventListener('click', guard);
  picker.closest('form:not([data-when-form])')?.addEventListener('submit', guard);
  render();
};
document.querySelectorAll('[data-when-picker]').forEach(initWhenPicker);
window.initWhenPicker = initWhenPicker;

// Contadores: [data-countdown="ISO"] muestra cuánto falta (o cuánto pasó con data-countdown-mode="since").
// Con data-countdown-reload, al llegar a cero recarga la página (el pedido programado pasa a "para aceptar").
const pad2 = (n) => String(n).padStart(2, '0');
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  if (h >= 24) return `${Math.floor(h / 24)} d ${pad2(h % 24)}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
  return h ? `${h}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}` : `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
};
const counters = [...document.querySelectorAll('[data-countdown]')];
if (counters.length) {
  const tick = () => counters.forEach((el) => {
    const at = new Date(el.dataset.countdown).getTime();
    const since = el.dataset.countdownMode === 'since';
    const ms = since ? Date.now() - at : at - Date.now();
    el.textContent = clock(ms);
    if (!since && ms <= 0 && el.dataset.countdownReload !== undefined && !el.dataset.reloading) {
      el.dataset.reloading = '1';
      setTimeout(() => window.location.reload(), 1500);
    }
  });
  tick();
  setInterval(tick, 1000);
}
})();
