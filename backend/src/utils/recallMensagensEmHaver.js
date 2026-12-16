const { situacaoSegundaMensagem } = require('./mensagemEmHaver');

async function anexarMensagensEmHaver(grupos, consultar, referencia) {
  const ids = [...new Set(grupos.flatMap(grupo => grupo.clienteIds || [grupo.clienteId]).filter(Boolean))];
  const porCliente = new Map();
  if (ids.length) {
    const resultado = await consultar(`SELECT f.id, f.cliente_id, f.senha_os, f.valor, f.creditos_usados,
        f.data_pedido, f.p2_dia, f.p2_resultado, f.segunda_mensagem_liberada FROM fonadas f
      JOIN clientes c ON c.id=f.cliente_id AND c.excluido_em IS NULL
      WHERE f.excluido_em IS NULL AND f.cliente_id=ANY($1::int[])
        AND COALESCE(TRIM(f.p2_resultado),'')=''
        AND COALESCE(TRIM(f.p2_dia),'')=''`, [ids]);
    for (const pedido of resultado.rows) {
      if (String(pedido.p2_dia || '').trim() || String(pedido.p2_resultado || '').trim()) continue;
      const situacao = situacaoSegundaMensagem(pedido, referencia);
      if (!situacao.disponivel) continue;
      if (!porCliente.has(pedido.cliente_id)) porCliente.set(pedido.cliente_id, []);
      porCliente.get(pedido.cliente_id).push({ clienteId: pedido.cliente_id, pedidoId: pedido.id, os: pedido.senha_os, dataExpiracao: situacao.dataExpiracao, ...(situacao.semValidade ? { semValidade: true } : {}) });
    }
  }
  return grupos.map((grupo) => ({ ...grupo,
    mensagensEmHaver: (grupo.clienteIds || [grupo.clienteId]).some(Boolean) ? (grupo.clienteIds || [grupo.clienteId]).flatMap(id => porCliente.get(id) || []).map(({ clienteId, ...pedido }) => (grupo.clienteIds?.length > 1 ? { ...pedido, clienteId } : pedido)) : null,
  }));
}

module.exports = { anexarMensagensEmHaver };
