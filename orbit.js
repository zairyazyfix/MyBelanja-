/* Orbital menu. createOrbit(trigger) -> {set({items,title,quickLabel,onQuick}), open()} */
function createOrbit(trigger){
  // x, y: distance from the central toggle in design pixels
  const SPOTS=[[0,-196],[118,-116],[-122,-92],[126,36],[-118,62],[72,164],[-60,184]];
  const make=(tag,cls,parent)=>{const e=document.createElement(tag);if(cls)e.className=cls;parent?.append(e);return e};
  const root=make('div','orbit',document.body),stage=make('div','orbit-stage',root);
  root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.inert=true;
  let isOpen=false;
  const fit=()=>{
    root.style.setProperty('--fit',Math.min(1,innerWidth/360,innerHeight/540));
    const r=trigger.getBoundingClientRect();
    root.style.setProperty('--from',(r.top+r.height/2-innerHeight/2)+'px');
  };
  function toggle(open){
    if(open===isOpen)return;
    isOpen=open;fit();navigator.vibrate?.(open?14:8);
    root.classList.toggle('is-open',open);root.inert=!open;
    document.getElementById('app').inert=open;document.body.classList.toggle('orbit-open',open);
    trigger.setAttribute('aria-expanded',open);
    (open?stage.querySelector('.orbit-core'):trigger)?.focus({preventScroll:true});
  }
  function set({items,title,quickLabel,onQuick}){
    stage.textContent='';root.setAttribute('aria-label',title);
    const core=make('button','orbit-core',stage);core.type='button';core.setAttribute('aria-label',title);
    core.innerHTML='<i></i>';core.onclick=()=>toggle(false);
    items.forEach((item,i)=>{
      const card=make('button','orbit-card',stage);card.type='button';card.dataset.id=item.id;
      card.style.cssText=`--x:${SPOTS[i][0]}px;--y:${SPOTS[i][1]}px;--i:${i};--tone:${item.tone}`;
      const face=make('span','',card);face.innerHTML=item.icon;make('b','',face).textContent=item.label;
      card.onclick=()=>{toggle(false);item.onSelect()};
    });
    const quick=make('button','orbit-quick',stage);quick.type='button';quick.textContent='＋ '+quickLabel;
    quick.onclick=()=>{toggle(false);onQuick()};
    trigger.setAttribute('aria-label',title);trigger.innerHTML='<i></i>';
  }
  root.onclick=e=>{if(e.target===root||e.target===stage)toggle(false)};
  addEventListener('keydown',e=>{if(isOpen&&e.key==='Escape')toggle(false)});
  addEventListener('popstate',()=>toggle(false));
  addEventListener('resize',()=>{if(isOpen)fit()});
  trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-expanded','false');
  return {set,open:()=>toggle(true)};
}
