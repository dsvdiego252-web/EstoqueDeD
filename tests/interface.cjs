// Executar na raiz do projeto com Playwright e Chrome instalados.
// Toda requisição é interceptada. Nenhum dado é enviado à Shopee ou ao Firebase.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const {banco,config,dados,pedido}=await import('./fake.js');
 const {servico}=await import('../lib/servico.js');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 for(const somente of [false,true])for(const width of [390,1280]){
  const p=await browser.newPage({viewport:{width,height:940},locale:'pt-BR',serviceWorkers:'block'});
  const acoes=[];
  const errors=[];p.on('pageerror',e=>{console.error(e);errors.push(e.message)});
  p.setDefaultTimeout(5000);
  const db=banco(),lista=[pedido()];
  const s=servico(db,config,{token:async()=>'demo',pagina:async()=>({nums:[],proxima:''}),detalhes:async()=>lista});
  await s.raiz.set({inicio:1,token:'demo',ultima:Math.floor(Date.now()/1000)});
  await db.doc(config.path).set(dados);await s.importar(lista);
  await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),a=u.searchParams.get('action');
   const js=body=>route.fulfill({body,contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'}});
   if(u.pathname.endsWith('firebase-app.js'))return js('export const initializeApp=()=>({});');
   if(u.pathname.endsWith('firebase-auth.js'))return js(`
     export const getAuth=()=>({currentUser:{getIdToken:async()=>'demo'}});
     export const onAuthStateChanged=(a,cb)=>cb(a.currentUser),signOut=()=>{},signInWithEmailAndPassword=()=>{};
   `);
   if(u.pathname.endsWith('firebase-firestore.js'))return js(`
     export const getFirestore=()=>({}),doc=(db,c,id)=>id;
     export async function onSnapshot(id,cb){
       if(id!=='testeShopee')throw Error('estoque errado');
       window.mockUpdate=async()=>{const d=await (await fetch('/mock')).json();cb({data:()=>d})};
       await window.mockUpdate();
     }
     export async function setDoc(id,d){
       if(id!=='testeShopee')throw Error('estoque errado');
       await fetch('/mock',{method:'POST',body:JSON.stringify(d)});await window.mockUpdate();
     }
   `);
   if(u.origin!=='https://estoque.example')return route.abort();
   if(u.pathname==='/mock'){
    if(req.method()==='POST')await db.doc(config.path).set(JSON.parse(req.postData()));
    return route.fulfill({json:db.store.get(config.path)});
   }
   if(u.pathname==='/api/shopee'){
    try{
     acoes.push(a);
     if(a==='config'||(somente&&a==='painel'))return route.fulfill({json:{modo:'sandbox',somenteEstoque:somente}});
     if(a==='painel')return route.fulfill({json:await s.painel()});
     if(a==='sincronizar')return route.fulfill({json:{mais:false}});
     await s.operar(a,req.postDataJSON());
     return route.fulfill({json:{ok:true}});
    }catch(e){console.error(e);return route.fulfill({status:409,json:{erro:e.message}})}
   }
   if(u.pathname==='/icons/logo-header.png')return route.fulfill({body:fs.readFileSync('icons/logo-header.png'),contentType:'image/png'});
   if(u.pathname==='/')return route.fulfill({body:fs.readFileSync('index.html'),contentType:'text/html; charset=utf-8'});
   if(['/pendentes.js','/lib/pedidos.js'].includes(u.pathname))return js(fs.readFileSync(u.pathname.slice(1)));
   return route.fulfill({status:204});
  });
  await p.goto('https://estoque.example/#pendentes');
  if(somente){
    await p.waitForSelector('#sh-lista:visible');
    assert.match(await p.innerText('#sh-lista'),/dados fictícios/);
    assert.equal(await p.isVisible('#sh-connect'),false);
    assert.equal(await p.isVisible('#sh-sync'),false);
    assert.deepEqual(acoes,['config','painel']);
    assert.deepEqual(errors,[]);console.log('Teste isolado OK',width);await p.close();continue;
  }
  await p.waitForSelector('[data-sh="vincular"]');
  const btn=p.locator('[data-sh=aceitar]');
  assert.ok(await btn.isDisabled());
  await p.selectOption('[data-campo=peca]','Oversized||Preta||G');
  await p.fill('[data-campo=estampa]','Floral');await p.click('[data-sh=vincular]');
  await p.waitForSelector('[data-sh=entrar]');
  await p.fill('[data-campo=cliente]','Nome teste');await p.selectOption('[data-campo=estado]','SP');
  const medidas=await p.evaluate(()=>[innerWidth,document.documentElement.scrollWidth,Array.from(document.querySelectorAll('body *')).filter(n=>n.getBoundingClientRect().right>innerWidth+1&&!n.closest('.summary,.tabs-bar,.table-scroll')).map(n=>[n.tagName,n.id,n.className,n.getBoundingClientRect().right]).slice(0,15)]);
  assert.equal(medidas[1],medidas[0],JSON.stringify(medidas));
  if(process.env.DD_QA)await p.screenshot({path:process.env.DD_QA+width+'.png',fullPage:true});
  await p.click('[data-sh=entrar]');assert.equal(await p.inputValue('#ent-qtd'),'1');
  assert.equal(await p.inputValue('#ent-cor'),'Preta');await p.click('#btn-add-entrada');
  await p.waitForSelector('[data-sh=aceitar]:enabled');
  assert.equal(db.store.get(config.path).saidas.length,0);
  assert.equal(await p.inputValue('[data-campo=cliente]'),'Nome teste');
  await btn.click();await p.waitForSelector('[data-sh=aceitar]',{state:'detached'});
  await p.evaluate(()=>window.mockUpdate());
  const final=db.store.get(config.path);
  assert.equal(final.saidas.length,1);assert.equal(final.saidas[0].estado,'SP');assert.equal(final.saidas[0].qtd,2);
  assert.equal(await p.textContent('#sc-saida'),'2');
  await p.click('[data-sh=historico]');assert.match(await p.innerText('#tbody-saidas'),/DD1025/);
  assert.deepEqual(errors,[]);console.log('Fluxo OK',width);await p.close();
 }
 } finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
