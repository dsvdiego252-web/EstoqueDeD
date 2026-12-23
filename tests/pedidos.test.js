import test from 'node:test';
import assert from 'node:assert/strict';
import {motor,aceitar,conferir,normalizar,transicao} from '../lib/pedidos.js';
import {servico} from '../lib/servico.js';
import {handle} from '../api/shopee.js';
import {assinar,agora,validarPush,guardar,ler,configurar,jsonShopee,token} from '../lib/shopee.js';
import {banco,config,camisa,dados,pedido,vinculo,form} from './fake.js';
const mapa={'100_31':vinculo};
const pendente=o=>transicao(null,normalizar(o,'55'),1);
const cheio=()=>({...structuredClone(dados),entradas:[{...dados.entradas[0],qtd:2}]});
async function iniciar(){
  const db=banco(), lista=[pedido()];
  const api={token:async()=>'fake',detalhes:async()=>lista};
  const s=servico(db,config,api);
  await s.raiz.set({inicio:1,token:'somente teste'});
  await db.doc(config.path).set(cheio());
  await s.importar(lista);await s.operar('vincular',form);
  return {db,lista,s,api};
}
test('ignora pedidos antigos, não pagos ou em cancelamento inicial',()=>{
  for(const status of ['UNPAID','IN_CANCEL','CANCELLED'])assert.equal(pendente(pedido('DD1025',status)),null);
  assert.equal(pendente({...pedido(),pay_time:0}),null);
  assert.equal(transicao(null,normalizar(pedido(),'55'),1800000000),null);
});
test('não armazena dados pessoais recebidos e preserva IDs de 64 bits',()=>{
  const x=pendente({...pedido(),recipient_address:{name:'Pessoa'},buyer_username:'alguem'});
  assert.ok(!JSON.stringify(x).includes('Pessoa')&&!JSON.stringify(x).includes('alguem'));
  assert.equal(jsonShopee('{"model_id":12345678901234567890}').model_id,'12345678901234567890');
});
test('vínculo, falta de peça e saldo após entrada, sem baixa até aceite',()=>{
  const p=pendente(pedido()),d=structuredClone(dados);
  assert.equal(conferir(d,p,{}).semVinculo.length,1);
  assert.equal(conferir(d,p,mapa).faltas.length,1);
  assert.throws(()=>aceitar(d,p,mapa,{}),/Aguardando/);
  d.entradas.push({...camisa,seq:2,qtd:1,data:'2026-12-03',custo:24});
  assert.equal(d.saidas.length,0);
  const r=aceitar(d,p,mapa,{cliente:'Teste',estado:'sp'});
  assert.equal(motor(r.estoque).saldo[form.peca],0);
  assert.equal(r.estoque.saidas[0].estado,'SP');
  assert.equal(r.estoque.saidas[0].lucroLiq.toFixed(2),'6.42');
  assert.equal(r.estoque.saidas[0].desconto,2);
  assert.equal(d.saidas.length,0);
});
test('soma variações, respeita contagem, rateia uma embalagem e gera sequências',()=>{
  const o=pedido();o.item_list[0].model_quantity_purchased=1;
  o.item_list.push({...o.item_list[0],model_id:32});
  const p=pendente(o),m={...mapa,'100_32':{...vinculo,estampa:'Sol'}};
  const d=cheio();d.ajustes=[{...camisa,qtdDepois:1,criadoEm:'2026-12-05',seq:5}];
  assert.throws(()=>aceitar(d,p,m,{}),/Aguardando/);
  d.ajustes[0].qtdDepois=2;
  const x=aceitar(d,p,m,{}).estoque;
  assert.deepEqual(x.saidas.map(s=>s.seq),[6,7]);
  assert.equal(x.saidas[1].estampa,'Sol');
  assert.equal(x.saidas[0].lucroLiq.toFixed(2),'10.42');
  assert.equal(motor(x).saldo[form.peca],0);
});
test('repetição de evento e aceites concorrentes não duplicam a venda',async()=>{
  const {db,s,lista}=await iniciar();await s.importar(lista);
  assert.equal((await s.painel()).pedidos.length,1);
  const res=await Promise.allSettled([s.operar('aceitar',form),s.operar('aceitar',form)]);
  assert.equal(res.filter(r=>r.status==='fulfilled').length,1);
  await s.importar(lista);
  assert.equal((await s.painel()).pedidos.length,0);
  assert.equal(db.store.get(config.path).saidas.length,1);
  assert.equal(db.store.has('estoque/dados'),false);
});
test('cancelamento na Shopee entre a exibição e o clique bloqueia o aceite',async()=>{
  const {s,lista,db}=await iniciar();
  lista[0].order_status='CANCELLED';lista[0].update_time++;
  await assert.rejects(s.operar('aceitar',form),/cancelado/);
  await s.importar([pedido()]);assert.equal((await s.painel()).pedidos.length,0);
  assert.equal(db.store.get(config.path).saidas.length,0);
});
test('cancelamento posterior alerta, sem estornar peça automaticamente',async()=>{
  const {s,db}=await iniciar();await s.operar('aceitar',form);
  const p=pedido('DD1025','CANCELLED',form.atualizacao+3);
  await s.importar([p]);assert.equal((await s.painel()).pedidos[0].fase,'revisar');
  await s.operar('resolver',{...form,atualizacao:p.update_time});await s.importar([p]);
  assert.equal((await s.painel()).pedidos.length,0);assert.equal(motor(db.store.get(config.path)).saldo[form.peca],0);
});
test('rejeita estoque e vínculo obsoletos e mantém dispensa de venda manual',async()=>{
  const {s,lista}=await iniciar();
  await assert.rejects(s.operar('aceitar',{...form,revisao:1}),/Estoque alterado/);
  await assert.rejects(s.operar('aceitar',{...form,vinculos:{}}),/Vínculo alterado/);
  await s.operar('ignorar',form);await s.importar(lista);assert.equal((await s.painel()).pedidos.length,0);
});
test('correção de lacunas avança o cursor sem perder a página com erro',async()=>{
  const {s,api}=await iniciar();
  await s.raiz.set({inicio:agora()-500},{merge:true});
  api.pagina=async(c,t,i,f,k)=>{if(k)throw Error('rede');return {nums:['DD1025'],proxima:'abc'}};
  await assert.rejects(s.sincronizar(),/rede/);assert.equal((await s.raiz.get()).data().trecho.cursor,'abc');
  api.pagina=async(c,t,i,f,k)=>{assert.equal(k,'abc');return {nums:[],proxima:''}};
  await s.sincronizar();assert.equal((await s.raiz.get()).data().trecho,null);
});
const env={SHOPEE_MODE:'sandbox',SHOPEE_PARTNER_ID:'1',SHOPEE_SHOP_ID:'55',SHOPEE_PARTNER_KEY:'fake',
  SHOPEE_ORIGIN:'https://teste.example',TOKEN_KEY:'01'.repeat(32),ESTOQUE_UID:'operador',FIREBASE_ADMIN_JSON:'{}'};
test('API exige autenticação, origem e ambiente, push exige assinatura válida',async()=>{
  const c=configurar(env);
  assert.throws(()=>configurar({...env,SHOPEE_MODE:'live'}));
  assert.equal((await handle(new Request(c.url+'?action=painel',{method:'POST'}),env)).status,403);
  assert.equal((await handle(new Request(c.url+'?action=painel',{method:'POST',headers:{origin:c.origin}}),env)).status,401);
  const raw='{"code":3}',sig=assinar(c.key,c.url+'?action=push|'+raw);
  assert.ok(validarPush(c,raw,sig));assert.ok(!validarPush(c,raw+' ',sig));
  const cipher=guardar(c,{access:'privado',exp:agora()+900});
  assert.equal(ler(c,cipher).access,'privado');
  const db=banco(),raiz=db.doc('integracoes/teste');await raiz.set({token:cipher});
  assert.equal(await token(c,db,raiz),'privado');
});
