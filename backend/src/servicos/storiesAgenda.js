const { randomInt, randomUUID } = require('node:crypto');
const { decifrarOuNulo, cifrar, graph, graphConta, renovarInstagram, configuracaoMeta, prepararPublicacao, publicarPreparacao } = require('./storiesMeta');

const TRAVA_STORIES = 591731;
function falha(mensagem, status = 400) { return Object.assign(new Error(mensagem), { status }); }

function validarProgramacao(dados) {
  const dataValida = texto => typeof texto === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(texto)
    && !Number.isNaN(Date.parse(texto)) && new Date(texto).toISOString().slice(0, 10) === texto;
  if (typeof dados.ativo !== 'boolean' || !dataValida(dados.inicio) || !dataValida(dados.fim)
    || dados.fim < dados.inicio || Date.parse(dados.fim) - Date.parse(dados.inicio) > 366 * 86400000) throw falha('Confira o período da programação.');
  if (!Array.isArray(dados.horarios) || !dados.horarios.length || dados.horarios.length > 12
    || dados.horarios.some(h => typeof h !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(h))
    || new Set(dados.horarios).size !== dados.horarios.length) throw falha('Informe de 1 a 12 horários diferentes, no formato HH:MM.');
  if (!Array.isArray(dados.redes) || !dados.redes.length || dados.redes.length > 2
    || dados.redes.some(r => !['INSTAGRAM', 'FACEBOOK'].includes(r))
    || new Set(dados.redes).size !== dados.redes.length) throw falha('Escolha Instagram, Facebook ou ambos.');
  return { ...dados, horarios: [...dados.horarios].sort() };
}

async function transacaoStories(pool, executar) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [TRAVA_STORIES]);
    const resultado = await executar(client);
    await client.query('COMMIT');
    return resultado;
  } catch (erro) { await client.query('ROLLBACK'); throw erro; }
  finally { client.release(); }
}

function escolherArte(artes, contagens, anterior, sortear = randomInt) {
  const candidatas = artes.filter(a => artes.length === 1 || a.id !== anterior);
  const minimo = Math.min(...candidatas.map(a => contagens.get(a.id) || 0));
  const empatadas = candidatas.filter(a => (contagens.get(a.id) || 0) === minimo);
  return empatadas[sortear(empatadas.length)];
}

// Planeja uma vez e persiste a arte sorteada. Reiniciar o serviço não troca
// a arte nem cria outra publicação para o mesmo horário e rede.
async function planejar(banco, agora = new Date()) {
  const config = (await banco.query('SELECT * FROM stories_config WHERE id=1')).rows[0];
  await banco.query("UPDATE stories_publicacoes SET status='CANCELADO', atualizado_em=NOW() WHERE status='PENDENTE'");
  if (!config.inicio || !config.fim) return;
  const artes = (await banco.query('SELECT id,categoria FROM stories_artes WHERE ativo AND removido_em IS NULL ORDER BY criado_em, id')).rows;
  if (!artes.length) return;
  for (const categoria of ['FONADA', 'AO_VIVO']) {
    const grupo = artes.filter(a => a.categoria === categoria);
    if (!grupo.length) continue;
    const contagens = new Map(grupo.map(a => [a.id, 0]));
    const ultima = (await banco.query(`SELECT p.arte_id FROM stories_publicacoes p JOIN stories_artes a ON a.id=p.arte_id WHERE a.categoria=$1 AND p.status IN ('PUBLICADO','PREPARANDO','PUBLICANDO','INCERTO')
      ORDER BY p.agendado_em DESC LIMIT 1`, [categoria])).rows[0];
    let anterior = ultima?.arte_id;
    for (let dia = new Date(`${config.inicio}T12:00:00Z`); dia.toISOString().slice(0, 10) <= config.fim; dia.setUTCDate(dia.getUTCDate() + 1)) {
      const data = dia.toISOString().slice(0, 10);
      for (const horario of config.horarios) {
        const baseChave = `${data}T${horario}`;
        const chave = categoria === 'FONADA' ? baseChave : `${baseChave}:AO_VIVO`;
        const agendado = new Date(`${baseChave}:00-03:00`);
        if (agendado <= agora) continue;
        const existentes = (await banco.query("SELECT arte_id FROM stories_publicacoes WHERE chave=$1 AND status <> 'CANCELADO'", [chave])).rows;
        const arte = existentes[0] ? grupo.find(a => a.id === existentes[0].arte_id) : escolherArte(grupo, contagens, anterior);
        if (!arte) continue;
        for (const rede of config.redes) {
          await banco.query(`INSERT INTO stories_publicacoes (id,chave,rede,arte_id,agendado_em) VALUES ($1,$2,$3,$4,$5)
            ON CONFLICT (chave,rede) DO UPDATE SET arte_id=EXCLUDED.arte_id, status='PENDENTE',
            preparacao_id=NULL, publicacao_id=NULL, conta_id=NULL, erro=NULL, atualizado_em=NOW()
            WHERE stories_publicacoes.status='CANCELADO'`, [randomUUID(), chave, rede, arte.id, agendado]);
        }
        anterior = arte.id;
        contagens.set(arte.id, (contagens.get(arte.id) || 0) + 1);
      }
    }
}
}

async function confirmarIncerto(banco, job, conta, solicitar = graph) {
  solicitar = graphConta(conta, solicitar);
  if (!job.preparacao_id || !conta || job.conta_id !== (job.rede === 'INSTAGRAM' ? conta.instagramId : conta.paginaId)) return false;
  if (job.rede === 'INSTAGRAM') {
    const estado = await solicitar(job.preparacao_id, conta.token, { fields: 'status_code' });
    if (estado.status_code !== 'PUBLISHED') return false;
    await banco.query("UPDATE stories_publicacoes SET status='PUBLICADO', erro=NULL, atualizado_em=NOW() WHERE id=$1", [job.id]);
    return true;
  }
  const stories = await solicitar(`${conta.paginaId}/stories`, conta.token, { fields: 'media_id,post_id', limit: '100' });
  const encontrado = stories.data?.find(s => String(s.media_id) === job.preparacao_id);
  if (!encontrado) return false;
  await banco.query("UPDATE stories_publicacoes SET status='PUBLICADO', publicacao_id=$2, erro=NULL, atualizado_em=NOW() WHERE id=$1", [job.id, encontrado.post_id]);
  return true;
}

async function processarPublicacao(banco, job, conta, solicitar = graph) {
  solicitar = graphConta(conta, solicitar);
  if (job.rede === 'FACEBOOK' && (!conta.paginaId || conta.tipo === 'INSTAGRAM')) throw new Error('Esta conexão publica somente no Instagram.');
  const contaId = job.rede === 'INSTAGRAM' ? conta.instagramId : conta.paginaId;
  if (job.conta_id && job.conta_id !== contaId) throw new Error('A conta foi alterada. Refaça a programação.');
  if (!job.preparacao_id) {
    const imagem = `${configuracaoMeta().base}/api/stories/publico/${job.publico}.jpg`;
    const id = await prepararPublicacao(job, conta, imagem, solicitar);
    if (!id) throw new Error('A Meta não retornou a identificação da arte.');
    await banco.query("UPDATE stories_publicacoes SET status='PREPARANDO', preparacao_id=$2, conta_id=$3, atualizado_em=NOW() WHERE id=$1", [job.id, id, contaId]);
    job.preparacao_id = String(id);
  }
  const preparacao = await publicarPreparacao(job, conta, solicitar);
  if (preparacao.aguardar) return;
  if (preparacao.publicado) {
    await banco.query("UPDATE stories_publicacoes SET status='PUBLICADO', erro=NULL, atualizado_em=NOW() WHERE id=$1", [job.id]);
    return;
  }
  // Checkpoint antes da ação externa. Timeout ou queda daqui em diante exige
  // confirmação pela Meta, pois repetir a chamada pode duplicar o story.
  await banco.query("UPDATE stories_publicacoes SET status='PUBLICANDO', atualizado_em=NOW() WHERE id=$1", [job.id]);
  let confirmou = false;
  try {
    const resposta = await solicitar(preparacao.caminho, conta.token, preparacao.parametros, 'POST');
    const id = resposta.id || resposta.post_id;
    if (!id) throw Object.assign(new Error('A Meta não confirmou a identificação da publicação.'), { incerto: true });
    confirmou = true;
    await banco.query("UPDATE stories_publicacoes SET status='PUBLICADO', publicacao_id=$2, erro=NULL, atualizado_em=NOW() WHERE id=$1", [job.id, String(id)]);
  } catch (erro) {
    await banco.query('UPDATE stories_publicacoes SET status=$2, erro=$3, atualizado_em=NOW() WHERE id=$1',
      [job.id, confirmou || erro.incerto ? 'INCERTO' : 'FALHOU', confirmou ? 'A Meta confirmou, mas houve falha ao salvar. Verifique a confirmação.' : erro.message]);
  }
}

async function executarCicloStories(pool, solicitar = graph, agora = new Date()) {
  const client = await pool.connect();
  let travado = false;
  try {
    travado = (await client.query('SELECT pg_try_advisory_lock($1) AS ok', [TRAVA_STORIES])).rows[0].ok;
    if (!travado) return;
    await client.query("UPDATE stories_publicacoes SET status='INCERTO', erro='O servidor reiniciou durante a publicação. Verifique a confirmação da Meta.', atualizado_em=NOW() WHERE status='PUBLICANDO'");
    const config = (await client.query('SELECT * FROM stories_config WHERE id=1')).rows[0];
    if (!config?.ativo) return;
    if (new Date(`${config.fim}T23:59:59-03:00`) < agora) {
      await client.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
      return;
    }
    const conexao = (await client.query('SELECT credenciais FROM stories_conexao WHERE id=1')).rows[0];
    let conta = decifrarOuNulo(conexao?.credenciais);
    if (!conta) {
      await client.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
      return;
    }
    const limite = new Date(agora.getTime() - 15 * 60000);
    await client.query(`UPDATE stories_publicacoes SET status='EXPIRADO', erro='O horário passou. Não houve publicação para evitar envios acumulados.', atualizado_em=NOW()
      WHERE status IN ('PENDENTE','PREPARANDO') AND agendado_em < $1`, [limite]);
    const jobs = (await client.query(`SELECT p.*, a.publico FROM stories_publicacoes p JOIN stories_artes a ON a.id=p.arte_id
      WHERE p.status IN ('PENDENTE','PREPARANDO') AND p.agendado_em <= $1 AND a.ativo AND a.removido_em IS NULL
      ORDER BY p.agendado_em, p.rede LIMIT 4`, [agora])).rows;
    if (!jobs.length) return;
    if (conta.tipo === 'INSTAGRAM') {
      try {
        const renovada = await renovarInstagram(conta);
        if (renovada !== conta) await client.query('UPDATE stories_conexao SET credenciais=$1, atualizado_em=NOW() WHERE id=1', [cifrar(renovada)]);
        conta = renovada;
      } catch {
        // Uma falha transitória de renovação não descarta um token ainda válido.
        if (!conta.expiraEm || conta.expiraEm <= agora.getTime()) {
          await client.query('UPDATE stories_config SET ativo=FALSE,versao=versao+1 WHERE id=1');
          return;
        }
      }
    }
    for (const job of jobs) {
      try { await processarPublicacao(client, job, conta, solicitar); }
      catch (erro) {
        // Erros nesta etapa acontecem antes da chamada que publica.
        await client.query("UPDATE stories_publicacoes SET status='FALHOU', erro=$2, atualizado_em=NOW() WHERE id=$1 AND status IN ('PENDENTE','PREPARANDO')", [job.id, erro.message]);
      }
    }
  } finally {
    if (travado) await client.query('SELECT pg_advisory_unlock($1)', [TRAVA_STORIES]);
    client.release();
  }
}

function iniciarAgendadorStories(pool) {
  if (process.env.NODE_ENV === 'test') return null;
  const cron = require('node-cron');
  let executando = false;
  return cron.schedule('* * * * *', async () => {
    if (executando) return;
    executando = true;
    try { await executarCicloStories(pool); }
    catch { console.error('Não foi possível verificar o agendador de stories.'); }
    finally { executando = false; }
  });
}

module.exports = { TRAVA_STORIES, falha, validarProgramacao, transacaoStories, escolherArte, planejar,
  processarPublicacao, confirmarIncerto, executarCicloStories, iniciarAgendadorStories };
