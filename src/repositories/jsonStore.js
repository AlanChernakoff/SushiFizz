const fs = require('fs');
const path = require('path');

// Guardado en un archivo JSON: pedidos, cajas, gastos/movimientos e historial.
// - Se graba poco después de cada cambio (agrupando cambios seguidos) y al cerrar el servidor.
// - Escritura segura: primero a un .tmp y después se reemplaza el archivo (si se corta la luz no queda a medias).
// - Una copia por día en datos/respaldos/ (db-AAAA-MM-DD.json).
// - Si el archivo está dañado, se aparta (db.danado-<fecha>.json) y se arranca vacío, sin pisarlo.

const PERSISTED = ['orders', 'cashSessions', 'cashEntries', 'activity', 'comandas'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const reviveDates = (key, value) => (typeof value === 'string' && ISO_DATE.test(value) ? new Date(value) : value);
const today = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD (hora local)

function attachJsonStore(repos, file, { delayMs = 250, log = console } = {}) {
  if (!file) return { save: () => {}, flush: () => {}, cancel: () => {}, file: null, loaded: false };
  const dir = path.dirname(file);
  const backupDir = path.join(dir, 'respaldos');
  fs.mkdirSync(backupDir, { recursive: true });

  // 1) Cargar lo guardado.
  let loaded = false;
  if (fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'), reviveDates);
      for (const key of PERSISTED) if (data[key]) repos[key].load(data[key]);
      loaded = true;
      const n = (k) => data[k]?.items?.length || 0;
      log.log(`💾 Datos cargados de ${file}: ${n('orders')} pedidos, ${n('cashSessions')} cajas, ${n('cashEntries')} movimientos, ${n('activity')} registros.`);
    } catch (err) {
      const aside = file.replace(/\.json$/, `.danado-${Date.now()}.json`);
      fs.renameSync(file, aside);
      log.error(`⚠️  No se pudo leer ${file} (${err.message}). Se apartó como ${aside} y se arranca sin datos.`);
    }
  }

  // 2) Guardar.
  const snapshot = () => JSON.stringify({
    version: 1, savedAt: new Date(),
    ...Object.fromEntries(PERSISTED.map((key) => [key, repos[key].dump()])),
  }, null, 1);

  let lastBackupDay = null;
  function writeNow() {
    timer = null;
    const json = snapshot();
    const tmp = `${file}.tmp`;
    try {
      fs.writeFileSync(tmp, json);
      try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, json); fs.rmSync(tmp, { force: true }); } // Windows: archivo en uso
      const day = today();
      if (day !== lastBackupDay) {
        fs.copyFileSync(file, path.join(backupDir, `db-${day}.json`));
        lastBackupDay = day;
      }
    } catch (err) {
      log.error(`⚠️  No se pudieron guardar los datos en ${file}: ${err.message}`);
    }
  }

  let timer = null;
  const save = () => { if (!timer) timer = setTimeout(writeNow, delayMs); };
  const flush = () => { if (timer) { clearTimeout(timer); writeNow(); } };
  /** Descarta lo pendiente de grabar (se usa al borrar los datos). */
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  for (const key of PERSISTED) repos[key].onChange = save;

  // 3) Al cerrar el servidor (Ctrl+C, reinicio) se graba lo pendiente.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
    process.once(signal, () => { flush(); process.exit(0); });
  }
  process.once('exit', flush);
  return { save, flush, cancel, file, loaded };
}

module.exports = { attachJsonStore };
