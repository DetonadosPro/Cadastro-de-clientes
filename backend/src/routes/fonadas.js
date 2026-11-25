// src/routes/fonadas.js
// Rotas para gerenciar as mensagens fonadas (por telefone).
// Cada registro é um PACOTE com direito a 2 entregas em até 6 meses.
//
// Migrado para PostgreSQL: rotas assíncronas, placeholders $1/$2/...
// calculados dinamicamente (já que a quantidade de colunas em cada
// filtro/campo varia), LIKE trocado por ILIKE (case-insensitive nativo
// do Postgres — o SQLite já era case-insensitive por padrão em ASCII,
// então ILIKE é o equivalente correto aqui).

const express = require('express');
const { db, pool, reservarProximaOs } = require('../db/database');
const { hojeIsoBrasilia, registroPedidoBrasilia } = require('../utils/dataHora');
const { situacaoSegundaMensagem, validarDataUsoSegundaMensagem, houveAlteracaoP2, temDireitoSegundaMensagem, CAMPOS_SEGUNDA_MENSAGEM } = require('../utils/mensagemEmHaver');

const router = express.Router();
const { consumirCreditos, devolverCreditos, uuidValido, falha } = require('../utils/creditosFonada');
const { centavos, prepararPagamento, movimentar, atualizarComSaldo } = require('../utils/saldoCliente');
const { dataCurtaValida } = require('../utils/validarDataCurta');
router.param('id', (req, res, next, id) => {
  if (!/^[1-9]\d*$/.test(id)) return res.status(400).json({ erro: 'ID de pedido inválido.' });
  next();
});

const CAMPOS = [
  'senha_os', 'cliente_id', 'nome_comprador', 'data_pedido', 'horario_pedido', 'nascimento', 'tipo', 'recall', 'recall_codigo',
  'p1_dia', 'p1_para', 'p1_tema', 'p1_mensagem', 'p1_fixo', 'p1_celular', 'p1_horario', 'p1_quem_oferece', 'p1_resultado', 'p1_passada_por',
  'p2_dia', 'p2_para', 'p2_tema', 'p2_mensagem', 'p2_fixo', 'p2_celular', 'p2_horario', 'p2_quem_oferece', 'p2_resultado', 'p2_passada_por',
  'comprador_fixo', 'comprador_whatsapp', 'comprador_celular', 'comprador_endereco', 'comprador_complemento', 'comprador_bairro', 'comprador_referencia',
  'valor', 'cobranca', 'periodo', 'pagou', 'recebi',
  'vender', 'status', 'impresso', 'vendedor_usuario',
  'creditos_usados', 'credito_operacao', 'segunda_mensagem_liberada', 'saldo_utilizado',
];

const FILTROS_FONADA = {
  nome_comprador: { colunas: ['nome_comprador'], tipo: 'texto' },
  destinatario: { colunas: ['p1_para', 'p2_para'], tipo: 'texto' },
  fixo_comprador: { colunas: ['comprador_fixo'], tipo: 'fixo' },
  celular_comprador: { colunas: ['comprador_celular', 'comprador_whatsapp'], tipo: 'celular' },
  fixo_destinatario: { colunas: ['p1_fixo', 'p2_fixo'], tipo: 'fixo' },
  celular_destinatario: { colunas: ['p1_celular', 'p2_celular'], tipo: 'celular' },
  endereco: { colunas: ['comprador_endereco'], tipo: 'texto' },
  aniversario: { colunas: ['nascimento'], tipo: 'data' },
  dia_mensagem: { colunas: ['p1_dia', 'p2_dia'], tipo: 'data' },
  os: { colunas: ['senha_os'], tipo: 'exato' },
};

// Monta a cláusula WHERE para um filtro de campo específico.
// "indiceInicial" é o número do próximo placeholder $N disponível.
function montarFiltro(campo, termo, indiceInicial) {
  const filtro = FILTROS_FONADA[campo];
  if (!filtro) return null;

  if (filtro.tipo === 'exato') {
    const condicoes = filtro.colunas.map((col, i) => `${col} = $${indiceInicial + i}`);
    const params = filtro.colunas.map(() => termo);
    return { where: `(${condicoes.join(' OR ')})`, params };
  }

  const padrao = filtro.tipo === 'data' ? `${termo}%` : `%${termo}%`;
  const condicoes = filtro.colunas.map((col, i) => `${col} ILIKE $${indiceInicial + i}`);
  const params = filtro.colunas.map(() => padrao);

  return { where: `(${condicoes.join(' OR ')})`, params };
}

// GET /api/fonadas/proxima-os
//
// Reserva o número atomicamente (ver reservarProximaOs em
// db/database.js) — duas pessoas pedindo "próxima O.S." ao mesmo
// tempo, em máquinas diferentes, nunca recebem o mesmo número. Isso
// é diferente de só calcular MAX(senha_os)+1, que tinha uma janela de
// tempo entre "calcular" e "salvar" onde outra pessoa podia calcular
// o mesmo valor.
router.get('/proxima-os', async (req, res) => {
  try {
    const proximo = await reservarProximaOs(pool, 'fonada');
    res.json({ proximaOs: String(proximo) });
  } catch (erro) {
    console.error('Erro ao calcular próxima O.S.:', erro);
    res.status(500).json({ erro: 'Erro ao calcular próxima O.S.' });
  }
});

// GET /api/fonadas?busca=texto&campo=nome_comprador&pagina=1
router.get('/', async (req, res) => {
  try {
    const busca = (req.query.busca || '').trim();
    const campo = (req.query.campo || '').trim();
    const pagina = Math.max(parseInt(req.query.pagina) || 1, 1);
    const porPagina = Math.max(1, Math.min(parseInt(req.query.porPagina) || 30, 200));
    const offset = (pagina - 1) * porPagina;

    let where = 'WHERE excluido_em IS NULL';
    let params = [];

    if (busca && campo) {
      const filtro = montarFiltro(campo, busca, 1);
      if (filtro) {
        where += ` AND ${filtro.where}`;
        params = filtro.params;
      }
    } else if (busca) {
      where += ` AND (
        nome_comprador ILIKE $1 OR
        p1_para ILIKE $2 OR p2_para ILIKE $3 OR
        comprador_fixo ILIKE $4 OR comprador_celular ILIKE $5 OR
        p1_fixo ILIKE $6 OR p2_fixo ILIKE $7 OR
        p1_celular ILIKE $8 OR p2_celular ILIKE $9 OR
        comprador_endereco ILIKE $10 OR
        senha_os ILIKE $11 OR
        comprador_whatsapp ILIKE $12
      )`;
      const termo = `%${busca}%`;
      params = new Array(12).fill(termo);
    }

    const totalResultado = await db.query(`SELECT COUNT(*) as n FROM fonadas ${where}`, params);
    const total = parseInt(totalResultado.rows[0].n, 10);

    const idxLimit = params.length + 1;
    const idxOffset = params.length + 2;
    const linhasResultado = await db.query(`
      SELECT * FROM fonadas ${where}
      ORDER BY id DESC
      LIMIT $${idxLimit} OFFSET $${idxOffset}
    `, [...params, porPagina, offset]);

    res.json({
      total, pagina, porPagina,
      fonadas: linhasResultado.rows.map((pedido) => ({
        ...pedido,
        mensagemEmHaver: situacaoSegundaMensagem(pedido),
      })),
    });
  } catch (erro) {
    console.error('Erro ao listar fonadas:', erro);
    res.status(500).json({ erro: 'Erro ao listar fonadas.' });
  }
});

// GET /api/fonadas/hoje — vendas do dia pela data do pedido, em Brasília.
router.get('/hoje', async (req, res) => {
  try {
    const [ano, mes, dia] = hojeIsoBrasilia().split('-');
    const hojeStr = `${dia}/${mes}/${ano.slice(-2)}`;

    const resultado = await db.query(`
      SELECT f.*, COALESCE(NULLIF(u.nome, ''), NULLIF(f.vendedor_usuario, ''), 'Não informado') AS vendedor_nome
      FROM fonadas f LEFT JOIN usuarios u ON u.usuario = f.vendedor_usuario
      WHERE f.data_pedido IN ($1, $2) AND f.excluido_em IS NULL
      ORDER BY CASE WHEN f.horario_pedido ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        THEN f.horario_pedido END DESC NULLS LAST, f.id DESC
    `, [hojeStr, `${dia}/${mes}/${ano}`]);

    const pacotes = await db.query(`SELECT m.*, COALESCE(NULLIF(u.nome, ''), m.vendedor_usuario) AS vendedor_nome
      FROM financeiro_fonada m LEFT JOIN usuarios u ON u.usuario = m.vendedor_usuario
      WHERE m.tipo_registro = 'CREDITOS' AND m.data_pedido IN ($1, $2)`, [hojeStr, `${dia}/${mes}/${ano}`]);
    res.json({ data: hojeStr, fonadas: [...resultado.rows.filter(p => !p.creditos_usados), ...pacotes.rows]
      .sort((a, b) => String(b.horario_pedido || '').localeCompare(String(a.horario_pedido || '')) || b.id - a.id) });
  } catch (erro) {
    console.error('Erro ao buscar vendas de Fonada de hoje:', erro);
    res.status(500).json({ erro: 'Não foi possível consultar as vendas de Fonada de hoje.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const resultado = await db.query('SELECT * FROM fonadas WHERE id = $1', [req.params.id]);
    const item = resultado.rows[0];
    if (!item) return res.status(404).json({ erro: 'Registro não encontrado.' });
    res.json({ ...item, mensagemEmHaver: situacaoSegundaMensagem(item) });
  } catch (erro) {
    console.error('Erro ao buscar fonada:', erro);
    res.status(500).json({ erro: 'Erro ao buscar registro.' });
  }
});

router.post('/', async (req, res) => {
  try {
    const dados = { ...req.body, ...registroPedidoBrasilia(), saldo_utilizado: 0 };
    if (dados.usar_saldo !== undefined && typeof dados.usar_saldo !== 'boolean') throw falha('Opção de uso do saldo inválida.', 400);
    if (dados.segunda_mensagem_liberada !== undefined && typeof dados.segunda_mensagem_liberada !== 'boolean') return res.status(400).json({ erro: 'Liberação da segunda mensagem inválida.' });
    if (dados.creditos_usados !== undefined && ![0, 1].includes(dados.creditos_usados)) return res.status(400).json({ erro: 'Cada novo pedido utiliza um crédito, incluindo a segunda mensagem.' });
    dados.creditos_usados = dados.creditos_usados || 0;
    if (dados.creditos_usados) {
      if (!dados.cliente_id || !uuidValido(dados.credito_operacao)) return res.status(400).json({ erro: 'Cliente e identificação do uso de créditos são obrigatórios.' });
      Object.assign(dados, { valor: 0, cobranca: '', periodo: 'CRÉDITOS', pagou: 'SIM', recebi: '' });
    } else if (!uuidValido(dados.credito_operacao)) dados.credito_operacao = null;

    if (dados.cliente_id) {
      if (!/^[1-9]\d*$/.test(String(dados.cliente_id)) || Number(dados.cliente_id) > 2147483647) {
        return res.status(400).json({ erro: 'ID de cliente inválido.' });
      }
      const clienteResultado = await db.query('SELECT * FROM clientes WHERE id = $1', [dados.cliente_id]);
      const cliente = clienteResultado.rows[0];
      if (!cliente) {
        return res.status(400).json({ erro: 'Cliente não encontrado.' });
      }
      if (cliente.excluido_em) {
        return res.status(409).json({ erro: 'Cliente enviado à lixeira. Recarregue a página antes de criar o pedido.' });
      }
      if (cliente.bloqueado) {
        return res.status(403).json({ erro: 'Este cliente está bloqueado. Não é possível criar novos pedidos para ele.' });
      }
      dados.nome_comprador = cliente.nome;
      dados.comprador_fixo = cliente.fixo;
      dados.comprador_whatsapp = cliente.whatsapp;
      dados.comprador_celular = cliente.celular;
      dados.comprador_endereco = cliente.endereco;
      dados.comprador_complemento = cliente.complemento;
      dados.comprador_bairro = cliente.bairro;
      dados.comprador_referencia = cliente.referencia;
    }

    if (!dados.nome_comprador || !dados.nome_comprador.trim()) {
      return res.status(400).json({ erro: 'O nome do comprador é obrigatório.' });
    }
    if (Number(dados.valor) >= 100) {
      return res.status(400).json({ erro:'O valor da Fonada deve ser menor que R$ 100,00.', campo:'valor' });
    }
    for (const campo of ['p1_dia', 'p2_dia', 'cobranca']) {
      if (dados[campo] && !dataCurtaValida(dados[campo])) {
        return res.status(400).json({ erro: `Data inválida no campo ${campo}.`, campo });
      }
    }

    if (!temDireitoSegundaMensagem(dados) && CAMPOS_SEGUNDA_MENSAGEM.some((campo) => String(dados[campo] || '').trim())) {
      return res.status(409).json({ erro: 'O valor do pedido está acima do limite para a segunda mensagem.', campo:'valor' });
    }
    if (String(dados.p2_dia || '').trim() || String(dados.p2_resultado || '').trim()) {
      const validacaoP2 = validarDataUsoSegundaMensagem({ ...dados, p2_resultado: '' }, dados.p2_dia);
      if (!validacaoP2.ok) return res.status(409).json({ erro: validacaoP2.erro, campo:'p2_dia' });
    }

    // Vendedor é sempre quem está logado no momento de criar o pedido —
    // não é um campo escolhido manualmente, para não depender de a
    // pessoa lembrar de preencher certo.
    dados.vendedor_usuario = req.usuario.usuario;
    if (!String(dados.senha_os || '').trim()) {
      dados.senha_os = String(await reservarProximaOs(pool, 'fonada'));
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (dados.cliente_id) {
        // A exclusão em lote usa a mesma linha. A trava impede que um
        // pedido nasça após a exclusão, mesmo com duas gravações em corrida.
        const atual = (await client.query('SELECT * FROM clientes WHERE id = $1 FOR UPDATE', [dados.cliente_id])).rows[0];
        if (!atual || atual.excluido_em || atual.bloqueado) {
          await client.query('ROLLBACK');
          return res.status(atual?.bloqueado ? 403 : 409).json({ erro: atual?.bloqueado
            ? 'Este cliente está bloqueado. Não é possível criar novos pedidos para ele.'
            : 'Cliente enviado à lixeira ou removido. Recarregue a página antes de criar o pedido.' });
        }
        dados.nome_comprador = atual.nome;
        dados.comprador_fixo = atual.fixo;
        dados.comprador_whatsapp = atual.whatsapp;
        dados.comprador_celular = atual.celular;
        dados.comprador_endereco = atual.endereco;
        dados.comprador_complemento = atual.complemento;
        dados.comprador_bairro = atual.bairro;
        dados.comprador_referencia = atual.referencia;
      }
      if (dados.credito_operacao) {
        const anterior = (await client.query('SELECT * FROM fonadas WHERE credito_operacao = $1', [dados.credito_operacao])).rows[0];
        if (anterior) {
          if (anterior.cliente_id !== Number(dados.cliente_id) || anterior.creditos_usados !== dados.creditos_usados || (!dados.creditos_usados && Number(anterior.valor) !== Number(dados.valor)) || anterior.excluido_em) throw falha('Esta identificação já pertence a outro pedido.');
          await client.query('COMMIT');
          return res.status(200).json(anterior);
        }
      }
      await prepararPagamento(client, dados);
      if (!dados.creditos_usados) centavos(dados.valor);
      if (!dados.creditos_usados && !dados.saldo_utilizado && (!String(dados.cobranca || '').trim() || !String(dados.periodo || '').trim())) throw falha('Informe o dia de cobrança e o período.', 400);
      const campos = CAMPOS.filter((c) => dados[c] !== undefined);
      const placeholders = campos.map((_, i) => `$${i + 1}`).join(', ');
      const valores = campos.map((c) => dados[c]);
      const resultado = await client.query(
        `INSERT INTO fonadas (${campos.join(', ')}) VALUES (${placeholders}) RETURNING *`, valores
      );
      if (dados.creditos_usados) await consumirCreditos(client, resultado.rows[0], req.usuario.usuario);
      if (dados.saldo_utilizado > 0) await movimentar(client, resultado.rows[0], -centavos(dados.saldo_utilizado), req.usuario.usuario);
      await client.query('COMMIT');
      res.status(201).json(resultado.rows[0]);
    } catch (erro) {
      await client.query('ROLLBACK');
      throw erro;
    } finally {
      client.release();
    }
  } catch (erro) {
    console.error('Erro ao criar fonada:', erro);
    res.status(erro.status || (erro.code === '23505' ? 409 : 500)).json({ erro: erro.status ? erro.message : erro.code === '23505' ? 'Este pedido já foi salvo. Recarregue a página antes de tentar novamente.' : 'Erro ao criar registro.' });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const existenteResultado = await db.query('SELECT * FROM fonadas WHERE id = $1', [req.params.id]);
    if (existenteResultado.rows.length === 0) return res.status(404).json({ erro: 'Registro não encontrado.' });

    const existente = existenteResultado.rows[0];
    const clienteId = existente.cliente_id;
    if (clienteId) {
      const clienteResultado = await db.query('SELECT bloqueado FROM clientes WHERE id = $1', [clienteId]);
      if (clienteResultado.rows[0]?.bloqueado) {
        return res.status(403).json({ erro: 'Este cliente está bloqueado. Não é possível editar os pedidos dele.' });
      }
    }

    const dados = req.body;
    if (dados.segunda_mensagem_liberada !== undefined && typeof dados.segunda_mensagem_liberada !== 'boolean') return res.status(400).json({ erro: 'Liberação da segunda mensagem inválida.' });
    if (dados.creditos_usados !== undefined && dados.creditos_usados !== existente.creditos_usados) return res.status(409).json({ erro: 'A quantidade de créditos de um pedido salvo não pode ser alterada. Crie outro pedido para usar novos créditos.' });
    if (Number(existente.saldo_utilizado) > 0) {
      if (dados.cliente_id !== undefined && Number(dados.cliente_id) !== existente.cliente_id) throw falha('Um pedido pago com saldo não pode mudar de cliente.');
      const valor = dados.valor ?? existente.valor;
      centavos(valor);
      Object.assign(dados, { valor, saldo_utilizado: valor, pagou: 'SIM', cobranca: '', periodo: 'SALDO', recebi: '' });
    }
    if (existente.creditos_usados > 0) {
      if (dados.cliente_id !== undefined && Number(dados.cliente_id) !== existente.cliente_id) return res.status(409).json({ erro: 'Um pedido pago com créditos não pode mudar de cliente.' });
      Object.assign(dados, { valor: 0, cobranca: '', periodo: 'CRÉDITOS', pagou: 'SIM', recebi: '' });
    }
    if (dados.valor !== undefined && (!Number.isFinite(Number(dados.valor)) || Number(dados.valor) < 0 || Number(dados.valor) >= 100)) {
      return res.status(400).json({ erro:'O valor da Fonada deve estar entre R$ 0,00 e R$ 99,99.', campo:'valor' });
    }
    for (const campo of ['p1_dia', 'p2_dia', 'cobranca']) {
      if (dados[campo] && !dataCurtaValida(dados[campo])) {
        return res.status(400).json({ erro: `Data inválida no campo ${campo}.`, campo });
      }
    }
    if (houveAlteracaoP2(existente, dados)) {
      const pedidoFinal = { ...existente, ...dados };
      const possuiP2 = CAMPOS_SEGUNDA_MENSAGEM.some((campo) => String(pedidoFinal[campo] || '').trim());
      if (possuiP2 && !temDireitoSegundaMensagem(pedidoFinal)) {
        return res.status(409).json({ erro: 'O valor do pedido está acima do limite para a segunda mensagem.', campo:'valor' });
      }
      // Correções textuais de uma mensagem já utilizada continuam
      // permitidas. A validação é obrigatória quando a alteração abre,
      // agenda ou efetivamente utiliza uma segunda mensagem.
      const jaEstavaUtilizada = Boolean(String(existente.p2_resultado || '').trim());
      const continuaUtilizada = Boolean(String(pedidoFinal.p2_resultado || '').trim());
      if (possuiP2 && (!jaEstavaUtilizada || !continuaUtilizada)) {
        const validacaoP2 = validarDataUsoSegundaMensagem({ ...pedidoFinal, p2_resultado: '' }, pedidoFinal.p2_dia);
        if (!validacaoP2.ok) return res.status(409).json({ erro: validacaoP2.erro, campo:'p2_dia' });
      }
    }
    // A edição da mensagem não muda quando a venda foi registrada.
    const campos = CAMPOS.filter((c) => !['data_pedido', 'horario_pedido', 'creditos_usados', 'credito_operacao', 'saldo_utilizado'].includes(c) && dados[c] !== undefined);
    if (Number(existente.saldo_utilizado) > 0) campos.push('saldo_utilizado');
    if (campos.length === 0) return res.status(400).json({ erro: 'Nenhum campo para atualizar.' });
    if (!Number.isSafeInteger(dados.versao) || dados.versao < 1) {
      return res.status(400).json({ erro: 'A versão do pedido é obrigatória para salvar.' });
    }

    const setClause = campos.map((c, i) => `${c} = $${i + 1}`).join(', ');
    const valores = campos.map((c) => dados[c]);
    const idxId = campos.length + 1;

    const atualizar = banco => banco.query(
      `UPDATE fonadas SET ${setClause}, atualizado_em = NOW(), versao = versao + 1
       WHERE id = $${idxId} AND versao = $${idxId + 1} AND excluido_em IS NULL RETURNING *`,
      [...valores, req.params.id, dados.versao]
    );
    const resultado = Number(existente.saldo_utilizado) > 0
      ? await atualizarComSaldo(pool, existente, dados.valor, req.usuario.usuario, atualizar)
      : await atualizar(db);
    if (resultado.rows.length === 0) {
      return res.status(409).json({ erro: 'Pedido alterado por outra pessoa. Recarregue a página antes de salvar novamente.' });
    }
    res.json({ ...resultado.rows[0], mensagemEmHaver: situacaoSegundaMensagem(resultado.rows[0]) });
  } catch (erro) {
    console.error('Erro ao atualizar fonada:', erro);
    res.status(erro.status || 500).json({ erro: erro.status ? erro.message : 'Erro ao atualizar registro.' });
  }
});

router.delete('/:id', async (req, res) => {
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const existente = await client.query('SELECT * FROM fonadas WHERE id = $1', [req.params.id]);
    if (existente.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Registro não encontrado.' });
    }
    const inicial = existente.rows[0];
    if (inicial.cliente_id) await client.query('SELECT id FROM clientes WHERE id = $1 FOR UPDATE', [inicial.cliente_id]);
    const pedido = (await client.query('SELECT * FROM fonadas WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!pedido || pedido.cliente_id !== inicial.cliente_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Pedido removido ou transferido. Recarregue antes de excluir.' });
    }
    if (Number(pedido.saldo_utilizado) > 0) await movimentar(client, pedido, centavos(pedido.saldo_utilizado), req.usuario?.usuario || 'SISTEMA', 'ESTORNO');
    await devolverCreditos(client, pedido, req.usuario?.usuario || 'SISTEMA');
    // O histórico de tentativas ("não atendeu") referencia o pedido
    // por chave estrangeira — sem apagar essas linhas primeiro, o
    // Postgres recusa apagar a fonada com um erro de violação de
    // integridade referencial. Apaga o histórico junto, de propósito:
    // ele não faz sentido isolado sem o pedido a que pertence.
    await client.query('DELETE FROM tentativas_contato WHERE pedido_id = $1', [req.params.id]);
    await client.query('DELETE FROM fonadas WHERE id = $1', [req.params.id]);
    await client.query('COMMIT');

    res.json({ ok: true });
  } catch (erro) {
    if (client) await client.query('ROLLBACK');
    console.error('Erro ao apagar fonada:', erro);
    res.status(500).json({ erro: 'Erro ao apagar registro.' });
  } finally {
    client?.release();
  }
});

module.exports = router;
