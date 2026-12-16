const express = require('express');
const { createApp } = require('./app');
const { createAdminApp } = require('./admin/app');
const underPrefix = require('./admin/mount');
const { createContainer } = require('./container');
const config = require('./config');
const { attachStore } = require('./repositories/store');

async function start() {
  // Un solo container compartido: la tienda crea pedidos y el panel los ve al instante.
  const container = createContainer();
  // Pedidos, cajas e historial se guardan en MongoDB (MONGODB_URI) o, si no está definida, en datos/db.json
  // (ARCHIVO_DATOS). Se recuperan acá, antes de empezar a atender: así nunca se arranca "vacío" por error.
  await attachStore(container.repos, config);

  if (config.adminPath) {
    // Hosting con un solo puerto (Render): tienda en "/" y panel en ADMIN_PATH (p. ej. /admin).
    const root = express();
    root.use(config.adminPath, underPrefix(config.adminPath), createAdminApp(container));
    root.use(createApp(container));
    root.listen(config.port, () => {
      console.log(`🍣 ${config.storeName} corriendo en el puerto ${config.port}`);
      console.log(`🔐 Panel de administración en ${config.adminPath} (usuario: ${config.adminUser})`);
    });
  } else {
    createApp(container).listen(config.port, () => {
      console.log(`🍣 ${config.storeName} corriendo en http://localhost:${config.port}`);
    });

    createAdminApp(container).listen(config.adminPort, () => {
      console.log(`🔐 Panel de administración en http://localhost:${config.adminPort} (usuario: ${config.adminUser})`);
    });
  }
}

start().catch((err) => {
  // Sin la base no se arranca: atender con los datos vacíos repetiría números de pedido y de caja.
  console.error(`❌ No se pudo arrancar: ${config.mongoUri ? 'no se pudo conectar a MongoDB (revisá MONGODB_URI y el acceso de red en Atlas)' : 'error al cargar los datos'}.\n   ${err.message}`);
  process.exit(1);
});
