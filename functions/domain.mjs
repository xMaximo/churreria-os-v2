export const TIME_ZONE = 'America/Sao_Paulo';
export const REGION = 'southamerica-east1';
export const METHODS = ['pix', 'debit', 'credit', 'cash'];
export const MAX_MONEY = 20_000_000;

export const starterCatalog = [
  { id: 'doce-de-leite', name: 'Churro Doce de Leite', price: 800, units: 1, category: 'churros', options: 0 },
  { id: 'chocolate', name: 'Churro Chocolate', price: 850, units: 1, category: 'churros', options: 0 },
  { id: 'baunilha', name: 'Churro Creme Baunilha', price: 900, units: 1, category: 'churros', options: 0 },
  { id: 'nutella', name: 'Churro Nutella', price: 1000, units: 1, category: 'churros', options: 0 },
  { id: 'tradicional', name: 'Churro Tradicional', price: 700, units: 1, category: 'churros', options: 0 },
  { id: 'promo-2', name: 'Promoção 2 Churros', price: 1500, units: 2, category: 'promos', options: 2 },
  { id: 'promo-3', name: 'Promoção 3 Churros', price: 2000, units: 3, category: 'promos', options: 3 }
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
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max, 'Preencha o texto dentro do limite.');
  return value.trim();
}
export function whole(value, min = 0, max = MAX_MONEY) {
  requireValue(Number.isSafeInteger(value) && value >= min && value <= max, 'Valor fora do intervalo permitido.');
  return value;
}
export function businessDate(ms = Date.now()) {
  const [month, day, year] = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(ms).split('/');
  return `${year}-${month}-${day}`;
}
export function dateId(value) {
  requireValue(typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value), 'Data inválida.');
  const time = Date.parse(value + 'T00:00:00Z');
  requireValue(Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value, 'Data inválida.');
  return value;
}
export function blankTotals() {
  return { gross: 0, voided: 0, sold: 0, refunds: 0, stockUsed: 0, cashIn: 0, cashOut: 0, pix: 0, debit: 0, credit: 0, cash: 0 };
}
export function addTotals(base, delta) {
  return Object.fromEntries(Object.keys(blankTotals()).map(key => [key, base[key] + (delta[key] ?? 0)]));
}
export function expectedCash(shift) {
  return shift.openingCash + shift.totals.cash + shift.totals.cashIn - shift.totals.cashOut;
}
export function validateProduct(input) {
  requireValue(input && typeof input === 'object', 'Produto inválido.');
  const { id, name, price, units, category, options } = input;
  requireValue(['churros', 'promos', 'other'].includes(category), 'Categoria inválida.');
  whole(units, 0, 100);
  whole(options, 0, 10);
  requireValue(options === 0 || (category === 'promos' && options === units), 'A promoção precisa de um sabor por churro.');
  return { id: identifier(id), name: label(name, 70), price: whole(price, 1, 1_000_000), units, category, options };
}
export function priceLines(lines, catalog) {
  requireValue(Array.isArray(lines) && lines.length > 0 && lines.length <= 60, 'Adicione de 1 a 60 itens.');
  const products = new Map(catalog.map(product => [product.id, product]));
  let amount = 0;
  let stockUsed = 0;
  const items = lines.map(line => {
    requireValue(line && typeof line === 'object', 'Item inválido.');
    const product = products.get(identifier(line.productId));
    requireValue(product, 'Produto fora do catálogo do turno.');
    const quantity = whole(line.quantity, 1, 99);
    const flavors = line.flavors ?? [];
    requireValue(Array.isArray(flavors) && flavors.length === product.options, 'Selecione os sabores da promoção.');
    const options = flavors.map(flavor => {
      const selected = products.get(identifier(flavor));
      requireValue(selected?.category === 'churros' && selected.options === 0, 'Sabor inválido.');
      return { id: selected.id, name: selected.name };
    });
    amount += product.price * quantity;
    stockUsed += product.units * quantity;
    return { productId: product.id, name: product.name, quantity, unitPrice: product.price, flavors: options };
  });
  whole(amount, 1);
  return { items, amount, stockUsed };
}
export function normalizeEvent(input, catalog) {
  requireValue(input && typeof input === 'object', 'Operação inválida.');
  const base = {
    id: identifier(input.id), seq: whole(input.seq, 1, 1_000_000),
    capturedAt: whole(input.capturedAt, 1, 4_102_444_800_000), kind: input.kind
  };
  switch (base.kind) {
    case 'sale': {
      const priced = priceLines(input.lines, catalog);
      requireValue(input.payments && typeof input.payments === 'object', 'Informe o pagamento.');
      const payments = Object.fromEntries(METHODS.map(method => [method, whole(input.payments[method] ?? 0)]));
      requireValue(Object.values(payments).reduce((a, b) => a + b, 0) === priced.amount, 'A soma dos pagamentos precisa bater com o pedido.');
      return { ...base, ...priced, payments };
    }
    case 'cash-in':
    case 'cash-out':
      return { ...base, amount: whole(input.amount, 1), reason: label(input.reason) };
    case 'stock':
      return { ...base, count: whole(input.count, 0, 100_000), reason: label(input.reason) };
    case 'void':
      return { ...base, saleId: identifier(input.saleId), reason: label(input.reason), restock: input.restock === true };
    case 'close':
      return { ...base, countedCash: whole(input.countedCash), reason: (input.reason ?? '') === '' ? '' : label(input.reason) };
    default:
      throw new DomainError('Operação desconhecida.');
  }
}
export function postEvent(shift, event, sale) {
  let stock = shift.stock;
  let delta = {};
  let closing = null;
  switch (event.kind) {
    case 'sale':
      requireValue(stock >= event.stockUsed, 'Estoque insuficiente.');
      stock -= event.stockUsed;
      delta = { gross: event.amount, sold: 1, stockUsed: event.stockUsed, ...event.payments };
      break;
    case 'void':
      requireValue(sale?.kind === 'sale' && !sale.voidedBy, 'Venda indisponível para estorno.');
      if (event.restock) stock += sale.stockUsed;
      delta = { voided: sale.amount, refunds: 1, stockUsed: event.restock ? -sale.stockUsed : 0 };
      for (const method of METHODS) delta[method] = -sale.payments[method];
      break;
    case 'cash-in':
      delta = { cashIn: event.amount };
      break;
    case 'cash-out':
      requireValue(event.amount <= expectedCash(shift), 'A sangria excede o saldo de dinheiro.');
      delta = { cashOut: event.amount };
      break;
    case 'stock':
      stock = event.count;
      break;
    case 'close': {
      const expected = expectedCash(shift);
      const difference = event.countedCash - expected;
      requireValue(!difference || event.reason, 'Justifique a diferença de caixa.');
      closing = { countedCash: event.countedCash, expected, difference, reason: event.reason };
      break;
    }
  }
  return { stock, totals: addTotals(shift.totals, delta), delta, closing };
}
