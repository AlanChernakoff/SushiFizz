const { AppError } = require('../utils/errors');

function notFound(req, res) {
  res.status(404);
  if (req.path.startsWith('/api/')) return res.json({ error: 'No encontrado' });
  res.render('errors/error', { status: 404, message: 'La página que buscás no existe' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const status = err instanceof AppError ? err.status : 500;
  if (status === 500) console.error(err);
  const message = status === 500 ? 'Algo salió mal, probá de nuevo' : err.message;
  res.status(status);
  if (req.path.startsWith('/api/')) return res.json({ error: message, details: err.details });
  res.render('errors/error', { status, message, details: err.details });
}

module.exports = { notFound, errorHandler };
