import { expectedCash, METHODS } from '../shared/domain.mjs';
import { actionName, brl, categories, closingDetails, dayLabel, esc, eventsTable, header,
  hour, moneyInput, numberInput, option, panelEmpty, paymentName, salesDetail } from './view.mjs';

import { expensesPage } from './expenses-view.mjs';
import { closuresPage } from './closures-view.mjs';

const tabs = { overview: 'Resumen', closures: 'Cierres', finance: 'Gastos y temporada', stores: 'Locales y catálogos', users: 'Equipo', audit: 'Auditoría' };
const net = row => row.totals.gross - row.totals.voided;
export function adminPage({ date, tab, data, error, audit, detail, events, storeId, finance, closures, emailAuthenticated }) {
  const nav = `<div class="chips admin-tabs">${Object.entries(tabs).map(([id, text]) => `<button class="chip${tab === id ? ' selected' : ''}" aria-pressed="${tab === id}" data-action="admin-tab" data-id="${id}">${text}</button>`).join('')}</div>`;
  const datePicker = `<label class="date-picker">Fecha del informe<input id="report-date" type="date" value="${esc(date)}" required></label>`;
  const title = header('Administración de Pereyra CO', 'Ventas, gastos y cajas de tus puestos.', ['finance','closures'].includes(tab) ? '' : datePicker) + nav;
  if (error) return title + `<div class="notice failure">${esc(error)} <button data-action="refresh-admin" class="quiet">Volver a intentar</button></div>`;
  if (!data) return title + '<p class="notice">Cargando datos de los locales…</p>';
  if (tab === 'finance') return title + expensesPage(data.stores, finance);
  if (tab === 'closures') return title + closuresPage(data.stores, closures);
  if (tab === 'audit') {
    return title + `<section class="card section"><h2>Cambios administrativos</h2><button class="secondary" data-action="backup-relevo">Exportar operaciones locales pendientes de un relevo</button>
      ${!audit ? '<p>Cargando cambios…</p>' : audit.length ? `<ul class="list">${audit.map(row => `<li><div><strong>${actionName[row.action] ?? esc(row.action)}</strong><small>${esc(row.action === 'Ajuste de stock' ? `${data.stores.find(s => s.id === row.data.storeId)?.name ?? row.data.storeId} · ${row.data.before} → ${row.data.balance} · ${row.data.reason}` : row.data.name ?? row.data.storeId ?? data.users.find(u => u.uid === row.data.targetUid)?.name ?? 'Cambio de acceso')}</small></div><small>${dayLabel(new Date(row.at).toISOString().slice(0, 10))} · ${hour(row.at)}</small></li>`).join('')}</ul>` :
        panelEmpty('Sin cambios', 'Los próximos cambios administrativos aparecerán aquí.')}</section>`;
  }
  if (tab === 'users') {
    return title + `<section class="card section"><div class="card-heading"><div><h2>Equipo</h2></div>
      ${emailAuthenticated ? '<button class="primary" data-action="edit-employee">Crear empleado con PIN</button>' : ''}</div>
      ${emailAuthenticated ? '<div class="button-row"><button class="secondary" data-action="edit-user">Dar acceso por correo electrónico</button><button class="secondary" data-action="enroll-admin-pin">Activar PIN en este dispositivo</button><button class="secondary" data-action="revoke-admin-pin">Revocar mi PIN</button></div>' : '<p class="notice">Para crear o editar usuarios y permisos, salí e ingresá con tu correo electrónico.</p>'}
      <ul class="list">${data.users.map(user => `<li><div><strong>${esc(user.name)}</strong><small>${user.pinAccount ? esc(data.stores.find(store => store.id === user.stores[0])?.name) : esc(user.email)} · ${user.role === 'admin' ? 'Administración' : 'Operación de caja'}${user.pending ? ' · Firestore pendiente' : user.active ? '' : ' · Inactivo'}</small></div>
      ${emailAuthenticated ? `<button data-action="${user.pinAccount ? 'edit-employee' : 'edit-user'}" data-id="${esc(user.uid)}" class="secondary">Editar</button>` : ''}</li>`).join('')}</ul></section>`;
  }
  if (tab === 'stores') {
    const store = data.stores.find(s => s.id === storeId) ?? data.stores[0];
    if (!store) return title + panelEmpty('Sin locales', 'Revisá la configuración de la base de datos.');
    return title + `<div class="store-grid"><section class="card section"><h2>Locales</h2><ul class="list">${data.stores.map(entry => `<li>
      <button class="text-link" data-action="select-admin-store" data-id="${esc(entry.id)}"${entry.id === store.id ? ' aria-current="true"' : ''}>${esc(entry.name)}</button></li>`).join('')}</ul></section>
      <div><section class="card section"><div class="card-heading"><h2>${esc(store.name)}</h2><button class="secondary" data-action="rename-store" data-id="${esc(store.id)}">Editar nombre</button></div>
      <h3>Horario de caja</h3><label class="check"><input type="checkbox" data-schedule-store="${esc(store.id)}"${store.flexible ? '' : ' checked'}> Aplicar horario y relevo obligatorios</label><p>Activado: apertura desde las 08:00, relevo a las 16:00 y fin de ventas a las 03:00. Desactivado: apertura y cierre manual a cualquier hora.</p>
      <h3>Stock de ${store.id === 'choripan-playa' ? 'choripanes' : 'churros crudos'}</h3><p><strong>${store.rawStock}</strong> unidades según las ventas sincronizadas</p>
      <div class="button-row"><button class="primary" data-action="receive-stock" data-store="${esc(store.id)}">Agregar ${store.id === 'choripan-playa' ? 'choripanes' : 'churros crudos'}</button>
      <button class="secondary" data-action="adjust-stock" data-store="${esc(store.id)}">Editar stock</button><button class="secondary" data-action="refresh-admin">Actualizar</button></div>
      <h3>Cajas</h3><ul class="list">${store.terminals.map(t => `<li><div><strong>${esc(t.name)}</strong><small>${t.activeShiftId ? 'Turno abierto' : !t.active ? 'Inactivo' : t.installationId ? 'Vinculado' : 'Disponible'}</small></div>
      <button class="secondary" data-action="edit-terminal" data-id="${esc(t.id)}" data-store="${esc(store.id)}">Editar</button></li>`).join('')}</ul>
      <button class="secondary" data-action="edit-terminal" data-store="${esc(store.id)}">Agregar caja</button></section>
      <section class="card section"><div class="card-heading"><div><h2>Catálogo</h2><p>Los nuevos precios se aplican desde el próximo turno.</p></div><button class="primary" data-action="edit-product" data-store="${esc(store.id)}">Agregar producto</button></div>
      ${!store.catalog.length && store.id !== 'choripan-playa' ? `<p class="notice">Cargá los precios de este local.</p><button class="secondary" data-action="starter-catalog" data-store="${esc(store.id)}">Revisar catálogo base</button>` : ''}
      <ul class="list">${store.catalog.map(product => `<li><div><strong>${esc(product.name)}</strong><small>${brl(product.price)} · ${categories[product.category]}</small></div>
      <button class="secondary" data-action="edit-product" data-id="${esc(product.id)}" data-store="${esc(store.id)}">Editar</button></li>`).join('')}</ul></section></div></div>`;
  }
  const days = data.stores.map(store => store.day);
  const total = days.reduce((sum, day) => sum + net(day), 0);
  const sold = days.reduce((sum, day) => sum + day.totals.sold - day.totals.refunds, 0);
  const open = data.stores.reduce((sum, store) => sum + store.day.opened - store.day.closed - store.schedule.filter(s => s.status === 'Arqueo pendiente').length, 0);
  const max = Math.max(1, ...days.map(net));
  return title + `<div class="stats">${[['Ventas netas', brl(total)], ['Pedidos válidos', sold], ['Turnos abiertos en la fecha', open]].map(([label, value]) =>
    `<div class="card stat"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
    <section class="card section"><div class="card-heading"><div><h2>Resultados por local</h2><p>${dayLabel(date)}</p></div>
    <div class="button-row"><button class="secondary" data-action="refresh-admin">Actualizar</button><button class="secondary" data-action="export-report">Exportar CSV</button></div></div>
    <div class="table-wrap"><table class="report-table"><thead><tr><th scope="col">Local</th><th scope="col">Unidades vendidas del producto principal</th><th scope="col">Ventas netas</th><th scope="col">Turnos</th><th scope="col">Informe</th></tr></thead><tbody>
    ${data.stores.map(({ id, name, day, sales, schedule }) => `<tr><td><button class="text-link" data-action="admin-shifts" data-id="${esc(id)}">${esc(name)}</button>
      ${(schedule.some(s => s.slot === 'libre') ? [...new Set(schedule.map(s => s.slot))] : ['mañana', 'tarde']).map(slot => { const s = schedule.find(row => row.slot === slot);
        return `<small>Turno ${slot} · ${s ? esc(s.operator) + ' · ' + s.status + (s.discrepancy ? ' · Revisar relevo' : '') : 'Sin apertura programada registrada'}</small>`; }).join('')}</td><td>${id === 'choripan-playa' ? (sales.choripanes ?? 0) + ' choripanes' : sales.churros + ' churros'}</td>
      <td><strong>${brl(net(day))}</strong><progress value="${Math.max(0, net(day))}" max="${max}" aria-label="Ventas netas de ${esc(name)}"></progress></td>
      <td>${day.closed}/${day.opened} cerrados</td><td><span class="badge ${day.publishedAt && day.opened === day.closed ? 'green' : 'neutral'}">${!day.publishedAt ? 'En cálculo' : day.opened > day.closed ? 'Publicado · turno abierto' : 'Publicado'}</span></td></tr>`).join('')}
    </tbody></table></div>
    ${data.stores.map(store => `<details><summary>Detalle de ventas de ${esc(store.name)}</summary>${salesDetail(store.sales, store.id)}${store.id !== 'choripan-playa' ? `<p>Merma de la jornada: ${store.day.totals.waste ?? 0} churros</p>` : ''}</details>`).join('')}</section>
    ${detail ? `<section class="card section" id="admin-detail"><h2>Turnos de ${esc(detail.name)}</h2>
      ${!detail.rows ? '<p>Cargando turnos…</p>' : detail.rows.length ? `<ul class="list">${detail.rows.map(shift => `<li><div><strong>Turno ${esc(shift.flexible ? 'libre' : shift.slot ?? shift.terminalName)} · ${esc(shift.operator)}</strong>
      <small>${hour(shift.openedAt)} – ${shift.closedAt ? hour(shift.closedAt) : !shift.flexible && shift.cutoff <= Date.now() ? '03:00 · Arqueo pendiente' : 'Abierto'} · Ventas ${brl(net(shift))} · ${shift.storeId === 'choripan-playa' ? (shift.sales.choripanes ?? 0) + ' choripanes' : shift.sales.churros + ' churros'}</small>
      <small>Recibido ${brl(shift.openingCash)} · Esperado ${brl(expectedCash(shift))}</small>
      ${shift.closing ? closingDetails(shift.closing) : ''}
      ${shift.receivedFrom ? `<small>${esc(shift.receivedFrom.operator)} entregó ${brl(shift.receivedFrom.countedCash)} · Diferencia de relevo ${brl(shift.openingCash - shift.receivedFrom.countedCash)}</small>` : ''}
      ${shift.intervention ? `<small>Cierre por ${esc(shift.intervention.name)} · ${esc(shift.intervention.reason)}</small>` : ''}
      <details><summary>Ventas y rellenos del turno</summary>${salesDetail(shift.sales, shift.storeId)}${shift.storeId !== 'choripan-playa' ? `<p>Merma del turno: ${shift.totals.waste ?? 0} churros</p>` : ''}</details>
      ${shift.status !== 'closed' ? `<button class="secondary" data-action="handover-close" data-id="${esc(shift.id)}" data-store="${esc(shift.storeId)}">Cerrar por relevo</button>` : ''}</div>
      <button class="secondary" data-action="admin-events" data-id="${esc(shift.id)}" data-store="${esc(shift.storeId)}">Ver operaciones</button></li>`).join('')}</ul>` : panelEmpty('Sin turnos en esta fecha', 'Seleccioná otro local u otra fecha.')}
      ${events ? `<h3>${esc(events.shift?.terminalName)} · Operaciones</h3>
        ${events.shift?.closing ? closingDetails(events.shift.closing) : ''}
        ${events.rows?.length ? eventsTable(events.rows) : '<p>Sin operaciones cargadas.</p>'}
        ${events.more ? '<button class="secondary" data-action="admin-events-more">Cargar más</button>' : ''}` : ''}
    </section>` : ''}`;
}

export function userFields(user, stores) {
  return `<label>UID de Firebase<input name="uid" maxlength="128" value="${esc(user?.uid)}" required ${user ? 'readonly' : ''}></label>
    <label>Correo de la cuenta<input name="email" type="email" value="${esc(user?.email)}" required ${user ? 'readonly' : ''}></label>
    <label>Nombre<input name="name" maxlength="70" value="${esc(user?.name)}" required></label>
    <label>Perfil<select name="role">${option('cashier', 'Operación de caja', user?.role === 'cashier')}${option('admin', 'Administración', user?.role === 'admin')}</select></label>
    <fieldset><legend>Locales del operador</legend>${stores.map(store => `<label class="check"><input type="checkbox" name="store" value="${esc(store.id)}"${user?.stores.includes(store.id) ? ' checked' : ''}>${esc(store.name)}</label>`).join('')}</fieldset>
    <label class="check"><input type="checkbox" name="active"${user?.active === false ? '' : ' checked'}>Cuenta activa</label>`;
}
export function productFields(product, storeId) {
  return `<label>Nombre<input name="name" required maxlength="70" value="${esc(product?.name)}"></label>
    ${moneyInput('price', 'Precio', product ? (product.price / 100).toFixed(2).replace('.', ',') : '')}
    <label>Categoría<select name="category">${Object.entries(categories).filter(([id]) => id !== 'all' && (storeId === 'choripan-playa' ? !['churros','promos'].includes(id) : id !== 'choripan')).map(([id, name]) => option(id, name, product?.category === id)).join('')}</select></label>
    ${numberInput('units', 'Unidades que se descuentan del stock', product?.units ?? 1, 100)}
    ${numberInput('options', 'Sabores a elegir en la promoción', product?.options ?? 0, 10)}
    ${product ? '<label class="check"><input type="checkbox" name="remove">Quitar del catálogo del próximo turno</label>' : ''}`;
}
function safeCell(input) {
  const text = String(input ?? '');
  const safe = typeof input === 'string' && /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function reportCsv(date, stores) {
  const sep = n => (n / 100).toFixed(2).replace('.', ',');
  const columns = ['Fecha', 'Local', 'Ventas brutas (R$)', 'Anulaciones (R$)', 'Ventas netas (R$)',
    ...METHODS.map(method => paymentName[method] + ' (R$)'), 'Turnos abiertos', 'Turnos cerrados', 'Diferencia de caja (R$)', 'Revisión', 'Publicado'];
  const data = stores.map(({ name, day }) => [date, name, sep(day.totals.gross), sep(day.totals.voided), sep(net(day)),
    ...METHODS.map(method => sep(day.totals[method])), day.opened, day.closed, sep(day.difference), day.revision, day.publishedAt ? 'Sí' : 'No']);
  return '\uFEFF' + [columns, ...data].map(row => row.map((cell, i) => i === 1 ? safeCell(cell) : '"' + cell + '"').join(';')).join('\r\n');
}
