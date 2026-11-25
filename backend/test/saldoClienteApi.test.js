const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { Pool } = require('pg');
const express = require('express');
const { situacaoSegundaMensagem, validarDataUsoSegundaMensagem, dataBrParaDate } = require('../src/utils/mensagemEmHaver');

test('saldo em reais: depósito, desconto, repetição, concorrência, cobrança, relatórios e estorno', { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 }, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'O teste exige banco local e cria somente um schema descartável.');
  const schema = `qa_saldo_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: url.toString(), options: '-c search_path=public' });
  let banco; let servidor;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    process.env.DATABASE_URL = url.toString();
    process.env.PGOPTIONS = `-c search_path=${schema}`;
    banco = require('../src/db/database');
    assert.equal((await banco.pool.query('SELECT current_schema() AS nome')).rows[0].nome, schema);
    await banco.iniciarBanco();
    await banco.iniciarBanco(); // Migração também precisa poder rodar novamente.
    const { carteira } = require('../src/utils/creditosFonada');
    const cliente = (await banco.pool.query("INSERT INTO clientes (nome) VALUES ('CLIENTE DOS CRÉDITOS') RETURNING *")).rows[0];
    const destino = (await banco.pool.query("INSERT INTO clientes (nome) VALUES ('DESTINO') RETURNING *")).rows[0];
    await banco.pool.query("INSERT INTO usuarios (usuario, senha_hash, nome) VALUES ('QA', 'teste', 'Operador QA')");
    const app = express(); app.use(express.json()); app.use((req, res, next) => { req.usuario = { usuario: 'QA', id: 1 }; next(); });
    app.use('/clientes', require('../src/routes/clientes'));
    app.use('/fonadas', require('../src/routes/fonadas'));
    app.use('/relatorios', require('../src/routes/relatorios'));
    app.use('/agenda', require('../src/routes/agenda'));
    app.use('/cobranca', require('../src/routes/cobranca'));
    servidor = app.listen(0, '127.0.0.1'); await once(servidor, 'listening');
    const base = `http://127.0.0.1:${servidor.address().port}`;
    const enviar = async (rota, method, dados) => {
      const r = await fetch(base + rota, { method, headers: { 'Content-Type': 'application/json' }, ...(dados ? { body: JSON.stringify(dados) } : {}) });
      return { status: r.status, dados: await r.json() };
    };
    t.mock.method(console, 'error', () => {});

    const saldo = async () => (await carteira(banco.pool, cliente.id)).saldo_reais;
    const deposito = { valor: 50.25, forma: 'PIX', operacao: randomUUID() };
    for (const valor of [-1, 0, 1.001, true, '']) assert.equal((await enviar(`/clientes/${cliente.id}/saldo`, 'POST', { ...deposito, valor })).status, 400);
    const depositos = await Promise.all([1, 2].map(() => enviar(`/clientes/${cliente.id}/saldo`, 'POST', deposito)));
    assert.deepEqual(depositos.map(r => r.status), [201, 201]); assert.equal(await saldo(), 50.25);
    assert.equal((await enviar(`/clientes/${cliente.id}/saldo`, 'POST', { ...deposito, valor: 60 })).status, 409);
    const payload = { cliente_id: cliente.id, valor: 12.35, usar_saldo: true, credito_operacao: randomUUID(), p1_para: 'ANA' };
    const criacoes = await Promise.all([1, 2].map(() => enviar('/fonadas', 'POST', payload)));
    assert.deepEqual(criacoes.map(r => r.status).sort(), [200, 201]);
    const pedido = criacoes[0].dados;
    assert.equal(Number(pedido.valor), 12.35); assert.equal(Number(pedido.saldo_utilizado), 12.35);
    assert.equal(pedido.pagou, 'SIM'); assert.equal(pedido.cobranca, ''); assert.equal(await saldo(), 37.9);
    assert.equal((await enviar(`/cobranca/${pedido.id}/baixa`, 'PUT', { pagou: 'NÃO', versao: 1 })).status, 409);
    const edicao = await enviar(`/fonadas/${pedido.id}`, 'PUT', { versao: 1, p1_para: 'JOÃO', pagou: 'NÃO', cobranca: '01/01/30', saldo_utilizado: 0 });
    assert.equal(edicao.status, 200); assert.equal(edicao.dados.pagou, 'SIM'); assert.equal(Number(edicao.dados.saldo_utilizado), 12.35); assert.equal(await saldo(), 37.9);
    assert.equal((await enviar(`/fonadas/${pedido.id}`, 'PUT', { versao: 2, valor: 15 })).status, 200);
    assert.equal(await saldo(), 35.25);
    assert.equal((await enviar(`/fonadas/${pedido.id}`, 'PUT', { versao: 3, valor: 12.35 })).status, 200);
    assert.equal(await saldo(), 37.9);
    assert.equal((await enviar(`/fonadas/${pedido.id}`, 'PUT', { versao: 3, valor: 90 })).status, 409);
    const dia = pedido.data_pedido;
    for (const [rota, valor] of [['vendas', 12.35], ['recebimentos', 50.25]]) {
      const r = await enviar(`/relatorios/${rota}?inicio=${dia}&fim=${dia}&sistema=FONADA`, 'GET');
      assert.equal(r.status, 200); assert.equal(r.dados.fonada.quantidade, 1); assert.ok(Math.abs(r.dados.fonada.valorTotal - valor) < 0.001);
    }
    assert.equal((await enviar('/fonadas', 'POST', { ...payload, valor: 40, credito_operacao: randomUUID() })).status, 409);
    assert.equal(await saldo(), 37.9);
    const norm = await enviar('/fonadas', 'POST', { ...payload, usar_saldo: false, credito_operacao: randomUUID(), cobranca: dia, periodo: 'MANHÃ', pagou: 'NÃO' });
    assert.equal(norm.status, 201); assert.equal(Number(norm.dados.saldo_utilizado), 0); assert.equal(await saldo(), 37.9);
    const concorrentes = await Promise.all([1, 2].map(() => enviar('/fonadas', 'POST', { ...payload, valor: 30, credito_operacao: randomUUID() })));
    assert.deepEqual(concorrentes.map(r => r.status).sort(), [201, 409]); assert.equal(await saldo(), 7.9);
    assert.equal((await enviar(`/fonadas/${pedido.id}`, 'DELETE')).status, 200); assert.equal(await saldo(), 20.25);
    assert.equal((await enviar(`/fonadas/${pedido.id}`, 'DELETE')).status, 404); assert.equal(await saldo(), 20.25);
    const resumo = await enviar(`/clientes/${cliente.id}/resumo`, 'GET'); assert.equal(resumo.dados.creditos.saldo_reais, 20.25);
    await banco.iniciarBanco(); assert.equal(await saldo(), 20.25);
    const depositoOriginal = (await banco.pool.query("SELECT id FROM saldo_cliente WHERE cliente_id = $1 AND tipo = 'DEPOSITO' ORDER BY id LIMIT 1", [cliente.id])).rows[0].id;
    const cancelar = dados => enviar(`/clientes/${cliente.id}/saldo/${depositoOriginal}/cancelar`, 'POST', dados);
    const correcao = { valor: 5, motivo: 'Valor digitado a mais', operacao: randomUUID() };
    assert.equal((await cancelar({ ...correcao, motivo: '' })).status, 400);
    assert.equal((await cancelar({ ...correcao, valor: 50.25 })).status, 409);
    const repeticoes = await Promise.all([cancelar(correcao), cancelar(correcao)]);
    assert.deepEqual(repeticoes.map(r => r.status), [200, 200]); assert.equal(await saldo(), 15.25);
    assert.equal((await cancelar({ ...correcao, valor: 6 })).status, 409);
    const recebimentos = await enviar(`/relatorios/recebimentos?inicio=${dia}&fim=${dia}&sistema=FONADA`, 'GET');
    assert.equal(recebimentos.dados.fonada.valorTotal, 45.25);
    const novoDeposito = await enviar(`/clientes/${cliente.id}/saldo`, 'POST', { ...deposito, valor: 10, operacao: randomUUID() });
    const novoId = novoDeposito.dados.movimentos_saldo.find(m => m.tipo === 'DEPOSITO').id;
    const cancelamentos = await Promise.all([1, 2].map(() => enviar(`/clientes/${cliente.id}/saldo/${novoId}/cancelar`, 'POST', { valor: 10, motivo: 'Desistência', operacao: randomUUID() })));
    assert.deepEqual(cancelamentos.map(r => r.status).sort(), [200, 409]); assert.equal(await saldo(), 15.25);
    const historico = await carteira(banco.pool, cliente.id);
    assert.equal(historico.movimentos_saldo.filter(m => m.tipo === 'AJUSTE').length, 2);
    assert.equal(Number(historico.movimentos_saldo.find(m => m.id === novoId).restante_centavos), 0);
    await banco.iniciarBanco(); assert.equal(await saldo(), 15.25);

  } finally {
    if (servidor) await new Promise(resolve => servidor.close(resolve));
    if (banco) await banco.pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
});
