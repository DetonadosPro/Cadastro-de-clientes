const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { once } = require('node:events');
const path = require('node:path');
const { Pool } = require('pg');
const express = require('express');
process.env.JWT_SECRET ||= 'stories-testes-isolados';
const { cifrar, decifrar, graph, publicarPreparacao } = require('../src/servicos/storiesMeta');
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
    app.use((req, res, next) => { req.usuario = { id: Number(req.get('x-teste-id') || 1), usuario: 'QA' }; next(); });
    app.use('/stories', router);
    servidor = app.listen(0, '127.0.0.1'); await once(servidor, 'listening');
    const base = `http://127.0.0.1:${servidor.address().port}`;
    let sessao = '';
    const enviar = async (rota, metodo = 'GET', corpo, headers = {}) => {
      const r = await fetch(base + '/stories' + rota, { method: metodo, headers: { 'Content-Type': 'application/json', 'x-stories-session': sessao, ...headers }, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) });
      return { status: r.status, dados: await r.json() };
    };
    assert.equal((await enviar('')).status, 403);
    assert.equal((await enviar('/sessao', 'POST', { senha: 'errada' })).status, 403);
    sessao = (await enviar('/sessao', 'POST', { senha: 'mestra-teste' })).dados.sessao;
    assert.equal((await enviar('', 'GET', undefined, { 'x-teste-id': '2' })).status, 403);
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
