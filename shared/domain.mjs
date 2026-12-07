export const TIME_ZONE = 'America/Sao_Paulo';
export const METHODS = ['pix', 'debit', 'credit', 'cash'];
export const TERMINAL_METHODS = ['credit', 'debit', 'pix'];
export const MAX_MONEY = 20_000_000;

export const starterCatalog = [
  { id: 'doce-de-leite', name: 'Churro de dulce de leche', price: 800, units: 1, category: 'churros', options: 0 },
  { id: 'chocolate', name: 'Churro de chocolate', price: 850, units: 1, category: 'churros', options: 0 },
  { id: 'baunilha', name: 'Churro de crema de vainilla', price: 900, units: 1, category: 'churros', options: 0 },
  { id: 'nutella', name: 'Churro Nutella', price: 1000, units: 1, category: 'churros', options: 0 },
  { id: 'tradicional', name: 'Churro Tradicional', price: 700, units: 1, category: 'churros', options: 0 },
  { id: 'promo-2', name: 'Promoción 2 Churros', price: 1500, units: 2, category: 'promos', options: 2 },
  { id: 'promo-3', name: 'Promoción 3 Churros', price: 2000, units: 3, category: 'promos', options: 3 }
];
export class DomainError extends Error {
  constructor(message, code = 'invalid-argument') {
    super(message);
    this.code = code;
  }
}
export function requireValue(condition, message, code) {
  if (!condition) throw new DomainError(message, code);
}
export function identifier(value) {
  requireValue(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value), 'Identificador inválido.');
  return value;
}
export function label(value, max = 120) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max, 'Ingresá un texto dentro del límite permitido.');
  return value.trim();
}
export function whole(value, min = 0, max = MAX_MONEY) {
  requireValue(Number.isSafeInteger(value) && value >= min && value <= max, 'Importe fuera del rango permitido.');
  return value;
}
const reportDate = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
export function businessDate(ms = Date.now()) {
  const [month, day, year] = reportDate.format(ms).split('/');
  return `${year}-${month}-${day}`;
}
// Florianópolis operates on Brasília time (UTC−03:00).
export function shiftSchedule(now = Date.now()) {
  const date = businessDate(now - 3 * 3600000);
  const start = Date.parse(date + 'T08:00:00-03:00');
  const handover = start + 8 * 3600000;
  const cutoff = start + 19 * 3600000;
  const slot = now < start || now >= cutoff ? null : now < handover ? 'mañana' : 'tarde';
  return { date, slot, handover, cutoff };
}
export function dateId(value) {
  requireValue(typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value), 'Fecha inválida.');
  const time = Date.parse(value + 'T00:00:00Z');
  requireValue(Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value, 'Fecha inválida.');
  return value;
}
export function blankTotals() {
  return { gross: 0, voided: 0, sold: 0, refunds: 0, waste: 0, stockUsed: 0, cashIn: 0, cashOut: 0, pix: 0, debit: 0, credit: 0, cash: 0 };
}
export function addTotals(base, delta) {
  return Object.fromEntries(Object.keys(blankTotals()).map(key => [key, (base[key] ?? 0) + (delta[key] ?? 0)]));
}
export function expectedCash(shift) {
  return shift.openingCash + shift.totals.cash + shift.totals.cashIn - shift.totals.cashOut;
}
export function validateProduct(input) {
  requireValue(input && typeof input === 'object', 'Producto inválido.');
  const { id, name, price, units, category, options } = input;
  requireValue(['churros', 'promos', 'choripan', 'other'].includes(category), 'Categoría inválida.');
  requireValue(name?.trim().toLowerCase() !== 'merma', 'Merma ya está disponible en la caja sin precio.');
  whole(units, 0, 100);
  whole(options, 0, 10);
  requireValue(options === 0 || (category === 'promos' && options === units), 'Elegí un sabor por cada churro de la promoción.');
  return { id: identifier(id), name: label(name, 70), price: whole(price, 1, 1_000_000), units, category, options };
}
export function priceLines(lines, catalog) {
  requireValue(Array.isArray(lines) && lines.length > 0 && lines.length <= 60, 'Agregá entre 1 y 60 artículos.');
  const products = new Map(catalog.map(product => [product.id, product]));
  let amount = 0;
  let stockUsed = 0;
  const items = lines.map(line => {
    requireValue(line && typeof line === 'object', 'Artículo inválido.');
    const product = products.get(identifier(line.productId));
    requireValue(product, 'El producto no está en el catálogo del turno.');
    const quantity = whole(line.quantity, 1, 99);
    const flavors = line.flavors ?? [];
    requireValue(Array.isArray(flavors) && flavors.length === product.options, 'Seleccioná los sabores de la promoción.');
    const options = flavors.map(flavor => {
      const selected = products.get(identifier(flavor));
      requireValue(selected?.category === 'churros' && selected.options === 0, 'Sabor inválido.');
      return { id: selected.id, name: selected.name };
    });
    amount += product.price * quantity;
    stockUsed += (['churros', 'choripan'].includes(product.category) ? Math.max(1, product.units) : product.units) * quantity;
    return { productId: product.id, name: product.name, quantity, unitPrice: product.price, flavors: options };
  });
  whole(amount, 1);
  return { items, amount, stockUsed };
}
export function correctionFields(input) {
  const payments = Object.fromEntries(METHODS.map(m => [m, whole(input.payments?.[m] ?? 0)]));
  return { saleId: identifier(input.saleId), payments, reason: label(input.reason), paymentRevision: whole(input.paymentRevision ?? 0) };
}
export function paymentDelta(sale, correction) {
  requireValue(sale?.kind === 'sale' && !sale.voidedBy, 'Venta no disponible para corregir.');
  requireValue((sale.paymentRevision ?? 0) === correction.paymentRevision, 'La venta cambió. Actualizá el historial.');
  requireValue(METHODS.reduce((sum, m) => sum + correction.payments[m], 0) === sale.amount, 'Los importes deben sumar el total de la venta.');
  const delta = Object.fromEntries(METHODS.map(m => [m, correction.payments[m] - (sale.payments[m] ?? 0)]));
  requireValue(Object.values(delta).some(Boolean), 'El pago ya tiene esos importes.');
  return delta;
}
export function correctedSale(sale, correction, operator) {
  const change = { before: sale.payments, after: correction.payments, reason: correction.reason, at: correction.capturedAt, operator };
  return { ...sale, payments: correction.payments, paymentRevision: correction.paymentRevision + 1, corrections: [...(sale.corrections ?? []), change] };
}
export function normalizeEvent(input, catalog) {
  requireValue(input && typeof input === 'object', 'Operación inválida.');
  const base = {
    id: identifier(input.id), seq: whole(input.seq, 1, 1_000_000),
    capturedAt: whole(input.capturedAt, 1, 4_102_444_800_000), kind: input.kind
  };
  switch (base.kind) {
    case 'waste':
      requireValue(['Descarte','Consumo del personal'].includes(input.reason), 'Elegí el motivo de la merma.');
      return { ...base, quantity: whole(input.quantity, 1, 100000), reason: input.reason };
    case 'payment-change': return { ...base, ...correctionFields(input) };
    case 'sale': {
      const priced = priceLines(input.lines, catalog);
      requireValue(input.payments && typeof input.payments === 'object', 'Ingresá el pago.');
      const payments = Object.fromEntries(METHODS.map(method => [method, whole(input.payments[method] ?? 0)]));
      requireValue(Object.values(payments).reduce((a, b) => a + b, 0) === priced.amount, 'La suma de los pagos debe coincidir con el total del pedido.');
      return { ...base, ...priced, payments };
    }
    case 'cash-in':
    case 'cash-out':
      return { ...base, amount: whole(input.amount, 1), reason: label(input.reason),
        ...(base.kind === 'cash-out' && input.origin ? { origin: { shiftId: identifier(input.origin.shiftId), saleId: identifier(input.origin.saleId) } } : {}) };
    case 'stock':
      return { ...base, count: whole(input.count, 0, 100_000), reason: label(input.reason) };
    case 'void':
      return { ...base, saleId: identifier(input.saleId), reason: label(input.reason), restock: input.restock === true };
    case 'close':
      return { ...base, countedCash: whole(input.countedCash), reason: (input.reason ?? '') === '' ? '' : label(input.reason),
        ...(input.blind === true ? { blind: true } : {}),
        ...(input.terminal !== undefined ? { terminal: Object.fromEntries(TERMINAL_METHODS.map(m => [m, whole(input.terminal?.[m])])) } : {}) };
    default:
      throw new DomainError('Operación desconocida.');
  }
}
export function postEvent(shift, event, sale) {
  let stock = shift.stock ?? null;
  let delta = {};
  let closing = null;
  switch (event.kind) {
    case 'waste':
      requireValue(shift.storeId !== 'choripan-playa', 'Merma de churros no disponible en este puesto.');
      if (stock !== null) {
        requireValue(stock >= event.quantity, 'La merma supera el stock disponible.');
        stock -= event.quantity;
      }
      delta = { waste: event.quantity, stockUsed: event.quantity };
      break;
    case 'payment-change': delta = paymentDelta(sale, event); break;
    case 'sale':
      if (stock !== null) {
        requireValue(stock >= event.stockUsed, (shift.storeId === 'choripan-playa' ? 'Faltan choripanes. ' : 'Faltan churros crudos. ') + 'Pedí a administración que registre la entrada y volvé a sincronizar.');
        stock -= event.stockUsed;
      }
      delta = { gross: event.amount, sold: 1, stockUsed: event.stockUsed, ...event.payments };
      break;
    case 'void':
      requireValue(sale?.kind === 'sale' && !sale.voidedBy, 'Venta no disponible para anular.');
      if (event.restock && stock !== null) stock += sale.stockUsed;
      delta = { voided: sale.amount, refunds: 1, stockUsed: event.restock ? -sale.stockUsed : 0 };
      for (const method of METHODS) delta[method] = -sale.payments[method];
      break;
    case 'cash-in':
      delta = { cashIn: event.amount };
      break;
    case 'cash-out':
      requireValue(event.amount <= expectedCash(shift), 'El retiro supera el saldo en efectivo.');
      delta = { cashOut: event.amount };
      break;
    case 'stock':
      stock = event.count;
      break;
    case 'close': {
      requireValue(!shift.terminalCountRequired || event.terminal, 'Ingresá crédito, débito y Pix del POSnet para cerrar.');
      const expected = expectedCash(shift);
      const difference = event.countedCash - expected;
      requireValue(event.blind || !difference || event.reason, 'Indicá el motivo de la diferencia de caja.');
      closing = { countedCash: event.countedCash, expected, difference, reason: event.reason, ...(event.blind ? { blind: true } : {}) };
      if (event.terminal) {
        closing.terminal = event.terminal;
        closing.terminalExpected = Object.fromEntries(TERMINAL_METHODS.map(m => [m, shift.totals[m]]));
      }
      break;
    }
  }
  return { stock, totals: addTotals(shift.totals, delta), delta, closing };
}
