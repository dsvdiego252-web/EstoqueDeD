import { Aviso, exigir } from '../lib/pedidos.js';
import { agora, aleatorio, assinar, configurar, credenciais, endereco, igual, validarPush } from '../lib/shopee.js';
import { servico } from '../lib/servico.js';

const headers={'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(data,status=200,h={})=>Response.json(data,{status,headers:{...headers,...h}});
let runtime;
async function iniciar(somenteEstoque){
  const {initializeApp,cert}=await import('firebase-admin/app');
  const {getAuth}=await import('firebase-admin/auth');
  // O teste de login só verifica a assinatura e o projeto do ID token.
  // Nenhuma credencial de serviço ou conexão administrativa com o banco.
  if(somenteEstoque){
    const app=initializeApp({projectId:'dd-personalizacoes'},'teste-login');
    return {auth:getAuth(app)};
  }
  const {getFirestore}=await import('firebase-admin/firestore');
  const conta=JSON.parse(process.env.FIREBASE_ADMIN_JSON);
  exigir(conta.project_id==='dd-personalizacoes','Projeto Firebase incorreto.');
  const app=initializeApp({credential:cert(conta)});
  return {db:getFirestore(app),auth:getAuth(app)};
}
const cookie=(s,duracao)=>'__Host-shopee='+s+'; Max-Age='+duracao+'; Path=/; HttpOnly; Secure; SameSite=Lax';
export async function handle(req,env=process.env,obter=()=>runtime??=iniciar(env.ESTOQUE_SOMENTE==='1')){
  try{
    const u=new URL(req.url),q=u.searchParams,a=q.get('action')||'';
    // Opção explícita e exclusiva da prévia. Não usar como fallback se faltar uma chave.
    const somente=env.ESTOQUE_SOMENTE==='1';
    if(somente){
      exigir(env.VERCEL_ENV==='preview'&&env.SHOPEE_MODE==='sandbox'&&
        env.ESTOQUE_UID?.trim()&&env.SHOPEE_ORIGIN===u.origin&&u.protocol==='https:',
        'Confira o ambiente de teste e a conta autorizada.');
      if(a!=='config'&&a!=='painel')return json({erro:'Shopee desativada neste teste.'},403);
    }
    const c=somente?{mode:'sandbox',uid:env.ESTOQUE_UID,origin:env.SHOPEE_ORIGIN}:configurar(env);
    if(a==='config')return json({modo:c.mode,somenteEstoque:somente});
    if(a==='push'){
      if(req.method!=='POST')return json({},405);
      const raw=await req.text();
      if(raw.length>100000||!validarPush(c,raw,req.headers.get('authorization')))return json({},401);
      const p=JSON.parse(raw);
      if(Number(p.code)===3&&String(p.shop_id)===c.shop){
        const {db}=await obter();
        await servico(db,c).atualizar(p.data?.ordersn??p.data?.order_sn);
      }
      return new Response(null,{status:200,headers});
    }
    if(a==='cron'){
      if(!env.CRON_SECRET||!igual(req.headers.get('authorization'),'Bearer '+env.CRON_SECRET))return json({},401);
      const {db}=await obter();
      return json({mais:await servico(db,c).sincronizar()});
    }
    if(a==='callback'){
      const state=q.get('state'),code=q.get('code');
      const valor=(req.headers.get('cookie')||'').split(/; */).find(k=>k.startsWith('__Host-shopee='))?.split('=')[1];
      exigir(igual(state,valor)&&q.get('shop_id')===c.shop&&code&&code.length<=512,'Sessão vencida ou loja diferente. Conecte novamente.');
      const {db}=await obter(),{raiz}=servico(db,c);
      await db.runTransaction(async tx=>{
        const d=(await tx.get(raiz)).data();
        exigir(d?.validade>agora()&&igual(d.nonce,assinar(c.key,state)),'Pedido de autorização vencido.');
        tx.update(raiz,{nonce:null,validade:0});
      });
      const token=await credenciais(c,{code});
      await db.runTransaction(async tx=>{
        const anterior=(await tx.get(raiz)).data();
        tx.set(raiz,{token,lock:null,ate:0,inicio:anterior.inicio||agora()},{merge:true});
      });
      return new Response(null,{status:303,headers:{...headers,Location:c.origin+'/#pendentes','Set-Cookie':cookie('',0)}});
    }
    if(req.method!=='POST'||req.headers.get('origin')!==c.origin)return json({},403);
    const bearer=req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    if(!bearer)return json({erro:'Entre com a conta autorizada.'},401);
    const {db,auth}=await obter();
    const usuario=await auth.verifyIdToken(bearer,!somente).catch(()=>null);
    if(usuario?.uid!==c.uid)return json({erro:'Conta sem acesso à D&D.'},403);
    if(somente)return json({modo:'sandbox',somenteEstoque:true});
    const s=servico(db,c);
    const raw=await req.text();
    exigir(raw.length<65536,'Envio muito grande.');
    const form=JSON.parse(raw||'{}');
    if(a==='conectar'){
      const state=aleatorio(),redirect=c.url+'?action=callback&state='+state;
      await s.raiz.set({nonce:assinar(c.key,state),validade:agora()+600},{merge:true});
      return json({url:endereco(c,'/api/v2/shop/auth_partner',{redirect})},200,{'Set-Cookie':cookie(state,600)});
    }
    if(a==='painel')return json(await s.painel());
    if(a==='sincronizar')return json({mais:await s.sincronizar()});
    if(['vincular','aceitar','ignorar','resolver'].includes(a)){
      await s.operar(a,form);
      return json({ok:true});
    }
    return json({},404);
  }catch(e){
    if(e instanceof Aviso)return json({erro:e.message},409);
    // Nunca registrar a URL, corpo do pedido ou material de autorização em logs.
    console.error('Falha interna na integração',e?.name||'Erro');
    return json({erro:'Operação não confirmada. Atualize a lista antes de tentar novamente.'},503);
  }
}
export default {fetch:request=>handle(request)};
