import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import SaldoCliente, { reaisSaldo } from './SaldoCliente.jsx';
import CorrecaoCompraCreditos from './CorrecaoCompraCreditos.jsx';
import '../creditos-fonada.css';

export default function CarteiraFonada(props) {
  const { cliente, carteira = {}, onAtualizar } = props;
  const navigate = useNavigate();
  const [corrigindo, setCorrigindo] = useState(false);
  const saldo = Number(carteira.saldo || 0);
  const indisponivel = Boolean(cliente.bloqueado || cliente.excluido_em);
  return <><SaldoCliente {...props} />{(saldo > 0 || carteira.movimentos?.length > 0) && <details className="carteira-legada"><summary>Fichas anteriores · histórico e saldo preservados</summary>
    <section className="carteira-fonada fc-painel" aria-label="Fichas anteriores de Fonada">
      <div className="carteira-topo"><div><span>FICHAS ANTERIORES</span><strong>{saldo}<small> pedido(s) disponíveis</small></strong></div></div>
      <div className="carteira-acoes">{saldo > 0 && <button type="button" className="btn-small" disabled={indisponivel} onClick={() => navigate(`/fonada/novo?clienteId=${cliente.id}&usarCredito=1`)}>Usar ficha anterior →</button>}
      {!!carteira.comprasCorrigiveis?.length && <button type="button" className="btn-small" disabled={indisponivel} onClick={() => setCorrigindo(true)}>Corrigir compra anterior</button>}</div>
      <CorrecaoCompraCreditos aberto={corrigindo} cliente={cliente} carteira={carteira} onAtualizar={onAtualizar} onClose={() => setCorrigindo(false)} />
      <ol className="carteira-historico">{carteira.movimentos?.map(m => <li key={m.id}><strong>{m.tipo === 'COMPRA' ? 'Compra anterior' : m.tipo === 'USO' ? 'Uso' : m.tipo === 'ESTORNO' ? 'Devolução' : 'Correção'}</strong> · {m.quantidade} ficha(s){m.tipo === 'COMPRA' && ` · ${reaisSaldo(m.valor)}`}<small>{m.data_pedido} · {m.horario_pedido} · {m.usuario}{m.senha_os ? ` · O.S. ${m.senha_os}` : ''}{m.motivo ? ` · ${m.motivo}` : ''}</small></li>)}</ol>
    </section>
  </details>}</>;
}
