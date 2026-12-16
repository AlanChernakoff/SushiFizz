// Borra los datos guardados (pedidos, cajas, gastos e historial) para empezar de cero.
// Sirve para los dos guardados: MongoDB (si hay MONGODB_URI) o el archivo datos/db.json.
// No se pierden del todo: queda una copia en datos/respaldos/db-borrado-<fecha>.json.
// IMPORTANTE: pará el servidor antes (Ctrl+C; en Render, suspendé el servicio): si no, al próximo cambio
// vuelve a grabar lo que tiene en memoria.
//   npm run datos:borrar
const config = require('../src/config');
const { createRepositories } = require('../src/repositories');
const { attachStore } = require('../src/repositories/store');

async function main() {
  const store = await attachStore(createRepositories(), config, { log: { log() {}, error: console.error } });
  if (!store.loaded) {
    console.log(`No hay datos guardados para borrar en ${store.where}.`);
  } else {
    const dest = await store.clear();
    console.log(`🗑  Datos borrados de ${store.where}.${dest ? ` Copia por las dudas en: ${dest}` : ''}`);
    console.log('   Al arrancar el servidor empieza vacío (pedido #1001, caja #1).');
  }
  await store.close();
}

main().then(() => process.exit(0), (err) => { console.error(`❌ ${err.message}`); process.exit(1); });
