/*
  studio.js - the Studio page: a monthly calendar of your projects, with the
  to-do lines, publish days and deadlines inside each one.

  Loaded by index.html. It only touches its own box (#studioSection), so the
  timetable and the tracker are not changed. index.html shows or hides the
  box through the Timetable | Studio | Tracker switch (see Tracker.showView).

  WHERE IT SAVES (under users/{your id}/ in Firestore)
    projects/{projectId}   one project: name, desc, cat, cal, c (colours), status,
                           start, end, notes, tasks[], ms[] (publish days and deadlines)
    studio/settings        { cals: [{id, name}], defView }  your calendars (in order)
                           and which one Studio opens on
  The projects are read ONCE when you first open Studio, and written only
  when something changed (after a short pause). Nothing is saved until the
  first read has worked, so a failed read can never wipe your projects.
*/
(function () {
'use strict';

const DEFCATS={Blog:{bg:'#EBD8E4',fg:'#5E2D4D'},Personal:{bg:'#F3E6C4',fg:'#6B4F12'},Writing:{bg:'#DCD6EE',fg:'#41366B'},Admin:{bg:'#D3E8E4',fg:'#24574F'}};
let CATS={Blog:{bg:'#EBD8E4',fg:'#5E2D4D'},Personal:{bg:'#F3E6C4',fg:'#6B4F12'},Writing:{bg:'#DCD6EE',fg:'#41366B'},Admin:{bg:'#D3E8E4',fg:'#24574F'}};
const PAL=[{bg:'#EBD8E4',fg:'#5E2D4D',n:'Blush'},{bg:'#F7D9DE',fg:'#8A2F45',n:'Rose'},{bg:'#F7E1D2',fg:'#8A4524',n:'Peach'},{bg:'#F3E6C4',fg:'#6B4F12',n:'Gold'},{bg:'#E3EBC6',fg:'#4A5A17',n:'Olive'},{bg:'#D3E8E4',fg:'#24574F',n:'Mint'},{bg:'#D4E4F2',fg:'#2A5273',n:'Sky'},{bg:'#DCD6EE',fg:'#41366B',n:'Lilac'},{bg:'#E8D6EE',fg:'#6A2F7A',n:'Orchid'},{bg:'#E4DFD8',fg:'#524A3F',n:'Stone'}];
const mixc=(h,t,a)=>{const n=parseInt(h.slice(1),16),r=[n>>16,(n>>8)&255,n&255].map((v,i)=>Math.round(v*(1-a)+t*a));return '#'+r.map(v=>v.toString(16).padStart(2,'0')).join('')};
const fromHex=h=>({bg:mixc(h,255,.72),fg:mixc(h,0,.55),hex:h,custom:true});
const sic=st=>{const b='display:inline-block;width:11px;height:11px;border-radius:50%;vertical-align:-1px;box-sizing:border-box;border:1.6px solid currentColor;';
  if(st==='In progress')return `<i style="${b}background:linear-gradient(90deg,currentColor 50%,transparent 50%)"></i>`;
  if(st==='Done')return `<i style="${b}background:currentColor;color:inherit;position:relative"><svg viewBox="0 0 10 10" width="9" height="9" style="position:absolute;left:-.5px;top:-.5px"><path d="M2 5.2l2 2 4-4.4" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></i>`;
  if(st==='Paused')return `<i style="${b}background:linear-gradient(90deg,transparent 28%,currentColor 28% 44%,transparent 44% 56%,currentColor 56% 72%,transparent 72%)"></i>`;
  return `<i style="${b}"></i>`};
const DUE={bg:'#F7E1D2',fg:'#9A4A2E'};
const DOW=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const P=s=>{const[a,b,c]=s.split('-').map(Number);return new Date(a,b-1,c)};
const addD=(s,n)=>{const d=P(s);d.setDate(d.getDate()+n);return iso(d)};
const diff=(a,b)=>Math.round((P(b)-P(a))/864e5);
const fmt=s=>P(s).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
const fmtY=s=>P(s).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let projects=[];
const nid=pre=>pre+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
let CALS=[{id:'personal',name:'Personal'},{id:'blog',name:'Blog'}],calView='all',missIds=[],nextId=null,addOpen=false,editSp=false,editBase=null,renId=null,hist={u:[],r:[]};
const snap=p=>JSON.stringify({t:p.tasks,m:p.ms});
const push=p=>{hist.u.push(snap(p));hist.r=[]};
const restore=(p,j)=>{const o=JSON.parse(j);p.tasks=o.t;p.ms=o.m};
let view={y:new Date().getFullYear(),m:new Date().getMonth()},focus=null,openId=null,editing=null;
let root=null;
const $=id=>root.querySelector('#'+id);
const progress=p=>{const a=p.tasks.length+p.ms.length;if(!a)return 0;return Math.round((p.tasks.filter(t=>t.done).length+p.ms.filter(m=>m.done).length)/a*100)};
// status sets itself: Planned = nothing ticked, In progress = something ticked, Done = everything ticked.
// Only Paused is set by hand (and Resume goes back to the automatic one).
const ticked=o=>!!o.done||Object.keys(o.ticks||{}).length>0;
function autoStatus(p){
  if(p.status==='Paused')return;
  const all=[...(p.tasks||[]),...(p.ms||[])];
  p.status=!all.length?'Planned':all.every(o=>o.done)?'Done':all.some(ticked)?'In progress':'Planned';
}
const toast=t=>{const e=$('toast');e.textContent=t;e.style.display='block';clearTimeout(toast.t);toast.t=setTimeout(()=>e.style.display='none',2200)};

function renderLegend(){
  $('legend').innerHTML=Object.entries(CATS).map(([n,c])=>`<span class="chip ${focus===n?'sel':''}" data-cat="${n}"><i style="background:${c.bg};box-shadow:0 0 0 1.5px ${c.fg}"></i>${n}</span>`).join('');
  $('legend').insertAdjacentHTML('beforeend','<button type="button" id="legEd" style="background:none;border:0;font-size:12px;color:var(--pink);font-weight:600;padding:3px 6px">&#9998; Edit categories</button>');
  $('legEd').onclick=()=>catManager(()=>$('ov').classList.remove('open'));
  $('legend').querySelectorAll('.chip').forEach(c=>c.onclick=()=>{const n=c.dataset.cat;focus=focus===n?null:n;render()});
}
function render(){
  projects.forEach(autoStatus);
  const first=new Date(view.y,view.m,1);
  $('title').textContent=first.toLocaleDateString('en-GB',{month:'long',year:'numeric'});
  const startOffset=(first.getDay()+6)%7;
  let cur=new Date(view.y,view.m,1-startOffset);
  const weeks=[];
  while(true){const w=[];for(let i=0;i<7;i++){w.push(iso(cur));cur.setDate(cur.getDate()+1)}weeks.push(w);if(cur.getMonth()!==view.m&&cur>first&&weeks.length>=4)break}
  const today=iso(new Date());
  const vis=projects.filter(p=>calView==='all'||p.cal===calView);
  $('weeks').innerHTML=weeks.map(w=>{
    const ws=w[0],we=w[6];
    const segs=vis.filter(p=>p.start<=we&&p.end>=ws).sort((a,b)=>a.start.localeCompare(b.start)||b.end.localeCompare(a.end));
    const rows=[];let out='';
    const free=(r,a,b)=>{for(let c=a;c<=b;c++)if(rows[r]&&rows[r][c])return false;return true};
    const take=(r,a,b)=>{rows[r]=rows[r]||[];for(let c=a;c<=b;c++)rows[r][c]=1};
    segs.forEach(p=>{
      const a=Math.max(0,diff(ws,p.start)),b=Math.min(6,diff(ws,p.end));
      const flags=p.ms.filter(m=>m.date>=ws&&m.date<=we);
      let r=1;while(!(free(r,a,b)&&(!flags.length||free(r+1,a,b))))r++;
      take(r,a,b);if(flags.length)take(r+1,a,b);
      out+=`<button class="bar ${(focus&&focus!==p.cat)||(openId&&openId!==p.id)?'dim':''} ${p.start<ws?'cont-l':''} ${p.end>we?'cont-r':''} ${p.status==='Done'?'done':''}" data-p="${p.id}" style="grid-column:${a+1}/${b+2};grid-row:${r+1};background:${p.c.bg};color:${p.c.fg}" title="${esc(p.name)} · ${p.status}">${p.start>=ws?`<span title="${p.status}" style="margin-right:5px;font-weight:700">${sic(p.status)}</span>`:''}${esc(p.name)}</button>`;
      flags.forEach(m=>{const c=diff(ws,m.date);const top=m.type==='publish'?'Publish due':'Deadline';
        const miss=!m.done&&m.date<iso(new Date());out+=`<button class="flag ${miss?'miss':''} ${(focus&&focus!==p.cat)||(openId&&openId!==p.id)?'dim':''} ${m.done?'done':''}" data-p="${p.id}" data-m="${m.id}" style="grid-column:${c+1};grid-row:${r+2}" title="${esc(m.label)}"><span><span class="lg">${top}</span><span class="sm">${top==='Deadline'?'Due':'Pub.'}</span></span><small>${esc(m.short||m.label)}</small></button>`});
    });
    const nums=w.map((d,i)=>`<div class="num ${P(d).getMonth()!==view.m?'out':''} ${d===today?'today':''}" style="grid-column:${i+1};grid-row:1" data-day="${d}"><span>${P(d).getDate()}</span></div>`).join('');
    const bg=w.map(d=>`<div class="${P(d).getMonth()!==view.m?'out':''} ${d===today?'today':''}"></div>`).join('');
    return `<div class="week"><div class="bg">${bg}</div><div class="lanes">${nums}${out}</div></div>`;
  }).join('');
  $('weeks').querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>openProject(b.dataset.p));
  $('weeks').querySelectorAll('.num').forEach(n=>n.onclick=()=>editForm(null,n.dataset.day));
  renderLegend();
  drawSwitch();
  topCount();
  schedSave();
}
const clearHl=()=>{if(root)root.querySelectorAll('.sp.hl').forEach(r=>r.classList.remove('hl','miss'))};
function docClick(e){if(!root||root.style.display==='none')return;if(popFor&&!e.target.closest('#tpop'))closePop();if(tS.menu&&!e.target.closest('#tmenu')){tS.menu=false;if(mode==='top')drawTopics()}if(calMenuOpen&&!e.target.closest('#calSw')){calMenuOpen=false;calMenuEdit=false;drawSwitch()}const mm=$('stMenu');if(mm&&!e.target.closest('#stMenu'))mm.style.display='none';if(!e.target.closest('#nextDue,#missed')&&!e.target.closest('.sp.hl'))clearHl()}
function discard(){addOpen=false;if(editSp&&editBase){const p=projects.find(x=>x.id===openId);if(p)restore(p,editBase)}editSp=false;editBase=null;renId=null;hist={u:[],r:[]}}
function jumpToDetail(){const y=$('detail').getBoundingClientRect().top+window.scrollY-6;window.scrollTo({top:Math.max(0,y),left:0,behavior:'instant'})}
function calLabel(id){const c=CALS.find(x=>x.id===id);return c?c.name:'Combined'}
let calMenuEdit=false,calMenuOpen=false,defView='all';
function drawSwitch(){
  const cur=calView==='all'?'Combined':calLabel(calView);
  const item=(id,name,k)=>{const on=calView===id;const ab='background:none;border:0;color:var(--pink);font-size:15px;padding:2px 6px';
    return `<div class="${id!=='all'?'crow':'call'}" data-id="${id}" style="display:flex;align-items:center;gap:2px;border-radius:8px;background:${on&&!calMenuEdit?'var(--pink-s)':'none'}">${calMenuEdit&&id!=='all'?'<span class="cdrag" title="Drag to reorder" aria-label="Drag to reorder" style="cursor:grab;touch-action:none;color:#B9A3AB;font-size:16px;padding:6px 4px 6px 8px;letter-spacing:-2px;user-select:none">&#8942;&#8942;</span>':''}<button type="button" class="cmi" data-c="${id}" style="flex:1;display:flex;gap:8px;align-items:center;background:none;border:0;padding:8px 10px;color:var(--ink);text-align:left;font-weight:${on?'700':'500'}"><span style="width:14px;color:var(--pink)">${on?'&#10003;':''}</span>${esc(name)}</button>${calMenuEdit?`<button type="button" class="cdf" data-c="${id}" title="${defView===id?'Default view':'Make this the default view'}" aria-label="Set as default view" style="${ab};color:${defView===id?'#D9A21B':'#C9B7BD'};font-size:16px">${defView===id?'&#9733;':'&#9734;'}</button>`:''}${calMenuEdit&&id!=='all'?`<button type="button" class="cre" data-c="${id}" aria-label="Rename or delete" style="${ab};color:var(--mut)">&#9998;</button>`:''}</div>`};
  $('calSw').innerHTML=`<button type="button" id="calBtn" style="display:flex;gap:8px;align-items:center;border:0;background:none;padding:7px 14px;font-size:14px;font-weight:600;color:var(--pink-d)"><span style="font-weight:500;color:var(--mut)">View</span>${esc(cur)}<span style="font-size:11px;color:var(--mut)">&#9662;</span></button>
  <div id="calMenu" style="display:${calMenuOpen?'block':'none'};position:absolute;left:0;top:44px;z-index:6;min-width:250px;background:#fff;border:1px solid var(--pink-l);border-radius:14px;padding:6px;box-shadow:0 8px 22px rgba(43,30,34,.16)">
    <div style="display:flex;justify-content:space-between;align-items:center;padding:2px 6px 4px"><span style="font-size:11px;font-weight:700;color:var(--mut);letter-spacing:.05em;text-transform:uppercase">${calMenuEdit?'Drag to reorder':'Calendars'}</span><button type="button" id="calPen" title="${calMenuEdit?'Done':'Edit calendars'}" style="background:${calMenuEdit?'var(--pink)':'none'};color:${calMenuEdit?'#fff':'var(--mut)'};border:0;border-radius:10px;padding:2px 9px;font-size:${calMenuEdit?'12px':'14px'}">${calMenuEdit?'Done':'&#9998;'}</button></div>
    ${CALS.map((c,k)=>item(c.id,c.name,k)).join('')}${item('all','Combined')}
    ${calMenuEdit?'<div style="height:1px;background:#F0E3E8;margin:5px 4px"></div><button type="button" id="calAdd" style="display:block;width:100%;background:none;border:0;border-radius:8px;padding:8px 10px;color:var(--pink);text-align:left;font-weight:600">+ New calendar</button>':''}
  </div>`;
  const redo=()=>{calMenuOpen=true;drawSwitch()};
  $('calBtn').onclick=e=>{e.stopPropagation();calMenuOpen=!calMenuOpen;if(!calMenuOpen)calMenuEdit=false;drawSwitch()};
  $('calMenu').onclick=e=>e.stopPropagation();
  $('calPen').onclick=()=>{calMenuEdit=!calMenuEdit;redo()};
  $('calSw').querySelectorAll('.cmi').forEach(b=>b.onclick=()=>{if(calMenuEdit)return;calView=b.dataset.c;calMenuOpen=false;$('calEd').innerHTML='';if(openId){const o=projects.find(x=>x.id===openId);if(o&&calView!=='all'&&o.cal!==calView)closePanel()}render()});
  $('calSw').querySelectorAll('.cdf').forEach(b=>b.onclick=()=>{defView=b.dataset.c;schedSave();toast(calLabel(defView)+' is now your default view');redo()});
  $('calSw').querySelectorAll('.cdrag').forEach(h=>{let st=null;
    h.onpointerdown=e=>{e.preventDefault();const rows=[...$('calMenu').querySelectorAll('.crow')];const row=h.closest('.crow');const rects=rows.map(r=>r.getBoundingClientRect());const i0=rows.indexOf(row);
      st={rows,row,rects,i0,j:i0,y0:e.clientY,rh:rects.length>1?rects[1].top-rects[0].top:rects[0].height};
      row.style.background='#fff';row.style.boxShadow='0 4px 14px rgba(43,30,34,.22)';row.style.position='relative';row.style.zIndex=3;row.style.transition='none';
      rows.forEach(r=>{if(r!==row)r.style.transition='transform .12s'});
      h.setPointerCapture(e.pointerId);h.style.cursor='grabbing'};
    h.onpointermove=e=>{if(!st)return;const dy=e.clientY-st.y0;st.row.style.transform=`translateY(${dy}px)`;
      const dc=st.rects[st.i0].top+st.rects[st.i0].height/2+dy;let j=0;st.rects.forEach((r,k)=>{if(k!==st.i0&&r.top+r.height/2<dc)j++});st.j=j;
      st.rows.forEach((r,k)=>{if(k===st.i0)return;let t=0;if(st.i0<j&&k>st.i0&&k<=j)t=-st.rh;if(j<st.i0&&k>=j&&k<st.i0)t=st.rh;r.style.transform=t?`translateY(${t}px)`:''})};
    const end=()=>{if(!st)return;const ids=st.rows.map(r=>r.dataset.id);const [m]=ids.splice(st.i0,1);ids.splice(st.j,0,m);CALS.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));st=null;schedSave();redo()};
    h.onpointerup=end;h.onpointercancel=end});
  $('calSw').querySelectorAll('.cre').forEach(b=>b.onclick=()=>{calMenuOpen=false;calMenuEdit=false;drawSwitch();calForm(CALS.find(c=>c.id===b.dataset.c))});
  {const sb=document.getElementById('stuSub');if(sb)sb.textContent=calView==='all'?'Everything':calLabel(calView)}
  if($('calAdd'))$('calAdd').onclick=()=>{calMenuOpen=false;calMenuEdit=false;drawSwitch();calForm(null)};
}
function calForm(c){
  $('calEd').innerHTML=`<div class="addbox" style="margin:0 0 10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center"><input id="cn2" value="${c?esc(c.name):''}" placeholder="Calendar name, e.g. Travel" style="flex:1;min-width:160px"><button class="btn" id="cs">${c?'Save':'Create'}</button><button class="ghost" id="cc2">Cancel</button>${c&&CALS.length>1?'<button class="danger" id="cd">Delete</button>':''}</div>`;
  $('cn2').focus();
  $('cc2').onclick=()=>$('calEd').innerHTML='';
  $('cs').onclick=()=>{const n=$('cn2').value.trim().slice(0,20);if(!n){toast('Give it a name');return}
    if(c)c.name=n;else{const id=nid('c');CALS.push({id,name:n});calView=id}
    $('calEd').innerHTML='';render()};
  if(c&&$('cd'))$('cd').onclick=()=>delDialog(c);
}
function delDialog(c){
  const mine=projects.filter(p=>p.cal===c.id),others=CALS.filter(x=>x!==c);
  $('calEd').innerHTML=`<div class="wbox"><b>Delete the "${esc(c.name)}" calendar</b>
    ${mine.length?`<div style="margin:6px 0 2px">Step 1: move any projects you want to keep.</div>
    ${mine.map(p=>`<label style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="checkbox" class="dk" data-i="${p.id}"><i style="width:12px;height:12px;border-radius:4px;background:${p.c.bg};border:1px solid ${p.c.fg};flex:none"></i>${esc(p.name)}</label>`).join('')}
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0">Move ticked to <select id="dto" style="padding:2px 6px">${others.map(o=>`<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select><button class="btn" id="dmv" style="padding:5px 12px" disabled>Move</button></div>
    <div style="margin-top:10px">Step 2: delete the calendar. <b style="color:#b3261e">${mine.length} project${mine.length>1?'s':''} still in it will be deleted too.</b></div>`:`<div style="margin:6px 0">It's empty, so nothing will be lost.</div>`}
    <div style="margin-top:8px"><button class="danger" id="cy">${mine.length?'Delete calendar and '+mine.length+' project'+(mine.length>1?'s':''):'Delete calendar'}</button> <button class="ghost" id="cn3">Keep</button></div></div>`;
  const upd=()=>{if($('dmv'))$('dmv').disabled=![...root.querySelectorAll('.dk')].some(x=>x.checked)};
  root.querySelectorAll('.dk').forEach(x=>x.onchange=upd);
  if($('dmv'))$('dmv').onclick=()=>{const ids=new Set([...root.querySelectorAll('.dk')].filter(x=>x.checked).map(x=>x.dataset.i));const to=$('dto').value;projects.forEach(p=>{if(ids.has(p.id))p.cal=to});render();delDialog(c);toast(ids.size+' moved to '+calLabel(to))};
  $('cy').onclick=()=>{const gone=projects.filter(p=>p.cal===c.id);projects=projects.filter(p=>p.cal!==c.id);if(gone.some(p=>p.id===openId))closePanel();if(defView===c.id)defView='all';CALS=CALS.filter(x=>x!==c);calView='all';$('calEd').innerHTML='';render();toast('Calendar deleted')};
  $('cn3').onclick=()=>$('calEd').innerHTML='';
}
function openProject(id){discard();hist={u:[],r:[]};openId=id;$('detail').classList.remove('anim');editing=null;render();showPanel();jumpToDetail();void $('detail').offsetWidth;$('detail').classList.add('anim');requestAnimationFrame(()=>{jumpToDetail();setTimeout(jumpToDetail,60)})}
const hopts=v=>Array.from({length:13},(_,h)=>`<option value="${h}" ${h===v?'selected':''}>${h}</option>`).join('');
const mopts=v=>Array.from({length:12},(_,i)=>i*5).concat(v%5?[v]:[]).sort((a,b)=>a-b).map(m=>`<option value="${m}" ${m===v?'selected':''}>${String(m).padStart(2,'0')}</option>`).join('');
const tsel=(tot,cls,extra)=>`<span style="display:inline-flex;gap:4px;align-items:center;font-size:12px"><select class="${cls} th" ${extra} style="padding:2px 4px">${hopts(Math.floor(tot/60))}</select>h<select class="${cls} tm" ${extra} style="padding:2px 4px">${mopts(tot%60)}</select>min</span>`;
const mins=n=>{const h=Math.floor(n/60),m=n%60;return h?(m?h+'h '+m+'m':h+'h'):m+'m'};
const taskMin=t=>t.perDay?t.min*(diff(t.date,t.end)+1):t.min;
function showPanel(){
  const p=projects.find(x=>x.id===openId);if(!p){closePanel();return}
  const days=diff(p.start,p.end)+1,tot=p.tasks.reduce((a,t)=>a+taskMin(t),0)+p.ms.reduce((a,m)=>a+(m.min||0),0),pr=progress(p);
  const pubs=p.ms.filter(m=>m.type==='publish').length;
  const range=fmt(p.start).split(' ')[0]+'–'+fmtY(p.end).replace(/ \d{4}$/,'')+' '+P(p.end).getFullYear();
  const items=[...p.tasks.map(t=>({...t,k:'t'})),...p.ms.map(m=>({...m,k:'m',text:m.label}))].sort((a,b)=>a.date.localeCompare(b.date)||(a.end||a.date).localeCompare(b.end||b.date)||String(a.text).localeCompare(String(b.text)));
  const tile=i=>{const dd=i.end?P(i.date).getDate()+'–'+P(i.end).getDate():P(i.date).getDate();const due=i.k==='m';const c=due?DUE:p.c;return `<div class="tile" style="background:${c.bg};color:${c.fg}">${dd}<small>${P(i.date).toLocaleDateString('en-GB',{month:'short'})}</small></div>`};
  const sub=i=>i.k==='m'?(i.min?mins(i.min):'')+(i.type==='publish'?'':' deadline'):(i.min===0?'Free':i.perDay?mins(i.min)+' per day':mins(i.min));
  const keep=window.scrollY;
  const lt=topics.find(x=>x.pid===p.id);
  $('detail').innerHTML=`<div class="dcard">
  <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><h3 style="margin:0">${esc(p.name)}</h3><button class="icon" id="x" aria-label="Close" style="flex:none">&times;</button></div>
  <div style="font-size:12px;color:var(--mut);margin:6px 0">${fmt(p.start)} – ${fmtY(p.end)} · ${days} days · <span class="chip" style="cursor:default;padding:1px 8px"><i style="background:${p.c.bg};box-shadow:0 0 0 1.5px ${p.c.fg}"></i>${p.cat}</span> <button type="button" id="inspoBtn" class="ghost" style="padding:2px 10px;font-size:12px;border-radius:14px">&#128161; ${lt?'Open in Inspo':'Add to Inspo'}</button></div>
  ${p.desc&&!lt?`<p style="margin:8px 0">${esc(p.desc)}</p>`:''}
  <div class="row" style="border-bottom:1px solid #F0E3E8;padding-bottom:10px;row-gap:10px">
    <div style="flex:1"><div style="font-size:12px;color:var(--mut)">Estimated workload</div><div style="font-size:17px;font-weight:600">${mins(tot)}</div></div>
    <div style="flex:1"><div style="font-size:12px;color:var(--mut)">Articles to publish</div><div style="font-size:17px;font-weight:600">${pubs}</div></div>
    <div style="flex:1;min-width:120px;cursor:pointer" id="nextDue" data-i="__ID__" title="Tap to highlight it in the schedule"><div style="font-size:12px;color:var(--mut)">Next due</div>${(()=>{const td=iso(new Date());
      const eff=t=>(t.end&&t.date<td&&t.end>=td)?td:t.date;
      const nx=[...p.ms.filter(m=>!m.done).map(m=>({id:m.id,date:m.date,label:m.label,kind:m.type==='publish'?'publish':'deadline'})),...p.tasks.filter(t=>!t.done).map(t=>({id:t.id,date:eff(t),label:t.text,kind:'task'}))].sort((a,b)=>a.date.localeCompare(b.date));
      const t=nx.find(m=>m.date>=td)||nx[nx.length-1];
      if(!t)return '<div style="font-size:17px;font-weight:600;color:var(--mut)">None</div>';
      const dd=diff(td,t.date);const when=dd===0?'today':dd===1?'tomorrow':dd>0?'in '+dd+' days':'overdue';nextId=t.id;
      return `<div style="font-size:17px;font-weight:600;color:${dd<0?'#b3261e':DUE.fg}" title="${esc(t.label)}">${fmt(t.date)}</div><div style="font-size:11px;color:var(--mut)">${when} · ${t.kind}</div><div style="font-size:11px;color:var(--mut);max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.label)}</div>`})()}</div>
    ${(()=>{const td=iso(new Date());const ms=[...p.ms.filter(m=>!m.done&&m.date<td),...p.tasks.filter(t=>!t.done&&(t.end||t.date)<td).map(t=>({id:t.id,label:t.text}))];missIds=ms.map(m=>m.id);
      if(!ms.length)return `<div style="flex:1;min-width:120px" id="missed"><div style="font-size:12px;color:var(--mut)">Deadline missed</div><div style="font-size:17px;font-weight:600;color:var(--mut)">0</div></div>`;
      return `<div id="missed" class="missbox" title="Tap to highlight"><div style="font-size:12px;font-weight:700;color:#A32A22;display:flex;gap:5px;align-items:center"><span aria-hidden="true">&#9888;</span>Deadline missed</div><div style="font-size:22px;font-weight:800;color:#B3261E;line-height:1.1">${ms.length}</div><div style="font-size:11px;font-weight:600;color:#A32A22;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${ms.length>1?'overdue':esc(ms[0].label)}</div></div>`})()}
    <div style="flex:1"><div style="font-size:12px;color:var(--mut)">Status</div><div style="position:relative"><button type="button" id="stBtn" style="display:flex;gap:7px;align-items:center;background:#fff;border:1px solid var(--pink-l);border-radius:10px;padding:5px 9px;color:var(--ink);font-weight:500">${sic(p.status)}<span>${p.status}</span><span style="color:var(--mut);font-size:11px">&#9662;</span></button><div id="stMenu" style="display:none;position:absolute;right:0;top:36px;z-index:5;background:#fff;border:1px solid var(--pink-l);border-radius:12px;padding:5px;box-shadow:0 6px 18px rgba(43,30,34,.15);min-width:150px">${[p.status==='Paused'?'Resume':'Paused'].map(x=>`<button type="button" class="stOpt" data-s="${x}" style="display:flex;gap:9px;align-items:center;width:100%;background:${x===p.status?'var(--pink-s)':'none'};border:0;border-radius:8px;padding:7px 9px;color:var(--ink);text-align:left">${x==='Resume'?'&#9654;':sic(x)}${x}</button>`).join('')}</div></div></div></div>
  <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--mut);margin-top:8px"><span>Progress</span><b>${pr}%</b></div><div class="prog"><i style="width:${pr}%"></i></div>
  <div class="sec" style="color:var(--ink);text-transform:none;font-size:14px;letter-spacing:0;display:flex;justify-content:space-between;align-items:center">Sprint schedule<span style="display:flex;gap:4px;align-items:center">${editSp?`<button type="button" id="undo" title="Undo" aria-label="Undo" ${hist.u.length?'':'disabled'} style="background:none;border:0;font-size:17px;color:var(--pink);padding:0 5px;opacity:${hist.u.length?1:.3}">&#8630;</button><button type="button" id="redo" title="Redo" aria-label="Redo" ${hist.r.length?'':'disabled'} style="background:none;border:0;font-size:17px;color:var(--pink);padding:0 5px;opacity:${hist.r.length?1:.3}">&#8631;</button>`:''}<button type="button" id="spEd" title="${editSp?'Done':'Edit'}" aria-label="Edit schedule" style="background:${editSp?'var(--pink)':'none'};color:${editSp?'#fff':'var(--mut)'};border:0;border-radius:10px;padding:3px 9px;font-size:${editSp?'12px':'15px'}">${editSp?'Done':'&#9998;'}</button></span></div>
  ${items.map(i=>`<div class="sp ${i.done?'done':''} ${editSp?'ed':''} ${editSp&&renId===i.id?'op':''}"><input type="checkbox" id="ck_${i.id}" data-k="${i.k}" data-i="${i.id}" ${i.done?'checked':''}><label for="ck_${i.id}" class="lb">${tile(i)}<span class="t">${editSp&&renId===i.id?`<input class="rn" data-k="${i.k}" data-i="${i.id}" value="${esc(i.text)}" style="width:100%;padding:3px 7px">`:`<b>${esc(i.text)}</b>`}${editSp&&renId===i.id?`<span>${tsel(i.min||0,'mn',`data-k="${i.k}" data-i="${i.id}"`)+(i.perDay?' <span style="font-size:11px">per day</span>':'')}</span><span><input type="date" class="dtm" data-k="${i.k}" data-i="${i.id}" value="${i.date}" title="${i.end?'First day':'Change the due date'}" style="padding:2px 5px;font-size:12px;margin-top:3px">${i.end?` &ndash; <input type="date" class="dte" data-k="${i.k}" data-i="${i.id}" value="${i.end}" title="Last day" style="padding:2px 5px;font-size:12px;margin-top:3px">`:''}</span>`:`<span>${sub(i)}</span>`}</span></label><span style="flex:1"></span>${i.k==='m'?'<span class="due">Due</span>':''}${editSp&&renId===i.id?`<select class="tys" data-i="${i.id}" aria-label="Type" title="Change the type" style="padding:2px 4px;font-size:12px">${[['task','Task'],['publish','Publish due'],['deadline','Deadline']].map(([v,l])=>`<option value="${v}" ${(i.k==='t'?'task':i.type)===v?'selected':''}>${l}</option>`).join('')}</select>`:''}${editSp?`<button type="button" class="pn" data-i="${i.id}" title="Rename" aria-label="Rename" style="background:none;border:0;color:var(--pink);font-size:14px;padding:0 4px">&#9998;</button>`:''}${editSp?`<button type="button" class="rm" data-k="${i.k}" data-i="${i.id}" title="Remove" aria-label="Remove">&times;</button>`:''}</div>`).join('')}
  <div class="row" style="margin-top:12px">${addOpen?'':'<button type="button" class="ghost" id="addOpenBtn">+ Add a task</button>'}<button class="ghost" id="lnk">Add these to my to-do lists</button></div>
  <div class="addbox" style="${addOpen?'':'display:none'}"><div style="display:flex;justify-content:space-between;align-items:center"><div class="ttl">Add a task</div><button type="button" id="addCancel" aria-label="Close" style="background:none;border:0;color:var(--mut);font-size:18px;padding:0 4px">&times;</button></div>
    <label>What is it?</label>
    <div class="seg" id="nty"><label><input type="radio" name="ty" value="task" checked> Task</label><label><input type="radio" name="ty" value="publish"> Publish due</label><label><input type="radio" name="ty" value="deadline"> Deadline</label></div>
    <label id="nl">What needs doing?</label><input id="nt" placeholder="e.g. Write the intro" style="width:100%">
    <div class="two"><div><label>On (or from)</label><input id="nd" type="date" value="${p.start}" style="width:100%"></div><div><label>Until (optional, for several days)</label><input id="ne" type="date" style="width:100%"></div></div>
    <label>Time needed</label><div style="display:flex;gap:6px;align-items:center">${tsel(30,'na','')}<label style="display:flex;gap:5px;align-items:center;margin:0 0 0 8px;font-weight:500"><input type="checkbox" id="npd"> each day</label></div>
    <button class="btn" id="addT" style="margin-top:12px;width:100%">Add task</button></div>
  <div class="sec">Notes &amp; reflections</div>
  <textarea id="nn" placeholder="What worked? What would you change?">${esc(p.notes)}</textarea>
  <div class="row" style="margin-top:12px"><button class="btn" id="ed">Edit project</button><button class="danger" id="del">Delete</button></div>
  <div id="sub"></div></div>`;
  $('x').onclick=closePanel;
  $('inspoBtn').onclick=()=>{
    let t=topics.find(x=>x.pid===p.id);
    if(!t){const no=Math.max(topNext,...topics.map(x=>x.no+1));topNext=no+1;t={id:nid('tp'),no,name:p.name,themes:CATS[p.cat]?[p.cat]:[],subs:[],summary:p.desc||'',pid:p.id};topics.push(t);p.desc='';schedSave();topCount();toast('Added to Inspo as #'+topics.length+' \u00b7 scheduled '+fmt(p.start)+' \u2013 '+fmt(p.end));showPanel();return}
    tS.open=t.id;tS.sumEd=false;tS.edId=null;tS.sched=null;setMode('top');window.scrollTo({top:0,behavior:'instant'});
  };
  $('stBtn').onclick=e=>{e.stopPropagation();const m=$('stMenu');m.style.display=m.style.display==='none'?'block':'none'};
  $('detail').querySelectorAll('.stOpt').forEach(b=>b.onclick=()=>{if(b.dataset.s==='Resume'){p.status='Planned'}else p.status='Paused';render();showPanel()});
  $('nn').oninput=e=>{p.notes=e.target.value;schedSave()};
  $('detail').querySelectorAll('input[data-k]').forEach(c=>c.onchange=()=>{const l=c.dataset.k==='t'?p.tasks:p.ms;const o=l.find(x=>x.id===c.dataset.i);o.done=c.checked;if(o.perDay&&o.end){o.ticks={};if(o.done)for(let d=o.date;d<=o.end;d=addD(d,1))o.ticks[d]=1}render();showPanel();pushTick(p,o,c.dataset.k)});
  if(editSp){$('undo').onclick=()=>{if(!hist.u.length)return;hist.r.push(snap(p));restore(p,hist.u.pop());showPanel()};$('redo').onclick=()=>{if(!hist.r.length)return;hist.u.push(snap(p));restore(p,hist.r.pop());showPanel()}}
  if($('nextDue'))$('nextDue').onclick=e=>{e.stopPropagation();clearHl();const c=$('detail').querySelector('input[data-i="'+nextId+'"]');if(c){const r=c.closest('.sp');r.classList.add('hl');r.scrollIntoView({behavior:'smooth',block:'center'})}};
  if($('missed'))$('missed').onclick=e=>{e.stopPropagation();clearHl();let first=null;missIds.forEach(id=>{const c=$('detail').querySelector('input[data-i="'+id+'"]');if(c){const r=c.closest('.sp');r.classList.add('hl','miss');first=first||r}});if(first)first.scrollIntoView({behavior:'smooth',block:'center'})};
  $('detail').onclick=e=>{if(!e.target.closest('#nextDue,#missed'))clearHl()};
  $('spEd').onclick=()=>{if(!editSp){editBase=snap(p);hist={u:[],r:[]};editSp=true}else{const gone=removedSent(p,editBase),moved=movedSent(p,editBase),ranged=rangeChanged(p,editBase),retag=retyped(p,editBase);editSp=false;editBase=null;hist={u:[],r:[]};render();toast('Saved');gone.forEach(g=>removeLines(g.p,g.o,g.k));moved.forEach(m=>moveLines(p,m.n,[[m.o,m.k]]));ranged.forEach(o=>syncRange(p,o));retag.forEach(r=>relabelLines(p,r.o,r.k))}renId=null;showPanel()};
  $('detail').querySelectorAll('.pn').forEach(b=>b.onclick=e=>{e.preventDefault();renId=renId===b.dataset.i?null:b.dataset.i;showPanel();const r=$('detail').querySelector('.rn');if(r){r.focus();r.select()}});
  $('detail').querySelectorAll('.mn.th').forEach(h=>h.onchange=()=>{const m=h.parentElement.querySelector('.tm');const o=(h.dataset.k==='t'?p.tasks:p.ms).find(x=>x.id===h.dataset.i);const v=(+h.value)*60+(+m.value);if(o&&v!==(o.min||0)){push(p);o.min=v}showPanel()});
  $('detail').querySelectorAll('.dtm').forEach(inp=>inp.onchange=()=>{
    const o=(inp.dataset.k==='t'?p.tasks:p.ms).find(x=>x.id===inp.dataset.i);if(!o||!inp.value||inp.value===o.date){showPanel();return}
    push(p);const n=diff(o.date,inp.value);o.date=inp.value;
    if(o.end){if(o.perDay){if(o.end<o.date)o.end=o.date}else o.end=addD(o.end,n)}
    const last=o.end||o.date;if(last>p.end)p.end=last;if(o.date<p.start)p.start=o.date;showPanel()});
  $('detail').querySelectorAll('.tys').forEach(sel=>sel.onchange=()=>{
    const id=sel.dataset.i,to=sel.value;
    const t=p.tasks.find(x=>x.id===id),m=p.ms.find(x=>x.id===id);
    if(!t&&!m)return;
    push(p);
    if(to==='task'){
      if(m){p.ms=p.ms.filter(x=>x!==m);const n={id:m.id,text:m.label,date:m.date,min:m.min||0,done:!!m.done};if(m.sent){n.sent=true;n.keys=m.keys;n.moves=m.moves}p.tasks.push(n)}
    }else if(t){
      p.tasks=p.tasks.filter(x=>x!==t);
      const n={id:t.id,date:t.date,label:t.text,short:t.text.split(' ').slice(0,2).join(' '),type:to,min:t.min||0,done:!!t.done};
      if(t.sent){n.sent=true;n.keys=t.keys;n.moves=t.moves}
      p.ms.push(n);
    }else m.type=to;
    showPanel()});
  $('detail').querySelectorAll('.dte').forEach(inp=>inp.onchange=()=>{
    const o=p.tasks.find(x=>x.id===inp.dataset.i);if(!o||!inp.value||inp.value===o.end){showPanel();return}
    push(p);o.end=inp.value<o.date?o.date:inp.value;if(o.end>p.end)p.end=o.end;showPanel()});
  $('detail').querySelectorAll('.mn.tm').forEach(m=>m.onchange=()=>m.parentElement.querySelector('.th').onchange())
  $('detail').querySelectorAll('.rn').forEach(r=>{const save=()=>{const v=r.value.trim();const o=(r.dataset.k==='t'?p.tasks:p.ms).find(x=>x.id===r.dataset.i);if(v&&o&&v!==(r.dataset.k==='t'?o.text:o.label)){push(p);if(r.dataset.k==='t')o.text=v;else o.label=v;return true}return false};r.onkeydown=e=>{if(e.key==='Enter'){save();renId=null;showPanel()}if(e.key==='Escape'){renId=null;showPanel()}};r.onblur=()=>{if(save())showPanel()}});
  $('detail').querySelectorAll('.rm').forEach(b=>b.onclick=e=>{e.preventDefault();push(p);const l=b.dataset.k==='t'?'tasks':'ms';p[l]=p[l].filter(x=>x.id!==b.dataset.i);showPanel()});
  if($('addOpenBtn'))$('addOpenBtn').onclick=()=>{addOpen=true;showPanel();$('nt').focus()};
  const tyv=()=>$('detail').querySelector('input[name=ty]:checked').value;
  $('detail').querySelectorAll('input[name=ty]').forEach(r=>r.onchange=()=>{const t=tyv(),one=t!=='task';$('nl').textContent=t==='publish'?'Which article is being published?':t==='deadline'?'What is due?':'What needs doing?';$('ne').closest('div').style.display=one?'none':'';$('npd').parentElement.style.display=one?'none':'';$('nd').closest('div').querySelector('label').textContent=one?'Due on':'On (or from)'});
  $('addCancel').onclick=()=>{addOpen=false;showPanel()};
  $('addT').onclick=()=>{const t=$('nt').value.trim();if(!t){toast('Type what needs doing');$('nt').focus();return}const d=$('nd').value||p.start;let e=$('ne').value;if(e&&e<=d)e='';const mn=(+$('detail').querySelector('.na.th').value)*60+(+$('detail').querySelector('.na.tm').value);const ty=$('detail').querySelector('input[name=ty]:checked').value;if(ty!=='task'){p.ms.push({id:nid('m'),date:d,label:t,short:t.split(' ').slice(0,2).join(' '),type:ty,min:mn,done:false});if(d>p.end)p.end=d;if(d<p.start)p.start=d;addOpen=false;render();showPanel();toast(ty==='publish'?'Publish day added':'Deadline added');return}const o={id:nid('t'),text:t,date:d,min:mn,done:false};if(e){o.end=e;o.perDay=$('npd').checked}p.tasks.push(o);const last=e||d;if(last>p.end)p.end=last;if(d<p.start)p.start=d;addOpen=false;render();showPanel();toast('Task added')};
  $('lnk').onclick=()=>todoDialog(p);
  $('ed').onclick=()=>editForm(p);
  $('del').onclick=async()=>{
    const sent=[...p.tasks,...p.ms].some(o=>o.sent);
    const yes=await askCard('Delete this project?','"'+p.name+'" and all its tasks will be deleted.'+(sent?' Its lines in your to-do lists will be removed too.':'')+' This cannot be undone.','Yes, delete','Keep it');
    if(!yes)return;
    [...p.tasks.map(o=>[o,'t']),...p.ms.map(o=>[o,'m'])].forEach(([o,k])=>removeLines(p,o,k));projects=projects.filter(x=>x!==p);closePanel();render();toast('Project deleted');
  };
  $('detail').classList.add('show');window.scrollTo(0,keep);
}

// ---------- send the project's lines to the daily to-do lists ----------
function todoJobs(p){
  const td=iso(new Date()),jobs=[],label=x=>p.name+': '+x;
  let skipped=0;
  const add=(o,date,text,k)=>{if(date<td){skipped++;return}jobs.push({o,date,text,k})};
  p.tasks.filter(t=>!t.done&&!t.sent).forEach(t=>{
    if(t.perDay&&t.end){for(let d=t.date;d<=t.end;d=addD(d,1))add(t,d,label(t.text),'t')}
    else add(t,t.date,label(t.text),'t')});
  p.ms.filter(m=>!m.done&&!m.sent).forEach(m=>add(m,m.date,label((m.type==='publish'?'Publish: ':'Deadline: ')+m.label),'m'));
  return{jobs,skipped};
}
function todoDialog(p){
  const {jobs,skipped}=todoJobs(p);
  const box=$('sub');
  if(typeof dbGet==='undefined'||typeof dbSet==='undefined'){box.innerHTML='<div class="wbox" style="margin-top:12px">The to-do lists are not ready yet. Try again in a moment.</div>';return}
  if(!jobs.length){box.innerHTML=`<div class="wbox" style="margin-top:12px">Nothing new to add. Everything that is not done and not past is already in your to-do lists.${skipped?' ('+skipped+' on days that have passed were left out.)':''}</div>`;return}
  const days=new Set(jobs.map(j=>j.date)).size;
  box.innerHTML=`<div class="wbox" style="margin-top:12px"><b>Add to your to-do lists?</b>
    <div style="margin:6px 0">${jobs.length} line${jobs.length>1?'s':''} will go on ${days} day${days>1?'s':''}, each on its own date, starting with "${esc(p.name)}:". Lines you already added, ticked lines and past days are skipped.${skipped?' ('+skipped+' past left out.)':''}</div>
    <button class="btn" id="tdYes">Add them</button> <button class="ghost" id="tdNo">Cancel</button></div>`;
  $('tdNo').onclick=()=>box.innerHTML='';
  $('tdYes').onclick=async()=>{
    $('tdYes').disabled=true;$('tdYes').textContent='Adding...';
    const by={};jobs.forEach(j=>{(by[j.date]=by[j.date]||[]).push(j)});
    try{
      for(const date of Object.keys(by).sort()){
        const key='day:'+date;let data=null;
        try{const r=await dbGet(key);if(r&&r.value)data=JSON.parse(r.value)}catch(e){data=null}
        if(!data){const[y,m,d]=date.split('-');data={weekday:['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][P(date).getDay()],date:d+'/'+m+'/'+y,events:[],checklist:[]}}
        data.checklist=data.checklist||[];
        by[date].forEach(j=>data.checklist.push({text:j.text,done:false,studio:{p:p.id,k:j.k,i:j.o.id,d:j.date}}));
        await dbSet(key,JSON.stringify(data));
        by[date].forEach(j=>{j.o.sent=true;j.o.keys=j.o.keys||[];if(!j.o.keys.includes(j.date))j.o.keys.push(j.date)});
      }
      toast('Added '+jobs.length+' to your to-do lists');
    }catch(err){toast('Could not add all of them. Press the button again to add the rest.')}
    try{if(typeof refreshSavedDays==='function')await refreshSavedDays()}catch(e){}
    box.innerHTML='';schedSave();
  };
}

// ---------- the to-do lists stay in step with Studio ----------
// Every line sent to a day carries studio:{p: project, k: 't'|'m', i: item id, d: key}.
// The key is the date it was first sent for and never changes. o.keys lists the keys of
// one item, o.moves[key] is the day the line sits on now if it was moved.
let syncing=false;
const actual=(o,key)=>(o.moves&&o.moves[key])||key;
const lineMatch=(p,k,o,key)=>it=>it.studio&&it.studio.p===p.id&&it.studio.k===k&&it.studio.i===o.id&&it.studio.d===key&&it.status!=='rescheduled';
const onScr=date=>typeof currentDateStr==='function'&&currentDateStr()===date&&typeof checklist!=='undefined';
async function dayList(date,create){
  if(onScr(date))return{list:checklist,save:async()=>{if(typeof renderChecklist==='function')renderChecklist();await saveDay()}};
  const r=await dbGet('day:'+date);let data=null;
  if(r&&r.value)data=JSON.parse(r.value);
  if(!data){
    if(!create)return null;
    const[y,m,d]=date.split('-');
    data={weekday:['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][P(date).getDay()],date:d+'/'+m+'/'+y,events:[],checklist:[]};
  }
  data.checklist=data.checklist||[];
  return{list:data.checklist,save:()=>dbSet('day:'+date,JSON.stringify(data))};
}
const ready=()=>typeof dbGet!=='undefined'&&typeof dbSet!=='undefined';
async function pushTick(p,o,k){
  if(!o.sent||!ready())return;
  const done=!!o.done;
  syncing=true;
  try{
    for(const key of (o.keys||[])){
      const date=actual(o,key),dl=await dayList(date,false);if(!dl)continue;
      const line=dl.list.find(lineMatch(p,k,o,key));
      if(!line||!!line.done===done)continue;
      line.done=done;if(!line.id)line.id=nid('t');
      await dl.save();
      if(window.Tracker&&Tracker.onTaskToggle)await Tracker.onTaskToggle(date,line);
    }
  }catch(err){toast('Could not update your to-do list for that tick.')}
  syncing=false;
}
async function removeLines(p,o,k,only){
  if(!o.sent||!ready())return;
  syncing=true;
  try{
    for(const key of (only||o.keys||[])){
      const date=actual(o,key),dl=await dayList(date,false);if(!dl)continue;
      const idx=dl.list.findIndex(lineMatch(p,k,o,key));if(idx<0)continue;
      const line=dl.list[idx];
      if(window.Tracker&&Tracker.onTaskRemoved)await Tracker.onTaskRemoved(date,line);
      dl.list.splice(idx,1);await dl.save();
    }
  }catch(err){toast('Could not remove some lines from your to-do list.')}
  syncing=false;
}
async function moveLines(p,n,only){
  if(!ready()||!n)return;
  syncing=true;
  try{
    const all=only||[...p.tasks.map(o=>[o,'t']),...p.ms.map(o=>[o,'m'])];
    for(const[o,k]of all){
      if(!o.sent)continue;
      for(const key of (o.keys||[])){
        const from=actual(o,key),to=addD(from,n);
        const a=await dayList(from,false);if(!a)continue;
        const idx=a.list.findIndex(lineMatch(p,k,o,key));if(idx<0)continue;
        const line=a.list[idx];if(line.done)continue;     // a ticked line stays where it was paid
        a.list.splice(idx,1);await a.save();
        const b=await dayList(to,true);b.list.push(line);await b.save();
        o.moves=o.moves||{};o.moves[key]=to;
      }
    }
    if(typeof refreshSavedDays==='function')await refreshSavedDays();
  }catch(err){toast('Could not move some lines in your to-do lists.')}
  syncing=false;schedSave();
}
function movedSent(p,base){
  if(!base)return[];
  const b=JSON.parse(base),out=[];
  const chk=(list,k)=>list.forEach(o=>{if(!o.sent)return;const old=(k==='t'?b.t:b.m).find(x=>x.id===o.id);if(old&&old.date!==o.date)out.push({o,k,n:diff(old.date,o.date)})});
  chk(p.tasks,'t');chk(p.ms,'m');return out.filter(m=>!(m.o.perDay&&m.o.end));
}
function retyped(p,base){
  if(!base)return[];
  const b=JSON.parse(base),out=[];
  p.tasks.forEach(o=>{if(o.sent&&b.m.some(x=>x.id===o.id))out.push({o,k:'t'})});
  p.ms.forEach(o=>{if(!o.sent)return;const ot=b.t.find(x=>x.id===o.id),om=b.m.find(x=>x.id===o.id);if(ot||(om&&om.type!==o.type))out.push({o,k:'m'})});
  return out;
}
// the type of a line changed: keep its to-do lines, just update their name and tag
async function relabelLines(p,o,k){
  if(!ready())return;
  syncing=true;
  try{
    for(const key of (o.keys||[])){
      const date=actual(o,key),dl=await dayList(date,false);if(!dl)continue;
      const line=dl.list.find(it=>it.studio&&it.studio.p===p.id&&it.studio.i===o.id&&it.studio.d===key&&it.status!=='rescheduled');
      if(!line)continue;
      line.studio.k=k;
      line.text=p.name+': '+(k==='m'?(o.type==='publish'?'Publish: ':'Deadline: ')+o.label:o.text);
      await dl.save();
    }
  }catch(err){}
  syncing=false;
}
function rangeChanged(p,base){
  if(!base)return[];
  const b=JSON.parse(base);
  return p.tasks.filter(o=>o.sent&&o.perDay&&o.end&&b.t.some(x=>x.id===o.id&&(x.date!==o.date||x.end!==o.end)));
}
// a daily task got a new first or last day: drop the lines outside it, add the new days
async function syncRange(p,o){
  if(!ready())return;
  syncing=true;
  try{
    const td=iso(new Date()),want=new Set();
    for(let d=o.date;d<=o.end;d=addD(d,1))want.add(d);
    const drop=(o.keys||[]).filter(k=>!want.has(actual(o,k)));
    await removeLines(p,o,'t',drop);syncing=true;
    o.keys=(o.keys||[]).filter(k=>!drop.includes(k));
    drop.forEach(k=>{if(o.moves)delete o.moves[k];if(o.ticks)delete o.ticks[k]});
    const have=new Set((o.keys||[]).map(k=>actual(o,k)));
    for(const d of want){
      if(have.has(d)||d<td)continue;
      const dl=await dayList(d,true);
      dl.list.push({text:p.name+': '+o.text,done:false,studio:{p:p.id,k:'t',i:o.id,d}});
      await dl.save();o.keys=o.keys||[];o.keys.push(d);
    }
    o.skipped=0;
    o.done=Object.keys(o.ticks||{}).length>=rangeNeed(o);
    if(typeof refreshSavedDays==='function')await refreshSavedDays();
  }catch(err){toast('Could not update every day in your to-do lists.')}
  syncing=false;schedSave();render();
}
function removedSent(p,base){
  if(!base)return[];
  const b=JSON.parse(base),out=[];
  const has=id=>p.tasks.some(x=>x.id===id)||p.ms.some(x=>x.id===id);   // a line that only changed type is not removed
  b.t.forEach(o=>{if(o.sent&&!has(o.id))out.push({p,o,k:'t'})});
  b.m.forEach(o=>{if(o.sent&&!has(o.id))out.push({p,o,k:'m'})});
  return out;
}
// change a project from a to-do hook, whether or not Studio has loaded its data
async function mutateProject(pid,fn){
  const p=loaded&&loadedUid===currentUid?projects.find(x=>x.id===pid):null;
  if(p){if(fn(p)===false)return;render();if(openId===p.id&&!editSp)showPanel();return}
  const ref=ucol('projects').doc(pid),d=await ref.get();if(!d.exists)return;
  const q=d.data();q.tasks=q.tasks||[];q.ms=q.ms||[];if(fn(q)===false)return;
  await ref.update({tasks:q.tasks,ms:q.ms,start:q.start,end:q.end,status:q.status||'Planned',updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
}
const findItem=(q,s)=>(s.k==='t'?q.tasks:q.ms).find(x=>x.id===s.i);
const rangeNeed=o=>diff(o.date,o.end)+1-(o.skipped||0);
// called by the Tracker when a to-do is ticked in the timetable
async function todoToggled(date,item){
  const s=item&&item.studio;if(!s||syncing||typeof currentUid==='undefined'||!currentUid)return;
  try{await mutateProject(s.p,(q)=>{
    const o=findItem(q,s);if(!o)return;
    if(s.k==='t'&&o.perDay&&o.end){
      o.ticks=o.ticks||{};if(item.done)o.ticks[s.d]=1;else delete o.ticks[s.d];
      o.done=Object.keys(o.ticks).length>=rangeNeed(o);
    }else o.done=!!item.done;
    autoStatus(q);
  })}catch(err){}
}
// called by the Tracker when a to-do line is deleted in the timetable
async function todoRemoved(date,item){
  const s=item&&item.studio;if(!s||syncing||typeof currentUid==='undefined'||!currentUid||item.status==='rescheduled')return;
  try{
    let kind='';
    await mutateProject(s.p,(q)=>{const o=findItem(q,s);kind=!o?'':(s.k==='t'&&o.perDay&&o.end)?'day':'one';return false});
    if(!kind)return;
    let drop=false;
    if(kind==='one')drop=await askCard('Remove it from Studio too?','"'+item.text+'" is also a line in your Studio project.','Yes, remove it','Keep it in Studio');
    await mutateProject(s.p,(q)=>{
      const o=findItem(q,s);if(!o)return false;
      if(kind==='day'){                      // one day of a daily task: just forget that day
        o.keys=(o.keys||[]).filter(x=>x!==s.d);o.skipped=(o.skipped||0)+1;if(o.ticks)delete o.ticks[s.d];
        if(!o.keys.length)o.sent=false;
        o.done=rangeNeed(o)>0&&Object.keys(o.ticks||{}).length>=rangeNeed(o);
      }else if(drop){const l=s.k==='t'?q.tasks:q.ms;l.splice(l.indexOf(o),1)}
      else{o.sent=false;o.keys=[];o.moves={}}      // stays in Studio; the button can add it again
    });
  }catch(err){}
}
// a small pink and gold question card (works even while Studio is hidden)
function askCard(title,text,yes,no){
  return new Promise((res)=>{
    const ov=document.createElement('div');
    ov.style.cssText='position:fixed;inset:0;background:rgba(43,30,34,.45);display:flex;align-items:center;justify-content:center;z-index:99999;padding:16px;font-family:Inter,system-ui,sans-serif';
    ov.innerHTML=`<div style="background:#fff;border:1px solid #EBC9D3;border-radius:18px;max-width:380px;width:100%;padding:18px;box-shadow:0 10px 30px rgba(43,30,34,.25);color:#2B1E22">
      <div style="font-size:17px;font-weight:700;margin-bottom:6px">${esc(title)}</div>
      <div style="font-size:14px;color:#6E5A60;margin-bottom:14px;line-height:1.4">${esc(text)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" id="acY" style="all:unset;cursor:pointer;background:#C8436F;color:#fff;border-radius:12px;padding:9px 14px;font-weight:600;font-size:14px">${esc(yes)}</button><button type="button" id="acN" style="all:unset;cursor:pointer;background:#fff;color:#C8436F;border:1px solid #C8436F;border-radius:12px;padding:8px 13px;font-weight:600;font-size:14px">${esc(no)}</button></div></div>`;
    const done=(v)=>{ov.remove();res(v)};
    ov.querySelector('#acY').onclick=()=>done(true);ov.querySelector('#acN').onclick=()=>done(false);
    document.body.appendChild(ov);
  });
}
// called by the wrapper below when a to-do line is moved to another day
async function todoMoved(item,toDate){
  const s=item&&item.studio;if(!s||typeof currentUid==='undefined'||!currentUid)return;
  try{await mutateProject(s.p,(q)=>{
    const o=findItem(q,s);if(!o)return;
    o.moves=o.moves||{};o.moves[s.d]=toDate;
    if(!(s.k==='t'&&o.perDay&&o.end)){o.date=toDate}
    if(toDate>q.end)q.end=toDate;if(toDate<q.start)q.start=toDate;
  })}catch(err){}
}
// the timetable's "move to another day" makes a fresh copy of the line: give the copy the link too
if(typeof rescheduleItem==='function'&&!window.__stuResched){
  window.__stuResched=1;
  const orig=rescheduleItem;
  window.rescheduleItem=async function(idx,target){
    const it=typeof checklist!=='undefined'?checklist[idx]:null;
    const s=it&&it.studio?JSON.parse(JSON.stringify(it.studio)):null,text=it&&it.text;
    const res=await orig.apply(this,arguments);
    if(s&&ready()){
      try{
        const dl=await dayList(target,false);
        if(dl){
          const line=[...dl.list].reverse().find(x=>x.text===text&&!x.studio);
          if(line){line.studio=s;await dl.save()}
        }
        await todoMoved({studio:s},target);
      }catch(err){}
    }
    return res;
  };
}
function reschedule(p){
  $('sub').innerHTML=`<div class="form"><label>Move the whole project (tasks and deadlines shift with it) to start on</label><div class="row"><input type="date" id="ns" value="${p.start}"><button class="btn" id="go">Move</button></div></div>`;
  $('go').onclick=()=>{const n=diff(p.start,$('ns').value);if(!n)return;moveLines(p,n);const mv=s=>addD(s,n);p.start=mv(p.start);p.end=mv(p.end);p.tasks.forEach(t=>{t.date=mv(t.date);if(t.end)t.end=mv(t.end)});p.ms.forEach(m=>m.date=mv(m.date));view={y:P(p.start).getFullYear(),m:P(p.start).getMonth()};render();showPanel();toast('Moved by '+n+' day'+(Math.abs(n)>1?'s':''))};
}
function editForm(p,day,draft){
  const isNew=!p;const q=Object.assign({},p||{name:'',cat:Object.keys(CATS)[0],cal:(calView!=='all'?calView:(CALS.some(x=>x.id===defView)?defView:CALS[0].id)),desc:'',start:day||iso(new Date(view.y,view.m,1)),end:day?addD(day,6):iso(new Date(view.y,view.m,7))});
  if(!CATS[q.cat])q.cat=Object.keys(CATS)[0];
  if(draft)Object.assign(q,draft.q);
  if(!CATS[q.cat])q.cat=Object.keys(CATS)[0];
  $('panel').innerHTML=`<h3>${isNew?'New project':'Edit project'}</h3><div class="form">
  <label>Name</label><input id="fn" value="${esc(q.name)}" placeholder="e.g. 7 Days of Breaking the Routine">
  ${isNew||!topics.some(x=>x.pid===q.id)?`<label>Description</label><textarea id="fd">${esc(q.desc)}</textarea>`:''}
  <label>Category <button type="button" id="fcEd" style="background:none;border:0;color:var(--pink);font-size:11px;font-weight:600;padding:0 4px">&#9998; Edit categories</button></label><select id="fc">${Object.keys(CATS).map(c=>`<option ${c===q.cat?'selected':''}>${c}</option>`).join('')}</select>
  <label>Which calendar?</label><div class="seg" id="fcal">${CALS.map((c,k)=>`<label><input type="radio" name="cl" value="${c.id}" ${(q.cal&&CALS.some(x=>x.id===q.cal)?q.cal:(calView!=='all'?calView:(CALS.some(x=>x.id===defView)?defView:CALS[0].id)))===c.id?'checked':''}> ${esc(c.name)}</label>`).join('')}</div>
  <label>Colour</label><div id="pal" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px"></div>
  <div id="cprev" style="margin-top:10px"></div>
  <div class="two"><div><label>Start</label><input type="date" id="fs" value="${q.start}"></div><div><label>End</label><input type="date" id="fe" value="${q.end}"></div></div>
  <div class="row" style="margin-top:14px"><button class="btn" id="sv">Save</button><button class="ghost" id="cn">Cancel</button></div></div>`;
  $('ov').classList.add('open');
  let pick=(draft&&draft.pick)||(p&&p.c)||CATS[q.cat];
  const grab=()=>({pick,q:{name:$('fn').value,desc:$('fd')?$('fd').value:q.desc,cat:$('fc').value,cal:(root.querySelector('input[name=cl]:checked')||{}).value,start:$('fs').value,end:$('fe').value}});
  $('fcEd').onclick=()=>{const d=grab();catManager(()=>editForm(p,day,d))};
  const drawPal=()=>{$('pal').innerHTML=PAL.map((c,i)=>`<button type="button" data-i="${i}" title="${c.n}" aria-label="${c.n}" style="width:34px;height:34px;border-radius:50%;background:${c.bg};border:${c.bg===pick.bg?'3px solid '+c.fg:'2px solid #fff'};box-shadow:0 0 0 1px #E4CED6;padding:0"></button>`).join('');
    $('pal').insertAdjacentHTML('beforeend',`<label title="Pick any colour" style="position:relative;width:34px;height:34px;border-radius:50%;background:conic-gradient(#f66,#fd6,#6d8,#6cf,#a6f,#f6b,#f66);box-shadow:0 0 0 ${pick.custom?'3px '+pick.fg:'1px #E4CED6'};cursor:pointer;margin:0"><input type="color" id="cc" value="${pick.hex||'#C8436F'}" style="position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;padding:0;border:0"></label><span style="font-size:11px;color:var(--mut);align-self:center">Colour wheel</span>`);
    $('cc').oninput=e=>{pick=fromHex(e.target.value);drawPrev()};
    $('cc').onchange=()=>drawPal();
    $('pal').querySelectorAll('button').forEach(b=>b.onclick=()=>{pick=PAL[+b.dataset.i];drawPal()});
    drawPrev()};
  const drawPrev=()=>{$("cprev").innerHTML=`<div style="background:${pick.bg};color:${pick.fg};border-radius:8px;padding:5px 10px;font-weight:600;font-size:12px">${esc($('fn').value||'Your project name')}</div>`};
  drawPal();$('fn').oninput=drawPrev;
  $('fc').onchange=()=>{pick=CATS[$('fc').value];drawPal()};
  $('cn').onclick=()=>{$('ov').classList.remove('open');if(!isNew)showPanel()};
  $('sv').onclick=()=>{const n=$('fn').value.trim();if(!n){toast('Please give it a name');return}
    let s=$('fs').value,e=$('fe').value;if(e<s)e=s;
    if(isNew){const np={id:nid('p'),name:n,desc:$('fd').value,cat:$('fc').value,c:pick,cal:root.querySelector('input[name=cl]:checked').value,status:'Planned',start:s,end:e,notes:'',tasks:[],ms:[{id:nid('m'),date:e,label:'Deadline',short:'Due',type:'deadline',min:0,done:false}]};projects.push(np);openId=np.id;toast('Added to the '+calLabel(np.cal)+' calendar')}
    else Object.assign(p,{name:n,desc:$('fd')?$('fd').value:p.desc,cat:$('fc').value,c:pick,cal:root.querySelector('input[name=cl]:checked').value,start:s,end:e});
    $('ov').classList.remove('open');render();showPanel()};
}

// ---------- categories: add, rename, recolour, delete ----------
function catManager(back,sub){
  $('ov').classList.add('open');
  const used=n=>projects.filter(p=>p.cat===n).length;
  const sw=c=>`<i style="width:16px;height:16px;border-radius:5px;background:${c.bg};border:1.5px solid ${c.fg};display:inline-block;flex:none"></i>`;
  const list=()=>{
    $('panel').innerHTML=`<h3>Categories</h3><div style="font-size:12px;color:var(--mut);margin:2px 0 8px">The legend updates by itself.</div>
    ${Object.entries(CATS).map(([n,c])=>`<div style="display:flex;gap:10px;align-items:center;padding:7px 0;border-bottom:1px solid #F5E4E9">${sw(c)}<b style="flex:1;font-weight:600">${esc(n)}</b><span style="font-size:11px;color:var(--mut)">${used(n)} project${used(n)===1?'':'s'}</span><button type="button" class="cEd" data-n="${esc(n)}" aria-label="Edit ${esc(n)}" style="background:none;border:0;color:var(--pink);font-size:15px;padding:0 4px">&#9998;</button></div>`).join('')}
    <div class="row" style="margin-top:12px"><button class="ghost" id="cNew">+ New category</button><button class="btn" id="cDone">Done</button></div>`;
    $('cDone').onclick=()=>{render();back()};
    $('cNew').onclick=()=>form(null);
    $('panel').querySelectorAll('.cEd').forEach(b=>b.onclick=()=>form(b.dataset.n));
  };
  const form=(old)=>{
    let pick=old?{...CATS[old]}:{...PAL[Object.keys(CATS).length%PAL.length]};
    $('panel').innerHTML=`<h3>${old?'Edit category':'New category'}</h3><div class="form">
      <label>Name</label><input id="cn1" value="${old?esc(old):''}" maxlength="20" placeholder="e.g. Travel">
      <label>Colour</label><div id="cpal" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px"></div>
      <div id="cpv" style="margin-top:10px"></div>
      <div id="cerr" style="color:#b3261e;font-size:12px;margin-top:6px"></div>
      <div class="row" style="margin-top:14px"><button class="btn" id="cSave">Save</button><button class="ghost" id="cBack">Back</button>${old&&Object.keys(CATS).length>1?'<button class="danger" id="cDel" style="margin-left:auto">Delete</button>':''}</div><div id="cdlg"></div></div>`;
    const prev=()=>{$('cpv').innerHTML=`<div style="background:${pick.bg};color:${pick.fg};border-radius:8px;padding:5px 10px;font-weight:600;font-size:12px">${esc($('cn1').value||'Category name')}</div>`};
    const pal=()=>{$('cpal').innerHTML=PAL.map((c,i)=>`<button type="button" data-i="${i}" title="${c.n}" aria-label="${c.n}" style="width:34px;height:34px;border-radius:50%;background:${c.bg};border:${c.bg===pick.bg?'3px solid '+c.fg:'2px solid #fff'};box-shadow:0 0 0 1px #E4CED6;padding:0"></button>`).join('')+`<label title="Pick any colour" style="position:relative;width:34px;height:34px;border-radius:50%;background:conic-gradient(#f66,#fd6,#6d8,#6cf,#a6f,#f6b,#f66);box-shadow:0 0 0 ${pick.custom?'3px '+pick.fg:'1px #E4CED6'};cursor:pointer;margin:0"><input type="color" id="ccc" value="${pick.hex||'#C8436F'}" style="position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;padding:0;border:0"></label><span style="font-size:11px;color:var(--mut);align-self:center">Colour wheel</span>`;
      $('ccc').oninput=e=>{pick=fromHex(e.target.value);prev()};$('ccc').onchange=()=>pal();
      $('cpal').querySelectorAll('button').forEach(b=>b.onclick=()=>{pick={...PAL[+b.dataset.i]};pal()});prev()};
    pal();$('cn1').oninput=prev;
    const fin=()=>{render();back()};
    $('cBack').onclick=sub?fin:list;
    $('cSave').onclick=()=>{
      const n=$('cn1').value.trim().slice(0,20);
      if(!n){$('cerr').textContent='Give it a name.';return}
      if(n!==old&&CATS[n]){$('cerr').textContent='You already have a category with that name.';return}
      const c={bg:pick.bg,fg:pick.fg};
      if(old){
        const oc=CATS[old],next={};
        Object.keys(CATS).forEach(k=>{if(k===old)next[n]=c;else next[k]=CATS[k]});
        CATS=next;
        topics.forEach(t=>{t.themes=t.themes.map(x=>x===old?n:x)});if(subs[old]){subs[n]=subs[old];delete subs[old]}
        projects.forEach(p=>{if(p.cat===old){p.cat=n;if(p.c&&p.c.bg===oc.bg)p.c=Object.assign({},c)}});   // projects that used the category colour follow it
        if(focus===old)focus=n;
      }else CATS[n]=c;
      schedSave();sub?fin():list();
    };
    if($('cDel'))$('cDel').onclick=()=>{
      const k=used(old),others=Object.keys(CATS).filter(x=>x!==old);
      $('cdlg').innerHTML=`<div class="wbox" style="margin-top:12px"><b>Delete "${esc(old)}"?</b>${k?`<div style="margin:6px 0">${k} project${k>1?'s':''} will move to <select id="cmv" style="padding:2px 6px">${others.map(o=>`<option>${esc(o)}</option>`).join('')}</select>.</div>`:''}<button class="danger" id="cYes">Yes, delete</button> <button class="ghost" id="cNo">Keep</button></div>`;
      $('cNo').onclick=()=>$('cdlg').innerHTML='';
      $('cYes').onclick=()=>{const to=k?$('cmv').value:null;projects.forEach(p=>{if(p.cat===old){p.cat=to;if(p.c&&p.c.bg===CATS[old].bg)p.c=Object.assign({},CATS[to])}});const gs=subs[old]||[];topics.forEach(t=>{t.themes=t.themes.filter(x=>x!==old);t.subs=t.subs.filter(x=>!gs.includes(x))});delete subs[old];delete CATS[old];if(focus===old)focus=null;schedSave();sub?fin():list()};
    };
  };
  if(sub==='new')form(null);else if(sub&&sub.edit)form(sub.edit);else list();
}
function closePanel(){const was=!!openId;discard();$('ov').classList.remove('open');$('detail').innerHTML='';$('detail').classList.remove('show','anim');if(was)window.scrollTo({top:0,behavior:'instant'});openId=null;render()}
let legOn=false;
const wire=()=>{$('ov').onclick=e=>{if(e.target===$('ov'))closePanel()};
$('legBtn').onclick=()=>{legOn=!legOn;$('legend').style.display=legOn?'flex':'none';$('key').style.display=legOn?'flex':'none';$('legBtn').innerHTML=legOn?'Hide legend &#8249;':'Show legend &#8250;'};
$('newBtn').onclick=()=>editForm(null);
$('vsw').querySelectorAll('button').forEach(b=>b.onclick=()=>setMode(b.dataset.m));
$('prev').onclick=()=>{view.m--;if(view.m<0){view.m=11;view.y--}render()};
$('next').onclick=()=>{view.m++;if(view.m>11){view.m=0;view.y++}render()};
// swipe the calendar left/right (phone) to change month
(()=>{const cal=root.querySelector('.cal');if(!cal)return;let x0=0,y0=0,t0=0,on=false;
  cal.addEventListener('touchstart',e=>{if(e.touches.length!==1){on=false;return}on=true;x0=e.touches[0].clientX;y0=e.touches[0].clientY;t0=Date.now()},{passive:true});
  cal.addEventListener('touchend',e=>{if(!on)return;on=false;const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;
    if(Date.now()-t0<700&&Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.6)(dx<0?$('next'):$('prev')).click()},{passive:true});
})();
$('todayBtn').onclick=()=>{const t=new Date();view={y:t.getFullYear(),m:t.getMonth()};render()};
};

// ---------- Topics: a queue of ideas you can put on the calendar ----------
// users/{uid}/topics/{id} = { no, name, themes[], subs[], summary, pid }   pid = the calendar project it became
// Themes ARE the calendar categories (CATS). Sub-themes live in the settings doc (subs) and only show here.
let topics = [], subs = {}, topNext = 1, mode = 'cal';
let tS = { sort: 'no', dir: -1, fo: false, fT: '', fS: '', fSt: '', fM: '', edit: false, open: null, sched: null, add: false, menu: false, edId: null, sumEd: false };
const tProj = (t) => (t.pid ? projects.find((p) => p.id === t.pid) : null);
const dm = (s) => { const d = P(s); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'); };
const subsFor = (th) => th.flatMap((k) => subs[k] || []);
const subTheme = (s) => Object.keys(subs).find((k) => (subs[k] || []).includes(s));
const tchip = (n, dash) => { const c = CATS[n] || { bg: '#eee', fg: '#555' }; return `<span class="tch${dash ? ' dsh' : ''}" style="background:${dash ? '#fff' : c.bg};color:${c.fg};border-color:${c.fg}">${esc(dash ? n : n)}</span>`; };
const schedDef = () => { const a = iso(new Date()); return [a, addD(a, 6)]; };
const firstCat = (t) => (t.themes.find((x) => CATS[x]) || Object.keys(CATS)[0]);
function topCount() {
  const el = root && $('tcnt'); if (!el) return;
  const w = topics.filter((t) => !tProj(t)).length; el.textContent = w ? '(' + w + ')' : '';
}
function setMode(m) {
  mode = m;
  $('calPart').style.display = m === 'cal' ? '' : 'none';
  $('topPart').style.display = m === 'top' ? '' : 'none';
  $('navBox').style.display = m === 'cal' ? '' : 'none';
  $('newBtn').style.display = m === 'cal' ? '' : 'none';
  root.querySelectorAll('#vsw button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
  closePop();
  if (m === 'top') drawTopics(); else render();
}
let popFor = null;
function closePop() { popFor = null; const p = root && $('tpop'); if (p) p.style.display = 'none'; }
function openPop(btn) {
  const t = topics.find((x) => x.id === btn.dataset.t), f = btn.dataset.f; if (!t) return;
  popFor = { t: t.id, f };
  const pop = $('tpop');
  let body = '';
  if (f === 'th') body = Object.entries(CATS).map(([n, c]) => `<label class="pit"><input type="checkbox" data-v="${esc(n)}" ${t.themes.includes(n) ? 'checked' : ''}><i style="background:${c.bg};border-color:${c.fg}"></i>${esc(n)}</label>`).join('');
  else if (!t.themes.length) body = '<div class="mut" style="padding:6px 8px">Pick a theme first.</div>';
  else body = t.themes.map((k) => ((subs[k] || []).length ? `<div class="pgh">${esc(k)}</div>` + subs[k].map((s) => `<label class="pit"><input type="checkbox" data-v="${esc(s)}" ${t.subs.includes(s) ? 'checked' : ''}>${esc(s)}</label>`).join('') : `<div class="mut" style="padding:4px 8px">No sub-themes under ${esc(k)}.</div>`)).join('');
  pop.innerHTML = body + '<div class="phint">Add or edit themes in &#8942; &rarr; Manage themes</div>';
  const r = btn.getBoundingClientRect();
  pop.style.display = 'block';
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 240)) + 'px';
  pop.style.top = (r.bottom + 4) + 'px';
  pop.querySelectorAll('input').forEach((i) => i.onchange = () => {
    const v = i.dataset.v, arr = f === 'th' ? t.themes : t.subs, k = arr.indexOf(v);
    if (i.checked && k < 0) arr.push(v); if (!i.checked && k >= 0) arr.splice(k, 1);
    if (f === 'th') t.subs = t.subs.filter((s) => t.themes.includes(subTheme(s)));
    syncTopicProject(t); schedSave(); drawTopics();
    const nb = root.querySelector(`.tdd[data-t="${t.id}"][data-f="${f}"]`); if (nb) openPop(nb);
  });
}
function syncTopicProject(t) {
  const p = tProj(t); if (!p) return;
  const cat = firstCat(t); p.name = t.name; p.cat = cat; p.c = Object.assign({}, CATS[cat]); render();
}
function applyDates(p, s, e) {
  if (e < s) e = s;
  const n = diff(p.start, s);
  if (n) {
    moveLines(p, n);
    const mv = (x) => addD(x, n);
    p.start = mv(p.start); p.end = mv(p.end);
    p.tasks.forEach((x) => { x.date = mv(x.date); if (x.end) x.end = mv(x.end); });
    p.ms.forEach((m) => { m.date = mv(m.date); });
  }
  const oldEnd = p.end; p.end = e;
  p.ms.forEach((m) => { if (m.date === oldEnd && m.type === 'deadline' && m.label === 'Deadline') m.date = e; else if (m.date > e) m.date = e; });
  p.tasks.forEach((x) => { if (x.date > e) x.date = e; if (x.end && x.end > e) x.end = e; });
}
async function topicDelete(t) {
  const pj = tProj(t);
  const yes = await askCard('Delete this topic?', pj ? '"' + t.name + '" is on your calendar (' + fmt(pj.start) + ' \u2013 ' + fmt(pj.end) + '). Deleting it removes the topic and the calendar project with its tasks. Any lines in your to-do lists are removed too.' : '"' + t.name + '" will be deleted.', pj ? 'Yes, delete both' : 'Yes', pj ? 'No, keep' : 'No');
  if (!yes) return;
  if (pj) {
    [...pj.tasks.map((o) => [o, 't']), ...pj.ms.map((o) => [o, 'm'])].forEach(([o, k]) => removeLines(pj, o, k));
    projects = projects.filter((x) => x !== pj); if (openId === pj.id) closePanel(); render();
  }
  topics = topics.filter((x) => x !== t); if (tS.open === t.id) tS.open = null; if (tS.edId === t.id) tS.edId = null; if (tS.sched === t.id) tS.sched = null;
  schedSave(); drawTopics(); toast('Topic deleted');
}
// the No. column counts 1, 2, 3... in the order topics were created, so it renumbers by itself
const rk = (t) => [...topics].sort((a, b) => (a.no - b.no) || (topics.indexOf(a) - topics.indexOf(b))).indexOf(t) + 1;
const inMonth = (t, m) => { const p = tProj(t); return !!p && p.start.slice(0, 7) <= m && p.end.slice(0, 7) >= m; };
const dmy = (s) => dm(s) + '/' + P(s).getFullYear();
const TSTAT = ['Not scheduled', 'Scheduled', 'In progress', 'Completed', 'Paused'];
const statOf = (t) => { const p = tProj(t); if (!p) return 'Not scheduled'; return p.status === 'Done' ? 'Completed' : p.status === 'Planned' ? 'Scheduled' : p.status; };
const stIcon = (x) => x === 'Not scheduled' ? '' : x === 'Scheduled' ? sic('Planned') : x === 'Completed' ? sic('Done') : sic(x);
function drawTopics() {
  const box = $('topPart'); if (!box) return;
  if (loaded) topics.forEach((t) => { if (t.pid && !tProj(t)) t.pid = null; });
  topCount();
  const n = topics.length, sc = topics.filter(tProj).length;
  const keyOf = (t, k) => k === 'no' ? rk(t) : k === 'name' ? t.name.toLowerCase() : k === 'theme' ? (t.themes[0] || '~').toLowerCase() : k === 'sub' ? (t.subs[0] || '~').toLowerCase() : k === 'st' ? TSTAT.indexOf(statOf(t)) : (tProj(t) ? tProj(t).start : '9999');
  const ok = (t) => (!tS.fT || t.themes.includes(tS.fT)) && (!tS.fS || t.subs.includes(tS.fS)) && (!tS.fSt || statOf(t) === tS.fSt) && (!tS.fM || inMonth(t, tS.fM));
  const rows = topics.filter(ok).sort((a, b) => { const x = keyOf(a, tS.sort), y = keyOf(b, tS.sort); return (x < y ? -1 : x > y ? 1 : 0) * tS.dir; });
  const active = !!(tS.fT || tS.fS || tS.fSt || tS.fM);
  const months = [...new Set(topics.flatMap((t) => { const p = tProj(t); if (!p) return []; const o = []; for (let d = new Date(P(p.start).getFullYear(), P(p.start).getMonth(), 1); d <= P(p.end); d.setMonth(d.getMonth() + 1)) o.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); return o; }))].sort();
  const allSubs = [...new Set(Object.keys(CATS).flatMap((k) => subs[k] || []))];
  const hd = (k, l) => `<button type="button" class="ths" data-k="${k}">${l}${tS.sort === k ? (tS.dir < 0 ? ' &#9660;' : ' &#9650;') : ''}</button>`;
  const cell = (t, f) => { const arr = f === 'th' ? t.themes : t.subs; return `<button type="button" class="tdd" data-t="${t.id}" data-f="${f}">${arr.length ? arr.map((x) => (f === 'th' ? tchip(x) : `<span class="tch dsh" style="color:${(CATS[subTheme(x)] || { fg: '#777' }).fg};border-color:${(CATS[subTheme(x)] || { fg: '#bbb' }).fg}">${esc(x)}</span>`)).join('') : '<span class="mut">' + (f === 'th' ? '+ theme' : '+ sub-theme') + '</span>'} <small>&#9662;</small></button>`; };
  const schedBox = (t) => {
    const p = tProj(t), d = schedDef();
    return `<div class="tx"><div class="two"><div><label>Start</label><input type="date" class="ss" value="${p ? p.start : d[0]}"></div><div><label>End</label><input type="date" class="se" value="${p ? p.end : d[1]}"></div></div>
      ${p ? '' : `<label>Calendar</label><select class="sc">${CALS.map((c) => `<option value="${c.id}" ${(calView === c.id || (calView === 'all' && c.id === (CALS.some((x) => x.id === defView) ? defView : CALS[0].id))) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`}
      <div class="mut" style="margin-top:6px">Category on the calendar: ${tchip(firstCat(t))} <span>(first theme picked)</span></div>
      <div class="row"><button type="button" class="btn tsv" data-t="${t.id}">${p ? 'Save new dates' : 'Add to schedule'}</button><button type="button" class="ghost tcn">Cancel</button></div></div>`;
  };
  const editBox = (t) => {
    const p = tProj(t);
    return `<div class="tx"><label>Topic</label><input class="en" value="${esc(t.name)}">
      <label>Themes</label><div class="chs">${Object.entries(CATS).map(([k, c]) => `<label class="ci"><input type="checkbox" class="eth" value="${esc(k)}" ${t.themes.includes(k) ? 'checked' : ''}><span style="background:${c.bg};color:${c.fg}">${esc(k)}</span></label>`).join('')}</div>
      <label>Sub-themes</label><div class="chs">${subsFor(t.themes).length ? subsFor(t.themes).map((s) => `<label class="ci"><input type="checkbox" class="esb" value="${esc(s)}" ${t.subs.includes(s) ? 'checked' : ''}><span class="dsh" style="color:${(CATS[subTheme(s)] || { fg: '#777' }).fg};border-color:${(CATS[subTheme(s)] || { fg: '#777' }).fg}">${esc(s)}</span></label>`).join('') : '<span class="mut">Pick a theme with sub-themes first.</span>'}</div>
      <label>Summary</label><textarea class="es" style="min-height:90px">${esc(t.summary)}</textarea>
      ${p ? `<div class="two"><div><label>Planned start</label><input type="date" class="eds" value="${p.start}"></div><div><label>Planned end</label><input type="date" class="ede" value="${p.end}"></div></div>` : ''}
      <div class="row"><button type="button" class="btn esv" data-t="${t.id}">Save</button><button type="button" class="ghost tcn">Cancel</button></div></div>`;
  };
  const phone = window.innerWidth <= 700;
  const sumBox = (t) => `<div class="tdrop"><div class="tsl"><span>Summary</span>${tS.sumEd ? '<button type="button" class="tpe tok" id="tsok" title="Save" aria-label="Save">&#10003;</button>' : '<button type="button" class="tpe" id="tpen" title="Edit summary" aria-label="Edit summary">&#9998;</button>'}</div>${tS.sumEd ? `<textarea id="tsta" class="tsta">${esc(t.summary)}</textarea>` : `<div class="tsum" id="tsum">${t.summary ? esc(t.summary) : '<span class="mut">Nothing yet. Tap the pen to jot a quick summary of what you intend to write.</span>'}</div>`}</div>`;
  const rowHtml = (t) => {
    const p = tProj(t);
    const stx = statOf(t), sc2 = p ? `<button type="button" class="ok tvc" data-t="${t.id}" title="View in calendar">&#10003; ${dmy(p.start)} &ndash; ${dmy(p.end)}</button>${tS.edit ? ' <button type="button" class="ghost sm tre" data-t="' + t.id + '">Reschedule</button>' : ''}` : `<button type="button" class="btn sm tad" data-t="${t.id}">Add to schedule</button>`;
    const st = `<span class="tsx s${TSTAT.indexOf(stx)}">${stIcon(stx)} ${stx}</span>`;
    return `<div class="trow${tS.open === t.id ? ' sel' : ''}"><b class="tno">#${rk(t)}</b><button type="button" class="tnm" data-t="${t.id}">${esc(t.name)}</button><div>${cell(t, 'th')}</div><div>${cell(t, 'sb')}</div><div class="tsc">${sc2}</div><div class="tst">${st}</div>${tS.edit ? `<div class="tac"><button type="button" class="tpe ted" data-t="${t.id}" title="Edit" aria-label="Edit">&#9998;</button><button type="button" class="tpe tdl" data-t="${t.id}" title="Delete" aria-label="Delete">&times;</button></div>` : ''}</div>`
      + (phone && tS.open === t.id ? sumBox(t) : '') + (tS.sched === t.id ? schedBox(t) : '') + (tS.edId === t.id ? editBox(t) : '');
  };
  const cur = topics.find((x) => x.id === tS.open);
  const side = cur && !phone ? `<aside class="tside" id="tside"><div class="tsh"><b>#${rk(cur)} ${esc(cur.name)}</b><button type="button" class="tpe" id="tclose" title="Close" aria-label="Close">&rsaquo;</button></div>
    <div class="tsl"><span>Summary</span>${tS.sumEd ? '<button type="button" class="tpe tok" id="tsok" title="Save" aria-label="Save">&#10003;</button>' : '<button type="button" class="tpe" id="tpen" title="Edit summary" aria-label="Edit summary">&#9998;</button>'}</div>
    ${tS.sumEd ? `<textarea id="tsta" class="tsta">${esc(cur.summary)}</textarea>` : `<div class="tsum" id="tsum">${cur.summary ? esc(cur.summary) : '<span class="mut">Nothing yet. Tap the pen to jot a quick summary of what you intend to write.</span>'}</div>`}</aside>` : '';
  box.innerHTML = `<div class="tmain"><div class="tleft">
    <div class="tbar"><div class="tstat"><b>${n} topic${n === 1 ? '' : 's'}</b> &middot; ${sc} of ${n} scheduled<div class="tprog"><i style="width:${n ? Math.round(sc / n * 100) : 0}%"></i></div></div>
      <div class="tbtns"><button type="button" class="tic" id="tfil" title="Filter" aria-label="Filter"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M3 4h18l-7 9v6l-4 2v-8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>${active ? '<i class="tdotr"></i>' : ''}</button>
      <button type="button" class="btn sm" id="tadd">+ Topic</button>
      <span style="position:relative"><button type="button" class="tic" id="tmen" title="More" aria-label="More">&#8942;</button><div class="tmenu" id="tmenu" style="display:${tS.menu ? 'block' : 'none'}"><button type="button" id="tmed">${tS.edit ? '&#10003; Done editing' : '&#9998; Edit'}</button><button type="button" id="tmth">Manage themes</button></div></span></div></div>
    ${tS.fo ? `<div class="tfil"><select id="ftT"><option value="">All themes</option>${Object.keys(CATS).map((k) => `<option ${tS.fT === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select><select id="ftS"><option value="">All sub-themes</option>${allSubs.map((k) => `<option ${tS.fS === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select><select id="ftSt"><option value="">Any status</option>${TSTAT.map((x) => `<option ${tS.fSt === x ? 'selected' : ''}>${x}</option>`).join('')}</select><select id="ftM"><option value="">Any schedule month</option>${months.map((m) => `<option value="${m}" ${tS.fM === m ? 'selected' : ''}>${P(m + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</option>`).join('')}</select>${active ? '<button type="button" class="ghost sm" id="tclr">Clear filters</button>' : ''}</div>` : ''}
    ${tS.add ? '<div class="tx" style="margin-bottom:8px"><label>New topic</label><div style="display:flex;gap:8px;flex-wrap:wrap"><input id="tnn" placeholder="What is the topic?" style="flex:1;min-width:160px"><button type="button" class="btn sm" id="tnok">Add</button><button type="button" class="ghost sm" id="tnno">Cancel</button></div></div>' : ''}
    <div class="tbl${tS.edit ? ' ed' : ''}"><div class="trow thd">${hd('no', 'No.')}${hd('name', 'Topic')}${hd('theme', 'Theme')}${hd('sub', 'Sub-themes')}${hd('sch', 'Schedule')}${hd('st', 'Status')}${tS.edit ? '<span></span>' : ''}</div>
    ${rows.length ? rows.map(rowHtml).join('') : `<div class="mut" style="padding:16px;text-align:center">${n ? 'No topics match the filter.' : 'No topics yet. Tap + Topic to add your first idea.'}</div>`}</div>
    ${tS.edit ? '<div style="display:flex;justify-content:center;margin-top:12px"><button type="button" class="tdone" id="tdone">&#10003; Done editing</button></div>' : ''}
    </div>${side}</div>`;
  // ---- wiring ----
  const b = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
  b('tfil', () => { tS.fo = !tS.fo; drawTopics(); });
  b('tadd', () => { tS.add = !tS.add; drawTopics(); if (tS.add) $('tnn').focus(); });
  b('tmen', (e) => { e.stopPropagation(); tS.menu = !tS.menu; drawTopics(); });
  b('tdone', () => { tS.edit = false; tS.edId = null; tS.sched = null; drawTopics(); });
  b('tmed', () => { tS.edit = !tS.edit; tS.menu = false; tS.edId = null; drawTopics(); });
  b('tmth', () => { tS.menu = false; drawTopics(); themeManager(); });
  b('tclr', () => { tS.fT = tS.fS = tS.fSt = tS.fM = ''; drawTopics(); });
  ['ftT:fT', 'ftS:fS', 'ftSt:fSt', 'ftM:fM'].forEach((x) => { const [i, k] = x.split(':'); const e = $(i); if (e) e.onchange = () => { tS[k] = e.value; drawTopics(); }; });
  const addNow = () => { const v = $('tnn').value.trim(); if (!v) { toast('Type the topic first'); return; } const no = Math.max(topNext, ...topics.map((x) => x.no + 1)); topNext = no + 1; topics.push({ id: nid('tp'), no, name: v, themes: [], subs: [], summary: '', pid: null }); tS.add = false; schedSave(); drawTopics(); };
  b('tnok', addNow); b('tnno', () => { tS.add = false; drawTopics(); });
  if ($('tnn')) $('tnn').onkeydown = (e) => { if (e.key === 'Enter') addNow(); if (e.key === 'Escape') { tS.add = false; drawTopics(); } };
  box.querySelectorAll('.ths').forEach((h) => h.onclick = () => { const k = h.dataset.k; if (tS.sort === k) tS.dir = -tS.dir; else { tS.sort = k; tS.dir = k === 'no' ? -1 : 1; } drawTopics(); });
  box.querySelectorAll('.tdd').forEach((d) => d.onclick = (e) => { e.stopPropagation(); if (popFor && popFor.t === d.dataset.t && popFor.f === d.dataset.f) closePop(); else openPop(d); });
  box.querySelectorAll('.tnm').forEach((d) => d.onclick = () => { tS.open = tS.open === d.dataset.t ? null : d.dataset.t; tS.sumEd = false; drawTopics(); });
  box.querySelectorAll('.tvc').forEach((d) => d.onclick = (e) => {
    e.stopPropagation();
    const pop = $('tpop'), r = d.getBoundingClientRect(); popFor = { t: d.dataset.t, f: 'vc' };
    pop.innerHTML = '<div class="pxr"><button type="button" class="pcn" title="Close" aria-label="Close">&times;</button></div><button type="button" class="pgo">&#128197; View in calendar</button>';
    pop.style.display = 'block'; pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 220)) + 'px'; pop.style.top = (r.bottom + 4) + 'px';
    pop.querySelector('.pcn').onclick = closePop;
    pop.querySelector('.pgo').onclick = () => {
      const t = topics.find((x) => x.id === d.dataset.t), pj = t && tProj(t); closePop(); if (!pj) return;
      if (calView !== 'all' && calView !== pj.cal) calView = pj.cal;
      view = { y: P(pj.start).getFullYear(), m: P(pj.start).getMonth() };
      setMode('cal'); openProject(pj.id);
    };
  });
  box.querySelectorAll('.tad').forEach((d) => d.onclick = () => { tS.sched = d.dataset.t; tS.edId = null; drawTopics(); });
  box.querySelectorAll('.tre').forEach((d) => d.onclick = () => { tS.sched = d.dataset.t; tS.edId = null; drawTopics(); });
  box.querySelectorAll('.ted').forEach((d) => d.onclick = () => { tS.edId = tS.edId === d.dataset.t ? null : d.dataset.t; tS.sched = null; drawTopics(); });
  box.querySelectorAll('.tdl').forEach((d) => d.onclick = () => topicDelete(topics.find((x) => x.id === d.dataset.t)));
  box.querySelectorAll('.tcn').forEach((d) => d.onclick = () => { tS.sched = null; tS.edId = null; drawTopics(); });
  box.querySelectorAll('.tsv').forEach((d) => d.onclick = () => {
    const t = topics.find((x) => x.id === d.dataset.t), x = d.closest('.tx'); const s = x.querySelector('.ss').value, e = x.querySelector('.se').value;
    if (!s) { toast('Pick a start date'); return; }
    const p = tProj(t);
    if (p) { applyDates(p, s, e || s); toast('Dates saved'); }
    else {
      const cat = firstCat(t), en = e && e >= s ? e : s;
      const np = { id: nid('p'), name: t.name, desc: '', cat, c: Object.assign({}, CATS[cat]), cal: x.querySelector('.sc').value, status: 'Planned', start: s, end: en, notes: '', tasks: [], ms: [{ id: nid('m'), date: en, label: 'Deadline', short: 'Due', type: 'deadline', min: 0, done: false }] };
      projects.push(np); t.pid = np.id; toast('Added to the ' + calLabel(np.cal) + ' calendar');
    }
    tS.sched = null; render(); schedSave(); drawTopics();
  });
  box.querySelectorAll('.esv').forEach((d) => d.onclick = () => {
    const t = topics.find((x) => x.id === d.dataset.t), x = d.closest('.tx'); const nm = x.querySelector('.en').value.trim(); if (!nm) { toast('Give the topic a name'); return; }
    t.name = nm; t.themes = [...x.querySelectorAll('.eth:checked')].map((i) => i.value); t.subs = [...x.querySelectorAll('.esb:checked')].map((i) => i.value).filter((s) => t.themes.includes(subTheme(s)));
    t.summary = x.querySelector('.es').value;
    const p = tProj(t); syncTopicProject(t);
    if (p && x.querySelector('.eds')) { const s = x.querySelector('.eds').value, e = x.querySelector('.ede').value; if (s && (s !== p.start || e !== p.end)) applyDates(p, s, e || s); }
    tS.edId = null; render(); schedSave(); drawTopics(); toast('Topic saved');
  });
  box.querySelectorAll('.eth').forEach((c) => c.onchange = () => { // keep the sub-theme list in step with the ticked themes
    const t = topics.find((x) => x.id === tS.edId); const x = c.closest('.tx'); t.name = x.querySelector('.en').value || t.name; t.summary = x.querySelector('.es').value;
    t.themes = [...x.querySelectorAll('.eth:checked')].map((i) => i.value); t.subs = [...x.querySelectorAll('.esb:checked')].map((i) => i.value).filter((s) => t.themes.includes(subTheme(s))); drawTopics();
  });
  b('tclose', () => { tS.open = null; tS.sumEd = false; drawTopics(); });
  b('tpen', () => { tS.sumEd = true; drawTopics(); const a = $('tsta'); if (a) { a.focus(); a.setSelectionRange(a.value.length, a.value.length); } });
  b('tsok', () => { cur.summary = $('tsta').value; tS.sumEd = false; syncTopicProject(cur); schedSave(); drawTopics(); });
  // the summary box grows with its text, then scrolls inside once it is as tall as the list (or as tall as it is wide)
  const sizeSum = () => {
    const el = $('tsta') || $('tsum'); if (!el) return;
    const side = $('tside'), tbl = box.querySelector('.tbl'); const wide = window.innerWidth > 700 && !!side;
    const maxH = wide ? Math.max(200, Math.min(tbl ? tbl.offsetHeight : 600, side.offsetWidth * 1.05)) : 100000;
    el.style.maxHeight = maxH + 'px'; el.style.overflowY = 'auto';
    if (el.id === 'tsta') { el.style.height = 'auto'; el.style.height = Math.min(Math.max(el.scrollHeight + 2, 200), maxH) + 'px'; el.oninput = sizeSum; }
  };
  sizeSum();
}
// ---- Manage themes (the same list as the calendar categories, plus sub-themes) ----
let tmOpen = {}, tmEd = null;
function themeManager() {
  $('ov').classList.add('open');
  const draw = () => {
    $('panel').innerHTML = `<h3>Manage themes</h3><div class="mut" style="margin:2px 0 8px">Themes are the same as your calendar categories. Sub-themes are only seen in Topics.</div>
    ${Object.entries(CATS).map(([n, c]) => { const op = !!tmOpen[n]; return `<div class="tmr"><div class="tmh"><button type="button" class="tma" data-n="${esc(n)}" aria-label="Show sub-themes">${op ? '&#9662;' : '&#9656;'}</button><i class="tdot" style="background:${c.bg};border-color:${c.fg}"></i><b style="flex:1;font-weight:600">${esc(n)}</b><span class="mut">${(subs[n] || []).length} sub</span><button type="button" class="tpe tme" data-n="${esc(n)}" title="Rename, recolour or delete" aria-label="Edit ${esc(n)}">&#9998;</button></div>
      ${op ? `<div class="tsub">${(subs[n] || []).map((s) => (tmEd && tmEd.n === n && tmEd.s === s) ? `<div class="tsr"><input class="tsin" value="${esc(s)}"><button type="button" class="btn sm tsok">Save</button></div>` : `<div class="tsr"><span style="flex:1">${esc(s)}</span><button type="button" class="tpe tsre" data-n="${esc(n)}" data-s="${esc(s)}" aria-label="Rename">&#9998;</button><button type="button" class="tpe tsd" data-n="${esc(n)}" data-s="${esc(s)}" aria-label="Delete">&times;</button></div>`).join('')}
        <div class="tsr"><input class="tsi" data-n="${esc(n)}" placeholder="+ New subtheme"><button type="button" class="btn sm tsa" data-n="${esc(n)}">Add</button></div></div>` : ''}</div>`; }).join('')}
    <div id="tmerr" style="color:#b3261e;font-size:12px;margin-top:6px"></div>
    <div class="row" style="margin-top:10px"><button type="button" class="ghost" id="tmNew">+ New theme</button><button type="button" class="btn" id="tmDone">Done</button></div>`;
    const err = (m) => { $('tmerr').textContent = m; };
    const dupe = (s) => Object.values(subs).some((a) => a.includes(s));
    $('tmDone').onclick = () => { $('ov').classList.remove('open'); render(); drawTopics(); };
    $('tmNew').onclick = () => catManager(themeManager, 'new');
    $('panel').querySelectorAll('.tma').forEach((b) => b.onclick = () => { tmOpen[b.dataset.n] = !tmOpen[b.dataset.n]; tmEd = null; draw(); });
    $('panel').querySelectorAll('.tme').forEach((b) => b.onclick = () => catManager(themeManager, { edit: b.dataset.n }));
    $('panel').querySelectorAll('.tsa').forEach((b) => b.onclick = () => { const n = b.dataset.n, i = b.parentElement.querySelector('.tsi'), v = i.value.trim().slice(0, 24); if (!v) return; if (dupe(v)) { err('You already have a sub-theme called "' + v + '".'); return; } (subs[n] = subs[n] || []).push(v); schedSave(); draw(); });
    $('panel').querySelectorAll('.tsi').forEach((i) => i.onkeydown = (e) => { if (e.key === 'Enter') i.parentElement.querySelector('.tsa').click(); });
    $('panel').querySelectorAll('.tsre').forEach((b) => b.onclick = () => { tmEd = { n: b.dataset.n, s: b.dataset.s }; draw(); });
    $('panel').querySelectorAll('.tsok').forEach((b) => b.onclick = () => { const v = b.parentElement.querySelector('.tsin').value.trim().slice(0, 24); if (!v) return; if (v !== tmEd.s && dupe(v)) { err('You already have a sub-theme called "' + v + '".'); return; } const a = subs[tmEd.n], k = a.indexOf(tmEd.s); a[k] = v; topics.forEach((t) => { t.subs = t.subs.map((x) => x === tmEd.s ? v : x); }); tmEd = null; schedSave(); draw(); });
    $('panel').querySelectorAll('.tsd').forEach((b) => b.onclick = () => { const n = b.dataset.n, s = b.dataset.s; subs[n] = subs[n].filter((x) => x !== s); topics.forEach((t) => { t.subs = t.subs.filter((x) => x !== s); }); schedSave(); draw(); });
  };
  draw();
}

// ---------- saving and loading ----------
let loaded = false, loadedUid = null, loading = false, saving = false, again = false, saveTimer = null;
let lastP = {}, lastT = {}, lastS = '';
const settingsJson = () => JSON.stringify({ cals: CALS, defView, cats: CATS, subs, topNext });
const clean = (p) => JSON.parse(JSON.stringify(p));
const ucol = (name) => db.collection('users').doc(currentUid).collection(name);

function schedSave() {
  if (!loaded) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 1200);
}
async function flush() {
  clearTimeout(saveTimer);
  if (!loaded || editSp) return;             // a half-finished schedule edit is never saved
  if (saving) { again = true; return; }
  const ops = [];
  const seen = {}, seenT = {};
  projects.forEach((p) => {
    const j = JSON.stringify(clean(p)); seen[p.id] = 1;
    if (lastP[p.id] !== j) ops.push({ col: 'projects', id: p.id, j, data: JSON.parse(j) });
  });
  topics.forEach((t) => {
    const j = JSON.stringify(clean(t)); seenT[t.id] = 1;
    if (lastT[t.id] !== j) ops.push({ col: 'topics', id: t.id, j, data: JSON.parse(j) });
  });
  const gone = Object.keys(lastP).filter((id) => !seen[id]).map((id) => ({ col: 'projects', id }))
    .concat(Object.keys(lastT).filter((id) => !seenT[id]).map((id) => ({ col: 'topics', id })));
  const sj = settingsJson(), sChanged = sj !== lastS;
  if (!ops.length && !gone.length && !sChanged) return;
  saving = true;
  try {
    const stamp = firebase.firestore.FieldValue.serverTimestamp();
    for (let i = 0; i < Math.max(1, Math.ceil((ops.length + gone.length) / 400)); i++) {
      const b = db.batch();
      ops.slice(i * 400, i * 400 + 400).forEach((o) => b.set(ucol(o.col).doc(o.id), Object.assign(o.data, { updatedAt: stamp })));
      gone.slice(Math.max(0, i * 400 - ops.length), Math.max(0, i * 400 - ops.length) + 400).forEach((g) => b.delete(ucol(g.col).doc(g.id)));
      await b.commit();
    }
    if (sChanged) { const o = JSON.parse(sj); await ucol('studio').doc('settings').set({ cals: o.cals, defView, cats: o.cats, subs: o.subs, topNext: o.topNext, updatedAt: stamp }); }
    ops.forEach((o) => { (o.col === 'topics' ? lastT : lastP)[o.id] = o.j; });
    gone.forEach((g) => { delete (g.col === 'topics' ? lastT : lastP)[g.id]; });
    lastS = sj;
  } catch (err) {
    toast('Could not save just now. Studio will try again.');
    setTimeout(schedSave, 8000);
  }
  saving = false;
  if (again) { again = false; schedSave(); }
}
async function load() {
  if (loading) return;
  loading = true; loaded = false;
  $('stuBody').style.display = 'none';
  $('stuLoad').style.display = 'block';
  $('stuLoad').textContent = 'Opening Studio...';
  try {
    const uidNow = currentUid;
    const [snap, st, tsnap] = await Promise.all([ucol('projects').get(), ucol('studio').doc('settings').get(), ucol('topics').get()]);
    projects = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).map((p) => {
      p.tasks = p.tasks || []; p.ms = p.ms || []; p.notes = p.notes || ''; p.desc = p.desc || '';
      p.status = p.status || 'Planned';
      p.c = p.c || CATS[p.cat] || PAL[0];
      delete p.updatedAt;
      return p;
    });
    topics = tsnap.docs.map((d) => Object.assign({ id: d.id }, d.data())).map((t, i) => {
      t.name = t.name || 'Topic'; t.themes = Array.isArray(t.themes) ? t.themes : []; t.subs = Array.isArray(t.subs) ? t.subs : [];
      t.summary = t.summary || ''; t.pid = t.pid || null; t.no = +t.no || (i + 1); delete t.updatedAt; return t;
    });
    subs = {}; topNext = 1;
    CALS = [{ id: 'personal', name: 'Personal' }, { id: 'blog', name: 'Blog' }]; defView = 'all'; CATS = JSON.parse(JSON.stringify(DEFCATS));
    if (st.exists) {
      const v = st.data() || {};
      if (Array.isArray(v.cals) && v.cals.length) CALS = v.cals.map((c) => ({ id: String(c.id), name: String(c.name || 'Calendar') }));
      if (typeof v.defView === 'string') defView = v.defView;
      if (v.cats && typeof v.cats === 'object' && Object.keys(v.cats).length) CATS = v.cats;
      if (v.subs && typeof v.subs === 'object') subs = v.subs;
      if (+v.topNext) topNext = +v.topNext;
    }
    // a project that points at a calendar that no longer exists goes to the first one
    projects.forEach((p) => { if (!CALS.some((c) => c.id === p.cal)) p.cal = CALS[0].id; });
    if (!(defView === 'all' || CALS.some((c) => c.id === defView))) defView = 'all';
    calView = defView;
    lastP = {}; projects.forEach((p) => { lastP[p.id] = JSON.stringify(clean(p)); });
    lastT = {}; topics.forEach((t) => { lastT[t.id] = JSON.stringify(clean(t)); });
    lastS = settingsJson();
    loadedUid = uidNow; loaded = true;
    $('stuLoad').style.display = 'none'; $('stuBody').style.display = 'block';
    render();
    if (mode === 'top') drawTopics(); else topCount();
  } catch (err) {
    $('stuLoad').innerHTML = 'Could not open Studio. Check your internet, then <button type="button" id="stuRetry" style="color:#C8436F;font-weight:700;text-decoration:underline">try again</button>.';
    $('stuRetry').onclick = load;
  }
  loading = false;
}

// ---------- the page itself ----------
function build() {
  root = document.getElementById('studioSection');
  if (!document.getElementById('stuSub')) {
    // the calendar name sits right under the page title "Studio" (shown only while Studio is open)
    const h1 = document.getElementById('mainTitle');
    if (h1) { const sb = document.createElement('div'); sb.id = 'stuSub'; sb.className = 'subtitle'; sb.textContent = 'Everything'; h1.parentNode.insertBefore(sb, h1.nextSibling); }
  }
  root.innerHTML = `<div id="stuLoad" class="stu-load" style="display:none"></div>
  <div id="stuBody">
  <div class="top">
    <div class="nav" id="navBox"><button class="icon" id="prev" aria-label="Previous month">&#8249;</button><h2 id="title"></h2><button class="icon" id="next" aria-label="Next month">&#8250;</button><button class="ghost" id="todayBtn">This month</button></div>
    <div class="rt"><span class="sw" id="vsw"><button type="button" class="on" data-m="cal" title="Calendar">&#128197;<span class="lb2"> Calendar</span></button><button type="button" data-m="top" title="Inspo">&#128161;<span class="lb2"> Inspo</span> <small id="tcnt"></small></button></span>
    <button class="btn" id="newBtn">+ New project</button></div>
  </div>
  <div id="calPart">
  <div class="seg3" id="calSw"></div>
  <div id="calEd"></div>
  <button id="legBtn" type="button" style="background:none;border:0;padding:2px 2px 8px;font-size:12px;color:var(--mut);font-weight:500">Show legend &#8250;</button>
  <div class="legend" id="legend" style="display:none"></div>
  <div class="cal"><div class="dow" id="dow"></div><div id="weeks"></div></div>
  <div class="key" id="key" style="display:none"><span><i style="background:#EBD8E4"></i>Project duration</span><span><i style="background:#F7E1D2"></i>Publishing deadline</span><span id="stKey"></span></div>
  <div id="detail"></div>
  </div>
  <div id="topPart" style="display:none"></div>
  </div>
  <div id="tpop" class="tpop" style="display:none"></div>
  <div class="overlay" id="ov"><div class="panel" id="panel"></div></div>
  <div class="toast" id="toast"></div>`;
  $('dow').innerHTML = DOW.map((d) => `<div>${d}</div>`).join('');
  $('stKey').innerHTML = ['Planned', 'In progress', 'Done', 'Paused'].map((x) => sic(x) + ' ' + x).join(' &nbsp; ');
  wire();
}

let built = false, listening = false;
function open() {
  if (!built) { build(); built = true; }
  if (!listening) {
    listening = true;
    document.addEventListener('click', docClick);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.style.display !== 'none') closePanel(); });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  }
  if (typeof currentUid === 'undefined' || !currentUid) return;
  if (loaded && loadedUid === currentUid) { render(); if (mode === 'top') drawTopics(); return; }
  if (loadedUid && loadedUid !== currentUid) { projects = []; topics = []; lastP = {}; lastT = {}; closePanelQuiet(); }
  load();
}
function closePanelQuiet() { openId = null; if (root) { $('detail').innerHTML = ''; $('detail').classList.remove('show', 'anim'); } }
window.Studio = { open, flush, todoToggled, todoRemoved };
})();
