import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';

async function preparar(page) {
  await page.addInitScript(()=>{localStorage.setItem('pombo_token','qa');localStorage.setItem('pombo_usuario','QA');});
  const painel={config:{ativo:false,inicio:'',fim:'',horarios:['09:00','12:00','16:00','19:00'],redes:['INSTAGRAM','FACEBOOK'],versao:1},conta:null,opcoes:[],aplicativoConfigurado:false,callback:'https://exemplo.com/api/stories/meta/callback',artes:[],publicacoes:[]};
  const escritas=[];let expirada=false;
  await page.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/api/stories/sessao') {
      const dados=req.postDataJSON();escritas.push({rota:url.pathname,dados});
      return route.fulfill(dados.senha==='mestra-teste'?{json:{sessao:'sessao-privada'}}:{status:403,json:{erro:'Senha mestra incorreta.'}});
    }
    if(url.pathname.startsWith('/api/stories')) {
      if(expirada||req.headers()['x-stories-session']!=='sessao-privada')return route.fulfill({status:403,json:{erro:'Informe a senha mestra novamente.',sessaoExpirada:true}});
      if(req.method()==='GET')return route.fulfill({json:painel});
      const dados=req.method()==='DELETE'?null:req.postDataJSON();escritas.push({rota:url.pathname,dados});
      if(url.pathname==='/api/stories/aplicativo'){painel.aplicativoConfigurado=true;painel.tipoAplicativo=dados.tipo;}
      if(url.pathname==='/api/stories/artes')painel.artes.push({id:dados.id,nome:dados.nome,ativo:true,bytes:Math.floor(dados.imagem.length*.75),url:'data:image/jpeg;base64,'+dados.imagem});
      if(url.pathname==='/api/stories/conexao'){painel.conta=dados.instagramId ? {tipo:'INSTAGRAM',instagramId:dados.instagramId,instagramNome:'pombocorreio'} : {paginaId:'12345',paginaNome:'Pombo-Correio',instagramId:'67890',instagramNome:'pombocorreio'};if(dados.instagramId)painel.config.redes=['INSTAGRAM'];painel.config.versao++;}
      if(url.pathname==='/api/stories/programacao') {
        Object.assign(painel.config,dados,{versao:painel.config.versao+1});
        painel.publicacoes=painel.config.horarios.flatMap((h,i)=>painel.config.redes.map(rede=>({id:`job-${i}-${rede}`,agendado_em:`2099-01-01T${h}:00-03:00`,arte_nome:painel.artes[i%painel.artes.length].nome,rede,status:'PENDENTE'})));
      }
      if(url.pathname==='/api/stories/pausar'){painel.config.ativo=false;painel.config.versao++;}
      return route.fulfill({json:{ok:true}});
    }
    if(url.pathname==='/api/eventos')return route.fulfill({contentType:'text/event-stream',body:'event: conectado\ndata: {"ok":true}\n\n'});
    if(url.pathname==='/api/configuracoes')return route.fulfill({json:{limite_segunda_mensagem:12,meses_mensagem_em_haver:3,versao:1}});
    return route.fulfill({json:{fonada:[],aoVivo:[],lembretes:[],contagens:[]}});
  });
  await page.goto('/stories');
  return {painel,escritas,expirar:()=>{expirada=true;}};
}
async function entrar(page) {
  await page.getByLabel('Senha mestra',{exact:true}).fill('mestra-teste');
  await page.getByRole('button',{name:'Liberar acesso'}).click();
  await expect(page.getByRole('heading',{name:'Artes da biblioteca'})).toBeVisible();
}
test('senha mestra protege cada acesso e expiração remove os dados da tela',async({page})=>{
  const estado=await preparar(page);
  await expect(page.getByRole('heading',{name:'Artes da biblioteca'})).toHaveCount(0);
  await page.getByLabel('Senha mestra',{exact:true}).fill('errada');
  await page.getByRole('button',{name:'Liberar acesso'}).click();
  await expect(page.getByText('Senha mestra incorreta.',{exact:true})).toBeVisible();
  await entrar(page);
  await expect(page.getByRole('button',{name:'Ativar publicações'})).toBeDisabled();
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toMatch(/mestra-teste|sessao-privada/);
  estado.expirar();await page.getByRole('button',{name:'Atualizar',exact:true}).click();
  await expect(page.getByLabel('Senha mestra',{exact:true})).toHaveValue('');
  await expect(page.getByRole('heading',{name:'Artes da biblioteca'})).toHaveCount(0);
});
test('prepara contas, envia artes, salva a programação e permite ativar e pausar',async({page})=>{
  const estado=await preparar(page);await entrar(page);
  await page.getByLabel('Tipo de conexão').selectOption('FACEBOOK');
  await page.getByLabel('ID do aplicativo',{exact:true}).fill('123456789');
  await page.getByLabel('Chave secreta do aplicativo',{exact:true}).fill('a'.repeat(32));
  await page.getByRole('button',{name:'Salvar aplicativo'}).click();
  await expect(page.getByRole('button',{name:'Conectar com Facebook',exact:true})).toBeEnabled();
  const fixture=nome=>fileURLToPath(new URL(`../../backend/test/fixtures/${nome}`,import.meta.url));
  await page.getByLabel('Adicionar artes',{exact:true}).setInputFiles([fixture('story.jpg'),fixture('story-alternativa.jpg')]);
  await expect(page.locator('.stories-arte')).toHaveCount(2);
  expect(estado.escritas.filter(e=>e.rota==='/api/stories/artes').length).toBe(2);
  for(const arte of estado.painel.artes)expect(arte.bytes).toBeLessThan(1048576);
  estado.painel.opcoes=[{paginaId:'12345',paginaNome:'Pombo-Correio',instagramId:'67890',instagramNome:'pombocorreio'}];
  await page.getByRole('button',{name:'Atualizar',exact:true}).click();
  await page.getByLabel('Página autorizada').selectOption('12345');
  await page.getByRole('button',{name:'Usar esta Página'}).click();
  await expect(page.getByText('Instagram @pombocorreio',{exact:true})).toBeVisible();
  await page.getByLabel('Início',{exact:true}).fill('2099-01-01');
  await page.getByLabel('Até',{exact:true}).fill('2099-01-01');
  await page.getByRole('button',{name:'Salvar e manter pausado'}).click();
  await expect(page.locator('.stories-tabela tbody tr')).toHaveCount(8);
  expect(estado.painel.config.ativo).toBe(false);
  await page.getByRole('button',{name:'Ativar publicações',exact:true}).click();
  await expect(page.getByLabel('Situação do agendador')).toContainText('Ativada');
  await page.getByRole('heading',{name:'Stories do Pombo-Correio',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/stories-agendador-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)).toBe(false);
  await page.screenshot({path:'test-results/stories-agendador-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Pausar publicações'}).click();
  await expect(page.getByLabel('Situação do agendador')).toContainText('Pausada');
  await page.getByRole('button',{name:'Encerrar acesso'}).click();
  await expect(page.getByLabel('Senha mestra',{exact:true})).toHaveValue('');
  await page.reload();await expect(page.getByLabel('Senha mestra',{exact:true})).toBeVisible();
});

test('conexão direta escolhe Instagram e impede selecionar publicação em Página',async({page})=>{
  const estado=await preparar(page);await entrar(page);
  await page.getByLabel('ID do aplicativo',{exact:true}).fill('123456789');
  await page.getByLabel('Chave secreta do aplicativo',{exact:true}).fill('a'.repeat(32));
  await page.getByRole('button',{name:'Salvar aplicativo'}).click();
  await expect(page.getByRole('button',{name:'Conectar com Instagram',exact:true})).toBeEnabled();
  expect(estado.escritas.find(e=>e.rota==='/api/stories/aplicativo').dados.tipo).toBe('INSTAGRAM');
  estado.painel.opcoes=[{tipo:'INSTAGRAM',instagramId:'999',instagramNome:'pombocorreio'}];
  await page.getByRole('button',{name:'Atualizar',exact:true}).click();
  await page.getByLabel('Instagram autorizado').selectOption('999');
  await page.getByRole('button',{name:'Usar este Instagram'}).click();
  await expect(page.getByText('Instagram conectado diretamente. Não precisa de Página do Facebook.')).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'Facebook · Página'})).toBeDisabled();
  await expect(page.getByRole('checkbox',{name:'Facebook · Página'})).not.toBeChecked();
});

test('conflito de programação preserva ajustes e permite carregar a versão atual',async({page})=>{
  const estado=await preparar(page);await entrar(page);
  await page.getByLabel('Horário 1',{exact:true}).fill('10:00');
  await page.route('**/api/stories/programacao',route=>route.fulfill({status:409,json:{erro:'A programação foi alterada em outra tela.'}}));
  await page.getByRole('button',{name:'Salvar e manter pausado'}).click();
  await expect(page.getByRole('button',{name:'Carregar programação atual'})).toBeVisible();
  await expect(page.getByLabel('Horário 1',{exact:true})).toHaveValue('10:00');
  estado.painel.config.versao=2;estado.painel.config.horarios=['08:00'];
  await page.getByRole('button',{name:'Carregar programação atual'}).click();
  await expect(page.getByLabel('Horário 1',{exact:true})).toHaveValue('08:00');
});
