const crypto = require('crypto');

const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

// Autenticación HTTP Basic: suficiente para un panel interno. Para algo multiusuario, pasar a login con sesión.
module.exports = ({ user, password, realm = 'Admin' }) => (req, res, next) => {
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    const okUser = safeEqual(decoded.slice(0, sep), user);
    const okPass = safeEqual(decoded.slice(sep + 1), password);
    if (sep > -1 && okUser && okPass) return next();
  }
  res.set('WWW-Authenticate', `Basic realm="${realm}", charset="UTF-8"`);
  res.status(401).send('Necesitás iniciar sesión como administrador.');
};
