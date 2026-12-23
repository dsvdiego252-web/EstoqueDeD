import { createHmac, timingSafeEqual, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { Aviso, exigir } from './pedidos.js';
export const agora=()=>Math.floor(Date.now()/1000);
export const aleatorio=()=>randomBytes(32).toString('hex');
export const assinar=(k,s)=>createHmac('sha256',k).update(s).digest('hex');
export function igual(a,b){
  if(!a||!b)return false;
  const x=Buffer.from(a),y=Buffer.from(b);
  return x.length===y.length&&timingSafeEqual(x,y);
}
export function validarPush(c,raw,header){
  if(!/^[a-fA-F0-9]{64}$/.test(header||''))return false;
  // O corpo recebido não pode ser reserializado antes da validação.
  return ['|',''].some(sep=>igual(assinar(c.key,c.url+'?action=push'+sep+raw),header.toLowerCase()));
}
export function configurar(e){
  const live=e.SHOPEE_MODE==='live', mode=e.SHOPEE_MODE;
  const id=e.SHOPEE_PARTNER_ID,shop=e.SHOPEE_SHOP_ID,key=e.SHOPEE_PARTNER_KEY;
  const origin=e.SHOPEE_ORIGIN,uid=e.ESTOQUE_UID;
  exigir((live||mode==='sandbox')&&/^[1-9]\d*$/.test(id)&&/^[1-9]\d*$/.test(shop)&&
    Number.isSafeInteger(+shop)&&Number.isSafeInteger(+id)&&key&&uid&&e.FIREBASE_ADMIN_JSON&&
    /^https:\/\/[a-z0-9.-]+$/.test(origin)&&/^[a-f0-9]{64}$/i.test(e.TOKEN_KEY||''),
    'Integração desativada. Confira as variáveis do servidor.');
  exigir(!live||e.VERCEL_ENV==='production','Produção bloqueada fora da implantação principal.');
  return {mode,id,shop,key,origin,uid,url:origin+'/api/shopee',secret:Buffer.from(e.TOKEN_KEY,'hex'),
    path:live?'estoque/dados':'estoque/testeShopee',scope:mode+'_'+id+'_'+shop,
    host:live?'https://partner.shopeemobile.com':'https://partner.test-stable.shopeemobile.com'};
}
export function guardar(c,d){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',c.secret,iv);
  cipher.setAAD(Buffer.from(c.scope));
  const data=Buffer.concat([cipher.update(JSON.stringify(d)),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
}
export function ler(c,valor){
  const raw=Buffer.from(valor,'base64'),a=createDecipheriv('aes-256-gcm',c.secret,raw.subarray(0,12));
  a.setAAD(Buffer.from(c.scope));a.setAuthTag(raw.subarray(12,28));
  return JSON.parse(Buffer.concat([a.update(raw.subarray(28)),a.final()]).toString());
}
export function endereco(c,path,params={},token='',t=agora()){
  const sign=assinar(c.key,c.id+path+t+(token?token+c.shop:''));
  const qs=new URLSearchParams({...params,partner_id:c.id,timestamp:String(t),sign});
  if(token){qs.set('shop_id',c.shop);qs.set('access_token',token)}
  return c.host+path+'?'+qs.toString();
}
export function jsonShopee(raw){
  return JSON.parse(raw,(k,v,ctx)=>typeof v==='number'&&Number.isInteger(v)&&!Number.isSafeInteger(v)?ctx.source:v);
}
async function chamada(url,body){
  let r,d;
  try{
    r=await fetch(url,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(9000),
      ...(body?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})});
    d=jsonShopee(await r.text());
  }catch{throw new Aviso('Sem resposta válida da Shopee. Tente sincronizar novamente.')}
  if(!r.ok||d.error)throw new Aviso('Shopee recusou a consulta. Confira a autorização. Código '+String(d.error||r.status).replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,45));
  return d;
}
export async function credenciais(c,params){
  const path=params.code?'/api/v2/auth/token/get':'/api/v2/auth/access_token/get';
  const d=await chamada(endereco(c,path),{...params,partner_id:Number(c.id),shop_id:Number(c.shop)});
  exigir(d.access_token&&d.refresh_token&&Number(d.expire_in)>0,'Autorização incompleta. Reconecte a loja.');
  return guardar(c,{access:d.access_token,refresh:d.refresh_token,exp:agora()+Number(d.expire_in)});
}
export async function token(c,db,raiz){
  const lock=aleatorio();
  const t=await db.runTransaction(async tx=>{
    const estado=(await tx.get(raiz)).data();
    exigir(estado?.token,'Conecte a loja primeiro.');
    const tt=ler(c,estado.token);
    if(tt.exp>agora()+300)return tt;
    exigir(!(estado.ate>agora()),'Renovando autorização. Aguarde alguns segundos.');
    tx.update(raiz,{lock,ate:agora()+30});return {refresh:tt.refresh};
  });
  if(t.access)return t.access;
  let novo;
  try{novo=await credenciais(c,{refresh_token:t.refresh})}
  finally{
    await db.runTransaction(async tx=>{
      exigir((await tx.get(raiz)).data()?.lock===lock,'Autorização alterada. Atualize.');
      tx.update(raiz,{lock:null,ate:0,...(novo?{token:novo}:{})});
    });
  }
  return ler(c,novo).access;
}
export async function detalhes(c,access,nums){
  const url=endereco(c,'/api/v2/order/get_order_detail',{
    order_sn_list:nums.join(','),response_optional_fields:'item_list,pay_time',request_order_status_pending:'true'
  },access);
  const lista=(await chamada(url)).response?.order_list;
  exigir(Array.isArray(lista)&&nums.every(n=>lista.some(x=>x.order_sn===n)),'Detalhes incompletos na Shopee. Sincronize de novo.');
  return lista.filter(x=>nums.includes(x.order_sn));
}
export async function pagina(c,access,inicio,fim,cursor){
  const url=endereco(c,'/api/v2/order/get_order_list',{time_range_field:'update_time',
    time_from:inicio,time_to:fim,page_size:40,cursor,request_order_status_pending:'true'},access);
  const d=(await chamada(url)).response;
  exigir(Array.isArray(d?.order_list)&&(!d.more||d.next_cursor&&d.next_cursor!==cursor),'Lista de pedidos incompleta.');
  return {nums:[...new Set(d.order_list.map(o=>o.order_sn))],proxima:d.more?d.next_cursor:''};
}
