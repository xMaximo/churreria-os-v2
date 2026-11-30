export const categories = ['Mercadería e insumos', 'Personal', 'Comisiones', 'Alquiler y permisos', 'Transporte', 'Equipamiento', 'Otros'];
export const plannedUnits = {
  'foodtruck-3': 'Foodtruck de churros 3', 'churros-playa-1': 'Carrito de churros de playa 1',
  'churros-playa-2': 'Carrito de churros de playa 2', 'choripan-playa': 'Carrito de choripán de playa'
};
export function expenseUnits(stores) {
  return { ...Object.fromEntries(stores.map(s => [s.id, s.name])), ...Object.fromEntries(Object.entries(plannedUnits).filter(([id]) => !stores.some(s => s.id === id))), general: 'Gastos compartidos' };
}
