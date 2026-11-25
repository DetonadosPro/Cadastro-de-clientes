import { test, expect } from '@playwright/test';
async function preparar(page, saldo = 50) {
  await page.addInitScript(() => { localStorage.setItem('pombo_token', 'qa'); localStorage.setItem('pombo_usuario', 'QA'); });
  let enviado;
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname === '/api/configuracoes') return route.fulfill({ json: { limite_segunda_mensagem: 12, meses_mensagem_em_haver: 3, versao: 1 } });
    if (url.pathname === '/api/clientes/1/creditos') return route.fulfill({ json: { saldo: 0, saldo_reais: saldo } });
    if (url.pathname === '/api/clientes') return route.fulfill({ json: { clientes: [{ id: 1, nome: 'CLIENTE SALDO' }], total: 1 } });
    if (url.pathname === '/api/clientes/1/resumo') return route.fulfill({ json: { cliente: { id: 1, nome: 'CLIENTE SALDO' }, resumo: { total_pedidos: 0, valor_pendente: 0 }, creditos: { saldo_reais: saldo }, ultimasCompras: [], mensagensEmHaver: [] } });
    if (url.pathname === '/api/clientes/1') return route.fulfill({ json: { cliente: { id: 1, nome: 'CLIENTE SALDO' }, creditos: { saldo_reais: saldo }, pedidosFonada: [], pedidosAoVivo: [] } });
    if (url.pathname === '/api/fonadas/proxima-os') return route.fulfill({ json: { proximaOs: 700 } });
    if (url.pathname === '/api/fonadas' && req.method() === 'POST') { enviado = req.postDataJSON(); return route.fulfill({ json: { ...enviado, id: 7, versao: 1, saldo_utilizado: enviado.valor } }); }
    if (url.pathname === '/api/eventos') return route.fulfill({ contentType: 'text/event-stream', body: 'event: conectado\ndata: {"ok":true,"versao":1,"instancia":"qa"}\n\n' });
    return route.fulfill({ json: { fonada: [], aoVivo: [], lembretes: [], contagens: [], tentativas: [] } });
  });
  await page.goto('/fonada/novo?clienteId=1');
  return () => enviado;
}
test('novo pedido destaca saldo, dispensa cobrar dia e preserva o valor salvo', async ({ page }) => {
  const ler = await preparar(page);
  const aviso = page.getByLabel('Saldo antecipado do cliente');
  await expect(aviso).toContainText('R$ 50,00');
  await expect(page.getByLabel('Dia da cobrança Fonada')).toHaveCount(0);
  await page.getByLabel('Valor do pedido Fonada').fill('1250');
  await expect(aviso).toContainText('R$ 37,50');
  await aviso.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/saldo-pedido.png', fullPage: true });
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect.poll(() => ler()?.valor).toBe(12.5);
  expect(ler().pagou).toBe('SIM'); expect(ler().cobranca).toBe(''); expect(ler().usar_saldo).toBe(true);
});
test('saldo insuficiente informa como resolver e permite escolher cobrança normal', async ({ page }) => {
  const ler = await preparar(page, 5);
  await page.getByLabel('Valor do pedido Fonada').fill('1200');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByText('O saldo não cobre este pedido.', { exact: false })).toBeVisible();
  expect(ler()).toBeUndefined();
  await page.getByLabel('Descontar o valor deste pedido do saldo').uncheck();
  await expect(page.getByLabel('Dia da cobrança Fonada')).toBeVisible();
});

test('ficha completa e ficha rápida destacam o valor antecipado', async ({ page }) => {
  await preparar(page, 150);
  await page.goto('/clientes/1');
  await expect(page.getByLabel('Saldo antecipado do cliente')).toContainText('R$ 150,00');
  await page.getByRole('button', { name: 'Adicionar valor recebido', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Adicionar valor recebido' })).toBeVisible();
  await expect(page.getByLabel('Valor recebido em reais')).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.screenshot({ path: 'test-results/saldo-ficha.png', fullPage: true });
  await page.goto('/clientes');
  await page.getByRole('button', { name: 'CLIENTE SALDO', exact: true }).click();
  const dialogo = page.getByRole('dialog', { name: 'Resumo do cliente' });
  await expect(dialogo.locator('.saldo-rapido')).toContainText('R$ 150,00');
  await page.screenshot({ path: 'test-results/saldo-rapida.png', fullPage: true });
});

test('cancelar lançamento permite corrigir parte do valor com motivo e atualiza saldo', async ({page}) => {
  await preparar(page, 50);
  let enviado;
  const movimento = {id:10, tipo:'DEPOSITO', centavos:5000, restante_centavos:5000, data_pedido:'25/11/26', horario_pedido:'10:00', usuario:'QA', forma:'PIX'};
  await page.route('**/api/clientes/1', route => route.fulfill({json:{cliente:{id:1,nome:'CLIENTE SALDO'},pedidosFonada:[],pedidosAoVivo:[],creditos:{saldo_reais:50,movimentos_saldo:[movimento]}}}));
  await page.route('**/api/clientes/1/saldo/10/cancelar', route => {
    enviado=route.request().postDataJSON();
    return route.fulfill({json:{saldo_reais:45,movimentos_saldo:[{...movimento,restante_centavos:4500},{id:11,tipo:'AJUSTE',centavos:-500,deposito_origem_id:10,motivo:enviado.motivo,data_pedido:'25/11/26',usuario:'QA'}]}});
  });
  await page.goto('/clientes/1');
  await page.getByText('Movimentações do saldo',{exact:true}).click();
  await page.getByRole('button',{name:'Cancelar lançamento',exact:true}).click();
  const dialogo=page.getByRole('dialog',{name:'Cancelar lançamento de saldo'});
  await expect(dialogo.getByLabel('Valor a cancelar')).toHaveValue('50,00');
  await dialogo.getByLabel('Valor a cancelar').fill('500');
  await dialogo.getByLabel('Motivo do cancelamento').fill('Valor lançado a mais');
  await dialogo.getByRole('button',{name:'Confirmar cancelamento'}).click();
  await expect(dialogo).toHaveCount(0);
  await expect(page.getByLabel('Saldo antecipado do cliente')).toContainText('R$ 45,00');
  expect(enviado.valor).toBe(5); expect(enviado.motivo).toBe('Valor lançado a mais');
  await expect(page.getByText('Cancelamento do lançamento #10')).toBeVisible();
});
