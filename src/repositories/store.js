const fs = require('fs');
const path = require('path');
const { attachJsonStore } = require('./jsonStore');
const { attachMongoStore } = require('./mongoStore');

/**
 * ÚNICO punto donde se decide dónde quedan guardados pedidos, cajas e historial:
 *  - MONGODB_URI definida → MongoDB (lo que hace falta en Render: su disco se borra en cada reinicio).
 *  - si no → archivo JSON local (ARCHIVO_DATOS), o solo memoria si está vacío.
 * Devuelve siempre lo mismo: { kind, loaded, counts, where, save, flush, clear, close }.
 */
async function attachStore(repos, config, options = {}) {
  const backupDir = path.resolve(__dirname, '..', '..', 'datos', 'respaldos');
  if (config.mongoUri) {
    return attachMongoStore(repos, config.mongoUri, { dbName: config.mongoDb, backupDir, ...options });
  }
  const file = config.dataFile;
  const json = attachJsonStore(repos, file, options);
  const count = (key) => repos[key].dump().items.length;
  return {
    kind: file ? 'json' : 'memoria',
    loaded: json.loaded,
    counts: { orders: count('orders'), cashSessions: count('cashSessions'), cashEntries: count('cashEntries'), activity: count('activity'), comandas: count('comandas') },
    where: file || 'la memoria (no se guarda)',
    save: json.save,
    flush: async () => json.flush(),
    close: async () => json.flush(),
    /** Aparta el archivo en datos/respaldos/ (no se pierde). Devuelve la ruta de la copia. */
    clear: async () => {
      json.cancel();
      if (!file || !fs.existsSync(file)) return null;
      const dir = path.join(path.dirname(file), 'respaldos');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-');
      const dest = path.join(dir, `db-borrado-${stamp}.json`);
      fs.renameSync(file, dest);
      return dest;
    },
  };
}

module.exports = { attachStore };
