const { randomUUID } = require('node:crypto');
const { registroPedidoBrasilia } = require('./dataHora');
const { falha, uuidValido } = require('./creditosFonada');

function centavos(valor) {
  const numero = Number(valor);
  if (typeof valor === 'boolean' || valor === null || valor === '' || !Number.isFinite(numero) || numero < 0 || numero > 9999999.99 || Math.abs(numero * 100 - Math.round(numero * 100)) > 0.000001) throw falha('Informe um valor em reais com até duas casas decimais.', 400);
  return Math.round(numero * 100);
}
async function resumoSaldo(banco, clienteId, historico = true) {
  const saldo = (await banco.query('SELECT COALESCE(SUM(centavos), 0)::bigint AS total FROM saldo_cliente WHERE cliente_id = $1', [clienteId])).rows[0];
  const movimentos = historico ? (await banco.query('SELECT m.*, (m.centavos + COALESCE((SELECT SUM(a.centavos) FROM saldo_cliente a WHERE a.deposito_origem_id = m.id), 0)) AS restante_centavos FROM saldo_cliente m WHERE cliente_id = $1 ORDER BY id DESC LIMIT 100', [clienteId])).rows : [];
  return { saldo_reais: Number(saldo.total) / 100, movimentos_saldo: movimentos };
}
async function depositar(banco, clienteId, dados, usuario) {
  const valor = centavos(dados.valor);
  if (!valor || !uuidValido(dados.operacao)) throw falha('Informe o valor recebido e a identificação do depósito.', 400);
  if (!['PIX', 'DINHEIRO', 'DEPÓSITO', 'DÉBITO', 'CRÉDITO'].includes(dados.forma)) throw falha('Selecione a forma de pagamento.', 400);
  const cliente = (await banco.query('SELECT * FROM clientes WHERE id = $1 FOR UPDATE', [clienteId])).rows[0];
  if (!cliente || cliente.excluido_em || cliente.bloqueado) throw falha('Cliente indisponível para receber saldo.');
  const anterior = (await banco.query('SELECT * FROM saldo_cliente WHERE operacao = $1', [dados.operacao])).rows[0];
  if (anterior) {
    if (anterior.cliente_id !== Number(clienteId) || anterior.tipo !== 'DEPOSITO' || Number(anterior.centavos) !== valor || anterior.forma !== dados.forma) throw falha('Esta identificação já pertence a outra operação.');
    return;
  }
  const registro = registroPedidoBrasilia();
  await banco.query(`INSERT INTO saldo_cliente (cliente_id, nome_cliente, tipo, centavos, forma, usuario, data_pedido, horario_pedido, operacao)
    VALUES ($1, $2, 'DEPOSITO', $3, $4, $5, $6, $7, $8)`, [clienteId, cliente.nome, valor, dados.forma, usuario, registro.data_pedido, registro.horario_pedido, dados.operacao]);
}
async function cancelarLancamento(banco, clienteId, depositoId, dados, usuario) {
  const valor = centavos(dados.valor);
  const motivo = typeof dados.motivo === 'string' ? dados.motivo.trim() : '';
  if (!valor || !uuidValido(dados.operacao) || !motivo || motivo.length > 300) throw falha('Informe o valor a cancelar e um motivo de até 300 caracteres.', 400);
  const cliente = (await banco.query('SELECT * FROM clientes WHERE id = $1 FOR UPDATE', [clienteId])).rows[0];
  if (!cliente || cliente.excluido_em || cliente.bloqueado) throw falha('Cliente indisponível para cancelar lançamentos.');
  const anterior = (await banco.query('SELECT * FROM saldo_cliente WHERE operacao = $1', [dados.operacao])).rows[0];
  if (anterior) {
    if (anterior.tipo !== 'AJUSTE' || anterior.cliente_id !== Number(clienteId) || anterior.deposito_origem_id !== Number(depositoId) || Number(anterior.centavos) !== -valor || anterior.motivo !== motivo) throw falha('Esta identificação já pertence a outra operação.');
    return;
  }
  const deposito = (await banco.query(`SELECT m.*, m.centavos + COALESCE((SELECT SUM(a.centavos) FROM saldo_cliente a WHERE a.deposito_origem_id = m.id), 0) AS restante
    FROM saldo_cliente m WHERE m.id = $1 AND m.cliente_id = $2 AND m.tipo = 'DEPOSITO'`, [depositoId, clienteId])).rows[0];
  if (!deposito) throw falha('Lançamento não encontrado.', 404);
  if (valor > Number(deposito.restante)) throw falha('O valor excede o restante deste lançamento. Atualize o histórico.');
  const { saldo_reais } = await resumoSaldo(banco, clienteId, false);
  if (valor > centavos(saldo_reais)) throw falha('Parte do saldo já foi usada. Cancele apenas o saldo disponível ou exclua os pedidos correspondentes para devolver seus valores antes de cancelar o lançamento.');
  const registro = registroPedidoBrasilia();
  await banco.query(`INSERT INTO saldo_cliente (cliente_id, nome_cliente, tipo, centavos, forma, usuario, data_pedido, horario_pedido, operacao, deposito_origem_id, motivo)
    VALUES ($1, $2, 'AJUSTE', $3, $4, $5, $6, $7, $8, $9, $10)`, [clienteId, cliente.nome, -valor, deposito.forma, usuario, registro.data_pedido, registro.horario_pedido, dados.operacao, depositoId, motivo]);
}
// O chamador trava o cliente e mantém pedido e movimento na mesma transação.
async function movimentar(banco, pedido, valor, usuario, tipo = 'USO') {
  if (!valor) return;
  const registro = registroPedidoBrasilia();
  await banco.query(`INSERT INTO saldo_cliente (cliente_id, nome_cliente, tipo, centavos, usuario, data_pedido, horario_pedido, operacao, pedido_id, senha_os)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [pedido.cliente_id, pedido.nome_comprador, tipo, valor, usuario, registro.data_pedido, registro.horario_pedido, randomUUID(), pedido.id, pedido.senha_os]);
}
async function prepararPagamento(banco, dados) {
  if (!dados.cliente_id || dados.creditos_usados || dados.usar_saldo === false) return;
  const { saldo_reais } = await resumoSaldo(banco, dados.cliente_id, false);
  if (saldo_reais <= 0) return;
  const valor = centavos(dados.valor);
  if (valor > centavos(saldo_reais)) throw falha('O saldo não cobre este pedido. Complete o saldo na ficha do cliente ou desmarque o uso de saldo para cobrar normalmente.');
  if (!uuidValido(dados.credito_operacao)) throw falha('Reabra o pedido para identificar o desconto do saldo.', 400);
  Object.assign(dados, { saldo_utilizado: valor / 100, pagou: 'SIM', cobranca: '', cobranca_reagendada: null, periodo: 'SALDO', recebi: '' });
}
async function atualizarComSaldo(pool, pedido, valor, usuario, atualizar) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM clientes WHERE id = $1 FOR UPDATE', [pedido.cliente_id]);
    const atual = (await client.query('SELECT * FROM fonadas WHERE id = $1 FOR UPDATE', [pedido.id])).rows[0];
    if (!atual || atual.excluido_em || atual.cliente_id !== pedido.cliente_id || atual.versao !== pedido.versao) throw falha('Pedido alterado. Recarregue antes de salvar.');
    const diferenca = centavos(valor) - centavos(atual.saldo_utilizado);
    const { saldo_reais } = await resumoSaldo(client, pedido.cliente_id, false);
    if (diferenca > centavos(saldo_reais)) throw falha('Saldo insuficiente para aumentar o valor deste pedido. Complete o saldo na ficha do cliente.');
    const resultado = await atualizar(client);
    if (!resultado.rows.length) throw falha('Pedido alterado. Recarregue antes de salvar.');
    await movimentar(client, atual, -diferenca, usuario, diferenca < 0 ? 'ESTORNO' : 'USO');
    await client.query('COMMIT');
    return resultado;
  } catch (erro) { await client.query('ROLLBACK'); throw erro; }
  finally { client.release(); }
}
module.exports = { centavos, resumoSaldo, depositar, cancelarLancamento, movimentar, prepararPagamento, atualizarComSaldo };
