import { businessDate, METHODS, shiftSchedule, TERMINAL_METHODS } from '../shared/domain.mjs';

export const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
export const brl = cents => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'BRL', currencyDisplay: 'narrowSymbol' }).format(cents / 100);
export const decimal = cents => (cents / 100).toFixed(2).replace('.', ',');
export const dayLabel = day => day?.split('-').reverse().join('/') ?? '';
export const hour = time => new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(time);
export const paymentName = { pix: 'Pix', debit: 'Débito', credit: 'Crédito', cash: 'Efectivo', split: 'Mixto' };
export const actionName = { sale: 'Venta', waste: 'Merma', void: 'Anulación', stock: 'Recuento de stock', 'cash-in': 'Ingreso de efectivo', 'cash-out': 'Retiro de efectivo', close: 'Cierre', 'receive-stock': 'Entrada de churros crudos', employee: 'Perfil de empleado', user: 'Acceso de usuario', store: 'Local', catalog: 'Catálogo', terminal: 'Caja' };
actionName['payment-change'] = 'Corrección de pago';
export const categories = { all: 'Todos', churros: 'Churros', promos: 'Promociones', choripan: 'Choripanes', other: 'Otros' };
export const symbol = { sale: '▦', cash: '▣', history: '◷', admin: '◫' };
export const option = (value, name, checked = false) => `<option value="${esc(value)}"${checked ? ' selected' : ''}>${esc(name)}</option>`;
export function moneyInput(name, text, initial = '', required = true) {
  return `<label>${esc(text)}<span class="money-input"><span>R$</span><input name="${name}" inputmode="decimal" placeholder="0,00" maxlength="12" autocomplete="off" value="${esc(initial)}"${required ? ' required' : ''}></span></label>`;
}
export function numberInput(name, text, initial = 0, maximum = 100000) {
  return `<label>${esc(text)}<input name="${name}" type="number" inputmode="numeric" min="0" max="${maximum}" step="1" value="${initial}" required></label>`;
}
export function parseMoney(input, optional = false) {
  const text = String(input ?? '').trim();
  if (!text && optional) return 0;
  if (!/^\d{1,6}(?:[.,]\d{1,2})?$/.test(text)) throw new Error('Ingresá un importe como 12,50.');
  const [whole, cents = ''] = text.replace('.', ',').split(',');
  return Number(whole) * 100 + Number(cents.padEnd(2, '0'));
}
export function brand() {
  return '<div class="brand"><img src="/icon-192.png" width="46" height="46" alt=""><div><strong>Pereyra CO</strong></div></div>';
}
export function panelEmpty(title, text) {
  return `<div class="empty"><span class="empty-icon" aria-hidden="true">◇</span><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
}
export function header(title, subtitle, action = '') {
  return `<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${action}</div>`;
}
export function boot(message, retry = false) {
  return `<main class="access"><section class="access-card">${brand()}<h1>${esc(message)}</h1>${retry ? '<button class="primary" data-action="reload">Volver a intentar</button>' : ''}</section></main>`;
}
export function login(emailMode = false) {
  return `<main class="access"><section class="access-card">${brand()}<h1>Ingresar al sistema</h1>${emailMode ? `
    <form data-form="login">
      <label>Correo electrónico<input type="email" name="email" required autocomplete="username" placeholder="nombre@empresa.com"></label>
      <label>Contraseña<input type="password" name="password" required autocomplete="current-password"></label>
      <button class="primary" type="submit">Entrar</button>
      <button class="quiet" type="button" data-action="reset-password">Restablecer contraseña</button>
    </form><button class="quiet" type="button" data-action="login-mode">Ingresar con PIN</button>` : `
    <form data-form="login-pin">
      <label>PIN personal<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required autocomplete="off"></label>
      <button class="primary" type="submit">Entrar</button>
    </form><button class="quiet" type="button" data-action="login-mode">Ingresar con correo</button>`}
  </section></main>`;
}
export function shell({ nav, user, store, view, content, sync }) {
  return `<div class="layout"><aside class="sidebar">${brand()}
    <nav aria-label="Principal">${nav.map(([id, name]) => `<button data-action="navigate" data-id="${id}"${view === id ? ' aria-current="page"' : ''}><span aria-hidden="true">${symbol[id] ?? '▣'}</span>${name}</button>`).join('')}</nav>
    <div class="sidebar-footer"><span aria-hidden="true">${esc((user.name || 'O').slice(0, 1).toUpperCase())}</span><div><strong>${esc(user.name)}</strong><small>${user.role === 'admin' ? 'Administración' : 'Operación de caja'}</small></div></div>
    </aside><div class="workspace"><header class="topbar"><div class="where"><strong>${esc(store?.storeName ?? 'Pereyra CO')}</strong><span>${esc(store?.terminalName ?? dayLabel(businessDate()))}</span></div><div class="top-actions"><span id="sync-state">${sync}</span><button type="button" class="quiet sign-out" data-action="logout">Salir</button></div></header>
    <main class="page">${content}</main></div></div>`;
}
export function status(shift, online, opening, sending) {
  if (shift?.error) return '<span class="badge error">Sincronización bloqueada</span>';
  const pending = shift ? shift.nextSeq - shift.acknowledged - 1 : 0;
  if (pending) return `<span class="badge amber">${pending} ${pending === 1 ? 'pendiente' : 'pendientes'}${online && sending ? ' · enviando' : ''}</span>`;
  if (!online) return '<span class="badge amber">Sin conexión</span>';
  if (opening) return '<span class="badge amber">Apertura pendiente</span>';
  return '<span class="badge green">Conectado</span>';
}
export function openingPage(stores, storeId, lastClose, intent, occupied, loadError, pinEmployee = false) {
  const selected = stores.find(store => store.id === storeId) ?? stores[0];
  const assigned = pinEmployee && selected?.terminals.find(terminal => terminal.id === 'caixa-01');
  return header('Abrir turno', 'Las ventas, el stock y la caja se registran en este turno.') + `
    ${lastClose ? `<div class="notice success">Turno anterior cerrado y sincronizado. <button class="quiet" data-action="last-close">Ver cierre</button></div>` : ''}
    ${loadError ? `<div class="notice failure">${esc(loadError)} <button class="quiet" data-action="reload-context">Recargar</button></div>` : ''}
    <section class="card open-card"><div class="card-heading"><h2>Caja del turno</h2><p>Necesitás conexión para abrir el turno.</p></div>
    ${occupied ? panelEmpty('Turno en curso', 'Ingresá con la cuenta que abrió el turno en este dispositivo.') :
      intent ? '<p class="notice">Hay una apertura pendiente. Reanudala con los mismos datos.</p><button class="primary" data-action="retry-open">Reanudar apertura</button>' :
      !selected ? panelEmpty('Sin locales disponibles', 'Consultá tus permisos con la administración.') :
      pinEmployee && !assigned ? panelEmpty(selected.name, 'Caja 01 no disponible en este dispositivo.') :
      `<form data-form="open">
        ${pinEmployee ? `<p><strong>${esc(selected.name)} · ${esc(assigned.name)}</strong></p>
          <input type="hidden" name="storeId" value="${esc(selected.id)}"><input type="hidden" name="terminalId" value="${esc(assigned.id)}">` : `
        <label>Local<select id="open-store" name="storeId" aria-label="Local">${stores.map(store => option(store.id, store.name, store.id === selected.id)).join('')}</select></label>
        <label>Caja<select name="terminalId" aria-label="Caja" required>${selected.terminals.length ? selected.terminals.map(t => option(t.id, t.name)).join('') : option('', 'No hay cajas disponibles en este dispositivo')}</select></label>`}
        <p>${selected.flexible ? 'Horario libre · Contá el efectivo que recibís antes de abrir.' : shiftSchedule().slot ? 'Turno ' + shiftSchedule().slot + ' · Contá el efectivo que recibís antes de abrir.' : 'Caja cerrada hasta las 08:00.'}</p>
        ${moneyInput('openingCash', 'Efectivo recibido y contado')}
        <button type="submit" class="primary"${selected.terminals.length && (selected.flexible || shiftSchedule().slot) ? '' : ' disabled'}>Confirmar efectivo y abrir turno</button>
      </form>`}
    </section>`;
}
export function salePage({ shift, draft, priced, payment, split, tendered, category, query, lastSale }) {
  const products = shift.catalog.filter(product => product.name.trim().toLowerCase() !== 'merma' && (category === 'all' || product.category === category) &&
    product.name.toLocaleLowerCase('es-AR').includes(query.toLocaleLowerCase('es-AR')));
  const blocked = shift.pendingClose || !!shift.error;
  let change = 0;
  try { change = Math.max(0, parseMoney(tendered, true) - (priced?.amount ?? 0)); } catch { /* incomplete amount */ }
  return header('Nueva venta', `Turno de ${shift.operator} · ${dayLabel(shift.date)}`) +
    `${blocked ? `<div class="notice ${shift.error ? 'failure' : ''}">${esc(shift.error ?? 'Cierre registrado en este dispositivo. Esperá la sincronización.')}
      ${shift.pendingClose ? '<button class="quiet" data-action="last-close">Ver comprobante de cierre</button>' : ''}
      <button class="quiet" data-action="retry-sync">Sincronizar ahora</button>
      <button class="quiet" data-action="backup">Exportar cola de envío</button></div>` : ''}
    ${lastSale ? `<div class="notice success">Venta ${String(lastSale.seq).padStart(4, '0')} registrada. <button class="quiet" data-action="last-sale">Ver comprobante</button></div>` : ''}
    <div class="pos-grid"><section class="card catalog" aria-label="Catálogo">
      <div class="card-heading"><h2>Productos</h2><input type="search" id="product-search" aria-label="Buscar producto" placeholder="Buscar producto" value="${esc(query)}"></div>
      <div class="chips" aria-label="Categorías">${Object.entries(categories).filter(([id]) => shift.storeId === 'choripan-playa' ? !['churros','promos'].includes(id) : id !== 'choripan').map(([id, text]) => `<button type="button" class="chip${category === id ? ' selected' : ''}" data-action="category" data-id="${id}" aria-pressed="${category === id}">${text}</button>`).join('')}</div>
      ${shift.storeId !== 'choripan-playa' ? `<button type="button" class="secondary" data-action="waste"${blocked ? ' disabled' : ''}>Merma</button>` : ''}
      <div class="products">${products.map(product => `<button type="button" class="product" data-action="add-product" data-id="${esc(product.id)}"${blocked ? ' disabled' : ''}>
        <span class="product-mark ${product.category}" aria-hidden="true">${product.category === 'promos' ? '✦' : product.category === 'other' ? '◇' : '≋'}</span>
        <span class="product-info"><strong>${esc(product.name)}</strong><small>${product.options ? `${product.options} sabores` : categories[product.category]}</small></span>
        <b>${brl(product.price)}</b><span class="add" aria-hidden="true">+</span></button>`).join('') || panelEmpty('No se encontraron productos', 'Probá otra búsqueda o categoría.')}</div>
    </section>
    <section class="card checkout" id="pedido"><div class="card-heading"><h2>Pedido actual</h2><span class="badge neutral">${priced ? priced.items.reduce((a, item) => a + item.quantity, 0) : 0} artículos</span></div>
      ${priced ? `<div class="cart-lines">${priced.items.map((item, index) => `<div class="cart-line">
        <div><strong>${esc(item.name)}</strong>${item.flavors.length ? `<small>${item.flavors.map(f => esc(f.name)).join(' · ')}</small>` : ''}<b>${brl(item.unitPrice * item.quantity)}</b></div>
        <div class="stepper"><button aria-label="Quitar una unidad de ${esc(item.name)}" data-action="quantity" data-id="${index}" data-delta="-1"${blocked ? ' disabled' : ''}>−</button><span>${item.quantity}</span><button aria-label="Agregar una unidad de ${esc(item.name)}" data-action="quantity" data-id="${index}" data-delta="1"${blocked ? ' disabled' : ''}>+</button></div>
      </div>`).join('')}</div>` : panelEmpty('El pedido está vacío', 'Tocá un producto para empezar.')}
      <div class="total"><span>Total del pedido</span><strong>${brl(priced?.amount ?? 0)}</strong></div>
      <form data-form="sale" data-draft="${esc(draft?.id)}">
        <div class="field-label">Pago recibido</div>
        <div class="payments">${[...METHODS, 'split'].map(method => `<button type="button" class="chip${payment === method ? ' selected' : ''}" data-action="payment" data-id="${method}" aria-pressed="${payment === method}">${paymentName[method]}</button>`).join('')}</div>
        ${payment === 'split' ? `<div class="split">${METHODS.map(method => moneyInput(method, paymentName[method], split[method], false)).join('')}</div>` : ''}
        ${payment === 'cash' ? `<div class="tender">${moneyInput('tendered', 'Importe recibido para calcular el vuelto', tendered, false)}<span id="change-value">Vuelto ${brl(change)}</span></div>` : ''}
        <button class="primary checkout-submit" type="submit"${!priced || blocked ? ' disabled' : ''}>Registrar venta</button>
        ${priced ? '<button class="quiet" type="button" data-action="clear-cart">Vaciar pedido</button>' : ''}
      </form>
    </section>
    ${priced ? `<button class="mobile-order primary" data-action="jump-order">Ver pedido <strong>${brl(priced.amount)}</strong></button>` : ''}
    </div>`;
}
export function salesDetail(summary, storeId) {
  if (!summary.products.length) return '<p>Sin ventas para este período.</p>';
  return '<h3>Productos vendidos</h3><div class="table-wrap"><table><thead><tr><th>Producto</th><th>Cantidad</th><th>Importe</th></tr></thead><tbody>' +
    summary.products.map(p => `<tr><td>${esc(p.name)}</td><td>${p.quantity}</td><td>${brl(p.amount)}</td></tr>`).join('') +
    '</tbody></table></div>' + (storeId === 'choripan-playa' ? '' : '<h3>Churros por relleno</h3>' +
    (summary.fillings.length ? '<dl class="ledger">' + summary.fillings.map(f => `<div><dt>${esc(f.name)}</dt><dd>${f.quantity}</dd></div>`).join('') + '</dl>' : '<p>Sin churros vendidos.</p>'));
}
export function cashPage(shift, summary) {
  const disabled = shift.pendingClose || shift.error ? ' disabled' : '';
  return header('Control de caja', `Turno de ${shift.operator} · ${dayLabel(shift.date)}`) +
    `<div class="stats">${[
      ['Ventas netas', brl(shift.totals.gross - shift.totals.voided)], shift.storeId === 'choripan-playa' ? ['Choripanes vendidos', summary.choripanes ?? 0] : ['Churros vendidos', summary.churros]
    ].map(([title, value]) => `<div class="card stat"><span>${title}</span><strong>${value}</strong></div>`).join('')}</div>
    <section class="card section"><h2>Detalle de ventas del turno</h2>${salesDetail(summary, shift.storeId)}${shift.storeId !== 'choripan-playa' ? `<p>Merma del turno: <strong>${shift.totals.waste ?? 0} churros</strong></p>` : ''}</section>
    <section class="card section"><h2>Movimientos de efectivo</h2>
      <div class="button-row"><button class="secondary" data-action="cash-in"${disabled}>Registrar ingreso de efectivo</button><button class="secondary" data-action="cash-out"${disabled}>Registrar retiro de efectivo</button>
      </div>
    </section>
    <section class="card section"><h2>Cierre</h2>
      <p>Contá el efectivo. El cierre se confirma cuando se envían todas las operaciones.</p>
      ${shift.error ? `<p class="notice failure">${esc(shift.error)}</p>` : ''}
      ${shift.pendingClose ? '<p class="notice">Cierre pendiente de sincronización. <button class="quiet" data-action="last-close">Ver comprobante de cierre</button></p>' : ''}
      <div class="button-row"><button class="primary" data-action="close"${disabled}>Contar y cerrar turno</button>
      <button class="secondary" data-action="retry-sync">Sincronizar ahora</button><button class="quiet" data-action="backup">Exportar operaciones pendientes</button></div></section>`;
}
export function eventsTable(rows, { allowVoid = false, local = false } = {}) {
  return `<div class="table-wrap"><table><thead><tr><th scope="col">Nº / Hora</th><th scope="col">Operación</th><th scope="col">Valor</th><th scope="col">Estado</th></tr></thead><tbody>
    ${rows.map(row => {
      const event = local ? row.display : row;
      const synced = !!row.recordedAt;
      return `<tr><td><strong>#${String(event.seq).padStart(4, '0')}</strong><small>${hour(event.capturedAt)}</small></td>
      <td><button class="text-link" data-action="event-detail" data-id="${esc(event.id)}">${actionName[event.kind]}${event.kind === 'waste' ? ' · ' + event.quantity + ' churros' : ''}</button>${event.reason ? `<small>${esc(event.reason)}</small>` : ''}</td>
      <td>${event.amount === undefined ? (event.kind === 'close' ? brl(event.countedCash) : '—') : brl(event.amount)}</td>
      <td><span class="badge ${event.voidedBy || !synced ? 'amber' : 'green'}">${event.voidedBy ? 'Anulada' : synced ? 'Sincronizada' : 'Pendiente'}</span>
      ${allowVoid && event.kind === 'sale' && !event.voidedBy ? `<button class="text-link" data-action="edit-payment" data-id="${esc(event.id)}">Corregir pago</button><button class="text-link" data-action="void" data-id="${esc(event.id)}">Anular</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}
export function historyPage(shift, rows, more) {
  return header('Historial del turno', `${shift.terminalName} · ${dayLabel(shift.date)}`) +
    `<section class="card section"><h2>Operaciones registradas</h2>
    ${rows.length ? eventsTable(rows, { local: true, allowVoid: !shift.pendingClose && !shift.error }) : panelEmpty('Sin operaciones', 'Aquí aparecerán las ventas y los movimientos de este turno.')}
    ${more ? '<button class="secondary" data-action="history-more">Cargar más</button>' : ''}</section>`;
}
export function historyFilters(h, stores, active) {
  const periods = [...(active ? [['shift','Turno actual']] : []), ['day','Día'], ['week','Últimos 7 días'], ['month','Mes'], ['all','Todo el historial']];
  return `<div class="card section"><div class="chips">${periods.map(([id, name]) =>
    `<button class="chip${id === h.period ? ' selected' : ''}" data-action="history-period" data-id="${id}">${name}</button>`).join('')}</div>
    ${h.period !== 'shift' ? `<label>Foodtruck<select id="history-store">${stores.map(s => option(s.id, s.name, s.id === h.storeId)).join('')}</select></label>` : ''}
    ${['day','week','month'].includes(h.period) ? `<label>${h.period === 'week' ? 'Siete jornadas hasta el' : h.period === 'month' ? 'Mes' : 'Jornada'}<input id="history-date" type="${h.period === 'month' ? 'month' : 'date'}" value="${esc(h.period === 'month' ? h.date.slice(0,7) : h.date)}"></label>` : ''}</div>`;
}
export function periodSales(h, active, isAdmin) {
  const rows = h.rows.map(({shift, event}, index) => `<tr><td>${dayLabel(shift.date)} · ${hour(event.capturedAt)}<small>${esc(shift.operator)} · ${esc(shift.slot ?? shift.terminalName)}</small></td>
    <td><button class="text-link" data-action="period-receipt" data-id="${index}">Venta #${event.seq}</button><small>${event.items.map(i => esc(i.quantity + ' × ' + i.name)).join(', ')}</small></td>
    <td>${brl(event.amount)}<small>${paymentText(event.payments)}</small></td><td>${event.voidedBy ? 'Anulada' : event.paymentRevision ? 'Pago corregido' : 'Registrada'}
    ${!event.voidedBy && (active?.id === shift.shiftId && !active.pendingClose || isAdmin && shift.status === 'closed') ? `<button class="text-link" data-action="period-correct" data-id="${index}">Corregir pago</button>` : ''}</td></tr>`);
  return `<section class="card section"><h2>Ventas sincronizadas</h2>${h.error ? `<p class="notice">${esc(h.error)}</p>` : ''}
    ${rows.length ? '<div class="table-wrap"><table><thead><tr><th>Jornada y turno</th><th>Detalle</th><th>Importe</th><th>Estado</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div>' : h.loading ? '<p>Cargando…</p>' : h.error ? '' : '<p>Sin ventas en este período.</p>'}
    ${h.cursor ? '<button data-action="period-more" class="secondary">Cargar más</button>' : ''}<button data-action="period-refresh" class="quiet">Actualizar</button></section>`;
}
function paymentText(payments) {
  return METHODS.filter(m => payments[m]).map(m => paymentName[m] + ' ' + brl(payments[m])).join(' · ');
}
export function closingDetails(closing) {
  if (closing.terminal) {
    const rows = [['Efectivo', closing.countedCash, closing.expected],
      ...TERMINAL_METHODS.map(m => [paymentName[m], closing.terminal[m], closing.terminalExpected[m]])];
    const matches = rows.every(([, declared, expected]) => declared === expected);
    return `<p><strong>${matches ? 'Los cuatro medios cuadran.' : 'Hay diferencias para revisar.'}</strong></p>
      <div class="table-wrap"><table><thead><tr><th>Medio</th><th>Declarado</th><th>Pereyra CO</th><th>Diferencia</th></tr></thead><tbody>
      ${rows.map(([name, declared, expected]) => {
        const diff = declared - expected;
        return `<tr><td>${name}</td><td>${brl(declared)}</td><td>${brl(expected)}</td><td>${diff ? (diff > 0 ? 'De más ' : 'De menos ') + brl(Math.abs(diff)) : 'Cuadra'}</td></tr>`;
      }).join('')}</tbody></table></div>${closing.reason ? '<p>' + esc(closing.reason) + '</p>' : ''}`;
  }
  return `<dl class="ledger">${[['Efectivo esperado', closing.expected], ['Efectivo contado', closing.countedCash], ['Diferencia', closing.difference]]
    .map(([name, value]) => `<div><dt>${name}</dt><dd>${brl(value)}</dd></div>`).join('')}</dl>${closing.reason ? `<p>${esc(closing.reason)}</p>` : ''}`;
}
// Only display a receipt after the count has been durably queued or acknowledged.
export function closeReceiptFor(register, uid, id) {
  if (!uid) return null;
  const active = register?.shift;
  if (active?.uid === uid && active.pendingClose && active.closing && (!id || active.id === id))
    return { shift: active, synced: false };
  const closed = register?.lastClose;
  if (closed?.uid === uid && closed.status === 'closed' && closed.closing && (!id || closed.id === id))
    return { shift: closed, synced: true };
  return null;
}
const receiptAmount = cents => new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
export function closeReceipt(shift, synced) {
  const c = shift.closing;
  const rows = [['Efectivo', c.countedCash, c.expected],
    ...TERMINAL_METHODS.map(m => [paymentName[m], c.terminal?.[m], c.terminalExpected?.[m]])];
  // Older cash-only closes have no registered POSnet counts; do not present them as zeros.
  const complete = rows.every(([, declared, expected]) => Number.isInteger(declared) && Number.isInteger(expected));
  const differs = rows.some(([, declared, expected]) => Number.isInteger(declared) && Number.isInteger(expected) && declared !== expected);
  const result = differs ? 'Hay diferencias para revisar' : complete ? 'Los cuatro medios cuadran' : 'Arqueo de efectivo registrado';
  const status = synced ? 'Cierre sincronizado' : shift.error ? 'Sincronización bloqueada' : 'Guardado en el dispositivo · pendiente de sincronización';
  const captured = shift.closingCapturedAt ?? shift.countedAt ?? shift.closedAt;
  const money = value => Number.isInteger(value) ? receiptAmount(value) : '—';
  return `<article class="close-receipt" aria-label="Comprobante de cierre">
    <div class="close-receipt-brand">PEREYRA CO <span>CIERRE DE TURNO</span></div>
    <header class="close-receipt-header"><strong>${esc(shift.storeName)} · ${esc(shift.terminalName)}</strong>
      <span>${esc(shift.operator)} · Jornada ${esc(dayLabel(shift.date))}</span>
      ${Number.isFinite(captured) ? '<small>Conteo ' + esc(hour(captured)) + ' (hora de Brasilia)</small>' : ''}
    </header>
    <p class="close-receipt-status ${synced ? 'confirmed' : shift.error ? 'blocked' : 'pending'}" role="status">${status}</p>
    <div class="close-receipt-totals">
      <div><small>Ventas netas</small><strong>${brl(shift.totals.gross - shift.totals.voided)}</strong></div>
      <div><small>Fondo inicial</small><strong>${brl(shift.openingCash)}</strong></div>
    </div>
    <p class="close-receipt-result ${differs ? 'different' : complete ? 'matched' : ''}">${result}</p>
    <table class="close-receipt-table" aria-label="Comparación de cierre en reales">
      <caption>Importes en R$ · Diferencia = declarado − sistema</caption>
      <thead><tr><th scope="col">Medio</th><th scope="col">Declarado</th><th scope="col">Sistema</th><th scope="col">Diferencia</th></tr></thead>
      <tbody>${rows.map(([name, declared, expected]) => {
        const diff = Number.isInteger(declared) && Number.isInteger(expected) ? declared - expected : null;
        return `<tr><th scope="row">${name}</th><td>${money(declared)}</td><td>${money(expected)}</td><td class="${diff === null ? '' : diff === 0 ? 'matched' : 'different'}">${diff === null ? '—' : diff === 0 ? '0,00' : (diff > 0 ? '+' : '−') + receiptAmount(Math.abs(diff))}</td></tr>`;
      }).join('')}</tbody>
    </table>
    <small class="close-receipt-legend">+ Sobrante · − Faltante · — Sin conteo</small>
    ${c.reason ? '<p class="close-receipt-note"><strong>Observación:</strong> ' + esc(c.reason) + '</p>' : ''}
    <small class="close-receipt-ref">Ref. turno ${esc(shift.id?.slice(0, 12))}</small>
  </article>`;
}
export function receipt(event, shift, synced) {
  return `<p>${esc(shift.storeName)} · ${esc(shift.terminalName)} · ${dayLabel(shift.date)}</p>
    <p>${esc(actionName[event.kind])} #${String(event.seq).padStart(4, '0')} · ${hour(event.capturedAt)} · ${synced ? 'Sincronizada' : 'Guardada en el dispositivo'}</p>
    ${event.items ? `<dl class="ledger">${event.items.map(item => `<div><dt>${item.quantity} × ${esc(item.name)}${item.flavors.length ? `<small>${item.flavors.map(f => esc(f.name)).join(' · ')}</small>` : ''}</dt><dd>${brl(item.quantity * item.unitPrice)}</dd></div>`).join('')}</dl>
      <div class="total"><span>Total</span><strong>${brl(event.amount)}</strong></div>` : ''}
    ${event.kind === 'sale' ? `<p>Referencia para devolución <code>${esc(shift.id)}/${esc(event.id)}</code></p>` : ''}
    ${event.origin ? `<p>Devolución de la venta <code>${esc(event.origin.shiftId)}/${esc(event.origin.saleId)}</code></p>` : ''}
    ${event.payments ? `<p>${METHODS.filter(method => event.payments[method]).map(method => `${paymentName[method]} ${brl(event.payments[method])}`).join(' · ')}</p>` : ''}
    ${!event.items && event.amount !== undefined ? `<p>${brl(event.amount)}</p>` : ''}
    ${(event.corrections ?? []).map(c => `<p><strong>Corrección de pago · ${esc(c.operator)}</strong><br>${paymentText(c.before)} → ${paymentText(c.after)}<br>${esc(c.reason)}</p>`).join('')}
    ${event.kind === 'void' ? `<p>${event.restock ? 'Stock devuelto' : 'Sin devolución al stock'}</p>` : ''}
    ${event.kind === 'waste' ? `<p>Unidades de merma: ${event.quantity}</p>` : ''}
    ${event.closing ? closingDetails(event.closing) : event.reason ? `<p>${esc(event.reason)}</p>` : ''}
    <div class="button-row"><button type="button" class="secondary" data-action="print">Imprimir</button></div>`;
}
