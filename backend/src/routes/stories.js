const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const { db, pool } = require('../db/database');
const { segredoStories, cifrar, decifrarOuNulo, configuracaoMeta, graph, autorizarInstagram } = require('../servicos/storiesMeta');
const { falha, transacaoStories, validarProgramacao, planejar, confirmarIncerto } = require('../servicos/storiesAgenda');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const router = express.Router();
const publico = express.Router();
const rota = executar => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { await executar(req, res); }
  catch (erro) { res.status(erro.status || 503).json({ erro: erro.status ? erro.message : 'Não foi possível concluir. Atualize a página e confira o resultado antes de repetir.' }); }
};

async function aplicativo(banco = db) {
  const config = configuracaoMeta();
  const linha = (await banco.query('SELECT aplicativo FROM stories_conexao WHERE id=1')).rows[0];
  return decifrarOuNulo(linha?.aplicativo) || (config.appId && config.appSecret ? { appId: config.appId, appSecret: config.appSecret } : null);
}

function resumoConta(conta) {
  return conta ? { tipo: conta.tipo || 'FACEBOOK', paginaId: conta.paginaId, paginaNome: conta.paginaNome, instagramId: conta.instagramId, instagramNome: conta.instagramNome } : null;
}

publico.get('/publico/:arquivo', rota(async (req, res) => {
  const id = req.params.arquivo.replace(/\.jpg$/, '');
  if (!UUID.test(id)) return res.sendStatus(404);
  const arte = (await db.query('SELECT conteudo FROM stories_artes WHERE publico=$1 AND removido_em IS NULL', [id])).rows[0];
  if (!arte?.conteudo) return res.sendStatus(404);
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' });
  res.send(arte.conteudo);
}));

publico.get('/meta/callback', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const { redirect, frontend } = configuracaoMeta();
  try {
    const state = jwt.verify(String(req.query.state || ''), segredoStories(), { algorithms: ['HS256'] });
    if (state.finalidade !== 'stories-meta') throw new Error('Estado inválido');
    const consumido = await db.query('UPDATE stories_conexao SET nonce=NULL WHERE id=1 AND nonce=$1 RETURNING id', [state.nonce]);
    if (!consumido.rowCount || typeof req.query.code !== 'string' || req.query.error) throw new Error('Autorização cancelada');
    const app = await aplicativo();
    if (!app) throw new Error('Aplicativo indisponível');
    if ((app.tipo || 'FACEBOOK') !== (state.tipo || 'FACEBOOK')) throw new Error('Aplicativo alterado');
    if (state.tipo === 'INSTAGRAM') {
      const conta = await autorizarInstagram(app, req.query.code, redirect);
      await transacaoStories(pool, async banco => {
        // Um aplicativo substituído enquanto a Meta respondia não pode instalar outra conta.
        const atual = await aplicativo(banco);
        if (atual?.appId !== app.appId || atual?.appSecret !== app.appSecret || atual?.tipo !== 'INSTAGRAM') throw new Error('Aplicativo alterado');
        await banco.query('UPDATE stories_conexao SET opcoes=$1, atualizado_em=NOW() WHERE id=1', [cifrar([conta])]);
      });
      return res.redirect(`${frontend}/stories?conexao=autorizada`);
    }
    const curto = await graph('oauth/access_token', null, { client_id: app.appId, client_secret: app.appSecret, redirect_uri: redirect, code: req.query.code });
    const longo = await graph('oauth/access_token', null, { grant_type: 'fb_exchange_token', client_id: app.appId, client_secret: app.appSecret, fb_exchange_token: curto.access_token });
    const paginas = await graph('me/accounts', longo.access_token, { fields: 'id,name,access_token,instagram_business_account{id,username,account_type}', limit: '100' });
    const opcoes = (paginas.data || []).filter(p => p.access_token).map(p => ({ paginaId: p.id, paginaNome: p.name,
      instagramId: p.instagram_business_account?.account_type === 'BUSINESS' ? p.instagram_business_account.id : null,
      instagramNome: p.instagram_business_account?.username || null, token: p.access_token }));
    if (!opcoes.length) throw new Error('Nenhuma Página autorizada');
    await db.query('UPDATE stories_conexao SET opcoes=$1, atualizado_em=NOW() WHERE id=1', [cifrar(opcoes)]);
    res.redirect(`${frontend}/stories?conexao=autorizada`);
  } catch { res.redirect(`${frontend}/stories?conexao=erro`); }
});

router.use((req, res, next) => {
  if (['POST', 'PUT'].includes(req.method) && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) return res.status(400).json({ erro: 'Envie os dados do formulário em JSON.' });
  next();
});

// O login normal continua obrigatório; não há segunda senha para esta área.
router.use((req, res, next) => {
  if (!req.usuario?.id) return res.status(401).json({ erro: 'Entre no programa para acessar os stories.' });
  next();
});

router.get('/', rota(async (req, res) => {
  const [config, conexao, artes, publicacoes] = await Promise.all([
    db.query('SELECT * FROM stories_config WHERE id=1'), db.query('SELECT * FROM stories_conexao WHERE id=1'),
    db.query('SELECT id,nome,ativo,categoria,publico,octet_length(conteudo) bytes FROM stories_artes WHERE removido_em IS NULL ORDER BY criado_em DESC'),
    db.query(`(SELECT p.*,a.nome arte_nome,a.categoria,a.publico FROM stories_publicacoes p JOIN stories_artes a ON a.id=p.arte_id
      WHERE agendado_em >= NOW() ORDER BY agendado_em LIMIT 1000)
      UNION ALL (SELECT p.*,a.nome arte_nome,a.categoria,a.publico FROM stories_publicacoes p JOIN stories_artes a ON a.id=p.arte_id
      WHERE agendado_em < NOW() ORDER BY agendado_em DESC LIMIT 100)`),
  ]);
  const conta = decifrarOuNulo(conexao.rows[0]?.credenciais);
  const opcoes = decifrarOuNulo(conexao.rows[0]?.opcoes) || [];
  const { base, redirect } = configuracaoMeta();
  res.json({ config: { ...config.rows[0], ativo: config.rows[0].ativo && Boolean(conta) }, conta: resumoConta(conta), opcoes: opcoes.map(resumoConta),
    limiteBibliotecaBytes: 20 * 1024 * 1024, aplicativoConfigurado: Boolean(await aplicativo()), tipoAplicativo: (await aplicativo())?.tipo || 'FACEBOOK', callback: redirect,
    artes: artes.rows.map(a => ({ ...a, url: `${base}/api/stories/publico/${a.publico}.jpg` })),
    publicacoes: publicacoes.rows.map(({ publico, conta_id, ...p }) => p) });
}));

router.post('/aplicativo', rota(async (req, res) => {
  if (req.body.tipo !== undefined && !['INSTAGRAM', 'FACEBOOK'].includes(req.body.tipo)) throw falha('Escolha o tipo de conexão.');
  if (!/^\d{5,30}$/.test(req.body.appId || '') || typeof req.body.appSecret !== 'string' || !/^[a-f0-9]{32}$/i.test(req.body.appSecret)) throw falha('Confira o ID e a chave secreta do aplicativo da Meta.');
  await transacaoStories(pool, async banco => {
    await banco.query('UPDATE stories_conexao SET aplicativo=$1, nonce=NULL, opcoes=NULL, credenciais=NULL WHERE id=1', [cifrar({ appId: req.body.appId, appSecret: req.body.appSecret, tipo: req.body.tipo || 'FACEBOOK' })]);
    await banco.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
    await banco.query("UPDATE stories_publicacoes SET status='CANCELADO' WHERE status IN ('PENDENTE','PREPARANDO')");
  });
  res.json({ ok: true });
}));

router.post('/conectar', rota(async (req, res) => {
  const app = await aplicativo();
  if (!app) throw falha('Prepare o aplicativo da Meta antes de conectar as contas.');
  const nonce = crypto.randomUUID();
  await db.query('UPDATE stories_conexao SET nonce=$1 WHERE id=1', [nonce]);
  const { redirect, versao } = configuracaoMeta();
  const tipo = app.tipo || 'FACEBOOK';
  const state = jwt.sign({ finalidade: 'stories-meta', nonce, tipo }, segredoStories(), { expiresIn: '10m', algorithm: 'HS256' });
  const url = new URL(tipo === 'INSTAGRAM' ? 'https://www.instagram.com/oauth/authorize' : `https://www.facebook.com/${versao}/dialog/oauth`);
  url.search = new URLSearchParams({ client_id: app.appId, redirect_uri: redirect, state, response_type: 'code',
    scope: tipo === 'INSTAGRAM' ? 'instagram_business_basic,instagram_business_content_publish' : 'pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish' });
  res.json({ url: url.toString() });
}));

router.put('/conexao', rota(async (req, res) => {
  await transacaoStories(pool, async banco => {
    const linha = (await banco.query('SELECT opcoes FROM stories_conexao WHERE id=1')).rows[0];
    const conta = (decifrarOuNulo(linha?.opcoes) || []).find(c => c.tipo === 'INSTAGRAM'
      ? typeof req.body.instagramId === 'string' && c.instagramId === req.body.instagramId
      : typeof req.body.paginaId === 'string' && c.paginaId === req.body.paginaId);
    if (!conta) throw falha('Escolha uma das contas autorizadas.');
    await banco.query('UPDATE stories_conexao SET credenciais=$1, atualizado_em=NOW() WHERE id=1', [cifrar(conta)]);
    await banco.query('UPDATE stories_config SET ativo=FALSE, versao=versao+1 WHERE id=1');
    if (conta.tipo === 'INSTAGRAM') await banco.query("UPDATE stories_config SET redes=ARRAY['INSTAGRAM'] WHERE id=1");
    await banco.query("UPDATE stories_publicacoes SET status='CANCELADO' WHERE status IN ('PENDENTE','PREPARANDO')");
  });
  res.json({ ok: true });
}));

router.delete('/conexao', rota(async (req, res) => {
  await transacaoStories(pool, async banco => {
    await banco.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
    await banco.query('UPDATE stories_conexao SET credenciais=NULL,opcoes=NULL,nonce=NULL WHERE id=1');
  });
  res.json({ ok: true });
}));

router.put('/programacao', rota(async (req, res) => {
  const dados = validarProgramacao(req.body);
  if (!Number.isInteger(dados.versao)) throw falha('Atualize a programação antes de salvar.');
  await transacaoStories(pool, async banco => {
    if (dados.ativo) {
      const conexao = (await banco.query('SELECT credenciais FROM stories_conexao WHERE id=1')).rows[0];
      const conta = decifrarOuNulo(conexao?.credenciais);
      if (!conta || dados.redes.includes('INSTAGRAM') && !conta.instagramId) throw falha('Conecte o Instagram empresarial antes de ativar.');
      if (dados.redes.includes('FACEBOOK') && (!conta.paginaId || conta.tipo === 'INSTAGRAM')) throw falha('Esta conexão publica somente no Instagram. O Facebook exige uma Página; perfis pessoais não são aceitos.');
      if (!(await banco.query('SELECT id FROM stories_artes WHERE ativo AND removido_em IS NULL LIMIT 1')).rowCount) throw falha('Adicione e ative pelo menos uma arte.');
      if (new Date(`${dados.fim}T23:59:59-03:00`) < new Date()) throw falha('Escolha um período que ainda não terminou.');
    }
    const atualizado = await banco.query('UPDATE stories_config SET ativo=$1,inicio=$2,fim=$3,horarios=$4,redes=$5,versao=versao+1,atualizado_em=NOW() WHERE id=1 AND versao=$6 RETURNING id',
      [dados.ativo, dados.inicio, dados.fim, JSON.stringify(dados.horarios), dados.redes, dados.versao]);
    if (!atualizado.rowCount) throw falha('A programação foi alterada em outra tela. Atualize antes de salvar.', 409);
    await planejar(banco);
  });
  res.json({ ok: true });
}));

router.post('/pausar', rota(async (req, res) => {
  await transacaoStories(pool, banco => banco.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1'));
  res.json({ ok: true });
}));

function dimensoesJpeg(buffer) {
  if (buffer[0] !== 255 || buffer[1] !== 216 || buffer.at(-2) !== 255 || buffer.at(-1) !== 217) return null;
  let posicao = 2;
  while (posicao + 8 < buffer.length) {
    if (buffer[posicao] !== 255) return null;
    while (posicao < buffer.length && buffer[posicao] === 255) posicao++;
    if (posicao + 8 >= buffer.length) return null;
    const marcador = buffer[posicao++];
    const tamanho = buffer.readUInt16BE(posicao);
    if (tamanho < 2 || posicao + tamanho > buffer.length) return null;
    if ([192, 193, 194].includes(marcador)) return { altura: buffer.readUInt16BE(posicao + 3), largura: buffer.readUInt16BE(posicao + 5) };
    posicao += tamanho;
  }
  return null;
}

router.post('/artes', rota(async (req, res) => {
  const { id, nome, imagem } = req.body;
  const categoria = req.body.categoria || 'FONADA';
  if (!['FONADA','AO_VIVO'].includes(categoria)) throw falha('Escolha Fonadas ou Ao vivo.');
  if (!UUID.test(id || '') || typeof nome !== 'string' || !nome.trim() || nome.length > 120 || typeof imagem !== 'string' || imagem.length > 1400000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imagem)) throw falha('Confira o nome e o arquivo da arte.');
  const conteudo = Buffer.from(imagem, 'base64');
  const dimensoes = dimensoesJpeg(conteudo);
  if (conteudo.length > 1048576 || dimensoes?.largura !== 1080 || dimensoes.altura !== 1920) throw falha('Envie uma arte JPEG vertical de 1080 × 1920, com até 1 MB.');
  const hash = crypto.createHash('sha256').update(conteudo).digest('hex');
  await transacaoStories(pool, async banco => {
    const anterior = (await banco.query('SELECT id,hash,removido_em FROM stories_artes WHERE id=$1', [id])).rows[0];
    if (anterior) {
      if (anterior.hash !== hash || anterior.removido_em) throw falha('Esta identificação já pertence a outra arte.', 409);
      return;
    }
    if ((await banco.query('SELECT id FROM stories_artes WHERE hash=$1 AND categoria=$2 AND removido_em IS NULL', [hash, categoria])).rowCount) throw falha('Esta arte já está na biblioteca.', 409);
    const quantidade = (await banco.query('SELECT COUNT(*)::int total FROM stories_artes WHERE removido_em IS NULL')).rows[0].total;
    if (quantidade >= 200) throw falha('A biblioteca tem 200 artes. Remova as antigas antes de adicionar outras.');
    const espaco = (await banco.query('SELECT COALESCE(SUM(octet_length(conteudo)),0)::int bytes FROM stories_artes WHERE removido_em IS NULL')).rows[0].bytes;
    if (espaco + conteudo.length > 20 * 1024 * 1024) throw falha('A biblioteca atingiu 20 MB. Remova artes antigas para manter o armazenamento econômico.');
    await banco.query('INSERT INTO stories_artes(id,nome,conteudo,hash,publico,categoria) VALUES ($1,$2,$3,$4,$5,$6)', [id, nome.trim(), conteudo, hash, crypto.randomUUID(), categoria]);
    await planejar(banco);
  });
  res.status(201).json({ ok: true });
}));

router.put('/artes/:id', rota(async (req, res) => {
  if (req.body.categoria !== undefined && !['FONADA','AO_VIVO'].includes(req.body.categoria)) throw falha('Categoria inválida.');
  if (!UUID.test(req.params.id) || typeof req.body.ativo !== 'boolean') throw falha('Arte inválida.');
  await transacaoStories(pool, async banco => {
    const alterado = await banco.query('UPDATE stories_artes SET ativo=$2,categoria=COALESCE($3,categoria) WHERE id=$1 AND removido_em IS NULL RETURNING id', [req.params.id, req.body.ativo, req.body.categoria || null]);
    if (!alterado.rowCount) throw falha('Arte não encontrada.', 404);
    if (!req.body.ativo || req.body.categoria) await banco.query("UPDATE stories_publicacoes SET status='CANCELADO',atualizado_em=NOW() WHERE arte_id=$1 AND status='PREPARANDO'", [req.params.id]);
    if (!(await banco.query('SELECT id FROM stories_artes WHERE ativo AND removido_em IS NULL LIMIT 1')).rowCount) await banco.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
    await planejar(banco);
  });
  res.json({ ok: true });
}));

router.post('/artes/remover', rota(async (req, res) => {
  const ids = req.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some(id => typeof id !== 'string' || !UUID.test(id)) || new Set(ids).size !== ids.length) throw falha('Selecione as artes que deseja remover.');
  const removidas = await transacaoStories(pool, async banco => {
    if ((await banco.query("SELECT id FROM stories_publicacoes WHERE arte_id=ANY($1::uuid[]) AND status IN ('PREPARANDO','PUBLICANDO','INCERTO') LIMIT 1", [ids])).rowCount) throw falha('Uma das artes tem publicação em andamento ou sem confirmação. Confira o histórico antes de remover o grupo.', 409);
    const resultado = await banco.query('UPDATE stories_artes SET ativo=FALSE,removido_em=NOW(),conteudo=NULL WHERE id=ANY($1::uuid[]) AND removido_em IS NULL RETURNING id', [ids]);
    if (!(await banco.query('SELECT id FROM stories_artes WHERE ativo AND removido_em IS NULL LIMIT 1')).rowCount) await banco.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
    await planejar(banco);
    return resultado.rowCount;
  });
  res.json({ ok: true, removidas });
}));

router.delete('/artes/:id', rota(async (req, res) => {
  if (!UUID.test(req.params.id)) throw falha('Arte inválida.');
  await transacaoStories(pool, async banco => {
    if ((await banco.query("SELECT id FROM stories_publicacoes WHERE arte_id=$1 AND status IN ('PREPARANDO','PUBLICANDO','INCERTO') LIMIT 1", [req.params.id])).rowCount) throw falha('Confira a publicação em andamento ou sem confirmação antes de remover esta arte.', 409);
    await banco.query('UPDATE stories_artes SET ativo=FALSE,removido_em=NOW(),conteudo=NULL WHERE id=$1', [req.params.id]);
    if (!(await banco.query('SELECT id FROM stories_artes WHERE ativo AND removido_em IS NULL LIMIT 1')).rowCount) await banco.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
    await planejar(banco);
  });
  res.json({ ok: true });
}));

router.post('/publicacoes/:id/verificar', rota(async (req, res) => {
  if (!UUID.test(req.params.id)) throw falha('Publicação inválida.');
  const confirmado = await transacaoStories(pool, async banco => {
    const job = (await banco.query('SELECT * FROM stories_publicacoes WHERE id=$1', [req.params.id])).rows[0];
    if (!job || job.status !== 'INCERTO') throw falha('Esta publicação não precisa de confirmação.');
    const linha = (await banco.query('SELECT credenciais FROM stories_conexao WHERE id=1')).rows[0];
    return confirmarIncerto(banco, job, decifrarOuNulo(linha.credenciais));
  });
  res.json({ confirmado });
}));

router.post('/publicacoes/:id/repetir', rota(async (req, res) => {
  if (!UUID.test(req.params.id)) throw falha('Publicação inválida.');
  await transacaoStories(pool, async banco => {
    const config = (await banco.query('SELECT ativo,fim FROM stories_config WHERE id=1')).rows[0];
    if (!config.ativo || new Date(`${config.fim}T23:59:59-03:00`) < new Date()) throw falha('Ative uma programação válida antes de tentar novamente.');
    const atualizado = await banco.query(`UPDATE stories_publicacoes p SET status='PENDENTE', preparacao_id=NULL,
      publicacao_id=NULL, conta_id=NULL, erro=NULL, agendado_em=NOW(), atualizado_em=NOW()
      FROM stories_artes a WHERE p.id=$1 AND p.status='FALHOU' AND a.id=p.arte_id AND a.ativo AND a.removido_em IS NULL RETURNING p.id`, [req.params.id]);
    if (!atualizado.rowCount) throw falha('Somente falhas confirmadas com arte ativa podem ser repetidas. Atualize o histórico.', 409);
  });
  res.json({ ok: true });
}));

module.exports = { router, publico, dimensoesJpeg };
