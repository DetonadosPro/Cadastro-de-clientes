import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { AvisoInline, EstadoCarregando } from '../components/Interface.jsx';
import { CampoSenha } from '../components/Acesso.jsx';
import { prepararArteStories } from '../utils/arteStories.js';
import './administracao.css';
import './stories.css';
import CampoAgendamento from '../components/StoriesCampos.jsx';

const NOMES_STATUS = { PENDENTE: 'Agendado', PREPARANDO: 'Preparando', PUBLICANDO: 'Publicando', PUBLICADO: 'Publicado', FALHOU: 'Falhou', INCERTO: 'Sem confirmação', CANCELADO: 'Cancelado', EXPIRADO: 'Horário perdido' };
const diaHoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const diaPublicacao = data => new Date(data).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: 'short' }).replace(' de ', ' ').replace('.', '');
const horaPublicacao = data => new Date(data).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const formatoData = data => `${diaPublicacao(data)} · ${horaPublicacao(data)}`;
function programacaoInicial(config) {
  const hoje = diaHoje();
  const [ano, mes] = hoje.split('-').map(Number);
  return { ...config, inicio: config.inicio || hoje, fim: config.fim || new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10) };
}

export default function Stories() {
  const [params, setParams] = useSearchParams();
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
  const [limiteLinhas, setLimiteLinhas] = useState(8);
  const [selecionadas, setSelecionadas] = useState([]);
  const [organizando, setOrganizando] = useState(false);
  const [categoria, setCategoria] = useState('FONADA');
  const [paginaArtes, setPaginaArtes] = useState(0);
  const [preview, setPreview] = useState(null);
  const ocupado = useRef(false);
  const uploadRef = useRef(null);
  const focoPreview = useRef(null);
  function abrirPreview(arte) { focoPreview.current = document.activeElement; setPreview(arte); }

  useEffect(() => {
    if (!preview) return;
    const anterior = focoPreview.current;
    const fechar = e => { if (e.key === 'Escape') setPreview(null); if (e.key === 'Tab') { e.preventDefault(); document.querySelector('.stories-preview-fechar')?.focus(); } };
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', fechar);
    return () => { document.removeEventListener('keydown', fechar); document.body.style.overflow = overflow; anterior?.focus(); };
  }, [preview]);

  function tratarErro(falha) { setErro(falha.message); }
  async function carregar(atualizarFormulario = false) {
    const painel = await api.stories.painel();
    setDados(painel);
    setSelecionadas(ids => ids.filter(id => painel.artes.some(a => a.id === id && (a.categoria || 'FONADA') === categoria)));
    if (atualizarFormulario) setFormulario(programacaoInicial(painel.config));
  }
  useEffect(() => {
    carregar(true).catch(tratarErro);
    const intervalo = setInterval(() => {
      if (document.visibilityState === 'visible' && !ocupado.current) carregar().catch(tratarErro);
    }, 60000);
    return () => clearInterval(intervalo);
  }, []);

  async function executar(caminho, metodo, corpo, mensagem, atualizarFormulario = false) {
    if (ocupado.current) return;
    ocupado.current = true; setOcupacao(caminho); setErro(''); setAviso('');
    try {
      const resposta = await api.stories.executar(caminho, metodo, corpo);
      await carregar(atualizarFormulario);
      if (caminho === '/conexao' && metodo === 'PUT') setParams({}, { replace: true });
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
          await api.stories.executar('/artes', 'POST', { id: crypto.randomUUID(), nome: arquivo.name.slice(0, 120), imagem, categoria });
          enviados++;
        } catch (falha) {
          if (falha.status !== 409 || !falha.message.includes('já está na biblioteca')) throw falha;
        }
      }
      setAviso(enviados ? `${enviados} arte(s) adicionada(s). Confira a programação antes de ativar.` : 'As artes já estavam na biblioteca.');
    } catch (falha) { tratarErro(falha); }
    finally {
      await carregar().catch(tratarErro);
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

  const artesDaArea = dados?.artes.filter(a => (a.categoria || 'FONADA') === categoria) || [];
  const paginaBiblioteca = Math.min(paginaArtes, Math.max(0, Math.ceil(artesDaArea.length / 6) - 1));
  const ativas = dados?.artes.filter(a => a.ativo) || [];
  const bytes = dados?.artes.reduce((total, a) => total + Number(a.bytes || 0), 0) || 0;
  const proxima = dados?.publicacoes.filter(p => ['PENDENTE', 'PREPARANDO'].includes(p.status) && new Date(p.agendado_em) >= new Date())
    .sort((a, b) => new Date(a.agendado_em) - new Date(b.agendado_em))[0];
  const proximas = proxima ? dados.publicacoes.filter(p => p.agendado_em === proxima.agendado_em && ['PENDENTE','PREPARANDO'].includes(p.status)).filter((p,i,todos) => todos.findIndex(outro => outro.arte_id === p.arte_id) === i) : [];
  const nomeArea = tipo => tipo === 'AO_VIVO' ? 'Ao vivo' : 'Fonadas';
  const opcoesPendentes = dados?.opcoes.filter(p => p.tipo === 'INSTAGRAM' ? p.instagramId !== dados.conta?.instagramId || acessoRecebido : p.paginaId !== dados.conta?.paginaId || acessoRecebido) || [];
  const alterado = dados && formulario && ['inicio', 'fim', 'horarios', 'redes'].some(c => JSON.stringify(formulario[c]) !== JSON.stringify(dados.config[c]));

  return <div className="admin-workspace stories-workspace">
    <header className="admin-header">
      <div><span className="admin-eyebrow">DIVULGAÇÃO</span><h1>Agendar stories</h1><p>Escolha as artes. Defina os horários. Deixe acontecer.</p></div>
    </header>
    {erro && <AvisoInline titulo="Confira os stories">{erro}</AvisoInline>}
    {aviso && <p className="stories-aviso" role="status">{aviso}</p>}
    {acessoRecebido && !dados?.conta && <p className="stories-aviso" role="status">Autorização da Meta recebida. Escolha a conta e confira a programação.</p>}
    {erroConexao && <AvisoInline titulo="Conexão não concluída">Confira a configuração da Meta e tente conectar novamente.</AvisoInline>}
    {!dados || !formulario ? <><EstadoCarregando rotulo="Abrindo o agendador…" /><button className="btn secundario" onClick={() => carregar(true).catch(tratarErro)}>Tentar novamente</button></> : <>
      <section className={`stories-resumo ${dados.config.ativo ? 'ativo' : ''}`} aria-label="Situação do agendador">
        <div className="stories-situacao"><i aria-hidden="true" /><strong>{dados.config.ativo ? 'Ativada' : 'Pausada'}</strong><span>{dados.config.ativo ? 'Publicação automática' : 'Publicação automática pausada'}</span></div>
        <div className="stories-resumo-proxima">{proxima ? <><span>{dados.config.ativo ? `Próximo horário · ${proximas.length} arte(s)` : 'Próximo horário salvo'}</span><strong>{formatoData(proxima.agendado_em)}</strong></> : <span>{ativas.length ? 'Defina os horários para começar' : 'Adicione sua primeira arte'}</span>}</div>
        {dados.config.ativo && <button className="btn secundario" disabled={bloqueado} onClick={() => executar('/pausar', 'POST', {}, 'Novos envios pausados.', true)}>Pausar publicações</button>}
      </section>
          <details className="stories-contas" open={!dados.conta || opcoesPendentes.length > 0}>
            <summary><span className="stories-conta-icone" aria-hidden="true">◎</span><span><strong>{dados.conta ? (dados.conta.instagramNome ? `@${dados.conta.instagramNome}` : dados.conta.paginaNome) : 'Conectar uma conta'}</strong><small>{dados.conta ? 'Conta conectada' : 'Prepare o destino dos seus stories'}</small></span><span className="stories-conta-editar">{dados.conta ? 'Gerenciar conexão' : 'Configurar'} <b aria-hidden="true">⌄</b></span></summary><div className="stories-contas-conteudo">
            {dados.conta ? <><strong>{dados.conta.tipo === 'INSTAGRAM' ? `@${dados.conta.instagramNome}` : dados.conta.paginaNome}</strong><p>{dados.conta.tipo === 'INSTAGRAM' ? 'Instagram conectado diretamente. Não precisa de Página do Facebook.' : dados.conta.instagramId ? `Instagram @${dados.conta.instagramNome}` : 'Instagram empresarial ainda não conectado a esta Página.'}</p></> : <p>Conecte diretamente seu Instagram empresarial. Para publicar no Facebook, é necessária uma Página.</p>}
            <p className="admin-muted">Stories de perfis pessoais do Facebook não podem ser publicados por esta integração.</p>
            <div className="stories-acoes"><button className="btn secundario" disabled={bloqueado || !dados.aplicativoConfigurado} onClick={conectar}>{dados.tipoAplicativo === 'INSTAGRAM' ? (dados.conta ? 'Reconectar com Instagram' : 'Conectar com Instagram') : (dados.conta ? 'Reconectar com Facebook' : 'Conectar com Facebook')}</button>
              {dados.conta && <button className="stories-remover" disabled={bloqueado} onClick={() => { if (confirm('Desconectar as redes e pausar as publicações?')) executar('/conexao', 'DELETE', undefined, 'Contas desconectadas e publicação pausada.', true); }}>Desconectar</button>}
            </div>
            {!!opcoesPendentes.length && <div className="campo stories-escolha-pagina"><label htmlFor="stories-pagina">{dados.tipoAplicativo === 'INSTAGRAM' ? 'Instagram autorizado' : 'Página autorizada'}</label><select id="stories-pagina" value={pagina} onChange={e => setPagina(e.target.value)}><option value="">Escolha {dados.tipoAplicativo === 'INSTAGRAM' ? 'o Instagram' : 'a Página'}</option>{opcoesPendentes.map(p => <option value={p.tipo === 'INSTAGRAM' ? p.instagramId : p.paginaId} key={p.tipo === 'INSTAGRAM' ? p.instagramId : p.paginaId}>{p.tipo === 'INSTAGRAM' ? `@${p.instagramNome}` : `${p.paginaNome}${p.instagramId ? ` · @${p.instagramNome}` : ''}`}</option>)}</select><button className="btn secundario" disabled={bloqueado || !pagina} onClick={() => executar('/conexao', 'PUT', dados.tipoAplicativo === 'INSTAGRAM' ? { instagramId: pagina } : { paginaId: pagina }, 'Conta selecionada. Confira a programação antes de ativar.', true)}>{dados.tipoAplicativo === 'INSTAGRAM' ? 'Usar este Instagram' : 'Usar esta Página'}</button></div>}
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
          </div></details>
      <div className="stories-layout">
        <section className="admin-card stories-biblioteca">
          <div className="stories-secao-topo"><div><h2 aria-label="Artes da biblioteca">Artes da biblioteca <span className="stories-contagem">{dados.artes.length}</span></h2><p>{ativas.length ? `${ativas.length} na rotação · alternadas automaticamente` : 'Suas imagens, prontas para entrar em cena.'}</p></div>
            <label className={`btn stories-upload ${bloqueado ? 'desabilitado' : ''}`}><span aria-hidden="true">＋</span> Adicionar artes<input ref={uploadRef} type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Adicionar artes" disabled={bloqueado} onChange={enviarArtes} /></label>
          </div>
          {ocupacao.startsWith('Enviando') && <p role="status">{ocupacao}</p>}
          <div className="stories-abas" role="tablist" aria-label="Áreas de artes">{[['FONADA','Fonadas'],['AO_VIVO','Ao vivo']].map(([id, nome]) => <button key={id} role="tab" aria-selected={categoria === id} onClick={() => { setCategoria(id); setPaginaArtes(0); setSelecionadas([]); }}>{nome} · {dados.artes.filter(a => (a.categoria || 'FONADA') === id).length}</button>)}</div>
          {organizando && !!artesDaArea.length && <div className="stories-selecao"><label><input type="checkbox" disabled={bloqueado} checked={artesDaArea.every(a => selecionadas.includes(a.id))} onChange={e => setSelecionadas(e.target.checked ? artesDaArea.map(a => a.id) : [])} />Todas de {categoria === 'FONADA' ? 'Fonadas' : 'Ao vivo'}</label><span>{selecionadas.length} selecionada(s)</span><button className="btn secundario" disabled={bloqueado || !selecionadas.length} onClick={async () => { if (!confirm(`Remover ${selecionadas.length} arte(s) da biblioteca e dos próximos agendamentos? O histórico será mantido.`)) return; const r = await executar('/artes/remover', 'POST', { ids: selecionadas }, 'Artes removidas.', true); if (r) setSelecionadas([]); }}>Remover selecionadas</button></div>}
          {!artesDaArea.length ? <div className="stories-vazio"><span className="stories-vazio-icone" aria-hidden="true">▧</span><strong>Sua próxima história começa aqui</strong><p>Adicione suas artes. A gente cuida da rotação.</p><small>JPG, PNG ou WebP</small></div> : <div className="stories-grade">{artesDaArea.slice(paginaBiblioteca * 6, paginaBiblioteca * 6 + 6).map(arte => <article className={`stories-arte ${!arte.ativo ? 'inativa' : ''}`} key={arte.id}>
            {organizando && <label className="stories-marcar-arte"><input type="checkbox" aria-label={`Selecionar ${arte.nome}`} disabled={bloqueado} checked={selecionadas.includes(arte.id)} onChange={e => setSelecionadas(ids => e.target.checked ? [...ids, arte.id] : ids.filter(id => id !== arte.id))} />Selecionar</label>}
            <button type="button" className="stories-arte-preview" aria-label={`Ampliar ${arte.nome}`} onClick={() => abrirPreview(arte)}><img src={arte.url} alt={arte.nome} loading="lazy" /><span className="stories-arte-ampliar" aria-hidden="true">↗</span></button>
            <strong title={arte.nome}>{arte.nome}</strong>
            <label><input type="checkbox" checked={arte.ativo} disabled={bloqueado} onChange={e => executar(`/artes/${arte.id}`, 'PUT', { ativo: e.target.checked }, 'Biblioteca e programação atualizadas.')} /><span>{arte.ativo ? 'Na rotação' : 'Pausada'}</span></label>
            {organizando && <select aria-label={`Área de ${arte.nome}`} value={arte.categoria || 'FONADA'} disabled={bloqueado} onChange={e => executar(`/artes/${arte.id}`, 'PUT', { ativo: arte.ativo, categoria: e.target.value }, 'Arte movida. Programação atualizada.')}><option value="FONADA">Fonadas</option><option value="AO_VIVO">Ao vivo</option></select>}
            {organizando && <button className="stories-remover" disabled={bloqueado} onClick={() => { if (confirm('Remover esta arte da biblioteca e dos próximos agendamentos? O histórico será mantido.')) executar(`/artes/${arte.id}`, 'DELETE', undefined, 'Arte removida.'); }}>Remover arte</button>}
          </article>)}</div>}
          <footer className="stories-biblioteca-rodape">{artesDaArea.length > 6 && <div className="stories-paginas"><button type="button" aria-label="Artes anteriores" disabled={!paginaBiblioteca} onClick={() => setPaginaArtes(paginaBiblioteca - 1)}>‹</button><span>{paginaBiblioteca + 1} / {Math.ceil(artesDaArea.length / 6)}</span><button type="button" aria-label="Próximas artes" disabled={(paginaBiblioteca + 1) * 6 >= artesDaArea.length} onClick={() => setPaginaArtes(paginaBiblioteca + 1)}>›</button></div>}<span>{(bytes / 1048576).toFixed(1)} de {(dados.limiteBibliotecaBytes || 20 * 1048576) / 1048576} MB</span>{!!dados.artes.length && <button type="button" className="stories-remover" aria-pressed={organizando} onClick={() => { setOrganizando(!organizando); setSelecionadas([]); }}>{organizando ? 'Concluir organização' : 'Organizar artes'}</button>}</footer>
        </section>
        <aside className="stories-lateral">
          <form className="admin-card stories-programacao" onSubmit={salvarProgramacao}>
            <div className="stories-programacao-titulo"><span className="stories-secao-numero" aria-hidden="true">◷</span><div><h2>Programação</h2><p>Seu ritmo, todos os dias.</p></div></div>
            {conflito && <AvisoInline titulo="A programação mudou em outra tela"><p>Carregar a versão atual substitui os ajustes deste formulário.</p><button type="button" className="btn secundario" onClick={() => carregar(true).then(() => setConflito(false)).catch(tratarErro)}>Carregar programação atual</button></AvisoInline>}
            <div className="stories-periodo"><label><span>Início</span><CampoAgendamento tipo="date" rotulo="Início" disabled={bloqueado} value={formulario.inicio} onChange={e => alterar('inicio', e.target.value)} /></label><label><span>Até</span><CampoAgendamento tipo="date" rotulo="Até" disabled={bloqueado} min={formulario.inicio} value={formulario.fim} onChange={e => alterar('fim', e.target.value)} /></label></div>
            <fieldset className="stories-redes"><legend>Publicar em</legend>{(dados.conta?.tipo === 'INSTAGRAM' ? ['INSTAGRAM'] : ['INSTAGRAM', 'FACEBOOK']).map(rede => <label className="stories-checkbox" key={rede}><input type="checkbox" disabled={bloqueado || rede === 'FACEBOOK' && dados.conta?.tipo === 'INSTAGRAM'} checked={formulario.redes.includes(rede)} onChange={e => alterar('redes', e.target.checked ? [...formulario.redes, rede] : formulario.redes.filter(r => r !== rede))} />{rede === 'INSTAGRAM' ? 'Instagram' : 'Facebook · Página'}</label>)}</fieldset>
            <fieldset><legend>Horários de Brasília</legend><div className={`stories-horarios ${formulario.horarios.length > 6 ? 'muitos' : ''}`}>{formulario.horarios.map((horario, i) => <div className="stories-horario-item" key={i}><CampoAgendamento tipo="time" rotulo={`Horário ${i + 1}`} disabled={bloqueado} value={horario} onChange={e => alterar('horarios', formulario.horarios.map((h, j) => j === i ? e.target.value : h))} /><button className="stories-excluir-horario" type="button" disabled={bloqueado} aria-label={`Remover horário ${i + 1}`} onClick={() => alterar('horarios', formulario.horarios.filter((_, j) => j !== i))}>×</button></div>)}</div><button className="stories-remover" type="button" disabled={formulario.horarios.length >= 12} onClick={() => alterar('horarios', [...formulario.horarios, ''])}>+ Adicionar horário</button></fieldset>
            <p className="stories-nota">Uma arte por horário · horário de Brasília</p>
            <div className="stories-acoes stories-salvar"><button className="btn secundario" disabled={bloqueado}>{dados.config.ativo ? 'Salvar alterações' : 'Salvar e manter pausado'}</button>{!dados.config.ativo && <button className="btn" value="ativar" disabled={bloqueado || !dados.conta || !dados.artes.some(a => a.ativo)}>Ativar publicações</button>}</div>
            {alterado && <small className="stories-nao-salvo" role="status">Você tem alterações para salvar.</small>}
          </form>
          {!!proximas.length && <div className="stories-proximo-par"><div className="stories-proximo-par-titulo"><span>{dados.config.ativo ? 'Próxima publicação' : 'Próximo horário salvo'}</span><strong>{formatoData(proxima.agendado_em)}</strong></div>{proximas.map(p => { const arte = dados.artes.find(a => a.id === p.arte_id); return arte && <div className="stories-proxima-arte" key={p.id}><button className="stories-miniatura" aria-label={`Ampliar próxima arte de ${nomeArea(p.categoria)}`} onClick={() => abrirPreview(arte)}><img src={arte.url} alt={`Próxima arte de ${nomeArea(p.categoria)}`} /></button><div><strong>{nomeArea(p.categoria)}</strong><small>{arte.nome}</small></div></div>; })}</div>}

        </aside>
      </div>
      <details className="admin-card stories-fila"><summary><span>Publicações</span><small>Próximos horários e histórico</small><b aria-hidden="true">⌄</b></summary><div className="stories-fila-conteudo">
        <div className="stories-secao-topo"><button className="btn secundario" disabled={bloqueado} onClick={() => carregar().catch(tratarErro)}>Atualizar</button></div>
        <div className="stories-abas" role="tablist" aria-label="Publicações de stories"><button role="tab" aria-selected={!historico} onClick={() => { setHistorico(false); setLimiteLinhas(8); }}>Próximos horários</button><button role="tab" aria-selected={historico} onClick={() => { setHistorico(true); setLimiteLinhas(8); }}>Histórico</button></div>
        {!publicacoes.length ? <p className="stories-vazio">{historico ? 'As tentativas de publicação aparecerão aqui.' : 'Salve a programação para ver os próximos horários.'}</p> : <><div className="stories-tabela"><table><thead><tr><th>Horário</th><th>Arte</th><th>Rede</th><th>Situação</th></tr></thead><tbody>{publicacoes.slice(0, limiteLinhas).map(p => <tr key={p.id}>
          <td><time className="stories-data-publicacao" dateTime={p.agendado_em}><span>{diaPublicacao(p.agendado_em)}</span><strong>{horaPublicacao(p.agendado_em)}</strong></time></td><td><span className="stories-area-publicacao">{nomeArea(p.categoria)}</span>{p.arte_nome}</td><td>{p.rede === 'INSTAGRAM' ? 'Instagram' : 'Facebook'}</td><td><span className={`stories-status ${p.status}`}>{NOMES_STATUS[p.status]}</span>{p.erro && <small>{p.erro}</small>}
            {p.status === 'INCERTO' && <button className="stories-remover" disabled={bloqueado} onClick={async () => { const resultado = await executar(`/publicacoes/${p.id}/verificar`, 'POST', {}, ''); if (resultado) setAviso(resultado.confirmado ? 'Publicação confirmada pela Meta.' : 'A Meta ainda não confirmou. Confira os stories na própria rede.'); }}>Verificar confirmação</button>}
            {p.status === 'FALHOU' && <button className="stories-remover" disabled={bloqueado} onClick={() => { if (confirm('Tentar publicar esta arte novamente agora?')) executar(`/publicacoes/${p.id}/repetir`, 'POST', {}, 'Nova tentativa agendada para o próximo minuto.'); }}>Tentar novamente</button>}
          </td></tr>)}</tbody></table></div>{publicacoes.length > limiteLinhas && <button className="btn secundario" onClick={() => setLimiteLinhas(limiteLinhas + 25)}>Ver mais horários</button>}</>}
      </div></details>
    </>}
    {preview && <div className="stories-preview-fundo" onClick={() => setPreview(null)}><section className="stories-preview-dialog" role="dialog" aria-modal="true" aria-label="Prévia da arte" onClick={e => e.stopPropagation()}><button autoFocus className="stories-preview-fechar" aria-label="Fechar prévia" onClick={() => setPreview(null)}>×</button><img src={preview.url} alt={preview.nome} /><p>{preview.nome}</p></section></div>}
  </div>;
}
