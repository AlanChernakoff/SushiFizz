// Mejoras progresivas: la página funciona sin JS, esto solo la hace más ágil.
const fmt = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });

// Carrito: enviar cambio de cantidad automáticamente
document.querySelectorAll('[data-autosubmit]').forEach((input) => {
  input.addEventListener('change', () => input.form.submit());
});

// Checkout: mostrar dirección y recalcular total según delivery/retiro (el servidor recalcula igual)
const form = document.getElementById('checkout-form');
const summary = document.querySelector('[data-summary]');
if (form && summary) {
  const address = form.querySelector('[data-show-when-delivery]');
  const update = () => {
    const isDelivery = form.deliveryMethod.value === summary.dataset.delivery;
    address.hidden = !isDelivery;
    const subtotal = Number(summary.dataset.subtotal);
    const fee = isDelivery ? Number(summary.dataset.fee) : 0;
    summary.innerHTML = `
      <div class="summary">
        <div class="row"><span>Subtotal</span><span>${fmt.format(subtotal)}</span></div>
        ${fee ? `<div class="row"><span>Envío</span><span>${fmt.format(fee)}</span></div>` : ''}
        <div class="row total"><span>Total</span><span>${fmt.format(subtotal + fee)}</span></div>
      </div>`;
  };
  form.addEventListener('change', update);
  update();
}

// Menú: abrir el detalle en un popup en lugar de navegar. Sin JS, la tarjeta lleva a la página de detalle.
const modal = document.getElementById('item-modal');
const lightbox = document.getElementById('image-lightbox');
if (modal && lightbox) {
  const body = modal.querySelector('[data-modal-body]');
  const lightboxImg = lightbox.querySelector('[data-lightbox-img]');

  const openItem = async (url) => {
    body.innerHTML = '<p class="modal-loading">Cargando…</p>';
    if (!modal.open) modal.showModal();
    try {
      const res = await fetch(url, { headers: { Accept: 'text/html' } });
      if (!res.ok) throw new Error(res.status);
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const panel = doc.querySelector('main .panel');
      if (!panel) throw new Error('sin detalle');
      body.replaceChildren(...panel.childNodes);
      body.querySelectorAll('[data-item-form]').forEach(refreshItemForm);
      const img = body.querySelector('.detail-img');
      if (img) {
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.title = 'Ver imagen completa';
      }
    } catch {
      window.location.href = url; // si falla el popup, se usa la página de detalle
    }
  };

  document.addEventListener('click', (e) => {
    const card = e.target.closest('.card[data-detail-url]');
    if (!card || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    openItem(card.dataset.detailUrl);
  });
  document.addEventListener('keydown', (e) => {
    const card = e.target.closest?.('.card[data-detail-url]');
    if (card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openItem(card.dataset.detailUrl);
    }
  });

  const openImage = (img) => {
    lightboxImg.src = img.currentSrc || img.src;
    lightboxImg.alt = img.alt;
    lightbox.showModal();
  };
  body.addEventListener('click', (e) => {
    const img = e.target.closest('.detail-img');
    if (img) openImage(img);
  });
  body.addEventListener('keydown', (e) => {
    const img = e.target.closest('.detail-img');
    if (img && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openImage(img); }
  });

  // Cerrar con la X o tocando fuera (el fondo es el propio <dialog>). Esc lo maneja el navegador.
  [modal, lightbox].forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || e.target.closest('[data-close]') || dlg === lightbox) dlg.close();
    });
  });
  modal.addEventListener('close', () => { body.replaceChildren(); });
}

// Pedido: popup de pago con resumen, número de orden y alias.
const payModal = document.getElementById('pay-modal');
if (payModal) {
  document.querySelectorAll('[data-open-pay]').forEach((btn) => btn.addEventListener('click', () => payModal.showModal()));
  if (payModal.hasAttribute('data-auto-open')) payModal.showModal();
  payModal.addEventListener('click', (e) => {
    if (e.target === payModal || e.target.closest('[data-close]')) payModal.close();
  });
  const copyBtn = payModal.querySelector('[data-copy-alias]');
  copyBtn?.addEventListener('click', async () => {
    const alias = payModal.querySelector('[data-alias]').textContent.trim();
    try {
      await navigator.clipboard.writeText(alias);
      copyBtn.textContent = '¡Copiado!';
    } catch {
      window.getSelection().selectAllChildren(payModal.querySelector('[data-alias]'));
      copyBtn.textContent = 'Seleccionado';
    }
    setTimeout(() => { copyBtn.textContent = 'Copiar'; }, 2000);
  });
}

// Pedido: recargar cuando el local cambia el estado (sin interrumpir si el popup de pago está abierto).
if (new URLSearchParams(window.location.search).has('nuevo')) window.history.replaceState(null, '', window.location.pathname);
const orderPanel = document.querySelector('[data-order-status-url]');
if (orderPanel) {
  const { orderStatusUrl, orderVersion } = orderPanel.dataset;
  setInterval(async () => {
    if (payModal?.open) return;
    try {
      const res = await fetch(orderStatusUrl, { headers: { Accept: 'application/json' } });
      if (res.status === 404) { window.location.reload(); return; } // el local borró el pedido
      if (!res.ok) return;
      const { version } = await res.json();
      if (String(version) !== orderVersion) window.location.reload();
    } catch { /* se reintenta */ }
  }, 8000);
}

// Mis pedidos: recargar cuando cambia el estado de cualquiera de los pedidos de este navegador.
const minePanel = document.querySelector('[data-my-orders-url]');
if (minePanel) {
  const { myOrdersUrl, myOrdersVersion } = minePanel.dataset;
  setInterval(async () => {
    if (typeof payModal !== 'undefined' && payModal?.open) return;
    try {
      const res = await fetch(myOrdersUrl, { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const { version } = await res.json();
      if (String(version) !== myOrdersVersion) window.location.reload();
    } catch { /* se reintenta */ }
  }, 8000);
}

// Detalle de producto: cantidad y salsas/cubiertos con − / +.
// Tope: 2 de cada tipo cada 10 piezas (el servidor lo vuelve a controlar).
function refreshItemForm(form) {
  const qtyInput = form.querySelector('[data-qty]');
  const qty = Math.max(1, Number.parseInt(qtyInput.value, 10) || 1);
  const variant = form.querySelector('input[name="variantId"]:checked');
  const pieces = Number(variant?.dataset.pieces || form.dataset.pieces) || 0;
  const max = form.dataset.extras === 'false' ? 0 : 2 * (pieces ? Math.ceil((pieces * qty) / 10) : qty);

  form.querySelectorAll('[data-allow]').forEach((el) => { el.textContent = max; });
  form.querySelectorAll('[data-extra]').forEach((input) => {
    input.max = max;
    const n = Number.parseInt(input.value, 10) || 0;
    if (n > max) input.value = max;
    if (n < 0) input.value = 0;
  });

  const hint = form.querySelector('[data-qty-hint]');
  if (hint && pieces) {
    const unit = qty === 1 ? form.dataset.unit : form.dataset.units;
    hint.innerHTML = `${qty} ${unit} × ${pieces} piezas = <strong>${qty * pieces} piezas</strong>`;
  }
  form.querySelectorAll('[data-step]').forEach((btn) => {
    const input = btn.parentElement.querySelector('input');
    const n = Number.parseInt(input.value, 10) || 0;
    btn.disabled = Number(btn.dataset.step) < 0 ? n <= Number(input.min) : n >= Number(input.max);
  });
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-item-form] [data-step]');
  if (!btn) return;
  const input = btn.parentElement.querySelector('input');
  const next = (Number.parseInt(input.value, 10) || 0) + Number(btn.dataset.step);
  input.value = Math.min(Number(input.max), Math.max(Number(input.min), next));
  refreshItemForm(btn.closest('[data-item-form]'));
});
document.addEventListener('input', (e) => {
  const form = e.target.closest?.('[data-item-form]');
  if (form) refreshItemForm(form);
});
document.querySelectorAll('[data-item-form]').forEach(refreshItemForm);

// Checkout: "Pagar" no envía directo. 1) confirmación breve; 2) si es efectivo, "¿con cuánto abonás?".
// Sin JS el formulario se envía igual (el servidor valida todo).
const checkoutForm = document.querySelector('[data-checkout]');
if (checkoutForm) {
  const confirmModal = document.getElementById('confirm-modal');
  const cashModal = document.getElementById('cash-modal');
  const summaryEl = document.querySelector('[data-summary]');
  const cashInput = cashModal.querySelector('[data-cash-input]');
  const cashConfirm = cashModal.querySelector('[data-cash-confirm]');
  const cashChange = cashModal.querySelector('[data-cash-change]');
  const parseAmount = (raw) => {
    let s = String(raw || '').replace(/[$\s]/g, '');
    if (!s) return null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const total = () => {
    const isDelivery = checkoutForm.deliveryMethod.value === summaryEl.dataset.delivery;
    return Number(summaryEl.dataset.subtotal) + (isDelivery ? Number(summaryEl.dataset.fee) : 0);
  };
  let confirmed = false;

  [confirmModal, cashModal].forEach((dlg) => dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  }));

  checkoutForm.addEventListener('submit', (e) => {
    if (confirmed) return;
    e.preventDefault();
    if (!checkoutForm.reportValidity()) return;
    const isCash = checkoutForm.paymentMethod.value === 'efectivo';
    const whenText = checkoutForm.dataset.when ? ` para <strong>${checkoutForm.dataset.when.replace(/^./, (c) => c.toLowerCase())}</strong>` : '';
    confirmModal.querySelector('[data-confirm-text]').innerHTML =
      `Comprás <strong>${checkoutForm.dataset.items}</strong>${whenText} y pagás ${isCash ? 'en <strong>efectivo</strong>' : 'por <strong>transferencia</strong>'}.`;
    confirmModal.querySelector('[data-confirm-total]').textContent = fmt.format(total());
    confirmModal.showModal();
  });

  const send = () => { confirmed = true; checkoutForm.requestSubmit ? checkoutForm.requestSubmit() : checkoutForm.submit(); };

  confirmModal.querySelector('[data-confirm-yes]').addEventListener('click', () => {
    confirmModal.close();
    checkoutForm.transferPart.value = '';
    if (checkoutForm.paymentMethod.value !== 'efectivo') { checkoutForm.cashGiven.value = ''; send(); return; }
    // Efectivo: sugerencias de billetes (pago justo y redondeos hacia arriba).
    const t = total();
    cashModal.querySelector('[data-cash-total]').textContent = fmt.format(t);
    const options = [...new Set([t, ...[1000, 5000, 10000, 20000].map((step) => Math.ceil(t / step) * step)])].filter((n) => n >= t).slice(0, 4);
    cashModal.querySelector('[data-cash-quick]').innerHTML = options
      .map((n, i) => `<button type="button" class="chip" data-amount="${n}">${i === 0 ? 'Pago justo' : fmt.format(n)}</button>`).join('');
    cashInput.value = '';
    updateChange();
    cashModal.showModal();
    cashInput.focus();
  });

  // Si no alcanza: avisa y ofrece pagar el resto por transferencia (efectivo + transferencia).
  const splitBox = cashModal.querySelector('[data-cash-split]');
  let splitOn = false;
  splitBox.querySelector('[data-split-yes]').addEventListener('click', () => { splitOn = !splitOn; updateChange(true); });
  function updateChange(keepSplit = false) {
    const t = total();
    const given = parseAmount(cashInput.value);
    if (!keepSplit) splitOn = false;
    const short = given !== null && given > 0 && given < t;
    splitBox.hidden = !short;
    splitBox.classList.toggle('is-on', splitOn && short);
    cashConfirm.disabled = given === null || (given < t && !(short && splitOn));
    cashConfirm.textContent = short && splitOn ? `Confirmar: ${fmt.format(given)} efectivo + ${fmt.format(t - given)} transferencia` : 'Confirmar pedido';
    if (given === null) { cashChange.textContent = ''; cashChange.className = 'cash-change'; return; }
    if (given < t) {
      cashChange.textContent = `⚠ No alcanza: faltan ${fmt.format(t - given)} para el total`;
      cashChange.className = 'cash-change is-short';
      splitBox.querySelector('[data-split-cash]').textContent = fmt.format(given);
      splitBox.querySelector('[data-split-transfer]').textContent = fmt.format(t - given);
      splitBox.querySelector('[data-split-yes]').textContent = splitOn ? '✓ Pago dividido · deshacer' : 'Pagar el resto por transferencia';
      return;
    }
    cashChange.textContent = given === t ? 'Pagás justo, sin vuelto 👍' : `Tu vuelto: ${fmt.format(given - t)}`;
    cashChange.className = 'cash-change is-ok';
  }
  cashInput.addEventListener('input', updateChange);
  cashInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!cashConfirm.disabled) cashConfirm.click(); } });
  cashModal.querySelector('[data-cash-quick]').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-amount]');
    if (!chip) return;
    cashInput.value = new Intl.NumberFormat('es-AR').format(Number(chip.dataset.amount));
    updateChange();
  });
  cashConfirm.addEventListener('click', () => {
    const given = parseAmount(cashInput.value);
    checkoutForm.cashGiven.value = String(given);
    checkoutForm.transferPart.value = splitOn && given < total() ? String(Math.round((total() - given) * 100) / 100) : '';
    cashModal.close();
    send();
  });
}

// Modificar pedido (cliente): dirección según delivery/retiro y total en el botón de guardar.
const clientEditForm = document.querySelector('[data-order-form-client]');
let clientSplitOn = false;
if (clientEditForm) {
  const address = clientEditForm.querySelector('[data-show-when-delivery]');
  const editor = clientEditForm.querySelector('[data-order-editor]');
  const totalEl = clientEditForm.querySelector('[data-client-total]');
  const refresh = () => {
    const checked = clientEditForm.querySelector('[name="deliveryMethod"]:checked');
    if (address) address.hidden = checked?.value !== editor.dataset.delivery;
    const total = Number(editor.dataset.total) || 0;
    if (totalEl) totalEl.textContent = fmt.format(total);
    // Efectivo: avisar en el momento si "con cuánto abonás" ya no alcanza para el nuevo total.
    const cash = clientEditForm.querySelector('[data-client-cash]');
    const hint = clientEditForm.querySelector('[data-client-cash-hint]');
    const transferInput = clientEditForm.querySelector('[data-client-transfer]');
    const split = clientEditForm.querySelector('[data-client-split]');
    if (cash && hint) {
      const given = Number(String(cash.value).replace(/[$\s.]/g, '').replace(',', '.'));
      const has = Boolean(cash.value.trim()) && Number.isFinite(given) && given > 0;
      const short = has && given < total;
      if (!short) clientSplitOn = false;
      hint.textContent = !has ? '' : short ? (clientSplitOn ? '' : `⚠ No alcanza para el total (${fmt.format(total)}): faltan ${fmt.format(total - given)}.`)
        : given > total ? `Tu vuelto: ${fmt.format(given - total)}` : 'Pagás justo, sin vuelto';
      hint.classList.toggle('is-short', short && !clientSplitOn);
      // Ofrecer: efectivo lo que tiene + el resto por transferencia.
      split.hidden = !short;
      split.classList.toggle('is-on', clientSplitOn);
      split.querySelector('[data-client-split-text]').innerHTML = clientSplitOn
        ? `✓ Pagás <strong>${fmt.format(given)}</strong> en efectivo y transferís <strong>${fmt.format(total - given)}</strong>.`
        : `Podés pagar ${fmt.format(given)} en efectivo y transferir los ${fmt.format(total - given)} restantes.`;
      split.querySelector('[data-client-split-toggle]').textContent = clientSplitOn ? 'Deshacer' : 'Pagar el resto por transferencia';
      transferInput.value = short && clientSplitOn ? String(Math.round((total - given) * 100) / 100) : '';
    }
  };
  clientEditForm.addEventListener('input', refresh);
  clientEditForm.querySelector('[data-client-split-toggle]')?.addEventListener('click', () => { clientSplitOn = !clientSplitOn; refresh(); });
  clientEditForm.addEventListener('change', refresh);
  clientEditForm.addEventListener('editor:change', refresh);
  refresh();
}

// Modificar pedido (cliente): si el local lo acepta mientras lo está editando, se avisa y se bloquea el guardado.
const lockWatch = document.querySelector('[data-order-form-client][data-status-url]');
if (lockWatch) {
  const editable = ['pendiente', 'reprogramado'];
  const timer = setInterval(async () => {
    try {
      const res = await fetch(lockWatch.dataset.statusUrl, { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const { status } = await res.json();
      if (editable.includes(status)) return;
      clearInterval(timer);
      document.querySelector('[data-locked-notice]').hidden = false;
      lockWatch.querySelectorAll('button[type="submit"]').forEach((b) => { b.disabled = true; });
      lockWatch.classList.add('is-locked');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch { /* se reintenta */ }
  }, 6000);
}

// Link de seguimiento: copiar y compartir (en celulares con "Compartir" nativo).
document.querySelectorAll('[data-track]').forEach((box) => {
  const input = box.querySelector('[data-track-url]');
  const copyBtn = box.querySelector('[data-track-copy]');
  const shareBtn = box.querySelector('[data-track-share]');
  input.addEventListener('focus', () => input.select());
  copyBtn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
    copyBtn.textContent = '✓ Copiado';
    setTimeout(() => { copyBtn.textContent = 'Copiar'; }, 2000);
  });
  if (navigator.share) {
    shareBtn.hidden = false;
    shareBtn.addEventListener('click', () => navigator.share({ title: document.title, url: input.value }).catch(() => {}));
  }
});
