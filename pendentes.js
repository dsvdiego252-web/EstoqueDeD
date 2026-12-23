import { conferir, chave, motor, ufs } from './lib/pedidos.js';

export function criarFila({api,estoque,fmt,fmtData,esc,hoje,custo,fornecedor,toast}){
  const el=id=>document.getElementById(id), tela=el('tab-pendentes'), lista=el('sh-lista');
  const aba=nome=>{
    const b=document.querySelector('[data-tab="'+nome+'"]');
    b.click(); b.scrollIntoView({block:'nearest',inline:'nearest'});
    el('tab-'+nome).scrollIntoView({block:'start'});
  };
  let dados=null, ocupado=false, volta='', versao=0;
  const rascunhos=new Map();
  function bloco(p,d,mapa,opcoes){
    const {motivo,grupos,faltas}=conferir(d,p,mapa);
    const revisar=p.fase==='revisar', pendente=p.fase==='pendente';
    const total=p.itens.reduce((s,i)=>s+i.liquido*i.qtd,0)/100;
    const label=revisar?'Revisar venda aceita':pendente?motivo||'Pronta para aceite':'Pedido suspenso';
    const r=rascunhos.get(p.numero)||{};
    const linhas=p.itens.map((i,n)=>{
      const v=mapa[i.id],g=v&&grupos.get(chave(v));
      const falta=g?g.qtd-g.disponivel:0;
      const op=pendente?'<details '+(!g?'open':'')+'><summary>'+(g?'Alterar vínculo':'Vincular anúncio ao estoque')+'</summary>'+
        '<div class="sh-inputs"><label>Peça no estoque<select data-campo="peca"><option value="">Selecione a peça</option>'+
        opcoes.map(k=>'<option value="'+esc(k)+'" '+(v&&chave(v)===k?'selected':'')+'>'+esc(k.split('||').join(' · '))+'</option>').join('')+
        '</select></label><label>Estampa<input data-campo="estampa" maxlength="120" placeholder="Ex. Floral" value="'+esc(v?.estampa||'')+'"></label>'+
        '<button class="btn sh-alt" data-sh="vincular">Salvar vínculo</button></div>'+
        '<small>Vale para os próximos pedidos desta variação. Se a peça ainda não existe, cadastre-a em Entradas.</small></details>':'';
      return '<div class="sh-row" data-n="'+n+'"><div class="sh-line"><div><strong>'+esc(i.anuncio)+'</strong><small>'+esc(i.variacao||'Sem variação')+' · '+esc(i.id.replace('_',' / '))+'</small></div>'+
        '<div><strong>'+(v?esc([v.modelo,v.cor,v.tamanho].join(' · ')):'Sem vínculo')+'</strong><small>'+esc(v?.estampa||'')+(g?' · Estoque '+g.disponivel+(falta>0?' · '+(falta===1?'Falta 1 peça':'Faltam '+falta+' peças'):''):'')+'</small></div>'+
        '<div><strong>'+i.qtd+' × '+fmt(i.liquido/100)+'</strong><small>Desconto por unidade · '+fmt((i.preco-i.liquido)/100)+'</small></div></div>'+op+'</div>';
    }).join('');
    const extras=pendente?'<div class="sh-inputs"><label>Cliente (opcional)<input maxlength="120" data-campo="cliente" value="'+esc(r.cliente||'')+'"></label>'+
      '<label>UF<select data-campo="estado"><option value="">—</option>'+ufs.map(x=>'<option '+(r.estado===x?'selected':'')+'>'+x+'</option>').join('')+'</select></label></div>':
      '<div class="sh-row">'+(revisar?'Confira a venda em Devoluções e registre o retorno apenas se a peça voltou. Resolver o aviso não altera o estoque.':'O aceite está bloqueado pelo status atual da Shopee.')+'</div>';
    const botoes=pendente?'<button class="sh-link" data-sh="ignorar">Já lancei manualmente</button>'+
      (faltas.length?'<button class="btn sh-alt" data-sh="entrar">Lançar entrada</button>':'')+
      '<button class="btn btn-primary" data-sh="aceitar" '+(motivo?'disabled':'')+'>Aceitar venda</button>':
      revisar?'<button class="btn sh-alt" data-sh="resolver">Conferido</button>':'';
    return '<article class="sh-card" data-numero="'+esc(p.numero)+'"><div class="sh-line sh-head"><div><strong>Shopee #'+esc(p.numero)+'</strong><br><small>'+
      esc(fmtData(p.data))+' · '+esc(p.status)+'</small></div><span class="'+(motivo?'sh-warn':'sh-ok')+'">'+esc(label)+'</span></div>'+
      linhas+extras+'<div class="sh-line sh-bottom"><strong>'+fmt(total)+'</strong><div class="sh-buttons">'+botoes+'</div></div></article>';
  }
  function render(){
    if(!dados)return;
    const d=estoque(), opcoes=Object.keys(motor(d).saldo).sort((a,b)=>a.localeCompare(b,'pt-BR'));
    const {pedidos,vinculos,ultima,conectado,modo}=dados;
    el('sh-count').textContent=pedidos.length;
    el('sh-connect').hidden=conectado; el('sh-renew').hidden=!conectado;el('sh-sync').hidden=!conectado;
    el('sh-state').textContent=(modo==='live'?'Produção':'Teste isolado')+' · '+(conectado?'Loja conectada':'Aguardando autorização')+
      (ultima?' · Última consulta em '+new Date(ultima*1000).toLocaleString('pt-BR'):'');
    const drafts=[...lista.querySelectorAll('details[open]')].map(det=>({
      num:det.closest('article').dataset.numero,n:det.closest('.sh-row').dataset.n,
      peca:det.querySelector('select').value,estampa:det.querySelector('input').value
    }));
    lista.innerHTML=pedidos.map(p=>bloco(p,d,vinculos,opcoes)).join('')||
      '<p style="padding:32px 0;text-align:center">'+(conectado?'Nenhuma venda pendente.':'Conecte a loja para receber novos pedidos pagos.')+'</p>';
    for(const a of drafts){
      const det=lista.querySelector('[data-numero="'+a.num+'"] [data-n="'+a.n+'"] details');
      if(det){det.open=true;det.querySelector('select').value=a.peca;det.querySelector('input').value=a.estampa}
    }
  }
  lista.addEventListener('input',e=>{
    const k=e.target.dataset.campo;
    if(!['cliente','estado'].includes(k))return;
    const n=e.target.closest('article').dataset.numero;
    rascunhos.set(n,{...rascunhos.get(n),[k]:e.target.value});
  });
  async function atualizar(){
    const v=++versao, prox=await api('painel');
    if(v===versao&&JSON.stringify(prox)!==JSON.stringify(dados)){dados=prox;render()}
  }
  function entrada(p){
    const g=conferir(estoque(),p,dados.vinculos).faltas[0];
    if(!g)return;
    if((el('ent-modelo').value||el('ent-qtd').value)&&!confirm('Substituir o rascunho da entrada atual?'))return;
    const args=[g.modelo,g.cor,g.tamanho];
    for(const [k,v] of Object.entries({modelo:g.modelo,cor:g.cor,tamanho:g.tamanho,qtd:g.qtd-g.disponivel,
      fornecedor:fornecedor(...args),custo:custo(...args)||'',frete:'',obs:'Reposição para #'+p.numero,data:hoje()}))el('ent-'+k).value=v;
    el('ent-carteira').checked=false;volta=p.numero;
    el('ent-numero').textContent=volta;el('entrada-volta').hidden=false;
    aba('entradas');
  }
  function retornar(){
    if(!volta)return;
    const n=volta; volta='';el('entrada-volta').hidden=true;aba('pendentes');
    lista.querySelector('[data-numero="'+n+'"]')?.scrollIntoView({block:'center'});
  }
  el('sair-entrada').onclick=retornar;
  function nota(msg){el('sh-info').textContent=msg}
  async function executar(a,b){
    if(ocupado)return;
    if(a==='historico'){aba('saidas');el('tbody-saidas').closest('table').scrollIntoView({block:'center'});return}
    const art=b?.closest('article'), p=art&&dados?.pedidos.find(x=>x.numero===art.dataset.numero);
    if(a==='entrar'){entrada(p);return}
    if(a==='ignorar'&&!confirm('Remover #'+p.numero+' da fila sem registrar outra venda? Essa ação fica gravada.'))return;
    if(a==='resolver'&&!confirm('Concluiu a conferência? Apenas o alerta será fechado.'))return;
    const f=p?{numero:p.numero,atualizacao:p.atualizacao}:{}; 
    if(a==='vincular'){
      const row=b.closest('.sh-row');
      f.item=p.itens[+row.dataset.n].id;f.peca=row.querySelector('select').value;f.estampa=row.querySelector('input').value;
      if(!f.peca||!f.estampa.trim()){toast('Selecione a peça e informe a estampa.',true);return}
    }
    if(a==='aceitar'){
      const d=estoque();
      const {motivo}=conferir(d,p,dados.vinculos);
      if(motivo){toast(motivo,true);return}
      f.revisao=d.revisao;
      Object.assign(f,rascunhos.get(p.numero)||{});
      f.vinculos=Object.fromEntries(p.itens.map(i=>{
        const v=dados.vinculos[i.id];return [i.id,JSON.stringify([v.modelo,v.cor,v.tamanho,v.estampa])];
      }));
    }
    ocupado=true;versao++;
    if(b)b.disabled=true;
    try{
      if(b)nota('Aguarde…');
      if(a==='conectar'){location.assign((await api(a)).url);return}
      const res=await api(a,f);
      if(a==='vincular')b.closest('details').open=false;
      if(p&&a!=='vincular')rascunhos.delete(p.numero);
      await atualizar();
      nota(res.mais?'Há mais páginas. Sincronize de novo para continuar.':'');
      if(b)toast(({aceitar:'Venda aceita. Estoque atualizado.',ignorar:'Pedido dispensado sem baixa.',vincular:'Vínculo salvo.',resolver:'Alerta resolvido.'})[a]||'Lista atualizada.');
    }catch(e){
      nota(e.message);
      if(b)toast(e.message,true);
      try{await atualizar()}catch{}
    }finally{ocupado=false;if(b&&b.isConnected)b.disabled=false}
  }
  tela.addEventListener('click',e=>{
    const b=e.target.closest('[data-sh]');if(b&&!b.disabled)executar(b.dataset.sh,b);
  });
  async function iniciar(){
    try{await atualizar();if(dados?.conectado)await executar('sincronizar')}
    catch(e){nota(e.message)}
    const refresh=()=>{if(!document.hidden&&!ocupado&&navigator.onLine)
      (dados?.conectado&&Date.now()/1000-dados.ultima>=180?executar('sincronizar'):atualizar()).catch(e=>nota(e.message))};
    document.addEventListener('visibilitychange',refresh);
    document.querySelector('[data-tab="pendentes"]').addEventListener('click',refresh);
    setInterval(refresh,60000);
  }
  return {render,retornar,iniciar};
}
