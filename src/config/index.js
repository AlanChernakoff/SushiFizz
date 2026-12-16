require('dotenv').config();

// Toda la configuración en un solo lugar: nada de process.env sueltos por el código.
module.exports = {
  port: Number(process.env.PORT) || 3000,
  // Panel de administración: app aparte, en otro puerto, protegida con usuario y contraseña.
  adminPort: Number(process.env.ADMIN_PORT) || 4000,
  // Si se define (p. ej. "/admin"), el panel se sirve en el mismo puerto que la tienda, bajo esa ruta (hosting de un solo puerto).
  adminPath: (process.env.ADMIN_PATH || '').trim().replace(/\/+$/, ''),
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin',
  sessionSecret: process.env.SESSION_SECRET || 'dev-secret',
  // Dónde se guardan pedidos, cajas e historial (JSON). Vacío o "no" = solo en memoria.
  dataFile: ['', 'no'].includes(String(process.env.ARCHIVO_DATOS ?? 'datos/db.json').trim()) ? null
    : require('path').resolve(__dirname, '..', '..', String(process.env.ARCHIVO_DATOS ?? 'datos/db.json').trim()),
  // MongoDB (p. ej. Atlas). Si está definida, los datos se guardan ahí y no en el archivo JSON (necesario en Render).
  mongoUri: (process.env.MONGODB_URI || '').trim() || null,
  // Nombre de la base; vacío = el que viene en la URI, o "sushifizz".
  mongoDb: (process.env.MONGODB_DB || '').trim() || null,
  storeName: process.env.STORE_NAME || 'Sushi Fizz',
  deliveryFee: Number(process.env.DELIVERY_FEE) || 0,
  transferAlias: process.env.TRANSFER_ALIAS || '',
  // Número (ficticio por ahora) al que el cliente manda el comprobante de transferencia.
  whatsappNumber: process.env.WHATSAPP_NUMBER || '+54 9 11 5555-0000',
  // Pedidos programados: horario de atención (franjas separadas por coma), cuántos días adelante,
  // anticipación mínima y cada cuántos minutos se ofrece un turno.
  schedule: {
    hours: process.env.HORARIO_PEDIDOS || '11:30-15:30,19:30-23:30',
    days: Number(process.env.PROGRAMAR_DIAS) || 7,
    leadMinutes: Number(process.env.PROGRAMAR_ANTICIPACION_MIN) || 45,
    step: Number(process.env.PROGRAMAR_CADA_MIN) || 30,
    // Un pedido programado se puede aceptar recién este tiempo antes del horario (hasta ahí el cliente lo puede cambiar).
    unlockMinutes: Number(process.env.PROGRAMAR_HABILITAR_MIN) || 90,
    // Un pedido reprogramado después de aceptado se puede marcar "listo para entregar" recién este tiempo antes del nuevo horario.
    readyMinutes: Number(process.env.REPROGRAMADO_LISTO_MIN) || 45,
  },
  deliveryMethods: { DELIVERY: 'delivery', PICKUP: 'retiro' },
  paymentMethods: { CASH: 'efectivo', TRANSFER: 'transferencia' },
};
