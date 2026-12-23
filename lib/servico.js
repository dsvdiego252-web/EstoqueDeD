import { aceitar, exigir, normalizar, transicao, vincular } from './pedidos.js';
import { agora, token, pagina, detalhes } from './shopee.js';

export function servico(db,c,api={token,pagina,detalhes}){
  const raiz=db.doc('integracoes/'+c.scope), estoque=db.doc(c.path);
  const pedidos=raiz.collection('pedidos'), vinculos=raiz.collection('dados').doc('vinculos');
  const acesso=()=>api.token(c,db,raiz);
  async function importar(lista){
    const inicio=(await raiz.get()).data()?.inicio;
    exigir(inicio,'Conecte a loja primeiro.');
    const linhas=lista.map(x=>normalizar(x,c.shop));
    if(!linhas.length)return;
    await db.runTransaction(async tx=>{
      const refs=linhas.map(p=>pedidos.doc(p.numero));
      const docs=await tx.getAll(...refs);
      linhas.forEach((p,i)=>{
        const antes=docs[i].data(),depois=transicao(antes,p,inicio);
        if(depois&&antes!==depois) tx.set(refs[i],depois);
      });
    });
  }
  async function atualizar(numero){
    exigir(/^[A-Z0-9_-]{4,50}$/i.test(numero),'Número inválido.');
    await importar(await api.detalhes(c,await acesso(),[numero]));
  }
  async function sincronizar(){
    const t=await acesso(), doc=(await raiz.get()).data();
    const limite=agora(), checkpoint=doc.ultima||doc.inicio;
    let trecho=doc.trecho||null;
    if(!trecho&&checkpoint>=limite)return false;
    for(let n=0;n<3;n++){
      const ini=trecho?.ini??Math.max(doc.inicio,checkpoint-600);
      const fim=trecho?.fim??Math.min(limite,ini+86400*10);
      const {nums,proxima}=await api.pagina(c,t,ini,fim,trecho?.cursor||'');
      if(nums.length)await importar(await api.detalhes(c,t,nums));
      const novo=proxima?{ini,fim,cursor:proxima}:null;
      const ok=await db.runTransaction(async tx=>{
        const atual=(await tx.get(raiz)).data();
        if((atual.ultima||atual.inicio)!==checkpoint||(atual.trecho?.cursor||'')!==(trecho?.cursor||''))return false;
        tx.update(raiz,{trecho:novo,...(!novo?{ultima:fim}:{})});return true;
      });
      if(!ok)return true;
      if(!novo)return fim<limite;
      trecho=novo;
    }
    return true;
  }
  async function painel(){
    const [base,mapa,fila]=await Promise.all([raiz.get(),vinculos.get(),
      pedidos.where('fase','in',['pendente','suspenso','revisar']).get()]);
    const {token,inicio,ultima}=base.data()||{};
    return {conectado:!!token,inicio:inicio||0,ultima:ultima||0,modo:c.mode,
      vinculos:mapa.data()||{},pedidos:fila.docs.map(x=>x.data()).sort((a,b)=>a.pagamento-b.pagamento)};
  }
  async function operar(acao,f){
    const numero=String(f.numero||'');
    exigir(/^[A-Z0-9_-]{4,50}$/i.test(numero),'Pedido inválido.');
    // Nunca aceitar só com o que estava aberto no celular.
    if(acao==='aceitar')await atualizar(numero);
    await db.runTransaction(async tx=>{
      const ref=pedidos.doc(numero),p=(await tx.get(ref)).data();
      exigir(p,'Pedido não localizado.');
      if(acao==='resolver'){
        exigir(p.fase==='revisar'&&p.atualizacao===f.atualizacao,'Alerta alterado.');
        tx.update(ref,{fase:'aceito',revisadoEm:agora()});return;
      }
      exigir(p.fase==='pendente','Pedido tratado, suspenso ou cancelado. Atualize a lista.');
      exigir(p.atualizacao===f.atualizacao,'Pedido alterado na Shopee. Revise os itens antes do aceite.');
      if(acao==='ignorar'){
        tx.update(ref,{fase:'ignorado',ignoradoEm:agora()});return;
      }
      const d=(await tx.get(estoque)).data();
      exigir(d,'Cadastre a entrada no estoque antes de vincular.');
      const mapa=(await tx.get(vinculos)).data()||{};
      if(acao==='vincular'){
        exigir(p.itens.some(i=>i.id===f.item),'Variação desconhecida.');
        const v=vincular(d,f.peca,f.estampa);
        tx.set(vinculos,{[f.item]:v},{merge:true});return;
      }
      exigir(acao==='aceitar','Ação indisponível.');
      exigir((d.revisao||0)===f.revisao,'Estoque alterado em outro aparelho. Confira e tente novamente.');
      exigir(p.itens.every(i=>mapa[i.id]&&f.vinculos?.[i.id]===JSON.stringify([mapa[i.id].modelo,mapa[i.id].cor,mapa[i.id].tamanho,mapa[i.id].estampa])),
        'Vínculo alterado. Confira novamente.');
      const r=aceitar(d,p,mapa,f);
      tx.update(estoque,{saidas:r.estoque.saidas,revisao:r.estoque.revisao,atualizado:r.estoque.atualizado});
      tx.set(ref,r.pedido);
    });
  }
  return {raiz,importar,atualizar,sincronizar,painel,operar};
}
