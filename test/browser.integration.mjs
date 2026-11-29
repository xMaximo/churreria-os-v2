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
    await page.getByRole('button', { name: 'Entrar com e-mail' }).click();
    await page.getByLabel('E-mail', { exact: true }).fill('admin@churreria.test');
    await page.getByLabel('Senha', { exact: true }).fill('Demo-Churros-2026!');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    const storeSelect = page.getByLabel('Unidade', { exact: true });
    await storeSelect.selectOption(store);
    assert.deepEqual(await storeSelect.locator('option').allTextContents(), ['Cachoeira', 'Ingleses']);
    await page.locator('select[name=terminalId]').selectOption(terminal);
    await page.getByRole('button', { name: 'Abrir turno', exact: true }).click();
    await page.getByRole('heading', { name: 'Nova venda' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (offline) {
      await page.evaluate(async () => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await context.setOffline(true);
    }
    await page.getByRole('button', { name: /Promoção 2 Churros/ }).click();
    await page.getByLabel('Sabor 1').selectOption('baunilha');
    await page.getByLabel('Sabor 2').selectOption('chocolate');
    await page.getByRole('button', { name: 'Adicionar ao pedido' }).click();
    await page.getByText('Churro Creme Baunilha · Churro Chocolate', { exact: true }).waitFor();
    if (offline) {
      await page.reload();
      await page.getByText('Churro Creme Baunilha · Churro Chocolate', { exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Misto', exact: true }).click();
    await page.getByLabel('Pix', { exact: false }).fill('10,00');
    await page.locator('input[name="cash"]').fill('5,00');
    await page.getByRole('button', { name: 'Registrar venda' }).click();
    await page.getByText('Venda 0001 registrada.', { exact: false }).waitFor();
    if (offline) {
      await page.getByText('1 pendente', { exact: true }).waitFor();
      await page.reload();
    }
    await page.getByRole('button', { name: 'Caixa', exact: true }).click();
    await page.getByRole('button', { name: 'Contar e fechar turno' }).click();
    await page.getByLabel('Dinheiro contado').fill('5,00');
    await page.getByRole('button', { name: 'Confirmar fechamento' }).click();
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
      await page.getByText('2 pendentes', { exact: true }).waitFor();
      await page.reload();
      await page.getByText('Fechamento registrado neste aparelho.', { exact: false }).waitFor();
      await context.setOffline(false);
    }
    await page.getByText('Turno anterior fechado e sincronizado.', { exact: false }).waitFor();
    if (offline && browserType === chromium) assert.equal(lostReply, true);
    await page.getByRole('button', { name: 'Administração' }).click();
    await page.getByRole('heading', { name: 'Desempenho por unidade' }).waitFor();
    assert.equal(await page.locator('.report-table tbody tr').count(), 2);
    const storeName = store === 'cachoeira' ? 'Cachoeira' : 'Ingleses';
    await page.getByRole('button', { name: storeName }).click();
    await page.locator('#admin-detail li').filter({ hasText: { 'caixa-android': 'Caixa Android', 'caixa-tablet': 'Caixa Tablet', 'caixa-iphone': 'Caixa iPhone' }[terminal] }).getByRole('button', { name: 'Ver operações' }).click();
    await page.getByRole('button', { name: 'Fechamento', exact: true }).waitFor();
    assert.equal(await page.locator('table').getByRole('button', { name: 'Venda', exact: true }).count(), 1);
  } catch (error) {
    if (page) console.log('Browser state:', (await page.locator('body').innerText()).slice(0, 2000));
    throw error;
  } finally { await browser.close(); }
}

test('Chrome Android emulado mantém venda e fechamento após recargas offline', { timeout: 115000 }, () =>
  exercise(chromium, devices['Pixel 7'], 'ingleses', 'caixa-android', true));
test('Chrome em viewport de tablet Android', { timeout: 115000 }, () =>
  exercise(chromium, { ...devices['Pixel 7'], viewport: { width: 800, height: 1100 } }, 'cachoeira', 'caixa-tablet', false));
test('WebKit em viewport de iPhone', { timeout: 115000, skip: process.env.TEST_WEBKIT !== '1' }, () =>
  exercise(webkit, devices['iPhone 13'], 'ingleses', 'caixa-iphone', true));
