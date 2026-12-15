const crypto = require('crypto');

// Link de seguimiento: /seguimiento/<id>/<token>. El token firma el id del pedido con SESSION_SECRET,
// así el link sirve desde cualquier celular o navegador (y permite modificar el pedido mientras se pueda),
// pero no se puede adivinar el de otro pedido.
const sign = (id, secret) => crypto.createHmac('sha256', secret).update(`seguimiento:${id}`).digest('base64url').slice(0, 16);

const isValid = (id, token, secret) => {
  const expected = Buffer.from(sign(id, secret));
  const given = Buffer.from(String(token || ''));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

module.exports = { sign, isValid };
