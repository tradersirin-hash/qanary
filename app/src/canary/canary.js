// Qanary · Local Canvas 2D artwork. No remote assets or requests.

/** Mounts the artwork into `host` and returns its cleanup. The still drawing is about half a second of work on a desktop
 *  and more on a phone, so it runs in slices of a few milliseconds that leave the page free to answer in between.
 *  `data-ready` on the host marks the finished drawing, and the event 'qanary:ready' says when. */
export function mountCanary(host){
  const work=draw(host);
  let timer=0,unmount=null;
  function slice(){
    const until=performance.now()+SLICE_MS;
    let next;
    do next=work.next(); while(!next.done && performance.now()<until);
    if(!next.done){timer=setTimeout(slice);return}
    unmount=next.value;
    host.dataset.ready='';
    host.dispatchEvent(new Event('qanary:ready'));
  }
  slice();
  return ()=>{
    clearTimeout(timer);
    if(unmount) unmount();
    else host.querySelectorAll('canvas').forEach(canvas=>canvas.remove());
    delete host.dataset.ready;
  };
}

const SLICE_MS=7;

/** The drawing, then the animation. Every `yield` is a place where mountCanary may let the page go first; the seeded
 *  numbers come in the same order whatever the slices, so the picture is always the same. */
function* draw(host){
  const cvs = document.createElement('canvas');
  cvs.width=1480;
  cvs.height=1180;
  cvs.setAttribute('aria-hidden','true');
  host.append(cvs);
  const c=cvs.getContext('2d');
  c.scale(2,2);
  let seed=87;function rand(){seed=seed*16807%2147483647;return seed/2147483647}
  const tau=Math.PI*2, gold='#ffda50', cream='#fff4b9';
  const dot=(x,y,r,col,a)=>{c.globalAlpha=a;c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,tau);c.fill()};
  function stroke(s,col,al,w=1){c.strokeStyle=col;c.lineWidth=w;c.globalAlpha=al;c.stroke(new Path2D(s))}
  function glow(x,y,r,col,al){let g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,'transparent');dot(x,y,r,g,al)}
  glow(316,286,310,'#ffbd18',.082)
  for(let i=0;i<890;i++){let x=rand()*732,y=rand()*590;dot(x,y,rand()**4*1.05+.26,rand()<.6?gold:cream,rand()*.6*Math.sin(y/590*Math.PI)*Math.sin(x/732*Math.PI))}
  c.save();c.translate(335,286);
  for(let r of [163,205,238,263]){
    c.globalAlpha=r===238?.23:.14;c.strokeStyle='#ddc578';c.lineWidth=.7;c.beginPath();c.arc(0,0,r,0,tau); if(r==205||r==263)c.setLineDash([1,5]);c.stroke();c.setLineDash([])
  }
  for(let i=0;i<180;i++){c.rotate(tau/180);stroke('M0 -238 v'+(i%15==0?-11:i%5==0?-6:-3),'#efd280',i%15===0?.65:.26,.85)}
  for(let a of [-2.61,-1.18,.1,2.56,1.89,-.53]){
    let x=Math.cos(a)*238,y=Math.sin(a)*238;glow(x,y,13,gold,.25);dot(x,y,2.3,gold,.85);dot(x,y,1.1,cream,1);
  }
  c.restore()
  function cross(x,y,a){stroke('M'+(x-5)+' '+y+'h10 m-5 -5v10',gold,a,1)}
  cross(89,78,.5);cross(580,78,.5);cross(89,495,.5);cross(580,495,.5)
  for(let i=0;i<61;i++){
    yield;
    let t=i/60
    c.beginPath()
    for(let j=0;j<733;j+=3){
      let y=424+61*Math.cos(.009*j-.6+t*1.8)+45*Math.cos(j*.013-2)+t*57;
      let k=Math.exp(-(((j-298)/150)**2));y=y*(1-k)+440*k;
      if(!j)c.moveTo(j,y);else c.lineTo(j,y);
      if(rand()<.3)dot(j,y+(rand()-.5)*17,.25+rand()*.56,gold,Math.sin(j/733*Math.PI)*rand()*.71)
    }
  }
  for(let i=0;i<28;i++){
    yield;
    let t=i/27,g=c.createLinearGradient(0,0,730,0);g.addColorStop(0,'transparent');g.addColorStop(.4,'#ffc837');g.addColorStop(.8,'#ecc962');g.addColorStop(1,'transparent')
    c.beginPath()
    for(let j=0;j<735;j+=2){
      let y=424+61*Math.cos(.009*j-.6+t*1.8)+45*Math.cos(j*.013-2)+t*57;
      let k=Math.exp(-(((j-298)/150)**2));y=y*(1-k)+440*k;
      if(!j)c.moveTo(j,y);else c.lineTo(j,y);
    }
    c.lineWidth=.55;c.globalAlpha=.07+rand()*.15;c.strokeStyle=g;c.stroke()
  }
  // Paint the silhouette and feather shading into a sampling mask.
  let m=document.createElement('canvas');m.width=740;m.height=590;const v=m.getContext('2d');
  function shape(s,g){v.fillStyle=g;v.fill(new Path2D(s))}
  function gray(b){return 'rgb('+b+','+b+','+b+')'}
  function grad(x,y,X,Y,...bs){let g=v.createLinearGradient(x,y,X,Y);bs.forEach((b,i)=>g.addColorStop(i/(bs.length-1),gray(b)));return g}
  function radial(x,y,r,...bs){let g=v.createRadialGradient(x,y,0,x,y,r);bs.forEach((b,i)=>g.addColorStop(i/(bs.length-1),gray(b)));return g}
  v.fillStyle='#000';v.fillRect(0,0,740,590)
  function beam(s,b,w){v.strokeStyle=gray(b);v.lineWidth=w;v.stroke(new Path2D(s))}
  let body="M177 184 C184 144 212 120 255 120 C301 120 322 140 343 182 C358 212 397 221 421 259 C442 291 453 326 489 361 Q479 361 454 355 C417 370 378 390 331 387 C264 380 217 344 206 301 C193 259 211 241 192 211 Z";
  let tail="M383 319 Q449 349 504 378 L633 455 L615 457 L627 470 L575 453 Q468 407 404 357Z";
  shape(tail,grad(474,365,452,406,184,63,122,36,155))
  for(let i=0;i<10;i++)beam('M406 342 Q480 380 '+(631-i*6)+' '+(455+i*1.4),i%2?45:188,1.5)
  for(let [x,y,X,Y] of [[281,361,269,423],[342,369,324,429]]){
    beam('M'+x+' '+y+'L'+X+' '+Y+'l-18 9 m18 -9 l-6 11 m6 -11 l15 8',150,2.7)
  }
  shape(body,radial(198,178,254,251,216,146,139,51,93))
  v.save();v.clip(new Path2D(body));
  shape('M174 203 Q240 276 319 175 Q251 279 376 389 L184 373Z',grad(205,235,315,355,177,246,185,54))
  for(let i=0;i<1850;i++){
    if(i%100===0)yield;
    let x=175+rand()*260,y=114+rand()*272;
    let a=y<203?-.6+(x-177)*.012:1.44-(x-207)*.006-(y-210)*.003
    let l=3+rand()*24;v.globalAlpha=rand()*.53;
    beam('M'+x+' '+y+'q'+Math.cos(a+.19)*l*.65+' '+Math.sin(a+.19)*l*.65+' '+Math.cos(a)*l+' '+Math.sin(a)*l,rand()>.46?245:0,.6+rand()*1.9)
  }
  v.restore();
  beam(body,248,1.9)
  let wing="M281 256 C295 215 328 210 367 231 C416 254 439 319 496 354 Q422 356 354 335 C303 322 270 290 281 256Z"
  shape(wing,grad(345,221,310,314,240,90,38,82,25))
  v.save();v.clip(new Path2D(wing))
  for(let i=0;i<12;i++){
    let x=507-i*9,y=353+i*1.4
    let p="M"+(320-i*2)+" "+(216+i*5.5)+" Q"+(406-i*5)+" "+(238+i*13)+" "+x+" "+y+" Q"+(378-i*5)+" "+(288+i*7)+" "+(320-i*2)+" "+(216+i*5.5);
    shape(p,grad(317,260,x,y,49,63,150,52));beam(p,i%3==0?210:136,1.2);
  }
  for(let layer=0;layer<4;layer++){
    for(let i=0;i<9;i++){
      let x=357-16*layer-i*5,y=229+10*i-layer*3;
      let p='M'+x+' '+y+'q32 2 54 39 q-38 -3 -54 -39'
      shape(p,grad(x,y,x+53,y+33,115,42,27,120));beam(p,158,1.4);
  }}
  v.restore();beam(wing,177,1.4)
  let beak="M183 169 L123 179 Q141 194 190 210 L203 190Z"
  shape(beak,grad(178,169,170,204,242,195,43,144))
  beam('M125 180L199 191',5,2.6)
  beam('M123 179L182 169',245,2)
  function circle(x,y,r,a){v.fillStyle=gray(a);v.beginPath();v.arc(x,y,r,0,tau);v.fill()}
  circle(230,175,16,126);circle(230,175,13,249);circle(230,175,11,0);
  yield;
  let pixels=v.getImageData(0,0,740,590).data
  yield;
  glow(235,187,150,'#ffc600',.14);glow(237,291,115,'#ffbf00',.13)
  c.save();c.globalAlpha=.16;c.globalCompositeOperation="screen";c.filter='blur(8px)';c.drawImage(m,0,0);c.restore()
  // Seeded stippling keeps the outline stable between mounts.
  for(let i=0;i<152000;i++){
    if(i%500===0)yield;
    let x=115+rand()*522,y=110+rand()*365;
    let b=pixels[4*(Math.floor(y)*740+Math.floor(x))]/255;if(!b)continue;
    if(rand()<.45*(1-b))continue;
    let offset=rand()<.116?rand()**3*48:.75;
    let u=x+(rand()-.33)*offset*2.2,h=y+(rand()-.55)*offset;
    let light=rand(),size=(.33+rand()**2*.75)*(.5+b*.74),alpha=(.22+.78*rand())*(.26+b*.87);
    if(offset>3){alpha*=.66;size*=.85}
    let col=light<.22*b?'#fff9cd':light<.81?'#ffda36':'#ffae12';
    dot(u,h,size,col,Math.min(1,alpha*.80));
    if(rand()<.006)glow(u,h,6,gold,.38)
  }
  for(let i=0;i<9;i++){
    let x=344-i*5,y=238+i*8;
    stroke('M'+x+' '+y+'Q'+(x+43)+' '+(y+45)+' '+(490-i*9)+' '+(354-i*1.3),gold,.26,.75)
  }
  stroke('M124 179L183 169 C196 133 223 120 255 120 C301 120 322 140 343 182',cream,.7,.9)
  dot(230,175,11,'#120f04',.98);dot(227,172,3,cream,.96);dot(233,179,1.2,gold,.71)
  for(let [x,y] of [[214,129],[208,300],[388,242],[479,353],[291,440],[169,172],[440,385]]){
    glow(x,y,17,'#ffd439',.31);dot(x,y,1.7,cream,.96);stroke('M'+(x-9)+' '+y+'h18 m-9 -8v16',cream,.55,.67)
  }

  yield;
  // Two canvases keep the dense still artwork out of the animation loop.
  const front = document.createElement('canvas');
  front.width = 1480;
  front.height = 1180;
  front.setAttribute('aria-hidden','true');
  host.append(front);
  const ctx = front.getContext('2d');
  ctx.scale(2,2);
  ctx.globalCompositeOperation='lighter';

  // Pre-render the small luminous specks once.
  const spark = document.createElement('canvas');
  spark.width=spark.height=40;
  const ink=spark.getContext('2d');
  const halo=ink.createRadialGradient(20,20,0,20,20,20);
  halo.addColorStop(0,'#fffde3');
  halo.addColorStop(.1,'#fff6ba');
  halo.addColorStop(.19,'#ffdb51ad');
  halo.addColorStop(.43,'#ffd53938');
  halo.addColorStop(1,'#ffbd1700');
  ink.fillStyle=halo;
  ink.fillRect(0,0,40,40);

  // The same feather texture lights up progressively from shoulder to tail.
  const shimmer = document.createElement('canvas');
  shimmer.width=740;
  shimmer.height=590;
  const film=shimmer.getContext('2d');
  film.drawImage(m,0,0);
  const texture=film.getImageData(0,0,740,590);
  yield;
  for(let i=0;i<texture.data.length;i+=4){
    if(i%80000===0)yield;
    const strength=texture.data[i];
    texture.data[i]=255;
    texture.data[i+1]=192;
    texture.data[i+2]=39;
    texture.data[i+3]=strength*(.3+rand()*.68);
  }
  film.putImageData(texture,0,0);
  const sweep=document.createElement('canvas');
  sweep.width=740;
  sweep.height=590;
  const pass=sweep.getContext('2d');
  const particles=[];
  yield;
  // A browser that hides canvas pixels reads them all as empty: the search for points on the bird has to end there too.
  let misses=0;
  for(let i=0;i<2550;i++){
    let x=130+rand()*504, y=117+rand()*355;
    if(!pixels[4*(Math.floor(y)*740+Math.floor(x))] || (x-230)**2+(y-175)**2<280){if(++misses>200000)break;i--;continue}
    const loose = i%10===0;
    const radius = loose? 6+rand()*11 : 1.4+rand()*3.6;
    const phase=rand()*tau;
    particles.push({x,y,radius,phase,speed:1.05+rand()*1.4,shine:rand()*tau,size:rand()**3*1.55+.65,soft:i%6===0,loose});
  }
  function light(x,y,r,opacity){
    ctx.globalAlpha=opacity;
    ctx.drawImage(spark,x-r,y-r,2*r,2*r);
  }
  // Precompute paths once. The dots follow the curved feather shafts and
  // the fine strands beneath the feet, never dragging the silhouette.
  const traces=[];
  function trace(path,seconds,offset,power){
    const pts=[];
    for(let i=0;i<=320;i++) pts.push(path(i/320));
    traces.push({pts,seconds,offset,power});
  }
  for(let i=0;i<9;i++){
    const x=344-i*5,y=238+i*8;
    trace(u=>[(1-u)**2*x+2*(1-u)*u*(x+43)+u*u*(490-i*9),
              (1-u)**2*y+2*(1-u)*u*(y+45)+u*u*(354-i*1.3)],
          2.65,.16-i*.055,1);
  }
  for(let i=0;i<4;i++){
    trace(u=>[448+u*(179-i*6),357+u*(95+i*5)+i*3],2.65,-.55-i*.08,.85);
  }
  for(let i=0;i<6;i++){
    const f=(i+.5)/6;
    trace(u=>{
      const x=733*u,k=Math.exp(-(((x-298)/150)**2));
      const y=424+61*Math.cos(.009*x-.6+f*1.8)+45*Math.cos(x*.013-2)+f*57;
      return [x,y*(1-k)+440*k];
    },5.5+i*.48,i*.18,.72);
  }
  let px=335,py=286,focus=0,hovering=false,boost=0;
  function point(event){
    if(event.pointerType==='touch')return;
    const rect=host.getBoundingClientRect();
    px=(event.clientX-rect.left)*740/rect.width;
    py=(event.clientY-rect.top)*590/rect.height;
    hovering=true;
  }
  function leave(){hovering=false}
  host.addEventListener('pointermove',point);
  host.addEventListener('pointerleave',leave);
  function paint(t){
    focus+=((hovering?1:0)-focus)*.14;
    ctx.clearRect(0,0,740,590);
    const center=407+(((t/3.6+.38)%1)-.5)*820;
    pass.globalCompositeOperation='source-over';
    pass.clearRect(0,0,740,590);
    pass.drawImage(shimmer,0,0);
    pass.globalCompositeOperation='destination-in';
    const band=pass.createLinearGradient(center-86,231,center+86,329);
    band.addColorStop(0,'transparent');
    band.addColorStop(.5,'rgba(255,255,255,.67)');
    band.addColorStop(1,'transparent');
    pass.fillStyle=band;
    pass.fillRect(0,0,740,590);
    ctx.globalAlpha=1;
    ctx.drawImage(sweep,0,0);
    ctx.fillStyle='#ffe677';
    for(const p of particles){
      const a=p.phase+t*p.speed;
      const dx=p.x-px,dy=p.y-py;
      const pull=focus*.25*Math.max(0,1-(dx*dx+dy*dy)/8000);
      const x=p.x+Math.sin(a)*p.radius+2*Math.sin(t*2.2-p.y*.028)-pull*dx;
      const y=p.y+Math.cos(a*.82+p.shine)*p.radius*.82-pull*dy;
      const wave=Math.max(0,1-Math.abs(x-center+.57*(y-280))/108);
      const pulse=.5+.5*Math.sin(p.shine+t*1.65*p.speed);
      ctx.globalAlpha=Math.min(1,.11+.7*pulse+.58*wave)*(p.loose?.78:1);
      if(p.soft){
        const r=(2.6+wave*3.2+pulse*1.9)*p.size;
        ctx.drawImage(spark,x-r,y-r,2*r,2*r);
      }else{
        const size=p.size*(.9+.7*wave);
        ctx.fillRect(x,y,size,size);
      }
    }
    for(const {pts,seconds,offset,power} of traces){
      const s=((t/seconds+offset+1)%1)*1.32;
      for(let n=0;n<23;n++){
        const u=s-n*.009;
        if(u<0||u>1) continue;
        const [x,y]=pts[Math.round(320*u)];
        const a=Math.min(1,u*9,(1-u)*10)*(1-n/23)**2*power;
        light(x,y,n===0?12:4.3,a);
      }
    }
    // A small point of light travels along the outer dial.
    for(let n=0;n<42;n++){
      const a=t*.49-1.88-n*.007;
      const x=335+238*Math.cos(a), y=286+238*Math.sin(a);
      light(x,y,n===0?16:4.4,(1-n/42)**2*.9);
    }
  }
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let frame=0,visible=true,previous=null,elapsed=0,paused=false;
  function tick(now){
    if(previous===null||now-previous>=1000/30-1){
      boost+=((host.closest('[data-scanning]')?1:0)-boost)*.14;
      if(previous!==null) elapsed+=Math.min(now-previous,70)*.001*(1+1.7*boost);
      previous=now;
      paint(elapsed);
    }
    frame=requestAnimationFrame(tick);
  }
  function sync(){
    cancelAnimationFrame(frame);
    previous=null;
    if(!document.hidden && visible && !reduced.matches && !paused) frame=requestAnimationFrame(tick);
  }
  const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()});
  observer.observe(host);
  document.addEventListener('visibilitychange',sync);
  reduced.addEventListener('change',sync);
  const control=document.createElement('button');
  control.className='qanary-motion';
  control.type='button';
  function updateButton(){
    const label=paused?'Play animation':'Pause animation';
    control.setAttribute('aria-label',label);
    control.title=label;
    control.innerHTML='<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" stroke="none" d="'+(paused?'M4 2L14 8L4 14Z':'M4 3H7V13H4ZM9 3H12V13H9Z')+'"/></svg>';
  }
  control.onclick=()=>{paused=!paused;updateButton();sync()};
  updateButton();
  host.append(control);
  paint(0);
  sync();
  return ()=>{
    cancelAnimationFrame(frame);
    observer.disconnect();
    host.removeEventListener('pointermove',point);
    host.removeEventListener('pointerleave',leave);
    document.removeEventListener('visibilitychange',sync);
    reduced.removeEventListener('change',sync);
    control.onclick=null;
    control.remove();
    front.remove();
    cvs.remove();
  };
}
