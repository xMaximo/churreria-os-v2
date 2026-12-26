import './style.css';
import * as local from './local.mjs';
import { categories as expenseCategories, expenseUnits } from '../shared/expenses.mjs';
import { summarizeSales } from '../shared/sales-summary.mjs';
import { connect, errorText, transient } from './firebase.mjs';
import { shiftSchedule, METHODS, priceLines, requireValue, starterCatalog, TERMINAL_METHODS } from '../shared/domain.mjs';
import { adminPage, productFields, reportCsv, userFields } from './admin-view.mjs';
import {
  actionName, boot, brl, cashPage, closingDetails, esc, historyPage, login, moneyInput, numberInput, openingPage,
  decimal, historyFilters, periodSales, paymentName, option, parseMoney, receipt, salePage, shell, status
} from './view.mjs';

const app = document.querySelector('#app');
const salesLog = { period: 'shift', storeId: '', date: shiftSchedule().date, rows: [], cursor: null, request: 0 };
async function loadSales(more = false) {
  const request = ++salesLog.request;
  if (!more) { salesLog.rows = []; salesLog.cursor = null; }
  salesLog.loading = true;
  salesLog.error = null;
  draw();
  try {
    const result = await api.history({ storeId: salesLog.storeId, date: salesLog.date, period: salesLog.period, cursor: salesLog.cursor });
    if (request === salesLog.request) { salesLog.rows.push(...result.sales); salesLog.cursor = result.cursor; }
  } catch (error) {
    if (request === salesLog.request) salesLog.error = errorText(error);
  } finally {
    if (request === salesLog.request) { salesLog.loading = false; draw(); }
  }
}
function correctPayment(event, targetShift, closed = false) {
  const requestId = crypto.randomUUID();
  const paidWith = METHODS.filter(m => event.payments[m]);
  const selected = paidWith.length === 1 ? paidWith[0] : 'split';
  modalForm('Corregir medio de pago', `<p>Venta #${event.seq} · Total ${brl(event.amount)}</p>
    <label>Medio de pago correcto<select name="correct-method">${[...METHODS,'split'].map(m => option(m, paymentName[m], selected === m)).join('')}</select></label>
    <div id="correct-split"${selected === 'split' ? '' : ' hidden'}>` +
    METHODS.map(m => moneyInput(m, paymentName[m], decimal(event.payments[m] ?? 0), false)).join('') + '</div>' + reasonField(), 'Guardar corrección', async data => {
      const method = data.get('correct-method');
      const payments = method === 'split' ? Object.fromEntries(METHODS.map(m => [m, parseMoney(data.get(m), true)])) : { [method]: event.amount };
      const fields = { saleId: event.id, paymentRevision: event.paymentRevision ?? 0, payments, reason: data.get('reason') };
      if (closed) await api.correctClosed({ ...fields, id: requestId, shiftId: targetShift, storeId: salesLog.storeId });
      else {
        requireValue(shift()?.id === targetShift, 'El turno cambió. Actualizá el historial.');
        await saveOperation({ ...fields, kind: 'payment-change' }, salesLog.period !== 'shift');
        if (lastSale?.id === event.id) lastSale = null;
      }
      closeModal();
      if (salesLog.period !== 'shift') await loadSales();
    });
}
let cashSummary = summarizeSales([]);
let emailLogin = false, adminPinLoginMode = false;
const dialog = document.createElement('dialog');
const toast = document.createElement('div');
toast.className = 'toast';
toast.setAttribute('role', 'status');
document.body.append(dialog, toast);
let api, user, session, register, loadingError, modal, lastSale, notifyTimer;
let view = 'sale', category = 'all', query = '', storeId, checkoutId, payment = 'pix', split = {}, tendered = '';
let localRows = [], historyLimit = 50, busy = false, syncing = false, retryAt = 0, failures = 0, opening = false, openingRetryAt = 0;
const admin = { date: shiftSchedule().date, tab: 'overview', data: null, request: 0,
  finance: { from: '2026-12-01', to: '2027-04-30', unit: '', report: null } };
function shiftNotice(active) {
  if (active?.flexible) return '';
  if (active?.cutoff <= Date.now()) return 'Jornada finalizada a las 03:00. Entrá en Caja para completar el arqueo.';
  if (['mañana','libre'].includes(active?.slot) && active.handover <= Date.now()) return 'Hora del relevo. Terminá el pedido en curso y entregá el efectivo desde Caja.';
  return '';
}

function message(text, failure = false) {
  clearTimeout(notifyTimer);
  toast.textContent = text;
  toast.classList.toggle('is-error', failure);
  toast.classList.add('visible');
  notifyTimer = setTimeout(() => toast.classList.remove('visible'), 6500);
}
function shift() { return user && register?.shift?.uid === user.uid ? register.shift : null; }
function draft() { return shift() ? register.draft : null; }
function priced() { return draft() ? priceLines(draft().lines, shift().catalog) : null; }
function selectedSale() { return localRows.find(row => row.id === lastSale?.id); }
function netBadge() { return status(shift(), navigator.onLine, !!register?.intent, syncing); }
function drawBadge() { const target = document.querySelector('#sync-state'); if (target) target.innerHTML = netBadge(); }
function draw() {
  if (user === undefined) return;
  if (!user) { app.innerHTML = login(emailLogin, adminPinLoginMode, api?.hasAdminDevice() ?? false); return; }
  const active = shift();
  if (checkoutId !== draft()?.id) {
    checkoutId = draft()?.id;
    payment = 'pix';
    split = {};
    tendered = '';
  }
  const isAdmin = session?.user.role === 'admin';
  const nav = active ? [['sale', 'Venta'], ['cash', 'Caja'], ['history', 'Historial']] : [['sale', 'Turno']];
  if (!active && session?.stores?.length) nav.push(['history', 'Historial']);
  if (isAdmin) nav.push(['admin', 'Administración']);
  const focused = document.activeElement;
  const searchActive = focused?.id === 'product-search';
  const openStoreActive = focused?.id === 'open-store';
  const paymentField = focused?.form?.dataset.form === 'sale' ? focused.name : '';
  const selection = (searchActive || paymentField) ? [focused.selectionStart, focused.selectionEnd] : null;
  let content;
  if (view === 'admin' && isAdmin) content = adminPage({ ...admin, emailAuthenticated: api.emailAuthenticated() });
  else if (view === 'history') content = historyFilters(salesLog, session?.stores ?? [], active) +
    (active && salesLog.period === 'shift' ? historyPage(active, localRows.slice(0, historyLimit), localRows.length > historyLimit) : periodSales(salesLog, active, isAdmin));
  else if (!active) content = openingPage(session?.stores ?? [], storeId,
    register?.lastClose?.uid === user.uid ? register.lastClose : null, register?.intent?.uid === user.uid ? register.intent : null,
    !!register?.shift || (!!register?.intent && register.intent.uid !== user.uid) || session?.occupied, loadingError, user.uid.startsWith('employee-'));
  else if (view === 'cash') content = cashPage(active, cashSummary);

  else content = salePage({ shift: active, draft: draft(), priced: priced(), payment, split, tendered, category, query, lastSale });
  if (active && view !== 'admin' && shiftNotice(active)) content = `<p class="notice">${shiftNotice(active)}</p>` + content;
  app.innerHTML = shell({
    nav, user: session?.user ?? { name: active?.operator ?? user.email, role: '' }, store: active, view, content, sync: netBadge()
  });
  if (searchActive || openStoreActive || paymentField) {
    const next = searchActive ? document.querySelector('#product-search') : openStoreActive ? document.querySelector('#open-store') :
      app.querySelector(`[data-form="sale"] [name="${CSS.escape(paymentField)}"]`);
    if (next) {
      next.focus({ preventScroll: true });
      if (selection?.every(Number.isInteger)) next.setSelectionRange(...selection);
    }
  }
}
let refreshVersion = 0;
async function refresh() {
  const version = ++refreshVersion;
  const current = await local.state();
  if (version !== refreshVersion) return;
  const active = current?.shift?.uid === user?.uid ? current?.shift : null;
  const previous = register?.shift;
  const changed = register?.revision !== current?.revision || previous?.id !== current?.shift?.id ||
    previous?.nextSeq !== current?.shift?.nextSeq || previous?.error !== current?.shift?.error ||
    register?.intent?.shiftId !== current?.intent?.shiftId;
  register = current;
  if (view === 'cash' && active) {
    const entries = await local.history(active.id, active.nextSeq, active.nextSeq);
    if (version !== refreshVersion || view !== 'cash') return;
    const catalog = new Map(active.catalog.map(p => [p.id, p]));
    cashSummary = summarizeSales(entries.flatMap(({ display }) => display.kind === 'sale' && !display.voidedBy
      ? display.items.map(item => ({ ...catalog.get(item.productId), ...item })) : []));
  }
  if ((view === 'history' && salesLog.period === 'shift') || (view === 'sale' && lastSale)) {
    const rows = active ? await local.history(active.id, undefined, historyLimit + 1) : [];
    if (version !== refreshVersion) return;
    localRows = rows;
  }
  if (changed || view === 'history' || view === 'cash') draw();
  else drawBadge();
  if (previous && !active && view !== 'admin') {
    view = 'sale';
    lastSale = null;
    draw();
    if (navigator.onLine) await context();
  }
}
async function context(onlySchedule = false) {
  if (!user || !navigator.onLine) return;
  const uid = user.uid;
  try {
    const loaded = await api.context({ installationId: register.installationId, localShiftId: register.shift?.id, localStoreId: register.shift?.storeId });
    if (user?.uid !== uid) return;
    if (onlySchedule && (!loaded.active || loaded.active.id !== register.shift?.id || !!loaded.active.flexible === !!register.shift.flexible)) return;
    session = loaded;
    if (loaded.closed && loaded.closed.id === register.shift?.id) { await local.acceptRemoteClose(loaded.closed); register = await local.state(); }
    loadingError = null;
    if (loaded.active && register.shift?.id === loaded.active.id && !!register.shift.flexible !== !!loaded.active.flexible) {
      await local.syncSchedule(uid, loaded.active.id, !!loaded.active.flexible);
      register = await local.state();
    }
    if (loaded.active && !register.shift && !register.intent) await local.resumeShift(uid, loaded.active);
  } catch (error) {
    if (user?.uid === uid && api.pinAuthenticated() && error.code === 'api/unauthenticated') {
      await api.logout();
      message('Volvé a ingresar con tu PIN.');
    } else if (user?.uid === uid) loadingError = errorText(error);
  }
  if (user?.uid === uid) draw();
}
async function sendOpening() {
  const intent = register.intent;
  if (!user || !intent || opening || !navigator.onLine || intent.uid !== user.uid) return;
  opening = true;
  drawBadge();
  try {
    const { uid, ...data } = intent;
    const opened = await api.open(data);
    await local.resumeShift(uid, opened);
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    openingRetryAt = 0;
    message('Turno abierto.');
  } catch (error) {
    openingRetryAt = Date.now() + 30_000;
    if (!transient(error) && error.code !== 'api/unauthenticated') {
      // A definitive rejection is safe to clear. A lost response keeps the original opening ID.
      await local.clearIntent(intent.shiftId);
      await context();
    }
    throw error;
  } finally {
    opening = false;
    await refresh();
  }
}
async function flush(force = false) {
  if (!user || !navigator.onLine || syncing || (!force && (Date.now() < retryAt || shift()?.error))) return;
  const uid = user.uid;
  syncing = true;
  drawBadge();
  try {
    while (user?.uid === uid && navigator.onLine) {
      const pending = await local.nextPending(uid);
      if (!pending) break;
      const { shift: active, entry } = pending;
      try {
        const result = await api.post({ storeId: active.storeId, shiftId: active.id, installationId: active.installationId, event: entry.raw });
        await local.acknowledge(uid, active.id, result);
        failures = 0;
        retryAt = 0;
      } catch (error) {
        if (!transient(error)) {
          await local.syncError(uid, active.id, entry.seq, errorText(error));
          message(errorText(error), true);
        } else {
          failures++;
          retryAt = Date.now() + Math.min(60_000, 1500 * 2 ** Math.min(failures, 6));
        }
        break;
      }
    }
  } finally {
    syncing = false;
    await refresh();
    drawBadge();
  }
}
function sideTask(promise) { return promise.catch(error => message(errorText(error), true)); }
async function act(operation) {
  if (busy) return;
  busy = true;
  try { await operation(); }
  catch (error) {
    if (modal && dialog.open) dialog.querySelector('.modal-error').textContent = errorText(error);
    else message(errorText(error), true);
  } finally { busy = false; }
}
function modalForm(title, body, submit, handler) {
  modal = handler;
  dialog.innerHTML = `<form data-form="modal"><div class="modal-heading"><h2>${esc(title)}</h2><button type="button" class="quiet" data-action="dismiss" aria-label="Cerrar">✕</button></div>
    <div class="modal-body">${body}</div><p class="modal-error" role="alert"></p>
    ${submit ? `<div class="button-row"><button class="primary" type="submit">${esc(submit)}</button><button class="quiet" type="button" data-action="dismiss">Cancelar</button></div>` : ''}</form>`;
  if (!dialog.open) dialog.showModal();
}
function closeModal() { if (dialog.open) dialog.close(); modal = null; }
function terminalFields() {
  return '<fieldset><legend>Reporte del POSnet</legend><p>Copiá los importes de este puesto y turno, antes de comisiones. Si un medio no tuvo cobros, ingresá 0.</p>' +
    TERMINAL_METHODS.map(m => moneyInput(m, paymentName[m])).join('') + '</fieldset>';
}
function readTerminal(data) {
  return Object.fromEntries(TERMINAL_METHODS.map(m => [m, parseMoney(data.get(m))]));
}
function reasonField(required = true) {
  return '<label>Motivo<textarea name="reason" rows="2" maxlength="120"' + (required ? ' required' : '') + '></textarea></label>';
}
function download(name, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
async function saveOperation(payload, waitForSync = false) {
  const event = await local.queue(user.uid, payload);
  if (event.kind === 'sale') lastSale = event;
  await refresh();
  if (event.kind !== 'sale') message(event.kind === 'close' ? 'Cierre guardado en el dispositivo.' : 'Operación guardada en el dispositivo.');
  if (waitForSync) await flush(); else sideTask(flush());
  return event;
}
async function addProduct(id, flavors, expectedRevision = register.revision) {
  const lines = structuredClone(draft()?.lines ?? []);
  const existing = lines.find(line => line.productId === id && JSON.stringify(line.flavors) === JSON.stringify(flavors));
  if (existing) existing.quantity++;
  else lines.push({ productId: id, quantity: 1, flavors });
  priceLines(lines, shift().catalog);
  await local.updateDraft(user.uid, expectedRevision, lines);
  await refresh();
}
async function loadAdmin() {
  const version = ++admin.request;
  const { date, tab } = admin;
  admin.error = null;
  try {
    const [data, audit, report] = await Promise.all([api.admin({ action: 'overview', date }),
      tab === 'audit' ? api.admin({ action: 'audit' }) : Promise.resolve(admin.audit),
      tab === 'finance' ? api.admin({ action: 'expense-report', from: admin.finance.from, to: admin.finance.to }) : null]);
    if (version !== admin.request) return;
    Object.assign(admin, { data, audit });
    if (tab === 'finance') admin.finance.report = report;
  } catch (error) {
    if (version !== admin.request) return;
    admin.error = errorText(error);
  }
  draw();
}
async function mutate(data) {
  await api.admin(data);
  closeModal();
  message('Cambio guardado.');
  await loadAdmin();
  await context();
}
function currentStore(id) { return admin.data?.stores.find(store => store.id === id); }

const clicks = {
  'login-mode': () => { emailLogin = adminPinLoginMode || !emailLogin; adminPinLoginMode = false; draw(); },
  'login-admin-mode': () => { adminPinLoginMode = true; draw(); },
  'login-employee-pin': () => { adminPinLoginMode = false; emailLogin = false; draw(); },
  'enroll-admin-pin': () => {
    modalForm('Activar PIN de administración', '<p>El PIN funcionará solo en este dispositivo. Se revocará el PIN de cualquier dispositivo anterior. Para cambiar usuarios o permisos tendrás que ingresar con tu correo.</p>', 'Generar PIN', async () => {
      const pin = await api.enrollAdminPin();
      modalForm('PIN de administración', `<p>Guardalo en un lugar seguro. No lo compartas. Solo se muestra una vez.</p><label>PIN personal<input readonly value="${esc(pin)}"></label>`, 'Finalizar', closeModal);
    });
  },
  'revoke-admin-pin': () => {
    modalForm('Revocar PIN administrativo', '<p>El PIN de tu dispositivo autorizado dejará de funcionar y sus sesiones se cerrarán al intentar conectarse.</p>', 'Revocar', async () => {
      await api.revokeAdminPin(); closeModal(); message('PIN revocado.');
    });
  },
  'generate-pin': () => {
    const sample = new Uint32Array(1);
    do { crypto.getRandomValues(sample); } while (sample[0] >= 4_200_000_000);
    dialog.querySelector('[name="pin"]').value = String(sample[0] % 100_000_000).padStart(8, '0');
  },
  'reload': () => location.reload(),
  'reload-context': context,
  'retry-open': sendOpening,
  'retry-sync': () => flush(true),
  'dismiss': closeModal,
  'print': () => window.print(),
  'jump-order': () => document.querySelector('#pedido')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  'logout': async () => {
    if (register.shift && navigator.onLine) await context();
    const current = await local.state();
    requireValue(current.shift?.uid !== user.uid && current.intent?.uid !== user.uid, 'Sincronizá y cerrá el turno antes de salir.');
    await api.logout();
  },
  'navigate': async ({ id }) => {
    view = id;
    if (id === 'cash') await refresh();
    if (id === 'history') {
      historyLimit = 50;
      salesLog.storeId = shift()?.storeId ?? session?.stores[0]?.id;
      salesLog.date = shiftSchedule().date;
      salesLog.period = shift() ? 'shift' : 'day';
      if (shift()) await refresh(); else await loadSales();
    }
    if (id === 'admin') { draw(); await loadAdmin(); }
    else draw();
    window.scrollTo(0, 0);
  },
  'reset-password': () => modalForm('Restablecer contraseña', '<label>Correo electrónico<input name="email" type="email" autocomplete="email" required></label>', 'Enviar instrucciones', async data => {
    try { await api.reset(data.get('email').trim()); }
    catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
    closeModal();
    message('Si hay una cuenta con ese correo, recibirás las instrucciones.');
  }),
  'category': ({ id }) => { category = id; draw(); },
  'payment': ({ id }) => { payment = id; draw(); },
  'clear-cart': async () => { await local.updateDraft(user.uid, register.revision, []); await refresh(); },
  'quantity': async ({ id, delta }) => {
    const lines = structuredClone(draft()?.lines ?? []);
    const index = Number(id);
    if (!lines[index]) return;
    lines[index].quantity += Number(delta);
    if (!lines[index].quantity) lines.splice(index, 1);
    if (lines.length) priceLines(lines, shift().catalog);
    await local.updateDraft(user.uid, register.revision, lines);
    await refresh();
  },
  'add-product': async ({ id }) => {
    const product = shift().catalog.find(entry => entry.id === id);
    if (!product.options) return addProduct(id, []);
    const revision = register.revision;
    const flavors = shift().catalog.filter(entry => entry.category === 'churros' && !entry.options);
    modalForm(product.name, Array.from({ length: product.options }, (_, index) =>
      `<label>Sabor ${index + 1}<select name="flavor" aria-label="Sabor ${index + 1}" required>${option('', 'Seleccioná')}${flavors.map(f => option(f.id, f.name)).join('')}</select></label>`).join(''), 'Agregar al pedido',
    async data => { await addProduct(id, data.getAll('flavor'), revision); closeModal(); });
  },
  'last-sale': () => modalForm('Comprobante de venta', receipt(lastSale, shift(), !!selectedSale()?.recordedAt)),
  'last-close': () => {
    const closed = register.lastClose;
    if (closed?.uid !== user.uid) return;
    modalForm('Cierre de turno', `<p>${esc(closed.storeName)} · ${esc(closed.terminalName)}</p>${closingDetails(closed.closing)}
      <button type="button" class="secondary" data-action="print">Imprimir</button>`);
  },
  'history-period': async ({ id }) => {
    salesLog.period = id;
    if (id === 'shift') await refresh(); else await loadSales();
  },
  'period-more': () => loadSales(true),
  'period-refresh': () => loadSales(),
  'period-receipt': ({ id }) => {
    const row = salesLog.rows[id];
    modalForm('Comprobante de venta', receipt(row.event, { ...row.shift, id: row.shift.shiftId }, true));
  },
  'period-correct': ({ id }) => {
    const row = salesLog.rows[id];
    correctPayment(row.event, row.shift.shiftId, row.shift.status === 'closed');
  },
  'edit-payment': ({ id }) => correctPayment(localRows.find(row => row.id === id).display, shift().id),
  'history-more': async () => { historyLimit += 50; await refresh(); },
  'event-detail': ({ id }) => {
    if (view === 'admin') {
      const selection = admin.tab === 'closures' ? admin.closures?.selected : admin.events;
      const event = selection?.rows.find(row => row.id === id);
      if (event) modalForm(actionName[event.kind], receipt(event, selection.shift, true));
      return;
    }
    const row = localRows.find(item => item.id === id);
    if (row) modalForm(actionName[row.display.kind], receipt(row.display, shift(), !!row.recordedAt));
  },
  'void': ({ id }) => {
    const row = localRows.find(item => item.id === id);
    if (!row) return;
    modalForm('Anular venta', `<p>${brl(row.display.amount)} · Verificá el reembolso antes de confirmar.</p>${reasonField()}
      ${session?.user.role === 'admin' ? '<label class="check"><input type="checkbox" name="restock">Devolver unidades al stock</label>' : ''}`, 'Registrar anulación', async data => {
      await saveOperation({ kind: 'void', saleId: id, reason: data.get('reason'), restock: data.has('restock') });
      closeModal();
    });
  },
  'adjust-stock': ({ store }) => {
    const item = currentStore(store);
    const receiptId = crypto.randomUUID();
    modalForm('Editar stock · ' + item.name, '<p>Stock registrado: ' + item.rawStock + ' unidades.</p>' +
      '<label>Operación<select name="mode"><option value="count">Corregir al total contado</option><option value="remove">Retirar unidades</option></select></label>' +
      numberInput('amount','Cantidad', '', 1000000) + reasonField(), 'Guardar ajuste', data =>
        mutate({ action: 'adjust-stock', storeId: store, receiptId, expected: item.rawStock, mode: data.get('mode'), amount: Number(data.get('amount')), reason: data.get('reason') }));
  },
  'waste': () => {
    const active = shift();
    modalForm('Registrar merma', '<p>Se descuentan churros del stock del puesto.</p>' +
      '<label>Cantidad de churros<input type="number" name="quantity" min="1" max="100000" step="1" value="1" required></label>' +
      '<label>Motivo<select name="reason" required><option value="">Seleccioná</option><option>Descarte</option><option>Consumo del personal</option></select></label>',
      'Registrar merma', async data => {
        requireValue(shift()?.id === active.id, 'El turno cambió. Revisá la caja.');
        const quantity = Number(data.get('quantity'));
        if (navigator.onLine) {
          try { await api.checkSale({ kind: 'waste', quantity, storeId: active.storeId, shiftId: active.id, installationId: active.installationId }); }
          catch (error) { if (!transient(error)) throw error; }
        }
        await saveOperation({ kind: 'waste', quantity, reason: data.get('reason'), expectedSeq: active.nextSeq });
        closeModal();
      });
  },
  'receive-stock': ({ store }) => {
    const receiptId = crypto.randomUUID();
    modalForm((store === 'choripan-playa' ? 'Agregar choripanes · ' : 'Agregar churros crudos · ') + currentStore(store).name,
      '<label>Cantidad recibida<input name="quantity" type="number" inputmode="numeric" min="1" max="100000" step="1" required></label>',
      'Registrar entrada', data => mutate({ action: 'receive-stock', receiptId, storeId: store, quantity: Number(data.get('quantity')) }));
  },
  'close': () => {
    const active = shift();
    const denominations = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 25, 10, 5, 1];
    const calculator = '<details><summary>Sumar billetes y monedas</summary>' +
      denominations.map(cents => `<label>${brl(cents)}<input data-cash-value="${cents}" type="number" min="0" max="100000" step="1" inputmode="numeric" placeholder="0"></label>`).join('') +
      '<button type="button" class="secondary" data-action="apply-count">Usar suma como efectivo contado</button></details>';
    modalForm('Cierre a ciegas de caja y POSnet', '<p>Contá todo el efectivo del cajón, incluido el fondo inicial. Al confirmar se comparan los cuatro importes.</p>' +
      calculator + moneyInput('amount', 'Efectivo contado') + terminalFields() + '<label>Observación opcional<textarea name="reason" maxlength="120"></textarea></label>',
    'Confirmar cierre', async data => {
      requireValue(shift()?.id === active.id, 'El turno cambió. Revisá la caja.');
      const event = await saveOperation({ kind: 'close', blind: true, countedCash: parseMoney(data.get('amount')), terminal: readTerminal(data), reason: data.get('reason').trim(), expectedSeq: active.nextSeq });
      modalForm('Conteo registrado', closingDetails(event.closing), 'Aceptar', closeModal);
    });
  },
  'apply-count': () => {
    let cents = 0;
    for (const input of dialog.querySelectorAll('[data-cash-value]')) {
      if (!input.reportValidity()) return;
      cents += Number(input.value) * Number(input.dataset.cashValue);
    }
    dialog.querySelector('[name="amount"]').value = decimal(cents);
    dialog.querySelector('details').open = false;
  },
  'backup-relevo': async () => {
    requireValue(session?.user.role === 'admin', 'Acceso exclusivo de administración.');
    const registers = await local.archivedRegisters();
    if (!registers.length) { message('Sin operaciones pendientes archivadas en este dispositivo.'); return; }
    const rows = await Promise.all(registers.map(async ({ shift, draft }) => ({
      storeId: shift.storeId, shiftId: shift.id, operator: shift.operator, draft,
      events: (await local.history(shift.id, shift.nextSeq, shift.nextSeq - shift.acknowledged - 1)).reverse().map(row => row.raw)
    })));
    download('relevos-pendientes.json', 'application/json', JSON.stringify(rows, null, 2));
  },
  'backup': async () => {
    const active = shift();
    if (!active) return;
    const limit = active.nextSeq - active.acknowledged - 1;
    const rows = await local.history(active.id, active.nextSeq, limit);
    requireValue(rows.length === limit, 'La cola de envío local está incompleta.');
    download(`cola-${active.id}.json`, 'application/json', JSON.stringify({ version: 1,
      installationId: active.installationId, storeId: active.storeId, shiftId: active.id, uid: active.uid,
      acknowledged: active.acknowledged, events: rows.reverse().map(row => row.raw) }, null, 2));
  },
  'admin-tab': async ({ id }) => { admin.tab = id; draw(); if (['finance','audit'].includes(id) || !admin.data) await loadAdmin(); },
  'new-expense': () => {
    const id = crypto.randomUUID();
    const units = expenseUnits(admin.data.stores);
    modalForm('Registrar gasto', `<label>Fecha del gasto<input type="date" name="date" value="${shiftSchedule().date}" required></label>
      <label>Puesto<select name="unit" required>${option('', 'Seleccioná un puesto o gastos compartidos')}${Object.entries(units).map(([id,name]) => option(id,name,id === admin.finance.unit)).join('')}</select></label>
      <label>Categoría<select name="category" required>${option('', 'Seleccioná')}${expenseCategories.map(c => option(c,c)).join('')}</select></label>
      <label>Concepto<input name="description" maxlength="120" required></label>` + moneyInput('amount','Importe en reales') +
      '<p>Si pagaste con efectivo de la caja, registrá también el retiro en el turno que entregó el dinero.</p>', 'Guardar gasto', async data => {
        const date = data.get('date'), unit = data.get('unit');
        await api.admin({ action: 'save-expense', id, unit, date, category: data.get('category'), description: data.get('description'), amount: parseMoney(data.get('amount')) });
        closeModal();
        if (date < admin.finance.from) admin.finance.from = date;
        if (date > admin.finance.to) admin.finance.to = date;
        if (admin.finance.unit && admin.finance.unit !== unit) admin.finance.unit = unit;
        await loadAdmin();
        message('Gasto registrado.');
      });
  },
  'void-expense': ({ id }) => {
    const expense = admin.finance.report.expenses.find(e => e.id === id);
    modalForm('Anular gasto', `<p>${esc(expense.description)} · ${brl(expense.amount)}</p>` + reasonField(), 'Anular gasto',
      data => mutate({ action: 'void-expense', id, reason: data.get('reason') }));
  },
  'refresh-admin': async () => { admin.detail = null; admin.events = null; await loadAdmin(); },
  'select-admin-store': ({ id }) => { admin.storeId = id; draw(); },
  'edit-employee': ({ id }) => {
    const employee = admin.data.users.find(person => person.uid === id);
    const uid = id || 'employee-' + crypto.randomUUID();
    modalForm(employee ? 'Editar empleado con PIN' : 'Crear empleado con PIN', `
      <label>Nombre<input name="firstName" maxlength="35" value="${esc(employee?.firstName)}" required></label>
      <label>Apellido<input name="lastName" maxlength="34" value="${esc(employee?.lastName)}" required></label>
      <label>Local<select name="storeId" required><option value="">Seleccioná</option>${admin.data.stores.filter(store => store.active)
        .map(store => option(store.id, store.name, employee?.stores[0] === store.id)).join('')}</select></label>
      <label>PIN personal<input name="pin" readonly></label>
      <button class="secondary" type="button" data-action="generate-pin">${employee ? 'Generar un nuevo PIN' : 'Generar PIN'}</button>
      <label class="check"><input type="checkbox" name="active"${employee?.active === false && !employee.pending ? '' : ' checked'}>Cuenta activa</label>`, 'Guardar operador',
    async data => {
      const pin = data.get('pin');
      requireValue(employee || pin, 'Generá un PIN para el empleado.');
      await mutate({ action: 'employee', uid, firstName: data.get('firstName'), lastName: data.get('lastName'),
        storeId: data.get('storeId'), active: data.has('active'), pin });
      if (pin) modalForm('PIN del empleado', `<p>Compartí este PIN solo con el empleado.</p><label>PIN personal<input readonly value="${esc(pin)}"></label>`, 'Finalizar', closeModal);
    });
  },
  'export-report': () => download(`churreria-${admin.date}.csv`, 'text/csv;charset=utf-8', reportCsv(admin.date, admin.data.stores)),
  'closure-home': () => { admin.closures = null; draw(); },
  'closure-store': async ({ id }) => {
    const result = await api.admin({ action: 'closure-days', storeId: id });
    admin.closures = { store: id, days: result.rows, more: result.more };
    draw();
  },
  'closure-more-days': async () => {
    const p = admin.closures;
    const result = await api.admin({ action: 'closure-days', storeId: p.store, before: p.days.at(-1).date });
    p.days.push(...result.rows);
    p.more = result.more;
    draw();
  },
  'closure-days': () => clicks['closure-store']({ id: admin.closures.store }),
  'closure-day': async ({ id }) => {
    const p = admin.closures;
    const shifts = await api.admin({ action: 'shifts', storeId: p.store, date: id });
    Object.assign(p, { date: id, shifts, selected: null });
    draw();
  },
  'closure-shifts': () => clicks['closure-day']({ id: admin.closures.date }),
  'closure-shift': async ({ id }) => {
    const p = admin.closures;
    const selected = { id, store: p.store, shift: p.shifts.find(s => s.id === id), rows: [] };
    await loadEvents(selected);
    p.selected = selected;
    draw();
  },
  'closure-more-events': () => loadEvents(admin.closures.selected),
  'admin-shifts': async ({ id }) => {
    const detail = { id, name: currentStore(id).name };
    admin.detail = detail;
    admin.events = null;
    draw();
    detail.rows = await api.admin({ action: 'shifts', storeId: id, date: admin.date });
    if (admin.detail === detail) {
      draw();
      document.querySelector('#admin-detail')?.scrollIntoView({ block: 'nearest' });
    }
  },
  'handover-close': ({ id, store }) => {
    const shift = admin.detail.rows.find(row => row.id === id);
    const request = { id: crypto.randomUUID(), at: Date.now(), seq: shift.nextSeq };
    modalForm('Cerrar por relevo', '<p>Confirmá que el dispositivo terminó de sincronizar. Contá el efectivo que queda en la caja.</p>' +
      moneyInput('amount', 'Efectivo contado') + terminalFields() + reasonField(), 'Registrar cierre', async data => {
        await mutate({ action: 'handover-close', storeId: store, shiftId: id, ...request, countedCash: parseMoney(data.get('amount')), terminal: readTerminal(data), reason: data.get('reason') });
        await clicks['admin-shifts']({ id: store });
      });
  },
  'admin-events': async ({ id, store }) => {
    const selected = { id, store, shift: admin.detail.rows.find(row => row.id === id), rows: [] };
    admin.events = selected;
    await loadEvents(selected);
  },
  'admin-events-more': () => loadEvents(admin.events),
  'rename-store': ({ id }) => modalForm('Editar local',
    `<label>Nombre<input name="name" maxlength="70" required value="${esc(currentStore(id).name)}"></label>`, 'Guardar',
    data => mutate({ action: 'store', storeId: id, name: data.get('name') })),
  'edit-user': ({ id }) => modalForm(id ? 'Editar acceso' : 'Dar acceso', userFields(admin.data.users.find(person => person.uid === id), admin.data.stores), 'Guardar acceso',
    data => mutate({ action: 'user', uid: data.get('uid'), name: data.get('name'), email: data.get('email'), role: data.get('role'), active: data.has('active'), stores: data.getAll('store') })),
  'edit-terminal': ({ id, store }) => {
    const item = currentStore(store).terminals.find(terminal => terminal.id === id);
    modalForm(id ? 'Editar caja' : 'Agregar caja', `<label>Nombre<input name="name" maxlength="70" required value="${esc(item?.name)}"></label>
      <label class="check"><input type="checkbox" name="active"${item?.active === false ? '' : ' checked'}>Caja activa</label>
      ${item?.installationId ? '<label class="check"><input type="checkbox" name="unbind">Desvincular dispositivo actual</label>' : ''}`, 'Guardar caja',
    data => mutate({ action: 'terminal', storeId: store, terminalId: id ?? crypto.randomUUID(), name: data.get('name'), active: data.has('active'), unbind: data.has('unbind') }));
  },
  'starter-catalog': ({ store }) => modalForm('Catálogo base', '<p>El catálogo base usa los precios del sistema anterior. Revisá los precios de este local antes de abrir el turno.</p>' +
    `<ul class="list">${starterCatalog.map(product => `<li>${esc(product.name)} <strong>${brl(product.price)}</strong></li>`).join('')}</ul>`, 'Usar catálogo base',
    () => mutate({ action: 'catalog', storeId: store, catalog: starterCatalog, revision: currentStore(store).catalogRevision })),
  'edit-product': ({ id, store }) => {
    const { catalog: saved, catalogRevision: revision } = currentStore(store);
    modalForm(id ? 'Editar producto' : 'Agregar producto', productFields(saved.find(product => product.id === id), store), 'Guardar producto', data => {
      let catalog;
      if (data.has('remove')) catalog = saved.filter(product => product.id !== id);
      else {
        const product = { id: id ?? crypto.randomUUID(), name: data.get('name'), price: parseMoney(data.get('price')),
          category: data.get('category'), units: Number(data.get('units')), options: Number(data.get('options')) };
        catalog = id ? saved.map(item => item.id === id ? product : item) : [...saved, product];
      }
      return mutate({ action: 'catalog', storeId: store, catalog, revision });
    });
  }
};
for (const kind of ['cash-in', 'cash-out']) {
  clicks[kind] = () => modalForm('Registrar ' + actionName[kind].toLowerCase(), moneyInput('amount', 'Importe en efectivo') + reasonField() +
    (kind === 'cash-out' ? '<label>Referencia del comprobante si devolvés una venta de otro turno<input name="origin" placeholder="Turno/Venta"></label>' : ''),
    'Registrar', async data => {
      const amount = parseMoney(data.get('amount'));
      let origin;
      if (data.get('origin')?.trim()) {
        const parts = data.get('origin').trim().split('/');
        requireValue(parts.length === 2, 'Copiá la referencia completa del comprobante.');
        origin = { shiftId: parts[0], saleId: parts[1] };
        await api.checkRefund({ storeId: shift().storeId, shiftId: shift().id, origin, amount });
      }
      await saveOperation({ kind, amount, reason: data.get('reason'), ...(origin ? { origin } : {}) });
      closeModal();
    });
}
async function loadEvents(selected) {
  const rows = await api.admin({ action: 'events', shiftId: selected.id, storeId: selected.store, from: selected.rows.at(-1)?.seq ?? 0 });
  selected.rows.push(...rows);
  selected.more = rows.length === 150;
  if (admin.events === selected || admin.closures?.selected === selected) draw();
}

const forms = {
  'expense-filter': async data => {
    const from = data.get('from'), to = data.get('to');
    requireValue(from <= to, 'Revisá el orden de las fechas.');
    Object.assign(admin.finance, { from, to, unit: data.get('unit'), report: null });
    await loadAdmin();
  },
  login: async data => { await api.login(data.get('email').trim(), data.get('password')); },
  'login-pin': async data => { await api.loginPin(data.get('pin')); },
  'login-admin-pin': async data => { await api.loginAdminPin(data.get('pin')); },
  open: async data => {
    requireValue(navigator.onLine, 'Conectá el dispositivo para abrir el turno.');
    await local.startIntent(user.uid, data.get('storeId'), data.get('terminalId'), parseMoney(data.get('openingCash')));
    await refresh();
    await sendOpening();
  },
  sale: async (_, form) => {
    const active = priced();
    requireValue(active && draft().id === form.dataset.draft, 'El pedido cambió. Revisá el carrito.');
    const payments = payment === 'split' ? Object.fromEntries(METHODS.map(method => [method, parseMoney(split[method], true)]))
      : { [payment]: active.amount };
    if (payment === 'cash' && tendered.trim()) requireValue(parseMoney(tendered) >= active.amount, 'El efectivo recibido es menor que el total.');
    requireValue(!active.items.some(i => i.name.trim().toLowerCase() === 'merma'), 'Quitá Merma del pedido y usá el botón Merma.');
    const draftId = draft().id;
    const revision = register.revision;
    if (navigator.onLine) {
      const current = shift();
      try {
        await api.checkSale({ storeId: current.storeId, shiftId: current.id, installationId: current.installationId, lines: draft().lines });
      } catch (error) {
        if (!transient(error)) throw error;
      }
    }
    await saveOperation({ kind: 'sale', draftId, revision, payments });
  },
  modal: data => modal?.(data)
};

document.addEventListener('click', event => {
  const target = event.target.closest('[data-action]');
  const handler = clicks[target?.dataset.action];
  if (!handler || target.disabled) return;
  if (target.closest('dialog') || ['print', 'dismiss'].includes(target.dataset.action)) target.blur();
  if (['dismiss', 'print', 'jump-order'].includes(target.dataset.action)) handler(target.dataset);
  else act(() => handler(target.dataset));
});
document.addEventListener('submit', event => {
  const form = event.target;
  const handler = forms[form.dataset.form];
  if (!handler) return;
  event.preventDefault();
  const data = new FormData(form);
  if (busy) return;
  const button = event.submitter;
  if (button) button.disabled = true;
  act(async () => {
    try { await handler(data, form); }
    finally { if (button?.isConnected) button.disabled = false; }
  });
});
document.addEventListener('input', event => {
  const target = event.target;
  if (target.id === 'product-search') { query = target.value; draw(); return; }
  if (target.form?.dataset.form !== 'sale') return;
  if (target.name === 'tendered') {
    tendered = target.value;
    const output = document.querySelector('#change-value');
    try { output.textContent = 'Vuelto ' + brl(Math.max(0, parseMoney(tendered, true) - (priced()?.amount ?? 0))); }
    catch { output.textContent = 'Vuelto —'; }
  } else if (METHODS.includes(target.name)) split[target.name] = target.value;
});
document.addEventListener('change', event => {
  if (event.target.hasAttribute('data-schedule-store')) {
    const box = event.target;
    const flexible = !box.checked;
    box.disabled = true;
    sideTask((async () => {
      try { await mutate({ action: 'set-schedule', storeId: box.dataset.scheduleStore, flexible }); }
      catch (error) { box.checked = flexible; throw error; }
      finally { box.disabled = false; }
    })());
  }
  if (event.target.name === 'correct-method') document.querySelector('#correct-split').hidden = event.target.value !== 'split';
  if (event.target.id === 'history-store') { salesLog.storeId = event.target.value; sideTask(loadSales()); }
  if (event.target.id === 'history-date' && event.target.value) {
    salesLog.date = event.target.value + (salesLog.period === 'month' ? '-01' : '');
    sideTask(loadSales());
  }
  if (event.target.id === 'open-store') { storeId = event.target.value; draw(); }
  if (event.target.id === 'report-date' && event.target.value) {
    Object.assign(admin, { date: event.target.value, data: null, detail: null, events: null });
    draw();
    sideTask(loadAdmin());
  }
});
dialog.addEventListener('cancel', () => { modal = null; });
window.addEventListener('online', () => {
  retryAt = 0;
  drawBadge();
  if (register?.intent && user) sideTask(sendOpening());
  sideTask(context());
  sideTask(flush());
});
window.addEventListener('offline', drawBadge);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { sideTask(refresh()); sideTask(flush()); if (user) sideTask(context()); }
});
observe();
function observe() {
  local.observeLocal(() => sideTask(refresh()));
  let clockState = '';
  let nextScheduleRead = 0;
  setInterval(() => {
    if (shift() && navigator.onLine && document.visibilityState === 'visible' && Date.now() >= nextScheduleRead) {
      nextScheduleRead = Date.now() + 60_000;
      sideTask(context(true));
    }
    const next = shiftNotice(shift()) + (shiftSchedule().slot ?? '');
    if (next !== clockState) { clockState = next; if (user) draw(); }
    if (register?.intent?.uid === user?.uid && register?.intent && Date.now() >= openingRetryAt) {
      sideTask(sendOpening());
    }
    sideTask(flush());
  }, 5000);
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
async function init() {
  try {
    register = await local.storageReady();
    api = await connect();
    if (!api) {
      app.innerHTML = boot('Falta configurar Firebase', true);
      return;
    }
    api.watch(async account => {
      const previousUid = user?.uid;
      user = account;
      if (previousUid !== account?.uid) {
        salesLog.request++;
        salesLog.rows = [];
        admin.finance.report = null;
        session = null;
        loadingError = null;
        view = 'sale';
        lastSale = null;
        admin.request++;
        Object.assign(admin, { data: null, audit: null, detail: null, events: null, closures: null, tab: 'overview' });
        closeModal();
      }
      await refresh();
      draw();
      if (!account) return;
      await context();
      if (register.intent?.uid === account.uid) await sideTask(sendOpening());
      await sideTask(flush());
    });
  } catch {
    app.innerHTML = boot('No se pudo abrir el almacenamiento local', true);
  }
}
init();
