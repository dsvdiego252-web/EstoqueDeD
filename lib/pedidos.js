// Mesmo critério de ajustes, custos e sequências do controle de estoque.
export function motor({entradas=[],saidas=[],ajustes=[]}) {
function infoTaxaCanal(canal) {
  if (canal === 'Shopee') return { pct: 0.20, fixa: 4.5, label: '20% + R$ 4,50' };
  if (canal === 'TikTok') return { pct: 0.16, fixa: 4.0, label: '10% comissão + 6% frete grátis + R$ 4,00' };
  return { pct: 0, fixa: 0, label: '' };
}

// custo da camisa: sempre o valor pago na entrada mais recente daquele modelo/cor/tamanho
// (não faz mais média entre compras antigas e novas — a última entrada vale pra tudo que
// tem em estoque daquele produto)
function custoMedioPonderado(modelo, cor, tamanho) {
  const ents = entradas.filter(e=>e.modelo===modelo && e.cor===cor && e.tamanho===tamanho);
  if (!ents.length) return 0;
  const maisRecente = ents.reduce((a,b) => b.data >= a.data ? b : a);
  return Number(maisRecente.custo) || 0;
}

function proximoSeq() {
  let max = 0;
  const checa = x => { if (Number.isFinite(x.seq) && x.seq > max) max = x.seq; };
  entradas.forEach(checa);
  saidas.forEach(s => { checa(s); if (s.devolucao) checa(s.devolucao); });
  ajustes.forEach(checa);
  return max + 1;
}

// o ajuste de estoque é uma contagem real: a partir dele o estoque daquela peça passa a ser
// exatamente qtdDepois, e tudo que foi lançado antes (entradas, vendas, ajustes antigos) é
// esquecido. Só contam as entradas/vendas lançadas depois do último ajuste — a ordem é decidida
// pelo "seq" (sequência interna, à prova de relógio desacertado); registros de antes dessa
// reforço só têm "criadoEm" (data/hora do aparelho), usado como alternativa só entre eles.
// Ajustes antigos (sem seq nem criadoEm) continuam somando a diferença (delta), porque nesses
// registros não dá pra saber a ordem em que as coisas foram lançadas.
function depoisDoAjuste(x, a) {
  if (!a) return true;
  if (Number.isFinite(x.seq) && Number.isFinite(a.seq)) return x.seq > a.seq;
  return !!(x.criadoEm && a.criadoEm && x.criadoEm > a.criadoEm);
}
function calcEstoque() {
  const chave = x => `${x.modelo}||${x.cor}||${x.tamanho}`;
  // ajustes são sempre adicionados no fim da lista, então o último da peça é o mais recente
  const ultimoAjuste = {};
  ajustes.forEach(a => { if (a.criadoEm) ultimoAjuste[chave(a)] = a; });

  const est = {};
  Object.entries(ultimoAjuste).forEach(([k, a]) => { est[k] = Number(a.qtdDepois) || 0; });
  const soma = (x, valor) => {
    const k = chave(x);
    const a = ultimoAjuste[k];
    if (a && !depoisDoAjuste(x, a)) return;
    est[k] = (est[k]||0) + valor;
  };
  entradas.forEach(e => soma(e, Number(e.qtd)));
  saidas.forEach(s => soma(s, -Number(s.qtd)));
  // devolução com "peça volta para o estoque": devolve a peça, contando a partir do momento da devolução
  saidas.forEach(s => {
    const d = s.devolucao;
    if (d && d.voltaEstoque) soma({modelo:s.modelo, cor:s.cor, tamanho:s.tamanho, criadoEm:d.criadoEm, seq:d.seq}, Number(s.qtd));
  });
  ajustes.forEach(a => { if (!a.criadoEm) soma(a, Number(a.delta)); });
  return est;
}
 return {saldo:calcEstoque(),seq:proximoSeq(),custo:custoMedioPonderado,taxa:infoTaxaCanal('Shopee')};
}

export const chave = p => [p.modelo,p.cor,p.tamanho].join('||');
export const ufs = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
export class Aviso extends Error {}
export function exigir(sim,msg){ if (!sim) throw new Aviso(msg); }
const texto=(s,n=120)=>String(s??'').trim().slice(0,n);
const centavos=x=>x!==null && x!=='' && Number.isFinite(Number(x)) ? Math.round(Number(x)*100) : -1;
const pagos=new Set(['READY_TO_SHIP','PROCESSED','SHIPPED','TO_CONFIRM_RECEIVE','COMPLETED','INVOICE_PENDING']);
const cancelados=new Set(['CANCELLED','CANCELED']);
const riscos=new Set(['IN_CANCEL','TO_RETURN','RETURNED','REFUNDED',...cancelados]);

// Guardamos somente campos necessários. Nenhum endereço, telefone ou CPF é copiado da resposta.
export function normalizar(o,loja) {
  const numero=texto(o.order_sn,50), status=texto(o.order_status,40);
  exigir(/^[A-Z0-9_-]{4,50}$/i.test(numero) && Number(o.update_time)>0,'Pedido sem número ou data de atualização.');
  const pagamento=Number(o.pay_time)||0;
  const itens=(o.item_list||[]).map(i=>{
    const anuncio=String(i.item_id), variacao=String(i.model_id??0);
    exigir(/^[1-9]\d*$/.test(anuncio)&&/^\d+$/.test(variacao),'Identificação de anúncio inválida.');
    const preco=centavos(i.model_original_price), liquido=centavos(i.model_discounted_price);
    return {id:anuncio+'_'+variacao,anuncio: texto(i.item_name,200),variacao:texto(i.model_name),
      qtd:Number(i.model_quantity_purchased)||0,preco,liquido};
  });
  const data=new Date((pagamento||Number(o.create_time)||Number(o.update_time))*1000)
    .toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'});
  return {id:loja+'_'+numero,numero,status,pagamento,data,atualizacao:Number(o.update_time),
    moeda:texto(o.currency,8),itens};
}
export function transicao(anterior,p,inicio){
  if(anterior && (anterior.atualizacao>p.atualizacao || anterior.fase==='ignorado' || anterior.fase==='cancelado')) return anterior;
  if(!anterior && (p.pagamento<inicio||!p.pagamento||!pagos.has(p.status)))return null;
  if(anterior?.fase==='aceito'||anterior?.fase==='revisar'){
    if(riscos.has(p.status)&&anterior.status!==p.status)
      return {...anterior,status:p.status,atualizacao:p.atualizacao,fase:'revisar'};
    return anterior;
  }
  if(anterior && p.atualizacao===anterior.atualizacao && riscos.has(anterior.status)&&!riscos.has(p.status))return anterior;
  if(cancelados.has(p.status))return {...anterior,status:p.status,atualizacao:p.atualizacao,fase:'cancelado'};
  const apto=pagos.has(p.status)&&p.pagamento>=inicio&&p.pagamento>0;
  return {...p,fase:apto?'pendente':'suspenso'};
}
export function conferir(d,p,mapa){
  const {saldo}=motor(d), grupos=new Map(), semVinculo=[], falhas=[];
  if(p.fase!=='pendente')falhas.push('Pedido indisponível para aceite');
  if(p.moeda!=='BRL'||!p.itens.length)falhas.push('Confira os dados na Shopee');
  for(const i of p.itens){
    if(!Number.isSafeInteger(i.qtd)||i.qtd<1||i.preco<i.liquido||i.liquido<=0)falhas.push('Preço ou quantidade para revisar');
    const v=mapa[i.id];
    if(!v || !Object.hasOwn(saldo,chave(v))){semVinculo.push(i.id);continue}
    const k=chave(v);
    if(!grupos.has(k))grupos.set(k,{...v,qtd:0,disponivel:saldo[k]});
    grupos.get(k).qtd+=i.qtd;
  }
  const faltas=[...grupos.values()].filter(g=>g.qtd>g.disponivel);
  const motivo=falhas[0]||(semVinculo.length?'Vincular variação':faltas.length?'Aguardando entrada':'');
  return {grupos,faltas,semVinculo,motivo};
}
export function vincular(d,peca,estampa){
  exigir(Object.hasOwn(motor(d).saldo,peca),'Selecione uma peça cadastrada.');
  const [modelo,cor,tamanho]=peca.split('||');
  exigir(modelo&&cor&&tamanho&&texto(estampa),'Informe a estampa.');
  return {modelo,cor,tamanho,estampa:texto(estampa)};
}
export function aceitar(d,p,mapa,form,agora=new Date().toISOString()){
  exigir(p?.fase==='pendente'&&pagos.has(p.status)&&p.pagamento>0,'Pedido já tratado ou suspenso.');
  exigir(!(d.saidas||[]).some(s=>s.origemPedido===p.id||String(s.obs||'').split(/[^a-zA-Z0-9_-]+/).includes(p.numero)),
    'Pedido já encontrado no histórico. Confira antes de dispensar.');
  const {motivo}=conferir(d,p,mapa);
  exigir(!motivo,motivo);
  const estado=texto(form.estado).toUpperCase(), cliente=texto(form.cliente);
  exigir(!estado||ufs.includes(estado),'UF inválida.');
  const {custo,taxa,seq}=motor(d), c=d.custos||{};
  const unidades=p.itens.reduce((s,i)=>s+i.qtd,0);
  const extras=Number(c.dtf||0)+Number(c.outros||0)+Number(c.outros2||0)+Number(c.embalagem||0)/unidades;
  const novas=p.itens.map((i,n)=>{
    const v=mapa[i.id],receita=i.liquido/100;
    const receitaCanal=receita-receita*taxa.pct-taxa.fixa;
    const lucroLiq=receitaCanal-custo(v.modelo,v.cor,v.tamanho)-extras;
    exigir(Number.isFinite(lucroLiq),'Confira os custos da peça.');
    return {...v,origemPedido:p.id,variacaoShopee:i.id,canal:'Shopee',qtd:i.qtd,
      preco:i.preco/100,desconto:(i.preco-i.liquido)/100,cliente,estado,data:p.data,
      obs:'Shopee #'+p.numero,lucroLiq,receitaCanal,unidadesPedido:unidades,seq:seq+n,criadoEm:agora};
  });
  return {pedido:{...p,fase:'aceito',aceitoEm:agora},
    estoque:{...d,saidas:[...(d.saidas||[]),...novas],revisao:(d.revisao||0)+1,atualizado:agora}};
}
