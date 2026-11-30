export const categories = ['Mercadería e insumos', 'Personal', 'Comisiones', 'Alquiler y permisos', 'Transporte', 'Equipamiento', 'Otros'];
export const plannedUnits = {
  'foodtruck-3': 'Ponta das Canas', 'churros-playa-1': 'Carrito de playa Milli',
  'churros-playa-2': 'Carrito de playa Maxi', 'choripan-playa': 'Carro de choripán'
};
export function expenseUnits(stores) {
  return { ...Object.fromEntries(stores.map(s => [s.id, s.name])), ...Object.fromEntries(Object.entries(plannedUnits).filter(([id]) => !stores.some(s => s.id === id))), general: 'Gastos compartidos' };
}
