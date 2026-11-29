import { METHODS } from '../shared/domain.mjs';
import { actionName, brl, categories, closingDetails, dayLabel, esc, eventsTable, header,
  hour, moneyInput, numberInput, option, panelEmpty, paymentName } from './view.mjs';

const tabs = { overview: 'Resumo', stores: 'Unidades e catálogos', users: 'Equipe', audit: 'Auditoria' };
const net = row => row.totals.gross - row.totals.voided;
export function adminPage({ date, tab, data, error, audit, detail, events, storeId }) {
  const nav = `<div class="chips admin-tabs">${Object.entries(tabs).map(([id, text]) => `<button class="chip${tab === id ? ' selected' : ''}" aria-pressed="${tab === id}" data-action="admin-tab" data-id="${id}">${text}</button>`).join('')}</div>`;
  const datePicker = `<label class="date-picker">Data do relatório<input id="report-date" type="date" value="${esc(date)}" required></label>`;
  const title = header('Painel administrativo', 'Acompanhe caixa, vendas e acessos de Cachoeira e Ingleses.', datePicker) + nav;
  if (error) return title + `<div class="notice failure">${esc(error)} <button data-action="refresh-admin" class="quiet">Tentar novamente</button></div>`;
  if (!data) return title + '<p class="notice">Carregando dados das unidades…</p>';
  if (tab === 'audit') {
    return title + `<section class="card section"><h2>Alterações administrativas</h2>
      ${!audit ? '<p>Carregando alterações…</p>' : audit.length ? `<ul class="list">${audit.map(row => `<li><div><strong>${actionName[row.action] ?? esc(row.action)}</strong><small>${esc(row.data.name ?? row.data.storeId ?? data.users.find(u => u.uid === row.data.targetUid)?.name ?? 'Alteração de acesso')}</small></div><small>${dayLabel(new Date(row.at).toISOString().slice(0, 10))} · ${hour(row.at)}</small></li>`).join('')}</ul>` :
        panelEmpty('Sem alterações', 'As próximas alterações administrativas aparecerão aqui.')}</section>`;
  }
  if (tab === 'users') {
    return title + `<section class="card section"><div class="card-heading"><div><h2>Equipe</h2></div>
      <button class="primary" data-action="edit-employee">Cadastrar operador com PIN</button></div>
      <button class="secondary" data-action="edit-user">Conceder acesso por e-mail</button>
      <ul class="list">${data.users.map(user => `<li><div><strong>${esc(user.name)}</strong><small>${user.pinAccount ? esc(data.stores.find(store => store.id === user.stores[0])?.name) : esc(user.email)} · ${user.role === 'admin' ? 'Administração' : 'Operação de caixa'}${user.pending ? ' · Firestore pendente' : user.active ? '' : ' · Inativo'}</small></div>
      <button data-action="${user.pinAccount ? 'edit-employee' : 'edit-user'}" data-id="${esc(user.uid)}" class="secondary">Editar</button></li>`).join('')}</ul></section>`;
  }
  if (tab === 'stores') {
    const store = data.stores.find(s => s.id === storeId) ?? data.stores[0];
    if (!store) return title + panelEmpty('Sem unidades', 'Confira a configuração do banco de dados.');
    return title + `<div class="store-grid"><section class="card section"><h2>Unidades</h2><ul class="list">${data.stores.map(entry => `<li>
      <button class="text-link" data-action="select-admin-store" data-id="${esc(entry.id)}"${entry.id === store.id ? ' aria-current="true"' : ''}>${esc(entry.name)}</button></li>`).join('')}</ul></section>
      <div><section class="card section"><div class="card-heading"><h2>${esc(store.name)}</h2><button class="secondary" data-action="rename-store" data-id="${esc(store.id)}">Editar nome</button></div>
      <h3>Caixas</h3><ul class="list">${store.terminals.map(t => `<li><div><strong>${esc(t.name)}</strong><small>${t.activeShiftId ? 'Turno aberto' : !t.active ? 'Inativo' : t.installationId ? 'Vinculado' : 'Disponível'} · ${t.stock} em estoque no último fechamento</small></div>
      <button class="secondary" data-action="edit-terminal" data-id="${esc(t.id)}" data-store="${esc(store.id)}">Editar</button></li>`).join('')}</ul>
      <button class="secondary" data-action="edit-terminal" data-store="${esc(store.id)}">Adicionar caixa</button></section>
      <section class="card section"><div class="card-heading"><div><h2>Catálogo</h2><p>Os preços novos entram no próximo turno.</p></div><button class="primary" data-action="edit-product" data-store="${esc(store.id)}">Adicionar produto</button></div>
      ${!store.catalog.length ? `<p class="notice">Cadastre os preços praticados nesta unidade.</p><button class="secondary" data-action="starter-catalog" data-store="${esc(store.id)}">Revisar catálogo base</button>` : ''}
      <ul class="list">${store.catalog.map(product => `<li><div><strong>${esc(product.name)}</strong><small>${brl(product.price)} · ${categories[product.category]}</small></div>
      <button class="secondary" data-action="edit-product" data-id="${esc(product.id)}" data-store="${esc(store.id)}">Editar</button></li>`).join('')}</ul></section></div></div>`;
  }
  const days = data.stores.map(store => store.day);
  const total = days.reduce((sum, day) => sum + net(day), 0);
  const sold = days.reduce((sum, day) => sum + day.totals.sold - day.totals.refunds, 0);
  const open = days.reduce((sum, day) => sum + day.opened - day.closed, 0);
  const max = Math.max(1, ...days.map(net));
  return title + `<div class="stats">${[['Vendas líquidas', brl(total)], ['Pedidos válidos', sold], ['Turnos em aberto na data', open]].map(([label, value]) =>
    `<div class="card stat"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
    <section class="card section"><div class="card-heading"><div><h2>Desempenho por unidade</h2><p>${dayLabel(date)}</p></div>
    <div class="button-row"><button class="secondary" data-action="refresh-admin">Atualizar</button><button class="secondary" data-action="export-report">Exportar CSV</button></div></div>
    <div class="table-wrap"><table class="report-table"><thead><tr><th scope="col">Unidade</th><th scope="col">Vendas líquidas</th><th scope="col">Turnos</th><th scope="col">Relatório</th></tr></thead><tbody>
    ${data.stores.map(({ id, name, day }) => `<tr><td><button class="text-link" data-action="admin-shifts" data-id="${esc(id)}">${esc(name)}</button></td>
      <td><strong>${brl(net(day))}</strong><progress value="${Math.max(0, net(day))}" max="${max}" aria-label="Vendas líquidas de ${esc(name)}"></progress></td>
      <td>${day.closed}/${day.opened} fechados</td><td><span class="badge ${day.publishedAt && day.opened === day.closed ? 'green' : 'neutral'}">${!day.publishedAt ? 'Em apuração' : day.opened > day.closed ? 'Publicado · turno aberto' : 'Publicado'}</span></td></tr>`).join('')}
    </tbody></table></div></section>
    ${detail ? `<section class="card section" id="admin-detail"><h2>Turnos de ${esc(detail.name)}</h2>
      ${!detail.rows ? '<p>Carregando turnos…</p>' : detail.rows.length ? `<ul class="list">${detail.rows.map(shift => `<li><div><strong>${esc(shift.terminalName)} · ${esc(shift.operator)}</strong>
      <small>${hour(shift.openedAt)} · ${shift.status === 'closed' ? 'Fechado' : 'Aberto'} · ${brl(shift.totals.gross - shift.totals.voided)}</small></div>
      <button class="secondary" data-action="admin-events" data-id="${esc(shift.id)}" data-store="${esc(shift.storeId)}">Ver operações</button></li>`).join('')}</ul>` : panelEmpty('Nenhum turno nesta data', 'Selecione outra unidade ou data.')}
      ${events ? `<h3>${esc(events.shift?.terminalName)} · Operações</h3>
        ${events.shift?.closing ? closingDetails(events.shift.closing) : ''}
        ${events.rows?.length ? eventsTable(events.rows) : '<p>Nenhuma operação carregada.</p>'}
        ${events.more ? '<button class="secondary" data-action="admin-events-more">Carregar mais</button>' : ''}` : ''}
    </section>` : ''}`;
}

export function userFields(user, stores) {
  return `<label>UID do Firebase<input name="uid" maxlength="128" value="${esc(user?.uid)}" required ${user ? 'readonly' : ''}></label>
    <label>E-mail da conta<input name="email" type="email" value="${esc(user?.email)}" required ${user ? 'readonly' : ''}></label>
    <label>Nome<input name="name" maxlength="70" value="${esc(user?.name)}" required></label>
    <label>Perfil<select name="role">${option('cashier', 'Operação de caixa', user?.role === 'cashier')}${option('admin', 'Administração', user?.role === 'admin')}</select></label>
    <fieldset><legend>Unidades do operador</legend>${stores.map(store => `<label class="check"><input type="checkbox" name="store" value="${esc(store.id)}"${user?.stores.includes(store.id) ? ' checked' : ''}>${esc(store.name)}</label>`).join('')}</fieldset>
    <label class="check"><input type="checkbox" name="active"${user?.active === false ? '' : ' checked'}>Conta ativa</label>`;
}
export function productFields(product) {
  return `<label>Nome<input name="name" required maxlength="70" value="${esc(product?.name)}"></label>
    ${moneyInput('price', 'Preço', product ? (product.price / 100).toFixed(2).replace('.', ',') : '')}
    <label>Categoria<select name="category">${Object.entries(categories).filter(([id]) => id !== 'all').map(([id, name]) => option(id, name, product?.category === id)).join('')}</select></label>
    ${numberInput('units', 'Unidades descontadas do estoque', product?.units ?? 1, 100)}
    ${numberInput('options', 'Sabores a escolher na promoção', product?.options ?? 0, 10)}
    ${product ? '<label class="check"><input type="checkbox" name="remove">Remover do catálogo do próximo turno</label>' : ''}`;
}
function safeCell(input) {
  const text = String(input ?? '');
  const safe = typeof input === 'string' && /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function reportCsv(date, stores) {
  const sep = n => (n / 100).toFixed(2).replace('.', ',');
  const columns = ['Data', 'Unidade', 'Vendas brutas (R$)', 'Estornos (R$)', 'Vendas líquidas (R$)',
    ...METHODS.map(method => paymentName[method] + ' (R$)'), 'Turnos abertos', 'Turnos fechados', 'Diferença de caixa (R$)', 'Revisão', 'Publicado'];
  const data = stores.map(({ name, day }) => [date, name, sep(day.totals.gross), sep(day.totals.voided), sep(net(day)),
    ...METHODS.map(method => sep(day.totals[method])), day.opened, day.closed, sep(day.difference), day.revision, day.publishedAt ? 'Sim' : 'Não']);
  return '\uFEFF' + [columns, ...data].map(row => row.map((cell, i) => i === 1 ? safeCell(cell) : '"' + cell + '"').join(';')).join('\r\n');
}
