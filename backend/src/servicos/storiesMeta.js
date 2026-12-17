const crypto = require('node:crypto');

function segredoStories() {
  if (!process.env.JWT_SECRET) throw new Error('Segredo do servidor indisponível.');
  return crypto.createHmac('sha256', process.env.JWT_SECRET).update('pombo-stories-v1').digest();
}

function cifrar(dados) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', segredoStories(), iv);
  const conteudo = Buffer.concat([cipher.update(JSON.stringify(dados), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), conteudo]).toString('base64');
}

function decifrar(texto) {
  if (!texto) return null;
  const buffer = Buffer.from(texto, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', segredoStories(), buffer.subarray(0, 12));
  decipher.setAuthTag(buffer.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8'));
}

function decifrarOuNulo(texto) {
  try { return decifrar(texto); }
  catch { return null; }
}

function configuracaoMeta() {
  const base = (process.env.STORIES_PUBLIC_BASE_URL || 'https://cadastro-de-clientes-production.up.railway.app').replace(/\/$/, '');
  return {
    appId: process.env.META_STORIES_APP_ID,
    appSecret: process.env.META_STORIES_APP_SECRET,
    versao: process.env.META_STORIES_API_VERSION || 'v27.0',
    redirect: `${base}/api/stories/meta/callback`, base,
    frontend: process.env.STORIES_FRONTEND_URL || 'https://www.pombocorreio.shop',
  };
}

// Só acessa o host oficial. Nunca registra tokens ou respostas brutas da Meta.
async function graph(caminho, token, parametros = {}, metodo = 'GET', fetchImpl = fetch, instagram = false) {
  const { versao } = configuracaoMeta();
  const url = new URL(`https://graph.${instagram ? 'instagram' : 'facebook'}.com/${versao}/${caminho}`);
  const dados = new URLSearchParams(parametros);
  const opcoes = { method: metodo, signal: AbortSignal.timeout(20000), headers: {} };
  if (token) opcoes.headers.Authorization = `Bearer ${token}`;
  if (metodo === 'GET') url.search = dados.toString();
  else { opcoes.body = dados; opcoes.headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
  let resposta;
  try { resposta = await fetchImpl(url, opcoes); }
  catch { throw Object.assign(new Error('A Meta não confirmou a resposta. Confira o histórico antes de repetir.'), { incerto: true }); }
  const json = await resposta.json().catch(() => null);
  if (!json || !resposta.ok || json.error) {
    const codigo = Number(json?.error?.code);
    const mensagem = codigo === 190 ? 'A conexão com a Meta expirou. Conecte as contas novamente.'
      : codigo === 10 || codigo === 200 ? 'A Meta recusou a permissão. Confira o acesso da Página e do Instagram.'
        : 'A Meta recusou a solicitação. Confira as contas e os requisitos da arte.';
    throw Object.assign(new Error(mensagem), { incerto: !json || resposta.status >= 500 || Boolean(json.error?.is_transient) || [1, 2].includes(codigo), codigo });
  }
  return json;
}

function graphConta(conta, solicitar = graph) {
  return conta?.tipo === 'INSTAGRAM' && solicitar === graph
    ? (caminho, token, parametros, metodo) => graph(caminho, token, parametros, metodo, fetch, true)
    : solicitar;
}

// Endpoints fixos e respostas sanitizadas: credenciais nunca chegam ao navegador.
async function tokenInstagram(caminho, parametros, fetchImpl = fetch) {
  const url = caminho === 'codigo' ? 'https://api.instagram.com/oauth/access_token'
    : caminho === 'renovar' ? 'https://graph.instagram.com/refresh_access_token' : 'https://graph.instagram.com/access_token';
  const dados = new URLSearchParams(parametros);
  const opcoes = { method: caminho === 'codigo' ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000) };
  if (opcoes.method === 'POST') {
    opcoes.headers = { 'Content-Type': 'application/x-www-form-urlencoded' }; opcoes.body = dados;
  }
  const resposta = await fetchImpl(opcoes.method === 'GET' ? `${url}?${dados}` : url, opcoes);
  const json = await resposta.json().catch(() => null);
  const resultado = Array.isArray(json?.data) ? json.data[0] : json;
  if (!resposta.ok || !resultado?.access_token || json.error) throw new Error('Não foi possível autorizar o Instagram. Confira o aplicativo e conecte novamente.');
  return resultado;
}

async function autorizarInstagram(app, codigo, redirect, solicitarToken = tokenInstagram, solicitar = graph) {
  const curto = await solicitarToken('codigo', { client_id: app.appId, client_secret: app.appSecret,
    grant_type: 'authorization_code', redirect_uri: redirect, code: codigo });
  const longo = await solicitarToken('longo', { grant_type: 'ig_exchange_token', client_secret: app.appSecret, access_token: curto.access_token });
  const conta = { tipo: 'INSTAGRAM', token: longo.access_token, renovadoEm: Date.now(), expiraEm: Date.now() + Number(longo.expires_in || 5184000) * 1000 };
  const perfil = await graphConta(conta, solicitar)('me', conta.token, { fields: 'user_id,username,account_type' });
  if (!perfil.user_id || perfil.account_type !== 'BUSINESS') throw new Error('Para publicar stories, conecte uma conta empresarial do Instagram.');
  return { ...conta, instagramId: String(perfil.user_id), instagramNome: perfil.username };
}

async function renovarInstagram(conta, solicitarToken = tokenInstagram, agora = Date.now()) {
  if (conta.tipo !== 'INSTAGRAM' || agora - Number(conta.renovadoEm || 0) < 7 * 86400000) return conta;
  const resposta = await solicitarToken('renovar', { grant_type: 'ig_refresh_token', access_token: conta.token });
  return { ...conta, token: resposta.access_token, renovadoEm: agora, expiraEm: agora + Number(resposta.expires_in || 5184000) * 1000 };
}

async function prepararPublicacao(job, conta, imagem, solicitar = graph) {
  solicitar = graphConta(conta, solicitar);
  if (job.rede === 'INSTAGRAM') {
    if (!conta.instagramId) throw new Error('Conecte um Instagram empresarial à Página.');
    return (await solicitar(`${conta.instagramId}/media`, conta.token, { image_url: imagem, media_type: 'STORIES' }, 'POST')).id;
  }
  if (!conta.paginaId || conta.tipo === 'INSTAGRAM') throw new Error('Esta conexão publica somente no Instagram.');
  return (await solicitar(`${conta.paginaId}/photos`, conta.token, { url: imagem, published: 'false' }, 'POST')).id;
}

async function publicarPreparacao(job, conta, solicitar = graph) {
  solicitar = graphConta(conta, solicitar);
  if (job.rede === 'INSTAGRAM') {
    const estado = await solicitar(job.preparacao_id, conta.token, { fields: 'status_code' });
    if (estado.status_code === 'PUBLISHED') return { publicado: true };
    if (estado.status_code === 'IN_PROGRESS') return { aguardar: true };
    if (estado.status_code !== 'FINISHED') throw new Error('A Meta não conseguiu processar a arte.');
    return { pronto: true, caminho: `${conta.instagramId}/media_publish`, parametros: { creation_id: job.preparacao_id } };
  }
  return { pronto: true, caminho: `${conta.paginaId}/photo_stories`, parametros: { photo_id: job.preparacao_id } };
}

module.exports = { segredoStories, cifrar, decifrar, decifrarOuNulo, configuracaoMeta, graph, graphConta,
  tokenInstagram, autorizarInstagram, renovarInstagram, prepararPublicacao, publicarPreparacao };
