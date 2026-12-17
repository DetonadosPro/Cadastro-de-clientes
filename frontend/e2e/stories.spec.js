import {test,expect} from '@playwright/test';
test('atalho exige senha mestra, mostra acesso externo e bloqueia novamente ao sair',async({page})=>{
  await page.addInitScript(()=>{localStorage.setItem('pombo_token','qa');localStorage.setItem('pombo_usuario','QA');});
  const envios=[];
  await page.route('**/api/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/api/auth/verificar-senha-mestra') {
      const dados=req.postDataJSON();envios.push(dados);
      return route.fulfill(dados.senha==='segredo-teste'?{json:{ok:true}}:{status:401,json:{erro:'Senha incorreta.'}});
    }
    if(url.pathname==='/api/eventos')return route.fulfill({contentType:'text/event-stream',body:'event: conectado\ndata: {"ok":true}\n\n'});
    if(url.pathname==='/api/configuracoes')return route.fulfill({json:{limite_segunda_mensagem:12,meses_mensagem_em_haver:3,versao:1}});
    return route.fulfill({json:{fonada:[],aoVivo:[],lembretes:[],contagens:[]}});
  });
  await page.goto('/agenda');
  await page.getByRole('link',{name:'Agendar stories',exact:true}).click();
  const link=page.getByRole('link',{name:'Abrir agendador da Meta'});
  await expect(link).toHaveCount(0);
  await page.getByLabel('Senha mestra',{exact:true}).fill('errada');
  await page.getByRole('button',{name:'Liberar acesso'}).click();
  await expect(page.getByText('Senha incorreta.',{exact:true})).toBeVisible();
  await expect(link).toHaveCount(0);
  await page.getByLabel('Senha mestra',{exact:true}).fill('segredo-teste');
  await page.getByRole('button',{name:'Liberar acesso'}).click();
  await expect(link).toHaveAttribute('href','https://business.facebook.com/latest/planner');
  await expect(link).toHaveAttribute('rel','noopener noreferrer');
  expect(envios).toEqual([{senha:'errada'},{senha:'segredo-teste'}]);
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toContain('segredo-teste');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
  await page.screenshot({path:'test-results/stories-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Fechar acesso'}).click();
  await expect(link).toHaveCount(0);
  await expect(page.getByLabel('Senha mestra',{exact:true})).toHaveValue('');
  await page.reload();await expect(link).toHaveCount(0);
  await page.setViewportSize({width:1280,height:800});
  await page.screenshot({path:'test-results/stories-acesso.png',fullPage:true});
});
