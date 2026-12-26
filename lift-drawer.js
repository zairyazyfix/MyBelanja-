/* Floating glass lower drawer. createLiftDrawer({open,onOpenChange,title,items}) -> {update(props)}
   items: [{id,label,subtitle?,icon? (trusted SVG markup),onSelect}] */
function createLiftDrawer(initial){
  let props={open:false,title:'',items:[],...initial},els=[],raf=0,last=0,drag=null,opener=null,swallow=false,isOpen=false;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const make=(tag,cls,parent)=>{const e=document.createElement(tag);if(cls)e.className=cls;parent?.append(e);return e};
  const scrim=make('div','lift-scrim',document.body),shell=make('div','lift-shell',document.body);
  shell.setAttribute('role','dialog');shell.setAttribute('aria-modal','true');shell.inert=true;
  const handle=make('button','lift-handle',shell),title=make('h2','lift-title',shell),list=make('div','lift-list',shell);
  handle.type='button';title.id='liftTitle';
  const spring=(v=0)=>({v,vel:0,to:v,at:0});
  const main=spring(),pull=spring(),fade=spring();
  const request=()=>props.onOpenChange?.(false);

  function step(s,now,dt,k,c){
    if(now<s.at)return true;
    if(reduce.matches){s.v=s.to;s.vel=0;return false}
    s.vel+=(k*(s.to-s.v)-c*s.vel)*dt;s.v+=s.vel*dt;
    if(Math.abs(s.to-s.v)<.001&&Math.abs(s.vel)<.01){s.v=s.to;s.vel=0;return false}
    return true;
  }
  function paint(){
    const p=main.v,y=pull.v,h=shell.offsetHeight+40,cols=getComputedStyle(list).gridTemplateColumns.split(' ').length;
    const rows=Math.ceil(els.length/cols),mid=(rows-1)/2,maxFan=mid?10/mid:0;
    const fan=Math.max(-Math.min(5,maxFan),Math.min(maxFan,-y/14));
    const lift=y<0?-28*(1-Math.exp(y/90)):y;
    shell.style.transform=`translate3d(0,${(1-p)*h+lift}px,0) scale(${.95+.05*p})`;
    shell.style.opacity=Math.max(0,Math.min(1,p*1.6));
    scrim.style.opacity=Math.max(0,Math.min(1,fade.v*(1-Math.max(0,y)/h)));
    els.forEach((e,i)=>{
      const q=e.s.v;
      e.el.style.transform=`translate3d(0,${(1-q)*18+(Math.floor(i/cols)-mid)*fan}px,0) scale(${.96+.04*q})`;
      e.el.style.opacity=Math.max(0,Math.min(1,q));
    });
  }
  function tick(now){
    const dt=Math.min(.032,(now-last)/1000);last=now;
    let busy=false;
    // two half steps keep the springs stable on slow frames
    for(let n=0;n<2;n++){
      busy=step(main,now,dt/2,320,28)|step(fade,now,dt/2,300,35)|(drag?.active?0:step(pull,now,dt/2,420,32));
      els.forEach(e=>busy|=step(e.s,now,dt/2,380,24));
    }
    paint();
    raf=busy?requestAnimationFrame(tick):0;
    if(!busy&&!isOpen){shell.classList.remove('is-visible');pull.v=0}
  }
  function run(){if(!raf){last=performance.now();raf=requestAnimationFrame(tick)}}

  function animate(open){
    isOpen=open;drag=null;shell.classList.remove('is-dragging');
    const now=performance.now(),n=els.length;
    els.forEach((e,i)=>{e.s.to=+open;e.s.at=now+(open?60+(n-1-i)*45:i*35)});
    main.to=fade.to=+open;main.at=fade.at=open?0:now+n*35+40;
    pull.to=0;
    shell.inert=!open;scrim.classList.toggle('is-open',open);document.body.classList.toggle('lift-open',open);
    const app=document.getElementById('app');
    if(open){
      opener=document.activeElement;shell.classList.add('is-visible');app.inert=true;
      (els[0]?.el||handle).focus({preventScroll:true});
    }else{app.inert=false;opener?.focus({preventScroll:true})}
    run();
  }
  function update(next){
    const was=isOpen;props={...props,...next};
    if(next.items){
      list.textContent='';
      els=props.items.map(item=>{
        const el=make('button','lift-item',list);el.type='button';el.dataset.id=item.id;
        if(item.icon)make('span','lift-icon',el).innerHTML=item.icon;
        const text=make('span','',el);make('strong','',text).textContent=item.label;
        if(item.subtitle)make('small','',text).textContent=item.subtitle;
        el.onclick=()=>{request();item.onSelect?.()};
        return {el,s:spring(+was)};
      });
    }
    handle.setAttribute('aria-label',props.closeLabel||'Close');title.textContent=props.title||'';title.hidden=!props.title;
    if(props.title){shell.setAttribute('aria-labelledby','liftTitle');shell.removeAttribute('aria-label')}
    else{shell.removeAttribute('aria-labelledby');shell.setAttribute('aria-label','Actions')}
    if(props.open!==was)animate(props.open);else paint();
  }

    handle.onclick=request;scrim.onclick=request;
  shell.addEventListener('pointerdown',e=>{
    swallow=false;
    if(!isOpen||!e.isPrimary||e.button)return;
    drag={id:e.pointerId,y:e.clientY-pull.v,start:e.clientY,active:false,trail:[[e.clientY,e.timeStamp]]};
  });
  addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id)return;
    if(!drag.active){
      if(Math.abs(e.clientY-drag.start)<6)return;
      drag.active=swallow=true;shell.setPointerCapture(e.pointerId);shell.classList.add('is-dragging');
    }
    pull.v=pull.to=e.clientY-drag.y;pull.vel=0;
    drag.trail.push([e.clientY,e.timeStamp]);
    while(drag.trail.length>2&&e.timeStamp-drag.trail[0][1]>100)drag.trail.shift();
    run();
  });
  const end=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const d=drag;drag=null;shell.classList.remove('is-dragging');
    if(!d.active)return;
    const [y0,t0]=d.trail[0],velocity=(e.clientY-y0)/Math.max(16,e.timeStamp-t0);
    pull.to=0;
    if(e.type==='pointerup'&&(pull.v>110||(velocity>.6&&pull.v>24)))request();
    run();
  };
  addEventListener('pointerup',end);addEventListener('pointercancel',end);
  shell.addEventListener('click',e=>{if(swallow&&e.detail){e.preventDefault();e.stopPropagation()}swallow=false},true);
  addEventListener('keydown',e=>{
    if(!isOpen)return;
    if(e.key==='Escape')return request();
    if(e.key!=='Tab')return;
    const f=[...shell.querySelectorAll('button')],edge=e.shiftKey?f[0]:f[f.length-1];
    if(document.activeElement===edge){e.preventDefault();(e.shiftKey?f[f.length-1]:f[0]).focus()}
  });
  addEventListener('popstate',()=>{if(isOpen)request()});
  update(props);
  return {update};
}
