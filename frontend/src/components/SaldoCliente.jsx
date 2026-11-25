import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Dialogo, AvisoInline } from './Interface.jsx';
import { formatarValorMonetario, valorMonetarioParaNumero } from '../mascaras.js';
import '../creditos-fonada.css';

export const reaisSaldo = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export default function SaldoCliente({ cliente, carteira, onAtualizar }) {
  const navigate = useNavigate();
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState('');
  const [cancelando, setCancelando] = useState(null);
  const [motivo, setMotivo] = useState('');
  const cancelamento = useRef(null);
  const cancelamentosPendentes = useRef(new Map());
  const [forma, setForma] = useState('PIX');
  const [salvando, setSalvando] = useState(false);
  const [incerto, setIncerto] = useState(false);
  const [erro, setErro] = useState('');
  const operacao = useRef(null);
  const envio = useRef(false);
  const indisponivel = Boolean(cliente.bloqueado || cliente.excluido_em);
  async function salvar(e) {
    e.preventDefault();
    if (envio.current) return;
    envio.current = true; setSalvando(true); setErro('');
    try {
      const resultado = await api.clientes.depositarSaldo(cliente.id, { valor: valorMonetarioParaNumero(valor), forma, operacao: operacao.current });
      onAtualizar(resultado); setAberto(false); setIncerto(false); operacao.current = null;
    } catch (err) { setErro(err.message); setIncerto(!err.status || err.status >= 500); }
    finally { envio.current = false; setSalvando(false); }
  }
  async function cancelar(e) {
    e.preventDefault();
    if (envio.current) return;
    envio.current = true; setSalvando(true); setErro('');
    try {
      const resultado = await api.clientes.cancelarSaldo(cliente.id, cancelando.id, { valor: valorMonetarioParaNumero(valor), motivo, operacao: cancelamento.current });
      cancelamentosPendentes.current.delete(cancelando.id);
      onAtualizar(resultado); setCancelando(null); setIncerto(false); cancelamento.current = null;
    } catch (err) {
      const incertoAgora = !err.status || err.status >= 500;
      if (incertoAgora) cancelamentosPendentes.current.set(cancelando.id, { valor, motivo, operacao: cancelamento.current });
      else cancelamentosPendentes.current.delete(cancelando.id);
      setErro(err.message); setIncerto(incertoAgora);
    }
    finally { envio.current = false; setSalvando(false); }
  }
  return <section className="carteira-fonada fc-painel saldo-cliente" aria-label="Saldo antecipado do cliente">
    <div className="carteira-topo"><div><span>SALDO DISPONÍVEL · FONADA</span><strong>{reaisSaldo(carteira.saldo_reais)}</strong><p>Valor já recebido para os próximos pedidos.</p></div><span className="carteira-validade">PAGO ANTECIPADAMENTE</span></div>
    <div className="carteira-acoes"><button type="button" className="btn-small carteira-usar" disabled={indisponivel} onClick={() => { if (!operacao.current) { operacao.current = crypto.randomUUID(); setValor(''); setErro(''); setIncerto(false); } setAberto(true); }}>Adicionar valor recebido</button>
    {Number(carteira.saldo_reais) > 0 && <button type="button" className="btn-small" disabled={indisponivel} onClick={() => navigate(`/fonada/novo?clienteId=${cliente.id}`)}>Novo pedido com saldo →</button>}</div>
    {!!carteira.movimentos_saldo?.length && <details className="carteira-historico"><summary>Movimentações do saldo</summary><ol>{carteira.movimentos_saldo.map(m => <li key={m.id}><div><strong>{m.tipo === 'DEPOSITO' ? 'Valor recebido' : m.tipo === 'ESTORNO' ? 'Saldo devolvido' : m.tipo === 'AJUSTE' ? `Cancelamento do lançamento #${m.deposito_origem_id}` : 'Desconto do pedido'}{m.senha_os ? ` · O.S. ${m.senha_os}` : ''}</strong><small>{m.data_pedido} · {m.horario_pedido} · {m.usuario}{m.forma ? ` · ${m.forma}` : ''}</small>{m.motivo && <small>{m.motivo}</small>}{m.tipo === 'DEPOSITO' && <small>{Number(m.restante_centavos) === 0 ? 'Lançamento cancelado' : `Valor após cancelamentos: ${reaisSaldo(Number(m.restante_centavos) / 100)}`}</small>}{m.tipo === 'DEPOSITO' && Number(m.restante_centavos) > 0 && <button type="button" className="btn-small" disabled={indisponivel} onClick={() => { const pendente = cancelamentosPendentes.current.get(m.id); setCancelando(m); setValor(pendente?.valor ?? (Number(m.restante_centavos) / 100).toFixed(2).replace('.', ',')); setMotivo(pendente?.motivo ?? ''); setErro(''); setIncerto(Boolean(pendente)); cancelamento.current = pendente?.operacao ?? crypto.randomUUID(); }}>Cancelar lançamento</button>}</div><b>{Number(m.centavos) > 0 ? '+' : '−'}{reaisSaldo(Math.abs(Number(m.centavos)) / 100)}</b></li>)}</ol></details>}
    {cancelando && <Dialogo titulo="Cancelar lançamento de saldo" descricao={`Lançamento #${cancelando.id} · ${cancelando.data_pedido}. Você pode cancelar o valor inteiro ou apenas a parte lançada a mais.`} className="dialogo-creditos" onClose={() => { if (!envio.current) setCancelando(null); }}><form onSubmit={cancelar}>
      {erro && <AvisoInline titulo="Confira o cancelamento">{erro}</AvisoInline>}
      <div className="credito-campos"><label>Valor a cancelar<input autoFocus required inputMode="numeric" value={valor} disabled={salvando || incerto} onChange={e => setValor(formatarValorMonetario(e.target.value))} /></label><label>Motivo do cancelamento<input required maxLength={300} value={motivo} disabled={salvando || incerto} onChange={e => setMotivo(e.target.value)} placeholder="Ex.: valor lançado errado ou desistência" /></label></div>
      <div className="credito-previa"><strong>Saldo após o cancelamento</strong><span>{reaisSaldo(Number(carteira.saldo_reais || 0) - (valorMonetarioParaNumero(valor) || 0))}</span></div>
      <p className="credito-explicacao">O cancelamento reduz o saldo e corrige o recebimento na data do lançamento original. O motivo fica no histórico. Se parte do saldo já foi usada, cancele somente o disponível ou exclua os pedidos correspondentes para devolver o saldo primeiro. Registre aqui depois de resolver uma eventual devolução de dinheiro ao cliente.</p>
      <div className="carteira-acoes"><button className="btn perigo" disabled={salvando}>{salvando ? 'Cancelando…' : incerto ? 'Conferir e concluir cancelamento' : 'Confirmar cancelamento'}</button><button type="button" className="btn secundario" disabled={salvando} onClick={() => setCancelando(null)}>Voltar</button></div>
    </form></Dialogo>}
    {aberto && <Dialogo titulo="Adicionar valor recebido" descricao="Registre o valor que o cliente já pagou. Ele ficará disponível para descontar nos próximos pedidos de Fonada." className="dialogo-creditos" onClose={() => { if (!envio.current) setAberto(false); }}><form onSubmit={salvar}>
      {erro && <AvisoInline titulo="Confira o depósito">{erro}</AvisoInline>}
      <div className="credito-campos"><label>Valor recebido em reais<input autoFocus required inputMode="numeric" placeholder="0,00" value={valor} disabled={salvando || incerto} onChange={e => setValor(formatarValorMonetario(e.target.value))} /></label><label>Forma de pagamento<select value={forma} disabled={salvando || incerto} onChange={e => setForma(e.target.value)}>{['PIX', 'DINHEIRO', 'DEPÓSITO', 'DÉBITO', 'CRÉDITO'].map(f => <option key={f}>{f}</option>)}</select></label></div>
      <div className="credito-previa"><strong>Saldo após o depósito</strong><span>{reaisSaldo(Number(carteira.saldo_reais || 0) + (valorMonetarioParaNumero(valor) || 0))}</span></div>
      <div className="carteira-acoes"><button className="btn" disabled={salvando}>{salvando ? 'Registrando…' : incerto ? 'Conferir e concluir depósito' : 'Confirmar valor recebido'}</button><button type="button" className="btn secundario" disabled={salvando} onClick={() => setAberto(false)}>Cancelar</button></div>
    </form></Dialogo>}
  </section>;
}
