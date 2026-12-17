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
async function graph(caminho, token, parametros = {}, metodo = 'GET', fetchImpl = fetch) {
  const { versao } = configuracaoMeta();
  const url = new URL(`https://graph.facebook.com/${versao}/${caminho}`);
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

async function prepararPublicacao(job, conta, imagem, solicitar = graph) {
  if (job.rede === 'INSTAGRAM') {
    if (!conta.instagramId) throw new Error('Conecte um Instagram empresarial à Página.');
    return (await solicitar(`${conta.instagramId}/media`, conta.token, { image_url: imagem, media_type: 'STORIES' }, 'POST')).id;
  }
  return (await solicitar(`${conta.paginaId}/photos`, conta.token, { url: imagem, published: 'false' }, 'POST')).id;
}

async function publicarPreparacao(job, conta, solicitar = graph) {
  if (job.rede === 'INSTAGRAM') {
    const estado = await solicitar(job.preparacao_id, conta.token, { fields: 'status_code' });
    if (estado.status_code === 'PUBLISHED') return { publicado: true };
    if (estado.status_code === 'IN_PROGRESS') return { aguardar: true };
    if (estado.status_code !== 'FINISHED') throw new Error('A Meta não conseguiu processar a arte.');
    return { pronto: true, caminho: `${conta.instagramId}/media_publish`, parametros: { creation_id: job.preparacao_id } };
  }
  return { pronto: true, caminho: `${conta.paginaId}/photo_stories`, parametros: { photo_id: job.preparacao_id } };
}

module.exports = { segredoStories, cifrar, decifrar, decifrarOuNulo, configuracaoMeta, graph, prepararPublicacao, publicarPreparacao };
