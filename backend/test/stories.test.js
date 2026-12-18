const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { once } = require('node:events');
const path = require('node:path');
const { Pool } = require('pg');
const express = require('express');
process.env.JWT_SECRET ||= 'stories-testes-isolados';
const { cifrar, decifrar, graph, graphConta, tokenInstagram, autorizarInstagram, renovarInstagram, prepararPublicacao, publicarPreparacao } = require('../src/servicos/storiesMeta');
const { validarProgramacao, escolherArte, executarCicloStories, confirmarIncerto, processarPublicacao } = require('../src/servicos/storiesAgenda');

test('credenciais cifradas autenticam conteúdo e nunca expõem o token', () => {
  const dados = { token: 'token-privado-da-meta', paginaId: '12345' };
  const cifrado = cifrar(dados);
  assert.ok(!cifrado.includes(dados.token));
  assert.deepEqual(decifrar(cifrado), dados);
  const adulterado = Buffer.from(cifrado, 'base64'); adulterado[15] ^= 1;
  assert.throws(() => decifrar(adulterado.toString('base64')));
});

test('programação valida datas reais, horários únicos e redes; sorteio usa o conjunto antes de repetir', () => {
  const config = { ativo: false, inicio: '2099-01-01', fim: '2099-01-31', horarios: ['19:00', '09:00'], redes: ['INSTAGRAM', 'FACEBOOK'] };
  assert.deepEqual(validarProgramacao(config).horarios, ['09:00', '19:00']);
  for (const ajuste of [{ inicio: '2099-02-30' }, { fim: '2098-01-01' }, { horarios: ['25:00'] }, { horarios: ['09:00', '09:00'] }, { redes: [] }, { ativo: 'true' }]) assert.throws(() => validarProgramacao({ ...config, ...ajuste }));
  const artes = ['a', 'b', 'c'].map(id => ({ id }));
  const contagens = new Map(); const selecionadas = []; let anterior;
  for (let i = 0; i < 12; i++) {
    const arte = escolherArte(artes, contagens, anterior, () => 0);
    assert.notEqual(arte.id, anterior);
    selecionadas.push(arte.id); contagens.set(arte.id, (contagens.get(arte.id) || 0) + 1); anterior = arte.id;
  }
  for (let i = 0; i < 12; i += 3) assert.equal(new Set(selecionadas.slice(i, i + 3)).size, 3);
  assert.equal(escolherArte([{ id: 'a' }], new Map(), 'a', () => 0).id, 'a');
});

test('Graph usa host oficial, autenticação e timeout; erro remoto não vaza credenciais', async () => {
  const resposta = await graph('123/photos', 'segredo', { published: 'false', url: 'https://exemplo.com/arte.jpg' }, 'POST', async (url, opcoes) => {
    assert.equal(url.origin, 'https://graph.facebook.com'); assert.equal(opcoes.headers.Authorization, 'Bearer segredo');
    assert.equal(opcoes.body.get('published'), 'false'); assert.ok(opcoes.signal);
    return { ok: true, json: async () => ({ id: 'foto' }) };
  });
  assert.equal(resposta.id, 'foto');
  await assert.rejects(graph('123', 'segredo', {}, 'GET', async () => { throw new Error('segredo'); }), erro => erro.incerto && !erro.message.includes('segredo'));
  await assert.rejects(graph('123', 'segredo', {}, 'GET', async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 190, message: 'segredo' } }) })), /expirou/);
  assert.deepEqual(await publicarPreparacao({ rede: 'INSTAGRAM', preparacao_id: 'foto' }, { token: 'segredo' }, async () => ({ status_code: 'IN_PROGRESS' })), { aguardar: true });
});

test('confirmação perdida ao salvar depois de publicar conserva INCERTO, permitindo conciliação', async () => {
  const estados = [];
  const banco = { query: async (sql, valores) => {
    if (sql.includes("status='PUBLICADO'")) throw new Error('banco indisponível');
    if (sql.includes('SET status=$2')) estados.push(valores[1]);
    return { rows: [], rowCount: 1 };
  } };
  await processarPublicacao(banco, { id: 'job', rede: 'FACEBOOK', preparacao_id: 'foto', conta_id: '123' }, { paginaId: '123', token: 'segredo' }, async () => ({ post_id: 'publicado' }));
  assert.deepEqual(estados, ['INCERTO']);
});

test('Instagram direto troca código, exige conta empresarial e renova sem usar Página', async () => {
  const chamadas = [];
  const tokens = async (tipo, parametros) => {
    chamadas.push({ tipo, parametros });
    return tipo === 'codigo' ? { data: [], access_token: 'curto' } : { access_token: 'longo', expires_in: 5184000 };
  };
  const conta = await autorizarInstagram({ appId: '123', appSecret: 'privado' }, 'codigo', 'https://exemplo.com/retorno', tokens,
    async (caminho, token, params) => { assert.equal(caminho, 'me'); assert.equal(token, 'longo'); assert.match(params.fields, /user_id/); return { user_id: '456', username: 'pombo', account_type: 'BUSINESS' }; });
  assert.equal(conta.tipo, 'INSTAGRAM'); assert.equal(conta.instagramId, '456'); assert.equal(conta.paginaId, undefined);
  assert.equal(chamadas[0].parametros.redirect_uri, 'https://exemplo.com/retorno');
  assert.equal(chamadas[1].parametros.grant_type, 'ig_exchange_token');
  await assert.rejects(autorizarInstagram({}, 'c', 'url', tokens, async () => ({ user_id: '1', account_type: 'MEDIA_CREATOR' })), /empresarial/);
  assert.equal(await renovarInstagram(conta, () => { throw Error('Não deveria renovar cedo'); }), conta);
  const renovada = await renovarInstagram({ ...conta, renovadoEm: 1 }, async (tipo, params) => {
    assert.equal(tipo, 'renovar'); assert.equal(params.access_token, 'longo'); return { access_token: 'renovado', expires_in: 5184000 };
  });
  assert.equal(renovada.token, 'renovado');
  await assert.rejects(prepararPublicacao({ rede: 'FACEBOOK' }, conta, 'url'), /somente no Instagram/);
  assert.equal(await prepararPublicacao({ rede: 'INSTAGRAM' }, conta, 'url', async caminho => { assert.equal(caminho, '456/media'); return { id: 'container' }; }), 'container');
});

test('Instagram usa somente endpoints oficiais e não propaga erros contendo segredos', async () => {
  const resposta = await tokenInstagram('codigo', { code: 'privado' }, async (url, opcoes) => {
    assert.equal(url, 'https://api.instagram.com/oauth/access_token'); assert.equal(opcoes.redirect, 'error');
    assert.equal(opcoes.method, 'POST'); assert.equal(opcoes.body.get('code'), 'privado');
    return { ok: true, json: async () => ({ data: [{ access_token: 'token' }] }) };
  });
  assert.equal(resposta.access_token, 'token');
  await assert.rejects(tokenInstagram('longo', {}, async () => ({ ok: false, json: async () => ({ error: { message: 'SEGREDO' } }) })), e => !e.message.includes('SEGREDO'));
  await graph('me', 'token', {}, 'GET', async url => {
    assert.equal(url.origin, 'https://graph.instagram.com'); return { ok: true, json: async () => ({ id: '123' }) };
  }, true);
  assert.notEqual(graphConta({ tipo: 'INSTAGRAM' }), graph);
  assert.equal(graphConta({}), graph);
});

test('PostgreSQL: proteção, biblioteca, agenda persistida, duas redes, concorrência e retomada sem duplicar', { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 }, async () => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  const schema = `qa_stories_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: url.toString(), options: '-c search_path=public' });
  let banco, servidor;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    process.env.DATABASE_URL = url.toString(); process.env.PGOPTIONS = `-c search_path=${schema}`;
    process.env.SENHA_MESTRA = 'mestra-teste';
    banco = require('../src/db/database');
    const { criarEstruturaStories } = require('../src/servicos/storiesBanco');
    await criarEstruturaStories(banco.pool); await criarEstruturaStories(banco.pool);
    const { router, publico, dimensoesJpeg } = require('../src/routes/stories');
    const arte = readFileSync(path.join(__dirname, 'fixtures/story.jpg'));
    const alternativa = readFileSync(path.join(__dirname, 'fixtures/story-alternativa.jpg'));
    assert.deepEqual(dimensoesJpeg(arte), { largura: 1080, altura: 1920 });
    assert.equal(dimensoesJpeg(Buffer.alloc(30, 255)), null);
    const app = express(); app.use(express.json({ limit: '5mb' })); app.use('/stories', publico);
    app.use((req, res, next) => { req.usuario = req.get('x-teste-id') === 'anonimo' ? null : { id: Number(req.get('x-teste-id') || 1), usuario: 'QA' }; next(); });
    app.use('/stories', router);
    servidor = app.listen(0, '127.0.0.1'); await once(servidor, 'listening');
    const base = `http://127.0.0.1:${servidor.address().port}`;
    const enviar = async (rota, metodo = 'GET', corpo, headers = {}) => {
      const r = await fetch(base + '/stories' + rota, { method: metodo, headers: { 'Content-Type': 'application/json', ...headers }, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) });
      return { status: r.status, dados: await r.json() };
    };
    assert.equal((await enviar('', 'GET', undefined, { 'x-teste-id': 'anonimo' })).status, 401);
    assert.equal((await enviar('')).status, 200);
    assert.equal((await enviar('', 'GET', undefined, { 'x-teste-id': '2' })).status, 200);
    assert.equal((await enviar('')).dados.config.ativo, false);
    const upload = { id: randomUUID(), nome: 'Arte azul', imagem: arte.toString('base64') };
    assert.equal((await enviar('/artes', 'POST', { ...upload, imagem: 'YXJ0ZQ==' })).status, 400);
    assert.equal((await enviar('/artes', 'POST', upload)).status, 201);
    assert.equal((await enviar('/artes', 'POST', upload)).status, 201);
    assert.equal((await enviar('/artes', 'POST', { ...upload, id: randomUUID() })).status, 409);
    const upload2 = { id: randomUUID(), nome: 'Arte branca', imagem: alternativa.toString('base64') };
    assert.equal((await enviar('/artes', 'POST', upload2)).status, 201);
    const config = { ativo: false, inicio: '2099-01-01', fim: '2099-01-01', horarios: ['09:00', '12:00', '16:00'], redes: ['INSTAGRAM', 'FACEBOOK'], versao: 1 };
    assert.equal((await enviar('/programacao', 'PUT', { ...config, ativo: true })).status, 400);
    assert.equal((await enviar('/programacao', 'PUT', config)).status, 200);
    const planejados = (await banco.pool.query('SELECT * FROM stories_publicacoes ORDER BY agendado_em,rede')).rows;
    assert.equal(planejados.length, 6); assert.equal(planejados[0].arte_id, planejados[1].arte_id); assert.notEqual(planejados[0].arte_id, planejados[2].arte_id);
    assert.equal((await enviar('/programacao', 'PUT', config)).status, 409);
    const conta = { paginaId: '12345', paginaNome: 'Pombo', instagramId: '67890', instagramNome: 'pombo', token: 'segredo-meta' };
    await banco.pool.query('UPDATE stories_conexao SET credenciais=$1 WHERE id=1', [cifrar(conta)]);
    assert.equal((await enviar('/programacao', 'PUT', { ...config, ativo: true, versao: 2 })).status, 200);
    const painel = (await enviar('')).dados;
    assert.ok(!JSON.stringify(painel).includes('segredo-meta'));
    const publicado = await fetch(painel.artes[0].url.replace('https://cadastro-de-clientes-production.up.railway.app/api', base));
    assert.equal(publicado.status, 200); assert.equal(publicado.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await publicado.arrayBuffer()), painel.artes[0].id === upload.id ? arte : alternativa);
    const ids = planejados.slice(0, 2).map(p => p.id);
    await banco.pool.query("UPDATE stories_publicacoes SET agendado_em=NOW()-INTERVAL '1 minute' WHERE id=ANY($1::uuid[])", [ids]);
    let publicacoes = 0;
    const meta = async (caminho, token, parametros, metodo) => {
      assert.equal(token, 'segredo-meta');
      await new Promise(resolve => setTimeout(resolve, 10));
      if (caminho.endsWith('/media_publish') || caminho.endsWith('/photo_stories')) { publicacoes++; return { id: 'publicacao', post_id: 'publicacao' }; }
      if (metodo === 'POST') return { id: 'preparacao' };
      return { status_code: 'FINISHED' };
    };
    await Promise.all([executarCicloStories(banco.pool, meta), executarCicloStories(banco.pool, meta)]);
    assert.equal(publicacoes, 2);
    assert.equal((await banco.pool.query("SELECT COUNT(*)::int total FROM stories_publicacoes WHERE status='PUBLICADO'")).rows[0].total, 2);
    await executarCicloStories(banco.pool, meta); assert.equal(publicacoes, 2);
    const instagram = (await banco.pool.query("SELECT * FROM stories_publicacoes WHERE id=ANY($1::uuid[]) AND rede='INSTAGRAM'", [ids])).rows[0];
    await banco.pool.query("UPDATE stories_publicacoes SET status='PUBLICANDO' WHERE id=$1", [instagram.id]);
    await executarCicloStories(banco.pool, meta); assert.equal(publicacoes, 2);
    assert.equal((await banco.pool.query('SELECT status FROM stories_publicacoes WHERE id=$1', [instagram.id])).rows[0].status, 'INCERTO');
    assert.equal((await enviar(`/publicacoes/${instagram.id}/repetir`, 'POST', {})).status, 409);
    assert.equal(await confirmarIncerto(banco.pool, instagram, conta, async () => ({ status_code: 'PUBLISHED' })), true);
    await banco.pool.query("UPDATE stories_publicacoes SET status='FALHOU' WHERE id=$1", [instagram.id]);
    assert.equal((await enviar(`/publicacoes/${instagram.id}/repetir`, 'POST', {})).status, 200);
    assert.equal((await enviar(`/publicacoes/${instagram.id}/repetir`, 'POST', {})).status, 409);
    const semResposta = async (caminho, token, parametros, metodo) => {
      if (caminho.endsWith('/media_publish')) throw Object.assign(new Error('Sem confirmação'), { incerto: true });
      return metodo === 'POST' ? { id: 'preparacao' } : { status_code: 'FINISHED' };
    };
    await executarCicloStories(banco.pool, semResposta);
    assert.equal((await banco.pool.query('SELECT status FROM stories_publicacoes WHERE id=$1', [instagram.id])).rows[0].status, 'INCERTO');
    assert.equal((await enviar('/pausar', 'POST', {})).status, 200);
    await executarCicloStories(banco.pool, meta); assert.equal(publicacoes, 2);
    await criarEstruturaStories(banco.pool);
    assert.equal((await enviar('')).dados.config.ativo, false);
    const outra = (await banco.pool.query("SELECT * FROM stories_publicacoes WHERE arte_id<>$1 AND status='PENDENTE' LIMIT 1", [instagram.arte_id])).rows[0];
    await banco.pool.query("UPDATE stories_publicacoes SET status='PREPARANDO' WHERE id=$1", [outra.id]);
    assert.equal((await enviar(`/artes/${outra.arte_id}`, 'PUT', { ativo: false })).status, 200);
    assert.equal((await banco.pool.query("SELECT COUNT(*)::int total FROM stories_publicacoes WHERE arte_id=$1 AND status='PREPARANDO'", [outra.arte_id])).rows[0].total, 0);
    assert.equal((await enviar(`/artes/${outra.arte_id}`, 'DELETE')).status, 200);
    assert.equal((await enviar('/aplicativo', 'POST', { appId: '123456', appSecret: 'a'.repeat(32), tipo: 'INSTAGRAM' })).status, 200);
    const autorizar = await enviar('/conectar', 'POST', {});
    const link = new URL(autorizar.dados.url);
    assert.equal(link.origin, 'https://www.instagram.com');
    assert.equal(link.searchParams.get('scope'), 'instagram_business_basic,instagram_business_content_publish');
    const originalFetch = global.fetch;
    try {
      global.fetch = async (url, options) => {
        const destino = String(url);
        if (destino.startsWith(base)) return originalFetch(url, options);
        const dados = destino.includes('api.instagram.com') ? { access_token: 'curto' }
          : destino.includes('/access_token?') ? { access_token: 'direto-privado', expires_in: 5184000 }
            : { user_id: '999', username: 'pombo_direto', account_type: 'BUSINESS' };
        return { ok: true, json: async () => dados };
      };
      const callback = `/stories/meta/callback?code=teste&state=${encodeURIComponent(link.searchParams.get('state'))}`;
      assert.match((await fetch(base + callback, { redirect: 'manual' })).headers.get('location'), /conexao=autorizada/);
      assert.match((await fetch(base + callback, { redirect: 'manual' })).headers.get('location'), /conexao=erro/);
    } finally { global.fetch = originalFetch; }
    const direto = (await enviar('')).dados;
    assert.equal(direto.opcoes[0].instagramId, '999');
    assert.ok(!JSON.stringify(direto).includes('direto-privado'));
    assert.equal((await enviar('/conexao', 'PUT', {})).status, 400);
    assert.equal((await enviar('/conexao', 'PUT', { instagramId: '999' })).status, 200);
    const selecionado = (await enviar('')).dados;
    assert.deepEqual(selecionado.config.redes, ['INSTAGRAM']);
    assert.equal((await enviar('/programacao', 'PUT', { ...config, versao: selecionado.config.versao, ativo: true })).status, 400);
    assert.equal((await enviar('/programacao', 'PUT', { ...config, redes: ['INSTAGRAM'], versao: selecionado.config.versao, ativo: true })).status, 200);
    const uploadAoVivo = { id: randomUUID(), nome: 'Ao vivo teste', imagem: alternativa.toString('base64'), categoria: 'AO_VIVO' };
    assert.equal((await enviar('/artes', 'POST', uploadAoVivo)).status, 201);
    const versaoPar = (await enviar('')).dados.config.versao;
    assert.equal((await enviar('/programacao', 'PUT', { ...config, inicio: '2099-02-01', fim: '2099-02-01', horarios: ['09:00','12:00'], redes: ['INSTAGRAM'], versao: versaoPar, ativo: true })).status, 200);
    const pares = (await banco.pool.query("SELECT p.*,a.categoria FROM stories_publicacoes p JOIN stories_artes a ON a.id=p.arte_id WHERE p.status='PENDENTE' AND p.agendado_em >= '2099-02-01'")).rows;
    assert.equal(pares.length, 4);
    for (const horario of new Set(pares.map(p => p.agendado_em.toISOString()))) assert.deepEqual(pares.filter(p => p.agendado_em.toISOString() === horario).map(p => p.categoria).sort(), ['AO_VIVO','FONADA']);
    await banco.pool.query("UPDATE stories_publicacoes SET agendado_em=NOW() WHERE id=ANY($1::uuid[])", [pares.map(p=>p.id)]);
    let enviosDuplos=0;
    const metaPar=async(caminho, token, parametros, metodo)=> { if(caminho.endsWith('/media_publish')) {enviosDuplos++;return {id:'publicado'};}return metodo==='POST'?{id:'container'}:{status_code:'FINISHED'}; };
    await executarCicloStories(banco.pool,metaPar);await executarCicloStories(banco.pool,metaPar);
    assert.equal(enviosDuplos,4);
    const lote = (await banco.pool.query('SELECT id FROM stories_artes WHERE removido_em IS NULL LIMIT 2')).rows.map(a=>a.id);
    assert.equal((await enviar('/artes/remover','POST',{ids:[lote[0],lote[0]]})).status,400);
    await banco.pool.query("UPDATE stories_publicacoes SET status='INCERTO' WHERE arte_id=$1",[lote[0]]);
    assert.equal((await enviar('/artes/remover','POST',{ids:lote})).status,409);
    assert.equal((await banco.pool.query('SELECT COUNT(*)::int total FROM stories_artes WHERE id=ANY($1::uuid[]) AND removido_em IS NULL',[lote])).rows[0].total,2);
    await banco.pool.query("UPDATE stories_publicacoes SET status='PUBLICADO' WHERE arte_id=ANY($1::uuid[])",[lote]);
    assert.equal((await enviar('/artes/remover','POST',{ids:lote})).dados.removidas,2);
    assert.equal((await enviar('/artes/remover','POST',{ids:lote})).dados.removidas,0);
    assert.equal((await enviar('/conexao', 'DELETE')).status, 200);
    assert.equal((await enviar('')).dados.conta, null);
    await banco.pool.query("UPDATE stories_conexao SET aplicativo='chave-antiga',credenciais='chave-antiga',opcoes='chave-antiga' WHERE id=1");
    const recuperavel = await enviar('');
    assert.equal(recuperavel.status,200);assert.equal(recuperavel.dados.aplicativoConfigurado,false);assert.equal(recuperavel.dados.conta,null);
  } finally {
    if (servidor) await new Promise(resolve => servidor.close(resolve));
    if (banco) await banco.pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.end();
  }
});
