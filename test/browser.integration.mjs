import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit, devices } from 'playwright';

async function exercise(browserType, device, store, terminal, offline) {
  const browser = await browserType.launch(browserType === chromium && process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {});
  let page;
  try {
    const context = await browser.newContext({ ...device, serviceWorkers: 'allow' });
    page = await context.newPage();
    page.on('pageerror', error => console.log(`Browser error: ${error.message}`));
    page.setDefaultTimeout(28000);
    await page.goto('http://127.0.0.1:8787/');
    await page.getByRole('button', { name: 'Ingresar con correo' }).click();
    await page.getByLabel('Correo electrónico', { exact: true }).fill('admin@churreria.test');
    await page.getByLabel('Contraseña', { exact: true }).fill('Demo-Churros-2026!');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    const storeSelect = page.getByLabel('Local', { exact: true });
    await storeSelect.selectOption(store);
    assert.deepEqual(await storeSelect.locator('option').allTextContents(), ['Cachoeira', 'Carro de choripán', 'Carrito de playa Milli', 'Carrito de playa Maxi', 'Ponta das Canas', 'Ingleses']);
    await page.locator('select[name=terminalId]').selectOption(terminal);
    await page.getByLabel('Efectivo recibido y contado').fill('0');
    const opened = page.waitForResponse(response => response.url().endsWith('/api/startShift') && response.ok());
    await page.getByRole('button', { name: 'Confirmar efectivo y abrir turno', exact: true }).click();
    const shiftId = (await (await opened).json()).result.id;
    await page.getByRole('heading', { name: 'Nueva venta' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (offline) {
      await page.evaluate(async () => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await context.setOffline(true);
    }
    await page.getByRole('button', { name: /Promoción 2 Churros/ }).click();
    await page.getByLabel('Sabor 1').selectOption('baunilha');
    await page.getByLabel('Sabor 2').selectOption('chocolate');
    await page.getByRole('button', { name: 'Agregar al pedido' }).click();
    await page.getByText('Churro de crema de vainilla · Churro de chocolate', { exact: true }).waitFor();
    if (offline) {
      await page.reload();
      await page.getByText('Churro de crema de vainilla · Churro de chocolate', { exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Mixto', exact: true }).click();
    await page.getByLabel('Pix', { exact: false }).fill('10,00');
    await page.locator('input[name="cash"]').fill('5,00');
    await page.getByRole('button', { name: 'Registrar venta' }).click();
    await page.getByText('Venta 0001 registrada.', { exact: false }).waitFor();
    if (offline) {
      await page.getByText('1 pendiente', { exact: true }).waitFor();
      await page.reload();
    }
    await page.getByRole('button', { name: 'Caja', exact: true }).click();
    await page.getByRole('button', { name: 'Contar y cerrar turno' }).click();
    assert.equal(await page.getByText('Saldo esperado en efectivo').count(), 0);
    await page.getByLabel('Efectivo contado').fill('5,00');
    for (const method of ['Crédito', 'Débito', 'Pix']) await page.getByRole('dialog').getByLabel(method, { exact: true }).fill('0');
    await page.getByRole('button', { name: 'Confirmar cierre' }).click();
    const receipt = page.getByRole('article', { name: 'Comprobante de cierre' });
    await receipt.waitFor();
    assert.equal(await receipt.getByRole('row').count(), 5);
    assert.match(await receipt.innerText(), /−10,00/);
    assert.equal(await receipt.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    if (offline) await receipt.getByText('Guardado en el dispositivo · pendiente de sincronización').waitFor();
    await page.getByRole('button', { name: 'Aceptar' }).click();
    let lostReply = false;
    if (offline && browserType === chromium) {
      await page.route('**/postOperation', async route => {
        const event = route.request().postDataJSON()?.event;
        if (!lostReply && event?.kind === 'sale') {
          assert.equal((await route.fetch()).status(), 200);
          lostReply = true;
          await route.abort('connectionreset');
        } else await route.continue();
      });
    }
    if (offline) {
      await page.getByText('2 pendientes', { exact: true }).waitFor();
      await page.reload();
      await page.getByText('Cierre registrado en este dispositivo.', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Ver comprobante de cierre' }).click();
      await receipt.getByText('Guardado en el dispositivo · pendiente de sincronización').waitFor();
      await context.setOffline(false);
      await receipt.getByText('Cierre sincronizado', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Aceptar' }).click();
    }
    await page.getByText('Turno anterior cerrado y sincronizado.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Ver cierre', exact: true }).click();
    await receipt.getByText('Cierre sincronizado', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Aceptar' }).click();
    if (offline && browserType === chromium) assert.equal(lostReply, true);
    await page.getByRole('button', { name: 'Administración' }).click();
    await page.getByRole('heading', { name: 'Resultados por local' }).waitFor();
    assert.equal(await page.locator('.report-table tbody tr').count(), 6);
    const storeName = store === 'cachoeira' ? 'Cachoeira' : 'Ingleses';
    await page.getByRole('button', { name: storeName }).click();
    await page.locator(`#admin-detail [data-action="admin-events"][data-id="${shiftId}"]`).click();
    await page.getByRole('button', { name: 'Cierre', exact: true }).waitFor();
    assert.equal(await page.locator('table').getByRole('button', { name: 'Venta', exact: true }).count(), 1);
  } catch (error) {
    if (page) console.log('Browser state:', (await page.locator('body').innerText()).slice(0, 2000));
    throw error;
  } finally { await browser.close(); }
}

test('Chrome Android emulado mantém venta e cierre após recargas offline', { timeout: 115000 }, () =>
  exercise(chromium, devices['Pixel 7'], 'ingleses', 'caixa-android', true));
test('Chrome em viewport de tablet Android', { timeout: 115000 }, () =>
  exercise(chromium, { ...devices['Pixel 7'], viewport: { width: 800, height: 1100 } }, 'cachoeira', 'caixa-tablet', false));
test('WebKit em viewport de iPhone', { timeout: 115000, skip: process.env.TEST_WEBKIT !== '1' }, () =>
  exercise(webkit, devices['iPhone 13'], 'ingleses', 'caixa-iphone', true));
