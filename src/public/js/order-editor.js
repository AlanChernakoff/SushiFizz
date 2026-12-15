// Editor de pedidos: buscar productos/promos, elegir cantidad, salsas y cubiertos con desplegables,
// quitar líneas con X y ver el total al momento. El servidor vuelve a validar y calcular todo al guardar.
(() => {
  const root = document.querySelector('[data-order-editor]');
  if (!root || root.dataset.ready) return;
  root.dataset.ready = '1';

  const money = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
  const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const read = (sel) => JSON.parse(root.querySelector(sel).textContent || 'null');
  const catalog = read('[data-editor-catalog]');
  const byKey = new Map(catalog.items.map((i) => [i.key, i]));
  const keyOf = (l) => `${l.itemType}:${l.itemId}:${l.variantId || 'unica'}`;
  const optionPrice = new Map([...catalog.sauces, ...catalog.cutlery].map((o) => [o.id, o.price || 0]));
  const optionName = new Map([...catalog.sauces, ...catalog.cutlery].map((o) => [o.id, o.name]));

  const form = root.closest('form');
  const $ = (sel) => root.querySelector(sel);
  const search = $('[data-editor-search]');
  const results = $('[data-editor-results]');
  const config = $('[data-editor-config]');
  const list = $('[data-editor-lines]');
  const hidden = $('[data-editor-items]');
  const fee = Number(root.dataset.fee) || 0;

  // Misma regla que el servidor: 2 de cada salsa/cubierto cada 10 piezas (sin piezas: 2 por unidad).
  const maxPerType = (item, qty) => {
    if (!item || item.extras === false) return 0;
    return 2 * Math.max(item.pieces ? Math.ceil((item.pieces * qty) / 10) : qty, 0);
  };
  const extrasCost = (l) => [...Object.entries(l.sauces || {}), ...Object.entries(l.cutlery || {})]
    .reduce((acc, [id, n]) => acc + (optionPrice.get(id) || 0) * n, 0);
  const describeCounts = (counts, none) => {
    const parts = Object.entries(counts || {}).filter(([, n]) => n > 0).map(([id, n]) => `${n}× ${optionName.get(id) || id}`);
    return parts.length ? parts.join(', ') : none;
  };

  // Líneas: las que vienen del pedido traen nombre y total del servidor; las nuevas se calculan con el menú.
  let lines = (read('[data-editor-initial]') || []).map((l) => {
    const item = byKey.get(keyOf(l));
    return { ...l, name: l.name || item?.name || 'Producto', fromServer: Boolean(l.lineTotal !== undefined && l.lineId) };
  });
  const lineTotal = (l) => {
    if (l.fromServer) return l.lineTotal;
    const item = byKey.get(keyOf(l));
    return (item ? item.price : 0) * l.quantity + extrasCost(l);
  };

  const isDelivery = () => form?.elements.deliveryMethod
    && [...form.querySelectorAll('[name="deliveryMethod"]')].some((r) => (r.type === 'radio' ? r.checked : true) && r.value === root.dataset.delivery);

  function render() {
    list.replaceChildren(...lines.map((l, index) => {
      const li = document.createElement('li');
      li.className = 'editor-line';
      const main = document.createElement('div');
      main.className = 'editor-line-main';
      const title = document.createElement('strong');
      title.textContent = `${l.quantity}× ${l.name}`;
      const detail = document.createElement('small');
      detail.textContent = l.fromServer && l.detail
        ? l.detail
        : `${describeCounts(l.sauces, 'sin salsas')} · ${describeCounts(l.cutlery, 'sin cubiertos')}`;
      main.append(title, detail);
      if (l.notes) { const n = document.createElement('small'); n.textContent = `📝 ${l.notes}`; main.append(n); }
      const price = document.createElement('span');
      price.className = 'editor-line-price';
      price.textContent = money.format(lineTotal(l));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'editor-remove';
      remove.textContent = '✕';
      remove.title = `Quitar ${l.name}`;
      remove.setAttribute('aria-label', `Quitar ${l.name}`);
      remove.addEventListener('click', () => { lines.splice(index, 1); render(); });
      li.append(main, price, remove);
      return li;
    }));
    $('[data-editor-empty]').hidden = lines.length > 0;
    const subtotal = lines.reduce((acc, l) => acc + lineTotal(l), 0);
    const delivery = isDelivery() && lines.length ? fee : 0;
    $('[data-editor-subtotal]').textContent = money.format(subtotal);
    $('[data-editor-fee-row]').hidden = !delivery;
    $('[data-editor-total]').textContent = money.format(subtotal + delivery);
    hidden.value = JSON.stringify(lines.map(({ lineId, itemType, itemId, variantId, quantity, sauces, cutlery, notes }) => ({
      lineId: lineId || null, itemType, itemId, variantId, quantity, sauces, cutlery, notes,
    })));
    root.dataset.total = String(subtotal + delivery);
    root.dataset.subtotal = String(subtotal);
    root.dispatchEvent(new CustomEvent('editor:change', { bubbles: true, detail: { total: subtotal + delivery, count: lines.length } }));
  }
  form?.querySelectorAll('[name="deliveryMethod"]').forEach((r) => r.addEventListener('change', render));

  // --- Buscador ---
  let active = -1;
  let shown = [];
  function showResults() {
    const q = fold(search.value.trim());
    const words = q.split(/\s+/).filter(Boolean);
    shown = catalog.items.filter((i) => words.every((w) => fold(`${i.name} ${i.group}`).includes(w))).slice(0, 40);
    active = shown.length ? 0 : -1;
    results.replaceChildren(...(shown.length ? shown.map((item, i) => {
      const li = document.createElement('li');
      li.role = 'option';
      li.className = `editor-result${i === active ? ' is-active' : ''}`;
      const name = document.createElement('span');
      name.textContent = item.name;
      const group = document.createElement('small');
      group.textContent = item.group;
      const price = document.createElement('b');
      price.textContent = money.format(item.price);
      const left = document.createElement('div');
      left.append(name, group);
      li.append(left, price);
      li.addEventListener('mousedown', (e) => { e.preventDefault(); pick(item); });
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'editor-result-none', textContent: 'No hay productos con ese nombre' })]));
    results.hidden = false;
  }
  const highlight = () => results.querySelectorAll('.editor-result').forEach((li, i) => {
    li.classList.toggle('is-active', i === active);
    if (i === active) li.scrollIntoView({ block: 'nearest' });
  });
  search.addEventListener('input', showResults);
  // Después de agregar un producto el foco vuelve al buscador, pero el listado queda cerrado:
  // se abre de nuevo al escribir o al tocar el buscador.
  let quietFocus = false;
  search.addEventListener('focus', () => { if (quietFocus) { quietFocus = false; return; } showResults(); });
  search.addEventListener('click', () => { if (results.hidden) showResults(); });
  search.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 120));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      highlight();
    } else if (e.key === 'Enter') {
      e.preventDefault(); // nunca envía el formulario desde el buscador
      if (shown[active]) pick(shown[active]);
    } else if (e.key === 'Escape') {
      results.hidden = true;
    }
  });

  // --- Al elegir un producto: cantidad, salsas y cubiertos (desplegables) ---
  function select(name, max, value, labelText, hint) {
    const label = document.createElement('label');
    label.className = 'editor-select';
    const span = document.createElement('span');
    span.textContent = labelText;
    if (hint) { const s = document.createElement('small'); s.textContent = hint; span.append(' ', s); }
    const sel = document.createElement('select');
    sel.name = name;
    sel.dataset.editorOpt = '1';
    for (let n = 0; n <= max; n++) sel.append(new Option(String(n), String(n), false, n === Math.min(value, max)));
    label.append(span, sel);
    return label;
  }

  function pick(item) {
    results.hidden = true;
    search.value = '';
    const state = { qty: 1, sauces: {}, cutlery: {} };
    const build = () => {
      const max = maxPerType(item, state.qty);
      config.replaceChildren();
      const head = document.createElement('div');
      head.className = 'editor-config-head';
      const title = document.createElement('strong');
      title.textContent = item.name;
      const price = document.createElement('span');
      price.textContent = `${money.format(item.price)} c/u`;
      head.append(title, price);

      const grid = document.createElement('div');
      grid.className = 'editor-config-grid';
      const qty = document.createElement('label');
      qty.className = 'editor-select editor-qty';
      const qtyText = document.createElement('span');
      qtyText.textContent = item.pieces ? `Cantidad (${item.pieces} piezas c/u)` : 'Cantidad';
      const qtySel = document.createElement('select');
      for (let n = 1; n <= 20; n++) qtySel.append(new Option(String(n), String(n), false, n === state.qty));
      qtySel.addEventListener('change', () => { state.qty = Number(qtySel.value); keep(); build(); });
      qty.append(qtyText, qtySel);
      grid.append(qty);

      const groups = document.createElement('div');
      groups.className = 'editor-config-groups';
      if (!max) {
        const p = document.createElement('p');
        p.className = 'muted small';
        p.textContent = 'No lleva salsas ni cubiertos.';
        groups.append(p);
      } else {
        const make = (title2, opts, key) => {
          const box = document.createElement('fieldset');
          box.className = 'editor-config-group';
          const legend = document.createElement('legend');
          legend.textContent = `${title2} (hasta ${max} de cada una)`;
          box.append(legend, ...opts.map((o) => select(`${key}:${o.id}`, max, state[key][o.id] || 0, o.name, o.price ? `+${money.format(o.price)} c/u` : '')));
          return box;
        };
        groups.append(make('Salsas', catalog.sauces, 'sauces'), make('Cubiertos', catalog.cutlery, 'cutlery'));
      }

      const notes = document.createElement('input');
      notes.type = 'text';
      notes.maxLength = 200;
      notes.placeholder = 'Aclaración (opcional): sin sésamo, cortado en 8…';
      notes.className = 'editor-notes';
      notes.value = state.notes || '';
      notes.addEventListener('input', () => { state.notes = notes.value; });
      notes.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });

      const actions = document.createElement('div');
      actions.className = 'editor-config-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn';
      cancel.textContent = 'Cancelar';
      cancel.addEventListener('click', close);
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'btn btn-primary';
      ok.dataset.editorAdd = '1';
      const preview = () => { keep(); ok.textContent = `Agregar · ${money.format(item.price * state.qty + extrasCost(state))}`; };
      ok.addEventListener('click', add);
      actions.append(cancel, ok);

      config.append(head, grid, groups, notes, actions);
      config.querySelectorAll('[data-editor-opt]').forEach((s) => s.addEventListener('change', preview));
      preview();
      config.hidden = false;
      qtySel.focus();
    };
    // Lee los desplegables (y recorta al máximo si bajó la cantidad).
    const keep = () => {
      const max = maxPerType(item, state.qty);
      config.querySelectorAll('[data-editor-opt]').forEach((s) => {
        const [key, id] = s.name.split(':');
        const n = Math.min(Number(s.value) || 0, max);
        if (n) state[key][id] = n; else delete state[key][id];
      });
      ['sauces', 'cutlery'].forEach((k) => Object.keys(state[k]).forEach((id) => { state[k][id] = Math.min(state[k][id], max); if (!state[k][id]) delete state[k][id]; }));
    };
    const add = () => {
      keep();
      lines.push({
        lineId: null, itemType: item.itemType, itemId: item.itemId, variantId: item.variantId, name: item.name,
        quantity: state.qty, sauces: { ...state.sauces }, cutlery: { ...state.cutlery }, notes: (state.notes || '').trim(),
      });
      close();
      render();
      list.lastElementChild?.classList.add('is-new');
      results.hidden = true;
      quietFocus = document.activeElement !== search;
      search.focus();
    };
    build();
  }
  function close() { config.hidden = true; config.replaceChildren(); }

  // No dejar guardar un pedido vacío.
  form?.addEventListener('submit', (e) => {
    if (!lines.length) {
      e.preventDefault();
      window.alert('Agregá al menos un producto al pedido.');
      search.focus();
    }
  });

  render();
})();
