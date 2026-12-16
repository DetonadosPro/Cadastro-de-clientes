const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const consultas = [];
const linha = { pedido_id: 1, cliente_id: 1, senha_os: '123', cliente_nome: 'katia EMILLY', aniversariante: 'márcia', tema: 'Aniversário', dia_mensagem: '05/10/25', numero_mensagem: 1 };
let linhas = [linha];
let registros = [];
const banco = require.resolve('../src/db/database');
require.cache[banco] = { id: banco, filename: banco, loaded: true, exports: { db: { query: async (sql, valores) => {
  consultas.push({ sql, valores });
  if (sql.includes('FROM recall_registros')) return { rows: registros.filter(r => valores[1].includes(r.relacao_chave)) };
  if (sql.includes('recall_financeiro')) return { rows: [{id:9,cliente_id:1,os:'900',tipo:'AOVIVO',valor:90,data:'29/10/26',mensagens:1}] };
  return { rows: sql.includes('SELECT f.id pedido_id, f.cliente_id') ? linhas.map(l => ({...l})) : [] };
} } } };
const router = require('../src/routes/recall');

test('fila de 05/10/26 e busca devolvem nomes uniformes e preservam relação e histórico', async () => {
  const app = express(); app.use('/recall', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/recall`;
  try {
    const fila = await (await fetch(`${base}/fila?data=2026-10-05`)).json();
    assert.equal(fila.porDiaMensagem[0].clienteNome, 'KATIA EMILLY');
    assert.equal(fila.porDiaMensagem[0].aniversariante, 'MÁRCIA');
    assert.equal(fila.porDiaMensagem[0].ultimoPedido.os, '123');
    assert.equal(fila.porDiaMensagem[0].financeiro.valorTotal, 90);
    assert.equal(fila.porDiaMensagem[0].financeiro.proximaData, '29/10/26');
    assert.equal(fila.porDiaMensagem[0].financeiro.quantidadeMensagens, 1);
    for (const termo of ['márcia', 'MARCIA', 'Ma\u0301rcia']) {
      consultas.length = 0;
      const resultado = await (await fetch(`${base}/buscar?termo=${encodeURIComponent(termo)}`)).json();
      assert.equal(resultado.recebeuDe[0].aniversariante, 'MÁRCIA');
      const buscas = consultas.filter((q) => q.sql.includes('LIKE $1'));
      assert.equal(buscas.length, 2);
      for (const busca of buscas) {
        assert.equal(busca.valores[0], '%MARCIA%');
        assert.match(busca.sql, /normalize\(COALESCE/);
      }
    }
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('fila reúne pedidos antigos com e sem ficha, preserva seleção antiga e status da relação',async()=>{
 linhas=[{...linha,pedido_id:10,cliente_id:1,cliente_nome:'LEONARDO DIAS SILVA',aniversariante:'CLAUDINHA',dia_mensagem:'17/12/24'},
 {...linha,pedido_id:11,cliente_id:2,cliente_nome:'leonardo  dias silva',aniversariante:'claudinha',dia_mensagem:'17/12/25'},
 {...linha,pedido_id:12,cliente_id:null,cliente_nome:'LEONARDO DIAS SILVA',aniversariante:'CLAUDINHA',telefone:'34999998888',dia_mensagem:'17/12/23'}];
 registros=[{id:10,relacao_chave:'ID:2|PARA:CLAUDINHA',status:'INTERESSADO',data_referencia:'2026-12-17',atualizado_em:'2026-12-16T10:00:00Z'}];
 const app=express();app.use('/recall',router);const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try {
   const r=await fetch(`http://127.0.0.1:${server.address().port}/recall/fila?data=2026-12-17`);assert.equal(r.status,200);
   const fila=await r.json();assert.equal(fila.porDiaMensagem.length,1);
   const relacao=fila.porDiaMensagem[0];assert.equal(relacao.quantidade,3);assert.equal(relacao.ultimoPedido.pedidoId,11);
   assert.equal(relacao.registro.status,'INTERESSADO');assert.ok(relacao.chavesAnteriores.includes('ID:2|PARA:CLAUDINHA'));
   assert.equal(fila.resumo.oportunidades,1);
 }finally{await new Promise(resolve=>server.close(resolve));linhas=[linha];registros=[];}
});
