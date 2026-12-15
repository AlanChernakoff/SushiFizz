const express = require('express');
const { createApp } = require('./app');
const { createAdminApp } = require('./admin/app');
const underPrefix = require('./admin/mount');
const { createContainer } = require('./container');
const config = require('./config');
const { attachJsonStore } = require('./repositories/jsonStore');

// Un solo container compartido: la tienda crea pedidos y el panel los ve al instante.
const container = createContainer();
// Pedidos, cajas e historial se guardan en datos/db.json (ARCHIVO_DATOS en .env) y se recuperan al arrancar.
attachJsonStore(container.repos, config.dataFile);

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
