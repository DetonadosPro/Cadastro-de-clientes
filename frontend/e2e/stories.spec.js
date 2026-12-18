import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';

async function preparar(page) {
  await page.addInitScript(()=>{localStorage.setItem('pombo_token','qa');localStorage.setItem('pombo_usuario','QA');});
  const painel={config:{ativo:false,inicio:'',fim:'',horarios:['09:00','12:00','16:00','19:00'],redes:['INSTAGRAM','FACEBOOK'],versao:1},conta:null,opcoes:[],aplicativoConfigurado:false,callback:'https://exemplo.com/api/stories/meta/callback',artes:[],publicacoes:[]};
  const escritas=[];
  await page.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname.startsWith('/api/stories')) {
      expect(req.headers()['x-stories-session']).toBeUndefined();
      expect(req.headers().authorization).toBe('Bearer qa');
      if(req.method()==='GET')return route.fulfill({json:painel});
      const dados=req.method()==='DELETE'?null:req.postDataJSON();escritas.push({rota:url.pathname,dados});
      if(url.pathname==='/api/stories/artes/remover')painel.artes=painel.artes.filter(a=>!dados.ids.includes(a.id));
      if(url.pathname==='/api/stories/aplicativo'){painel.aplicativoConfigurado=true;painel.tipoAplicativo=dados.tipo;}
      if(url.pathname==='/api/stories/artes')painel.artes.push({id:dados.id,nome:dados.nome,categoria:dados.categoria,ativo:true,bytes:Math.floor(dados.imagem.length*.75),url:'data:image/jpeg;base64,'+dados.imagem});
      if(url.pathname.startsWith('/api/stories/artes/') && req.method()==='PUT')Object.assign(painel.artes.find(a=>a.id===url.pathname.split('/').at(-1)),dados);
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
  return {painel,escritas};
}
async function entrar(page) {
  await expect(page.getByRole('heading',{name:'Artes da biblioteca'})).toBeVisible();
  await page.locator('.stories-fila > summary').click();
}

test('abre diretamente com login normal, sem pedir senha mestra',async({page})=>{
  const estado=await preparar(page); await entrar(page);
  await expect(page.getByLabel('Senha mestra',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Encerrar acesso'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Ativar publicações'})).toBeDisabled();
  await page.reload(); await entrar(page);
  expect(estado.escritas.some(e=>e.rota==='/api/stories/sessao')).toBe(false);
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
  await page.locator('.stories-contas > summary').click();
  await expect(page.getByText('Instagram @pombocorreio',{exact:true})).toBeVisible();
  await page.getByLabel('Início',{exact:true}).fill('2099-01-01');
  await page.getByLabel('Até',{exact:true}).fill('2099-01-01');
  await page.getByRole('button',{name:'Salvar e manter pausado'}).click();
  await expect(page.locator('.stories-tabela tbody tr')).toHaveCount(8);
  expect(estado.painel.config.ativo).toBe(false);
  await page.getByRole('button',{name:'Ativar publicações',exact:true}).click();
  await expect(page.getByLabel('Situação do agendador')).toContainText('Ativada');
  await page.getByRole('heading',{name:'Agendar stories',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/stories-agendador-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)).toBe(false);
  await page.screenshot({path:'test-results/stories-agendador-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Pausar publicações'}).click();
  await expect(page.getByLabel('Situação do agendador')).toContainText('Pausada');
  await page.reload(); await entrar(page);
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
  await page.locator('.stories-contas > summary').click();
  await expect(page.getByText('Instagram conectado diretamente. Não precisa de Página do Facebook.')).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'Facebook · Página'})).toHaveCount(0);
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


test('visual compacto, prévia acessível e configurações recolhidas',async({page})=>{
  const estado=await preparar(page);
  estado.painel.conta={tipo:'INSTAGRAM',instagramId:'999',instagramNome:'pombocorreiomensagens'};
  estado.painel.tipoAplicativo='INSTAGRAM';estado.painel.aplicativoConfigurado=true;
  estado.painel.config.redes=['INSTAGRAM'];
  await page.reload();
  await expect(page.getByRole('heading',{name:'Artes da biblioteca'})).toBeVisible();
  expect(await page.locator('.stories-contas').evaluate(e=>e.open)).toBe(false);
  expect(await page.locator('.stories-fila').evaluate(e=>e.open)).toBe(false);
  const fixture=nome=>fileURLToPath(new URL(`../../backend/test/fixtures/${nome}`,import.meta.url));
  await page.getByLabel('Adicionar artes',{exact:true}).setInputFiles([fixture('story.jpg'),fixture('story-alternativa.jpg')]);
  await expect(page.locator('.stories-arte')).toHaveCount(2);
  await page.locator('.stories-arte-preview').first().click();
  await expect(page.getByRole('dialog',{name:'Prévia da arte'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Organizar artes'}).click();
  await expect(page.getByRole('button',{name:'Remover arte'})).toHaveCount(2);
  await page.getByRole('button',{name:'Concluir organização'}).click();
  await page.getByRole('heading',{name:'Agendar stories',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/stories-design-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)).toBe(false);
  await page.screenshot({path:'test-results/stories-design-mobile.png',fullPage:true});
});

test('reconexão permite confirmar novamente a mesma conta e recolhe os controles depois',async({page})=>{
  const estado=await preparar(page);
  const conta={tipo:'INSTAGRAM',instagramId:'999',instagramNome:'pombocorreio'};
  Object.assign(estado.painel,{conta,opcoes:[conta],tipoAplicativo:'INSTAGRAM',aplicativoConfigurado:true});
  await page.goto('/stories?conexao=autorizada');
  await page.getByLabel('Instagram autorizado').selectOption('999');
  await page.getByRole('button',{name:'Usar este Instagram'}).click();
  await expect(page).toHaveURL(/\/stories$/);
  await expect(page.getByRole('button',{name:'Usar este Instagram'})).toHaveCount(0);
  expect(estado.escritas.filter(e=>e.rota==='/api/stories/conexao').length).toBe(1);
});

test('seletores próprios e biblioteca cabem em 1920 por 1080',async({page})=>{
  await page.setViewportSize({width:1920,height:1080});
  const estado=await preparar(page);
  const conta={tipo:'INSTAGRAM',instagramId:'999',instagramNome:'pombocorreio'};
  Object.assign(estado.painel,{conta,opcoes:[],tipoAplicativo:'INSTAGRAM',aplicativoConfigurado:true});
  estado.painel.config.redes=['INSTAGRAM'];
  const fs=await import('node:fs/promises');
  const jpeg=await fs.readFile(fileURLToPath(new URL('../../backend/test/fixtures/story.jpg',import.meta.url)));
  estado.painel.artes=Array.from({length:14},(_,i)=>({id:`arte-${i}`,nome:`Arte ${i+1}`,ativo:true,bytes:12000,url:'data:image/jpeg;base64,'+jpeg.toString('base64')}));
  await page.reload();
  await expect(page.locator('.stories-arte')).toHaveCount(6);
  await expect(page.getByRole('heading',{name:'Artes da biblioteca'})).toBeVisible();
  expect((await page.locator('.stories-fila').boundingBox()).y+(await page.locator('.stories-fila').boundingBox()).height).toBeLessThan(1080);
  const rolando=await page.locator('.stories-workspace').evaluate(el=>{for(let p=el;p;p=p.parentElement){if(['auto','scroll'].includes(getComputedStyle(p).overflowY)&&p.scrollHeight>p.clientHeight+2)return true;}return false;});
  expect(rolando).toBe(false);
  await page.getByRole('button',{name:'Próximas artes'}).click();
  await expect(page.getByText('Arte 7',{exact:true})).toBeVisible();
  await page.getByLabel('Início',{exact:true}).fill('2099-01-01');
  await page.getByRole('button',{name:'Escolher início'}).click();
  await expect(page.getByRole('dialog',{name:'Calendário Início'})).toBeVisible();
  await page.getByRole('button',{name:'Próximo mês'}).click();
  await page.getByRole('button',{name:'05/02/2099',exact:true}).click();
  await expect(page.getByLabel('Início',{exact:true})).toHaveValue('05/02/2099');
  await page.getByRole('button',{name:'Escolher horário 1',exact:true}).click();
  await page.getByRole('listbox',{name:'Hora',exact:true}).getByRole('option',{name:'10',exact:true}).click();
  await page.getByRole('listbox',{name:'Minuto',exact:true}).getByRole('option',{name:'35',exact:true}).click();
  await page.getByRole('button',{name:'Pronto',exact:true}).click();
  await expect(page.getByLabel('Horário 1',{exact:true})).toHaveValue('10:35');
  await page.getByRole('heading',{name:'Agendar stories',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/stories-1920.png',fullPage:true});
  for(let i=4;i<12;i++)await page.getByRole('button',{name:'+ Adicionar horário',exact:true}).click();
  expect((await page.locator('.stories-fila').boundingBox()).y+(await page.locator('.stories-fila').boundingBox()).height).toBeLessThan(1080);
  await page.getByRole('button',{name:'Escolher horário 1',exact:true}).click();
  await expect(page.getByRole('listbox',{name:'Minuto',exact:true}).getByRole('option',{name:'35',exact:true})).toBeInViewport();
  const popup=await page.getByRole('dialog',{name:'Selecionar horário 1'}).boundingBox();
  expect(popup.y).toBeGreaterThanOrEqual(0);expect(popup.y+popup.height).toBeLessThanOrEqual(1080);
  await page.screenshot({path:'test-results/stories-seletor-hora.png',fullPage:true});
});


test('bibliotecas separadas enviam para a área escolhida e permitem mover arte',async({page})=>{
 const estado=await preparar(page);await entrar(page);
 const fixture=nome=>fileURLToPath(new URL(`../../backend/test/fixtures/${nome}`,import.meta.url));
 await page.getByLabel('Adicionar artes',{exact:true}).setInputFiles(fixture('story.jpg'));
 await expect(page.locator('.stories-arte')).toHaveCount(1);
 await page.getByRole('tab',{name:/Ao vivo/}).click();
 await expect(page.locator('.stories-arte')).toHaveCount(0);
 await page.getByLabel('Adicionar artes',{exact:true}).setInputFiles(fixture('story-alternativa.jpg'));
 await expect(page.locator('.stories-arte')).toHaveCount(1);
 expect(estado.painel.artes.map(a=>a.categoria)).toEqual(['FONADA','AO_VIVO']);
 await page.getByRole('button',{name:'Organizar artes'}).click();
 await page.getByLabel('Área de story-alternativa.jpg').selectOption('FONADA');
 await expect(page.locator('.stories-arte')).toHaveCount(0);
 await page.getByRole('tab',{name:/Fonadas/}).click();
 await expect(page.locator('.stories-arte')).toHaveCount(2);
});


test('remoção em lote confirma uma vez e mantém artes não selecionadas',async({page})=>{
 const estado=await preparar(page);await entrar(page);
 const fixture=nome=>fileURLToPath(new URL(`../../backend/test/fixtures/${nome}`,import.meta.url));
 await page.getByLabel('Adicionar artes',{exact:true}).setInputFiles([fixture('story.jpg'),fixture('story-alternativa.jpg')]);
 await page.getByRole('button',{name:'Organizar artes'}).click();
 await page.getByLabel('Selecionar story.jpg',{exact:true}).check();
 page.once('dialog',d=>d.dismiss());
 await page.getByRole('button',{name:'Remover selecionadas'}).click();
 await expect(page.locator('.stories-arte')).toHaveCount(2);
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Remover selecionadas'}).click();
 await expect(page.locator('.stories-arte')).toHaveCount(1);
 await page.getByLabel('Todas de Fonadas').check();
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Remover selecionadas'}).click();
 await expect(page.locator('.stories-arte')).toHaveCount(0);
 expect(estado.escritas.filter(e=>e.rota==='/api/stories/artes/remover')).toHaveLength(2);
});

test('próximo horário mostra as duas categorias e suas artes',async({page})=>{
 const estado=await preparar(page);
 const fs=await import('node:fs/promises');
 const jpg=await fs.readFile(fileURLToPath(new URL('../../backend/test/fixtures/story.jpg',import.meta.url)));
 estado.painel.artes=['FONADA','AO_VIVO'].map((categoria,i)=>({id:`par-${i}`,nome:`Arte ${categoria}`,categoria,ativo:true,bytes:12000,url:'data:image/jpeg;base64,'+jpg.toString('base64')}));
 estado.painel.publicacoes=estado.painel.artes.map(a=>({id:a.id,arte_id:a.id,arte_nome:a.nome,categoria:a.categoria,rede:'INSTAGRAM',status:'PENDENTE',agendado_em:'2099-01-01T12:00:00-03:00'}));
 await page.reload();
 await expect(page.locator('.stories-proximo-par .stories-miniatura')).toHaveCount(2);
 await expect(page.locator('.stories-proximo-par')).toContainText('Ao vivo');
 await expect(page.locator('.stories-proximo-par')).toContainText('Fonadas');
 await page.locator('.stories-fila > summary').click();
 await expect(page.locator('.stories-area-publicacao')).toHaveText(['Fonadas','Ao vivo']);
});
