const { chavePessoa, dataBrParaIso } = require('./recall');

// A relação é o par de pessoas. Telefones e vínculos de cadastro podem
// mudar entre pedidos antigos sem criar uma nova relação no Recall.
function consolidarRelacoes(grupos) {
  const relacoes = new Map();
  for (const grupo of grupos) {
    const prefixo = grupo.sistema === 'AOVIVO' ? (grupo.modoFila === 'ANIVERSARIO' ? 'AOVIVO:ANIVERSARIO:' : 'AOVIVO:') : '';
    const contexto = grupo.ocasiao ? `|TEMA:${grupo.ocasiao}` : '';
    const chave = `${prefixo}NOME:${chavePessoa(grupo.clienteNome)}|PARA:${chavePessoa(grupo.aniversariante)}${contexto}`;
    if (!relacoes.has(chave)) relacoes.set(chave, []);
    relacoes.get(chave).push(grupo);
  }
  return [...relacoes.entries()].map(([relacaoChave, partes]) => {
    const historico = [...new Map(partes.flatMap(g => g.historico).map(h => [`${h.pedidoId}:${h.mensagem || 0}`, h])).values()]
      .sort((a, b) => String(dataBrParaIso(b.data) || '').localeCompare(String(dataBrParaIso(a.data) || '')) || b.pedidoId - a.pedidoId || (a.mensagem || 0) - (b.mensagem || 0));
    const maisRecente = partes.find(g => g.historico.some(h => h.pedidoId === historico[0]?.pedidoId && h.mensagem === historico[0]?.mensagem)) || partes[0];
    const vinculado = maisRecente.clienteId ? maisRecente : partes.find(g => g.clienteId) || maisRecente;
    return { ...maisRecente, relacaoChave,
      chavesAnteriores: [...new Set(partes.flatMap(g => [g.relacaoChave, ...(g.chavesAnteriores || [])]))],
      clienteId: vinculado.clienteId || null,
      clienteIds: [...new Set(partes.flatMap(g => g.clienteIds || [g.clienteId]).filter(Boolean))],
      clienteBloqueado: partes.some(g => g.clienteBloqueado),
      aniversarianteBloqueado: partes.some(g => g.aniversarianteBloqueado),
      telefone: vinculado.telefone || partes.find(g => g.telefone)?.telefone || '',
      historico, quantidade: historico.length, ultimoPedido: historico[0],
    };
  });
}
module.exports = { consolidarRelacoes };
