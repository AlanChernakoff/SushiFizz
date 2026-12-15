# 🍣 Sushi Fizz

Catálogo, carrito y pedidos para un local de sushi. Node.js + Express + EJS, con patrón MVC en capas.

## Arrancar

```bash
npm install
cp .env.example .env   # ajustá costo de envío, alias de transferencia, etc.
npm run dev            # http://localhost:3000 (se reinicia solo al guardar)
npm test
```

## Arquitectura

```
Request → Route → Controller → Service → Repository → (memoria hoy / DB mañana)
                      ↓
                    View (EJS)  ó  JSON (/api/v1)
```

| Capa | Carpeta | Responsabilidad |
|---|---|---|
| **Model** | `src/models` | Entidades del negocio: `Product`, `Promotion`, `Cart`, `Order` |
| **Repository** | `src/repositories` | Cómo se guardan/leen los datos. Hoy en memoria |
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
