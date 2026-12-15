// Borra los datos guardados (pedidos, cajas, gastos e historial) para empezar de cero.
// No se pierden del todo: el archivo se mueve a datos/respaldos/db-borrado-<fecha>.json.
// IMPORTANTE: pará el servidor antes (Ctrl+C); si no, al próximo cambio vuelve a grabar lo que tiene en memoria.
//   npm run datos:borrar
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

const file = config.dataFile;
if (!file || !fs.existsSync(file)) {
  console.log('No hay datos guardados para borrar.');
  process.exit(0);
}
const dir = path.join(path.dirname(file), 'respaldos');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-');
const dest = path.join(dir, `db-borrado-${stamp}.json`);
fs.renameSync(file, dest);
console.log(`🗑  Datos borrados. Copia por las dudas en: ${dest}`);
console.log('   Al arrancar el servidor empieza vacío (pedido #1001, caja #1).');
