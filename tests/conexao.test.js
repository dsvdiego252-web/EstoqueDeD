import assert from 'node:assert/strict';
import test from 'node:test';
import {handle} from '../api/shopee.js';
import {agora,assinar,configurar,ler} from '../lib/shopee.js';
import {banco,pedido,config} from './fake.js';

const env={SHOPEE_MODE:'sandbox',SHOPEE_PARTNER_ID:'1',SHOPEE_SHOP_ID:'55',SHOPEE_PARTNER_KEY:'fake',
 SHOPEE_ORIGIN:'https://teste.example',TOKEN_KEY:'02'.repeat(32),ESTOQUE_UID:'op',FIREBASE_ADMIN_JSON:'{}'};
test('teste de login fica isolado da produção, do servidor de dados e da Shopee',async()=>{
  const c={ESTOQUE_SOMENTE:'1',VERCEL_ENV:'preview',SHOPEE_MODE:'sandbox',
    SHOPEE_ORIGIN:'https://teste.example',ESTOQUE_UID:'operador'};
  const auth={verifyIdToken:async t=>{if(t==='invalido')throw Error();return {uid:t}}};
  const pedir=(a,modo=c,user='operador',origin=c.SHOPEE_ORIGIN)=>handle(new Request(
    c.SHOPEE_ORIGIN+'/api/shopee?action='+a,{method:'POST',
      headers:{origin,authorization:'Bearer '+user}}),modo,async()=>({auth}));
  for(const acao of ['config','painel']){
    assert.deepEqual(await (await pedir(acao)).json(),{modo:'sandbox',somenteEstoque:true});
    for(const alteracao of [{VERCEL_ENV:'production'},{SHOPEE_MODE:'live'},
      {ESTOQUE_UID:''},{ESTOQUE_SOMENTE:''},{SHOPEE_ORIGIN:'https://outro.example'}])
      assert.equal((await pedir(acao,{...c,...alteracao})).status,409);
  }
  for(const acao of ['aceitar','conectar','callback','cron','push','sincronizar','vincular'])
    assert.equal((await pedir(acao)).status,403);
  for(const user of ['invalido','outraConta'])
    assert.equal((await pedir('painel',c,user)).status,403);
  assert.equal((await pedir('painel',c,'operador','https://outro.example')).status,403);
});
test('conectar, validar estado e loja, renovar tokens e processar push sem gravar venda',async t=>{
  const db=banco(),c=configurar(env), runtime=async()=>({db,auth:{verifyIdToken:async tok=>({uid:tok})}});
  const send=(url,params)=>handle(new Request(url,params),env,runtime);
  const post=uid=>send(c.url+'?action=conectar',{method:'POST',headers:{origin:c.origin,authorization:'Bearer '+uid}});
  assert.equal((await post('outro')).status,403);
  const r=await post('op'),cookie=r.headers.get('set-cookie').split(';')[0];
  const destino=new URL((await r.json()).url);
  assert.equal(destino.pathname,'/api/v2/shop/auth_partner');
  const callback=destino.searchParams.get('redirect')+'&code=simulado';
  assert.equal((await send(callback+'&shop_id=44',{headers:{cookie}})).status,409);
  assert.equal((await send(callback+'&shop_id=55')).status,409);
  let chamadas=[];
  t.mock.method(globalThis,'fetch',async(href,opts)=>{
    const u=new URL(href);
    assert.equal(u.origin,c.host);
    chamadas.push(u.pathname);
    if(u.pathname==='/api/v2/auth/token/get'){
      assert.equal(JSON.parse(opts.body).shop_id,55);
      return Response.json({access_token:'curto',refresh_token:'r',expire_in:15});
    }
    if(u.pathname==='/api/v2/auth/access_token/get'){
      assert.equal(JSON.parse(opts.body).refresh_token,'r');
      return Response.json({access_token:'longo',refresh_token:'r2',expire_in:14400});
    }
    assert.equal(u.pathname,'/api/v2/order/get_order_detail');
    assert.equal(u.searchParams.get('access_token'),'longo');
    return Response.json({response:{order_list:[pedido('DD1025','READY_TO_SHIP',agora()+5)]}});
  });
  const ok=await send(callback+'&shop_id=55',{headers:{cookie}});
  assert.equal(ok.status,303);
  assert.equal((await send(callback+'&shop_id=55',{headers:{cookie}})).status,409);
  const push=c.url+'?action=push',body=JSON.stringify({code:3,shop_id:55,data:{ordersn:'DD1025'}});
  const headers={authorization:assinar(c.key,push+'|'+body)};
  assert.equal((await send(push,{method:'POST',headers,body:body+' '})).status,401);
  for(let i=0;i<2;i++)assert.equal((await send(push,{method:'POST',headers,body})).status,200);
  const base='integracoes/'+config.scope;
  assert.equal(ler(c,db.store.get(base).token).refresh,'r2');
  assert.equal(chamadas.filter(p=>p.includes('access_token/get')).length,1);
  assert.equal(db.store.get(base+'/pedidos/DD1025').fase,'pendente');
  assert.equal(db.store.has(config.path),false);
  assert.equal(db.store.has('estoque/dados'),false);
  const painel=await send(c.url+'?action=painel',{method:'POST',headers:{origin:c.origin,authorization:'Bearer op'}});
  const d=await painel.json();assert.equal(d.pedidos.length,1);assert.equal(d.token,undefined);
});
