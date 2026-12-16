const test = require('node:test');
const assert = require('node:assert/strict');
const { consolidarRelacoes } = require('../src/utils/relacoesRecall');
const { anexarFinanceiroRecall } = require('../src/utils/recallFinanceiro');
const { anexarMensagensEmHaver } = require('../src/utils/recallMensagensEmHaver');
const { agruparAoVivo } = require('../src/utils/recallAoVivo');
const grupo = (id, nome = 'JOSÉ DA SILVA', para = 'MÁRCIA') => ({relacaoChave:`ID:${id}|PARA:MARCIA`,clienteId:id,clienteNome:nome,aniversariante:para,telefone:'34999999999',historico:[{pedidoId:id,os:String(id),mensagem:1,data:'17/12/25'}]});
test('reúne o mesmo par com acentos, espaços, telefones e cadastros diferentes sem perder históricos',()=>{
 const linhas=[grupo(1),{...grupo(2,' jose  da silva ','marcia'),telefone:'34988888888'}, {...grupo(null,'José da Silva','Marcia'),relacaoChave:'NOME:JOSE-DA-SILVA:123|PARA:MARCIA',historico:[{pedidoId:3,mensagem:2,data:'17/12/24'}]}];
 const resultado=consolidarRelacoes(linhas);
 assert.equal(resultado.length,1);assert.equal(resultado[0].quantidade,3);
 assert.deepEqual(resultado[0].clienteIds,[1,2]);assert.equal(resultado[0].ultimoPedido.pedidoId,2);
 assert.equal(resultado[0].chavesAnteriores.length,3);
 assert.equal(consolidarRelacoes([...linhas,grupo(4,'OUTRA PESSOA'),grupo(5,'JOSÉ DA SILVA','OUTRO DESTINO')]).length,3);
 assert.equal(consolidarRelacoes([grupo(1),grupo(1)]).at(0).quantidade,1);
});
test('financeiro soma todos os cadastros da relação e haver preserva a ficha de cada pedido',async()=>{
 const grupos=consolidarRelacoes([grupo(1),grupo(2)]);
 const financeiro=await anexarFinanceiroRecall(grupos,async(sql,[ids])=>{assert.deepEqual(ids,[1,2]);return {rows:[{id:10,cliente_id:1,tipo:'FONADA',valor:12,mensagens:1},{id:20,cliente_id:2,tipo:'AOVIVO',valor:50,mensagens:1}]};});
 assert.equal(financeiro[0].financeiro.valorTotal,62);
 const haver=await anexarMensagensEmHaver(grupos,async()=>({rows:[{id:11,cliente_id:1,valor:0,creditos_usados:1},{id:22,cliente_id:2,valor:0,creditos_usados:1}]}));
 assert.deepEqual(haver[0].mensagensEmHaver.map(p=>p.clienteId),[1,2]);
});
test('Ao Vivo empilha mesmo par com cadastros diferentes e mantém comemorações distintas',()=>{
 const pedido={id:1,cliente_id:1,cliente_nome:'JOSÉ DA SILVA',para:'MARCIA',dia_entrega:'17/12/25',tema_1:'ANIVERSÁRIO',cliente_whatsapp:'34999999999'};
 const itens=agruparAoVivo([pedido,{...pedido,id:2,cliente_id:2},{...pedido,id:3,tema_1:'ANIV CASAMENTO'}],'2026-12-17');
 assert.equal(itens.length,2);assert.equal(itens.find(i=>i.ocasiao==='ANIVERSARIO').quantidade,2);
});
