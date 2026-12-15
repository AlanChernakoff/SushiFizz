const { ValidationError } = require('../utils/errors');
const { parseMoney } = require('../utils/money');

function validateCheckout(body, { deliveryMethods, paymentMethods }) {
  const errors = {};
  const name = (body.name || '').trim();
  const phone = (body.phone || '').trim();
  const address = (body.address || '').trim();

  if (name.length < 2) errors.name = 'Ingresá tu nombre';
  if (!/^[0-9+\s-]{6,20}$/.test(phone)) errors.phone = 'Teléfono inválido';
  if (!Object.values(deliveryMethods).includes(body.deliveryMethod)) errors.deliveryMethod = 'Elegí delivery o retiro';
  if (body.deliveryMethod === deliveryMethods.DELIVERY && address.length < 5) errors.address = 'Ingresá la dirección de entrega';
  if (!Object.values(paymentMethods).includes(body.paymentMethod)) errors.paymentMethod = 'Elegí efectivo o transferencia';

  const cashGiven = body.paymentMethod === paymentMethods.CASH && String(body.cashGiven || '').trim() ? parseMoney(body.cashGiven) : null;
  if (cashGiven === null && body.paymentMethod === paymentMethods.CASH && String(body.cashGiven || '').trim()) errors.cashGiven = 'Monto inválido';

  // Efectivo que no alcanza: el resto por transferencia (lo calcula el popup "¿Con cuánto abonás?").
  const rawTransfer = String(body.transferPart || '').trim();
  const transferPart = body.paymentMethod === paymentMethods.CASH && rawTransfer ? parseMoney(rawTransfer) : 0;
  if (transferPart === null) errors.cashGiven = 'Monto de transferencia inválido';

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return {
    customer: { name, phone },
    deliveryMethod: body.deliveryMethod,
    address: body.deliveryMethod === deliveryMethods.DELIVERY ? address : null,
    paymentMethod: body.paymentMethod,
    cashGiven,
    transferPart: transferPart || 0,
  };
}
module.exports = { validateCheckout };
