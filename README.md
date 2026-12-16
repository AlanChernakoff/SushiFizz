# 🍣 Sushi Fizz

Catálogo, carrito y pedidos para un local de sushi. Node.js + Express + EJS, con patrón MVC en capas.

## Arrancar

```bash
npm install
cp .env.example .env   # ajustá costo de envío, alias de transferencia, etc.
npm run dev            # http://localhost:3000 (se reinicia solo al guardar)
npm test
```

## Dónde se guardan los datos

Pedidos, cajas (arqueos), gastos/movimientos y el registro de actividad:

- **Con `MONGODB_URI`** → **MongoDB** (`src/repositories/mongoStore.js`). Es lo que hay que usar en Render: su disco se borra en cada reinicio o deploy.
- **Sin `MONGODB_URI`** → archivo `datos/db.json` (`ARCHIVO_DATOS`), cómodo para desarrollar.

El sistema trabaja en memoria y graba en la base solo los documentos que cambian (un documento por pedido, caja, movimiento y registro). Colecciones: `pedidos`, `cajas`, `movimientos`, `actividad` y `contadores` (próximo número de pedido y de caja). Tiene que haber **un solo servidor** usando cada base: para probar en tu PC usá otro nombre de base.

### MongoDB Atlas + Render

1. En [MongoDB Atlas](https://www.mongodb.com/atlas) creá un cluster gratis (M0), un usuario de base de datos y, en *Network Access*, permití `0.0.0.0/0` (Render no tiene IP fija en el plan gratis).
2. *Connect → Drivers* te da la dirección. Agregale el nombre de la base antes del `?`: `mongodb+srv://usuario:clave@cluster0.xxxxx.mongodb.net/sushifizz?retryWrites=true&w=majority`.
3. En Render → el servicio → *Environment* → agregá `MONGODB_URI` con esa dirección y guardá (se reinicia solo). En el log tiene que aparecer `💾 Conectado a MongoDB (base "sushifizz")`.

### Comandos de datos

```bash
npm run datos:demo                  # carga 50 pedidos de ejemplo: caja #1 cerrada y caja #2 abierta, 25 entregados en cada una
npm run datos:demo -- --reemplazar  # lo mismo, borrando lo que haya (deja copia en datos/respaldos/)
npm run datos:borrar                # deja la base vacía (deja copia en datos/respaldos/)
```

Usan la misma base que el servidor (`MONGODB_URI` del `.env`, o el archivo). Corrélos con el servidor parado; si cargaste datos en la base que usa Render, reiniciá el servicio para que los lea.

## Comandera (ticket + comanda) y comandas sueltas

- **Ticket + comanda en PDF** (papel de 80 mm, `src/services/ticketPdf.js`): al **aceptar** un pedido se manda a imprimir la comanda (cocina) y al pasarlo a **listo para entregar**, el ticket (nombre, teléfono, dirección, resumen, total y a qué hora sale; dice **PAGADO** solo si el pedido está marcado como pago). En cada tarjeta, en cualquier estado, están los botones **🧾 Ticket**, **🍳 Comanda** y **⬇ PDF**.
- **Adelantar a cocina**: un pedido programado no se puede aceptar hasta 90 min antes; con **👨‍🍳 Adelantar a cocina** se imprime su comanda antes, sin aceptarlo (no cambia de estado ni entra a la caja; la tarjeta queda con el aviso "En cocina").
- **Comandas** (menú del panel): "pedidos futuros" cargados a mano solo para cocina (cliente, día y hora en que sale, productos, salsas y cubiertos). No son pedidos: no tienen precio ni cuentan en el arqueo. Reemplaza el truco de cargar un "bagel suelto" con el pedido en los comentarios.

## Arquitectura

```
Request → Route → Controller → Service → Repository → (memoria hoy / DB mañana)
                      ↓
                    View (EJS)  ó  JSON (/api/v1)
```

| Capa | Carpeta | Responsabilidad |
|---|---|---|
| **Model** | `src/models` | Entidades del negocio: `Product`, `Promotion`, `Cart`, `Order` |
| **Repository** | `src/repositories` | Cómo se guardan/leen los datos: en memoria, persistidos en MongoDB o en un archivo JSON (`store.js`) |
| **Service** | `src/services` | Reglas de negocio: catálogo, precios, carrito, pedidos |
| **Controller** | `src/controllers` | Finos: leen el request, llaman servicios, eligen vista |
| **View** | `src/views` | Plantillas EJS (partials reutilizables) |
| **Validators** | `src/validators` | Validación de formularios |
| **Container** | `src/container.js` | Arma todas las dependencias en un solo lugar |

### Reglas que mantienen el proyecto escalable

1. **Los precios se calculan siempre en el servidor** (`PricingService`). El carrito solo guarda ids y opciones.
2. **Los controladores no tienen lógica de negocio**: si algo no es "leer request / responder", va a un servicio.
3. **Los servicios no conocen Express** (no usan `req`/`res`): se pueden reutilizar desde la API, un bot o tests.
4. **La persistencia se cambia en un solo archivo**: `src/repositories/index.js`.
5. **Las opciones (salsas, cubiertos) son datos, no código**: tienen `price` para cobrar extras sin tocar lógica.
6. **Variantes en vez de productos duplicados**: "Philadelphia x5 / x10" o "Poke chica / grande" es UN producto con `variants`.
7. **Disponibilidad por datos**: `inStock` en productos y `schedule` (días + horario) en promos, p. ej. promo de mediodía lun–vie.
8. **Etiquetas** (`lleva queso`, `sin queso`, `panizado`, `picante`, `vegetariano`…) para filtrar el menú y mostrar badges.

## Flujo del usuario

Menú (filtro por categoría + promos) → Detalle (salsas, cubiertos, cantidad) → Carrito → Checkout (delivery/retiro, efectivo/transferencia) → Confirmación con número de pedido.

## Próximos pasos sugeridos

Prioridad alta (detectados al analizar menús de la competencia):

- **Promo "armá tu combo"** (30/50/100 piezas a elección): un `ComboBuilder` donde el cliente reparte las piezas entre rolls permitidos, en vez de escribirlo en comentarios.
- **Programar pedido**: "lo antes posible" o elegir día/hora, según horarios del local.
- **Modificadores por producto** ("sin queso", "sin palta"): lista de ingredientes removibles por producto.
- **Zonas de delivery** con costo por zona y pedido mínimo.

Infraestructura:

1. **Base de datos**: PostgreSQL + Prisma (o SQLite para empezar). Crear `repositories/sql/*` con los mismos métodos.
2. **Panel de administración** (`/admin`): ABM de productos, promos y precios; ver y cambiar estado de pedidos. Con login.
3. **Sesiones en Redis** (`connect-redis`) para poder correr varias instancias.
4. **Notificaciones**: al crear el pedido (`OrderService.placeOrder`) avisar a cocina / WhatsApp.
5. **Imágenes de productos**: campo `imageUrl` en `Product` + almacenamiento (Cloudinary/S3).
6. **Pagos online** (Mercado Pago) como un nuevo `paymentMethod`.
7. **Horarios y zonas de envío**: costo de envío por zona dentro de `PricingService`.
8. Seguridad para producción: `helmet`, protección CSRF, rate limiting.
