const fs = require('fs');
const path = require('path');

// Guardado en MongoDB: pedidos, cajas, gastos/movimientos e historial.
// El sistema sigue trabajando en memoria (rápido); MongoDB es donde queda guardado:
// - Al arrancar se carga todo de la base.
// - Poco después de cada cambio (agrupando cambios seguidos) se graban SOLO los documentos que cambiaron.
// - Al cerrar el servidor (reinicio, deploy) se graba lo pendiente antes de salir.
// - Si una grabación falla (se cortó la conexión), se reintenta sola: no se pierde nada mientras el servidor siga en pie.
// Un documento por pedido / caja / movimiento / registro; los contadores (próximo número) van en "contadores".

const COLLECTIONS = { orders: 'pedidos', cashSessions: 'cajas', cashEntries: 'movimientos', activity: 'actividad', comandas: 'comandas' };
const COUNTERS = 'contadores';
const KEYS = Object.keys(COLLECTIONS);
const DEFAULT_DB = 'sushifizz';

/** Nombre de la base que viene en la URI ("...mongodb.net/sushifizz?..."), o null si no trae. */
function dbNameFromUri(uri) {
  const m = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(String(uri || ''));
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * Conecta los repositorios a MongoDB. Devuelve { save, flush, clear, close, loaded, counts, where }.
 * client: para tests (un cliente ya armado); si no se pasa, se conecta a uri.
 */
async function attachMongoStore(repos, uri, { dbName = null, delayMs = 250, retryMs = 5000, log = console, client = null, backupDir = null, handleSignals = true } = {}) {
  let mongo = client;
  if (!mongo) {
    const { MongoClient } = require('mongodb');
    mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 15000, ignoreUndefined: true });
    await mongo.connect();
  }
  const name = dbName || dbNameFromUri(uri) || DEFAULT_DB;
  const db = mongo.db(name);
  const col = (key) => db.collection(COLLECTIONS[key]);

  // Lo que hay guardado en la base: por colección, id → { hash, seq } (para grabar solo lo que cambió).
  const known = Object.fromEntries(KEYS.map((k) => [k, new Map()]));
  const knownCounter = {};
  const nextSeq = {};
  const hashOf = (item) => JSON.stringify(item);

  // 1) Cargar lo guardado.
  const counters = new Map((await db.collection(COUNTERS).find({}).toArray()).map((c) => [c._id, c.nextNumber]));
  const counts = {};
  let loaded = false;
  for (const key of KEYS) {
    const docs = await col(key).find({}).sort({ _seq: 1 }).toArray();
    counts[key] = docs.length;
    nextSeq[key] = docs.reduce((max, d) => Math.max(max, (d._seq || 0) + 1), 1);
    if (!docs.length && !counters.has(key)) continue;
    const seqs = docs.map((d) => d._seq || 0);
    const items = docs.map(({ _id, _seq, ...item }) => item);
    repos[key].load({ items, nextNumber: counters.get(key) });
    // Se registra cómo quedó cada documento ya cargado (mismo formato con el que después se compara).
    const dump = repos[key].dump();
    dump.items.forEach((item, i) => known[key].set(item.id, { hash: hashOf(item), seq: seqs[i] }));
    knownCounter[key] = counters.get(key);
    loaded = true;
  }
  const where = `MongoDB (base "${name}")`;
  if (loaded) log.log(`💾 Datos cargados de ${where}: ${counts.orders} pedidos, ${counts.cashSessions} cajas, ${counts.cashEntries} movimientos, ${counts.activity} registros.`);
  else log.log(`💾 Conectado a ${where}: todavía no hay datos guardados.`);

  // 2) Guardar: compara lo que hay en memoria con lo que se sabe que está en la base y graba la diferencia.
  async function syncNow() {
    for (const key of KEYS) {
      const dump = repos[key].dump();
      const ops = [];
      const next = new Map();
      for (const item of dump.items) {
        const hash = hashOf(item);
        const prev = known[key].get(item.id);
        const seq = prev ? prev.seq : nextSeq[key]++;
        next.set(item.id, { hash, seq });
        if (!prev || prev.hash !== hash) ops.push({ replaceOne: { filter: { _id: item.id }, replacement: { ...item, _seq: seq }, upsert: true } });
      }
      for (const id of known[key].keys()) if (!next.has(id)) ops.push({ deleteOne: { filter: { _id: id } } });
      if (ops.length) await col(key).bulkWrite(ops, { ordered: false, ignoreUndefined: true });
      known[key] = next;
      if (dump.nextNumber !== undefined && dump.nextNumber !== knownCounter[key]) {
        await db.collection(COUNTERS).updateOne({ _id: key }, { $set: { nextNumber: dump.nextNumber } }, { upsert: true });
        knownCounter[key] = dump.nextNumber;
      }
    }
  }

  let timer = null;
  let dirty = false;
  let running = null;
  let warned = false;
  let closed = false;
  function schedule(ms) {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; run().catch(() => {}); }, ms);
    timer.unref?.();
  }
  /** Graba hasta que no quede nada pendiente. Una sola grabación a la vez. */
  function run() {
    if (running) return running;
    running = (async () => {
      try {
        while (dirty) {
          dirty = false;
          try {
            await syncNow();
            if (warned) { log.log(`✅ Se recuperó la conexión con ${where}: los datos pendientes quedaron guardados.`); warned = false; }
          } catch (err) {
            dirty = true;
            if (!warned) log.error(`⚠️  No se pudieron guardar los datos en ${where}: ${err.message}. Se reintenta cada ${Math.round(retryMs / 1000)} s.`);
            warned = true;
            schedule(retryMs);
            throw err;
          }
        }
      } finally { running = null; }
    })();
    return running;
  }
  const save = () => { dirty = true; if (!timer && !running) schedule(delayMs); };
  /** Graba ya lo pendiente (y espera a que termine). Lanza error si no se pudo. */
  async function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (running) await running.catch(() => {});
    if (dirty) await run();
  }
  for (const key of KEYS) repos[key].onChange = save;

  /** Copia de todo lo que hay en memoria a un archivo JSON local (mismo formato que datos/db.json). */
  function backup(label = 'mongo') {
    if (!backupDir) return null;
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-');
    const dest = path.join(backupDir, `db-${label}-${stamp}.json`);
    fs.writeFileSync(dest, JSON.stringify({ version: 1, savedAt: new Date(), ...Object.fromEntries(KEYS.map((key) => [key, repos[key].dump()])) }, null, 1));
    return dest;
  }

  /** Borra todos los datos de la base (antes deja una copia local si hay dónde). Devuelve la ruta de la copia. */
  async function clear() {
    await flush();
    const dest = loaded || KEYS.some((k) => known[k].size) ? backup('borrado') : null;
    for (const key of KEYS) { await col(key).deleteMany({}); known[key] = new Map(); nextSeq[key] = 1; delete knownCounter[key]; }
    await db.collection(COUNTERS).deleteMany({});
    return dest;
  }

  async function close() {
    try { await flush(); } finally { closed = true; if (timer) clearTimeout(timer); if (!client) await mongo.close(); }
  }

  // 3) Al cerrar el servidor (Ctrl+C, reinicio, deploy en Render) se graba lo pendiente antes de salir.
  if (handleSignals) {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
      process.once(signal, () => {
        close().catch((err) => log.error(`⚠️  Quedaron cambios sin guardar en ${where}: ${err.message}`)).finally(() => process.exit(0));
      });
    }
  }
  return { kind: 'mongo', save, flush, clear, close, backup, loaded, counts, where };
}

module.exports = { attachMongoStore, dbNameFromUri, COLLECTIONS };
