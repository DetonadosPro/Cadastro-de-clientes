import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { AvisoInline, EstadoCarregando } from '../components/Interface.jsx';
import { CampoSenha } from '../components/Acesso.jsx';
import { prepararArteStories } from '../utils/arteStories.js';
import './administracao.css';
import './stories.css';

const NOMES_STATUS = { PENDENTE: 'Agendado', PREPARANDO: 'Preparando', PUBLICANDO: 'Publicando', PUBLICADO: 'Publicado', FALHOU: 'Falhou', INCERTO: 'Sem confirmação', CANCELADO: 'Cancelado', EXPIRADO: 'Horário perdido' };
const diaHoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const formatoData = data => new Date(data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function programacaoInicial(config) {
  const hoje = diaHoje();
  const [ano, mes] = hoje.split('-').map(Number);
  return { ...config, inicio: config.inicio || hoje, fim: config.fim || new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10) };
}

export default function Stories() {
  const [params] = useSearchParams();
  const [senha, setSenha] = useState('');
  const [sessao, setSessao] = useState('');
  const [dados, setDados] = useState(null);
  const [formulario, setFormulario] = useState(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupacao, setOcupacao] = useState('');
  const [pagina, setPagina] = useState('');
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [tipoApp, setTipoApp] = useState('INSTAGRAM');
  const [conflito, setConflito] = useState(false);
  const [historico, setHistorico] = useState(false);
  const [limiteLinhas, setLimiteLinhas] = useState(25);
  const ocupado = useRef(false);
  const uploadRef = useRef(null);

  function encerrar() { setSessao(''); setDados(null); setFormulario(null); setSenha(''); setAppSecret(''); setConflito(false); }
  function tratarErro(falha) {
    if (falha.sessaoExpirada) encerrar();
    setErro(falha.message);
  }
  async function carregar(token, atualizarFormulario = false) {
    const painel = await api.stories.painel(token);
    setDados(painel);
    if (atualizarFormulario) setFormulario(programacaoInicial(painel.config));
  }
  useEffect(() => {
    if (!sessao) return;
    carregar(sessao, true).catch(tratarErro);
    const intervalo = setInterval(() => {
      if (document.visibilityState === 'visible' && !ocupado.current) carregar(sessao).catch(tratarErro);
    }, 60000);
    return () => clearInterval(intervalo);
  }, [sessao]);

  async function liberar(evento) {
    evento.preventDefault();
    if (ocupado.current) return;
    ocupado.current = true; setOcupacao('senha'); setErro('');
    try { setSessao((await api.stories.abrir(senha)).sessao); }
    catch (falha) { tratarErro(falha); }
    finally { setSenha(''); setOcupacao(''); ocupado.current = false; }
  }
  async function executar(caminho, metodo, corpo, mensagem, atualizarFormulario = false) {
    if (ocupado.current) return;
    ocupado.current = true; setOcupacao(caminho); setErro(''); setAviso('');
    try {
      const resposta = await api.stories.executar(sessao, caminho, metodo, corpo);
      await carregar(sessao, atualizarFormulario);
      setAviso(mensagem);
      if (atualizarFormulario) setConflito(false);
      return resposta;
    } catch (falha) { if (caminho === '/programacao' && falha.status === 409) setConflito(true); tratarErro(falha); }
    finally { setOcupacao(''); ocupado.current = false; }
  }
  async function conectar() {
    const resposta = await executar('/conectar', 'POST', {}, '');
    if (resposta?.url) window.location.assign(resposta.url);
  }
  async function enviarArtes(evento) {
    const arquivos = [...evento.target.files];
    if (!arquivos.length || ocupado.current) return;
    ocupado.current = true; setErro(''); setAviso('');
    let enviados = 0;
    try {
      for (const [indice, arquivo] of arquivos.entries()) {
        setOcupacao(`Enviando ${indice + 1} de ${arquivos.length}…`);
        const imagem = await prepararArteStories(arquivo);
        try {
          await api.stories.executar(sessao, '/artes', 'POST', { id: crypto.randomUUID(), nome: arquivo.name.slice(0, 120), imagem });
          enviados++;
        } catch (falha) {
          if (falha.status !== 409 || !falha.message.includes('já está na biblioteca')) throw falha;
        }
      }
      setAviso(enviados ? `${enviados} arte(s) adicionada(s). Confira a programação antes de ativar.` : 'As artes já estavam na biblioteca.');
    } catch (falha) { tratarErro(falha); }
    finally {
      await carregar(sessao).catch(tratarErro);
      setOcupacao(''); ocupado.current = false;
      if (uploadRef.current) uploadRef.current.value = '';
    }
  }
  async function salvarProgramacao(evento) {
    evento.preventDefault();
    const ativar = evento.nativeEvent.submitter?.value === 'ativar' || dados.config.ativo;
    await executar('/programacao', 'PUT', { ...formulario, ativo: ativar }, ativar ? 'Publicação automática ativada nos horários escolhidos.' : 'Programação salva. As publicações estão pausadas.', true);
  }
  function alterar(campo, valor) { setFormulario(atual => ({ ...atual, [campo]: valor })); }
  const bloqueado = Boolean(ocupacao);
  const acessoRecebido = params.get('conexao') === 'autorizada';
  const erroConexao = params.get('conexao') === 'erro';
  const publicacoes = dados?.publicacoes.filter(p => historico ? new Date(p.agendado_em) < new Date() || ['FALHOU', 'INCERTO'].includes(p.status) : new Date(p.agendado_em) >= new Date() && p.status !== 'CANCELADO')
    .sort((a, b) => historico ? new Date(b.agendado_em) - new Date(a.agendado_em) : new Date(a.agendado_em) - new Date(b.agendado_em)) || [];

  return <div className="admin-workspace stories-workspace">
    <header className="admin-header">
      <div><h1>Stories do Pombo-Correio</h1><p>Suas artes publicadas automaticamente no Instagram ou nos stories de uma Página do Facebook.</p></div>
      {sessao && <button className="btn secundario" disabled={bloqueado} onClick={encerrar}>Encerrar acesso</button>}
    </header>
    {erro && <AvisoInline titulo="Confira os stories">{erro}</AvisoInline>}
    {aviso && <p className="stories-aviso" role="status">{aviso}</p>}
    {!sessao ? <section className="admin-card stories-acesso">
      <h2>Acesso com senha mestra</h2>
      <p>{acessoRecebido ? 'Autorização da Meta recebida. Entre para escolher a conta e conferir as redes.' : erroConexao ? 'A autorização da Meta não foi concluída. Entre para conferir a configuração e tentar novamente.' : 'Gerencie as artes, as contas conectadas e os horários de publicação.'}</p>
      <form className="acesso-form" onSubmit={liberar}>
        <CampoSenha id="stories-senha-mestra" label="Senha mestra" value={senha} onChange={evento => setSenha(evento.target.value)} disabled={bloqueado} autoComplete="off" autoFocus />
        <button className="btn" disabled={bloqueado || !senha}>{bloqueado ? 'Verificando…' : 'Liberar acesso'}</button>
      </form>
    </section> : !dados || !formulario ? <><EstadoCarregando rotulo="Abrindo o agendador…" /><button className="btn secundario" onClick={() => carregar(sessao, true).catch(tratarErro)}>Tentar novamente</button></> : <>
      <section className={`stories-resumo ${dados.config.ativo ? 'ativo' : ''}`} aria-label="Situação do agendador">
        <div><span>Publicação automática</span><strong>{dados.config.ativo ? 'Ativada' : 'Pausada'}</strong><small>{dados.config.ativo ? `Até ${dados.config.fim.split('-').reverse().join('/')} · horário de Brasília` : 'Ative depois de conferir as artes, as contas e os horários.'}</small></div>
        <div><span>Biblioteca</span><strong>{dados.artes.filter(a => a.ativo).length} artes ativas</strong><small>{(dados.artes.reduce((total, a) => total + Number(a.bytes || 0), 0) / 1048576).toFixed(1)} MB de 12 MB · até 1 MB por arte</small></div>
        {dados.config.ativo && <button className="btn secundario" disabled={bloqueado} onClick={() => executar('/pausar', 'POST', {}, 'Novos envios pausados.', true)}>Pausar publicações</button>}
      </section>
      <div className="stories-layout">
        <section className="admin-card stories-biblioteca">
          <div className="stories-secao-topo"><div><h2>Artes da biblioteca</h2><p>JPG, PNG ou WebP. Ajustamos para o formato de story, preservando a arte inteira.</p></div>
            <label className={`btn stories-upload ${bloqueado ? 'desabilitado' : ''}`}>Adicionar artes<input ref={uploadRef} type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Adicionar artes" disabled={bloqueado} onChange={enviarArtes} /></label>
          </div>
          {ocupacao.startsWith('Enviando') && <p role="status">{ocupacao}</p>}
          {!dados.artes.length ? <div className="stories-vazio"><strong>Adicione as primeiras artes</strong><p>O agendador alterna as imagens e evita repetir uma arte antes de usar as outras disponíveis.</p></div> : <div className="stories-grade">{dados.artes.map(arte => <article className={`stories-arte ${!arte.ativo ? 'inativa' : ''}`} key={arte.id}>
            <img src={arte.url} alt={arte.nome} loading="lazy" />
            <strong title={arte.nome}>{arte.nome}</strong>
            <label><input type="checkbox" checked={arte.ativo} disabled={bloqueado} onChange={e => executar(`/artes/${arte.id}`, 'PUT', { ativo: e.target.checked }, 'Biblioteca e programação atualizadas.')} />Usar na programação</label>
            <button className="stories-remover" disabled={bloqueado} onClick={() => { if (confirm('Remover esta arte da biblioteca e dos próximos agendamentos? O histórico será mantido.')) executar(`/artes/${arte.id}`, 'DELETE', undefined, 'Arte removida.'); }}>Remover arte</button>
          </article>)}</div>}
        </section>
        <aside className="stories-lateral">
          <section className="admin-card stories-contas">
            <h2>Contas conectadas</h2>
            {dados.conta ? <><strong>{dados.conta.tipo === 'INSTAGRAM' ? `@${dados.conta.instagramNome}` : dados.conta.paginaNome}</strong><p>{dados.conta.tipo === 'INSTAGRAM' ? 'Instagram conectado diretamente. Não precisa de Página do Facebook.' : dados.conta.instagramId ? `Instagram @${dados.conta.instagramNome}` : 'Instagram empresarial ainda não conectado a esta Página.'}</p></> : <p>Conecte diretamente seu Instagram empresarial. Para publicar no Facebook, é necessária uma Página.</p>}
            <p className="admin-muted">Stories de perfis pessoais do Facebook não podem ser publicados por esta integração.</p>
            <div className="stories-acoes"><button className="btn secundario" disabled={bloqueado || !dados.aplicativoConfigurado} onClick={conectar}>{dados.tipoAplicativo === 'INSTAGRAM' ? (dados.conta ? 'Reconectar com Instagram' : 'Conectar com Instagram') : (dados.conta ? 'Reconectar com Facebook' : 'Conectar com Facebook')}</button>
              {dados.conta && <button className="stories-remover" disabled={bloqueado} onClick={() => { if (confirm('Desconectar as redes e pausar as publicações?')) executar('/conexao', 'DELETE', undefined, 'Contas desconectadas e publicação pausada.', true); }}>Desconectar</button>}
            </div>
            {!!dados.opcoes.length && <div className="campo stories-escolha-pagina"><label htmlFor="stories-pagina">{dados.tipoAplicativo === 'INSTAGRAM' ? 'Instagram autorizado' : 'Página autorizada'}</label><select id="stories-pagina" value={pagina} onChange={e => setPagina(e.target.value)}><option value="">Escolha {dados.tipoAplicativo === 'INSTAGRAM' ? 'o Instagram' : 'a Página'}</option>{dados.opcoes.map(p => <option value={p.tipo === 'INSTAGRAM' ? p.instagramId : p.paginaId} key={p.tipo === 'INSTAGRAM' ? p.instagramId : p.paginaId}>{p.tipo === 'INSTAGRAM' ? `@${p.instagramNome}` : `${p.paginaNome}${p.instagramId ? ` · @${p.instagramNome}` : ''}`}</option>)}</select><button className="btn secundario" disabled={bloqueado || !pagina} onClick={() => executar('/conexao', 'PUT', dados.tipoAplicativo === 'INSTAGRAM' ? { instagramId: pagina } : { paginaId: pagina }, 'Conta selecionada. Confira a programação antes de ativar.', true)}>{dados.tipoAplicativo === 'INSTAGRAM' ? 'Usar este Instagram' : 'Usar esta Página'}</button></div>}
            <details className="stories-preparar" open={!dados.aplicativoConfigurado}>
              <summary>{dados.aplicativoConfigurado ? 'Configuração do aplicativo Meta' : 'Preparar conexão com a Meta'}</summary>
              <p>Cadastre um aplicativo na Meta para autorizar a publicação nas suas contas. As credenciais ficam protegidas no servidor.</p>
              <a href="https://business.facebook.com/business/loginpage/?next=https%3A%2F%2Fdevelopers.facebook.com%2Fapps%2F" target="_blank" rel="noopener noreferrer">Abrir aplicativos da Meta ↗</a>
              <label>URL de retorno para cadastrar na Meta<input readOnly value={dados.callback} onFocus={e => e.target.select()} /></label>
              <p>Para conexão direta, use o ID e a chave de <strong>Instagram → Configuração da API com login do Instagram</strong>. Eles são diferentes das credenciais gerais do aplicativo.</p>
              <form onSubmit={async e => { e.preventDefault(); const resposta = await executar('/aplicativo', 'POST', { appId, appSecret, tipo: tipoApp }, `Aplicativo preparado. Agora conecte com ${tipoApp === 'INSTAGRAM' ? 'Instagram' : 'Facebook'}.`, true); if (resposta) { setAppSecret(''); setAppId(''); setPagina(''); } }}>
                <label>Tipo de conexão<select value={tipoApp} onChange={e => { setTipoApp(e.target.value); setAppId(''); setAppSecret(''); }}><option value="INSTAGRAM">Instagram direto · sem Página</option><option value="FACEBOOK">Facebook · Página e Instagram vinculado</option></select></label>
                <label>ID do aplicativo<input required inputMode="numeric" value={appId} autoComplete="off" onChange={e => setAppId(e.target.value)} /></label>
                <CampoSenha id="stories-app-secret" label="Chave secreta do aplicativo" value={appSecret} onChange={e => setAppSecret(e.target.value)} autoComplete="new-password" />
                <button className="btn secundario" disabled={bloqueado || !appId || !appSecret}>Salvar aplicativo</button>
              </form>
            </details>
          </section>
          <form className="admin-card stories-programacao" onSubmit={salvarProgramacao}>
            <h2>Programação</h2>
            {conflito && <AvisoInline titulo="A programação mudou em outra tela"><p>Carregar a versão atual substitui os ajustes deste formulário.</p><button type="button" className="btn secundario" onClick={() => carregar(sessao, true).then(() => setConflito(false)).catch(tratarErro)}>Carregar programação atual</button></AvisoInline>}
            <div className="stories-periodo"><label>Início<input type="date" disabled={bloqueado} required value={formulario.inicio} onChange={e => alterar('inicio', e.target.value)} /></label><label>Até<input type="date" disabled={bloqueado} required min={formulario.inicio} value={formulario.fim} onChange={e => alterar('fim', e.target.value)} /></label></div>
            <fieldset><legend>Publicar em</legend>{['INSTAGRAM', 'FACEBOOK'].map(rede => <label className="stories-checkbox" key={rede}><input type="checkbox" disabled={bloqueado || rede === 'FACEBOOK' && dados.conta?.tipo === 'INSTAGRAM'} checked={formulario.redes.includes(rede)} onChange={e => alterar('redes', e.target.checked ? [...formulario.redes, rede] : formulario.redes.filter(r => r !== rede))} />{rede === 'INSTAGRAM' ? 'Instagram' : 'Facebook · Página'}</label>)}</fieldset>
            <fieldset><legend>Horários de Brasília</legend><div className="stories-horarios">{formulario.horarios.map((horario, i) => <div key={i}><input type="time" disabled={bloqueado} required aria-label={`Horário ${i + 1}`} value={horario} onChange={e => alterar('horarios', formulario.horarios.map((h, j) => j === i ? e.target.value : h))} /><button type="button" disabled={bloqueado} aria-label={`Remover horário ${i + 1}`} onClick={() => alterar('horarios', formulario.horarios.filter((_, j) => j !== i))}>×</button></div>)}</div><button className="stories-remover" type="button" disabled={formulario.horarios.length >= 12} onClick={() => alterar('horarios', [...formulario.horarios, ''])}>+ Adicionar horário</button></fieldset>
            <p className="admin-muted">Uma arte por horário, compartilhada nas redes escolhidas. O sorteio fica salvo e a programação termina no dia indicado.</p>
            <div className="stories-acoes"><button className="btn secundario" disabled={bloqueado}>{dados.config.ativo ? 'Salvar alterações' : 'Salvar e manter pausado'}</button>{!dados.config.ativo && <button className="btn" value="ativar" disabled={bloqueado || !dados.conta || !dados.artes.some(a => a.ativo)}>Ativar publicações</button>}</div>
          </form>
        </aside>
      </div>
      <section className="admin-card stories-fila">
        <div className="stories-secao-topo"><h2>Publicações</h2><button className="btn secundario" disabled={bloqueado} onClick={() => carregar(sessao).catch(tratarErro)}>Atualizar</button></div>
        <div className="stories-abas" role="tablist" aria-label="Publicações de stories"><button role="tab" aria-selected={!historico} onClick={() => { setHistorico(false); setLimiteLinhas(25); }}>Próximos horários</button><button role="tab" aria-selected={historico} onClick={() => { setHistorico(true); setLimiteLinhas(25); }}>Histórico</button></div>
        {!publicacoes.length ? <p className="stories-vazio">{historico ? 'As tentativas de publicação aparecerão aqui.' : 'Salve a programação para ver os próximos horários.'}</p> : <><div className="stories-tabela"><table><thead><tr><th>Horário</th><th>Arte</th><th>Rede</th><th>Situação</th></tr></thead><tbody>{publicacoes.slice(0, limiteLinhas).map(p => <tr key={p.id}>
          <td>{formatoData(p.agendado_em)}</td><td>{p.arte_nome}</td><td>{p.rede === 'INSTAGRAM' ? 'Instagram' : 'Facebook'}</td><td><span className={`stories-status ${p.status}`}>{NOMES_STATUS[p.status]}</span>{p.erro && <small>{p.erro}</small>}
            {p.status === 'INCERTO' && <button className="stories-remover" disabled={bloqueado} onClick={async () => { const resultado = await executar(`/publicacoes/${p.id}/verificar`, 'POST', {}, ''); if (resultado) setAviso(resultado.confirmado ? 'Publicação confirmada pela Meta.' : 'A Meta ainda não confirmou. Confira os stories na própria rede.'); }}>Verificar confirmação</button>}
            {p.status === 'FALHOU' && <button className="stories-remover" disabled={bloqueado} onClick={() => { if (confirm('Tentar publicar esta arte novamente agora?')) executar(`/publicacoes/${p.id}/repetir`, 'POST', {}, 'Nova tentativa agendada para o próximo minuto.'); }}>Tentar novamente</button>}
          </td></tr>)}</tbody></table></div>{publicacoes.length > limiteLinhas && <button className="btn secundario" onClick={() => setLimiteLinhas(limiteLinhas + 25)}>Ver mais horários</button>}</>}
      </section>
    </>}
  </div>;
}
