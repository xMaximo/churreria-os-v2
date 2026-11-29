import { businessDate, expectedCash, METHODS } from '../shared/domain.mjs';

export const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
export const brl = cents => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
export const decimal = cents => (cents / 100).toFixed(2).replace('.', ',');
export const dayLabel = day => day?.split('-').reverse().join('/') ?? '';
export const hour = time => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(time);
export const paymentName = { pix: 'Pix', debit: 'Débito', credit: 'Crédito', cash: 'Dinheiro', split: 'Misto' };
export const actionName = { sale: 'Venda', void: 'Estorno', stock: 'Contagem de estoque', 'cash-in': 'Suprimento', 'cash-out': 'Sangria', close: 'Fechamento', user: 'Acesso de usuário', store: 'Unidade', catalog: 'Catálogo', terminal: 'Caixa' };
export const categories = { all: 'Todos', churros: 'Churros', promos: 'Promoções', other: 'Outros' };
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
  if (!/^\d{1,6}(?:[.,]\d{1,2})?$/.test(text)) throw new Error('Informe um valor como 12,50.');
  const [whole, cents = ''] = text.replace('.', ',').split(',');
  return Number(whole) * 100 + Number(cents.padEnd(2, '0'));
}
export function brand() {
  return '<div class="brand"><img src="/icon-192.png" width="46" height="46" alt=""><div><strong>Churrería</strong><span>OS 2.0</span></div></div>';
}
export function panelEmpty(title, text) {
  return `<div class="empty"><span class="empty-icon" aria-hidden="true">◇</span><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
}
export function header(title, subtitle, action = '') {
  return `<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${action}</div>`;
}
export function boot(message, retry = false) {
  return `<main class="access"><section class="access-card">${brand()}<h1>${esc(message)}</h1>${retry ? '<button class="primary" data-action="reload">Tentar novamente</button>' : ''}</section></main>`;
}
export function login(emailMode = false) {
  return `<main class="access"><section class="access-card">${brand()}<h1>Entrar no sistema</h1>${emailMode ? `
    <form data-form="login">
      <label>E-mail<input type="email" name="email" required autocomplete="username" placeholder="voce@empresa.com"></label>
      <label>Senha<input type="password" name="password" required autocomplete="current-password"></label>
      <button class="primary" type="submit">Entrar</button>
      <button class="quiet" type="button" data-action="reset-password">Redefinir senha</button>
    </form><button class="quiet" type="button" data-action="login-mode">Entrar com PIN</button>` : `
    <form data-form="login-pin">
      <label>PIN pessoal<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required autocomplete="off"></label>
      <button class="primary" type="submit">Entrar</button>
    </form><button class="quiet" type="button" data-action="login-mode">Entrar com e-mail</button>`}
  </section></main>`;
}
export function shell({ nav, user, store, view, content, sync }) {
  return `<div class="layout"><aside class="sidebar">${brand()}
    <nav aria-label="Principal">${nav.map(([id, name]) => `<button data-action="navigate" data-id="${id}"${view === id ? ' aria-current="page"' : ''}><span aria-hidden="true">${symbol[id] ?? '▣'}</span>${name}</button>`).join('')}</nav>
    <div class="sidebar-footer"><span aria-hidden="true">${esc((user.name || 'O').slice(0, 1).toUpperCase())}</span><div><strong>${esc(user.name)}</strong><small>${user.role === 'admin' ? 'Administração' : 'Operação de caixa'}</small></div></div>
    </aside><div class="workspace"><header class="topbar"><div class="where"><strong>${esc(store?.storeName ?? 'Churrería OS')}</strong><span>${esc(store?.terminalName ?? dayLabel(businessDate()))}</span></div><div class="top-actions"><span id="sync-state">${sync}</span><button type="button" class="quiet sign-out" data-action="logout">Sair</button></div></header>
    <main class="page">${content}</main></div></div>`;
}
export function status(shift, online, opening, sending) {
  if (shift?.error) return '<span class="badge error">Sincronização bloqueada</span>';
  const pending = shift ? shift.nextSeq - shift.acknowledged - 1 : 0;
  if (pending) return `<span class="badge amber">${pending} ${pending === 1 ? 'pendente' : 'pendentes'}${online && sending ? ' · enviando' : ''}</span>`;
  if (!online) return '<span class="badge amber">Sem conexão</span>';
  if (opening) return '<span class="badge amber">Abertura pendente</span>';
  return '<span class="badge green">Conectado</span>';
}
export function openingPage(stores, storeId, lastClose, intent, occupied, loadError, pinEmployee = false) {
  const selected = stores.find(store => store.id === storeId) ?? stores[0];
  const assigned = pinEmployee && selected?.terminals.find(terminal => terminal.id === 'caixa-01');
  return header('Abrir turno', 'Vendas, estoque e caixa ficam vinculados a este turno.') + `
    ${lastClose ? `<div class="notice success">Turno anterior fechado e sincronizado. <button class="quiet" data-action="last-close">Ver fechamento</button></div>` : ''}
    ${loadError ? `<div class="notice failure">${esc(loadError)} <button class="quiet" data-action="reload-context">Recarregar</button></div>` : ''}
    <section class="card open-card"><div class="card-heading"><h2>Identificação do caixa</h2><p>A abertura exige conexão com o servidor.</p></div>
    ${occupied ? panelEmpty('Turno em andamento', 'Entre com a conta que abriu o turno neste aparelho.') :
      intent ? '<p class="notice">Existe uma abertura pendente. Retome com os mesmos dados.</p><button class="primary" data-action="retry-open">Retomar abertura</button>' :
      !selected ? panelEmpty('Nenhuma unidade disponível', 'Confira o acesso com a administração.') :
      pinEmployee && !assigned ? panelEmpty(selected.name, 'Caixa 01 indisponível neste aparelho.') :
      `<form data-form="open">
        ${pinEmployee ? `<p><strong>${esc(selected.name)} · ${esc(assigned.name)}</strong></p>
          <input type="hidden" name="storeId" value="${esc(selected.id)}"><input type="hidden" name="terminalId" value="${esc(assigned.id)}">` : `
        <label>Unidade<select id="open-store" name="storeId" aria-label="Unidade">${stores.map(store => option(store.id, store.name, store.id === selected.id)).join('')}</select></label>
        <label>Caixa<select name="terminalId" aria-label="Caixa" required>${selected.terminals.length ? selected.terminals.map(t => option(t.id, t.name)).join('') : option('', 'Nenhum caixa disponível neste aparelho')}</select></label>`}
        ${moneyInput('openingCash', 'Dinheiro de abertura', '0,00')}
        <button type="submit" class="primary"${selected.terminals.length ? '' : ' disabled'}>Abrir turno</button>
      </form>`}
    </section>`;
}
export function salePage({ shift, draft, priced, payment, split, tendered, category, query, lastSale }) {
  const products = shift.catalog.filter(product => (category === 'all' || product.category === category) &&
    product.name.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR')));
  const blocked = shift.pendingClose || !!shift.error;
  let change = 0;
  try { change = Math.max(0, parseMoney(tendered, true) - (priced?.amount ?? 0)); } catch { /* incomplete amount */ }
  return header('Nova venda', `Turno de ${shift.operator} · ${dayLabel(shift.date)}`,
    `<span class="stock-chip"><small>Churros disponíveis</small><strong>${shift.stock}</strong></span>`) +
    `${blocked ? `<div class="notice ${shift.error ? 'failure' : ''}">${esc(shift.error ?? 'Fechamento registrado neste aparelho. Aguarde a sincronização.')}
      <button class="quiet" data-action="retry-sync">Sincronizar agora</button>
      <button class="quiet" data-action="backup">Exportar fila</button></div>` : ''}
    ${lastSale ? `<div class="notice success">Venda ${String(lastSale.seq).padStart(4, '0')} registrada. <button class="quiet" data-action="last-sale">Ver comprovante</button></div>` : ''}
    <div class="pos-grid"><section class="card catalog" aria-label="Catálogo">
      <div class="card-heading"><h2>Produtos</h2><input type="search" id="product-search" aria-label="Buscar produto" placeholder="Buscar produto" value="${esc(query)}"></div>
      <div class="chips" aria-label="Categorias">${Object.entries(categories).map(([id, text]) => `<button type="button" class="chip${category === id ? ' selected' : ''}" data-action="category" data-id="${id}" aria-pressed="${category === id}">${text}</button>`).join('')}</div>
      <div class="products">${products.map(product => `<button type="button" class="product" data-action="add-product" data-id="${esc(product.id)}"${blocked || product.units > shift.stock ? ' disabled' : ''}>
        <span class="product-mark ${product.category}" aria-hidden="true">${product.category === 'promos' ? '✦' : product.category === 'other' ? '◇' : '≋'}</span>
        <span class="product-info"><strong>${esc(product.name)}</strong><small>${product.options ? `${product.options} sabores` : categories[product.category]}</small></span>
        <b>${brl(product.price)}</b><span class="add" aria-hidden="true">+</span></button>`).join('') || panelEmpty('Nenhum produto encontrado', 'Tente outra busca ou categoria.')}</div>
    </section>
    <section class="card checkout" id="pedido"><div class="card-heading"><h2>Pedido atual</h2><span class="badge neutral">${priced ? priced.items.reduce((a, item) => a + item.quantity, 0) : 0} itens</span></div>
      ${priced ? `<div class="cart-lines">${priced.items.map((item, index) => `<div class="cart-line">
        <div><strong>${esc(item.name)}</strong>${item.flavors.length ? `<small>${item.flavors.map(f => esc(f.name)).join(' · ')}</small>` : ''}<b>${brl(item.unitPrice * item.quantity)}</b></div>
        <div class="stepper"><button aria-label="Remover uma unidade de ${esc(item.name)}" data-action="quantity" data-id="${index}" data-delta="-1"${blocked ? ' disabled' : ''}>−</button><span>${item.quantity}</span><button aria-label="Adicionar uma unidade de ${esc(item.name)}" data-action="quantity" data-id="${index}" data-delta="1"${blocked ? ' disabled' : ''}>+</button></div>
      </div>`).join('')}</div>` : panelEmpty('O pedido está vazio', 'Toque em um produto para começar.')}
      <div class="total"><span>Total do pedido</span><strong>${brl(priced?.amount ?? 0)}</strong></div>
      <form data-form="sale" data-draft="${esc(draft?.id)}">
        <div class="field-label">Pagamento recebido</div>
        <div class="payments">${[...METHODS, 'split'].map(method => `<button type="button" class="chip${payment === method ? ' selected' : ''}" data-action="payment" data-id="${method}" aria-pressed="${payment === method}">${paymentName[method]}</button>`).join('')}</div>
        ${payment === 'split' ? `<div class="split">${METHODS.map(method => moneyInput(method, paymentName[method], split[method], false)).join('')}</div>` : ''}
        ${payment === 'cash' ? `<div class="tender">${moneyInput('tendered', 'Valor recebido para calcular troco', tendered, false)}<span id="change-value">Troco ${brl(change)}</span></div>` : ''}
        <button class="primary checkout-submit" type="submit"${!priced || blocked ? ' disabled' : ''}>Registrar venda</button>
        ${priced ? '<button class="quiet" type="button" data-action="clear-cart">Limpar pedido</button>' : ''}
      </form>
    </section>
    ${priced ? `<button class="mobile-order primary" data-action="jump-order">Ver pedido <strong>${brl(priced.amount)}</strong></button>` : ''}
    </div>`;
}
export function cashPage(shift) {
  const disabled = shift.pendingClose || shift.error ? ' disabled' : '';
  return header('Controle de caixa', `Turno de ${shift.operator} · ${dayLabel(shift.date)}`) +
    `<div class="stats">${[
      ['Saldo esperado em dinheiro', brl(expectedCash(shift))],
      ['Vendas líquidas', brl(shift.totals.gross - shift.totals.voided)],
      ['Churros disponíveis', shift.stock]
    ].map(([title, value]) => `<div class="card stat"><span>${title}</span><strong>${value}</strong></div>`).join('')}</div>
    <section class="card section"><h2>Movimentações</h2><dl class="ledger">
    ${[['Abertura', shift.openingCash], ...METHODS.map(method => [paymentName[method], shift.totals[method]]),
      ['Suprimentos', shift.totals.cashIn], ['Sangrias', shift.totals.cashOut], ['Estornos', shift.totals.voided]]
      .map(([title, value]) => `<div><dt>${title}</dt><dd>${brl(value)}</dd></div>`).join('')}</dl>
      <div class="button-row"><button class="secondary" data-action="cash-in"${disabled}>Registrar suprimento</button><button class="secondary" data-action="cash-out"${disabled}>Registrar sangria</button>
      <button class="secondary" data-action="stock"${disabled}>Contar estoque</button></div>
    </section>
    <section class="card section"><h2>Fechamento</h2>
      <p>Conte o dinheiro físico. O fechamento será confirmado após o envio de todas as operações.</p>
      ${shift.error ? `<p class="notice failure">${esc(shift.error)}</p>` : ''}
      ${shift.pendingClose ? '<p class="notice">Fechamento aguardando sincronização.</p>' : ''}
      <div class="button-row"><button class="primary" data-action="close"${disabled}>Contar e fechar turno</button>
      <button class="secondary" data-action="retry-sync">Sincronizar agora</button><button class="quiet" data-action="backup">Exportar operações pendentes</button></div></section>`;
}
export function eventsTable(rows, { allowVoid = false, local = false } = {}) {
  return `<div class="table-wrap"><table><thead><tr><th scope="col">Nº / Hora</th><th scope="col">Operação</th><th scope="col">Valor</th><th scope="col">Situação</th></tr></thead><tbody>
    ${rows.map(row => {
      const event = local ? row.display : row;
      const synced = !!row.recordedAt;
      return `<tr><td><strong>#${String(event.seq).padStart(4, '0')}</strong><small>${hour(event.capturedAt)}</small></td>
      <td><button class="text-link" data-action="event-detail" data-id="${esc(event.id)}">${actionName[event.kind]}</button>${event.reason ? `<small>${esc(event.reason)}</small>` : ''}</td>
      <td>${event.amount === undefined ? (event.kind === 'close' ? brl(event.countedCash) : '—') : brl(event.amount)}</td>
      <td><span class="badge ${event.voidedBy || !synced ? 'amber' : 'green'}">${event.voidedBy ? 'Estornada' : synced ? 'Sincronizada' : 'Pendente'}</span>
      ${allowVoid && event.kind === 'sale' && !event.voidedBy ? `<button class="text-link" data-action="void" data-id="${esc(event.id)}">Estornar</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}
export function historyPage(shift, rows, more) {
  return header('Histórico do turno', `${shift.terminalName} · ${dayLabel(shift.date)}`) +
    `<section class="card section"><h2>Operações registradas</h2>
    ${rows.length ? eventsTable(rows, { local: true, allowVoid: !shift.pendingClose && !shift.error }) : panelEmpty('Nenhuma operação', 'As vendas e movimentações deste turno vão aparecer aqui.')}
    ${more ? '<button class="secondary" data-action="history-more">Carregar mais</button>' : ''}</section>`;
}
export function closingDetails(closing) {
  return `<dl class="ledger">${[['Dinheiro esperado', closing.expected], ['Dinheiro contado', closing.countedCash], ['Diferença', closing.difference]]
    .map(([name, value]) => `<div><dt>${name}</dt><dd>${brl(value)}</dd></div>`).join('')}</dl>${closing.reason ? `<p>${esc(closing.reason)}</p>` : ''}`;
}
export function receipt(event, shift, synced) {
  return `<p>${esc(shift.storeName)} · ${esc(shift.terminalName)} · ${dayLabel(shift.date)}</p>
    <p>${esc(actionName[event.kind])} #${String(event.seq).padStart(4, '0')} · ${hour(event.capturedAt)} · ${synced ? 'Sincronizada' : 'Guardada no aparelho'}</p>
    ${event.items ? `<dl class="ledger">${event.items.map(item => `<div><dt>${item.quantity} × ${esc(item.name)}${item.flavors.length ? `<small>${item.flavors.map(f => esc(f.name)).join(' · ')}</small>` : ''}</dt><dd>${brl(item.quantity * item.unitPrice)}</dd></div>`).join('')}</dl>
      <div class="total"><span>Total</span><strong>${brl(event.amount)}</strong></div>` : ''}
    ${event.payments ? `<p>${METHODS.filter(method => event.payments[method]).map(method => `${paymentName[method]} ${brl(event.payments[method])}`).join(' · ')}</p>` : ''}
    ${!event.items && event.amount !== undefined ? `<p>${brl(event.amount)}</p>` : ''}
    ${event.kind === 'stock' ? `<p>${event.stockBefore} → ${event.stockAfter} churros</p>` : ''}
    ${event.kind === 'void' ? `<p>${event.restock ? 'Estoque devolvido' : 'Sem devolução ao estoque'}</p>` : ''}
    ${event.closing ? closingDetails(event.closing) : event.reason ? `<p>${esc(event.reason)}</p>` : ''}
    <div class="button-row"><button type="button" class="secondary" data-action="print">Imprimir</button></div>`;
}
