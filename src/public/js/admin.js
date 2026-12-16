// Panel de administración: mejoras progresivas (todo funciona sin JS; esto lo hace más cómodo).

// Prefijo del panel cuando se sirve bajo una ruta (ADMIN_PATH); vacío si tiene su propio puerto.
const BASE = window.ADMIN_BASE || '';

const money = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0, maximumFractionDigits: 2 });
// Igual que src/utils/money.js: "24.500", "$ 24.500,50", "24500.5"…
const parseMoney = (raw, negative = false) => {
  let s = String(raw || '').replace(/[$\s]/g, '');
  if (negative && /^[-−]/.test(s)) {
    const n = parseMoney(s.slice(1));
    return n === null ? null : -n || 0;
  }
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};
const diffHtml = (diff, { over = 'sobrante', short = 'faltante' } = {}) => (diff === 0
  ? '✓ Cuadra'
  : `${diff > 0 ? '+' : '−'}${money.format(Math.abs(diff))} <small>${diff > 0 ? over : short}</small>`);
const diffClass = (diff) => (diff === 0 ? 'diff-ok' : diff > 0 ? 'diff-over' : 'diff-short');

// Confirmaciones simples (rechazar, entregar…)
document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (e) => { if (!window.confirm(form.dataset.confirm)) e.preventDefault(); });
});

// Botón "Volver": vuelve a la pantalla anterior si venís de este panel; si no, va a la sección padre.
document.querySelectorAll('[data-back]').forEach((link) => {
  link.addEventListener('click', (e) => {
    const sameOrigin = document.referrer && new URL(document.referrer).origin === window.location.origin;
    if (sameOrigin && document.referrer !== window.location.href && window.history.length > 1) {
      e.preventDefault();
      window.history.back();
    }
  });
});

// Pedidos nuevos o cambios: recarga sola, salvo que estés escribiendo (ahí solo avisa).
const news = document.querySelector('[data-news]');
if (news) {
  const baseTitle = document.title;
  let last = null;
  const busy = () => document.querySelector('details[open]') || document.activeElement?.matches('input, textarea, select');
  const check = async () => {
    try {
      const res = await fetch(`${BASE}/api/pedidos/estado`, { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const state = await res.json();
      const mods = state.modified || [];
      document.title = `${mods.length ? '✏️ ' : ''}${state.pending ? `(${state.pending}) ` : ''}${baseTitle}`;
      if (last && (state.version !== last.version || state.total !== last.total)) {
        const newMods = mods.filter((m) => !(last.modified || []).some((x) => x.id === m.id));
        if (newMods.length) news.firstChild.textContent = `✏️ El cliente modificó el pedido #${newMods.map((m) => m.number).join(', #')}. `;
        if (busy()) news.hidden = false;
        else window.location.reload();
      }
      if (!last) last = state;
    } catch { /* sin conexión: se reintenta en el próximo ciclo */ }
  };
  check();
  setInterval(check, 5000);
}

// Entregados: aplicar el filtro al elegir día o mes (el otro campo se vacía).
document.querySelectorAll('[data-submit-on-change]').forEach((input) => {
  input.addEventListener('change', () => {
    if (!input.value) return;
    input.form.querySelectorAll('[data-submit-on-change]').forEach((other) => { if (other !== input) other.value = ''; });
    input.form.submit();
  });
});

// Movimientos: el campo "Día" reemplaza al rango desde/hasta.
const cashFilters = document.querySelector('.cash-filters');
if (cashFilters) {
  const day = cashFilters.elements.dia;
  const range = [cashFilters.elements.desde, cashFilters.elements.hasta];
  day?.addEventListener('input', () => { if (day.value) range.forEach((i) => { i.value = ''; }); });
  range.forEach((i) => i?.addEventListener('input', () => { if (i.value) day.value = ''; }));
}

// Cambiar pago de un pedido: lo cobrado contra el total. Se puede guardar aunque no coincida
// (sobrante en verde, restante en rojo); la caja suma lo cobrado de verdad.
document.querySelectorAll('[data-pay-form]').forEach((form) => {
  const total = Number(form.dataset.total);
  const [cashInput, transferInput] = form.querySelectorAll('[data-pay-input]');
  const check = form.querySelector('[data-pay-check]');
  const submit = form.querySelector('button[type="submit"]');
  const show = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','));
  const validate = () => {
    const a = parseMoney(cashInput.value || '0');
    const b = parseMoney(transferInput.value || '0');
    if (a === null || b === null) { check.innerHTML = '<span class="error">Monto inválido</span>'; submit.disabled = true; return; }
    const g = givenInput && givenInput.value.trim() ? parseMoney(givenInput.value) : 0;
    if (g === null) { check.innerHTML = '<span class="error">Monto inválido en "Paga con"</span>'; submit.disabled = true; return; }
    submit.disabled = a + b <= 0;
    const diff = Math.round((a + b - total) * 100) / 100;
    check.innerHTML = diff === 0
      ? `<span class="pay-diff pay-exact">✓ Cobrado exacto: ${money.format(total)}</span>`
      : `Cobrado ${money.format(a + b)} · <span class="pay-diff ${diff > 0 ? 'pay-over' : 'pay-short'}">${diff > 0 ? '+' : '−'}${money.format(Math.abs(diff))} ${diff > 0 ? 'sobrante' : 'restante'}</span>`;
    // Vuelto que va a quedar: lo que entrega menos lo que paga en efectivo.
    if (givenInput) {
      const change = a > 0 && g > a ? Math.round((g - a) * 100) / 100 : 0;
      check.innerHTML += change > 0
        ? ` · <span class="pay-diff pay-change">vuelto ${money.format(change)}</span>`
        : ' · <span class="muted">sin vuelto</span>';
    }
  };
  // "Paga con" (solo en el panel de pedidos): al cambiar lo cobrado en efectivo, el billete anterior deja de valer.
  const givenInput = form.querySelector('[data-pay-given]');
  const dropGiven = () => { if (givenInput) givenInput.value = ''; };
  givenInput?.addEventListener('input', () => validate());
  // Al escribir un monto, el otro método se completa con lo que falta para el total (y viceversa).
  // Si después corregís también el otro a mano, se respeta lo escrito (así se puede anotar un sobrante o un restante).
  const typed = new Set();
  const complete = (input, other) => {
    const n = parseMoney(input.value || '0');
    if (input.value.trim() === '') typed.delete(input); else typed.add(input);
    if (n !== null && !typed.has(other)) other.value = show(Math.max(0, Math.round((total - n) * 100) / 100));
    validate();
  };
  cashInput.addEventListener('input', () => { dropGiven(); complete(cashInput, transferInput); });
  transferInput.addEventListener('input', () => { dropGiven(); complete(transferInput, cashInput); });
  form.querySelectorAll('[data-pay-all]').forEach((btn) => btn.addEventListener('click', () => {
    const toCash = btn.dataset.payAll === 'efectivo';
    cashInput.value = toCash ? show(total) : '0';
    transferInput.value = toCash ? '0' : show(total);
    typed.clear();
    dropGiven();
    validate();
  }));
  validate();
});

// Abrir / cerrar caja ------------------------------------------------------------

// Botón "Ahora" para completar la hora.
document.querySelectorAll('[data-now]').forEach((btn) => btn.addEventListener('click', () => {
  const input = btn.parentElement.querySelector('input[type="time"]');
  const d = new Date();
  input.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}));

// Arqueo en vivo al cerrar: diferencia = contado − esperado, por método (columna).
document.querySelectorAll('[data-arqueo-input]').forEach((input) => {
  const out = input.closest('table').querySelector(`[data-arqueo-diff="${input.dataset.method}"]`);
  input.addEventListener('input', () => {
    const real = parseMoney(input.value, input.dataset.negative !== undefined);
    out.classList.remove('diff-ok', 'diff-over', 'diff-short');
    if (real === null) {
      out.innerHTML = input.value.trim() ? '<span class="error">Monto inválido</span>' : '<span class="muted">—</span>';
      return;
    }
    const diff = Math.round((real - Number(input.dataset.expected)) * 100) / 100;
    out.innerHTML = diffHtml(diff);
    out.classList.add(diffClass(diff));
  });
});

// Campos obligatorios: hora y montos (0 es válido; vacío no).
const missingFields = (form) => [...form.querySelectorAll('[required]')]
  .filter((el) => !el.value.trim() || ((el.inputMode === 'decimal' || el.dataset.arqueoInput !== undefined) && parseMoney(el.value, el.dataset.negative !== undefined) === null))
  .map((el) => el.dataset.label || el.name);

document.querySelectorAll('[data-open-form], [data-close-form]').forEach((form) => {
  const isClose = form.matches('[data-close-form]');
  form.addEventListener('submit', (e) => {
    const missing = missingFields(form);
    if (missing.length) {
      e.preventDefault();
      window.alert(`Para ${isClose ? 'cerrar' : 'abrir'} la caja completá:\n• ${missing.join('\n• ')}`);
      return;
    }
    let text;
    if (isClose) {
      const lines = [...form.querySelectorAll('[data-arqueo-diff]')].map((cell) => `${cell.dataset.label}: ${cell.textContent.trim()}`);
      text = `¿Cerrar la caja a las ${window.clockLabel(form.elements.closeTime.value)}?\n\n${lines.join('\n')}\n\nEl arqueo queda guardado en el registro.`;
    } else {
      text = `¿Abrir la caja a las ${window.clockLabel(form.elements.openTime.value)} con ${form.elements.openingCash.value} en efectivo y ${form.elements.openingTransfer.value} en transferencia?`;
    }
    if (!window.confirm(text)) e.preventDefault();
  });
});

// Gastos / movimientos: campos obligatorios antes de enviar.
document.querySelectorAll('[data-entry-form]').forEach((form) => {
  form.addEventListener('submit', (e) => {
    const missing = missingFields(form);
    if (missing.length) { e.preventDefault(); window.alert(`Completá:\n• ${missing.join('\n• ')}`); }
  });
});

// Borrar pedido: popup de confirmación con lo que pasa en la caja, motivo y responsable.
const deleteModal = document.getElementById('delete-modal');
if (deleteModal) {
  const $ = (sel) => deleteModal.querySelector(sel);
  let pending = null;
  document.querySelectorAll('form[data-delete-order]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      if (form.dataset.confirmed) return;
      e.preventDefault();
      pending = form;
      $('[data-dm-title]').textContent = form.dataset.title || `¿Borrar el pedido #${form.dataset.number}?`;
      $('[data-dm-summary]').textContent = form.dataset.summary;
      const impact = $('[data-dm-impact]');
      impact.textContent = form.dataset.impact;
      impact.classList.toggle('is-cash', form.dataset.impactKind === 'cash');
      $('[data-dm-reason]').value = '';
      $('[data-dm-reason]').classList.remove('is-invalid');
      $('[data-dm-error]').hidden = true;
      deleteModal.showModal();
      $('[data-dm-reason]').focus();
    });
  });
  const confirmDelete = () => {
    if (!pending) return;
    // El motivo es obligatorio.
    if (!$('[data-dm-reason]').value.trim()) {
      $('[data-dm-error]').hidden = false;
      $('[data-dm-reason]').classList.add('is-invalid');
      $('[data-dm-reason]').focus();
      return;
    }
    pending.elements.reason.value = $('[data-dm-reason]').value.trim();
    pending.elements.by.value = $('[data-dm-by]').value.trim();
    pending.dataset.confirmed = '1';
    $('[data-dm-ok]').disabled = true;
    $('[data-dm-ok]').textContent = 'Borrando…';
    pending.submit();
  };
  $('[data-dm-ok]').addEventListener('click', confirmDelete);
  $('[data-dm-reason]').addEventListener('input', () => { if ($('[data-dm-reason]').value.trim()) { $('[data-dm-error]').hidden = true; $('[data-dm-reason]').classList.remove('is-invalid'); } });
  $('[data-dm-cancel]').addEventListener('click', () => deleteModal.close());
  deleteModal.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); confirmDelete(); } });
  deleteModal.addEventListener('click', (e) => { if (e.target === deleteModal) deleteModal.close(); });
  deleteModal.addEventListener('close', () => { if (!pending?.dataset.confirmed) pending = null; });
}


// --- Descuento (cargar pedido y tarjetas en Activos): porcentaje o monto fijo, con motivo ---
/** Monto del descuento elegido en un bloque [data-discount-fields] sobre un subtotal (0 si no hay). */
const discountFrom = (box, subtotal) => {
  if (!box || box.closest('[hidden]')) return 0;
  const kind = box.querySelector('[name="discountKind"]:checked')?.value;
  const raw = box.querySelector('[data-discount-value]')?.value || '';
  if (kind === 'porcentaje') {
    const p = Number(raw.replace(',', '.').replace('%', ''));
    return p > 0 && p <= 100 ? Math.min(subtotal, Math.round((subtotal * p) / 100)) : 0;
  }
  if (kind === 'fijo') return Math.min(subtotal, parseMoney(raw) || 0);
  return 0;
};
document.querySelectorAll('[data-discount-fields]').forEach((box) => {
  const detail = box.querySelector('[data-discount-detail]');
  const value = box.querySelector('[data-discount-value]');
  const reason = box.querySelector('[data-discount-reason]');
  const note = box.querySelector('[data-discount-note]');
  const preview = box.querySelector('[data-discount-preview]');
  const kindOf = () => box.querySelector('[name="discountKind"]:checked')?.value || 'ninguno';
  const render = () => {
    const kind = kindOf();
    detail.hidden = kind === 'ninguno';
    box.querySelector('[data-discount-quick]').hidden = kind !== 'porcentaje';
    box.querySelector('[data-discount-value-label]').textContent = kind === 'fijo' ? 'Monto a descontar ($)' : 'Porcentaje (%)';
    value.required = kind !== 'ninguno';
    reason.required = kind !== 'ninguno';
    note.hidden = reason.value !== 'Otro';
    note.querySelector('input').required = !note.hidden && kind !== 'ninguno';
    box.querySelectorAll('[data-discount-pick]').forEach((b) => b.classList.toggle('active', kind === 'porcentaje' && value.value.trim() === b.dataset.discountPick));
    // En las tarjetas el subtotal viene en data-base; en el formulario lo calcula el editor.
    const base = box.dataset.base !== undefined ? Number(box.dataset.base) : null;
    if (preview && base !== null) {
      const amount = discountFrom(box, base);
      const fee = Number(box.dataset.fee) || 0;
      preview.innerHTML = kind === 'ninguno' ? ''
        : amount ? `Descuenta <strong>−${money.format(amount)}</strong> · nuevo total <strong>${money.format(base + fee - amount)}</strong>` : 'Ingresá el porcentaje o el monto.';
    }
    box.dispatchEvent(new CustomEvent('discount:change', { bubbles: true }));
  };
  box.addEventListener('change', render);
  value.addEventListener('input', render);
  box.querySelectorAll('[data-discount-pick]').forEach((b) => b.addEventListener('click', () => { value.value = b.dataset.discountPick; render(); }));
  render();
});

// --- Cargar / modificar pedido ---
// Pago: efectivo, transferencia o dividido. Si lo que paga no alcanza, avisa y ofrece pagar el resto por transferencia.
const orderForm = document.querySelector('[data-order-form]');
if (orderForm) {
  const editor = orderForm.querySelector('[data-order-editor]');
  const $f = (sel) => orderForm.querySelector(sel);
  const cashGiven = $f('[data-cash-given]');
  const payCash = $f('[data-pay-cash]');
  const payTransfer = $f('[data-pay-transfer]');
  const status = $f('[data-pay-status]');
  const touched = $f('[data-pay-touched]');
  const discountBox = $f('[data-discount-fields]');
  const acceptBox = $f('[data-accept-toggle]');
  // Descuento: el que se está cargando (nuevo pedido aceptado) o el que ya tenía (modificar en Activos).
  const discountOf = () => {
    const subtotal = Number(editor?.dataset.subtotal) || 0;
    if (discountBox) return discountFrom(discountBox, subtotal);
    const kind = orderForm.dataset.discountKind;
    const v = Number(orderForm.dataset.discountValue) || 0;
    if (kind === 'porcentaje') return Math.min(subtotal, Math.round((subtotal * v) / 100));
    if (kind === 'fijo') return Math.min(subtotal, v);
    return 0;
  };
  const totalOf = () => Math.max(0, (Number(editor?.dataset.total) || 0) - discountOf());
  const modeOf = () => $f('[name="payMode"]:checked')?.value || 'efectivo';
  const setMode = (mode) => { const r = $f(`[name="payMode"][value="${mode}"]`); if (r) r.checked = true; };
  const fmtInput = (n) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n);
  let shortBy = 0; // cuánto falta para cubrir el total (para confirmar al guardar)

  const statusLine = (cls, html, action) => {
    const p = document.createElement('p');
    p.className = `pay-status-line ${cls}`;
    const text = document.createElement('span');
    text.innerHTML = html;
    p.append(text);
    if (action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-sm';
      b.textContent = action.label;
      b.addEventListener('click', action.run);
      p.append(' ', b);
    }
    return p;
  };

  function refresh() {
    const total = totalOf();
    const mode = modeOf();
    // El total del editor muestra también el descuento.
    const discount = discountOf();
    const feeRow = editor?.querySelector('[data-editor-fee-row]');
    if (feeRow) {
      let row = editor.querySelector('[data-editor-discount-row]');
      if (!row) {
        row = feeRow.cloneNode(true);
        row.removeAttribute('data-editor-fee-row');
        row.setAttribute('data-editor-discount-row', '');
        row.classList.add('discount-row');
        feeRow.after(row);
      }
      row.hidden = !discount;
      row.firstElementChild.textContent = 'Descuento';
      row.lastElementChild.textContent = `−${money.format(discount)}`;
      const totalEl = editor.querySelector('[data-editor-total]');
      if (totalEl) totalEl.textContent = money.format(total);
    }
    const saveTotal = $f('[data-save-total]');
    if (saveTotal) saveTotal.textContent = money.format(total);
    orderForm.querySelectorAll('[data-delivery-only]').forEach((el) => { el.hidden = $f('[data-delivery-toggle]:checked')?.value !== 'delivery'; });
    orderForm.querySelectorAll('[data-split-only]').forEach((el) => { el.hidden = mode !== 'dividido'; });
    orderForm.querySelectorAll('[data-cash-only]').forEach((el) => { el.hidden = mode === 'transferencia'; });

    const cash = mode === 'dividido' ? parseMoney(payCash?.value) || 0 : mode === 'efectivo' ? total : 0;
    const transfer = mode === 'dividido' ? parseMoney(payTransfer?.value) || 0 : mode === 'transferencia' ? total : 0;
    const given = cashGiven && cashGiven.value.trim() ? parseMoney(cashGiven.value) : null;
    const lines = [];
    shortBy = 0;

    if (mode === 'dividido') {
      const diff = Math.round((cash + transfer - total) * 100) / 100;
      if (!cash || !transfer) lines.push(statusLine('is-info', 'Cargá cuánto paga en efectivo y cuánto por transferencia.'));
      else if (diff === 0) lines.push(statusLine('is-ok', `✓ ${money.format(cash)} en efectivo + ${money.format(transfer)} por transferencia = ${money.format(total)}`));
      else if (diff < 0) {
        shortBy = -diff;
        lines.push(statusLine('is-short', `⚠ No alcanza: faltan <strong>${money.format(-diff)}</strong> para el total (${money.format(total)}).`,
          { label: `Sumar ${money.format(-diff)} a la transferencia`, run: () => { payTransfer.value = fmtInput(transfer - diff); changed(); } }));
      } else lines.push(statusLine('is-over', `Sobran ${money.format(diff)} sobre el total: queda como sobrante.`));
    }

    // "Abona con" menor a lo que paga en efectivo: avisa y ofrece pasar lo que falta a transferencia.
    if (cash > 0 && given !== null) {
      if (given < cash) {
        const missing = Math.round((cash - given) * 100) / 100;
        shortBy = Math.max(shortBy, missing);
        lines.push(statusLine('is-short', `⚠ Con ${money.format(given)} no alcanza: en efectivo paga ${money.format(cash)} y faltan <strong>${money.format(missing)}</strong>.`, {
          label: `Pagar ${money.format(missing)} por transferencia`,
          run: () => {
            setMode('dividido');
            payCash.value = fmtInput(given);
            payTransfer.value = fmtInput(Math.round((transfer + missing) * 100) / 100);
            changed();
          },
        }));
      } else {
        lines.push(statusLine('is-ok', given === cash ? '✓ Paga justo, sin vuelto' : `Vuelto: <strong>${money.format(given - cash)}</strong>`));
      }
    }
    status.replaceChildren(...lines);
  }
  const changed = () => { if (touched) touched.value = '1'; refresh(); };

  orderForm.addEventListener('editor:change', refresh);
  orderForm.addEventListener('discount:change', refresh);
  acceptBox?.addEventListener('change', () => {
    const wrap = $f('[data-discount-box]');
    if (wrap) wrap.hidden = !acceptBox.checked;
    refresh();
  });
  orderForm.querySelectorAll('[data-delivery-toggle]').forEach((r) => r.addEventListener('change', refresh));
  orderForm.querySelectorAll('[name="payMode"]').forEach((r) => r.addEventListener('change', () => {
    // Al pasar a dividido, propone: lo que entrega en efectivo (o todo) y el resto por transferencia.
    if (modeOf() === 'dividido' && !parseMoney(payCash.value) && !parseMoney(payTransfer.value)) {
      const total = totalOf();
      const given = parseMoney(cashGiven?.value);
      const cashPart = given && given < total ? given : total;
      payCash.value = fmtInput(cashPart);
      payTransfer.value = fmtInput(Math.round((total - cashPart) * 100) / 100);
    }
    changed();
  }));
  // Pago dividido: al escribir un método, el otro se completa con lo que falta (y viceversa).
  const splitTyped = new Set();
  const completeSplit = (input, other) => {
    if (!input || !other || modeOf() !== 'dividido') return;
    const n = parseMoney(input.value || '0');
    if (input.value.trim() === '') splitTyped.delete(input); else splitTyped.add(input);
    if (n !== null && !splitTyped.has(other)) other.value = fmtInput(Math.max(0, Math.round((totalOf() - n) * 100) / 100));
  };
  payCash?.addEventListener('input', () => completeSplit(payCash, payTransfer));
  payTransfer?.addEventListener('input', () => completeSplit(payTransfer, payCash));
  [cashGiven, payCash, payTransfer].forEach((el) => el?.addEventListener('input', changed));
  orderForm.querySelectorAll('[data-fill]').forEach((btn) => btn.addEventListener('click', () => {
    const total = totalOf();
    const cash = parseMoney(payCash.value) || 0;
    const transfer = parseMoney(payTransfer.value) || 0;
    if (btn.dataset.fill === 'transfer') payTransfer.value = fmtInput(Math.max(0, Math.round((total - cash) * 100) / 100));
    else payCash.value = fmtInput(Math.max(0, Math.round((total - transfer) * 100) / 100));
    changed();
  }));

  // Si no alcanza, se puede guardar igual (queda como restante), pero se confirma antes.
  orderForm.addEventListener('submit', (e) => {
    if (e.defaultPrevented) return;
    refresh();
    if (shortBy > 0 && !window.confirm(`⚠ El pago no alcanza: faltan ${money.format(shortBy)}.\n\n¿Guardar igual? Va a quedar marcado como restante.\nSi paga el resto por transferencia, tocá "Cancelar" y usá el botón "Pagar … por transferencia".`)) {
      e.preventDefault();
    }
  });
  refresh();
}

// --- Historial reservado: se abre tocando 3 veces seguidas el logo ---
const brandLogo = document.querySelector('.admin-topbar .brand-logo');
if (brandLogo) {
  const brandLink = brandLogo.closest('a');
  let taps = 0;
  let timer = null;
  brandLogo.addEventListener('click', (e) => {
    e.preventDefault();
    taps += 1;
    clearTimeout(timer);
    if (taps >= 3) { taps = 0; window.location.href = `${BASE}/reservado`; return; }
    // Uno o dos toques: se comporta como el logo de siempre (va a Pedidos).
    timer = setTimeout(() => { taps = 0; window.location.href = brandLink?.getAttribute('href') || `${BASE}/`; }, 450);
  });
}

// --- Pedidos modificados por el cliente: aviso al momento ---
(() => {
  const cards = [...document.querySelectorAll('[data-modified-card]')];
  if (!cards.length) return;
  let seen = [];
  try { seen = JSON.parse(sessionStorage.getItem('seenModified') || '[]'); } catch { /* nada */ }
  const fresh = cards.filter((c) => !seen.includes(c.dataset.modifiedCard));
  if (!fresh.length) return;
  sessionStorage.setItem('seenModified', JSON.stringify([...seen, ...fresh.map((c) => c.dataset.modifiedCard)].slice(-100)));
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  const text = fresh.length === 1
    ? `✏️ El cliente modificó el pedido #${fresh[0].dataset.number}`
    : `✏️ ${fresh.length} pedidos fueron modificados por el cliente`;
  const link = document.createElement('a');
  link.href = `#${fresh[0].id}`;
  link.textContent = 'Ver';
  toast.append(text, ' ', link);
  document.body.append(toast);
  fresh.forEach((c) => c.classList.add('flash-modified'));
  setTimeout(() => toast.classList.add('toast-out'), 7000);
  setTimeout(() => toast.remove(), 7600);
})();

// Reprogramar (tarjetas): el selector de día y horario se arma recién al abrir "Reprogramar",
// copiando una sola plantilla (así la lista no carga cientos de botones ocultos por pedido).
const reschedTpl = document.getElementById('resched-picker-tpl');
document.querySelectorAll('[data-resched-picker]').forEach((slotEl) => {
  const details = slotEl.closest('details');
  const build = () => {
    if (slotEl.firstChild || !reschedTpl) return;
    const picker = reschedTpl.content.firstElementChild.cloneNode(true);
    const { day, time, title, sub } = slotEl.dataset;
    if (day) {
      // El horario que ya tenía puede no estar en la lista (p. ej. ya pasó): se agrega para poder dejarlo igual.
      let dayInput = picker.querySelector(`[name="whenDay"][value="${day}"]`);
      if (!dayInput) {
        const label = document.createElement('label');
        label.className = 'when-day';
        label.innerHTML = '<input type="radio" name="whenDay"><span><b></b><small></small></span>';
        label.querySelector('input').value = day;
        label.querySelector('b').textContent = title || day;
        label.querySelector('small').textContent = sub || '';
        picker.querySelector('.when-days').prepend(label);
        dayInput = label.querySelector('input');
        const group = document.createElement('div');
        group.className = 'when-times';
        group.setAttribute('role', 'radiogroup');
        group.dataset.whenTimes = day;
        picker.querySelector('[data-when-later]').append(group);
      }
      const group = picker.querySelector(`[data-when-times="${day}"]`);
      let timeInput = group.querySelector(`[name="whenTime"][value="${time}"]`);
      if (!timeInput) {
        const label = document.createElement('label');
        label.className = 'when-time';
        label.innerHTML = '<input type="radio" name="whenTime"><span></span>';
        label.querySelector('input').value = time;
        label.querySelector('span').textContent = window.clockLabel ? window.clockLabel(time, false) : time;
        group.prepend(label);
        timeInput = label.querySelector('input');
      }
      picker.querySelector('[name="when"][value="later"]').checked = true;
      picker.querySelector('[name="when"][value="later"]').disabled = false;
      picker.querySelectorAll('[name="whenDay"]').forEach((r) => { r.checked = r === dayInput; });
      timeInput.checked = true;
    }
    slotEl.append(picker);
    window.initWhenPicker?.(picker);
  };
  details?.addEventListener('toggle', () => { if (details.open) build(); });
  if (details?.open) build();
});

// Campos de hora (abrir/cerrar caja): el navegador los muestra en 12 h o 24 h según la PC.
// Al lado se aclara siempre la hora elegida con a. m. / p. m. para que no se confunda 00:30 con 12:30.
document.querySelectorAll('input[type="time"]').forEach((input) => {
  const hint = document.createElement('strong');
  hint.className = 'time-hint';
  hint.setAttribute('aria-live', 'polite');
  (input.closest('.time-row') || input).after(hint);
  const update = () => { hint.textContent = input.value ? `= ${window.clockLabel(input.value)}` : ''; };
  input.addEventListener('input', update);
  input.addEventListener('change', update);
  input.closest('.time-row')?.querySelector('[data-now]')?.addEventListener('click', () => setTimeout(update));
  update();
});

// --- Propina: "El vuelto es X, ¿cuánto le queda al repartidor?" (de 0 a todo el vuelto; nunca más ni negativo) ---
const tipModal = document.getElementById('tip-modal');
if (tipModal) {
  const $t = (sel) => tipModal.querySelector(sel);
  const form = $t('[data-tip-form]');
  const amount = $t('[data-tip-amount]');
  const courier = $t('[data-tip-courier]');
  const errorBox = $t('[data-tip-error]');
  const ok = $t('[data-tip-ok]');
  let change = 0;
  // Los nombres sugeridos (datalist) son solo los repartidores del turno actual: al cerrar la caja se borran.

  /** Lee el monto: null si está vacío, NaN si no es un número. */
  const read = () => {
    const raw = amount.value.trim();
    if (!raw) return null;
    return raw.startsWith('-') ? -1 : Number(raw.replace(',', '.'));
  };
  const refresh = () => {
    const tip = read();
    let error = '';
    const named = Boolean(courier.value.trim());
    if (tip !== null && !Number.isFinite(tip)) error = 'Escribí un número.';
    else if (tip !== null && tip < 0) error = 'No puede ser negativa.';
    else if (tip !== null && tip > change) error = `No puede ser más que el vuelto (${money.format(change)}).`;
    errorBox.hidden = !error;
    errorBox.textContent = error ? `⚠ ${error}` : '';
    amount.classList.toggle('is-invalid', Boolean(error));
    const valid = tip !== null && !error;
    const rest = valid ? Math.round((change - tip) * 100) / 100 : change;
    $t('[data-tip-rest]').textContent = money.format(rest);
    $t('[data-tip-rest-box]').hidden = !valid || rest === 0 || tip === 0;
    const restMode = 'transferencia'; // con propina, el resto del vuelto siempre se transfiere
    const sum = $t('[data-tip-summary]');
    sum.hidden = !valid;
    if (valid) {
      sum.textContent = tip === 0
        ? 'Sin propina: todo el vuelto se le transfiere al cliente.'
        : [`🛵 ${money.format(tip)} para el repartidor: se descuenta del arqueo.`,
          rest > 0 && (restMode === 'transferencia' ? `💳 ${money.format(rest)} se le transfieren al cliente (ese efectivo queda en la caja).` : `💵 ${money.format(rest)} devuelto en efectivo al cliente.`)].filter(Boolean).join(' ');
    }
    ok.disabled = Boolean(error);
    if (named && /nombre/.test(errorBox.textContent) && !error) errorBox.hidden = true;
  };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tip-open]');
    if (!btn) return;
    // Es un enlace al formulario del pedido: acá se abre el popup en la misma página.
    e.preventDefault();
    try { openTip(btn); } catch (err) { console.error(err); location.href = btn.href; }
  });
  const openTip = (btn) => {
    change = Number(btn.dataset.change);
    form.action = btn.dataset.action;
    form.elements.back.value = btn.dataset.tipBack;
    amount.max = String(change);
    $t('[data-tip-number]').textContent = btn.dataset.number;
    $t('[data-tip-change]').textContent = money.format(change);
    $t('[data-tip-max]').textContent = money.format(change);
    amount.value = btn.dataset.tip || '';
    courier.value = btn.dataset.courier || '';
    // Atajos: montos redondos menores al vuelto, la mitad y todo el vuelto.
    const opts = [...new Set([500, 1000, 2000, Math.round(change / 2), change].filter((n) => n > 0 && n <= change))].sort((a, b) => a - b);
    $t('[data-tip-chips]').innerHTML = opts.map((n) => `<button type="button" class="chip" data-tip-chip="${n}">${n === change ? "Todo el vuelto · " : ""}${money.format(n)}</button>`).join('');
    ok.textContent = 'Confirmar propina';
    refresh();
    if (typeof tipModal.showModal === 'function') tipModal.showModal();
    else { tipModal.setAttribute('open', ''); tipModal.classList.add('is-fallback'); } // navegadores viejos sin <dialog>
    (courier.value ? amount : courier).focus();
  };
  const closeTip = () => { if (typeof tipModal.close === 'function') tipModal.close(); else { tipModal.removeAttribute('open'); tipModal.classList.remove('is-fallback'); } };
  $t('[data-tip-chips]').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-tip-chip]');
    if (chip) { amount.value = chip.dataset.tipChip; refresh(); amount.focus(); }
  });
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  form.addEventListener('submit', (e) => {
    refresh();
    if (!courier.value.trim() && read() !== 0) {
      e.preventDefault();
      errorBox.hidden = false; errorBox.textContent = '⚠ Poné el nombre del repartidor.';
      courier.focus();
      return;
    }
    if (ok.disabled || read() === null) {
      e.preventDefault();
      if (read() === null) { errorBox.hidden = false; errorBox.textContent = '⚠ Poné el monto de la propina (0 si no hay).'; }
      amount.focus();
      return;
    }
    ok.disabled = true;
    ok.textContent = 'Guardando…';
  });
  $t('[data-tip-cancel]').addEventListener('click', closeTip);
  tipModal.addEventListener('click', (e) => { if (e.target === tipModal) closeTip(); });
}

// Arqueo cerrado: 'ver propinas' despliega el detalle de propinas de esa caja.
document.querySelectorAll('a[data-open-tips][href^="#"]').forEach((a) => a.addEventListener('click', () => { const d = document.querySelector(a.getAttribute('href')); if (d) d.open = true; }));

// Popups genéricos (<dialog>): data-dialog-open="id" lo abre, data-dialog-close lo cierra.
document.querySelectorAll('[data-dialog-open]').forEach((btn) => btn.addEventListener('click', () => {
  const dlg = document.getElementById(btn.dataset.dialogOpen);
  if (!dlg) return;
  if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
}));
document.querySelectorAll('[data-dialog-close]').forEach((btn) => btn.addEventListener('click', () => {
  const dlg = btn.closest('dialog');
  if (dlg.close) dlg.close(); else dlg.removeAttribute('open');
}));

// Tabla de pedidos del arqueo: barra de arriba para moverse de izquierda a derecha + columnas que se achican a mano.
document.querySelectorAll('[data-table-scroll]').forEach((wrap) => {
  const table = wrap.querySelector('table');
  const bar = wrap.previousElementSibling && wrap.previousElementSibling.matches('[data-table-topbar]') ? wrap.previousElementSibling : null;
  const sync = () => {
    if (!bar) return;
    bar.hidden = table.offsetWidth <= wrap.clientWidth + 1;
    bar.firstElementChild.style.width = table.offsetWidth + 'px';
    bar.scrollLeft = wrap.scrollLeft;
  };
  if (bar) {
    bar.addEventListener('scroll', () => { if (wrap.scrollLeft !== bar.scrollLeft) wrap.scrollLeft = bar.scrollLeft; });
    wrap.addEventListener('scroll', () => { if (bar.scrollLeft !== wrap.scrollLeft) bar.scrollLeft = wrap.scrollLeft; });
    window.addEventListener('resize', sync);
  }
  sync();

  if (!table.matches('[data-resizable]')) return;
  const ths = [...table.querySelectorAll('thead th')];
  // La primera vez que se arrastra, se fijan los anchos actuales para que cada columna se pueda mover sola.
  // Ancho mínimo de cada columna: lo que ocupa su contenido sin partirse (palabras, montos y botones enteros).
  let mins = [];
  const freeze = () => {
    if (table.style.tableLayout === 'fixed') return;
    const widths = ths.map((th) => th.offsetWidth);
    table.style.width = '1px';
    mins = ths.map((th) => Math.ceil(th.getBoundingClientRect().width));
    table.style.width = '';
    ths.forEach((th, i) => { th.style.width = widths[i] + 'px'; });
    table.style.width = widths.reduce((a, b) => a + b, 0) + 'px';
    table.style.tableLayout = 'fixed';
  };
  const reset = () => {
    ths.forEach((th) => { th.style.width = ''; });
    table.style.width = ''; table.style.tableLayout = '';
    sync();
  };
  ths.filter((th) => th.dataset.noResize === undefined).forEach((th) => {
    const grip = document.createElement('span');
    grip.className = 'col-resizer';
    grip.title = 'Arrastrá para cambiar el ancho (doble clic: tamaño original)';
    th.appendChild(grip);
    grip.addEventListener('dblclick', reset);
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      freeze();
      const startX = e.clientX;
      const startW = th.offsetWidth;
      const startTable = table.offsetWidth;
      grip.classList.add('is-drag');
      grip.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const w = Math.max(mins[ths.indexOf(th)] || 48, startW + ev.clientX - startX);
        th.style.width = w + 'px';
        table.style.width = (startTable + w - startW) + 'px';
        sync();
      };
      const up = () => {
        grip.classList.remove('is-drag');
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
  });
});

// Tarjetas de pedidos colapsadas: se ve el resumen y, al tocar el encabezado o el resumen, se despliega el detalle.
// Las que dejaste abiertas siguen abiertas cuando la página se actualiza sola; después de una acción (aceptar,
// marcar pago...) la tarjeta en la que estabas vuelve abierta.
(() => {
  const cards = [...document.querySelectorAll('.order[id^="pedido-"]')].filter((c) => c.querySelector('[data-order-toggle]'));
  if (!cards.length) return;
  let open = [];
  try { open = JSON.parse(sessionStorage.getItem('ordersOpen') || '[]'); } catch { /* nada */ }
  const save = () => { try { sessionStorage.setItem('ordersOpen', JSON.stringify(open.slice(-60))); } catch { /* nada */ } };
  const setOpen = (card, on) => {
    card.classList.toggle('is-open', on);
    card.querySelector('[data-order-toggle]').setAttribute('aria-expanded', String(on));
    open = open.filter((id) => id !== card.id);
    if (on) open.push(card.id);
  };
  const target = window.location.hash.slice(1);
  for (const card of cards) {
    if (open.includes(card.id) || card.id === target) setOpen(card, true);
    card.addEventListener('click', (e) => {
      // Solo el encabezado y el resumen abren/cierran; el teléfono, el tacho y los demás botones hacen lo suyo.
      if (!e.target.closest('.order-head, .order-summary') || e.target.closest('a, button, form, input, summary')) return;
      setOpen(card, !card.classList.contains('is-open'));
      save();
    });
    card.querySelector('[data-order-toggle]').addEventListener('keydown', (e) => {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.target !== e.currentTarget) return;
      e.preventDefault();
      setOpen(card, !card.classList.contains('is-open'));
      save();
    });
  }
  save();
})();

// Lista de pedidos con barra de desplazamiento propia: ocupa hasta el borde de abajo de la pantalla y
// recuerda dónde estabas cuando la página se actualiza sola o después de tocar un botón de una tarjeta.
(() => {
  const box = document.querySelector('[data-orders-scroll]');
  if (!box) return;
  const fit = () => document.documentElement.style.setProperty('--orders-top', `${Math.round(box.getBoundingClientRect().top + window.scrollY)}px`);
  fit();
  window.addEventListener('resize', fit);

  const params = new URLSearchParams(window.location.search);
  const key = `ordersScroll:${['filtro', 'canal', 'dia', 'mes'].map((k) => params.get(k) || '').join('|')}`;
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { /* nada */ }
  const target = window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null;
  const reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  if (saved && (reloaded || (!target && Date.now() - saved.at < 15000))) box.scrollTop = saved.top; // misma lista: sigue donde estaba
  else if (target && box.contains(target)) target.scrollIntoView({ block: 'nearest' });              // vuelve de una acción: muestra esa tarjeta

  let timer = null;
  const remember = () => { timer = null; try { sessionStorage.setItem(key, JSON.stringify({ top: box.scrollTop, at: Date.now() })); } catch { /* nada */ } };
  box.addEventListener('scroll', () => { if (!timer) timer = setTimeout(remember, 150); }, { passive: true });
  window.addEventListener('pagehide', remember);
})();

// Comandera: manda un PDF (ticket y/o comanda) directo al cuadro de impresión, sin salir de la pantalla.
// Si el navegador no deja imprimir desde acá, lo abre en otra pestaña para imprimirlo a mano.
function printPdf(url) {
  document.getElementById('print-frame')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'print-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
  frame.addEventListener('load', () => {
    // Un respiro para que el visor de PDF termine de cargar el documento.
    setTimeout(() => {
      try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { window.open(url, '_blank'); }
    }, 400);
  });
  frame.src = url;
  document.body.appendChild(frame);
}
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-print-pdf]');
  if (!link) return;
  e.preventDefault();
  printPdf(link.href);
});
// Después de aceptar un pedido, adelantarlo a cocina o crear una comanda, la página vuelve con ?imprimir=<qué>-<id>:
// se imprime una sola vez y se saca de la dirección (así no vuelve a imprimirse cuando la pantalla se actualiza sola).
(() => {
  const params = new URLSearchParams(window.location.search);
  const m = /^(todo|comanda|suelta)-([A-F0-9]{8})$/.exec(params.get('imprimir') || '');
  if (!params.has('imprimir')) return;
  params.delete('imprimir');
  window.history.replaceState(null, '', `${window.location.pathname}?${params}${window.location.hash}`);
  if (!m) return;
  const [, what, id] = m;
  printPdf(what === 'suelta' ? `${BASE}/comandas/${id}/comanda.pdf` : `${BASE}/pedidos/${id}/ticket.pdf${what === 'comanda' ? '?solo=comanda' : ''}`);
})();
