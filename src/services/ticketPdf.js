const PDFDocument = require('pdfkit');
const { formatPrice } = require('../utils/format');

// Comandera: arma el PDF que se imprime (o se descarga) en papel de ticket de 80 mm.
//   · TICKET  → para el cliente / la bolsa: nombre, teléfono, dirección, resumen, total y a qué hora sale.
//   · COMANDA → para cocina: qué hay que preparar y para cuándo, en letra grande, sin precios.
// Cada parte va en su propia hoja, con el alto justo del contenido (la ticketera corta al terminar cada una).

const WIDTH = 226.77; // 80 mm en puntos
const MARGIN = 11;
const INNER = WIDTH - MARGIN * 2;
const pad = (n) => String(n).padStart(2, '0');
const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

/** Las fuentes del PDF solo tienen letras latinas: se quitan emojis y símbolos raros para que no salgan cuadraditos. */
const clean = (text) => String(text ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-')
  .replace(/→/g, '->').replace(/[^\x09\x0A\x20-\x7E -ÿ]/g, '').replace(/[ \t]+/g, ' ').trim();
const money = (n) => clean(formatPrice(n));
/** Hora de cocina, en 24 h: "19:00 hs". */
const hour = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())} hs`;
const dayShort = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
function dayName(d, now = new Date()) {
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  return same(d, now) ? 'Hoy' : same(d, tomorrow) ? 'Mañana' : DAYS[d.getDay()];
}

/** Dibujante: una capa fina sobre pdfkit para escribir de arriba hacia abajo en la columna del ticket. */
function pen(doc) {
  const p = {
    text(text, { size = 9, bold = false, align = 'left', gap = 1.5, indent = 0 } = {}) {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size)
        .text(clean(text), MARGIN + indent, doc.y, { width: INNER - indent, align, lineGap: 0.5 });
      doc.y += gap;
      return p;
    },
    /** Texto a la izquierda y monto a la derecha, en el mismo renglón (el texto baja de renglón si es largo). */
    row(left, right, { size = 9, bold = false, gap = 1.5 } = {}) {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
      const rightText = clean(right);
      const rightWidth = doc.widthOfString(rightText) + 6;
      const y = doc.y;
      doc.text(rightText, MARGIN, y, { width: INNER, align: 'right', lineBreak: false });
      doc.text(clean(left), MARGIN, y, { width: INNER - rightWidth, lineGap: 0.5 });
      doc.y += gap;
      return p;
    },
    line({ dashed = false, gap = 4 } = {}) {
      doc.y += gap - 1;
      doc.moveTo(MARGIN, doc.y).lineTo(WIDTH - MARGIN, doc.y).lineWidth(dashed ? 0.6 : 1);
      if (dashed) doc.dash(2, { space: 2 });
      doc.stroke();
      if (dashed) doc.undash();
      doc.y += gap;
      return p;
    },
    /** Recuadro negro con letra blanca: lo que no se puede pasar por alto (a qué hora sale, PAGADO). */
    banner(text, { size = 13 } = {}) {
      doc.font('Helvetica-Bold').fontSize(size);
      const t = clean(text);
      const h = doc.heightOfString(t, { width: INNER - 10, align: 'center' }) + 9;
      const y = doc.y + 1;
      doc.rect(MARGIN, y, INNER, h).fill('#000');
      doc.fillColor('#fff').text(t, MARGIN + 5, y + 5, { width: INNER - 10, align: 'center' });
      doc.fillColor('#000');
      doc.y = y + h + 5;
      return p;
    },
    space(n = 4) { doc.y += n; return p; },
  };
  return p;
}

/** Arma el PDF: cada sección (función que dibuja) va en una hoja de 80 mm con el alto de su contenido. */
function render(sections, { title }) {
  // 1) Se dibuja en una hoja larguísima para medir cuánto ocupa cada sección.
  const probe = new PDFDocument({ autoFirstPage: false });
  const heights = sections.map((draw) => {
    probe.addPage({ size: [WIDTH, 14000], margin: MARGIN });
    draw(probe, pen(probe));
    return Math.ceil(probe.y + MARGIN + 14);
  });
  probe.end();
  probe.resume();
  // 2) Ahora sí, con el alto justo.
  const doc = new PDFDocument({ autoFirstPage: false, info: { Title: clean(title), Creator: 'Sushi Fizz' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  sections.forEach((draw, i) => {
    doc.addPage({ size: [WIDTH, Math.max(heights[i], 120)], margin: MARGIN });
    draw(doc, pen(doc));
  });
  doc.end();
  return done;
}

// ---------------------------------------------------------------- pedidos
/** "SALE 19:00 hs" + día. Sin horario programado: lo antes posible, con la hora en que entró. */
function whenOf(order, now = new Date()) {
  if (order.wantedFor) {
    const d = new Date(order.wantedFor);
    return { main: `SALE ${hour(d)}`, sub: `${dayName(d, now)} ${dayShort(d)}` };
  }
  const c = new Date(order.createdAt);
  return { main: 'LO ANTES POSIBLE', sub: `Pedido ${dayShort(c)} ${hour(c)}` };
}

/** Total de salsas y cubiertos de todo el pedido: ["5 Soja", "2 Palitos", ...]. */
function extrasOf(lines) {
  const totals = new Map();
  const add = (text) => {
    const m = /^(\d+)\s*[×x]\s*(.+)$/i.exec(String(text || '').trim());
    if (m) totals.set(m[2], (totals.get(m[2]) || 0) + Number(m[1]));
  };
  for (const l of lines || []) {
    (l.sauceNames || []).forEach(add);
    String(l.cutleryName || '').split(',').forEach(add);
  }
  return [...totals].map(([name, n]) => `${n} ${name}`);
}

const isDelivery = (order, config) => order.deliveryMethod === config.deliveryMethods.DELIVERY;

/** Hoja para el cliente / la bolsa. */
function drawTicket(order, config) {
  return (doc, p) => {
    const when = whenOf(order);
    const delivery = isDelivery(order, config);
    p.text(config.storeName, { size: 14, bold: true, align: 'center', gap: 0 })
      .text('TICKET', { size: 8, align: 'center', gap: 3 })
      .text(`Pedido #${order.number}`, { size: 16, bold: true, align: 'center', gap: 0 })
      .text(delivery ? 'DELIVERY' : 'RETIRA EN EL LOCAL', { size: 10, bold: true, align: 'center', gap: 4 })
      .banner(`${when.main}\n${when.sub}`, { size: 13 });
    // Solo si está marcado como pago; si no, no se dice nada del pago.
    if (order.isMarkedPaid) p.banner('PAGADO', { size: 15 });

    p.text(order.customer?.name || 'Sin nombre', { size: 12, bold: true });
    if (order.customer?.phone) p.text(`Tel: ${order.customer.phone}`, { size: 10 });
    p.text(delivery ? `Dirección: ${order.address || 'sin dirección'}` : 'Retira en el local', { size: 10, bold: delivery });
    if (order.notes) p.text(`Nota: ${order.notes}`, { size: 9 });

    p.line();
    for (const l of order.lines || []) {
      p.row(`${l.quantity} x ${l.name}`, money(l.lineTotal), { size: 9.5, gap: 0.5 });
      const extras = [...(l.sauceNames || []), ...(l.cutleryName && l.cutleryName !== 'sin cubiertos' ? [l.cutleryName] : [])].join(', ');
      if (extras) p.text(extras, { size: 7.5, indent: 8, gap: 0.5 });
      if (l.notes) p.text(`Nota: ${l.notes}`, { size: 7.5, indent: 8, gap: 0.5 });
      p.space(2);
    }
    p.line({ dashed: true });
    p.row('Subtotal', money(order.subtotal));
    if (order.deliveryFee) p.row('Envío', money(order.deliveryFee));
    if (order.discountAmount) p.row(`Descuento${order.discount.kind === 'porcentaje' ? ` (${order.discount.value}%)` : ''}`, `-${money(order.discountAmount)}`);
    p.space(2).row('TOTAL', money(order.total), { size: 15, bold: true, gap: 3 });

    // Cómo paga (para el repartidor / la caja): método, con cuánto abona y el vuelto que queda para el cliente.
    const { CASH, TRANSFER } = config.paymentMethods;
    const parts = [[CASH, 'Efectivo'], [TRANSFER, 'Transferencia']].filter(([m]) => order.paidWith(m) > 0);
    p.text(`Paga: ${parts.length > 1 ? parts.map(([m, label]) => `${label} ${money(order.paidWith(m))}`).join(' + ') : (parts[0] || [null, 'Efectivo'])[1]}`, { size: 9.5, bold: true });
    if (order.change > 0) {
      const rest = Math.round((order.change - order.changeTip) * 100) / 100;
      p.text(`Abona con ${money(order.cashGiven)}`, { size: 9.5 });
      p.text(rest > 0 ? `Vuelto: ${money(rest)}${order.changeTransfer > 0 ? ' (se transfiere)' : ''}` : 'Sin vuelto', { size: 11, bold: true });
    }
    p.line({ dashed: true }).text('¡Gracias por tu compra!', { size: 9, align: 'center' });
  };
}

/** Hoja para cocina: grande, sin precios. */
function drawOrderComanda(order, config) {
  return (doc, p) => {
    const when = whenOf(order);
    p.text('COMANDA - COCINA', { size: 9, bold: true, align: 'center', gap: 2 })
      .text(`#${order.number}  ${isDelivery(order, config) ? 'DELIVERY' : 'MOSTRADOR'}`, { size: 17, bold: true, align: 'center', gap: 3 })
      .banner(`${when.main}\n${when.sub}`, { size: 16 })
      .text(order.customer?.name || 'Sin nombre', { size: 12, bold: true, align: 'center', gap: 2 })
      .line();
    for (const l of order.lines || []) {
      p.text(`${l.quantity} x ${l.name}`, { size: 13, bold: true, gap: 1 });
      if (l.notes) p.text(`>> ${l.notes}`, { size: 10.5, bold: true, indent: 8, gap: 1 });
      p.space(3);
    }
    const extras = extrasOf(order.lines);
    if (extras.length) p.line({ dashed: true }).text('Salsas y cubiertos', { size: 8.5, bold: true }).text(extras.join('  ·  '), { size: 11 });
    if (order.notes) p.line({ dashed: true }).text(`NOTA: ${order.notes}`, { size: 11, bold: true });
    const now = new Date();
    p.line({ dashed: true }).text(`Impreso ${dayShort(now)} ${hour(now)}`, { size: 7.5, align: 'center' });
  };
}

/** parts: 'ticket', 'comanda' o las dos (en ese orden). → Buffer con el PDF. */
function orderPdf(order, config, { parts = ['comanda', 'ticket'] } = {}) {
  const draw = { ticket: drawTicket(order, config), comanda: drawOrderComanda(order, config) };
  const sections = parts.filter((k) => draw[k]).map((k) => draw[k]);
  return render(sections.length ? sections : [draw.comanda, draw.ticket], { title: `Pedido ${order.number}` });
}

// ---------------------------------------------------------------- comandas sueltas (pedidos futuros)
/** Comanda cargada a mano: solo para cocina, sin precios ni caja. */
function comandaPdf(comanda) {
  const due = new Date(comanda.dueAt);
  return render([(doc, p) => {
    p.text('COMANDA - COCINA', { size: 9, bold: true, align: 'center', gap: 2 })
      .text(`PEDIDO FUTURO  C-${comanda.number}`, { size: 12, bold: true, align: 'center', gap: 3 })
      .banner(`SALE ${hour(due)}\n${dayName(due)} ${dayShort(due)}`, { size: 16 })
      .text(comanda.customerName, { size: 13, bold: true, align: 'center', gap: 1 });
    if (comanda.phone) p.text(`Tel: ${comanda.phone}`, { size: 9.5, align: 'center', gap: 1 });
    if (comanda.address) p.text(comanda.address, { size: 9.5, align: 'center', gap: 1 });
    p.line();
    for (const item of comanda.items) p.text(item, { size: 13, bold: true, gap: 4 });
    if (comanda.extras) p.line({ dashed: true }).text('Salsas y cubiertos', { size: 8.5, bold: true }).text(comanda.extras, { size: 11 });
    if (comanda.notes) p.line({ dashed: true }).text(`NOTA: ${comanda.notes}`, { size: 11, bold: true });
    const now = new Date();
    p.line({ dashed: true }).text(`${comanda.createdBy ? `Cargó: ${comanda.createdBy} · ` : ''}Impreso ${dayShort(now)} ${hour(now)}`, { size: 7.5, align: 'center' });
  }], { title: `Comanda C-${comanda.number}` });
}

module.exports = { orderPdf, comandaPdf, extrasOf, whenOf };
