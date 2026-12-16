import {test,expect} from '@playwright/test';
async function preparar(page) {
  await page.addInitScript(()=>{localStorage.setItem('pombo_token','qa');localStorage.setItem('pombo_usuario','QA');window.print=()=>{};});
  const cliente={id:1,nome:'MARIA',endereco:'RUA A, 10',bairro:'CENTRO',versao:1};
  const pedido={id:7,cliente_id:1,nome_comprador:'MARIA',senha_os:'700',valor:12,cobranca:'10/12/26',periodo:'MANHÃ',data_pedido:'09/12/26',versao:1};
  let enviado;
  const item=(nome,chave,id)=>({relacaoChave:chave,clienteId:1,clienteNome:nome,aniversariante:'ANA',telefone:'34999991111',historico:[],quantidade:1,mensagensEmHaver:[],ultimoPedido:{pedidoId:id,os:String(id),mensagem:1,data:'09/12/25',tema:'ANIVERSÁRIO'}});
  await page.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/api/recall/fila')return route.fulfill({json:{porDiaMensagem:[item('JOANA','primeira',6),item('MARIA','segunda',7)],porAniversario:[]}});
    if(url.pathname==='/api/clientes/1') {
      if(req.method()==='PUT'){enviado=req.postDataJSON();Object.assign(cliente,enviado,{versao:2});return route.fulfill({json:cliente});}
      return route.fulfill({json:{cliente,pedidosFonada:[pedido,{...pedido,id:8,senha_os:'800'}],pedidosAoVivo:[],creditos:{saldo:0,saldo_reais:0}}});
    }
    if(url.pathname.startsWith('/api/fonadas/'))return route.fulfill({json:{...pedido,id:Number(url.pathname.split('/').at(-1))}});
    if(url.pathname==='/api/ao-vivo/8')return route.fulfill({json:{id:8,cliente_id:1,comprador:'MARIA',numero_os:'800',versao:1}});
    if(url.pathname==='/api/ao-vivo/imprimir')return route.fulfill({json:{pedidos:[{id:8,numero_os:'800',para:'ANA CLARA',tema1:'ANIVERSÁRIO',msg1:'001',tema2:'AMIZADE',msg2:'002',tema3:'CARINHO',msg3:'003',oferecimento:'DA SUA FAMÍLIA COM AMOR',musicas:['CANÇÃO UM','CANÇÃO DOIS'],valor:80}]}});
    if(url.pathname==='/api/configuracoes')return route.fulfill({json:{limite_segunda_mensagem:12,meses_mensagem_em_haver:3,versao:1}});
    if(url.pathname==='/api/eventos')return route.fulfill({contentType:'text/event-stream',body:'event: conectado\ndata: {"ok":true}\n\n'});
    return route.fulfill({json:{saldo:0,saldo_reais:0,tentativas:[],fonada:[],aoVivo:[],contagens:[],lembretes:[]}});
  });
  return ()=>enviado;
}
test('edição transforma texto em maiúsculas e salva assim',async({page})=>{
  const enviado=await preparar(page);await page.goto('/clientes/1');
  await page.getByRole('button',{name:'Editar',exact:true}).click();
  const dialogo=page.getByRole('dialog',{name:'Editar cliente'});
  await dialogo.locator('#editar-nome').fill('maria aparecida');
  await dialogo.locator('#editar-bairro').fill('são josé');
  await expect(dialogo.locator('#editar-nome')).toHaveValue('MARIA APARECIDA');
  await expect(dialogo.locator('#editar-bairro')).toHaveValue('SÃO JOSÉ');
  await dialogo.getByRole('button',{name:'Salvar',exact:true}).click();
  await expect.poll(()=>enviado()?.nome).toBe('MARIA APARECIDA');expect(enviado().bairro).toBe('SÃO JOSÉ');
});
test('volta do pedido pela ficha até o Recall com a segunda pessoa selecionada',async({page})=>{
  await preparar(page);await page.goto('/recall?data=2026-12-09');
  await page.locator('.recall-linha').filter({hasText:'MARIA'}).click();
  await page.getByRole('button',{name:'Abrir este pedido',exact:true}).click();
  await page.getByRole('button',{name:'Abrir ficha do cliente',exact:true}).click();
  await page.getByRole('button',{name:'Abrir pedido 800',exact:true}).click();
  await page.getByRole('button',{name:'Voltar',exact:true}).click();
  await expect(page).toHaveURL(/clientes\/1/);
  await page.getByRole('button',{name:'Voltar',exact:true}).click();
  await expect(page).toHaveURL(/fonada\/7/);
  await page.getByRole('button',{name:'Voltar',exact:true}).click();
  await expect(page).toHaveURL(/recall.*relacao=segunda/);
  await expect(page.locator('.recall-linha.selecionada')).toContainText('MARIA');
});
test('impressão Ao Vivo destaca rótulos e separa mensagens das músicas',async({page})=>{
  await preparar(page);await page.goto('/ao-vivo/8');
  await expect(page.getByRole('button',{name:'Abrir ficha do cliente'})).toBeVisible();
  await page.keyboard.press('Control+p');
  await page.emulateMedia({media:'print'});
  const folha=page.locator('.impresso-aovivo');
  await expect(folha.getByText('Mensagem 3:',{exact:true})).toBeVisible();
  for(const rotulo of ['Para:','Mensagem 1:','Mensagem 2:','Mensagem 3:','Oferecimento:'])await expect(folha.getByText(rotulo,{exact:true})).toHaveCSS('border-top-width','2px');
  await expect(folha.locator('.impresso-divisor-musicas')).toHaveText('MÚSICAS');
  await page.screenshot({path:'test-results/impressao-destaques.png',fullPage:true});
  await page.pdf({path:'test-results/impressao-destaques.pdf',format:'A4',printBackground:true});
});


test('Recall restaura seleção de uma relação cuja chave foi consolidada',async({page})=>{
  await preparar(page);
  const item=(nome,chave)=>({relacaoChave:chave,clienteId:1,clienteNome:nome,aniversariante:'ANA',telefone:'34999991111',historico:[],quantidade:2,mensagensEmHaver:[],ultimoPedido:{pedidoId:7,os:'700',mensagem:1,data:'17/12/25',tema:'ANIVERSÁRIO'}});
  await page.route('**/api/recall/fila?*',route=>route.fulfill({json:{porDiaMensagem:[item('JOANA','primeira'),{...item('MARIA','NOME:MARIA|PARA:ANA'),chavesAnteriores:['ID:1|PARA:ANA']}],porAniversario:[]}}));
  await page.goto('/recall?data=2026-12-17&relacao=ID%3A1%7CPARA%3AANA');
  await expect(page.locator('.recall-linha.selecionada')).toContainText('MARIA');
  await expect(page).toHaveURL(/relacao=NOME%3AMARIA%7CPARA%3AANA/);
});
