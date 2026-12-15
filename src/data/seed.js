// Datos iniciales (precios de referencia, ajustalos). Con una DB esto pasa a ser un script de seed.
// Un producto tiene una o más "variants" (x5 / x10, chica / grande) en vez de duplicarse.
// "pieces" (en la variante o en el producto) define cuántas salsas y cubiertos se pueden pedir: 2 de cada tipo cada 10 piezas.
// Sin "pieces" (woks, pokes) se permiten 2 de cada tipo por unidad. "extras: false" = no lleva salsas ni cubiertos.
const categories = [
  { id: 'entradas', name: 'Entradas' },
  { id: 'rolls-clasicos', name: 'Rolls clásicos' },
  { id: 'rolls-premium', name: 'Rolls premium' },
  { id: 'hot-rolls', name: 'Hot rolls' },
  { id: 'rolls-veggie', name: 'Rolls vegetarianos' },
  { id: 'niguiris-sashimis', name: 'Niguiris, sashimis y geishas' },
  { id: 'temakis', name: 'Temakis' },
  { id: 'ensaladas', name: 'Ensaladas y poke' },
  { id: 'woks', name: 'Woks' },
  { id: 'bebidas', name: 'Bebidas' },
];

const x5x10 = (p5, p10) => [
  { id: 'x5', name: '5 piezas', price: p5, pieces: 5 },
  { id: 'x10', name: '10 piezas', price: p10, pieces: 10 },
];
const chicaGrande = (c, g) => [
  { id: 'chica', name: 'Chica', price: c },
  { id: 'grande', name: 'Grande', price: g },
];

const products = [
  // Entradas
  { id: 'bastones-salmon', pieces: 6, categoryId: 'entradas', name: 'Bastones de salmón', description: '6 bastones de salmón panizado', price: 14000, tags: ['panizado'] },
  { id: 'langostinos-tempura', pieces: 6, categoryId: 'entradas', name: 'Langostinos tempura', description: '6 langostinos rebozados con salsa agridulce', price: 15000, tags: ['langostino'] },
  { id: 'gyozas', pieces: 6, categoryId: 'entradas', name: 'Gyozas de cerdo', description: '6 empanaditas a la plancha con salsa ponzu', price: 11000, tags: [] },

  // Rolls clásicos
  { id: 'philadelphia', categoryId: 'rolls-clasicos', name: 'Philadelphia', description: 'Salmón y queso crema', variants: x5x10(5800, 11500), tags: ['queso'] },
  { id: 'new-york', categoryId: 'rolls-clasicos', name: 'New York', description: 'Salmón y palta', variants: x5x10(5800, 11500), tags: ['sin-queso'] },
  { id: 'california', categoryId: 'rolls-clasicos', name: 'California', description: 'Kanikama, palta y pepino con sésamo', variants: x5x10(5200, 10000), tags: ['kanikama'] },
  { id: 'ebi', categoryId: 'rolls-clasicos', name: 'Ebi', description: 'Langostino, queso crema y palta', variants: x5x10(6200, 12000), tags: ['langostino', 'queso'] },

  // Rolls premium
  { id: 'acevichado', categoryId: 'rolls-premium', name: 'Acevichado', description: 'Langostino tempura y palta, cubierto de salmón con salsa acevichada', variants: x5x10(7000, 13500), tags: ['langostino'] },
  { id: 'teriyaki-roll', categoryId: 'rolls-premium', name: 'Llamarada', description: 'Salmón panizado y queso, cubierto de salmón flambeado al soplete con salsa teriyaki', variants: x5x10(7000, 13500), tags: ['panizado', 'queso'] },
  { id: 'spicy-roll', categoryId: 'rolls-premium', name: 'Fizzeada', description: 'Salmón, palta y mayonesa picante con sésamo', variants: x5x10(6800, 13000), tags: ['picante', 'sin-queso'] },

  // Hot rolls
  { id: 'hot-phila', categoryId: 'hot-rolls', name: 'Hot Philadelphia', description: 'Panizado y frito, salmón cocido y queso', variants: x5x10(6800, 13000), tags: ['panizado', 'queso'] },
  { id: 'hot-maracuya', categoryId: 'hot-rolls', name: 'Hot Maracuyá', description: 'Panizado y frito, salmón y palta con salsa de maracuyá', variants: x5x10(6800, 13000), tags: ['panizado', 'sin-queso'] },

  // Veggie
  { id: 'veggie-palta', categoryId: 'rolls-veggie', name: 'Veggie', description: 'Queso, palta y pepino', variants: x5x10(5000, 9500), tags: ['vegetariano', 'queso'] },
  { id: 'veggie-mango', categoryId: 'rolls-veggie', name: 'Mango', description: 'Queso y palta con cobertura de mango y maracuyá', variants: x5x10(5200, 10000), tags: ['vegetariano', 'queso'] },

  // Niguiris, sashimis, geishas
  { id: 'niguiri-salmon', pieces: 2, categoryId: 'niguiris-sashimis', name: 'Niguiri de salmón', description: 'Bocado de arroz con lámina de salmón (2 u.)', price: 3800, tags: [] },
  { id: 'niguiri-langostino', pieces: 2, categoryId: 'niguiris-sashimis', name: 'Niguiri de langostino', description: 'Bocado de arroz con langostino (2 u.)', price: 4000, tags: ['langostino'] },
  { id: 'sashimi-salmon', pieces: 3, categoryId: 'niguiris-sashimis', name: 'Sashimi de salmón', description: 'Cortes de salmón fresco (3 u.)', price: 5500, tags: ['sin-arroz'] },
  { id: 'geisha', pieces: 2, categoryId: 'niguiris-sashimis', name: 'Geisha', description: 'Palta y queso envueltos en salmón (2 u.)', price: 3800, tags: ['queso', 'sin-arroz'] },

  // Temakis
  { id: 'temaki-phila', pieces: 1, categoryId: 'temakis', name: 'Temaki Philadelphia', description: 'Cono de alga con salmón, palta y queso', price: 9500, tags: ['queso'] },
  { id: 'temaki-langostino', pieces: 1, categoryId: 'temakis', name: 'Temaki langostino', description: 'Cono de alga con langostino tempura y palta', price: 10000, tags: ['langostino'] },

  // Ensaladas
  { id: 'poke-salmon', categoryId: 'ensaladas', name: 'Poke de salmón', description: 'Arroz de sushi, salmón, palta, queso y sésamo', variants: chicaGrande(16000, 21000), tags: ['queso'] },
  { id: 'poke-veggie', categoryId: 'ensaladas', name: 'Poke vegetariano', description: 'Arroz, palta, pepino, tomate, mango y queso', variants: chicaGrande(13000, 17000), tags: ['vegetariano'] },

  // Woks
  { id: 'wok-pollo', categoryId: 'woks', name: 'Wok de pollo', description: 'Fideos o arroz salteados con vegetales y pollo', price: 14000, tags: [] },
  { id: 'wok-langostinos', categoryId: 'woks', name: 'Wok de langostinos', description: 'Fideos o arroz salteados con vegetales y langostinos', price: 16500, tags: ['langostino'] },
  { id: 'wok-veggie', categoryId: 'woks', name: 'Wok de vegetales', description: 'Fideos o arroz con vegetales salteados', price: 12000, tags: ['vegetariano'] },

  // Bebidas
  { id: 'gaseosa', extras: false, categoryId: 'bebidas', name: 'Gaseosa 500 ml', description: 'Línea Coca-Cola', price: 2800, tags: [] },
  { id: 'agua', extras: false, categoryId: 'bebidas', name: 'Agua 500 ml', description: 'Con o sin gas', price: 2500, tags: [] },
];

// schedule: días (0=domingo … 6=sábado) y franja horaria en que la promo se puede pedir.
const promotions = [
  { id: 'promo-mediodia-15', pieces: 15, name: 'Promo mediodía 15 piezas', description: '5 Philadelphia + 5 New York + 5 California', price: 14000, schedule: { days: [1, 2, 3, 4, 5], from: '11:30', to: '15:30' } },
  { id: 'combo-20', pieces: 20, name: 'Combo 20 piezas', description: '5 Philadelphia, 5 New York, 5 Ebi, 2 niguiris, 2 geishas, 1 sashimi', price: 24000 },
  { id: 'combo-40', pieces: 40, name: 'Combo 40 piezas', description: 'Surtido de clásicos, premium, hot rolls, niguiris y geishas', price: 45000 },
];

// Opciones elegibles por línea del carrito, con cantidad. "price" es por unidad (0 = incluida).
const options = {
  sauces: [
    { id: 'soja', name: 'Soja', price: 0 },
    { id: 'teriyaki', name: 'Teriyaki', price: 0 },
    { id: 'maracuya', name: 'Maracuyá', price: 800 },
    { id: 'wasabi', name: 'Wasabi', price: 0 },
    { id: 'spicy', name: 'Spicy', price: 800 },
  ],
  cutlery: [
    { id: 'palitos', name: 'Palitos', price: 0 },
    { id: 'tenedor', name: 'Tenedor', price: 0 },
  ],
};

// Etiquetas para filtros y badges en el menú.
const tags = {
  queso: 'Lleva queso',
  'sin-queso': 'Sin queso',
  panizado: 'Panizado',
  picante: 'Picante',
  vegetariano: 'Vegetariano',
  langostino: 'Langostino',
  kanikama: 'Kanikama',
  'sin-arroz': 'Sin arroz',
};

module.exports = { categories, products, promotions, options, tags };
