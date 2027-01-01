/*
  finance.js: the Finance tab inside the Tracker (budget pots, savings goals, trips,
  budget planner, loans, year view).

  PRIVATE: your money numbers are saved only in your own Firestore, under
  users/{your id}/finance/ . They are never put in the coin ledger and never
  sit in this public site's files.
    plan        categories + their colours, budget-planner versions, loans
    p_{id}      one savings goal or trip (its expenses, savings, revenue)
    m_YYYY-MM   one calendar month (budget choice, expenses, revenue)
  Each document is one JSON string ({ value, updatedAt }), the same way the timetable saves.
  Loaded once when you first open the Finance tab; saved about 1.5 seconds after a change
  (and when you leave the page). Nothing is saved until the load has worked, so a bad
  connection can never overwrite your data.
*/
(function () {
'use strict';
let H = null, colFn = null, loaded = false, loading = false, needsSetup = false, loadErr = '', saveErr = '';
const lastJ = {};            // what each document held when last loaded or saved
let saveT = null, saving = false, again = false;

const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const ML=MON;
// Month numbers count from Dec 2026 = 0 (the first month of your planner). Calendar months, 1st to last day.
function miOf(y,m0){return (y-2026)*12+m0-11}
function miToYM(mi){const t=11+mi;return [2026+Math.floor(t/12),((t%12)+12)%12]}
function MNAME(mi){const [y,m]=miToYM(mi);return MON[m]+' '+y}
function mkey(mi){const [y,m]=miToYM(mi);return y+'-'+String(m+1).padStart(2,'0')}
function todayMi(){const t=new Date();return Math.max(0,miOf(t.getFullYear(),t.getMonth()))}
function maxMi(){return Math.max(12,todayMi()+12)}
function curYear(){return Math.max(2026,new Date().getFullYear())}
let hideArrow=false;
const state={bMenu:false,xMenu:false,plShut:{},svEdit:false,addOpen:false,addG:'',gEdit:false,gDel:false,gDue:'',gdn:'',gdt:'',gds:'',secShut:{},dp:{attr:'',m:''},edD:'',editX:false,ed:-1,edDel:-1,nxd:todayIso(),nxw:'',nxc:'Meal',rcvMode:'amt',rcvDraft:'',rcv:-1,rcvIn:'',bk:false,delCat:'',csort:{col:'',dir:'desc',show:false},opt:false,dsort:'desc',dfrom:'',dto:'',vm:false,by:'date',shut:{},catMgr:false,year:curYear(),editB:false,kind:'exp',mi:todayMi(),view:'home',lpd:todayIso(),lpa:'',lpi:0,ym:null,pot:'month',cat:'All',split:false,total:0,people:2,mine:0,back:false};
const money=n=>'$'+Number(n).toLocaleString('en-SG',{minimumFractionDigits:0,maximumFractionDigits:2});
// Your data (filled from Firestore). Expense rows: [isoDate, what, category, totalPaid, myShare, owedToMe, gotBack, history, writtenOff]
let PLANS=[{from:0,inc:[],fix:[],sub:[],sav:[],ln:[],lp:[]}];
let POTS={};     // savings goals and trips, by id
let MONTHS={};   // calendar months, by month number
let LOANS=[];
let BILLS=[];
const YCOL={},YCATS=[];
const DEF_CATS=[['Meal','#e0508a'],['Wants','#c9a24a'],['Needs','#8e6bbf'],['Gifts','#3f9d78'],['Transport','#4a8fc9'],['Stay','#e08a3c'],['Others','#9a8a93']];
function setCats(list){Object.keys(YCOL).forEach(k=>delete YCOL[k]);YCATS.length=0;(list&&list.length?list:DEF_CATS).forEach(([n,c])=>{YCATS.push(n);YCOL[n]=c});if(!YCOL.Others){YCATS.push('Others');YCOL.Others='#9a8a93'}}
setCats();
function cleanName(n){return String(n||'').replace(/[<>"'&]/g,'').trim()}
function blankMonth(mi){return {mi,name:MNAME(mi)+' budget',budget:0,due:'',rev:[],exp:[]}}
function cur(k){if(k!=='month'){const Q=POTS[k];if(Q&&Q.kind==='trip'&&typeof Q.saved!=='number')Q.saved=0;return Q||blankMonth(0)}const mi=state.mi;return MONTHS[mi]||(MONTHS[mi]=blankMonth(mi))}
function allPots(){return [...Object.values(POTS),...Object.values(MONTHS)]}
function leftFrac(P,c){const t=bud(P)+c.rev;return t>0?c.left/t:0}
function usedPct(P,c){const t=bud(P)+c.rev;return t>0?100-c.left/t*100:(c.paidOut>0?100:0)}

function gmenu(P){return `<span style="position:relative;display:inline-block"><button class="btn ghost" data-gmenu aria-label="More options" style="padding:3px 9px;font-size:16px;line-height:1;border-radius:12px;margin-left:4px">⋮</button>${state.gMenu?`<div style="position:absolute;right:0;top:34px;z-index:5;background:#fff;border:1px solid var(--pink);border-radius:12px;padding:10px 12px;width:200px;font-size:12px;box-shadow:0 4px 14px rgba(0,0,0,.15)"><label style="display:flex;gap:7px;align-items:flex-start;cursor:pointer;font-size:12px"><input type="checkbox" data-gact ${P.active?'checked':''} style="margin:2px 0 0;width:14px;height:14px;flex:none"><span>Count my savings as the budget to spend<div class="sub" style="font-size:11px">${P.kind==='trip'?'Tick to spend from what you saved instead of the budget number. Until then the budget number is used.':'Tick when it\'s time to start spending. Until then this is just a saving goal.'}</div></span></label><label style="display:flex;gap:7px;align-items:flex-start;cursor:pointer;font-size:12px;margin-top:8px"><input type="checkbox" data-ghide ${P.hideProg?'checked':''} style="margin:2px 0 0;width:14px;height:14px;flex:none"><span>Hide saved card<div class="sub" style="font-size:11px">Hides the whole Saved card on this page. Untick here to bring it back.</div></span></label></div>`:''}</span>`}
function planAt(mi){let v=PLANS[0];PLANS.forEach(p=>{if(p.from<=mi&&p.from>=v.from)v=p});return v}
function planOf(P){return planAt(P.mi||0)}
function editPlan(P){const mi=P.mi||0,v=planAt(mi);if(v.from===mi)return v;const c=a=>a.map(x=>x.slice());const n={from:mi,inc:c(v.inc),fix:c(v.fix),sub:c(v.sub),sav:c(v.sav||[]),ln:c(v.ln||[]),lp:c(v.lp||[])};PLANS.push(n);return n}
function calcOn(P){return !P.kind&&P.calc!==false}
function planTot(pl,k){return (pl[k]||[]).reduce((a,r)=>a+r[1],0)}
function planBud(pl){return Math.round((planTot(pl,'inc')-planTot(pl,'fix')-planTot(pl,'sub')-planTot(pl,'sav')-planTot(pl,'ln')-planTot(pl,'lp'))*100)/100}
function bud(P){return (P.kind==='goal'||(P.kind==='trip'&&P.active))?(P.saved||0):(calcOn(P)?planBud(planOf(P)):P.budget)}
const PSEC=[['inc','Income','+'],['fix','Fixed expenses (loans, trips, insurance, savings)','−'],['sub','Subscriptions & other regular','−'],['sav','Savings (added to a savings pot every month)','−'],['ln','Loans (paid to a loan card every month)','−'],['lp','Lumpsum upcoming (put aside for a lump sum)','−']];
const SECK=['goals','trips','bill','loans','lump','reports'];
const TB='style="border:1px solid var(--line);background:#fff;border-radius:10px;padding:2px 9px;font-size:13px;line-height:1.4;cursor:pointer;margin-left:4px;color:var(--pink)"';
function potSel(sel,k){if(k==='lp')return `<select data-plpot aria-label="Lumpsum card"><option value="">Choose lumpsum card</option>${lumpIdx().map(i=>LOANS[i]).filter(L=>L.id===sel||!usedIn('lp',L.id)).map(L=>`<option value="${L.id}" ${L.id===sel?'selected':''}>${escA(L.name)}</option>`).join('')}</select>`;if(k==='ln')return `<select data-plpot aria-label="Loan card"><option value="">Choose loan</option>${LOANS.filter(L=>!L.lump&&(L.id===sel||!usedIn('ln',L.id))).map(L=>`<option value="${L.id}" ${L.id===sel?'selected':''}>${escA(L.name)}</option>`).join('')}</select>`;if(k==='fix')return `<select data-plpot aria-label="Loan this pays"><option value="">Link to a loan or pot? (optional)</option><optgroup label="Loans">${LOANS.filter(L=>!L.lump).map(L=>`<option value="${L.id}" ${L.id===sel?'selected':''}>${escA(L.name)}</option>`).join('')}</optgroup>${potOpts('goal','Savings goals',sel)}${potOpts('trip','Trips (e.g. Travel)',sel)}</select>`;return `<select data-plpot aria-label="Savings pot"><option value="">Choose pot</option>${potOpts('goal','Savings goals',sel)}${potOpts('trip','Trips (e.g. Travel)',sel)}</select>`}
function potOpts(kind,label,sel){const ks=Object.keys(POTS).filter(x=>POTS[x].kind===kind);return ks.length?`<optgroup label="${label}">${ks.map(x=>`<option value="${x}" ${x===sel?'selected':''}>${escA(POTS[x].name)}</option>`).join('')}</optgroup>`:''}
function r2(x){return Math.round(x*100)/100}
function lumpMonths(L,mi){const d=L.due;if(!d)return 1;const y=+d.slice(0,4),m=+d.slice(5,7)-1,cm=miToYM(mi==null?todayMi():mi);return Math.max(1,(y-cm[0])*12+m-cm[1])}
function lumpMonthly(L,mi){const nm=mi==null?todayMi():mi,done=(L.pays||[]).some(x=>x[2]&&x[2].indexOf('a|'+nm+'|')===0);return Math.ceil(loanLeft(L)/Math.max(1,lumpMonths(L,nm)-(done?1:0))*100)/100}
function lumpAmt(id){const L=LOANS.find(x=>x.id===id&&x.lump);return L?lumpMonthly(L,state.mi):0}
function usedIn(k,id){return ((planAt(state.mi||0)[k])||[]).some(r=>r[2]===id)}
function lumpNm(id){const L=LOANS.find(x=>x.id===id&&x.lump);return L?L.name:''}
function addIv(iso,n,u){const [y,m,d]=iso.split('-').map(Number),t=new Date(Date.UTC(y,m-1+(u==='y'?12*n:n),1)),last=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate();return t.getUTCFullYear()+'-'+String(t.getUTCMonth()+1).padStart(2,'0')+'-'+String(Math.min(d,last)).padStart(2,'0')}
function renewLumps(){const td=todayIso(),nm=todayMi();let ch=false;LOANS.forEach(L=>{if(!L.lump||!L.ren||!L.due||!(td>L.due))return;let g=0;while(L.due<td&&g++<500)L.due=addIv(L.due,L.ren.n,L.ren.u);L.paid=0;L.pays=[];L.skip=[];L.since=nm;ch=true});return ch}
function refreshLumps(){const nm=todayMi();let ch=false;const n=(planAt(nm).lp||[]).length;for(let i=0;i<n;i++){const r=planAt(nm).lp[i];if(!r||!r[3])continue;const L=LOANS.find(x=>x.id===r[2]&&x.lump);if(!L)continue;const k='a|'+nm+'|'+r[2]+'|'+r[0],ex=(L.pays||[]).find(x=>x[2]===k),exA=ex?ex[1]:0,amt=Math.max(0,Math.ceil((L.total-((L.paid||0)-exA))/lumpMonths(L,nm)*100)/100);if(amt!==r[1]){editPlan({mi:nm}).lp[i][1]=amt;ch=true}}return ch}
function lumpIdx(){return LOANS.map((L,i)=>i).filter(i=>LOANS[i].lump).sort((a,b)=>(LOANS[a].due||'9999')<(LOANS[b].due||'9999')?-1:1)}
function potRows(pl){return [...(pl.sav||[]),...(pl.fix||[]).filter(r=>r[2]&&POTS[r[2]])]}
function autoLoan(){const nm=todayMi();let ch=false;const key=(m,r)=>'a|'+m+'|'+r[2]+'|'+r[0];
 for(let m=0;m<=nm;m++){[...(planAt(m).fix||[]),...(planAt(m).ln||[]),...(planAt(m).lp||[])].forEach(r=>{const L=r[2]&&LOANS.find(x=>x.id===r[2]);if(!L||!(r[1]>0))return;if(L.since&&m<L.since)return;const k=key(m,r);L.skip=L.skip||[];if(L.skip.includes(k))return;L.pays=L.pays||[];const ex=L.pays.find(x=>x[2]===k),exA=ex?ex[1]:0,desired=Math.max(0,Math.min(r[1],r2(L.total-((L.paid||0)-exA))));
  if(ex){if(ex[1]!==desired){L.paid=Math.max(0,r2((L.paid||0)+desired-ex[1]));ex[1]=desired;ch=true}}else if(desired>0){const [y,mo]=miToYM(m);L.pays.push([y+'-'+String(mo+1).padStart(2,'0')+'-01',desired,k]);L.paid=r2((L.paid||0)+desired);ch=true}})}
 const want=new Set();[...(planAt(nm).fix||[]),...(planAt(nm).ln||[]),...(planAt(nm).lp||[])].forEach(r=>{if(r[2])want.add(key(nm,r))});
 LOANS.forEach(L=>{(L.pays||[]).slice().forEach(x=>{if(x[2]&&x[2].indexOf('a|'+nm+'|')===0&&!want.has(x[2])){L.pays.splice(L.pays.indexOf(x),1);L.paid=Math.max(0,r2((L.paid||0)-x[1]));ch=true}})});
 return ch}
function autoSave(){const nm=todayMi();let ch=false;const key=(m,r)=>'a|'+m+'|'+r[2]+'|'+r[0];
 for(let m=0;m<=nm;m++){potRows(planAt(m)).forEach(r=>{const P=POTS[r[2]];if(!P||!P.kind||!(r[1]>0))return;const k=key(m,r);P.skip=P.skip||[];if(P.skip.includes(k))return;P.sav=P.sav||[];const ex=P.sav.find(x=>x[3]===k);if(ex){if(ex[2]!==r[1]){P.saved=Math.max(0,r2((P.saved||0)+r[1]-ex[2]));ex[2]=r[1];ch=true}}else{const [y,mo]=miToYM(m);P.sav.push([y+'-'+String(mo+1).padStart(2,'0')+'-01','Auto: '+r[0],r[1],k]);P.saved=r2((P.saved||0)+r[1]);ch=true}})}
 const want=new Set();potRows(planAt(nm)).forEach(r=>want.add(key(nm,r)));
 Object.keys(POTS).forEach(id=>{const P=POTS[id];(P.sav||[]).slice().forEach(x=>{if(x[3]&&x[3].indexOf('a|'+nm+'|')===0&&!want.has(x[3])){P.sav.splice(P.sav.indexOf(x),1);P.saved=Math.max(0,r2((P.saved||0)-x[2]));ch=true}})});
 return ch}
function planCard(P){const pl=planOf(P);
 const sec=PSEC.map(([k,t,sg])=>`<div style="margin-top:10px"><div style="display:flex;align-items:center;justify-content:space-between;gap:6px"><button data-plshut="${k}" aria-expanded="${!state.plShut[k]}" style="all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:6px;flex:1;color:#3a2a33"><span style="color:var(--pink);width:12px">${state.plShut[k]?'▸':'▾'}</span><b style="font-size:13px">${t}</b>${state.plShut[k]?`<span class="sub">${money(planTot(pl,k))}</span>`:''}</button>${state.plShut[k]?'':`<span style="white-space:nowrap">${state.plMenu===k?`<button data-plmadd="${k}" aria-label="Add a row" title="Add" ${TB}>＋</button><button data-plmedit aria-label="Edit rows" title="Edit" ${TB} ${state.plMode==='edit'?'data-on':''}>✎</button><button data-plmdel aria-label="Delete rows" title="Delete" ${TB} ${state.plMode==='del'?'data-on':''}>🗑</button>`:''}<button data-plmenu="${k}" aria-label="Row options" title="Options" style="all:unset;cursor:pointer;color:var(--pink);font-size:18px;line-height:1;padding:0 6px">⋮</button></span>`}</div>${state.plShut[k]?'':`${(pl[k]||[]).map((r,i)=>state.plEd===k+':'+i?`<div class="add" style="margin:4px 0"><input data-pln value="${escA(r[0])}" style="flex:1;min-width:0"><input data-pla type="number" value="${k==='lp'&&r[3]?'':r[1]}" placeholder="${k==='lp'?'$ (blank = auto)':''}" style="width:90px">${k==='sav'||k==='fix'||k==='ln'||k==='lp'?potSel(r[2],k):''}<button class="btn" data-plsave="${k}:${i}" aria-label="Save">✓</button><button class="btn ghost" data-plcancel aria-label="Cancel">✕</button></div>`:`<div class="row plrow" style="padding:3px 6px"><span>${escA(r[0])}${(k==='ln'||k==='lp')&&(LOANS.find(L=>L.id===r[2]))?' → '+escA(LOANS.find(L=>L.id===r[2]).name):''}${k==='lp'&&r[3]?' <span class="sub">(auto)</span>':''}${k==='sav'&&POTS[r[2]]?' → '+escA(POTS[r[2]].name):''}${k==='fix'&&r[2]&&(LOANS.find(L=>L.id===r[2])||POTS[r[2]])?' → '+escA((LOANS.find(L=>L.id===r[2])||POTS[r[2]]).name):''}</span><span>${money(r[1])}${state.plMenu===k&&state.plMode==='edit'?`<button data-pled="${k}:${i}" aria-label="Edit" style="all:unset;cursor:pointer;color:var(--pink);margin-left:10px">✎</button>`:''}${state.plMenu===k&&state.plMode==='del'?`<button data-pldel="${k}:${i}" aria-label="Remove" style="all:unset;cursor:pointer;color:var(--pink);margin-left:10px">🗑</button>`:''}</span></div>`).join('')}${state.plAdd===k?`<div class="add" style="margin-top:4px"><input data-pln placeholder="Name (blank = card name)" style="flex:1;min-width:0"><input data-pla type="number" placeholder="$ (blank = auto)" style="width:90px">${k==='sav'||k==='fix'||k==='ln'||k==='lp'?potSel('',k):''}<button class="btn" data-pladd="${k}" aria-label="Add">✓</button><button class="btn ghost" data-plcancel aria-label="Cancel">✕</button></div>`:''}<div class="sub">Total ${money(planTot(pl,k))}</div>`}</div>`).join('');
 return `<div class="card" style="cursor:default"><div style="display:flex;justify-content:space-between;align-items:center"><b>Budget planner</b><span style="white-space:nowrap"><button data-plall aria-label="${PSEC.some(x=>!state.plShut[x[0]])?'Hide all sections':'Show all sections'}" title="${PSEC.some(x=>!state.plShut[x[0]])?'Hide all':'Show all'}" style="all:unset;cursor:pointer;padding:0 4px;display:inline-flex;vertical-align:middle"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e0508a" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${PSEC.some(x=>!state.plShut[x[0]])?'M5 15l7-7 7 7':'M5 9l7 7 7-7'}"/></svg></button><button data-plinfo aria-label="Planner info and undo" title="Info and undo" style="all:unset;cursor:pointer;color:var(--pink);font-size:18px;line-height:1;padding:0 6px">⋮</button></span></div><style>.plrow.hl{background:#fde3ec;outline:1px solid var(--pink);border-radius:10px}</style>${state.plInfo?`<div class="sub">Work out what's left to spend each month, like your sheet.</div><div class="sub" style="margin-top:4px;color:var(--pink)">Changes apply from ${MNAME(P.mi||0)} onwards. Earlier months keep their old numbers.${pl.from===(P.mi||0)&&pl.from>0?' <button data-plusual style="all:unset;cursor:pointer;text-decoration:underline">Undo, use the earlier plan</button>':''}</div>`:''}${sec}<table class="eq" style="margin-top:10px"><tr><td>Income</td><td class="n">${money(planTot(pl,'inc'))}</td></tr><tr><td>− Fixed expenses</td><td class="n">${money(planTot(pl,'fix'))}</td></tr><tr><td>− Subscriptions &amp; regular</td><td class="n">${money(planTot(pl,'sub'))}</td></tr><tr><td>− Savings</td><td class="n">${money(planTot(pl,'sav'))}</td></tr><tr><td>− Loans</td><td class="n">${money(planTot(pl,'ln'))}</td></tr><tr><td>− Lumpsum upcoming</td><td class="n">${money(planTot(pl,'lp'))}</td></tr><tr class="tot"><td>Disposable = spending budget</td><td class="n ${planBud(pl)<0?'neg':''}">${money(planBud(pl))}</td></tr></table></div>`}
function calc(k){const P=cur(k);const spent=P.exp.reduce((a,e)=>a+e[4]+(e[8]||0),0);
 const owed=P.exp.reduce((a,e)=>a+(e[5]-e[6]-(e[8]||0)),0); // still to recover
 const paidOut=P.exp.reduce((a,e)=>a+e[3],0), back=P.exp.reduce((a,e)=>a+e[6],0);
 const rev=(P.rev||[]).reduce((a,r)=>a+r[2],0);const left=bud(P)+rev-(paidOut-back); return {spent,owed,paidOut,back,left,rev}}
function dot(c){return `<i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${YCOL[c]||'#9a8a93'};margin-right:5px"></i>`}
function chip(c){const k=YCOL[c]||'#9a8a93';return `<span class="chip" style="background:${k}26;border:1px solid ${k};color:#3a2a33">${dot(c)}${c}</span>`}
function prog(p,warn){return `<div class="prog${warn?' warn':''}"><i style="width:${Math.max(0,Math.min(100,p))}%"></i></div>`}
function goalCard(k){const P=cur(k),c=calc(k),u=delUI(P.kind==='goal'?'goals':'trips','p:'+k,P.name);
 if(P.kind==='goal'){const p=P.budget>0?Math.round(P.saved/P.budget*100):0;return `<div class="card" data-go="pot:${k}"><div class="row"><b>${escA(P.name)}</b>${u.chev}</div>${prog(p)}<div class="sub">${p}% saved · ${money(P.budget-P.saved)} to go ${P.due?' · by '+P.due:''}</div>${u.ask}</div>`}
 if(!P.active){const sv=P.saved||0,q=P.budget>0?Math.min(100,Math.round(sv/P.budget*100)):0;return `<div class="card" data-go="pot:${k}"><div class="row"><b>${escA(P.name)}</b>${u.chev}</div>${prog(q)}<div class="sub">${q}% saved · ${money(Math.max(0,P.budget-sv))} to go${P.due?' · by '+P.due:''}</div>${u.ask}</div>`}
 const p=P.budget>0?Math.round(c.left/P.budget*100):0;return `<div class="card" data-go="pot:${k}"><div class="row"><b>${escA(P.name)}</b>${u.chev}</div>${prog(100-p,p<25)}<div class="sub">${money(c.left)} budget left of ${money(P.budget)}</div>${u.ask}</div>`}
function sec(k,title,sub,body,addKind){const open=state.secShut[k]!==true;
 return `<div style="display:flex;align-items:center;gap:8px;margin:14px 0 8px"><button data-sec="${k}" aria-expanded="${open}" style="all:unset;box-sizing:border-box;flex:1;display:flex;align-items:baseline;gap:8px;cursor:pointer;color:#3a2a33"><span style="color:var(--pink);width:14px">${open?'▾':'▸'}</span><b style="font-size:16px">${title}</b><span class="sub">${sub}</span></button>${['goals','trips','bill','loans','lump'].includes(k)?`<span style="white-space:nowrap">${state.sMenu===k?`<button data-sadd="${k}" aria-label="Add" title="Add" ${TB}>＋</button>${k==='bill'?`<button data-bxp="" aria-label="Export" title="Export" ${TB}>⬇</button>`:''}<button data-sdelmode aria-label="Delete cards" title="Delete" ${TB} ${state.sDel?'data-on':''}>🗑</button>`:''}<button data-smenu="${k}" aria-label="Options" title="Options" style="all:unset;cursor:pointer;color:var(--pink);font-size:18px;line-height:1;padding:0 6px">⋮</button></span>`:''}</div>${open?(addKind&&state.addG===addKind?goalForm(addKind):'')+(k==='loans'&&state.addL?loanForm():'')+(k==='lump'&&state.addLp?lumpForm():'')+(k==='bill'&&B.add?billForm():'')+body:''}`}
function lumpForm(){return `<div class="card" style="cursor:default"><b>New lump sum to save for</b><div class="add">${lab('What I am saving for',`<input data-lmn placeholder="e.g. Car insurance" value="${escA(state.lmn||'')}" style="${LI}">`)}${lab('Cost $',`<input data-lmt type="number" placeholder="Cost $" value="${escA(state.lmt||'')}" style="${LI}">`)}</div><div class="add">${lab('Lump sum due on',dateField('gdue',state.gDue,LI))}${lab('Saved so far $ (optional)',`<input data-lmp type="number" placeholder="0" value="${escA(state.lmp||'')}" style="${LI}">`)}</div><div class="add"><button class="btn" data-lmadd style="flex:1">Add</button><button class="btn ghost" data-lmcancel style="flex:1">Cancel</button></div></div>`}
function loanForm(){return `<div class="card" style="cursor:default"><b>New loan</b><div class="add">${lab('Name',`<input data-ln placeholder="Name" value="${escA(state.lfn||'')}" style="${LI}">`)}${lab('Total owed $',`<input data-lt type="number" placeholder="Total owed $" value="${escA(state.lft||'')}" style="${LI}">`)}</div><div class="add">${lab('Paid so far $',`<input data-lpd2 type="number" placeholder="Paid so far $" value="${escA(state.lfp||'')}" style="${LI}">`)}${lab('Interest (optional)',`<input data-lr placeholder="e.g. 2.5%" value="${escA(state.lfr||'')}" style="${LI}">`)}</div><div class="add">${lab('Due date (optional)',dateField('gdue',state.gDue,LI))}</div><div class="add"><button class="btn" data-ladd style="flex:1">Add</button><button class="btn ghost" data-lcancel style="flex:1">Cancel</button></div></div>`}
function delUI(sk,id,name){if(!(state.sDel&&state.sMenu===sk))return {chev:'<span class="chev">›</span>',ask:''};
 return {chev:`<button data-sdelask="${id}" aria-label="Delete ${escA(name)}" style="all:unset;cursor:pointer;color:var(--pink);font-size:15px;padding:0 4px">🗑</button>`,ask:state.sAsk===id?`<div class="split" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px"><span style="flex:1;min-width:150px">Delete <b>${escA(name)}</b> and everything recorded on it?</span><button data-sdelyes="${id}" style="border:0;background:var(--pink);color:#fff;border-radius:10px;padding:7px 12px;cursor:pointer">Delete</button><button data-sdelno style="border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:10px;padding:7px 12px;cursor:pointer">Keep</button></div>`:''}}
const GINP='border:1px solid var(--line);border-radius:10px;padding:7px;font-size:13px;background:#fff;color:#3a2a33;min-width:0;flex:1';
const LI=GINP+';box-sizing:border-box;width:100%;flex:none';
function lab(t,inner,fl){return `<div style="flex:${fl||'1 1 140px'};display:flex;flex-direction:column;gap:2px;min-width:0"><span style="font-size:11px;color:#8a7480">${t}</span>${inner}</div>`}
function dlong(iso){if(!iso)return '';const [y,m,d]=iso.split('-').map(Number);return d+' '+MON[m-1]+' '+y}
function fmtDue(iso){if(!iso)return '';const [y,m]=iso.split('-').map(Number);return MON[m-1]+' '+y}
function goalForm(kind,edit){const g=kind==='goal';
 return `<div class="card" style="cursor:default"><b>${edit?'Edit '+(g?'goal':'trip'):(g?'New savings goal':'New trip')}</b>
 <div class="add">${lab('Name',`<input data-gn placeholder="Name" value="${escA(state.gdn)}" style="${LI}">`)}${lab(g?'Savings target $':'Budget $',`<input data-gt type="number" placeholder="${g?'Savings target $':'Budget $'}" value="${state.gdt}" style="${LI}">`)}</div>
 <div class="add">${lab(g?'Due date (optional)':'Trip date (optional)',dateField('gdue',state.gDue,LI))}${g?lab('Saved so far $',`<input data-gs type="number" placeholder="Saved so far $" value="${state.gds}" style="${LI}">`):''}</div>
 <div class="add"><button class="btn" data-${edit?'gsave':'gadd'}="${kind}" style="flex:1">${edit?'Save':'Add'}</button><button class="btn ghost" data-gcancel style="flex:1">Cancel</button></div></div>`}
function home(){const c=calc('month'),P=cur('month'),pl=Math.round(leftFrac(P,c)*100);
 return `<h2>Finance<button type="button" class="trk-info" aria-label="How Finance works">i<span class="trk-info-pop">Tap a card to open just that one. Tap a heading to fold or open its section.</span></button></h2>
 <div class="mth" style="justify-content:flex-start;gap:8px;margin-bottom:8px"><button data-mi="-1" ${state.mi===0?'disabled':''} aria-label="Previous month">‹</button><select data-msel aria-label="Choose month" style="border:1px solid var(--line);background:#fff;color:#3a2a33;border-radius:14px;padding:6px 10px;font-size:13px;font-weight:700">${Array.from({length:maxMi()+1},(_,i)=>`<option value="${i}" ${i===state.mi?'selected':''}>${MNAME(i)}</option>`).join('')}</select><button data-mi="1" ${state.mi>=maxMi()?'disabled':''} aria-label="Next month">›</button>${state.mi!==todayMi()?'<button data-mi="latest" style="width:auto;height:auto;border-radius:14px;padding:4px 10px;font-size:12px;color:var(--pink)">Latest month</button>':''}<button data-secall aria-label="${SECK.some(k=>state.secShut[k]!==true)?'Hide all sections':'Show all sections'}" title="${SECK.some(k=>state.secShut[k]!==true)?'Hide all':'Show all'}" style="all:unset;cursor:pointer;margin-left:auto;padding:2px 6px;display:inline-flex"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e0508a" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${SECK.some(k=>state.secShut[k]!==true)?'M5 15l7-7 7 7':'M5 9l7 7 7-7'}"/></svg></button></div>
 <div class="card" data-go="pot:month"><div class="row"><span class="sub">${MNAME(state.mi)} · budget left</span><span class="chev">›</span></div>
 <div class="big">${pl}% left</div>${prog(100-pl,pl<25)}<div class="sub">${money(c.left)} actually left of ${money(bud(P)+c.rev)} (${money(c.owed)} still owed to you isn't counted until it's paid back)</div></div>
<div class="finCols"><div>
 ${sec('goals','Savings goals','What you are saving for',`<div class="grid">${Object.keys(POTS).filter(k=>POTS[k].kind==='goal').map(goalCard).join('')||'<div class="note">No savings goals yet. Tap + Add.</div>'}</div>`,'goal')}
 ${sec('trips','Trips','Trip budgets',`<div class="grid">${Object.keys(POTS).filter(k=>POTS[k].kind==='trip').map(goalCard).join('')||'<div class="note">No trips yet. Tap + Add.</div>'}</div>`,'trip')}
 ${billSection()}
 </div><div>
 ${sec('loans','Loans','What you owe',`<div class="grid">${LOANS.map((L,i)=>L.lump?'':loanCard(L,i)).join('')||'<div class="note">No loans recorded.</div>'}</div>`)}
 ${sec('lump','Lumpsum upcoming','Save for big bills',`<div class="grid">${lumpIdx().map(i=>loanCard(LOANS[i],i)).join('')||'<div class="note">Nothing to save for yet. Tap ⋮ then ＋ to add a lump sum.</div>'}</div>`)}
 ${sec('reports','Reports','Across the months',`<div class="card" data-go="year"><div class="row"><b>Year view</b><span class="chev">›</span></div><div class="sub">Spending, budget and categories month by month, for any year</div></div>`)}
 </div></div>`}
function splitForm(){
 const rv=state.kind==='rev',isG=!!cur(state.pot).kind,sv=state.kind==='sav'&&isG;
 const owed=Math.max(0,state.total-state.mine);
 if(!state.addOpen)return `<button data-addtog aria-expanded="false" class="card" style="all:unset;box-sizing:border-box;display:flex;width:100%;align-items:center;gap:8px;background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;cursor:pointer;color:#3a2a33"><span style="color:var(--pink);width:14px">▸</span><b>Add</b><span class="sub">expense or revenue</span><span style="margin-left:auto;color:var(--pink);font-size:18px">+</span></button>`;
 return `<div class="card" style="cursor:default"><button data-addtog aria-expanded="true" aria-label="Fold the add box" style="all:unset;cursor:pointer;color:var(--pink);margin-right:6px">▾</button><b>Add</b> <span class="seg" style="display:flex;flex-wrap:wrap;overflow:visible;margin:8px 0 0"><button class="${!rv&&!sv?'cur':''}" data-kind="exp">Expense</button><button class="${rv?'cur':''}" data-kind="rev">Revenue (money in)</button>${isG?`<button class="${sv?'cur':''}" data-kind="sav">Add to savings</button>`:''}</span>
 <div class="add">${lab('Date',dateField('nxd',state.nxd,LI))}${lab(rv?'Where from':sv?'Note (optional)':'What for',`<input data-nxw value="${escA(state.nxw)}" placeholder="${rv?'Where from':sv?'Note (optional)':'What for'}" style="box-sizing:border-box;width:100%">`,'2 1 180px')}${rv||sv?'':lab('Category',`<select data-nxc style="box-sizing:border-box;width:100%">${YCATS.map(c=>`<option ${c===state.nxc?'selected':''}>${c}</option>`).join('')}</select>`)}</div>
 <div class="add">${lab(rv?'Amount coming in $':sv?'Amount I put aside $':'Total I paid $',`<input data-f="total" type="number" value="${state.total}" aria-label="Amount" style="box-sizing:border-box;width:100%">`)}</div>
 ${rv||sv?'':`<label class="tog"><input type="checkbox" data-split ${state.split?'checked':''}> Split this cost with others</label>
 ${state.split?`<div class="split"><div class="sub" style="margin-bottom:6px">Type either box. The other one fills itself in.</div>
 <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
 <label style="flex:1;min-width:110px"><span class="sub">My share</span><input data-f="mine" type="number" value="${state.mine}" style="border:1px solid var(--line);border-radius:10px;padding:7px;font-size:13px;background:#fff;color:#3a2a33;box-sizing:border-box;width:100%"></label>
 <label style="flex:1;min-width:110px"><span class="sub">Owed to me</span><input data-f="owed" type="number" value="${owed}" style="border:1px solid var(--line);border-radius:10px;padding:7px;font-size:13px;background:#fff;color:#3a2a33;box-sizing:border-box;width:100%"></label></div>
 <div style="margin-top:8px;font-size:13px">Shortcut: split evenly between <input data-f="people" type="number" value="${state.people}" style="border:1px solid var(--line);border-radius:10px;padding:7px;font-size:13px;background:#fff;color:#3a2a33;width:90px;width:60px"> people <button class="btn ghost" data-even style="padding:5px 12px">Split evenly</button></div>
 <div class="sub" style="margin-top:6px">Owed to me counts as money to recover. Tap "paid back" later when they pay you. Only then does it go back into your budget.</div></div>`:''}
 `}
 <div class="add"><button class="btn" data-addx style="flex:1">${rv?'Add revenue':sv?'Add to savings':'Add expense'}</button></div></div>`}
function pot(){const P=cur(state.pot),c=calc(state.pot);
 const goal=P.kind==='goal',saveCard=!!P.kind;
 return `<button class="back" data-go="home">‹ Finance summary</button>
 ${state.pot==='month'?`<div class="mth"><button data-mi="-1" ${state.mi===0?'disabled':''} aria-label="Previous month">‹</button><b>${MNAME(state.mi)}</b><button data-mi="1" ${state.mi>=maxMi()?'disabled':''} aria-label="Next month">›</button></div>`:''}
 <div class="hdr" style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><div><h2 style="margin:0">${escA(P.name)}</h2><div class="sub">${P.due?'Due '+P.due:(P.kind==='trip'?'Trip budget':'Budget pot')}${goal?' · saved so far '+money(P.saved)+' of '+money(P.budget):(P.kind==='trip'&&P.saved>0?' · saved so far '+money(P.saved)+' from your monthly savings':'')}</div></div>${P.kind?`<button data-gedit aria-label="Edit ${P.kind==='goal'?'goal':'trip'}" style="border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:12px;padding:3px 10px;font-size:12px;cursor:pointer">✎</button>`:''}</div>
 <div class="finCols"><div>
 ${state.gEdit&&P.kind?goalForm(P.kind,true)+(state.gDel?`<div class="split" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span style="flex:1;min-width:160px">Delete <b>${escA(P.name)}</b> and everything recorded on it?</span><button data-gdelyes style="border:0;background:var(--pink);color:#fff;border-radius:10px;padding:7px 12px;cursor:pointer">Delete</button><button data-gdelno style="border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:10px;padding:7px 12px;cursor:pointer">Keep</button></div>`:'<button data-gdelask style="all:unset;cursor:pointer;color:var(--pink);font-size:12px;text-decoration:underline;margin:0 0 10px">Delete this '+(P.kind==='goal'?'goal':'trip')+'</button>'):''}
 ${saveCard&&P.hideProg?`<div class="card" style="cursor:default;padding:8px 14px"><div class="row"><span class="sub">Saved card hidden</span>${gmenu(P)}</div></div>`:''}
 ${saveCard&&!P.hideProg?(state.svEdit?`<div class="card" style="cursor:default"><b>Edit saved amount</b><div class="add"><input data-svamt type="number" value="${P.saved}"><button class="btn" data-svsave>Save</button><button class="btn ghost" data-svcancel>Cancel</button></div></div>`:`<div class="card" style="cursor:default"><div class="row"><span><span class="sub">Saved</span><div class="big">${money(P.saved)}</div></span><span style="display:flex;align-items:center;gap:4px"><button class="btn ghost" data-svedit aria-label="Edit saved amount" style="padding:3px 10px;font-size:12px;border-radius:12px">✎</button>${gmenu(P)}</span></div>${P.hideProg?'':prog(Math.round(P.saved/P.budget*100))+'<div class="sub">'+Math.round(P.saved/P.budget*100)+'% of your '+money(P.budget)+(goal?' goal':' trip budget')+' · '+money(Math.max(0,P.budget-P.saved))+' to go</div>'}</div>`):''}
 ${goal?'':`<div class="card" style="cursor:default">${state.editB?`<b>Edit budget</b><div class="add"><input data-bud type="number" value="${P.budget}"><button class="btn" data-savebud>Save</button><button class="btn ghost" data-cancelbud>Cancel</button></div>`:`<div class="row"><span><span class="sub">Budget${P.kind==='trip'&&P.active?' (using my savings)':''}</span><div class="big">${money(bud(P))}</div></span><span style="white-space:nowrap"><button data-bmenu aria-expanded="${state.bMenu}" aria-label="Budget options" title="Options" style="all:unset;cursor:pointer;color:var(--pink);font-size:18px;line-height:1;padding:0 6px">⋮</button></span></div>`}
 ${state.bMenu?`${calcOn(P)?'':'<div style="margin-top:8px"><button class="btn ghost" data-editbud aria-label="Edit budget" style="padding:4px 12px;font-size:12px;border-radius:12px">✎ Edit budget</button></div>'}${P.kind?'':`<div class="seg" style="margin:8px 0 0"><button class="${calcOn(P)?'':'cur'}" data-pmode="0">Set my own number</button><button class="${calcOn(P)?'cur':''}" data-pmode="1">Calculate from income</button></div>`}`:''}
 ${calcOn(P)?'<div class="sub" style="margin-top:6px">Income minus fixed expenses, subscriptions and savings.</div><button data-plopen aria-expanded="'+!!state.plOpen+'" style="all:unset;cursor:pointer;color:var(--pink);font-size:13px">'+(state.plOpen?'Hide planner ▴':'Show planner ▾')+'</button>':''}</div>${calcOn(P)&&state.plOpen?planCard(P):''}`}
 ${goal&&!P.active?`<div class="card" style="cursor:default"><div class="sub">Actual budget left</div><div class="sub" style="margin-top:4px">Not started yet. Tick "Count my savings as the budget to spend" above when it's time to spend. ${c.paidOut?'Spent so far: <b>'+money(c.paidOut)+'</b>.':''}</div></div>`:`<div class="card" style="cursor:default"><div class="sub">Actual budget left</div><div class="big ${c.left<0?'neg':''}">${money(c.left)}</div>
 ${prog(usedPct(P,c),leftFrac(P,c)<.25)}
 <button data-bk aria-expanded="${!!state.bk}" style="all:unset;cursor:pointer;color:var(--pink);font-size:13px">${state.bk?'Hide breakdown ▴':'Show breakdown ▾'}</button>
 ${state.bk?`<table class="eq" style="margin-top:6px"><tr><td>${goal?'Saved so far (your budget)':'Budget'}</td><td class="n">${money(bud(P))}</td></tr>
 ${c.rev?`<tr><td>+ Revenue (money in)</td><td class="n pos">${money(c.rev)}</td></tr>`:''}
 <tr><td>− Amount I paid</td><td class="n">${money(c.paidOut)}</td></tr>
 <tr><td>+ Already paid back to me</td><td class="n pos">${money(c.back)}</td></tr>
 <tr class="tot"><td>Actual budget left</td><td class="n ${c.left<0?'neg':''}">${money(c.left)}</td></tr></table>
 ${c.owed?`<div class="sub" style="margin-top:6px">Still owed to me: <b>${money(c.owed)}</b>. It only comes back into your budget once you tap "paid back".</div>`:''}
`:''}</div>`}
 ${splitForm()}
 </div><div>
 <div class="mth" style="margin-top:6px"><span style="position:relative"><button data-vm aria-expanded="${!!state.vm}" style="width:auto;height:auto;border-radius:14px;padding:6px 12px;font-size:13px;color:#3a2a33"><span class="sub">View:</span> <b>${state.by==='cat'?'By category':'By date'}</b>${state.by==='date'&&(state.dfrom||state.dto)?' <span class="chip" style="background:var(--gold-l);border:1px solid var(--gold)">dates set</span>':''} ▾</button>${state.vm?`<div data-menu style="position:absolute;z-index:5;top:36px;left:0;background:#fff;border:1px solid var(--pink);border-radius:12px;box-shadow:0 6px 18px #0002;min-width:250px;max-width:calc(100vw - 70px);overflow:visible"><button data-by="cat" style="all:unset;display:block;box-sizing:border-box;width:100%;padding:10px 14px;cursor:pointer;font-size:14px;color:#3a2a33;${state.by==='cat'?'background:var(--pink-l);font-weight:700':''}">${state.by==='cat'?'✓ ':''}By category</button><div style="display:flex;align-items:stretch;${state.by==='date'?'background:var(--pink-l)':''}"><button data-by="date" style="all:unset;display:block;box-sizing:border-box;flex:1;padding:10px 14px;cursor:pointer;font-size:14px;color:#3a2a33;${state.by==='date'?'font-weight:700':''}">${state.by==='date'?'✓ ':''}By date</button><button data-opt aria-expanded="${!!state.opt}" aria-label="Sort and date options" title="Sort and date options" style="all:unset;box-sizing:border-box;padding:10px 14px;cursor:pointer;font-size:14px;color:var(--pink);border-left:1px solid var(--line)">${state.opt?'▴':'▾'}</button></div>${state.opt?dateOpts():''}</div>`:''}</span><span style="display:flex;gap:6px;align-items:center">${state.by==='cat'?`<button data-allcat="open" style="width:auto;border-radius:12px;padding:3px 10px;font-size:12px;height:auto">Open all</button><button data-allcat="shut" style="width:auto;border-radius:12px;padding:3px 10px;font-size:12px;height:auto">Fold all</button>`:''}${state.xMenu||state.editX||state.catMgr?`<button data-editx aria-pressed="${state.editX}" style="width:auto;height:auto;border-radius:14px;padding:4px 10px;font-size:12px;${state.editX?'background:var(--pink);color:#fff':'color:var(--pink)'}">${state.editX?'✓ Done':'✎ Edit'}</button><button data-catmgr aria-label="Add or edit categories" title="Add or edit categories" style="${state.catMgr?'background:var(--pink);color:#fff;':'color:var(--pink);'}font-weight:700">${state.catMgr?'✓':'+'}</button>`:''}<button data-xmenu aria-expanded="${!!state.xMenu}" aria-label="List options" title="Options" style="all:unset;cursor:pointer;color:var(--pink);font-size:18px;line-height:1;padding:0 6px">⋮</button></span></div>
 ${state.catMgr?catMgr():''}
 ${groups(P)}
 ${(P.rev||[]).length?`<div class="sub" style="margin-top:10px"><b>Revenue (money in)</b></div><table>${P.rev.map(r=>`<tr><td>${dstr(r[0])}</td><td>${escA(r[1])}</td><td class="n pos">+${money(r[2])}</td></tr>`).join('')}</table>`:''}
 ${(P.sav||[]).length?`<div class="sub" style="margin-top:10px"><b>Added to savings</b></div><table>${P.sav.map((r,i)=>`<tr><td>${dstr(r[0])}</td><td>${escA(r[1])}${state.editX?` <button data-xsav="${i}" aria-label="Remove" title="Remove this saving" style="border:1px solid var(--line);background:#fff;border-radius:8px;padding:1px 7px;font-size:12px;cursor:pointer;color:var(--pink)">🗑</button>`:''}</td><td class="n pos">+${money(r[2])}</td></tr>`).join('')}</table>`:''}</div></div>`}
function iso(d){return d||''}
const MONTHN=['January','February','March','April','May','June','July','August','September','October','November','December'];
function fmt(v){if(!v)return '';const [y,m,d]=v.split('-');return d+'/'+m+'/'+y}
function todayIso(){const t=new Date();return t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0')}
function calHtml(attr,val){const [y,m]=state.dp.m.split('-').map(Number),start=(new Date(y,m-1,1).getDay()+6)%7,dim=new Date(y,m,0).getDate(),td=todayIso();
 let cells='';for(let i=0;i<start;i++)cells+='<span></span>';
 for(let d=1;d<=dim;d++){const iv=y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0'),sel=iv===val,isT=iv===td;
  cells+=`<button data-dpday="${iv}" style="all:unset;box-sizing:border-box;text-align:center;padding:6px 0;border-radius:8px;cursor:pointer;font-size:12px;color:${sel?'#fff':'#3a2a33'};background:${sel?'var(--pink)':'transparent'};${isT&&!sel?'outline:1px solid var(--gold);':''}">${d}</button>`}
 const nb='all:unset;cursor:pointer;color:var(--pink);padding:2px 10px;font-size:16px';
 return `<div style="position:absolute;z-index:20;top:calc(100% + 4px);left:0;width:236px;background:#fff;border:1px solid var(--pink);border-radius:12px;box-shadow:0 8px 22px #0003;padding:8px"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px"><button data-dpnav="-1" aria-label="Previous month" style="${nb}">‹</button><b style="font-size:13px">${MONTHN[m-1]} ${y}</b><button data-dpnav="1" aria-label="Next month" style="${nb}">›</button></div>
 <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center"><span class="sub">Mo</span><span class="sub">Tu</span><span class="sub">We</span><span class="sub">Th</span><span class="sub">Fr</span><span class="sub">Sa</span><span class="sub">Su</span>${cells}</div>
 <div style="display:flex;justify-content:space-between;margin-top:6px"><button data-dpday="${td}" style="all:unset;cursor:pointer;color:var(--pink);font-size:12px;text-decoration:underline">Today</button>${attr==='df'||attr==='dt'||attr==='gdue'?'<button data-dpclear style="all:unset;cursor:pointer;color:var(--pink);font-size:12px;text-decoration:underline">Clear</button>':''}</div></div>`}
function dateField(attr,v,st){return `<span data-dp style="position:relative;display:block;flex:1;min-width:0"><input readonly data-dpf="${attr}" value="${attr==='gdue'?(v?dlong(v):''):fmt(v)}" placeholder="${attr==='gdue'?'dd mmm yyyy':'dd/mm/yyyy'}" aria-label="Pick a date" style="${st};cursor:pointer;width:100%;box-sizing:border-box">${state.dp.attr===attr?calHtml(attr,v):''}</span>`}
function dateOpts(){const asc=state.dsort==='asc',f=state.dfrom,t=state.dto;
 const inp='border:1px solid var(--line);border-radius:10px;padding:7px;font-size:13px;background:#fff;color:#3a2a33;flex:1;min-width:0';
 return `<div style="padding:8px 14px 12px;border-top:1px solid var(--line);background:#fffafc"><div class="sub" style="margin-bottom:4px">Sort</div><button data-dsort style="width:100%;margin-bottom:10px;border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:12px;padding:8px;font-size:13px;cursor:pointer">${asc?'Oldest first ↑':'Newest first ↓'}</button>
 <div class="sub" style="margin-bottom:4px">Date range (optional)</div>
 <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><span class="sub" style="width:34px">From</span>${dateField('df',f,inp)}</div>
 <div style="display:flex;align-items:center;gap:8px"><span class="sub" style="width:34px">To</span>${dateField('dt',t,inp)}</div>
 ${f||t?'<button data-dclear style="margin-top:10px;width:100%;border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:12px;padding:8px;font-size:13px;cursor:pointer">Clear dates</button>':''}</div>`}
function byDate(P){
 const asc=state.dsort==='asc',f=state.dfrom,t=state.dto;
 const ctl='';
 const list=P.exp.filter(e=>(!f||iso(e[0])>=f)&&(!t||iso(e[0])<=t));
 if(!P.exp.length)return '<div class="note">No spending yet. Add the first one above.</div>';
 if(!list.length)return ctl+'<div class="note">No expenses in these dates.</div>';
 const days=[...new Set(list.map(e=>e[0]))].sort((a,b)=>asc?iso(a).localeCompare(iso(b)):iso(b).localeCompare(iso(a)));
 const filt=(f||t)?`<div class="sub" style="margin:0 0 8px">Showing ${list.length} of ${P.exp.length} expenses · ${money(list.reduce((a,e)=>a+net(e),0))}</div>`:'';
 return ctl+filt+days.map(d=>{const rows=list.filter(e=>e[0]===d),tt=rows.reduce((a,e)=>a+net(e),0);
  return `<div class="card" style="cursor:default;padding:10px 12px"><div class="row" style="margin-bottom:4px"><b>${dstr(d)}</b><b>${money(tt)}</b></div>
  <table>${rows.map(e=>`<tr style="box-shadow:inset 4px 0 0 ${YCOL[e[2]]||'#9a8a93'}"><td style="padding-left:12px">${escA(e[1])} ${chip(e[2])}${rowTools(P,e)}</td><td class="n">${paidCell(e)}</td><td class="n">${owedCell(P,e,'')}</td></tr>${editRows(P,e,3)}`).join('')}</table></div>`}).join('')}
function cth(col,label,right){const a=state.csort,on=a.col===col&&a.show;
 return `<th class="${right?'n':''}"><button data-cs="${col}" title="Sort by ${label}" style="all:unset;cursor:pointer;font-weight:700;color:#3a2a33;white-space:nowrap">${label}<span style="color:var(--pink);display:inline-block;width:14px;text-align:center">${on?(a.dir==='desc'?'▼':'▲'):''}</span></button></th>`}
function csorted(rows){const {col,dir}=state.csort;if(!col)return rows;
 const key={date:e=>iso(e[0]),what:e=>e[1].toLowerCase(),paid:e=>net(e),owed:e=>e[5]-e[6]}[col];
 const m=dir==='desc'?-1:1;return rows.slice().sort((a,b)=>{const x=key(a),y=key(b);return (x<y?-1:x>y?1:0)*m})}
function normH(e){return (e[7]||(e[6]?[e[6]]:[])).map(h=>typeof h==='number'?{a:h,w:0}:h)}
function net(e){return Math.round((e[3]-e[6])*100)/100}
function dstr(isoV){if(!isoV)return '';const [y,m,d]=isoV.split('-').map(Number);return d+' '+MON[m-1]+(y!==new Date().getFullYear()?' '+y:'')}
function escA(x){return String(x).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')}
function rowTools(P,e){if(!state.editX)return '';const i=P.exp.indexOf(e),b='border:1px solid var(--line);background:#fff;border-radius:8px;padding:1px 7px;font-size:12px;cursor:pointer;margin-left:4px;color:var(--pink)';return `<span style="white-space:nowrap"><button data-xedit="${i}" aria-label="Edit ${escA(e[1])}" title="Edit" style="${b}">✎</button><button data-xdel="${i}" aria-label="Delete ${escA(e[1])}" title="Delete" style="${b}">🗑</button></span>`}
function editRows(P,e,cols){if(!state.editX)return '';const i=P.exp.indexOf(e),inp='border:1px solid var(--line);border-radius:10px;padding:7px;font-size:13px;background:#fff;color:#3a2a33;min-width:0;flex:1';
 if(state.edDel===i)return `<tr><td colspan="${cols}"><div class="split" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span style="flex:1;min-width:160px">Delete <b>${escA(e[1])}</b> (${money(e[3])})?${e[6]||e[8]?' Money you recorded as received on it will be removed too.':''}</span><button data-edelyes="${i}" style="border:0;background:var(--pink);color:#fff;border-radius:10px;padding:7px 12px;cursor:pointer">Delete</button><button data-edelno style="border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:10px;padding:7px 12px;cursor:pointer">Keep</button></div></td></tr>`;
 if(state.ed!==i)return '';
 const cats=YCATS.includes(e[2])?YCATS:[...YCATS,e[2]];
 return `<tr><td colspan="${cols}"><div class="split"><b>Edit expense</b>
 <div class="add">${dateField('edd',state.edD||iso(e[0]),inp)}<input data-edw value="${escA(e[1])}" style="${inp}"><select data-edc style="${inp}">${cats.map(c=>`<option ${c===e[2]?'selected':''}>${c}</option>`).join('')}</select></div>
 <div class="add"><label style="flex:1;min-width:110px"><span class="sub">I paid</span><input type="number" data-edp value="${e[3]}" style="${inp};width:100%"></label><label style="flex:1;min-width:110px"><span class="sub">My share</span><input type="number" data-eds value="${e[4]}" style="${inp};width:100%"></label></div>
 <div class="sub">Owed to me is worked out: I paid − my share.</div>
 <div class="add"><button data-edsave="${i}" class="btn" style="flex:1">Save</button><button data-edcancel class="btn ghost" style="flex:1">Cancel</button></div></div></td></tr>`}
function paidCell(e){return money(net(e))+(e[6]?`<div class="sub">paid ${money(e[3])}</div>`:'')}
function box(t){return H}
function owedCell(P,e,empty){
 if(!e[5])return empty;const i=P.exp.indexOf(e),wo=e[8]||0,left=Math.round((e[5]-e[6]-wo)*100)/100,btn='border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:10px;padding:2px 8px;font-size:11px;cursor:pointer';
 const hist=normH(e),last=hist[hist.length-1],undo=last?`<div><button data-undo="${i}" title="Undo the last entry" style="all:unset;cursor:pointer;color:var(--pink);font-size:11px;text-decoration:underline">↶ Undo ${last.w?'settle':money(last.a)}</button></div>`:'';
 if(left<=0)return wo>0?`<span class="pos">settled · got ${money(e[6])}</span><div class="sub">${money(wo)} not recovered</div>${undo}`:`<span class="pos">paid back ${money(e[5])}</span>${undo}`;
 if(state.rcv===i&&state.rcvIn===state.pot)return `<div style="display:flex;gap:4px;align-items:center;justify-content:flex-end;flex-wrap:wrap"><input data-rcvamt type="number" placeholder="received" max="${left}" aria-label="Amount received" style="width:70px;border:1px solid var(--line);border-radius:8px;padding:4px;font-size:12px;background:#fff;color:#3a2a33"><button data-rcvsave="${i}" title="Save this amount as a payment. The rest stays owed." aria-label="Save payment" style="${btn};background:var(--pink);color:#fff;font-size:13px">✓</button><button data-settle="${i}" title="Close the debt with this amount. The rest becomes my own cost." style="${btn}">Settle</button><button data-rcvno aria-label="Cancel" style="${btn}">✕</button></div><div class="sub">${money(left)} still owed</div><div class="sub">✓ saves what you got, the rest stays owed. Settle closes it: the rest (leave the box empty to close it all) becomes your own cost.</div><button data-fillfull="${left}" style="all:unset;cursor:pointer;color:var(--pink);font-size:11px;text-decoration:underline">fill in full ${money(left)}</button>`;
 return `${e[6]?`<div class="sub pos">${money(e[6])} received</div>`:''}<div>${money(left)} owed</div><button data-rcv="${i}" style="${btn}">paid back…</button>${undo}`}
function groups(P){
 if(state.by==='date')return byDate(P);
 const used=YCATS.filter(c=>P.exp.some(e=>e[2]===c));
 if(!used.length)return '<div class="note">No spending yet. Add the first one above.</div>';
 return used.map(c=>{const rows=P.exp.filter(e=>e[2]===c),paid=rows.reduce((a,e)=>a+net(e),0),owed=rows.reduce((a,e)=>a+e[5]-e[6]-(e[8]||0),0),open=state.shut[c]!==true,k=YCOL[c];
  return `<div class="card" style="cursor:default;padding:0;border-left:5px solid ${k};overflow:hidden">
  <button data-tg="${c}" aria-expanded="${open}" style="all:unset;box-sizing:border-box;width:100%;padding:11px 12px;display:flex;align-items:center;gap:8px;cursor:pointer;color:#3a2a33;font:inherit"><span style="color:${k};width:14px">${open?'▾':'▸'}</span><b>${c}</b><span class="sub">${rows.length} item${rows.length>1?'s':''}</span><span style="margin-left:auto;text-align:right"><b>${money(paid)}</b>${owed?`<div class="sub">${money(owed)} owed</div>`:''}</span></button>
  ${open?`<div style="padding:0 12px 8px"><table><tr>${cth('date','Date')}${cth('what','What')}${cth('paid','Paid',1)}${cth('owed','Owed',1)}</tr>
  ${csorted(rows).map(e=>`<tr><td>${dstr(e[0])}</td><td>${escA(e[1])}${rowTools(P,e)}</td><td class="n">${paidCell(e)}</td><td class="n">${owedCell(P,e,'–')}</td></tr>${editRows(P,e,4)}`).join('')}</table></div>`:''}</div>`}).join('')}
function catMgr(){return `<div class="card" style="cursor:default"><b>Categories</b>
 <div class="add" style="align-items:center;border-bottom:1px solid var(--line);padding-bottom:10px"><input type="color" id="newCol" value="#7a5cc9" style="flex:0 0 44px;height:36px;padding:2px" aria-label="New colour"><input id="newName" placeholder="New category name"><button class="btn" data-addcat>Add new</button></div>
 <div class="sub">Change a colour or rename below. Renaming also updates your past expenses.</div>
 ${YCATS.map((c,i)=>{const n=allPots().reduce((a,P)=>a+P.exp.filter(x=>x[2]===c).length,0);
  if(state.delCat===c)return `<div class="split" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span style="flex:1;min-width:150px">Delete <b>${c}</b>?${n?` Its ${n} expense${n>1?'s':''} will move to Others.`:''}</span><button data-delyes="${c}" style="border:0;background:var(--pink);color:#fff;border-radius:10px;padding:7px 12px;cursor:pointer">Delete</button><button data-delno style="border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:10px;padding:7px 12px;cursor:pointer">Keep</button></div>`;
  return `<div class="add" style="align-items:center"><input type="color" data-cc="${i}" value="${YCOL[c]}" style="flex:0 0 44px;height:36px;padding:2px" aria-label="Colour for ${c}"><input data-cn="${i}" value="${c}" aria-label="Name">${c==='Others'?'<span class="sub" style="flex:0 0 32px;text-align:center" title="Others catches deleted categories">🔒</span>':`<button data-del="${c}" aria-label="Delete ${c}" title="Delete ${c}" style="flex:0 0 32px;height:32px;border:1px solid var(--line);background:#fff;border-radius:50%;color:var(--pink);cursor:pointer">✕</button>`}</div>`}).join('')}
 <div class="sub">Tap the ✓ beside Open all / Fold all when you're done.</div></div>`}
function loanLeft(L){return Math.max(0,Math.round((L.total-(L.paid||0))*100)/100)}
function loanCard(L,i){const p=L.total>0?Math.round((L.paid||0)/L.total*100):0,u=delUI(L.lump?'lump':'loans','l:'+i,L.name);return `<div class="card" data-go="loan:${L.id}"><div class="row"><b>${escA(L.name)}</b>${u.chev}</div>${prog(p)}<div class="sub">${L.lump?p+'% saved · '+money(loanLeft(L))+' to go':p+'% paid · '+money(loanLeft(L))+' left'}${L.rate?' · '+escA(L.rate):''}${L.due?' · due '+dlong(L.due):''}${L.lump&&loanLeft(L)>0?' · '+money(lumpMonthly(L))+'/month':''}</div>${u.ask}</div>`}
function curLoan(){return LOANS.find(x=>x.id===state.loanId)}
function loanPage(){const L=curLoan();const back='<button class="back" data-go="home">‹ Finance summary</button>';
 if(!L)return back+'<div class="note">That loan is gone.</div>';
 const pays=L.pays||[],sum=pays.reduce((a,p)=>a+p[1],0),base=Math.max(0,r2((L.paid||0)-sum)),pct=L.total>0?Math.round((L.paid||0)/L.total*100):0,left=loanLeft(L);
 const edit=state.lEdit?`<div class="card" style="cursor:default"><b>${L.lump?'Edit lump sum':'Edit loan'}</b><div class="add">${lab('Name',`<input data-len value="${escA(L.name)}" placeholder="Name" style="${LI}">`)}${lab(L.lump?'Cost $':'Total owed $',`<input data-let type="number" value="${L.total}" placeholder="Total owed $" style="${LI}">`)}</div><div class="add">${lab('Paid before I started tracking $',`<input data-lep type="number" value="${base}" style="${LI}">`)}${lab('Interest (optional)',`<input data-ler value="${escA(L.rate||'')}" placeholder="Interest (optional)" style="${LI}">`)}</div><div class="add">${lab('Due date (optional)',dateField('gdue',state.gDue,LI))}</div>${L.lump?`<div class="add" style="align-items:center;gap:8px;flex-wrap:wrap;margin:4px 0"><label style="display:flex;gap:6px;align-items:center;cursor:pointer;flex:none"><input type="checkbox" data-lren ${L.ren?'checked':''} style="flex:none;width:16px;min-width:16px;height:16px;margin:0;padding:0"><b style="font-size:13px">Renews every</b></label><input data-lrn type="number" min="1" value="${L.ren?L.ren.n:1}" style="${LI};flex:none;width:60px"><select data-lru style="${LI};flex:none;width:105px"><option value="m" ${L.ren&&L.ren.u==='m'?'selected':''}>month(s)</option><option value="y" ${!L.ren||L.ren.u==='y'?'selected':''}>year(s)</option></select><span class="sub" title="After the due date Saved goes back to $0 and the due date moves forward. Needs a due date.">ⓘ</span></div>`:''}<div class="add">${lab('Note (optional)',`<input data-leno value="${escA(L.note||'')}" placeholder="Note (optional)" style="${LI}">`,'1 1 100%')}</div><div class="add"><button class="btn" data-lesave style="flex:1">Save</button><button class="btn ghost" data-lecancel style="flex:1">Cancel</button></div>${state.lDel?`<div class="split" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span style="flex:1;min-width:150px">Delete <b>${escA(L.name)}</b> and its payment history?</span><button data-ledelyes style="border:0;background:var(--pink);color:#fff;border-radius:10px;padding:7px 12px;cursor:pointer">Delete</button><button data-ledelno style="border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:10px;padding:7px 12px;cursor:pointer">Keep</button></div>`:`<button data-ledelask style="all:unset;cursor:pointer;color:var(--pink);font-size:12px;text-decoration:underline">Delete this ${L.lump?'card':'loan'}</button>`}</div>`:'';
 const rec=left>0?`<div class="card" style="cursor:default"><button data-lrec aria-expanded="${!!state.lRecOpen}" style="all:unset;box-sizing:border-box;cursor:pointer;display:flex;width:100%;justify-content:space-between;align-items:center"><b>${L.lump?'Put aside extra':'Record a payment'}</b><span style="color:var(--pink)">${state.lRecOpen?'▴':'▾'}</span></button>${state.lRecOpen?`<div class="add" style="align-items:flex-end">${lab('Date',dateField('lpd',state.lpd||todayIso(),LI))}${lab('Amount $',`<input data-lpa type="number" placeholder="Amount" value="${state.lpa||''}" style="${LI}">`)}<button class="btn" data-lpadd>Add</button></div><div class="sub">${money(left)} still to ${L.lump?'save':'pay'}.</div>`:`<div class="sub" style="margin-top:2px">${money(left)} still to ${L.lump?'save':'pay'}.</div>`}</div>`:`<div class="note">${L.lump?'Fully saved. Ready for the lump sum!':'Fully paid. Well done!'}</div>`;
 const hist=`<div class="card" style="cursor:default"><b>${L.lump?'Put aside so far':'Payments'}</b>${base>0?`<div class="sub" style="margin-top:4px">${L.lump?'Saved before tracking:':'Paid before tracking:'} ${money(base)}</div>`:''}${pays.length?`<table>${pays.map((p,i)=>[p,i]).reverse().map(([p,i])=>state.lpEd===i?`<tr><td colspan="4"><div class="add" style="align-items:flex-end">${lab('Date',`<input data-lpedate type="date" value="${escA(p[0])}" style="${LI}">`)}${lab('Amount $',`<input data-lpeamt type="number" value="${p[1]}" style="${LI}">`)}<button class="btn" data-lpesave="${i}" aria-label="Save">✓</button><button class="btn ghost" data-lpecancel aria-label="Cancel">✕</button></div>${p[2]?'<div class="sub">This one was added automatically. Saving turns it into a normal payment.</div>':''}</td></tr>`:`<tr><td>${dstr(p[0])}</td><td>${p[2]?'<span class="chip" style="background:var(--gold-l);color:#8a6a1c">auto</span>':''}</td><td class="n pos">${money(p[1])}</td><td class="n" style="white-space:nowrap">${state.lpMenu===i?`<button data-lped="${i}" aria-label="Edit payment" title="Edit" ${TB}>✎</button><button data-lpdel="${i}" aria-label="Delete payment" title="Delete" ${TB}>🗑</button>`:''}<button data-lpm="${i}" aria-label="Payment options" title="Options" style="all:unset;cursor:pointer;color:var(--pink);font-size:18px;line-height:1;padding:0 6px">⋮</button></td></tr>`).join('')}</table>`:`<div class="sub" style="margin-top:4px">${L.lump?'Nothing put aside here yet.':'No payments recorded here yet.'}</div>`}</div>`;
 return back+`<div class="hdr" style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><div><h2 style="margin:0">${escA(L.name)}</h2><div class="sub">${L.rate?escA(L.rate)+(L.note?' · ':''):''}${escA(L.note||'')}${L.due?((L.rate||L.note)?' · ':'')+'due '+dlong(L.due):''}${L.ren&&L.due?' · renews every '+L.ren.n+(L.ren.u==='y'?' year':' month')+(L.ren.n>1?'s':'')+' · next renewal '+dlong(addIv(L.due,L.ren.n,L.ren.u)):''}</div></div><button class="btn ghost" data-leopen aria-label="Edit loan" style="padding:3px 10px">✎</button></div>
 ${edit}<div class="card" style="cursor:default">${prog(pct)}<div class="stat"><div><span class="sub">${L.lump?'Cost':'Owed'}</span><b>${money(L.total)}</b></div><div><span class="sub">${L.lump?'Saved':'Paid'}</span><b>${money(L.paid||0)}</b></div><div><span class="sub">${L.lump?'Left to save':'Left'}</span><b>${money(left)}</b></div></div>${L.lump&&left>0?`<div class="sub" style="margin-top:8px">Put aside <b>${money(lumpMonthly(L))}</b> a month${L.due?' until '+dlong(L.due):''} (left to save ÷ months until the due date). Link it to a Lumpsum upcoming row in the month planner and it adds itself each month.</div>`:''}</div>${rec}${hist}`}
function loans(){return `<button class="back" data-go="home">‹ Finance summary</button><h2>Loans</h2>
 ${LOANS.map((L,i)=>{const pays=L.pays||[];return `<div class="card" style="cursor:default"><b>${escA(L.name)}</b>${L.rate?` <span class="sub">${escA(L.rate)}</span>`:''}${prog(L.total>0?Math.round((L.paid||0)/L.total*100):0)}<div class="sub">Owed ${money(L.total)} · paid ${money(L.paid||0)} · left ${money(loanLeft(L))}</div>${L.note?`<div class="sub">${escA(L.note)}</div>`:''}${pays.length?`<div class="sub" style="margin-top:6px">Payments I recorded here: ${pays.slice(-3).map(p=>dstr(p[0])+' '+money(p[1])).join(', ')}${pays.length>3?' …':''} <button data-lpundo="${i}" style="all:unset;cursor:pointer;color:var(--pink);text-decoration:underline">↶ Undo last</button></div>`:''}</div>`}).join('')||'<div class="note">No loans recorded.</div>'}
 ${LOANS.length?`<div class="card" style="cursor:default"><button data-lrec aria-expanded="${!!state.lRecOpen}" style="all:unset;box-sizing:border-box;cursor:pointer;display:flex;width:100%;justify-content:space-between;align-items:center"><b>Record a payment</b><span style="color:var(--pink)">${state.lRecOpen?'▴':'▾'}</span></button>${state.lRecOpen?`<div class="add" style="margin-top:8px">${lab('Which loan',`<select data-lps aria-label="Which loan" style="box-sizing:border-box;width:100%">${LOANS.map((L,i)=>`<option value="${i}" ${i===state.lpi?'selected':''}>${escA(L.name)}</option>`).join('')}</select>`)}${lab('Date',dateField('lpd',state.lpd,LI))}</div><div class="add" style="align-items:flex-end">${lab('Amount $',`<input data-lpa type="number" placeholder="Amount" value="${state.lpa}" style="box-sizing:border-box;width:100%">`)}<button class="btn" data-lpadd>Add</button></div>`:''}</div>`:''}`}
function yearList(){let last=curYear()+1;Object.keys(MONTHS).forEach(k=>{last=Math.max(last,miToYM(Number(k))[0])});const r=[];for(let y=2026;y<=last;y++)r.push(y);return r}
function ydata(y){const out=[];
 for(let m=0;m<12;m++){const mi=miOf(y,m),M=MONTHS[mi],cats={};YCATS.forEach(c=>cats[c]=0);let spent=0;
  if(M)M.exp.forEach(e=>{const my=e[4]+(e[8]||0);spent+=my;const c=cats[e[2]]!==undefined?e[2]:'Others';cats[c]+=my});
  spent=Math.round(spent*100)/100;YCATS.forEach(c=>cats[c]=Math.round(cats[c]*100)/100);
  const P=M||blankMonth(mi),pl=planAt(Math.max(0,mi));
  out.push({m:ML[m],fixed:mi>=0?Math.round(planTot(pl,'fix')+planTot(pl,'sub')+planTot(pl,'sav')+planTot(pl,'ln')+planTot(pl,'lp')):0,spent,budget:mi>=0?bud(P):0,cats})}
 return out}
function chartW(){const w=((H&&H.clientWidth)||520);return Math.max(300,Math.min(1000,window.innerWidth>=1000?(w-12)/2-48:w-48))}
function ysel(y){return state.ym==null?-1:state.ym}
function band(i,pad,bw,H,sel){return i===sel?`<rect x="${pad+i*bw+1}" y="4" width="${bw-2}" height="${H-16}" rx="6" fill="#f6dfe9" stroke="#d65a8a" stroke-dasharray="3 2"/>`:''}
function chartSpent(d,sel){const W=chartW(),H=190,pad=28,bw=(W-pad)/d.length;const mx=(Math.max(...d.map(x=>Math.max(x.spent,x.budget)))*1.1)||1;
 const y=v=>H-18-(v/mx)*(H-30);
 let g=[0,.5,1].map(f=>`<line x1="${pad}" x2="${W}" y1="${y(mx/1.1*f)}" y2="${y(mx/1.1*f)}" stroke="#f0d9e2"/><text x="0" y="${y(mx/1.1*f)+3}">${Math.round(mx/1.1*f)}</text>`).join('');
 d.forEach((x,i)=>{const bx=pad+i*bw+6;g+=band(i,pad,bw,H,sel)+`<g data-ym="${i}" style="cursor:pointer" opacity="${sel<0||i===sel?1:.4}"><rect x="${bx}" y="${y(x.spent)}" width="${bw-12}" height="${H-18-y(x.spent)}" rx="4" fill="${x.spent>x.budget?'#d9822b':'#e0508a'}"><title>${x.m}: spent ${money(x.spent)} of ${money(x.budget)}</title></rect><text x="${bx+(bw-12)/2}" y="${H-5}" text-anchor="middle" font-weight="${i===sel?700:400}">${x.m}</text></g>`});
 const pts=d.map((x,i)=>`${pad+i*bw+bw/2},${y(x.budget)}`).join(' ');
 g+=`<polyline points="${pts}" fill="none" stroke="#c9a24a" stroke-width="2.5"/>`+d.map((x,i)=>`<circle cx="${pad+i*bw+bw/2}" cy="${y(x.budget)}" r="3" fill="#c9a24a"/>`).join('');
 return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Spent each month against budget">${g}</svg>`}
function chartFV(d,sel){const W=chartW(),H=190,pad=28,bw=(W-pad)/d.length;const mx=(Math.max(...d.map(x=>x.fixed+x.spent))*1.05)||1;const y=v=>H-18-(v/mx)*(H-30);
 let g=[0,.5,1].map(f=>`<line x1="${pad}" x2="${W}" y1="${y(mx/1.05*f)}" y2="${y(mx/1.05*f)}" stroke="#f0d9e2"/><text x="0" y="${y(mx/1.05*f)+3}">${Math.round(mx/1.05*f)}</text>`).join('');
 d.forEach((x,i)=>{const bx=pad+i*bw+6,w=bw-12,hf=x.fixed/mx*(H-30),hv=x.spent/mx*(H-30);
  g+=band(i,pad,bw,H,sel)+`<g data-ym="${i}" style="cursor:pointer" opacity="${sel<0||i===sel?1:.4}"><rect x="${bx}" y="${H-18-hf}" width="${w}" height="${hf}" fill="#c9a24a"><title>${x.m} fixed: ${money(x.fixed)}</title></rect><rect x="${bx}" y="${H-18-hf-hv}" width="${w}" height="${hv}" fill="#e0508a"><title>${x.m} variable: ${money(x.spent)}</title></rect><text x="${bx+w/2}" y="${H-5}" text-anchor="middle" font-weight="${i===sel?700:400}">${x.m}</text></g>`});
 return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Fixed and variable spending each month">${g}</svg>`}
function chartCats(d,sel){const W=chartW(),H=190,pad=28,bw=(W-pad)/d.length;const mx=(Math.max(...d.map(x=>x.spent))*1.05)||1;const y=v=>H-18-(v/mx)*(H-30);let g='';
 d.forEach((x,i)=>{let acc=0;const bx=pad+i*bw+6;g+=band(i,pad,bw,H,sel)+`<g data-ym="${i}" style="cursor:pointer" opacity="${sel<0||i===sel?1:.4}">`;YCATS.forEach(c=>{const h=x.cats[c]/mx*(H-30);g+=`<rect x="${bx}" y="${H-18-(acc/mx)*(H-30)-h}" width="${bw-12}" height="${h}" fill="${YCOL[c]}"><title>${x.m} ${c}: ${money(x.cats[c])}</title></rect>`;acc+=x.cats[c]});g+=`<text x="${bx+(bw-12)/2}" y="${H-5}" text-anchor="middle" font-weight="${i===sel?700:400}">${x.m}</text></g>`});
 return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Category spending each month">${g}</svg>`}
function ymCard(y,d){const m=ysel(y),all=m<0;
 const mis=all?[...Array(12).keys()]:[m];
 const agg={};let fixT=0,varT=0;const cats={};YCATS.forEach(c=>cats[c]=0);
 mis.forEach(i=>{const mi=(y-2026)*12+i-11,pl=planAt(Math.max(0,mi));if(mi>=0)[...pl.fix,...pl.sub,...(pl.sav||[]),...(pl.ln||[]),...(pl.lp||[])].forEach(r=>{agg[r[0]]=(agg[r[0]]||0)+r[1];fixT+=r[1]});varT+=d[i].spent;YCATS.forEach(c=>cats[c]+=d[i].cats[c])});
 fixT=Math.round(fixT);const mx=Math.max(...YCATS.map(c=>cats[c]))||1;
 const sec=(key,t,tot,col,rows)=>`<div style="margin-top:10px;border-top:1px solid var(--line);padding-top:8px"><div class="row"><span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${col};margin-right:6px"></i><b>${t}</b></span><b>${money(tot)}</b></div><button data-ytog="${key}" aria-expanded="${!!state[key]}" style="all:unset;cursor:pointer;color:var(--pink);font-size:13px">${state[key]?'View less ▴':'View more ▾'}</button>${state[key]?rows:''}</div>`;
 const fRows=`<table class="eq" style="margin-top:4px">${Object.keys(agg).map(n=>`<tr><td>${escA(n)}</td><td class="n">${money(agg[n])}</td></tr>`).join('')}</table>`;
 const vRows=`<table class="eq" style="margin-top:4px">${YCATS.map(c=>`<tr><td>${dot(c)}${c}<div class="prog" style="height:5px;margin:3px 0 0"><i style="width:${Math.round(cats[c]/mx*100)}%;background:${YCOL[c]}"></i></div></td><td class="n">${money(cats[c])}</td></tr>`).join('')}</table>`;
 const shut=!!state.ymShut;
 const picker=`<button data-ytog="ymShut" aria-expanded="${!shut}" style="all:unset;cursor:pointer;color:var(--pink);font-size:13px">${shut?'▸':'▾'} Months${shut?' · '+(all?'whole year':ML[m]):''}</button>${shut?'':`<div class="seg" style="margin:6px 0 0">${ML.map((n,i)=>`<button class="${i===m?'cur':''}" data-ym="${i}">${n}</button>`).join('')}</div><div class="sub" style="margin-top:4px">${all?'Showing the whole year. Tap a month to zoom in, tap it again to go back.':'Tap the same month again to go back to the whole year.'}</div>`}`;
 return `<div class="card" style="cursor:default"><b>${all?'Year breakdown':'Month breakdown'}</b><div style="margin-top:6px">${picker}</div>
 <div style="margin-top:10px"><span class="sub">${all?y:ML[m]+' '+y} · total spent</span><div class="big">${money(fixT+varT)}</div></div>
 ${sec('ymFix','Fixed expenses',fixT,'#c9a24a',fRows)}${sec('ymVar','Variable expenses',varT,'#e0508a',vRows)}
 <div class="sub" style="margin-top:6px">Fixed comes from your planner. Variable is split by category.</div></div>`}
function year(){const y=state.year,d=ydata(y),pd=ydata(y-1);
 const sm=ysel(y),all=sm<0,sumo=(arr)=>arr.reduce((o,x)=>{o.spent+=x.spent;o.fixed+=x.fixed;o.budget+=x.budget;YCATS.forEach(c=>o.cats[c]=(o.cats[c]||0)+x.cats[c]);return o},{spent:0,fixed:0,budget:0,cats:{}}),cx=all?sumo(d):d[sm],px=all?sumo(pd):(sm>0?d[sm-1]:pd[11]),pl_=all?String(y-1):(sm>0?ML[sm-1]+' '+y:ML[11]+' '+(y-1)),cl=all?String(y):ML[sm]+' '+y,colh=all?String(y):ML[sm];const pc=(a,b)=>b?Math.round((a-b)/b*100):0,pcs=v=>(v>0?'+':'')+v+'%',pcc=v=>v>0?'neg':'pos';
 const ct=c=>cx.cats[c],pct=c=>px.cats[c];
 return `<button class="back" data-go="home">‹ Finance summary</button><h2>Year view</h2>
 <div class="yr">${yearList().map(v=>`<button class="${v===y?'cur':''}" data-year="${v}">${v}</button>`).join('')}</div>
 <div class="stat"><div><span class="sub">Spent in ${cl}</span><b>${money(cx.spent+cx.fixed)}</b></div><div><span class="sub">Budget in ${cl}</span><b>${money(cx.budget)}</b></div><div><span class="sub">vs ${pl_}</span><b class="${pcc(pc(cx.spent+cx.fixed,px.spent+px.fixed))}">${pcs(pc(cx.spent+cx.fixed,px.spent+px.fixed))}</b></div></div>
 <div class="finGrid"><div>
 <div class="card" style="cursor:default"><b>Spent each month vs budget</b><div class="leg"><span><i style="background:#e0508a"></i>Spent</span><span><i style="background:#d9822b"></i>Over budget</span><span><i style="background:#c9a24a"></i>Budget (changes over the year)</span></div>${chartSpent(d,ysel(y))}</div>
 ${ymCard(y,d)}
 <div class="card" style="cursor:default"><b>Categories: ${cl} vs ${pl_}</b><table><tr><th>Category</th><th class="n">${colh}</th><th class="n">Change</th></tr>${YCATS.map(c=>{const a=ct(c),b=pct(c),ch=pc(a,b);return `<tr><td><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${YCOL[c]};margin-right:6px"></i>${c}</td><td class="n">${money(a)}</td><td class="n ${ch>0?'neg':'pos'}">${ch>0?'+':''}${ch}%</td></tr>`}).join('')}</table></div>
 </div><div>
 <div class="card" style="cursor:default"><b>Fixed vs variable, month by month</b><div class="leg"><span><i style="background:#c9a24a"></i>Fixed (from your planner)</span><span><i style="background:#e0508a"></i>Variable (what I spent)</span></div>${chartFV(d,ysel(y))}
  <table style="margin-top:8px"><tr><th></th><th class="n">${cl}</th><th class="n">${pl_}</th><th class="n">Change</th></tr>${[['Fixed',x=>x.fixed],['Variable',x=>x.spent]].map(([t,f])=>{const a=Math.round(f(cx)),b=Math.round(f(px)),ch=pc(a,b);return `<tr><td>${t}</td><td class="n">${money(a)}</td><td class="n">${money(b)}</td><td class="n ${pcc(ch)}">${pcs(ch)}</td></tr>`}).join('')}</table>
  <div class="sub" style="margin-top:6px">Fixed follows your budget planner, so a change you make there shows up from that month on.</div></div>
 <div class="card" style="cursor:default"><b>What I spent on, month by month</b><div class="leg">${YCATS.map(c=>`<span><i style="background:${YCOL[c]}"></i>${c}</span>`).join('')}</div>${chartCats(d,ysel(y))}</div>
 </div></div>
 <div class="sub" style="margin-top:6px">Tap or hover a bar to see its amount. Years with no data yet show as empty. Spent counts only your own share of each expense.</div>`}
const V={home,pot,loans,loan:loanPage,year,bill:billPage};
function setupHtml(){return `<h2>Finance</h2><div class="card" style="cursor:default"><b>Set up your Finance tab</b>
 <div class="sub" style="margin:6px 0">Nothing is saved here yet. If you have an import file for your 2027 planner, choose it below. It is read on this device and saved only to your own account. Or start with an empty planner and fill it in yourself.</div>
 <div class="add"><input type="file" data-impfile accept=".json,application/json" aria-label="Import file"></div>
 ${state.impMsg?`<div class="note">${escA(state.impMsg)}</div>`:''}
 <div class="add"><button class="btn ghost" data-startempty style="flex:1">Start with an empty planner</button></div></div>`}
function render(){
 if(loaded&&!needsSetup){autoSave();renewLumps();refreshLumps();autoLoan()}
 if(!H)return;
 let html;
 if(!loaded){html=loadErr?`<div class="note">${escA(loadErr)}</div><button class="btn" data-retry>Try again</button>`:'<div class="note">Loading your finance data…</div>'}
 else if(needsSetup)html=setupHtml();
 else{if(state.view==='pot'&&state.pot!=='month'&&!POTS[state.pot]){state.view='home';state.pot='month'}
 if(state.view==='loan'&&!curLoan())state.view='home';
 if(state.view==='bill'&&!curBill())state.view='home';
  html=V[state.view]()+(saveErr?`<div class="note">${escA(saveErr)}</div>`:'')+billDlg()}
 H.innerHTML=html;
 if(loaded&&!needsSetup)persist()}
function onClick(e){
 if(loaded&&!needsSetup&&billClick(e))return;
 if(state.csort.show&&!e.target.closest('[data-cs]')){state.csort.show=false;hideArrow=true}
 const ym=e.target.closest('[data-ym]');if(ym){const n=Number(ym.dataset.ym);state.ym=state.ym===n?null:n;render();return}
 const yt=e.target.closest('[data-ytog]');if(yt){state[yt.dataset.ytog]=!state[yt.dataset.ytog];render();return}
 const smn=e.target.closest('[data-smenu]');if(smn){const k=smn.dataset.smenu;state.sMenu=state.sMenu===k?'':k;state.sDel=false;state.sAsk='';state.addL=false;state.addLp=false;state.addG='';render();return}
 const sad=e.target.closest('[data-sadd]');if(sad){const k=sad.dataset.sadd;state.sDel=false;state.sAsk='';state.secShut[k]=false;if(k==='bill'){B.add=true;B.draft={name:'',fee:'',by:'h',h:'1',mode:'m',n:'4',day:'25'};state.addL=false;state.addLp=false;state.addG='';state.dp.attr='';render();return}state.lmn=state.lmt=state.lmp=state.lfn=state.lft=state.lfp=state.lfr='';if(k==='lump'){state.addLp=true;state.addL=false;state.addG='';state.gDue='';state.dp.attr=''}else if(k==='loans'){state.addL=true;state.addG='';state.gDue='';state.dp.attr=''}else{state.addL=false;state.addLp=false;state.addG=k==='goals'?'goal':'trip';state.gdn='';state.gdt='';state.gds='';state.gDue='';state.dp.attr=''}render();return}
 if(e.target.closest('[data-sdelmode]')){state.sDel=!state.sDel;state.sAsk='';state.addG='';state.addL=false;state.addLp=false;render();return}
 const sda=e.target.closest('[data-sdelask]');if(sda){state.sAsk=sda.dataset.sdelask;render();return}
 if(e.target.closest('[data-sdelno]')){state.sAsk='';render();return}
 const sdy=e.target.closest('[data-sdelyes]');if(sdy){const v=sdy.dataset.sdelyes;if(v[0]==='p')delete POTS[v.slice(2)];else if(v[0]==='b')BILLS.splice(Number(v.slice(2)),1);else LOANS.splice(Number(v.slice(2)),1);state.sAsk='';render();return}
 if(e.target.closest('[data-lcancel]')){state.addL=false;state.addLp=false;render();return}
 if(e.target.closest('[data-lmcancel]')){state.addLp=false;state.dp.attr='';render();return}
 const lma=e.target.closest('[data-lmadd]');if(lma){const b=box(lma),n=cleanName(b.querySelector('[data-lmn]').value),t=Number(b.querySelector('[data-lmt]').value)||0,pd=Math.min(t,Math.max(0,Number(b.querySelector('[data-lmp]').value)||0));if(n&&t>0&&state.gDue){LOANS.push({id:'L'+Math.random().toString(36).slice(2,8),name:n,total:t,paid:pd,rate:'',due:state.gDue,lump:1,pays:[]});state.addLp=false;state.gDue='';state.lmn=state.lmt=state.lmp=''}render();return}
 const lad=e.target.closest('[data-ladd]');if(lad){const b=box(lad),n=cleanName(b.querySelector('[data-ln]').value),t=Number(b.querySelector('[data-lt]').value)||0,pd=Math.min(t,Math.max(0,Number(b.querySelector('[data-lpd2]').value)||0)),r=b.querySelector('[data-lr]').value.trim();if(n&&t>0){LOANS.push({id:'L'+Math.random().toString(36).slice(2,8),name:n,total:t,paid:pd,rate:r,due:state.gDue||'',pays:[]});state.addL=false;state.addLp=false;state.gDue='';state.lfn=state.lft=state.lfp=state.lfr=''}render();return}
 const lpdl=e.target.closest('[data-lpdel]');if(lpdl){const L=curLoan(),i=Number(lpdl.dataset.lpdel);if(L&&L.pays&&L.pays[i]){const p=L.pays.splice(i,1)[0];if(p[2]){L.skip=L.skip||[];L.skip.push(p[2])}L.paid=Math.max(0,r2((L.paid||0)-p[1]))}state.lpMenu=-1;render();return}
 if(e.target.closest('[data-lrec]')){state.lRecOpen=!state.lRecOpen;render();return}
 const lpm=e.target.closest('[data-lpm]');if(lpm){const i=Number(lpm.dataset.lpm);state.lpMenu=state.lpMenu===i?-1:i;state.lpEd=-1;render();return}
 const lped=e.target.closest('[data-lped]');if(lped){state.lpEd=Number(lped.dataset.lped);state.lpMenu=-1;render();return}
 if(e.target.closest('[data-lpecancel]')){state.lpEd=-1;render();return}
 const lpes=e.target.closest('[data-lpesave]');if(lpes){const L=curLoan(),i=Number(lpes.dataset.lpesave),b=box(lpes),pp=L&&L.pays&&L.pays[i];if(pp){let v=Number(b.querySelector('[data-lpeamt]').value)||0,d=b.querySelector('[data-lpedate]').value;if(v>0&&/^\d{4}-\d{2}-\d{2}$/.test(d)){v=Math.min(v,r2(L.total-((L.paid||0)-pp[1])));L.paid=Math.max(0,r2((L.paid||0)-pp[1]+v));if(pp[2]){L.skip=L.skip||[];L.skip.push(pp[2]);pp.length=2}pp[0]=d;pp[1]=v;state.lpEd=-1}}render();return}
 if(e.target.closest('[data-leopen]')){const Lq=curLoan();state.gDue=(Lq&&Lq.due)||'';state.dp.attr='';state.lEdit=!state.lEdit;state.lDel=false;render();return}
 if(e.target.closest('[data-lecancel]')){state.lEdit=false;state.lDel=false;render();return}
 if(e.target.closest('[data-ledelask]')){state.lDel=true;render();return}
 if(e.target.closest('[data-ledelno]')){state.lDel=false;render();return}
 if(e.target.closest('[data-ledelyes]')){const i=LOANS.findIndex(x=>x.id===state.loanId);if(i>=0)LOANS.splice(i,1);state.lEdit=false;state.lDel=false;state.view='home';render();return}
 const les=e.target.closest('[data-lesave]');if(les){const L=curLoan(),b=box(les),n=cleanName(b.querySelector('[data-len]').value),t=Number(b.querySelector('[data-let]').value)||0,bp=Math.max(0,Number(b.querySelector('[data-lep]').value)||0);if(L&&n&&t>0){const sum=(L.pays||[]).reduce((a,p)=>a+p[1],0);L.name=n;L.total=t;L.paid=Math.min(t,r2(bp+sum));L.rate=b.querySelector('[data-ler]').value.trim();L.note=b.querySelector('[data-leno]').value.trim();L.due=state.gDue||'';if(L.lump){const on=b.querySelector('[data-lren]');if(on&&on.checked&&L.due)L.ren={n:Math.max(1,Math.round(Number(b.querySelector('[data-lrn]').value)||1)),u:b.querySelector('[data-lru]').value==='m'?'m':'y'};else delete L.ren}state.dp.attr='';state.lEdit=false}render();return}
 const g=e.target.closest('[data-go]');if(g){const v=g.dataset.go;if(v.startsWith('pot:')){state.svEdit=false;state.editB=false;state.pot=v.slice(4);state.view='pot';state.cat='All'}else if(v.startsWith('loan:')){state.loanId=v.slice(5);state.view='loan';state.lEdit=false;state.lDel=false;state.lpa='';state.lRecOpen=false;state.lpMenu=-1;state.lpEd=-1}else state.view=v;render();return}
 const a=e.target.closest('[data-act]');if(a){state.folded=a.dataset.act==='fold';render();return}
 if(e.target.closest('[data-editbud]')){state.editB=true;state.bMenu=false;render();return}
 if(e.target.closest('[data-cancelbud]')){state.editB=false;render();return}
 if(e.target.closest('[data-savebud]')){const v=Number(box(e.target).querySelector('[data-bud]').value)||0;{const Q=cur(state.pot);if(Q.kind==='goal')Q.sbudget=v;else Q.budget=v}state.editB=false;render();return}
 const kd=e.target.closest('[data-kind]');if(kd){state.kind=kd.dataset.kind;render();return}
 if(e.target.closest('[data-bmenu]')){state.bMenu=!state.bMenu;render();return}
 if(e.target.closest('[data-xmenu]')){state.xMenu=!state.xMenu;render();return}
 const pst=e.target.closest('[data-plshut]');if(pst){const k=pst.dataset.plshut;state.plShut[k]=!state.plShut[k];render();return}
 if(e.target.closest('[data-catmgr]')){state.catMgr=!state.catMgr;render();return}
 if(e.target.closest('[data-addcat]')){const bx=box(e.target),n=cleanName(bx.querySelector('#newName').value);if(n&&!YCOL[n]){YCOL[n]=bx.querySelector('#newCol').value;YCATS.splice(YCATS.length-1,0,n)}render();return}
 if(e.target.closest('[data-dsort]')){state.dsort=state.dsort==='asc'?'desc':'asc';render();return}
 if(e.target.closest('[data-dclear]')){state.dfrom='';state.dto='';render();return}
 if(e.target.closest('[data-vm]')){state.vm=!state.vm;render();return}
 if(e.target.closest('[data-addtog]')){state.addOpen=!state.addOpen;render();return}
 if(e.target.closest('[data-svedit]')){state.svEdit=true;render();return}
 if(e.target.closest('[data-svcancel]')){state.svEdit=false;render();return}
 const gm=e.target.closest('[data-gmenu]');if(gm){state.gMenu=!state.gMenu;render();return}
 const pm=e.target.closest('[data-pmode]');if(pm){const Q=cur(state.pot);Q.calc=pm.dataset.pmode==='1';if(Q.calc)state.plOpen=true;state.editB=false;render();return}
 if(e.target.closest('[data-plusual]')){const Q=cur(state.pot),i=PLANS.findIndex(p=>p.from===(Q.mi||0)&&p.from>0);if(i>0)PLANS.splice(i,1);state.plEd='';render();return}
 if(e.target.closest('[data-plopen]')){state.plOpen=!state.plOpen;render();return}
 const ple=e.target.closest('[data-pled]');if(ple){state.plEd=ple.dataset.pled;state.plAdd='';render();return}
 const plm=e.target.closest('[data-plmenu]');if(plm){const k=plm.dataset.plmenu;state.plMenu=state.plMenu===k?'':k;state.plMode='';state.plAdd='';state.plEd='';render();return}
 const plma=e.target.closest('[data-plmadd]');if(plma){state.plAdd=plma.dataset.plmadd;state.plMode='';state.plEd='';render();return}
 if(e.target.closest('[data-plmedit]')){state.plMode=state.plMode==='edit'?'':'edit';state.plAdd='';state.plEd='';render();return}
 if(e.target.closest('[data-plmdel]')){state.plMode=state.plMode==='del'?'':'del';state.plAdd='';state.plEd='';render();return}
 if(e.target.closest('[data-plcancel]')){state.plEd='';state.plAdd='';render();return}
 if(e.target.closest('[data-secall]')){const any=SECK.some(k=>state.secShut[k]!==true);SECK.forEach(k=>{state.secShut[k]=any});render();return}
 if(e.target.closest('[data-plall]')){const any=PSEC.some(x=>!state.plShut[x[0]]);PSEC.forEach(x=>{state.plShut[x[0]]=any});render();return}
 if(e.target.closest('[data-plinfo]')){state.plInfo=!state.plInfo;render();return}
 const pls=e.target.closest('[data-plsave]');if(pls){const [k,i]=pls.dataset.plsave.split(':'),b=pls.closest('.add'),n0=b.querySelector('[data-pln]').value.trim(),a0=Number(b.querySelector('[data-pla]').value)||0,pt=(b.querySelector('[data-plpot]')||{}).value||'',n=n0||(k==='lp'?lumpNm(pt):''),a=a0||(k==='lp'?lumpAmt(pt):0);if(n&&a>0&&((k!=='sav'&&k!=='ln'&&k!=='lp')||pt))editPlan(cur(state.pot))[k][Number(i)]=(k==='sav'||k==='ln'||k==='lp'||(k==='fix'&&pt))?(k==='lp'?[n,a,pt,a0?0:1]:[n,a,pt]):[n,a];state.plEd='';render();return}
 const pld=e.target.closest('[data-pldel]');if(pld){state.plEd='';const [k,i]=pld.dataset.pldel.split(':');editPlan(cur(state.pot))[k].splice(Number(i),1);render();return}
 const pla=e.target.closest('[data-pladd]');if(pla){const b=pla.closest('.add'),n0=b.querySelector('[data-pln]').value.trim(),a0=Number(b.querySelector('[data-pla]').value)||0,pt=(b.querySelector('[data-plpot]')||{}).value||'',kk=pla.dataset.pladd,n=n0||(kk==='lp'?lumpNm(pt):''),a=a0||(kk==='lp'?lumpAmt(pt):0);if(n&&a>0&&((kk!=='sav'&&kk!=='ln'&&kk!=='lp')||pt)){editPlan(cur(state.pot))[kk].push((kk==='sav'||kk==='ln'||kk==='lp'||(kk==='fix'&&pt))?(kk==='lp'?[n,a,pt,a0?0:1]:[n,a,pt]):[n,a]);state.plAdd=''}render();return}
 const ghd=e.target.closest('[data-ghide]');if(ghd){cur(state.pot).hideProg=ghd.checked;render();return}
 const gac=e.target.closest('[data-gact]');if(!gac&&state.gMenu&&!e.target.closest('[data-gact]')&&!e.target.closest('label')){state.gMenu=false;render()}
 if(gac){cur(state.pot).active=gac.checked;render();return}
 const svs=e.target.closest('[data-svsave]');if(svs){const P=cur(state.pot);P.saved=Math.max(0,Number(box(svs).querySelector('[data-svamt]').value)||0);state.svEdit=false;render();return}
 const gao=e.target.closest('[data-gaddopen]');if(gao){state.addG=state.addG===gao.dataset.gaddopen?'':gao.dataset.gaddopen;state.gdn='';state.gdt='';state.gds='';state.gDue='';state.dp.attr='';state.secShut[gao.dataset.gaddopen==='goal'?'goals':'trips']=false;render();return}
 if(e.target.closest('[data-gcancel]')){state.addG='';state.gEdit=false;state.gDel=false;state.dp.attr='';render();return}
 const gad=e.target.closest('[data-gadd]');if(gad){const b=box(gad),kind=gad.dataset.gadd,n=cleanName(b.querySelector('[data-gn]').value),t=Number(b.querySelector('[data-gt]').value)||0,sv=b.querySelector('[data-gs]');if(n&&t>0){POTS['g'+Date.now().toString(36)]={ts:Date.now(),name:n,budget:t,due:fmtDue(state.gDue),dueIso:state.gDue,kind,saved:kind==='goal'?Math.max(0,Number(sv&&sv.value)||0):undefined,exp:[],rev:[]};state.addG=''}render();return}
 if(e.target.closest('[data-gedit]')){const P=cur(state.pot);state.gEdit=true;state.gDel=false;state.gdn=P.name;state.gdt=String(P.budget);state.gds=String(P.saved||0);state.gDue=P.dueIso||'';state.dp.attr='';render();return}
 const gsv=e.target.closest('[data-gsave]');if(gsv){const b=box(gsv),P=cur(state.pot),n=cleanName(b.querySelector('[data-gn]').value),t=Number(b.querySelector('[data-gt]').value)||0,sv=b.querySelector('[data-gs]');if(n&&t>0){P.name=n;P.budget=t;P.dueIso=state.gDue;P.due=fmtDue(state.gDue);if(sv)P.saved=Math.max(0,Number(sv.value)||0);state.gEdit=false}render();return}
 if(e.target.closest('[data-gdelask]')){state.gDel=true;render();return}
 if(e.target.closest('[data-gdelno]')){state.gDel=false;render();return}
 if(e.target.closest('[data-gdelyes]')){delete POTS[state.pot];state.pot='month';state.view='home';state.gEdit=false;state.gDel=false;render();return}
 const sc=e.target.closest('[data-sec]');if(sc){const k=sc.dataset.sec;state.secShut[k]=state.secShut[k]!==true;render();return}
 const dpf=e.target.closest('[data-dpf]');if(dpf){const a=dpf.dataset.dpf,v={df:state.dfrom,dt:state.dto,nxd:state.nxd,edd:state.edD,gdue:state.gDue,lpd:state.lpd}[a];if(state.dp.attr===a)state.dp.attr='';else state.dp={attr:a,m:(v||todayIso()).slice(0,7)};render();return}
 const dpn=e.target.closest('[data-dpnav]');if(dpn){const [y,m]=state.dp.m.split('-').map(Number),d=new Date(y,m-1+Number(dpn.dataset.dpnav),1);state.dp.m=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');render();return}
 const dpd=e.target.closest('[data-dpday]');if(dpd){const iv=dpd.dataset.dpday,a=state.dp.attr;if(a==='df')state.dfrom=iv;else if(a==='dt')state.dto=iv;else if(a==='nxd')state.nxd=iv;else if(a==='edd')state.edD=iv;else if(a==='gdue')state.gDue=iv;else if(a==='lpd')state.lpd=iv;state.dp.attr='';render();return}
 if(e.target.closest('[data-dpclear]')){if(state.dp.attr==='df')state.dfrom='';else if(state.dp.attr==='gdue')state.gDue='';else state.dto='';state.dp.attr='';render();return}
 if(state.dp.attr&&!e.target.closest('[data-dp]')){state.dp.attr='';render()}
 if(e.target.closest('[data-editx]')){state.editX=!state.editX;state.ed=-1;state.edDel=-1;render();return}
 const xe=e.target.closest('[data-xedit]');if(xe){state.ed=Number(xe.dataset.xedit);state.edD='';state.dp.attr='';state.edDel=-1;render();return}
 const xd=e.target.closest('[data-xdel]');if(xd){state.edDel=Number(xd.dataset.xdel);state.ed=-1;render();return}
 if(e.target.closest('[data-edelno]')){state.edDel=-1;render();return}
 if(e.target.closest('[data-edcancel]')){state.ed=-1;render();return}
 const edy=e.target.closest('[data-edelyes]');if(edy){cur(state.pot).exp.splice(Number(edy.dataset.edelyes),1);state.edDel=-1;render();return}
 const es=e.target.closest('[data-edsave]');if(es){const b=box(es),x=cur(state.pot).exp[Number(es.dataset.edsave)];if(x){const dv=state.edD;if(dv)x[0]=dv;x[1]=b.querySelector('[data-edw]').value.trim()||x[1];x[2]=b.querySelector('[data-edc]').value;const paid=Math.max(0,Number(b.querySelector('[data-edp]').value)||0);let sh=Number(b.querySelector('[data-eds]').value);if(isNaN(sh))sh=paid;const oldOwed=x[5],oldShare=x[4];if(oldOwed===0&&sh===oldShare)sh=paid;sh=Math.min(paid,Math.max(0,sh));x[3]=paid;x[4]=sh;const no=Math.round((paid-sh)*100)/100;if(no!==oldOwed){x[5]=no;x[7]=undefined;x[6]=Math.min(x[6],no);x[8]=Math.min(x[8]||0,Math.max(0,no-x[6]))}}state.ed=-1;render();return}
 const ax=e.target.closest('[data-addx]');if(ax){const b=box(ax),P=cur(state.pot),rv=state.kind==='rev',svk=state.kind==='sav'&&!!P.kind,amt=state.total;if(amt>0){const ds=state.nxd||todayIso(),w=state.nxw.trim();if(svk){P.sav=P.sav||[];P.sav.push([ds,w||'Savings',amt]);P.saved=Math.round(((P.saved||0)+amt)*100)/100}else if(rv){P.rev=P.rev||[];P.rev.push([ds,w||'Revenue',amt])}else{const mine=state.split?Math.min(amt,state.mine):amt;P.exp.push([ds,w||state.nxc,state.nxc,amt,mine,Math.round((amt-mine)*100)/100,0])}state.nxw=''}render();return}
 const ff=e.target.closest('[data-fillfull]');if(ff){box(ff).querySelector('[data-rcvamt]').value=ff.dataset.fillfull;return}
 const rc=e.target.closest('[data-rcv]');if(rc){state.rcv=Number(rc.dataset.rcv);state.rcvIn=state.pot;state.rcvMode='amt';render();return}
 const xs=e.target.closest('[data-xsav]');if(xs){const P=cur(state.pot),r=P.sav.splice(Number(xs.dataset.xsav),1)[0];if(r&&r[3]){P.skip=P.skip||[];P.skip.push(r[3])}if(r)P.saved=Math.max(0,Math.round((P.saved-r[2])*100)/100);render();return}
 const ud=e.target.closest('[data-undo]');if(ud){const x=cur(state.pot).exp[Number(ud.dataset.undo)];if(x){const h=normH(x);const l=h.pop()||{a:0,w:0};x[7]=h;x[6]=Math.max(0,Math.round((x[6]-l.a)*100)/100);x[8]=Math.max(0,Math.round(((x[8]||0)-l.w)*100)/100)}render();return}
 if(e.target.closest('[data-rcvno]')){state.rcv=-1;state.rcvMode='amt';render();return}
 const rs=e.target.closest('[data-rcvsave]');if(rs){const x=cur(state.pot).exp[Number(rs.dataset.rcvsave)];const v=Number(box(rs).querySelector('[data-rcvamt]').value)||0;if(x&&v>0){const rem=Math.round((x[5]-x[6]-(x[8]||0))*100)/100,add=Math.min(rem,v);x[7]=normH(x);x[7].push({a:add,w:0});x[6]=Math.round((x[6]+add)*100)/100}state.rcv=-1;render();return}
 const st=e.target.closest('[data-settle]');if(st){const x=cur(state.pot).exp[Number(st.dataset.settle)];const v=Number(box(st).querySelector('[data-rcvamt]').value)||0;if(x){const rem=Math.round((x[5]-x[6]-(x[8]||0))*100)/100,add=Math.min(rem,Math.max(0,v)),w=Math.round((rem-add)*100)/100;x[7]=normH(x);x[7].push({a:add,w});x[6]=Math.round((x[6]+add)*100)/100;x[8]=Math.round(((x[8]||0)+w)*100)/100}state.rcv=-1;render();return}
 if(e.target.closest('[data-bk]')){state.bk=!state.bk;render();return}
 const dl=e.target.closest('[data-del]');if(dl){state.delCat=dl.dataset.del;render();return}
 if(e.target.closest('[data-delno]')){state.delCat='';render();return}
 const dy=e.target.closest('[data-delyes]');if(dy){const c=dy.dataset.delyes;allPots().forEach(P=>P.exp.forEach(x=>{if(x[2]===c)x[2]='Others'}));YCATS.splice(YCATS.indexOf(c),1);delete YCOL[c];state.delCat='';render();return}
 const cs=e.target.closest('[data-cs]');if(cs){const c=cs.dataset.cs,a=state.csort;state.csort=a.col===c?{col:c,dir:a.dir==='desc'?'asc':'desc',show:true}:{col:c,dir:'desc',show:true};render();return}
 if(e.target.closest('[data-opt]')){state.opt=!state.opt;render();return}
 const by=e.target.closest('[data-by]');if(by){state.by=by.dataset.by;state.vm=false;render();return}
 if(state.vm&&!e.target.closest('[data-menu]')){state.vm=false;render()}
 const tg=e.target.closest('[data-tg]');if(tg){const c=tg.dataset.tg;state.shut[c]=state.shut[c]!==true;render();return}
 const ac=e.target.closest('[data-allcat]');if(ac){YCATS.forEach(c=>state.shut[c]=ac.dataset.allcat==='shut');render();return}
 const yb=e.target.closest('[data-year]');if(yb){state.year=Number(yb.dataset.year);render();return}
 const m=e.target.closest('[data-mi]');if(m){state.mi=m.dataset.mi==='latest'?todayMi():Math.max(0,Math.min(maxMi(),state.mi+Number(m.dataset.mi)));render();return}
 const c=e.target.closest('[data-cat]');if(c){state.cat=c.dataset.cat;render();return}
 if(e.target.closest('[data-even]')){state.mine=Math.round(state.total/state.people*100)/100;render();return}
 if(e.target.closest('[data-retry]')){loadErr='';render();load();return}
 if(e.target.closest('[data-startempty]')){startEmpty();return}
 const lpa=e.target.closest('[data-lpadd]');if(lpa){const L=state.view==='loan'?curLoan():LOANS[state.lpi],v=Number(H.querySelector('[data-lpa]').value)||0;if(L&&v>0){const add=Math.min(v,loanLeft(L));if(add>0){L.pays=L.pays||[];L.pays.push([state.lpd||todayIso(),add]);L.paid=Math.round(((L.paid||0)+add)*100)/100}state.lpa='';if(state.view==='loan')state.lRecOpen=false}render();return}
 const lpu=e.target.closest('[data-lpundo]');if(lpu){const L=LOANS[Number(lpu.dataset.lpundo)];if(L&&L.pays&&L.pays.length){const p=L.pays.pop();if(p[2]){L.skip=L.skip||[];L.skip.push(p[2])}L.paid=Math.max(0,Math.round(((L.paid||0)-p[1])*100)/100)}render();return}
}
function onChange(e){
 if(billChange(e))return;
 if(e.target.matches('[data-gn]')){state.gdn=e.target.value;return}
 {const fm=[['[data-lmn]','lmn'],['[data-lmt]','lmt'],['[data-lmp]','lmp'],['[data-ln]','lfn'],['[data-lt]','lft'],['[data-lpd2]','lfp'],['[data-lr]','lfr']].find(x=>e.target.matches(x[0]));if(fm){state[fm[1]]=e.target.value;return}}
 if(e.target.matches('[data-gt]')){state.gdt=e.target.value;return}
 if(e.target.matches('[data-gs]')){state.gds=e.target.value;return}
 if(e.target.matches('[data-msel]')){state.mi=Number(e.target.value);render();return}
 if(e.target.matches('[data-nxd]')){state.nxd=e.target.value;return}
 if(e.target.matches('[data-nxw]')){state.nxw=e.target.value;return}
 if(e.target.matches('[data-nxc]')){state.nxc=e.target.value;return}
 if(e.target.matches('[data-df]')){state.dfrom=e.target.value;render();return}
 if(e.target.matches('[data-dt]')){state.dto=e.target.value;render();return}
 if(e.target.matches('[data-cc]')){YCOL[YCATS[e.target.dataset.cc]]=e.target.value;render();return}
 if(e.target.matches('[data-cn]')){const i=+e.target.dataset.cn,old=YCATS[i],n=cleanName(e.target.value);if(n&&n!==old&&!YCOL[n]){YCOL[n]=YCOL[old];delete YCOL[old];YCATS[i]=n;allPots().forEach(P=>P.exp.forEach(x=>{if(x[2]===old)x[2]=n}));if(state.cat===old)state.cat=n}render();return}
 if(e.target.matches('[data-split]')){state.split=e.target.checked;render();return}
 const f=e.target.dataset.f;if(f){const v=Number(e.target.value)||0;if(f==='owed')state.mine=Math.max(0,Math.round((state.total-v)*100)/100);else{state[f]=v;if(f==='people'||f==='total'){if(f==='people'||state.split)state.mine=Math.round(state.total/Math.max(1,state.people)*100)/100}}render()}
 if(e.target.matches('[data-impfile]')){importFile(e.target.files&&e.target.files[0]);return}
 if(e.target.matches('[data-lps]')){state.lpi=Number(e.target.value)||0;return}
 if(e.target.matches('[data-lpa]')){state.lpa=e.target.value;return}
}
document.addEventListener('click',()=>{if(hideArrow&&H&&H.isConnected){hideArrow=false;render()}});

// ---------- Billing (fees for the people you teach) ----------
// Saved inside the "plan" document as bills:[...]. One entry per person or family:
// {id,name,fee,by:'h'|'s',h:usual hours,mode:'m'|'n',n,day,s:[{d,h}],a:[{d,h,c}],paid:[{d,a,c,rev}],ov}
(function(){const st=document.createElement('style');st.textContent=`
.fin .bl-hdr{background:linear-gradient(135deg,var(--pink-l,#fde8f0),var(--gold-l,#fbf3dc));border-radius:14px;padding:12px;margin-bottom:10px}
.fin .bl-hdr b{font-size:24px}
.fin .bl-ticks{display:flex;flex-wrap:wrap;gap:5px;margin:9px 0 6px}
.fin .bl-t{width:24px;height:24px;border-radius:50%;border:1.5px solid var(--line,#f0d9e2);background:#fff;font-size:13px;display:inline-flex;align-items:center;justify-content:center;color:#fff}
.fin .bl-t.on{background:var(--pink);border-color:var(--pink)}
.fin .bl-t.goal{border-style:dashed;border-color:var(--gold)}
.fin .bl-t.ab{background:#eee;border-color:#d8ccd2;color:#8a7580;font-size:11px;font-weight:700}
.fin .bl-t.ab.ch{background:var(--gold-l,#fbf3dc);border-color:var(--gold);color:#8a6a1c}
.fin .bl-flag{background:var(--gold);color:#fff;border-radius:10px;padding:2px 9px;font-size:11px;font-weight:700;white-space:nowrap}
.fin .bl-chip{font-size:11px;border-radius:10px;padding:2px 8px;background:var(--pink-l,#fde8f0);color:var(--pink);white-space:nowrap}
.fin .card.bl-due{border-color:var(--gold);background:linear-gradient(135deg,#fff,var(--gold-l,#fbf3dc))}
.fin .bl-acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.fin .bl-mi{display:block;width:100%;text-align:left;border:0;background:#fff;padding:9px 12px;font-size:13px;cursor:pointer;color:#3a2a33}
.fin .bl-mi:hover{background:var(--pink-l,#fde8f0)}
.fin .bl-ov{position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(58,42,51,.4);display:flex;align-items:center;justify-content:center;padding:14px;z-index:1000}
.fin .bl-dlg{background:#fff;border-radius:16px;padding:16px;width:100%;max-width:340px;box-shadow:0 8px 30px rgba(0,0,0,.3)}
.fin .bl-dlg h3{margin:0 0 4px;font-size:16px}
.fin .bl-tab{width:100%;border-collapse:collapse;font-size:13px}
.fin .bl-tab td{padding:7px 4px;border-bottom:1px solid var(--line,#f0d9e2);vertical-align:middle}
.fin .bl-x{all:unset;cursor:pointer;color:#8a7580;font-size:15px;padding:2px 6px}
.fin .bl-sm{width:62px;padding:4px 6px;border:1px solid var(--line,#f0d9e2);border-radius:10px;font-size:13px;background:#fff;color:#3a2a33;box-sizing:border-box}
`+xcss('.fin .xw');document.head.appendChild(st)})();
const B={id:'',add:false,draft:null,pe:false,menu:false,edit:false,delAsk:false,dlg:null};
function bNewId(){return 'B'+Math.random().toString(36).slice(2,8)}
function bFix(b){return {id:b.id||bNewId(),name:b.name||'Person',fee:Number(b.fee)||0,by:b.by==='s'?'s':'h',h:Number(b.h)||1,mode:b.mode==='n'?'n':'m',n:Number(b.n)||4,day:Number(b.day)||25,s:(b.s||[]).map(x=>({d:x.d,h:Number(x.h)||0})),a:(b.a||[]).map(x=>({d:x.d,h:Number(x.h)||0,c:x.c?1:0})),paid:(b.paid||[]).map(x=>({d:x.d,a:Number(x.a)||0,c:Number(x.c)||0,rev:x.rev?1:0,it:Array.isArray(x.it)?x.it.map(y=>({d:y.d,h:Number(y.h)||0,t:y.t||'s',a:Number(y.a)||0})):null})),ov:b.ov==null||b.ov===''?null:Number(b.ov)}}
function curBill(){return BILLS.find(x=>x.id===B.id)}
function byS(b){return b.by==='s'}
function bHrs(b){return b.s.reduce((a,x)=>a+x.h,0)+b.a.filter(x=>x.c).reduce((a,x)=>a+x.h,0)}
function bCnt(b){return b.s.length+b.a.filter(x=>x.c).length}
function bCalc(b){return r2(byS(b)?b.fee*bCnt(b):b.fee*bHrs(b))}
function bOwe(b){return b.ov!=null?b.ov:bCalc(b)}
function bDue(b){if(!b.s.length)return false;if(b.mode==='n')return b.s.length>=b.n;const td=todayIso();return b.s.some(x=>x.d.slice(0,7)<td.slice(0,7))||Number(td.slice(8))>=b.day}
function bH(n){return (Math.round(n*100)/100)+' h'}
function bUnit(b){return money(b.fee)+(byS(b)?' per session':'/hour')}
function bOrd(n){const t=n%100;if(t>=11&&t<=13)return 'th';return {1:'st',2:'nd',3:'rd'}[n%10]||'th'}
function bRule(b){return b.mode==='n'?'Bills every '+b.n+' sessions':'Bills monthly on the '+b.day+bOrd(b.day)}
function bDateGet(a){const b=curBill();if(a==='bdlg')return B.dlg?B.dlg.d:'';if(a==='bxf')return B.dlg.x.from;if(a==='bxt')return B.dlg.x.to;const [k,i]=a.split(':');if(!b)return '';const L=k==='bsd'?b.s:k==='bad'?b.a:b.paid;return L[i]?L[i].d:''}
function bDateSet(a,v){const b=curBill();if(a==='bdlg'){if(B.dlg)B.dlg.d=v;return}if(a==='bxf'){B.dlg.x.from=v;return}if(a==='bxt'){B.dlg.x.to=v;return}const [k,i]=a.split(':');if(!b)return;const L=k==='bsd'?b.s:k==='bad'?b.a:b.paid;if(!L[i])return;L[i].d=v;if(k==='bsd')b.s.sort((x,y)=>x.d<y.d?-1:1);else if(k==='bad')b.a.sort((x,y)=>x.d<y.d?-1:1);else b.paid.sort((x,y)=>x.d<y.d?1:-1)}
function billCard(b,i){const dd=bDue(b),u=delUI('bill','b:'+i,b.name),goal=b.mode==='n'?b.n:0,tot=Math.max(b.s.length,goal);
 let t='';for(let j=0;j<tot;j++)t+=`<span class="bl-t ${j<b.s.length?'on':'goal'}">${j<b.s.length?'✓':''}</span>`;
 b.a.forEach(x=>{t+=`<span class="bl-t ab${x.c?' ch':''}" title="Absent ${dlong(x.d)}">A</span>`});
 const sub=(b.mode==='n'?b.s.length+' of '+b.n+' sessions':b.s.length+' session'+(b.s.length===1?'':'s')+' this month')+(byS(b)?'':' · '+bH(bHrs(b)))+(b.a.length?' · '+b.a.length+' absent':'');
 return `<div class="card${dd?' bl-due':''}" data-go="bill:${b.id}"><div class="row"><b>${escA(b.name)}</b><span>${dd?'<span class="bl-flag">Fees due</span> ':`<span class="bl-chip">${b.mode==='n'?'Every '+b.n:'Monthly'}</span> `}${u.chev}</span></div>
 <div class="sub">${bUnit(b)} · ${bRule(b)}</div>
 <div class="row" style="margin-top:6px"><span class="big">${money(bOwe(b))}</span><span class="sub">${sub}</span></div>
 <div class="bl-ticks">${t}</div>
 <div class="bl-acts"><button class="btn ghost" data-bdlg="s:${b.id}">+ Add session</button><button class="btn ghost" style="color:#8a7580;border-color:var(--line)" data-bdlg="a:${b.id}">+ Absence</button>${dd?`<button class="btn" style="background:var(--gold)" data-bpay="${b.id}">Mark as paid</button>`:''}</div>${u.ask}</div>`}
function billSection(){const dues=BILLS.filter(bDue),tot=dues.reduce((a,b)=>a+bOwe(b),0),all=BILLS.reduce((a,b)=>a+bOwe(b),0);
 const idx=BILLS.map((b,i)=>i).sort((x,y)=>(bDue(BILLS[y])-bDue(BILLS[x]))||BILLS[x].name.localeCompare(BILLS[y].name));
 const hdr=BILLS.length?`<div class="bl-hdr"><div class="sub">Fees due now</div><b>${money(tot)}</b> <span class="sub">from ${dues.length} ${dues.length===1?'person':'people'}</span><div class="sub" style="margin-top:4px">Still to collect in total: ${money(all)}</div></div>`:'';
 return sec('bill','Billing','Fees to collect',hdr+`<div class="grid">${idx.map(i=>billCard(BILLS[i],i)).join('')||'<div class="note">Nobody yet. Tap ⋮ then ＋ to add a person or family.</div>'}</div>`)}
function billForm(){const d=B.draft,h=d.by==='h';
 return `<div class="card" style="cursor:default"><b>New person or family</b>
 <div class="add">${lab('Name',`<input data-bf="name" value="${escA(d.name)}" placeholder="e.g. Tan family" style="${LI}">`)}</div>
 <div class="add">${lab('Charge by',`<div class="seg" style="margin:0"><button class="${h?'cur':''}" data-bdby="h">Per hour</button><button class="${h?'':'cur'}" data-bdby="s">Per session</button></div>`)}</div>
 <div class="add">${lab(h?'Fee per hour $':'Fee per session $',`<input data-bf="fee" type="number" value="${escA(d.fee)}" style="${LI}">`)}${h?lab('Usual hours per session',`<input data-bf="h" type="number" step="0.5" value="${escA(d.h)}" style="${LI}">`):''}</div>
 <div class="add">${lab('They pay',`<div class="seg" style="margin:0"><button class="${d.mode==='m'?'cur':''}" data-bdmode="m">Monthly</button><button class="${d.mode==='n'?'cur':''}" data-bdmode="n">After N sessions</button></div>`)}</div>
 <div class="add">${d.mode==='n'?lab('Fees due after how many sessions',`<input data-bf="n" type="number" value="${escA(d.n)}" style="${LI}">`):lab('Fees due on day of month',`<input data-bf="day" type="number" value="${escA(d.day)}" style="${LI}">`)}</div>
 <div class="add"><button class="btn" data-bsave style="flex:1">Add</button><button class="btn ghost" data-bcancel style="flex:1">Cancel</button></div></div>`}
function billPage(){const b=curBill(),back='<button class="back" data-go="home">‹ Finance summary</button>';
 if(!b)return back+'<div class="note">That person is gone.</div>';
 const E=B.pe,dd=bDue(b),owe=bOwe(b),ph=byS(b)?'':'';
 const menu=B.menu?`<div style="position:absolute;right:0;top:30px;z-index:5;background:#fff;border:1px solid var(--pink);border-radius:12px;box-shadow:0 4px 14px rgba(0,0,0,.15);min-width:200px;overflow:hidden"><button class="bl-mi" data-bedit="1">Edit fee and billing rule</button><button class="bl-mi" data-bxp="${b.id}">Export this person…</button><button class="bl-mi" data-bdelp="1">Delete person</button></div>`:'';
 const del=B.delAsk?`<div class="split" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px"><span style="flex:1;min-width:150px">Delete <b>${escA(b.name)}</b> and all their sessions and payments?</span><button data-bdelyes style="border:0;background:var(--pink);color:#fff;border-radius:10px;padding:7px 12px;cursor:pointer">Delete</button><button data-bdelno style="border:1px solid var(--pink);background:#fff;color:var(--pink);border-radius:10px;padding:7px 12px;cursor:pointer">Keep</button></div>`:'';
 const h=byS(b);
 const ed=B.edit?`<div class="card" style="cursor:default"><b>Edit</b>
 <div class="add">${lab('Name',`<input data-be="f||name" value="${escA(b.name)}" style="${LI}">`)}</div>
 <div class="add">${lab('Charge by',`<div class="seg" style="margin:0"><button class="${h?'':'cur'}" data-bby2="h">Per hour</button><button class="${h?'cur':''}" data-bby2="s">Per session</button></div>`)}</div>
 <div class="add">${lab(h?'Fee per session $':'Fee per hour $',`<input data-be="f||fee" type="number" value="${b.fee}" style="${LI}">`)}${h?'':lab('Usual hours per session',`<input data-be="f||h" type="number" step="0.5" value="${b.h}" style="${LI}">`)}</div>
 <div class="add">${lab('They pay',`<div class="seg" style="margin:0"><button class="${b.mode==='m'?'cur':''}" data-bmode2="m">Monthly</button><button class="${b.mode==='n'?'cur':''}" data-bmode2="n">After N sessions</button></div>`)}</div>
 <div class="add">${b.mode==='n'?lab('Fees due after how many sessions',`<input data-be="f||n" type="number" value="${b.n}" style="${LI}">`):lab('Fees due on day of month',`<input data-be="f||day" type="number" value="${b.day}" style="${LI}">`)}</div>
 <div class="add"><button class="btn" data-beditdone style="flex:1">Done</button></div></div>`:'';
 const rows=b.s.map((x,i)=>({x,i})).reverse().map(({x,i})=>`<tr><td>${E?dateField('bsd:'+i,x.d,LI):dlong(x.d)}</td><td>${h?`<span class="sub">${money(b.fee)}</span>`:(E?`<input class="bl-sm" type="number" step="0.5" value="${x.h}" data-be="s|${i}|h"> h `:bH(x.h)+' ')+`<span class="sub">${money(b.fee*x.h)}</span>`}</td><td style="text-align:right">${E?`<button class="bl-x" data-brm="s|${i}" aria-label="Remove">✕</button>`:''}</td></tr>`).join('')||'<tr><td colspan="3" class="sub">No sessions yet</td></tr>';
 const arows=b.a.map((x,i)=>`<tr><td>${E?dateField('bad:'+i,x.d,LI):dlong(x.d)}</td><td>${h?'':(E?`<input class="bl-sm" type="number" step="0.5" value="${x.h}" data-be="a|${i}|h"> h `:bH(x.h)+' ')}<span class="bl-chip" style="${E?'cursor:pointer;':''}${x.c?'background:var(--gold-l,#fbf3dc);color:#8a6a1c':''}" ${E?`data-bchg="${i}"`:''}>${x.c?'Charged':'Not charged'}</span></td><td style="text-align:right">${E?`<button class="bl-x" data-brm="a|${i}" aria-label="Remove">✕</button>`:''}</td></tr>`).join('');
 const pays=b.paid.map((x,i)=>`<tr><td>${E?dateField('bpd:'+i,x.d,LI):dlong(x.d)}</td><td class="sub">${x.c} session${x.c===1?'':'s'}${x.rev?' · <span style="color:#3f9d78">in revenue ✓</span>':` · <button data-brev="${i}" style="all:unset;cursor:pointer;color:var(--pink);text-decoration:underline">add to revenue</button>`}</td><td style="text-align:right">${E?`<input class="bl-sm" style="width:78px;text-align:right" type="number" value="${x.a}" data-be="p|${i}|a"><button class="bl-x" data-brm="p|${i}" aria-label="Remove">✕</button>`:`<b style="color:#3f9d78">${money(x.a)}</b>`}</td></tr>`).join('')||'<tr><td colspan="3" class="sub">No payments yet</td></tr>';
 return `${back}
 <h2>${escA(b.name)}<span style="position:relative;white-space:nowrap"><button data-bpe="1" title="Edit sessions, dates and amounts" style="all:unset;cursor:pointer;color:var(--pink);font-size:${E?'14':'18'}px;padding:0 6px">${E?'✓ Done':'✎'}</button><button data-bmenu="1" aria-label="More options" style="all:unset;cursor:pointer;color:#8a7580;font-size:18px;padding:0 4px">⋮</button>${menu}</span></h2>
 ${del}
 <div class="bl-hdr"><div class="row"><span class="sub">${bRule(b)} · ${bUnit(b)}</span>${dd?'<span class="bl-flag">Fees due</span>':''}</div>
 <div class="sub" style="margin-top:4px">${E?'Amount to bill $, change it for a discount or extra':'Amount to bill'}</div>
 <div class="row"><span>${E?`<input class="bl-sm" style="width:110px;font-size:18px;font-weight:700" type="number" value="${owe}" data-be="o||ov">${b.ov!=null?` <button data-bovr="1" style="all:unset;cursor:pointer;color:var(--pink);font-size:12px">Reset to ${money(bCalc(b))}</button>`:''}`:`<b>${money(owe)}</b>${b.ov!=null?' <span class="bl-chip">adjusted</span>':''}`}</span><span class="sub">${b.s.length} session${b.s.length===1?'':'s'} taught${h?'':' · '+bH(bHrs(b))}${b.a.length?', '+b.a.length+' absent':''}</span></div>
 <div class="bl-acts"><button class="btn ghost" data-bdlg="s:${b.id}">+ Add session</button><button class="btn ghost" style="color:#8a7580;border-color:var(--line)" data-bdlg="a:${b.id}">+ Absence</button>${b.s.length||b.ov!=null?`<button class="btn" style="background:var(--gold)" data-bpay="${b.id}">Mark as paid ${money(owe)}</button>`:''}</div></div>
 ${ed}
 <div class="finGrid"><div><h2 style="font-size:15px">Sessions to bill</h2><table class="bl-tab">${rows}</table>
 ${b.a.length?`<h2 style="font-size:15px">Absences</h2><table class="bl-tab">${arows}</table>${E?'<div class="sub">Tap "Not charged" to charge anyway, for example for a last-minute cancel.</div>':''}`:''}</div>
 <div><h2 style="font-size:15px">Payments received</h2><table class="bl-tab">${pays}</table></div></div>
 ${E?'<div class="note">Change a date, hours or amount in any row. The ✕ removes it.</div>':''}`}
// ---- Billing export: Basic list ("Sessions billed") or Invoice, as text / PDF / image / Excel (CSV) ----
function xcss(s){return `${s} .xb{border:1px solid #f0d9e2;border-radius:12px;padding:12px;margin-bottom:12px;background:#fff;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#3a2a33}
${s} .xh{display:flex;justify-content:space-between;align-items:baseline;gap:8px}${s} .xh b{font-size:17px;color:#e0508a}
${s} .xh span,${s} .xs{font-size:12px;color:#8a7580}${s} table{width:100%;border-collapse:collapse;font-size:13px;margin-top:6px}
${s} td{padding:5px 2px;border-bottom:1px solid #f0d9e2}${s} td.n{text-align:right;white-space:nowrap}${s} tr.pd{color:#8a7580}${s} tr.tt td{font-weight:700}`}
function xInP(X,d){const t=todayIso().slice(0,7);if(X.per==='all')return true;if(X.per==='this')return d.slice(0,7)===t;
 if(X.per==='last'){const [y,m]=t.split('-').map(Number),p=new Date(y,m-2,1);return d.slice(0,7)===p.getFullYear()+'-'+String(p.getMonth()+1).padStart(2,'0')}
 return (!X.from||d>=X.from)&&(!X.to||d<=X.to)}
function xPerLabel(X){if(X.per==='this')return MNAME(todayMi());if(X.per==='last')return MNAME(todayMi()-1);if(X.per==='all')return 'All time';return (X.from?dlong(X.from):'the start')+' to '+(X.to?dlong(X.to):'today')}
const X_W={s:'Session',c:'Absence (charged)',j:'Adjustment'};
function xRows(X){const out=[];
 BILLS.filter(b=>!X.scope||b.id===X.scope).forEach(b=>{const cost=h=>byS(b)?b.fee:r2(b.fee*h);
  b.paid.forEach(pd=>{if(pd.it&&pd.it.length){pd.it.forEach(x=>{if(xInP(X,x.d))out.push({b,d:x.d,w:X_W[x.t]||'Session',h:x.t==='j'?0:x.h,a:x.a,st:'Paid '+fmt(pd.d),paid:1})})}
   else if(xInP(X,pd.d))out.push({b,d:pd.d,w:'Payment (sessions not listed)',h:0,a:pd.a,st:'Paid '+fmt(pd.d),paid:1})});
  b.s.forEach(x=>{if(xInP(X,x.d))out.push({b,d:x.d,w:'Session',h:x.h,a:cost(x.h),st:'Not paid yet',paid:0})});
  b.a.forEach(x=>{if(xInP(X,x.d))out.push({b,d:x.d,w:x.c?'Absence (charged)':'Absence (not charged)',h:x.h,a:x.c?cost(x.h):0,st:x.c?'Not paid yet':'Not charged',paid:0,nc:!x.c})});
  if(b.ov!=null&&r2(b.ov-bCalc(b))!==0&&xInP(X,todayIso()))out.push({b,d:todayIso(),w:'Adjustment',h:0,a:r2(b.ov-bCalc(b)),st:'Not paid yet',paid:0})});
 return out.sort((p,q)=>p.b.name.localeCompare(q.b.name)||(p.d<q.d?-1:p.d>q.d?1:0))}
function xModel(X){const R=xRows(X),ids=[...new Set(R.map(r=>r.b.id))];
 return {X,R,multi:ids.length>1,blocks:ids.map(id=>{const all=R.filter(r=>r.b.id===id),rs=all.filter(r=>!r.nc),tot=r2(rs.reduce((a,r)=>a+r.a,0)),pd=r2(rs.filter(r=>r.paid).reduce((a,r)=>a+r.a,0));return {b:all[0].b,rs,tot,paid:pd,due:r2(tot-pd)}})}}
function xLines(M){const X=M.X,inv=X.fmt==='inv';
 return M.blocks.map(k=>{const b=k.b,L=[{k:'h',a:inv?'Invoice':'Sessions billed',b:xPerLabel(X)}];
  if(inv||M.multi)L.push({k:'s',a:(inv?'For: ':'')+b.name+(inv?' · '+bUnit(b):'')});
  k.rs.forEach(r=>L.push({k:'r',a:fmt(r.d),b:r.w+(byS(b)||!r.h?'':' · '+bH(r.h)),c:money(r.a)+(r.paid&&!inv?' ✓':''),p:r.paid}));
  if(inv)L.push({k:'t',a:'Total',c:money(k.tot)},{k:'n',a:'Already paid',c:money(k.paid)},{k:'t',a:'Amount due',c:money(k.due)});
  else L.push({k:'t',a:'To pay',c:money(k.due)});
  return L})}
function xText(M){const bl=xLines(M);if(!bl.length)return 'Nothing in this period';
 return bl.map(L=>L.map(l=>l.k==='h'?l.a+' - '+l.b:l.k==='s'?l.a:l.k==='r'?l.a+' · '+l.b.replace(/^Session( · )?/,'')+(l.b.replace(/^Session( · )?/,'')?' · ':'')+l.c:l.a+': '+l.c).join('\n')).join('\n\n')}
function xBody(M){const bl=xLines(M);
 return bl.map(L=>`<div class="xb">${L.map(l=>l.k==='h'?`<div class="xh"><b>${escA(l.a)}</b><span>${escA(l.b)}</span></div>`:l.k==='s'?`<div class="xs">${escA(l.a)}</div>`:'').join('')}<table>${L.filter(l=>l.k!=='h'&&l.k!=='s').map(l=>l.k==='r'?`<tr class="${l.p?'pd':''}"><td>${l.a}</td><td>${escA(l.b)}</td><td class="n">${l.c}</td></tr>`:`<tr class="${l.k==='t'?'tt':''}"><td colspan="2">${escA(l.a)}</td><td class="n">${l.c}</td></tr>`).join('')}</table></div>`).join('')||'<div class="xs">Nothing in this period</div>'}
function xCsv(M){const q=v=>'"'+String(v).replace(/"/g,'""')+'"';
 return '\ufeff'+[['Person','Date','What','Hours','Amount','Status'],...M.R.map(r=>[r.b.name,fmt(r.d),r.w,byS(r.b)||!r.h?'':r.h,r.a,r.st])].map(r=>r.map(q).join(',')).join('\r\n')}
function xCanvas(M){const bl=xLines(M),W=640,P=28,RH=28,F='system-ui,-apple-system,Segoe UI,Roboto,sans-serif';let Hh=P*2;bl.forEach(L=>{Hh+=L.length*RH+24});if(!bl.length)Hh+=RH;
 const sc=2,c=document.createElement('canvas');c.width=W*sc;c.height=Hh*sc;const g=c.getContext('2d');g.scale(sc,sc);g.fillStyle='#fff';g.fillRect(0,0,W,Hh);let y=P;
 if(!bl.length){g.fillStyle='#8a7580';g.font='15px '+F;g.fillText('Nothing in this period',P,y+19)}
 bl.forEach(L=>{L.forEach(l=>{const base=y+19;g.textAlign='left';
  if(l.k==='h'){g.fillStyle='#e0508a';g.font='bold 19px '+F;g.fillText(l.a,P,base);g.fillStyle='#8a7580';g.font='14px '+F;g.textAlign='right';g.fillText(l.b,W-P,base)}
  else if(l.k==='s'){g.fillStyle='#8a7580';g.font='14px '+F;g.fillText(l.a,P,base)}
  else{g.strokeStyle='#f0d9e2';g.beginPath();g.moveTo(P,y+RH-3);g.lineTo(W-P,y+RH-3);g.stroke();g.fillStyle=l.p?'#8a7580':'#3a2a33';g.font=(l.k==='t'?'bold ':'')+'15px '+F;
   if(l.k==='r'){g.fillText(l.a,P,base);g.fillText(l.b,P+110,base)}else g.fillText(l.a,P,base);g.textAlign='right';g.fillText(l.c,W-P,base)}
  y+=RH});y+=24});return c}
function xPrint(M){const f=document.createElement('iframe');f.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0';document.body.appendChild(f);
 const d=f.contentWindow.document;d.open();d.write('<!doctype html><html><head><meta charset="utf-8"><title>Billing</title><style>body{margin:0;padding:24px}'+xcss('.xw')+'</style></head><body class="xw">'+xBody(M)+'</body></html>');d.close();
 setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(e){}setTimeout(()=>f.remove(),60000)},300)}
function bDownload(name,blob){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)}
function bCopy(t){const fb=()=>{const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.appendChild(a);a.select();let ok=false;try{ok=document.execCommand('copy')}catch(e){}a.remove();return ok};
 if(navigator.clipboard&&navigator.clipboard.writeText)return navigator.clipboard.writeText(t).then(()=>true,()=>fb());return Promise.resolve(fb())}
function xDlg(d){const X=d.x,sel=(f,v,o)=>`<select data-bxf="${f}" style="${LI}">${o.map(([a,b])=>`<option value="${escA(a)}" ${a===v?'selected':''}>${escA(b)}</option>`).join('')}</select>`;
 if(!X.shown)return `<div class="bl-dlg"><h3>Export Billing</h3><div class="sub">Choose what to export.</div>
 <div class="add">${lab('Who',sel('scope',X.scope,[['','Everyone'],...BILLS.map(b=>[b.id,b.name])]))}</div>
 <div class="add">${lab('Period',sel('per',X.per,[['this','This month ('+MNAME(todayMi())+')'],['last','Last month ('+MNAME(todayMi()-1)+')'],['all','All time'],['pick','Pick dates…']]))}</div>
 ${X.per==='pick'?`<div class="add">${lab('From',dateField('bxf',X.from,LI))}${lab('To',dateField('bxt',X.to,LI))}</div>`:''}
 <div class="add">${lab('Layout',`<div class="seg" style="margin:0"><button class="${X.fmt==='sb'?'cur':''}" data-bxfmt="sb">Basic list</button><button class="${X.fmt==='inv'?'cur':''}" data-bxfmt="inv">Invoice</button></div>`)}</div>
 <div class="add">${lab('Export as',sel('out',X.out,[['copy','Copy as text'],['pdf','PDF / print'],['img','Image'],['csv','Excel (CSV)']]))}</div>
 <div class="add"><button class="btn" data-bxgo style="flex:1">Preview export</button><button class="btn ghost" data-bdx style="flex:1">Cancel</button></div></div>`;
 const M=xModel(X),OB={copy:'Copy as text',pdf:'🖨 Print / save as PDF',img:'Save as image',csv:'⬇ Download Excel (CSV)'}[X.out];
 const body=X.out==='csv'?`<div class="sub">The spreadsheet will have ${M.R.length} row${M.R.length===1?'':'s'}: person, date, what, hours, amount, status.</div><div style="max-height:280px;overflow:auto;margin:6px 0"><table class="bl-tab" style="font-size:12px"><tr><td><b>Person</b></td><td><b>Date</b></td><td><b>What</b></td><td><b>Hours</b></td><td style="text-align:right"><b>Amount</b></td><td><b>Status</b></td></tr>${M.R.map(r=>`<tr><td>${escA(r.b.name)}</td><td>${fmt(r.d)}</td><td>${escA(r.w)}</td><td>${byS(r.b)||!r.h?'':r.h}</td><td style="text-align:right">${money(r.a)}</td><td>${escA(r.st)}</td></tr>`).join('')||'<tr><td colspan="6" class="sub">Nothing in this period</td></tr>'}</table></div>`
  :`<div class="xw" style="max-height:300px;overflow:auto;margin:6px 0">${xBody(M)}</div>`;
 return `<div class="bl-dlg" style="max-width:440px"><h3>Export preview</h3>${body}${d.msg?`<div class="note">${escA(d.msg)}</div>`:''}
 <div class="add"><button class="btn" data-bxact style="flex:1 1 100%">${OB}</button><button class="btn ghost" data-bxback style="flex:1">‹ Back</button><button class="btn ghost" data-bdx style="flex:1">Close</button></div></div>`}
function billDlg(){const d=B.dlg;if(!d)return '';if(d.t==='x')return `<div class="bl-ov">${xDlg(d)}</div>`;const b=BILLS.find(x=>x.id===d.id);if(!b){B.dlg=null;return ''}let inner;
 if(d.t==='r')inner=`<h3>Payment recorded ✓</h3><div class="sub">Add this to Revenue (money in) on your Finance month page?</div>
 <div class="add">${lab('Date',dateField('bdlg',d.d,LI))}</div><div class="add">${lab('Where from',`<input data-bdw value="${escA(d.w)}" style="${LI}">`)}</div><div class="add">${lab('Amount $',`<input data-bda type="number" value="${d.a}" style="${LI}">`)}</div>
 <div class="add"><button class="btn" data-brvok style="flex:1">✓ Add to revenue</button><button class="btn ghost" data-bdx style="flex:1">Not now</button></div>`;
 else{const ab=d.t==='a';inner=`<h3>${ab?'Add absence':'Add session'} · ${escA(b.name)}</h3><div class="sub">Pick the date${!byS(b)?' and hours':''}, then tap Add.</div>
 <div class="add">${lab('Date',dateField('bdlg',d.d,LI))}</div>${byS(b)?'':`<div class="add">${lab('Hours',`<input data-bdh type="number" step="0.5" value="${d.h}" style="${LI}">`)}</div>`}
 <div class="add"><button class="btn" data-bdok style="flex:1">✓ Add</button><button class="btn ghost" data-bdx style="flex:1">Cancel</button></div>`}
 return `<div class="bl-ov"><div class="bl-dlg">${inner}</div></div>`}
function billClick(e){const T=e.target;let x;
 if(T.closest('[data-sdelask],[data-sdelyes],[data-sdelno]'))return false;
 if(x=T.closest('[data-bdlg]')){const [t,id]=x.dataset.bdlg.split(':'),b=BILLS.find(z=>z.id===id);if(b){B.dlg={t,id,d:todayIso(),h:b.h};state.dp.attr=''}render();return true}
 if(x=T.closest('[data-bpay]')){const b=BILLS.find(z=>z.id===x.dataset.bpay);if(b){const amt=bOwe(b),cs=h=>byS(b)?b.fee:r2(b.fee*h),it=[...b.s.map(z=>({d:z.d,h:z.h,t:'s',a:cs(z.h)})),...b.a.filter(z=>z.c).map(z=>({d:z.d,h:z.h,t:'c',a:cs(z.h)}))],adj=r2(amt-r2(it.reduce((q,z)=>q+z.a,0)));if(adj!==0)it.push({d:todayIso(),h:0,t:'j',a:adj});const pay={d:todayIso(),a:amt,c:bCnt(b),rev:0,it};b.paid.unshift(pay);b.s=[];b.a=[];b.ov=null;B.dlg={t:'r',id:b.id,d:todayIso(),a:amt,w:'Billing: '+b.name,pay}}render();return true}
 if(x=T.closest('[data-brev]')){const b=curBill(),p=b&&b.paid[Number(x.dataset.brev)];if(p)B.dlg={t:'r',id:b.id,d:p.d,a:p.a,w:'Billing: '+b.name,pay:p};render();return true}
 if(x=T.closest('[data-bxp]')){B.menu=false;state.sMenu='';state.dp.attr='';B.dlg={t:'x',x:{scope:x.dataset.bxp||'',per:'this',fmt:'sb',out:'copy',from:'',to:'',shown:0},msg:''};render();return true}
 if(x=T.closest('[data-bxfmt]')){B.dlg.x.fmt=x.dataset.bxfmt;B.dlg.x.out=x.dataset.bxfmt==='inv'?'pdf':'copy';render();return true}
 if(T.closest('[data-bxgo]')){B.dlg.x.shown=1;B.dlg.msg='';state.dp.attr='';render();return true}
 if(T.closest('[data-bxback]')){B.dlg.x.shown=0;B.dlg.msg='';render();return true}
 if(T.closest('[data-bxact]')){const d=B.dlg,M=xModel(d.x),o=d.x.out,st=todayIso();
  if(o==='copy'){bCopy(xText(M)).then(ok=>{d.msg=ok?'Copied. Paste it into your message.':'Could not copy here. Try the PDF or image option instead.';render()})}
  else if(o==='pdf'){xPrint(M);d.msg='In the print window, choose Save as PDF or your printer.';render()}
  else if(o==='img'){xCanvas(M).toBlob(bl=>{if(bl){bDownload('billing-'+st+'.png',bl);d.msg='Image saved to your downloads.'}else d.msg='Could not make the image.';render()})}
  else{bDownload('billing-'+st+'.csv',new Blob([xCsv(M)],{type:'text/csv;charset=utf-8'}));d.msg='Spreadsheet downloaded.';render()}
  return true}
 if(T.closest('[data-bdx]')){B.dlg=null;state.dp.attr='';render();return true}
 if(T.closest('[data-bdok]')){const d=B.dlg,b=d&&BILLS.find(z=>z.id===d.id);if(b){const he=H.querySelector('[data-bdh]'),hh=he?(Number(he.value)||0):b.h;if(d.t==='a'){b.a.push({d:d.d,h:hh,c:0});b.a.sort((p,q)=>p.d<q.d?-1:1)}else{b.s.push({d:d.d,h:hh});b.s.sort((p,q)=>p.d<q.d?-1:1)}}B.dlg=null;state.dp.attr='';render();return true}
 if(T.closest('[data-brvok]')){const d=B.dlg;if(d){const amt=Number(H.querySelector('[data-bda]').value)||0,w=cleanName(H.querySelector('[data-bdw]').value)||'Billing';if(amt>0){const [y,m]=d.d.split('-').map(Number),mi=Math.max(0,miOf(y,m-1)),M=MONTHS[mi]||(MONTHS[mi]=blankMonth(mi));M.rev=M.rev||[];M.rev.push([d.d,w,amt]);if(d.pay)d.pay.rev=1}}B.dlg=null;state.dp.attr='';render();return true}
 if(T.closest('[data-bpe]')){B.pe=!B.pe;B.menu=false;state.dp.attr='';render();return true}
 if(T.closest('[data-bmenu]')){B.menu=!B.menu;render();return true}
 if(T.closest('[data-bedit]')){B.edit=true;B.menu=false;render();return true}
 if(T.closest('[data-beditdone]')){B.edit=false;render();return true}
 if(T.closest('[data-bdelp]')){B.delAsk=true;B.menu=false;render();return true}
 if(T.closest('[data-bdelno]')){B.delAsk=false;render();return true}
 if(T.closest('[data-bdelyes]')){const i=BILLS.findIndex(z=>z.id===B.id);if(i>=0)BILLS.splice(i,1);B.delAsk=false;B.pe=false;state.view='home';render();return true}
 if(x=T.closest('[data-brm]')){const b=curBill(),[k,i]=x.dataset.brm.split('|');if(b){(k==='s'?b.s:k==='a'?b.a:b.paid).splice(Number(i),1)}render();return true}
 if(x=T.closest('[data-bchg]')){const b=curBill(),a=b&&b.a[Number(x.dataset.bchg)];if(a)a.c=a.c?0:1;render();return true}
 if(T.closest('[data-bovr]')){const b=curBill();if(b)b.ov=null;render();return true}
 if(x=T.closest('[data-bby2]')){const b=curBill();if(b)b.by=x.dataset.bby2;render();return true}
 if(x=T.closest('[data-bmode2]')){const b=curBill();if(b)b.mode=x.dataset.bmode2;render();return true}
 if(x=T.closest('[data-bdby]')){B.draft.by=x.dataset.bdby;render();return true}
 if(x=T.closest('[data-bdmode]')){B.draft.mode=x.dataset.bdmode;render();return true}
 if(T.closest('[data-bcancel]')){B.add=false;render();return true}
 if(T.closest('[data-bsave]')){H.querySelectorAll('[data-bf]').forEach(i=>{B.draft[i.dataset.bf]=i.value});const d=B.draft,n=cleanName(d.name);if(!n){return true}BILLS.push(bFix({name:n,fee:d.fee,by:d.by,h:d.h,mode:d.mode,n:d.n,day:d.day}));B.add=false;render();return true}
 if(x=T.closest('[data-dpf]')){const a=x.dataset.dpf;if(a[0]==='b'){if(state.dp.attr===a)state.dp.attr='';else state.dp={attr:a,m:(bDateGet(a)||todayIso()).slice(0,7)};render();return true}}
 if(x=T.closest('[data-dpday]')){const a=state.dp.attr;if(a&&a[0]==='b'){bDateSet(a,x.dataset.dpday);state.dp.attr='';render();return true}}
 if(x=T.closest('[data-go]')){const v=x.dataset.go;if(v.indexOf('bill:')===0){B.id=v.slice(5);B.pe=false;B.menu=false;B.edit=false;B.delAsk=false;B.dlg=null;state.view='bill';render();return true}}
 return false}
function billChange(e){const t=e.target;let m;
 if(t.matches('[data-bxf]')){B.dlg.x[t.dataset.bxf]=t.value;render();return true}
 if(t.matches('[data-bf]')){B.draft[t.dataset.bf]=t.value;return true}
 if(t.matches('[data-bdh]')){if(B.dlg)B.dlg.h=Number(t.value)||0;return true}
 if(t.matches('[data-bdw]')){if(B.dlg)B.dlg.w=t.value;return true}
 if(t.matches('[data-bda]')){if(B.dlg)B.dlg.a=Number(t.value)||0;return true}
 if(t.matches('[data-be]')){const b=curBill();if(!b)return true;const [k,i,f]=t.dataset.be.split('|'),v=t.value;
  if(k==='s'){b.s[Number(i)].h=Math.max(0,Number(v)||0)}else if(k==='a'){b.a[Number(i)].h=Math.max(0,Number(v)||0)}else if(k==='p'){b.paid[Number(i)].a=Math.max(0,Number(v)||0)}else if(k==='o'){b.ov=v===''?null:Math.max(0,Number(v)||0)}
  else if(k==='f'){if(f==='name')b.name=cleanName(v)||b.name;else if(f==='fee')b.fee=Math.max(0,Number(v)||0);else if(f==='h')b.h=Math.max(0.5,Number(v)||1);else if(f==='n')b.n=Math.max(1,Math.round(Number(v))||4);else if(f==='day')b.day=Math.min(31,Math.max(1,Math.round(Number(v))||25))}
  render();return true}
 return false}

// ---------- Loading and saving ----------
function sortPots(o){const ids=Object.keys(o).sort((a,b)=>((o[a].ts||0)-(o[b].ts||0))||(a<b?-1:1));const r={};ids.forEach(k=>r[k]=o[k]);return r}
function emptyM(M){return !(M.exp&&M.exp.length)&&!(M.rev&&M.rev.length)&&!M.budget&&M.calc!==false}
function docsNow(){
 const d={};
 d.plan=JSON.stringify({v:1,cats:YCATS.map(c=>[c,YCOL[c]]),plans:PLANS,loans:LOANS,bills:BILLS});
 Object.keys(POTS).forEach(id=>{d['p_'+id]=JSON.stringify(POTS[id])});
 Object.keys(MONTHS).forEach(mi=>{const M=MONTHS[mi];if(!emptyM(M))d['m_'+mkey(Number(mi))]=JSON.stringify(M)});
 return d}
function persist(){if(!loaded||needsSetup)return;clearTimeout(saveT);saveT=setTimeout(flush,1500)}
async function flush(){
 if(!loaded||needsSetup||!colFn)return;
 clearTimeout(saveT);
 if(saving){again=true;return}
 saving=true;
 try{
  const col=colFn(),now=docsNow(),ops=[];
  Object.keys(now).forEach(k=>{if(lastJ[k]!==now[k])ops.push(col.doc(k).set({value:now[k],updatedAt:Date.now()}).then(()=>{lastJ[k]=now[k]}))});
  Object.keys(lastJ).forEach(k=>{if(!(k in now)&&lastJ[k]!==null)ops.push(col.doc(k).delete().then(()=>{delete lastJ[k]}))});
  await Promise.all(ops);
  if(saveErr){saveErr='';render()}
 }catch(err){saveErr='Could not save your finance changes yet. They stay on this screen and it will try again.';render();clearTimeout(saveT);saveT=setTimeout(flush,15000)}
 saving=false;
 if(again){again=false;persist()}}
function applyData(o){
 setCats(o.cats);
 PLANS=(o.plans&&o.plans.length?o.plans:[{from:0,inc:[],fix:[],sub:[],sav:[],ln:[],lp:[]}]).map(p=>({from:Number(p.from)||0,inc:p.inc||[],fix:p.fix||[],sub:p.sub||[],sav:p.sav||[],ln:p.ln||[],lp:p.lp||[]}));
 if(!PLANS.some(p=>p.from===0))PLANS.unshift({from:0,inc:[],fix:[],sub:[],sav:[],ln:[],lp:[]});
 LOANS=(o.loans||[]).map(L=>L.id?L:Object.assign(L,{id:'L'+Math.random().toString(36).slice(2,8)}));
 BILLS=(o.bills||[]).map(bFix)}
async function load(){
 if(loaded||loading||!colFn)return;
 loading=true;loadErr='';render();
 try{
  const snap=await colFn().get();
  let hasPlan=false;const pots={},months={};
  snap.docs.forEach(d=>{
   let v;try{v=JSON.parse((d.data()||{}).value)}catch(e){return}
   lastJ[d.id]=(d.data()||{}).value;
   if(d.id==='plan'){hasPlan=true;applyData(v)}
   else if(d.id.indexOf('p_')===0)pots[d.id.slice(2)]=v;
   else if(d.id.indexOf('m_')===0){const [y,m]=d.id.slice(2).split('-').map(Number);const mi=miOf(y,m-1);v.mi=mi;months[mi]=v}});
  POTS=sortPots(pots);MONTHS=months;
  needsSetup=!hasPlan&&!Object.keys(pots).length&&!Object.keys(months).length;
  loaded=true;
 }catch(err){loadErr='Could not load your finance data. Check your connection and try again.'}
 loading=false;render();if(onLoadCb)try{onLoadCb()}catch(e){}}
// When you come back to the app (for example on your phone after typing on the PC), look for newer data.
// Only if nothing here is waiting to be saved; re-reads at most once a minute.
let lastRef=0;
async function refresh(){
 if(!loaded||loading||saving||needsSetup||!colFn||!H||!H.isConnected||Date.now()-lastRef<60000)return;
 lastRef=Date.now();
 const pend=()=>{const n=docsNow();return Object.keys(n).some(k=>lastJ[k]!==n[k])||Object.keys(lastJ).some(k=>!(k in n)&&lastJ[k]!==null)};
 if(pend())return;
 try{
  const snap=await colFn().get();
  const changed=snap.docs.some(d=>lastJ[d.id]!==(d.data()||{}).value)||snap.docs.length!==Object.keys(lastJ).length;
  if(!changed||pend()||saving)return;
  loaded=false;Object.keys(lastJ).forEach(k=>delete lastJ[k]);
  await load();
 }catch(e){}}
function startEmpty(){setCats();PLANS=[{from:0,inc:[],fix:[],sub:[],sav:[],ln:[],lp:[]}];POTS={};MONTHS={};LOANS=[];BILLS=[];needsSetup=false;state.mi=todayMi();render();flush()}
function importFile(f){
 if(!f)return;
 const rd=new FileReader();
 rd.onload=()=>{try{
  const o=JSON.parse(rd.result);
  if(!o||typeof o!=='object'||!Array.isArray(o.plans))throw new Error('bad');
  applyData(o);
  const pots={};Object.keys(o.pots||{}).forEach((id,i)=>{const P=o.pots[id];P.ts=P.ts||(Date.now()+i);P.exp=P.exp||[];pots[id]=P});
  POTS=sortPots(pots);MONTHS={};
  Object.keys(o.months||{}).forEach(k=>{const M=o.months[k],mi=Number(k);M.mi=mi;M.name=MNAME(mi)+' budget';M.exp=M.exp||[];M.rev=M.rev||[];M.budget=M.budget||0;MONTHS[mi]=M});
  needsSetup=false;state.impMsg='';state.mi=todayMi();render();flush();
 }catch(e){state.impMsg='That file could not be read. Please choose the import file I gave you.';render()}};
 rd.readAsText(f)}

function init(host,getCol){
 if(H===host){colFn=getCol;return}
 H=host;colFn=getCol;
 H.classList.add('fin');
 H.addEventListener('click',onClick);
 H.addEventListener('change',onChange);
 const hlClr=()=>H.querySelectorAll('.plrow.hl').forEach(x=>x.classList.remove('hl'));
 const hlOn=e=>{hlClr();const b=e.target.closest&&e.target.closest('[data-pldel]');if(b){const r=b.closest('.plrow');if(r)r.classList.add('hl')}};
 H.addEventListener('mouseover',hlOn);H.addEventListener('touchstart',hlOn,{passive:true});H.addEventListener('mouseleave',hlClr);H.addEventListener('touchend',()=>setTimeout(hlClr,400));
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flush();else refresh()});
 window.addEventListener('pagehide',()=>{flush()});
 let rz=null;window.addEventListener('resize',()=>{clearTimeout(rz);rz=setTimeout(()=>{if(loaded&&!needsSetup&&state.view==='year'&&H.isConnected&&H.offsetParent)render()},250)});
 render()}
function open(){if(!H||loaded||loading)return;load()}
function stop(){
 flush();
 loaded=false;loading=false;needsSetup=false;loadErr='';saveErr='';
 Object.keys(lastJ).forEach(k=>delete lastJ[k]);
 PLANS=[{from:0,inc:[],fix:[],sub:[],sav:[],ln:[],lp:[]}];POTS={};MONTHS={};LOANS=[];BILLS=[];setCats();
 state.view='home';state.pot='month';state.mi=todayMi();
 if(H)render()}
let onLoadCb=null;
function isoAdd(d,n){const t=new Date(d+'T00:00:00Z');t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)}
// Money numbers for the Summary page card (start/end are ISO dates, both included). Reads only what is loaded.
function summary(start,end){
 if(!loaded){if(!loadErr)open();return {state:loadErr?'error':'loading'}}
 if(needsSetup)return {state:'setup'};
 let spent=0,back=0,rev=0,saved=0,budget=0,lump=0;const cats={};
 const [sy,sm]=[Number(start.slice(0,4)),Number(start.slice(5,7))-1],[ey,em]=[Number(end.slice(0,4)),Number(end.slice(5,7))-1];
 for(let mi=Math.max(0,miOf(sy,sm));mi<=miOf(ey,em);mi++){
  const [y,m]=miToYM(mi),first=y+'-'+String(m+1).padStart(2,'0')+'-01',dim=new Date(y,m+1,0).getDate(),last=y+'-'+String(m+1).padStart(2,'0')+'-'+String(dim).padStart(2,'0');
  const a=start>first?start:first,b=end<last?end:last;if(a>b)continue;
  const ov=Math.round((new Date(b+'T00:00:00Z')-new Date(a+'T00:00:00Z'))/864e5)+1,M=MONTHS[mi]||blankMonth(mi);
  budget+=bud(M)*ov/dim;lump+=planTot(planAt(mi),'lp')*ov/dim;
  const whole=start<=first&&end>=last; // a whole month counts everything recorded on that month's page, even rows dated a few days outside it
  M.exp.forEach(e=>{if(whole||(e[0]>=start&&e[0]<=end)){const v=e[3]-e[6];spent+=v;cats[e[2]]=(cats[e[2]]||0)+v}});
  (M.rev||[]).forEach(r=>{if(whole||(r[0]>=start&&r[0]<=end))rev+=r[2]})}
 const savList=[];Object.keys(POTS).forEach(k=>(POTS[k].sav||[]).forEach(r=>{if(r[0]>=start&&r[0]<=end){saved+=r[2];savList.push([r[0],POTS[k].name||'Savings',r[2]])}}));savList.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 const r2=x=>Math.round(x*100)/100;
 const list=Object.keys(cats).filter(k=>cats[k]>0.005).map(k=>[k,r2(cats[k]),YCOL[k]||'#9a8a93']).sort((x,y)=>y[1]-x[1]);
 return {state:'ready',spent:r2(spent),budget:r2(budget),rev:r2(rev),left:r2(budget+rev-spent),saved:r2(saved),lump:r2(lump),savList:savList,cats:list}}
window.Finance={init,open,stop,summary,onLoad:fn=>{onLoadCb=fn}};
})();
