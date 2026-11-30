export function summarizeSales(lines) {
  const products = new Map();
  const fillings = new Map();
  let churros = 0;
  let choripanes = 0;
  function addFilling(name, quantity) {
    fillings.set(name, (fillings.get(name) ?? 0) + quantity);
    churros += quantity;
  }
  for (const item of lines) {
    const product = products.get(item.name) ?? { name: item.name, quantity: 0, amount: 0 };
    product.quantity += item.quantity;
    product.amount += item.quantity * item.unitPrice;
    products.set(item.name, product);
    if (item.category === 'choripan') choripanes += Math.max(1, item.units ?? 1) * item.quantity;
    if (item.category !== 'churros' && item.category !== 'promos') continue;
    const units = Math.max(item.category === 'churros' ? 1 : 0, item.units ?? 0, item.flavors.length);
    for (const flavor of item.flavors) addFilling(flavor.name, item.quantity);
    const remaining = units - item.flavors.length;
    if (remaining) addFilling(item.category === 'churros' ? item.name : 'Sin relleno especificado', remaining * item.quantity);
  }
  const order = (a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'es');
  return { churros, ...(choripanes ? { choripanes } : {}), products: [...products.values()].sort(order),
    fillings: [...fillings].map(([name, quantity]) => ({ name, quantity })).sort(order) };
}
