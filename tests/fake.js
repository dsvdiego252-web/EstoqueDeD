// Adaptador somente para testes. Serializa transações e aplica o lote após sucesso.
export function banco(){
  const store=new Map();
  const doc=path=>({
    path,
    async set(value,options){store.set(path,structuredClone(options?.merge?{...store.get(path),...value}:value))},
    async get(){const value=structuredClone(store.get(path));return {data:()=>value}},
    collection(name){
      const prefix=path+'/'+name+'/';
      return {doc:n=>doc(prefix+n),where:(campo,op,lista)=>({
        async get(){return {docs:[...store].filter(([k,v])=>k.startsWith(prefix)&&lista.includes(v[campo]))
          .map(([,v])=>({data:()=>structuredClone(v)}))}}
      })};
    }
  });
  let fila=Promise.resolve();
  function runTransaction(fn){
    const run=fila.then(async()=>{
      const ops=[];
      const answer=await fn({get:r=>r.get(),getAll:(...rs)=>Promise.all(rs.map(r=>r.get())),
        set:(...args)=>ops.push(args),update:(r,d)=>ops.push([r,d,{merge:true}])});
      for(const [r,d,o] of ops)await r.set(d,o);
      return answer;
    });
    fila=run.catch(()=>{});
    return run;
  }
  return {doc,runTransaction,store};
}
export const config={scope:'sandbox_1_55',path:'estoque/testeShopee',shop:'55',mode:'sandbox'};
export const camisa={modelo:'Oversized',cor:'Preta',tamanho:'G'};
export const dados={entradas:[{...camisa,seq:1,qtd:1,custo:20,fornecedor:'Teste',data:'2026-12-01',frete:0}],
  ajustes:[],saidas:[],custos:{dtf:4,embalagem:2},revisao:0};
export function pedido(numero='DD1025',status='READY_TO_SHIP',t=1797994800){
  return {order_sn:numero,order_status:status,pay_time:t-2,update_time:t,currency:'BRL',
    item_list:[{item_id:100,model_id:31,item_name:'Camiseta Floral',model_name:'Preta, G',
      model_original_price:51.90,model_discounted_price:49.90,model_quantity_purchased:2}]};
}
export const vinculo={...camisa,estampa:'Floral'};
export const form={numero:'DD1025',atualizacao:1797994800,revisao:0,item:'100_31',peca:'Oversized||Preta||G',
  estampa:'Floral',vinculos:{'100_31':JSON.stringify(['Oversized','Preta','G','Floral'])}};
