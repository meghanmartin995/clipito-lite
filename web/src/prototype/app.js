import { register, run, NOT_AVAILABLE_MESSAGE } from '../actions.js';
import { captureError } from '../sentry.js';
import { openPdf, addPdf, reopenPdf, hasSource, pageSize, downloadPdf, downloadPage, downloadSelection, downloadPagePng, downloadPngs, DAMAGED, NOT_PDF, PASSWORD_CANCELLED } from '../pdf/index.js';
import { mountPage, mountMini } from '../pdf/view.js';
import { PDF_EN } from '../pdf/strings.js';
import '../pdf/pdf.css';
import { listFiles, saveFile, renameFile, removeFile, restoreFile } from '../files/index.js';

/* The prototype script, moved as is into one module. The state and the functions stay in this closure;
   what changed: the main button and the ask box run their actions through run(), and the actions are registered at the end. */
export function start(){
const $ = s => document.querySelector(s);
const mm = q => typeof matchMedia==='function'?matchMedia(q):{matches:false};
const ME = {name:'', dni:'', address:'', email:'', phone:'', iban:''};
const EX={name:'Laura Martín Ruiz',dni:'12345678Z',address:'Calle del Pez 14, 28004 Madrid',email:'laura@correo.es',phone:'600 000 000',iban:'ES00 0000 0000 0000 0000 0000'};
let mySig = null, SIGTXT='', INK='#1f2a6b', sigSaved=false, WHO='Juan';
let today = new Date().toLocaleDateString('es-ES',{day:'numeric',month:'long',year:'numeric'});

const S = {
  pages:[{id:1,rot:0},{id:2,rot:0},{id:3,rot:0}],
  fields:{name:'',dni:'',address:'',email:'',date:''},
  stage:'fill', mine:'ghost', theirs:'none', theirSig:null, annex:false, openedAt:Date.now()
};
let past=[], future=[];
const snap=()=>JSON.parse(JSON.stringify(S));
const push=()=>{past.push(snap()); future=[]; if(past.length>40) past.shift();};
const EXT=['theirs','theirSig','theirAt','sentAt','declineReason','news','who','theirFields'];
const restoreS=h=>{ const keep={}; if(S.theirs&&S.theirs!=='none') EXT.forEach(k=>keep[k]=S[k]); Object.keys(S).forEach(k=>delete S[k]); Object.assign(S,h,keep); if(S.theirFields) S.fields={...S.fields,...S.theirFields}; WHO=S.who||'Juan'; render(); };
const undo=()=>{ const h=past.pop(); if(!h) return toast('Nada que deshacer'); future.push(snap()); restoreS(h); toast(S.theirs==='signed'?`Deshecho · ${WHO} no ha visto este cambio`:'Deshecho',false,{label:'Rehacer',fn:redo}); };
const redo=()=>{ const h=future.pop(); if(!h) return toast('Nada que rehacer'); past.push(snap()); restoreS(h); toast('Rehecho',true); };

/* ---------- page content ---------- */
const esc=v=>String(v).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let EDIT=false, SIGNER=false, JUST=null;
function ago(){ if(!S.sentAt) return ''; const m=Math.floor((Date.now()-S.sentAt)/60000); return m<1?' · ahora':` · hace ${m} min`; }
setInterval(()=>{ if(S.theirs==='waiting') document.querySelectorAll('#pages .chip.wait').forEach(c=>{ const t=`Esperando a ${WHO}${ago()}`; if(c.dataset.t!==t){ c.dataset.t=t; c.textContent=t; } }); },30000);
const blank=k=>EDIT&&!S.fields[k]&&S.filledOnce&&NEED.some(([n])=>n===k)?`<span class="blank missing" data-k="${k}" contenteditable="plaintext-only" spellcheck="false" title="${LANG==='en'?'Missing detail':'Falta este dato'}"></span>`:EDIT?`<span class="blank" data-k="${k}" contenteditable="plaintext-only" spellcheck="false">${S.fields[k]?esc(S.fields[k]):''}</span>`:`<span class="blank" data-k="${k}">${S.fields[k]?esc(S.fields[k]):'&nbsp;'}</span>`;
const IMGP={};
const blankC=k=>SIGNER&&!S.fields[k]?`<span class="blank signerfill" data-ph="${LANG==='en'?'Your ID':'Tu DNI'}" data-c="${k}" contenteditable="plaintext-only" spellcheck="false"></span>`:blank(k);
function pageHTML(id){
  if(String(id).includes(':')) return '<div class="pg"></div>'; // a real PDF page: view.js draws it
  if(String(id).startsWith('imgp')) return `<div class="pg imgpg"><img src="${IMGP[id]}" alt=""></div>`;
  if(id===1) return `<div class="pg">
    <h1>CONTRATO DE PRESTACIÓN DE SERVICIOS</h1>
    <h2>REUNIDOS</h2>
    <p>De una parte, <b>EL CLIENTE</b>: Estudio Pérez, S.L., con CIF B87654321, representada por D. Juan Pérez Gómez, con DNI ${blankC('cdni')}.</p>
    <p>De otra parte, <b>EL PROFESIONAL</b>:</p>
    <p>Nombre: ${blank('name')}</p>
    <p>DNI/NIE: ${blank('dni')}</p>
    <p>Domicilio: ${blank('address')}</p>
    <p>Email: ${blank('email')}</p>
    <p>Ambas partes se reconocen capacidad para obligarse y acuerdan las siguientes cláusulas.</p></div>`;
  if(id===2) return `<div class="pg">
    <h2>PRIMERA. OBJETO</h2><p>El profesional diseñará y entregará el sitio web del cliente, con un máximo de seis páginas y dos rondas de cambios.</p>
    <h2>SEGUNDA. PRECIO</h2><p>El precio total es de 1.800 € más IVA, pagadero en dos plazos: 50 % a la firma y 50 % a la entrega.</p>
    <h2>TERCERA. DURACIÓN</h2><p>El contrato dura tres meses desde la fecha de firma.</p>
    <h2>CUARTA. PROPIEDAD</h2><p>Una vez pagado el precio, los derechos de explotación del diseño pasan al cliente.</p></div>`;
  if(id===3){
    let mine='';
    if(S.mine==='ghost'&&!SIGNER) mine=sigInner('ghost');
    if(S.mine==='sig') mine=sigInner(JUST==='mine'?'write':'');
    if(S.mine==='cert'&&!hasPlacedCert()) mine=`<div class="cert ${JUST==='mine'?'stamp':''}"><b>Firmado digitalmente por</b>${certWho()}<br>Fecha: ${new Date().toISOString().slice(0,10).replace(/-/g,'.')} 10:42:07 +01'00'</div>`;
    let theirs='';
    if(S.theirs==='none') theirs=S.noChip?'':`<span class="chipwrap"><button class="chip" data-act="send" type="button" title="Enviar a ${WHO} para que firme">Enviar a ${WHO}</button><button class="chipx" data-act="nochip" type="button" aria-label="Ocultar"><svg width="8" height="8" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></button></span>`;
    if(SIGNER) theirs=`<span class="chip">Firma aquí</span>`;
    else if(S.theirs==='waiting') theirs=`<button class="chip wait" data-act="remind" type="button" title="Recordar a ${WHO} que firme">Esperando a ${WHO}${ago()}</button>`;
    else if(S.theirs==='declined') theirs=`<button class="chip no" data-act="send" type="button" title="Enviar de nuevo">No firmado · Enviar de nuevo</button>`;
    if(S.theirs==='signed') theirs=S.theirSig?`<span class="sig ${JUST==='theirs'?'write':''}"><img src="${S.theirSig}" alt="Firma de ${esc(WHO)}"></span>`:`<span class="sig ${JUST==='theirs'?'write':''}">J. Pérez</span>`;
    return `<div class="pg">
      <h2>QUINTA. CONFIDENCIALIDAD</h2><p>Las partes guardarán reserva sobre la información que conozcan por razón de este contrato.</p>
      <h2>SEXTA. LEY Y JURISDICCIÓN</h2><p>Este contrato se rige por la ley española. Las partes se someten a los juzgados de Madrid.</p>
      <p style="margin-top:2em">En Madrid, a ${blank('date')}</p>
      <div class="sigrow">
        <div class="sigbox">${theirs}<span class="lbl">Fdo. El cliente</span></div>
        <div class="sigbox" ${S.mine==='ghost'&&!SIGNER?(LANG==='en'?'data-act="sign" title="Press to sign here"':'data-act="sign" title="Pulsa para firmar aquí"'):(S.mine==='sig'||S.mine==='cert')&&!SIGNER&&EDIT?(LANG==='en'?'data-act="resign" title="Change your signature"':'data-act="resign" title="Cambiar tu firma"'):''}>${mine}<span class="lbl">Fdo. El profesional</span></div>
      </div></div>`;
  }
  if(id===4||String(id).startsWith('annex')) return `<div class="pg"><h1>ANEXO I</h1><h2>Calendario de entregas</h2>
    <p>Semana 2: propuesta de diseño.</p><p>Semana 6: primera versión.</p><p>Semana 10: entrega final.</p></div>`;
  if(String(id).startsWith('blank')) return '<div class="pg"></div>';
  if(id==='nda') return `<div class="pg"><h1>ACUERDO DE CONFIDENCIALIDAD</h1><p>Entre Estudio Pérez, S.L. y Laura Martín Ruiz.</p><h2>1. Información confidencial</h2><p>Toda información técnica o comercial que una parte comparta con la otra.</p><h2>2. Duración</h2><p>Dos años desde la firma.</p><div class="sigrow"><div class="sigbox"><span class="sig">J. Pérez</span></div><div class="sigbox"><span class="sig">Laura Martín</span></div></div></div>`;
}
function sigInner(cls){ return mySig?`<span class="sig ${cls}"><img src="${mySig}" alt="Tu firma"></span>`:`<span class="sig ${cls}" style="color:${INK}">${esc(SIGTXT||ME.name||S.fields?.name||(LANG==='en'?'Your signature':'Tu firma'))}</span>`; }

/* ---------- render ---------- */
let mainMode='fill';
const IC={send:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>',pen:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',spark:'<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z"/></svg>',send:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>',dl:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v12M6 11l6 6 6-6M4 20h16"/></svg>'};
let io;
function watchPages(){
  io?.disconnect(); if(typeof IntersectionObserver==='undefined') return;
  io=new IntersectionObserver(es=>{
    const vis=[...document.querySelectorAll('#pages .sheet')].map((el,i)=>{const r=el.getBoundingClientRect();const h=Math.max(0,Math.min(r.bottom,innerHeight)-Math.max(r.top,0));return [h,i]}).sort((a,b)=>b[0]-a[0])[0];
    if(!vis) return;
    document.querySelectorAll('.thumb').forEach((t,i)=>t.classList.toggle('cur',i===vis[1]));
  },{root:$('#pages'),threshold:[0,.25,.5,.75,1]});
  document.querySelectorAll('#pages .sheet').forEach(el=>io.observe(el));
}
const ico={
  rot:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  del:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>'
};
let lastLabel='';
function needNow(){ return curDoc!=='nda'&&pageOf(1)?NEED:[]; }
function missingN(){ return S.photo?0:needNow().filter(([k])=>!S.fields[k]).length; }
function setMain(){
  const done=S.stage==='done', n=missingN();
  const canSend=S.theirs==='none'&&!S.noChip&&pageOf(3)&&curDoc!=='nda'&&!hasCert();
  mainMode=S.photo?'download':done?(canSend?'send':'download'):S.stage==='fill'&&n===0?'sign':S.stage==='sign'&&n>0&&S.filledOnce?'missing':S.stage;
  const L={fill:['Rellenar por mí',IC.spark],sign:['Firmar por mí',IC.spark],missing:[n===1?'Falta 1 dato':`Faltan ${n} datos`,IC.pen],send:[`Enviar a ${WHO}`,IC.send],download:['Descargar',IC.dl]}[mainMode];
  $('#main').innerHTML=L[1]+'<span>'+L[0]+'</span>'; $('#main').title={fill:'Rellena los huecos con tus datos',sign:'Pon tu firma donde toca',missing:'Ir al primer hueco vacío',send:'Enviar para que firme',download:'Elige cómo descargarlo'}[mainMode];
  if(lastLabel&&lastLabel!==L[0]){ $('#main').classList.remove('swap'); void $('#main').offsetWidth; $('#main').classList.add('swap'); }
  lastLabel=L[0];
}
function toMissing(){ const b=document.querySelector('#pages .blank.missing')||[...document.querySelectorAll('#pages .blank[data-k]')].find(x=>!x.textContent.trim()&&NEED.some(([n])=>n===x.dataset.k)); if(!b) return; b.scrollIntoView({behavior:'smooth',block:'center'}); b.classList.add('hl'); setTimeout(()=>b.classList.remove('hl'),1500); b.focus(); }
const SELP=new Set(); let lastPick=null;
function paintPicks(){ document.querySelectorAll('#rail .thumb').forEach(t=>{ t.classList.toggle('picked',SELP.has(t.dataset.id)); t.setAttribute('aria-selected',SELP.has(t.dataset.id)); }); }
function clearPicks(){ if(!SELP.size) return; SELP.clear(); lastPick=null; paintPicks(); }
function pickPage(i,range){ const id=String(S.pages[i].id); if(range&&lastPick!==null){ const a=Math.min(lastPick,i), b=Math.max(lastPick,i); for(let k=a;k<=b;k++) SELP.add(String(S.pages[k].id)); } else { SELP.has(id)?SELP.delete(id):SELP.add(id); } lastPick=i; paintPicks(); }
function pickedIdx(){ return S.pages.map((p,i)=>SELP.has(String(p.id))?i:-1).filter(i=>i>=0); }
function listPages(idx){ const n=idx.map(i=>i+1); return n.length>1?n.slice(0,-1).join(', ')+' y '+n.at(-1):String(n[0]); }
function rotIdx(idx,deg=90){ if(idx.length<2) return rotate(idx[0]??0,deg); push(); idx.forEach(i=>S.pages[i].rot=(S.pages[i].rot+deg)%360); render();
  idx.forEach(i=>document.querySelectorAll('#pages .sheet')[i]?.firstElementChild.animate([{rotate:`-${deg}deg`,scale:.85,opacity:.5},{rotate:'0deg',scale:1,opacity:1}],{duration:380,easing:EO,composite:'add'}));
  chg(`${idx.length} páginas giradas`); }
function delIdx(idx){ idx=idx.filter(i=>S.pages[i]); if(!idx.length) return; if(idx.length===1) return del(idx[0]); if(idx.length>=S.pages.length) return toast('Un PDF necesita al menos una página');
  push(); const n=idx.length; S.pages=S.pages.filter((p,i)=>!idx.includes(i)); SELP.clear(); lastPick=null; render(); chg(`${n} páginas borradas`); }
function render(opts={}){
  const before={}; document.querySelectorAll('#rail .thumb').forEach(t=>before[t.dataset.id]=t.getBoundingClientRect().top);
  $('#doc').classList.toggle('quiet',!opts.enter);
  const pg=$('#pages'), rail=$('#rail'); pg.innerHTML=''; rail.innerHTML='';
  S.pages.forEach((p,i)=>{
    const sh=document.createElement('div'); sh.className='sheet'+(p.rot&&!p.src?' r'+p.rot:''); EDIT=true; sh.innerHTML=`<div class="content">${p.src?'':pageHTML(p.id)}</div>`; EDIT=false; if(p.src) realSheet(sh,p); applyEdits(sh,p.id); sh.firstElementChild.insertAdjacentHTML('beforeend',addsHTML(p,i)); pg.appendChild(sh); if(S.pages.length>1) pg.insertAdjacentHTML('beforeend',`<div class="pnum" aria-hidden="true">${i+1} / ${S.pages.length}</div>`);
    const t=document.createElement('div'); t.className='thumb'; t.draggable=true; t.dataset.i=i; t.dataset.id=p.id; sh.dataset.id=p.id;
    const needsSig=p.id===3&&S.mine!=='sig'&&S.mine!=='cert';
    t.innerHTML=`${needsSig?'<i class="tdot" title="Falta tu firma"></i>':''}${p.src?'<div class="mini"></div>':`<div class="mini" style="${p.rot?`transform:rotate(${p.rot}deg)${p.rot%180?' scale(.77)':''}`:''}"><div>${pageHTML(p.id)}</div></div>`}<small>${i+1}</small>
      <div class="tools"><button type="button" data-rot="${i}" aria-label="Girar página ${i+1}" title="Girar">${ico.rot}</button><button type="button" data-del="${i}" aria-label="Borrar página ${i+1}" title="Borrar">${ico.del}</button></div>`;
    applyEdits(t,p.id); if(p.src) mountMini(t.querySelector('.mini'),p);
    t.tabIndex=0; t.setAttribute('aria-label',`Página ${i+1}`);
    t.addEventListener('keydown',e=>{ if(e.target!==t) return; const many=SELP.size>1&&SELP.has(String(p.id));
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='a'){ e.preventDefault(); S.pages.forEach(q=>SELP.add(String(q.id))); paintPicks(); return toast(`${S.pages.length} páginas elegidas`); }
      if(e.key==='Enter') sh.scrollIntoView({behavior:'smooth',block:'start'}); if(e.key==='r'||e.key==='R') many?rotIdx(pickedIdx()):rotate(i); if(e.key==='Delete'||e.key==='Backspace'){ e.preventDefault(); many?delIdx(pickedIdx()):del(i); } });
    t.addEventListener('click',e=>{ if(e.target.closest?.('.tools')) return; if(e.shiftKey||e.metaKey||e.ctrlKey){ e.preventDefault(); return pickPage(i,e.shiftKey); } clearPicks(); lastPick=i; sh.scrollIntoView({behavior:'smooth',block:'start'}); });
    rail.appendChild(t);
  });
  const add=document.createElement('button'); add.type='button'; add.className='addpdf'; add.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'; add.setAttribute('aria-label',LANG==='en'?'Add file':'Añadir archivo'); add.title=LANG==='en'?'Click or drop a document, PDF or photo':'Haz clic o suelta un documento, un PDF o una foto';
  add.onclick=()=>{ $('#pdfIn').value=''; $('#pdfIn').click(); };
  ['dragover','dragenter'].forEach(ev=>add.addEventListener(ev,e=>{e.preventDefault();add.classList.add('over')}));
  add.addEventListener('dragleave',()=>add.classList.remove('over'));
  add.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();add.classList.remove('over');const f=e.dataTransfer.files[0]; if(f) addFile(f);});
  rail.appendChild(add);
  bindDrag();
  [...SELP].forEach(id=>{ if(!S.pages.some(p=>String(p.id)===id)) SELP.delete(id); }); paintPicks();
  setMain();
  if(!opts.enter) document.querySelectorAll('#rail .thumb').forEach(t=>{ const b=before[t.dataset.id]; if(b===undefined) return; const d=b-t.getBoundingClientRect().top; if(Math.abs(d)>1) t.animate([{transform:`translateY(${d}px)`},{transform:'none'}],{duration:320,easing:'cubic-bezier(.16,1,.3,1)'}); });
  if(selPl){ const k=selPl.dataset; selPl=null; const el=document.querySelector(`#pages .pl[data-p="${k.p}"][data-j="${k.j}"]`); if(el&&S.pages[+k.p]?.adds?.[+k.j]) select(el); }
  JUST=null; if(!opts.keepAns) $('#askOut').innerHTML='';
  $('#sendBtn').hidden=S.theirs==='signed'||mainMode==='send';
  $('#dlSplit').hidden=mainMode==='download';
  $('#split').classList.add('solo');
  watchPages(); saveReal();
}
function fileStatus(key,st){ if(key==='nda') return ''; if(!st) return ''; const mine=st.mine==='sig'||st.mine==='cert';
  const who=st.who||'Juan';
  if(st.theirs==='signed') return mine?'':`${who} ha firmado · falta tu firma`; if(st.theirs==='waiting') return `Esperando a ${who}`; if(st.theirs==='declined') return `${who} no firma`; return mine?'Firmado':''; }
function minis(){ const vis=[...document.querySelectorAll('[data-open]')].filter(c=>!REMOVED.has(c.dataset.open)); $('#noFiles').hidden=vis.length>0; document.querySelectorAll('[data-open]').forEach(c=>{ c.hidden=REMOVED.has(c.dataset.open); c.querySelector(':scope > b').textContent=NAMES[c.dataset.open]; c.title=NAMES[c.dataset.open]; c.style.order=-(OPENED[c.dataset.open]||0);
    const st=c.dataset.open===curDoc?S:DOCS[c.dataset.open]; let f=c.querySelector('.fst'); if(!f){ f=document.createElement('small'); f.className='fst'; c.querySelector(':scope > b').after(f); }
    f.textContent=fileStatus(c.dataset.open,st); f.hidden=!f.textContent; });
  document.querySelectorAll('[data-mini]').forEach(el=>{ const rp=(el.dataset.mini===curDoc?S:DOCS[el.dataset.mini])?.pages?.[0]; if(rp?.src){ if(hasSource(rp.src)) mountMini(el,rp); return; } const key=el.dataset.mini==='1'?'contrato':el.dataset.mini, id=key==='nda'?'nda':1; const st=key===curDoc?null:(DOCS[key]||{pages:[{id,rot:0}],fields:{}}); let keep=null; if(st){ keep=snap(); Object.keys(S).forEach(k=>delete S[k]); Object.assign(S,JSON.parse(JSON.stringify(st))); } const first=S.pages?.[0]?.id??id; el.innerHTML=`<div>${pageHTML(key==='nda'?'nda':first)}</div>`; applyEdits(el,first); if(keep){ Object.keys(S).forEach(k=>delete S[k]); Object.assign(S,keep); } const w=el.clientWidth||130; el.firstChild.style.transform=`scale(${w/640})`; }); }
function bindDrag(){
  let from=null;
  document.querySelectorAll('.thumb').forEach(t=>{
    t.addEventListener('dragstart',()=>{from=+t.dataset.i;t.classList.add('dragging')});
    t.addEventListener('dragend',()=>{t.classList.remove('dragging');document.querySelectorAll('.thumb.over').forEach(x=>x.classList.remove('over'))});
    t.addEventListener('dragover',e=>{e.preventDefault();t.classList.add('over')});
    t.addEventListener('dragleave',()=>t.classList.remove('over'));
    t.addEventListener('drop',e=>{e.preventDefault();t.classList.remove('over');
      if(from===null){ const f=e.dataTransfer.files[0]; if(f) addFile(f); return; }
      const to=+t.dataset.i; if(from===to) return; push(); const [p]=S.pages.splice(from,1); S.pages.splice(to,0,p); render(); chg(`Página ${from+1} movida a ${to+1}`);});
  });
}
document.addEventListener('click',e=>{
  const r=e.target.closest?.('[data-rot]'), d=e.target.closest?.('[data-del]');
  const manyOf=i=>SELP.size>1&&S.pages[i]&&SELP.has(String(S.pages[i].id));
  if(r) return manyOf(+r.dataset.rot)?rotIdx(pickedIdx()):rotate(+r.dataset.rot);
  if(d) return manyOf(+d.dataset.del)?delIdx(pickedIdx()):del(+d.dataset.del);
  const a=e.target.closest?.('[data-act]');
  if(a?.dataset.act==='send') openSend();
  if(a?.dataset.act==='remind') toast(`Recordatorio enviado a ${WHO}`,false,{label:'Ver su móvil',fn:()=>go('signer')});
  if(a?.dataset.act==='nochip'){ push(); S.noChip=true; render(); toast('Oculto',true); }
  if(a?.dataset.act==='sign') signMine(false);
  if(a?.dataset.act==='resign') openSigPad({then:()=>signMine(false)});
  const g=e.target.closest?.('[data-go]'); if(g) go(g.dataset.go);
  const rm=e.target.closest?.('.frm'); if(rm){ e.stopPropagation(); const k=rm.closest('[data-open]').dataset.open; REMOVED.add(k); dropReal(k); RECENT.push(k); clearTimeout(RECENT.t); RECENT.t=setTimeout(()=>RECENT.length=0,8000); minis(); toast(RECENT.length>1?`${RECENT.length} archivos quitados`:'Quitado de tus archivos',false,{label:'Deshacer',fn:()=>{ RECENT.forEach(x=>{ REMOVED.delete(x); backReal(x); }); RECENT.length=0; minis(); }}); return; }
  const od=e.target.closest?.('[data-open]'); if(od) openCard(od.dataset.open);
});
const EO='cubic-bezier(.16,1,.3,1)';
function rotate(i,deg=90){ if(!S.pages[i]) return toast(`No hay página ${i+1}`); push(); S.pages[i].rot=(S.pages[i].rot+deg)%360; render();
  document.querySelectorAll('#pages .sheet')[i]?.firstElementChild.animate([{rotate:`-${deg}deg`,scale:.85,opacity:.5},{rotate:'0deg',scale:1,opacity:1}],{duration:380,easing:EO,composite:'add'});
  document.querySelectorAll('#rail .thumb .mini')[i]?.animate([{rotate:`-${deg}deg`},{rotate:'0deg'}],{duration:380,easing:EO,composite:'add'});
  chg(`Página ${i+1} girada`); }
function del(i){ if(!S.pages[i]) return toast(`No hay página ${i+1}`); if(S.pages.length===1) return toast('Un PDF necesita al menos una página');
  const out=[document.querySelectorAll('#pages .sheet')[i],document.querySelectorAll('#rail .thumb')[i]].filter(Boolean);
  if(del.busy) return; del.busy=true; const go2=()=>{ del.busy=false; if(S.pages.length<2) return; push(); S.pages.splice(i,1); render(); chg(`Página ${i+1} borrada`); };
  if(mm('(prefers-reduced-motion: reduce)').matches||!out.length) return go2();
  out.forEach(el=>el.animate([{opacity:1,transform:'none'},{opacity:0,transform:'scale(.92)'}],{duration:180,easing:'ease-in',fill:'forwards'}));
  setTimeout(go2,170); }
function merge(name='Anexo I.pdf'){ push(); S.pages.push({id:'annex'+Date.now(),rot:0}); S.annex=true; render();
  const sh=[...document.querySelectorAll('#pages .sheet')].pop(), th=[...document.querySelectorAll('#rail .thumb')].pop();
  [sh,th].forEach(el=>el?.animate([{opacity:0,transform:'translateY(12px) scale(.96)'},{opacity:1,transform:'none'}],{duration:400,easing:EO}));
  th?.scrollIntoView({behavior:'smooth',block:'nearest'});
  chg(`${name} añadido`); }

/* ---------- main flow ---------- */
function toSig(){ $('#pages .sigrow')?.scrollIntoView({behavior:'smooth',block:'center'}); }
function fill(){
  if(!needNow().length) return toast('No hay nada que rellenar');
  if(!fillOnce&&needNow().some(([k])=>!S.fields[k]&&!ME[k])) return openDetails();
  fillOnce=false;
  push(); S.filledOnce=true; S.filledAt=Date.now();
  NEED.forEach(([k])=>S.fields[k]=S.fields[k]||ME[k]||''); if(!S.fields.date) S.fields.date=today;
  const signed=S.mine==='sig'||S.mine==='cert'; if(!signed){ S.stage='sign'; S.mine='ghost'; } render();
  $('#pages').scrollTo({top:0,behavior:'smooth'});
  document.querySelectorAll('#pages .blank[contenteditable]').forEach((b,n)=>{ b.style.animationDelay=(n*110)+'ms'; b.classList.add('typein'); b.addEventListener('animationend',()=>{b.classList.remove('typein');b.style.animationDelay='';},{once:true}); });
  const n=missingN(); signed||S.theirs==='signed'?chg('Rellenado'):toast(n?'Rellenado':'Rellenado con tus datos',true); if(n) setTimeout(toMissing,500);
}
function signMine(withCert){
  if(!withCert&&!sigSaved) return openSigPad({then:()=>signMine(false)});
  if(!pageOf(3)) return startPlace(withCert?'cert':'sig',{mine:true}); // no signature line left: place it by hand
  push();
  S.mine=withCert?'cert':'sig'; S.stage='done'; S.signedAt=Date.now(); JUST='mine'; render(); toSig();
  toast(S.theirs==='signed'?'¡Listo! Ya están las dos firmas.':withCert?'Firmado con certificado':'Firmado',true); if(S.theirs==='signed') setTimeout(()=>celebrate($('#pages .sigrow')),450);
}
let mainClickAt=0;
$('#main').onclick=()=>{ if(Date.now()-(mainClickAt||0)<450) return; mainClickAt=Date.now(); return ({missing:toMissing,fill:()=>act('fill',{}),sign:()=>act('sign',{}),send:()=>act('send',{}),download:()=>act('download',{format:lastFmt==='img'?'images':'pdf'})})[mainMode](); };
function download(){ openDownload(); }
document.addEventListener('input',e=>{ const b=e.target.closest?.('#pages .blank[contenteditable]'); if(!b) return; if(!b._pushed){ b._pushed=true; push(); if(S.theirs==='signed'||hasCert()) chg(''); } const k=b.dataset.k, v=b.textContent.trim(); S.fields[k]=v; if(v) b.classList.remove('missing'); setMain(); });

document.addEventListener('keydown',e=>{ if(e.key==='Enter'&&e.target.closest?.('.blank[contenteditable]')){e.preventDefault();e.target.blur();} });
/* first signature, initials or stamp: ask for it before placing */
const IDL='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v12M6 11l6 6 6-6M4 20h16"/></svg>';
let lastDl='pdf';
let lastFmt='pdf';
function openDownload(fmt0){ if(fmt0) lastFmt=fmt0;
  const signed=S.stage==='done', pk=pickedIdx();
  const pdf=[['pdf','PDF','2,4 MB'],['small','PDF más pequeño','310 KB, para enviar por correo'],['page','Solo esta página','Página '+curPage()],['flat',"PDF bloqueado","No se puede editar"]];
  if(signed||S.theirs==='signed') pdf.push(['record','Registro de firma','Quién firmó y cuándo']);
  if(pk.length>1) pdf.splice(3,0,['sel','Estas páginas','Páginas '+listPages(pk)]);
  const F={pdf, img:[['imgpage','Solo esta página','Página '+curPage()+' en PNG'],['imgall','Todas las páginas','Un PNG por página, en un .zip']]};
  let fmt=pk.length>1||!['pdf','img'].includes(lastFmt)?'pdf':lastFmt, pick;
  const s2=modal(`<h2>Descargar</h2>
    <div class="seg3" id="dlfmt" role="tablist" aria-label="Formato"><button type="button" data-f="pdf">PDF</button><button type="button" data-f="img">Imagen</button></div>
    <div class="dlopts" role="radiogroup" aria-label="Opciones de descarga"></div>
    <div class="actions"><button class="btn g" type="button" id="dx">Cancelar</button><button class="btn primary" type="button" id="dd">${IDL}Descargar</button></div>`);
  const box=s2.querySelector('.dlopts');
  const paint=()=>{ s2.querySelectorAll('#dlfmt button').forEach(b=>b.classList.toggle('on',b.dataset.f===fmt)); const opts=F[fmt];
    pick=fmt==='pdf'&&pk.length>1?'sel':opts.some(o=>o[0]===lastDl)?lastDl:opts[0][0];
    box.innerHTML=opts.map(o=>`<button type="button" role="radio" aria-checked="${o[0]===pick}" data-dl="${o[0]}" class="dlopt${o[0]===pick?' on':''}"><span class="rd"></span><span><b>${o[1]}</b><small>${o[2]}</small></span></button>`).join('');
    box.querySelectorAll('.dlopt').forEach(b=>{ b.ondblclick=()=>{ pick=b.dataset.dl; close(); doDownload(pick); };
      b.onclick=()=>{ pick=b.dataset.dl; box.querySelectorAll('.dlopt').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-checked',x===b);}); }; }); };
  s2.querySelectorAll('#dlfmt button').forEach(b=>b.onclick=()=>{ fmt=b.dataset.f; paint(); });
  paint();
  s2.querySelector('#dx').onclick=close;
  s2.querySelector('#dd').onclick=e=>{ const b=e.currentTarget; b.disabled=true; b.textContent='Preparando…'; lastFmt=fmt; setTimeout(()=>{ close(); doDownload(pick); },550); };
}


/* ---------- documents and details ---------- */
let curDoc='contrato'; const DOCS={}; const NAMES={contrato:'Contrato prestación servicios',nda:'NDA Estudio Pérez'}; const OPENED={}; let openSeq=0; const REMOVED=new Set(), RECENT=[];
function openDoc(key){
  if(key!==curDoc){ DOCS[curDoc]=snap(); 
    const next=DOCS[key]||(key==='nda'?{pages:[{id:'nda',rot:0}],fields:{name:'',dni:'',address:'',email:'',date:''},stage:'done',mine:'sig',theirs:'signed',who:'Juan',signedAt:Date.now()-864e5*12,theirAt:Date.now()-864e5*12,theirSig:null,annex:true,noSuggest:true,noChip:true}:null);
    if(next){ Object.keys(S).forEach(k=>delete S[k]); Object.assign(S,JSON.parse(JSON.stringify(next))); }
    curDoc=key; past=[]; future=[]; SELP.clear(); lastPick=null; }
  WHO=S.who||'Juan';
  OPENED[key]=++openSeq; S.openedAt||=Date.now(); $('#fname').textContent=NAMES[key];
  go('doc');
}
let detailsSaved=false, fillOnce=false;
function validId(v){ v=v.toUpperCase().replace(/[\s-]/g,''); const m=v.match(/^([XYZ]?)(\d{7,8})([A-Z])$/); if(!m) return false; const n=+(({X:'0',Y:'1',Z:'2'}[m[1]]||'')+m[2]); return 'TRWAGMYFPDXBNJZSQVHLCKE'[n%23]===m[3]; }
// Ask only for what this document needs. Saved on this device only if the person leaves "Recordar" on.
const NEED=[['name','Nombre'],['dni','DNI / NIE'],['address','Domicilio'],['email','Correo']];
const ALLD=[...NEED,['phone','Teléfono'],['iban','IBAN']]; // everything Tus datos keeps
function openDetails(edit){
  const missing=edit?ALLD:needNow().filter(([k])=>!S.fields[k]&&!ME[k]);
  if(!edit&&!missing.length){ fillOnce=true; return fill(); }
  const f=([k,l])=>`<div class="field"><label for="d_${k}">${l}</label><input id="d_${k}" value="${esc(ME[k]||(edit?'':S.fields[k])||'')}" placeholder="${EX[k]}" autocomplete="off"></div>`;
  const s=modal(`<h2>${edit?'Tus datos':missing.length===1?'Este documento pide 1 dato':'Este documento pide '+missing.length+' datos'}</h2><p class="muted" style="margin:-8px 0 0;font-size:12px">${edit&&!detailsSaved&&!CERT?'Aún no hay nada guardado':'Se guardan solo en este navegador'}</p>
    ${missing.map(f).join('')}
    <div class="actions">${edit&&CERT?`<p class="muted" style="margin:0;font-size:12px">Certificado: ${esc(CERT)}</p>`:''}${edit&&(detailsSaved||CERT)?'<button class="btn g" type="button" id="dForget" style="margin-right:auto">Olvidar</button>':''}<button class="btn g" type="button" id="dx">Cancelar</button><button class="btn primary" type="button" id="ds">${edit?'Guardar':'Rellenar'}</button></div>`);
  s.querySelector('input')?.focus();
  const dsb=s.querySelector('#ds'), anyIn=()=>{ if(!edit) dsb.disabled=![...s.querySelectorAll('.field input')].some(i=>i.value.trim()); }; anyIn(); s.querySelectorAll('.field input').forEach(i=>i.addEventListener('input',anyIn));
  s.querySelector('#dx').onclick=close;
  s.querySelector('#dForget')?.addEventListener('click',()=>{ ALLD.forEach(([k])=>ME[k]=''); CERT=null; detailsSaved=false; close(); toast('Datos olvidados en este navegador'); });
  s.querySelector('#ds').onclick=()=>{
    const dn=s.querySelector('#d_dni'); if(dn&&dn.value.trim()&&!validId(dn.value)){ dn.classList.add('bad'); dn.focus(); s.querySelector('.idhint')?.remove(); dn.insertAdjacentHTML('afterend','<small class="idhint">Revisa el DNI/NIE: la letra no coincide.</small>'); return; }
    const old={...ME}; missing.forEach(([k])=>ME[k]=s.querySelector('#d_'+k).value.trim());
    const upd=edit&&S.filledOnce&&S.stage!=='done'?NEED.filter(([k])=>ME[k]&&ME[k]!==S.fields[k]&&(!S.fields[k]||S.fields[k]===old[k])):[];
    detailsSaved=true; close();
    if(edit&&upd.length){ push(); upd.forEach(([k])=>S.fields[k]=ME[k]); render(); upd.forEach(([k])=>flash(k)); return toast('Datos cambiados también en este documento',true); }
    if(edit) return toast('Datos guardados en este navegador');
    fillOnce=true; fill();
  };
}
document.addEventListener('keydown',e=>{ if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&e.shiftKey&&!e.target.closest?.('input,textarea,[contenteditable]')&&$('#doc').classList.contains('on')){ e.preventDefault(); redo(); } });
document.addEventListener('keydown',e=>{ if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&!e.shiftKey&&!e.target.closest?.('input,textarea,[contenteditable]')&&$('#doc').classList.contains('on')){ e.preventDefault(); undo(); } });



/* zoom: Cmd/Ctrl + / − / 0 and Ctrl+wheel */
let ZOOM=1;
function setZoom(z){ ZOOM=Math.max(.5,Math.min(2,Math.round(z*10)/10)); $('#pages').style.setProperty('--z',ZOOM); toast(`Zoom ${Math.round(ZOOM*100)} %`); }
document.addEventListener('keydown',e=>{ if(!(e.metaKey||e.ctrlKey)||!$('#doc').classList.contains('on')) return; if(e.key==='='||e.key==='+'){ e.preventDefault(); setZoom(ZOOM+.1); } else if(e.key==='-'){ e.preventDefault(); setZoom(ZOOM-.1); } else if(e.key==='0'){ e.preventDefault(); setZoom(1); } else if(e.key.toLowerCase()==='s'){ e.preventDefault(); openDownload(); } });
$('#pages').addEventListener('wheel',e=>{ if(!e.ctrlKey) return; e.preventDefault(); setZoom(ZOOM-(e.deltaY>0?.1:-.1)); },{passive:false});
/* "?" shows the shortcuts */
document.addEventListener('keydown',e=>{ if(e.key==='?'&&!e.target.closest?.('input,textarea,[contenteditable]')&&!$('.modal')){ e.preventDefault();
  const K=[['⌘/Ctrl Z','Deshacer'],['⌘/Ctrl ⇧ Z','Rehacer'],['⌘/Ctrl S','Descargar'],['⌘/Ctrl + / −','Zoom'],['/','Escribir en la caja'],['R','Girar la página elegida'],['Supr','Borrar lo elegido'],['Flechas','Mover lo elegido'],['⌘/Ctrl D','Duplicar lo elegido'],['⌘/Ctrl V','Pegar una imagen'],['⇧ / ⌘ clic','Elegir varias páginas'],['↑ ↓','Peticiones anteriores'],['Esc','Cancelar']];
  const s=modal(`<h2>Atajos de teclado</h2><div class="keys">${K.map(k=>`<span>${k[1]}</span><kbd>${k[0]}</kbd>`).join('')}</div><div class="actions"><button class="btn primary" type="button" id="kx">Cerrar</button></div>`); s.querySelector('#kx').onclick=close; } });

/* ---------- language: Spanish by default, English on request ---------- */
// Spanish by default; English with ?lang=en (no switch in the interface)
let LANG=/[?&]lang=en\b/.test(location.search)?'en':'es';
const D={"Aún no sé hacer eso":"I can't do that yet","Algo ha fallado. Inténtalo de nuevo.":"Something went wrong. Try again.","Hecho":"Done","IA":"AI","Responde una IA (Claude Haiku 5.5). Puede equivocarse.":"An AI (Claude Haiku 5.5) answers. It can be wrong.","Solo puedo ayudarte con este documento.":"I can only help with this document.","Hoy ya solo preguntas":"Only questions for today","Has usado las 10 peticiones de hoy. Las preguntas siguen funcionando.":"You've used today's 10 requests. Questions still work.","Leyendo el texto…":"Reading the text…","Texto leído. Ya se puede rellenar.":"Text read. Ready to fill in.","Traducción al inglés":"English translation","Copia para leer. El documento no cambia.":"A copy to read. The document doesn't change.","En el prototipo solo está el inglés.":"The prototype only has English.","¡Firmado!":"Signed!","Documento de Word":"Word document",".docx, para seguir editándolo":".docx, to keep editing it","Todas las páginas":"All pages","Un PNG por página, en un .zip":"One PNG per page, in a .zip","Formato":"Format","Este archivo no se puede abrir. Prueba con un documento, un PDF o una foto.":"This file can't be opened. Try a document, a PDF or a photo.","Este archivo no se puede añadir. Prueba con un documento, un PDF o una foto.":"This file can't be added. Try a document, a PDF or a photo.","Convertido a PDF":"Converted to PDF","Añadir archivo":"Add file","Mándaselo por WhatsApp o correo. Firma desde el móvil, sin cuenta.":"Send it on WhatsApp or by email. They sign on their phone, no account needed.","Elige tu certificado":"Choose your certificate","Archivo .p12 o .pfx":"A .p12 or .pfx file","¿Dónde está mi certificado?":"Where is my certificate?","Contraseña del certificado":"Certificate password","Guardado en este navegador":"Saved in this browser","Se guardará en este navegador":"Will be saved in this browser","Cambiar":"Change","Móvil":"Phone","En Windows: busca «Administrar certificados de usuario», abre Personal → Certificados, clic derecho en el tuyo → Todas las tareas → Exportar, con la clave privada. Se guarda como .pfx.":"On Windows: search for “Manage user certificates”, open Personal → Certificates, right-click yours → All Tasks → Export, with the private key. It saves as .pfx.","En el Mac: abre Acceso a Llaveros, ve a Mis certificados, clic derecho en el tuyo → Exportar, y guárdalo como .p12.":"On a Mac: open Keychain Access, go to My Certificates, right-click yours → Export, and save it as .p12.","Certificado":"Certificate","Sello":"Stamp","Haz clic o suelta aquí un PDF":"Click or drop a PDF here","No hay nada que rellenar":"Nothing to fill in","Firmado con certificado":"Signed with certificate","Enviar para que firme":"Send to sign","Cambiado a ✓":"Changed to ✓","Cambiado a ✗":"Changed to ✗","Tu nombre y apellido":"Your full name","Usa un archivo .p12 o .pfx":"Use a .p12 or .pfx file","Haz clic en lo que quieras quitar, o usa Deshacer.":"Click what you want to remove, or use Undo.","Un acuerdo de confidencialidad de dos años. Ya lo habéis firmado los dos.":"A two-year confidentiality agreement. You have both signed it already.","Firma cambiada":"Signature changed","Abre un documento":"Open a document","o suéltalo aquí":"or drop it here","Tus archivos":"Your files","Aquí aparecerán los documentos que abras.":"Documents you open will show up here.","Archivos":"Files","Enviar":"Send","Descargar":"Download","Rellenar por mí":"Fill for me","Firmar por mí":"Sign for me","Rellenar y firmar":"Fill & sign","Mostrar sugerencia":"Show suggestion","Tus datos":"Your details","Firmar con el móvil":"Sign with your phone","Firmar con certificado":"Sign with certificate","Dibujar una firma nueva":"Draw a new signature","Añadir PDF":"Add PDF","Di lo que necesitas":"Say what you need","Firma":"Signature","Iniciales":"Initials","Firma digital":"Digital signature","Sello de empresa":"Company stamp","Texto":"Text","Fecha":"Date","Marca":"Checkmark","Imagen":"Image","Cancelar":"Cancel","Guardar":"Save","Listo":"Done","Firmar":"Sign","Rellenar":"Fill","Cerrar":"Close","Volver":"Back","Olvidar":"Forget","Nombre":"Name","Domicilio":"Address","Correo":"Email","DNI / NIE":"DNI / NIE","Recordar en este navegador":"Remember in this browser","Tu firma":"Your signature","Escribir":"Type","Dibujar":"Draw","Con el móvil":"With your phone","Tu nombre":"Your name","Tinta":"Ink","Azul":"Blue","Negro":"Black","Dibuja aquí":"Draw here","Borrar":"Clear","Escanéalo con la cámara del móvil":"Scan it with your phone camera","Esperando a tu móvil":"Waiting for your phone","En tu móvil":"On your phone","Firma con el dedo":"Sign with your finger","Firmar con certificado":"Sign with certificate","Suelta aquí tu .p12 o .pfx":"Drop your .p12 or .pfx here","o haz clic para elegirlo":"or click to choose it","Contraseña":"Password","El certificado y la contraseña no salen de tu navegador.":"The certificate and password never leave your browser.","Enviar a firmar":"Send for signature","Quién firma":"Who signs","Número de WhatsApp":"WhatsApp number","Enlace para firmar":"Signing link","Copiar enlace":"Copy link","Copiado":"Copied","Abrir WhatsApp":"Open WhatsApp","PDF más pequeño":"Smaller PDF","310 KB, para enviar por correo":"310 KB, for email","Solo esta página":"This page only","PDF bloqueado":"Locked PDF","No se puede editar":"Can't be edited","Registro de firma":"Signing record","Quién firmó y cuándo":"Who signed and when","Sello de empresa":"Company stamp","Nombre de la empresa":"Company name","Ciudad":"City","Subir imagen":"Upload image","Colocar sello":"Place stamp","Atajos de teclado":"Keyboard shortcuts","Deshacer":"Undo","Rehacer":"Redo","Escribir en la caja":"Type in the box","Girar la página elegida":"Rotate the chosen page","Borrar lo elegido":"Delete the selection","Mover lo elegido":"Move the selection","Cancelar":"Cancel","Zoom":"Zoom","Flechas":"Arrows","Supr":"Del","Firma aquí":"Sign here","Firma aquí con el dedo":"Sign here with your finger","No firmar":"Don't sign","¿Por qué no lo firmas?":"Why aren't you signing?","Opcional. Laura lo verá.":"Optional. Laura will see it.","Enviar respuesta":"Send reply","Respuesta enviada":"Reply sent","Laura sabrá que no lo has firmado.":"Laura will know you didn't sign.","Firmado":"Signed","Laura recibe el PDF firmado.":"Laura gets the signed PDF.","Descargar tu copia":"Download your copy","Laura Martín te pide que firmes":"Laura Martín asks you to sign","Volver a la pantalla de Laura":"Back to Laura's screen","No firmado · Enviar de nuevo":"Not signed · Send again","Enviar de nuevo":"Send again","Rellenado con tus datos":"Filled with your details","Deshecho":"Undone","Rehecho":"Redone","Nada que deshacer":"Nothing to undo","Nada que rehacer":"Nothing to redo","Añadido":"Added","Quitado":"Removed","Oculto":"Hidden","Texto cambiado":"Text changed","Nombre cambiado":"Name changed","Enlace copiado":"Link copied","Firma guardada":"Signature saved","Firma del móvil guardada":"Signature from your phone saved","Comprimido de 2,4 MB a 310 KB":"Compressed from 2.4 MB to 310 KB","Un PDF necesita al menos una página":"A PDF needs at least one page","Solo se pueden añadir PDF":"Only PDFs can be added","Eso no es un PDF. Abre un archivo .pdf":"That isn't a PDF. Open a .pdf file","Quitado de tus archivos":"Removed from your files","Quitar de tus archivos":"Remove from your files","Datos olvidados en este navegador":"Details forgotten in this browser","Datos guardados en este navegador":"Details saved in this browser","Datos sin guardar":"Details not saved","Revisa el DNI/NIE: la letra no coincide.":"Check the DNI/NIE: the letter doesn't match.","Sugerencia oculta. Rellenar y firmar siguen en Rellenar y firmar.":"Suggestion hidden. Fill and sign are under Fill & sign.","La firma digital ya no es válida":"You changed a digitally signed document. The signature is no longer valid.","Has usado las 10 peticiones de hoy.":"You've reached today's limit (10 requests). Everything else still works.","Eso aún no sé hacerlo. Prueba con \"quita la página 2\", \"añade la fecha de hoy\" o una pregunta sobre el documento.":"I can't do that yet. Try \"delete page 2\", \"add today's date\" or a question about the document.","Un contrato de 3 meses para diseñar la web de Estudio Pérez por 1.800 € + IVA. Tú firmas como profesional en la página 3 y Juan Pérez como cliente.":"A 3-month contract to design Estudio Pérez's website for €1,800 + VAT. You sign as the professional on page 3 and Juan Pérez as the client.","1.800 € + IVA: 50 % al firmar y 50 % a la entrega (página 2).":"€1,800 + VAT: 50% on signing and 50% on delivery (page 2).","Añadido. Arrástralo a su sitio.":"Added. Drag it into place.","Ocultar sugerencia":"Hide suggestion","Más formas de firmar":"More ways to sign","Añadir a la página":"Add to page","Girar":"Rotate","Quitar":"Remove","Cambiar tamaño":"Resize","Pulsa para firmar aquí":"Click to sign here","Ocultar":"Hide","Opciones de descarga":"Download options","Enviar petición":"Send request","Rellena los huecos con tus datos":"Fills the blanks with your details","Pon tu firma donde toca":"Puts your signature where it goes","Rellenar, firmar y más":"Fill, sign and more","Elige cómo descargarlo":"Choose how to download it","Código QR":"QR code","En el prototipo, haz clic para firmar como si fuera tu móvil":"In the prototype, click to sign as if on your phone","Recordar a Juan que firme":"Remind Juan to sign","Ya está firmado":"Already signed","Vuelve mañana para pedir más":"Come back tomorrow for more","Preparando…":"Preparing…","No aparece en el documento":"Not found in the document","Opcional":"Optional","Guardados en este navegador":"Saved in this browser","Aún no hay nada guardado":"Nothing saved yet","El documento ya está firmado por los dos. Este cambio no lo ha visto la otra persona.":"Both of you have signed. The other person hasn't seen this change.","Falta este dato":"This detail is missing","Falta tu firma":"Your signature is missing","Falta 1 dato":"1 detail missing","Rellenado":"Filled","Envía antes de firmar con certificado":"Send it before signing with a certificate","Aún no sé hacer eso. Prueba \"quita la página 2\".":"I can't do that yet. Try \"delete page 2\".","Has usado las 10 peticiones de hoy.":"You've used today's 10 requests.","La firma digital ya no es válida":"The digital signature is no longer valid","Sugerencia oculta":"Suggestion hidden","Ya has firmado con certificado. Si otra persona firma ahora, tu firma deja de valer, así que envíalo antes de firmar con certificado.":"You've signed with a certificate. If someone else signs now, your signature stops being valid, so send it before signing with a certificate.","Teléfono":"Phone","Este documento pide 1 dato":"This document needs 1 detail","Se guardan solo en este navegador":"Saved only in this browser","Abre un PDF o una foto":"Open a PDF or a photo","Foto abierta como PDF":"Photo opened as a PDF","Ya puedes devolver el dispositivo.":"You can hand the device back now.","Firmado por los dos":"Signed by both","Que firme aquí, en persona":"Sign here, in person","En la página 3, sobre \"Fdo. El profesional\".":"On page 3, above \"Fdo. El profesional\".","Tres meses desde la fecha de firma (cláusula tercera).":"Three months from the signing date (clause three).","Tus iniciales":"Your initials","Te piden que firmes":"You're asked to sign","Volver a tu documento":"Back to your document","Ir al primer hueco vacío":"Go to the first empty gap","Rellenado. Falta 1 dato.":"Filled. 1 detail missing.","Datos cambiados también en este documento":"Details also changed in this document","Estas páginas":"These pages","Mensaje":"Message","Duplicado":"Duplicated","Sello cambiado":"Stamp changed","Imagen añadida":"Image added","Huella del documento":"Document fingerprint","Abierto":"Opened","Guardado Registro de firma.pdf":"Saved Signing record.pdf","Ya está firmado.":"It's already signed.","Ya está firmado. Si quieres otra firma, usa +.":"It's already signed. For another signature, use +.","Solo se pueden añadir PDF o imágenes":"Only PDFs or images can be added","Haz clic o suelta aquí un PDF o una imagen":"Click or drop a PDF or an image here","Duplicar lo elegido":"Duplicate the selection","Pegar una imagen":"Paste an image","Elegir varias páginas":"Select several pages","Peticiones anteriores":"Previous requests","⇧ / ⌘ clic":"⇧ / ⌘ click","1 cambio":"1 change","Colocar sello":"Place stamp"};
Object.assign(D,PDF_EN);
const PLACE_EN={'el sello':'the stamp','tu firma':'your signature','tus iniciales':'your initials','la firma digital':'the digital signature','el texto':'the text','la fecha':'the date','la marca':'the checkmark','la imagen':'the image'};
const P=[[/^Paso (\d+) de (\d+)$/,'Step $1 of $2'],[/^Ahora se llama (.+)$/,'Now called $1'],[/^Página (\d+) en PNG$/,'Page $1 as PNG'],[/^Certificado: (.+)$/,'Certificate: $1'],[/^Firmado por ti con certificado$/,'Signed by you with certificate'],[/^Firmado por ti$/,'Signed by you'],[/^Guardada la página (\d+) como (.+)$/,'Saved page $1 as $2'],[/^(.+) ya ha firmado$/,'$1 has already signed'],[/^Sí, (.+) ya ha firmado\.$/,'Yes, $1 has already signed.'],[/^Aún no\. Pulsa "Esperando a (.+)" para recordárselo\.$/,'Not yet. Press "Waiting for $1" to remind them.'],[/^Aún no se lo has enviado a (.+)\.$/,"You haven't sent it to $1 yet."],[/^(.+) firma en la página (\d+|de la firma), sobre "Fdo\. El cliente"\.$/,(m,a,b)=>`${a} signs on ${/\d/.test(b)?'page '+b:'the signature page'}, above "Fdo. El cliente".`],[/^Deshecho · (.+) no ha visto este cambio$/,"Undone · $1 hasn't seen this change"],[/^En la página (\d+), sobre "Fdo\. El profesional"\.$/,'On page $1, above "Fdo. El profesional".'],[/^Ya has firmado, en la página (\d+)\.$/,"You've already signed, on page $1."],[/^1\.800 € \+ IVA: 50 % al firmar y 50 % a la entrega \(página (\d+)\)\.$/,'€1,800 + VAT: 50% on signing and 50% on delivery (page $1).'],[/^Un contrato de 3 meses para diseñar la web de Estudio Pérez por 1\.800 € \+ IVA\. Tú firmas como profesional(?: en la página (\d+))? y Juan Pérez como cliente\.$/,(m,n)=>`A 3-month contract to design Estudio Pérez's website for €1,800 + VAT. You sign as the professional${n?' on page '+n:''} and Juan Pérez as the client.`],[/^Quitaste la página de la firma\. Deshaz para recuperarla\.$/,'You removed the signature page. Undo to get it back.'],[/^El precio estaba en una página que quitaste\.$/,'The price was on a page you removed.'],[/^Guardado (.+)\. (.+) aún no ha firmado\.$/,"Saved $1. $2 hasn't signed yet."],[/^Esperando a (.+) · ahora$/,'Waiting for $1 · just now'],[/^Esperando a (.+) · hace (\d+) min$/,'Waiting for $1 · $2 min ago'],[/^Esperando a (.+)$/,'Waiting for $1'],[/^Enviar a (.+) para que firme$/,'Send to $1 to sign'],[/^Enviar a (.+)$/,'Send to $1'],[/^Recordatorio enviado a (.+)$/,'Reminder sent to $1'],[/^Recordar a (.+) que firme$/,'Remind $1 to sign'],[/^Ver el móvil de (.+)$/,"See $1's phone"],[/^Ver su móvil$/,'See their phone'],[/^Enviado a (.+)$/,'Sent to $1'],[/^(.+) ha firmado\. Ya están las dos firmas\.$/,'$1 has signed. Both signatures are in.'],[/^(.+) ha firmado\. Te toca a ti\.$/,'$1 has signed. Your turn.'],[/^Listo\. Ya están las dos firmas\.$/,'Done. Both signatures are in.'],[/^¡Listo! Ya están las dos firmas\.$/,'All done! Both signatures are in.'],[/^(.+) no va a firmar: «(.+)»$/,"$1 won't sign: “$2”"],[/^(.+) no va a firmar$/,"$1 won't sign"],[/^Página (\d+) girada$/,'Page $1 rotated'],[/^Página (\d+) borrada$/,'Page $1 deleted'],[/^Página (\d+) movida a (\d+)$/,'Moved page $1 to $2'],[/^Página (\d+) movida$/,'Page $1 moved'],[/^No hay página (\d+)$/,"There's no page $1"],[/^Girar página (\d+)$/,'Rotate page $1'],[/^Borrar página (\d+)$/,'Delete page $1'],[/^Página (\d+)$/,'Page $1'],[/^Faltan (\d+) datos$/,'$1 details missing'],[/^Rellenado\. Faltan (\d+) datos\.$/,'Filled. $1 details missing.'],[/^(\d+) páginas giradas$/,'$1 pages rotated'],[/^(\d+) páginas borradas$/,'$1 pages deleted'],[/^(\d+) páginas elegidas$/,'$1 pages selected'],[/^(\d+) cambios$/,'$1 changes'],[/^Páginas (.+)$/,(m,a)=>'Pages '+a.replace(' y ',' and ')],[/^Guardadas las páginas (.+) en (.+) \(extracto\)\.pdf$/,(m,a,b)=>`Saved pages ${a.replace(' y ',' and ')} to ${b} (extract).pdf`],[/^Firmado por (.+) con certificado$/,'Signed by $1 with certificate'],[/^Firmado por (.+)$/,'Signed by $1'],[/^(.+\.pdf) añadido$/,'$1 added'],[/^Añadido (.+)$/,'Added $1'],[/^Zoom (\d+) %$/,'Zoom $1%'],[/^Guardado (.+)$/,(m,a)=>'Saved '+a.replace('(imágenes)','(images)').replace('(firmado)','(signed)').replace('(pequeño)','(small)').replace('(bloqueado)','(locked)')],[/^(Haz clic|Toca) donde va (.+)$/,(m,a,b)=>`${a==='Toca'?'Tap':'Click'} where ${PLACE_EN[b]||b} goes`],[/^Este documento pide (\d+) datos$/,'This document needs $1 details'],[/^Di lo que necesitas · te quedan (\d+)$/,'Say what you need · $1 left'],[/^(.+) · el enlace caduca en 30 días$/,'$1 · the link expires in 30 days'],[/^(\d+) resultados?$/,'$1 found'],[/^Firmáis tú(?: \((.+)\))? y (.+)\.$/,(m,a,b)=>`You${a?' ('+a+')':''} and ${b} sign.`],[/^(.+) recibe el PDF firmado\.$/,(m,a)=>`${a==='Quien te lo envió'?'The sender':a} gets the signed PDF.`],[/^Opcional\. (.+) lo verá\.$/,(m,a)=>`Optional. ${a==='Quien te lo envió'?'The sender':a} will see it.`],[/^(.+) sabrá que no lo has firmado\.$/,(m,a)=>`${a==='Quien te lo envió'?'The sender':a} will know you didn't sign.`],[/^(.+) te pide que firmes$/,'$1 asks you to sign'],[/^(\d+) archivos quitados$/,'$1 files removed'],[/^Guardado · falta la firma de (.+)$/,"Saved · $1 hasn't signed yet"],[/^Firma con certificado cuando firme (.+)$/,'Sign with the certificate after $1 signs'],[/^(.+) no ha visto este cambio$/,"$1 hasn't seen this change"],[/^(.+) aún tiene que firmar\. Firma con el certificado cuando lo haya hecho\.$/,'$1 still has to sign. Sign with the certificate after they do.'],[/^(.+) firmó la versión anterior\. Este cambio no lo ha visto\.$/,"$1 signed the previous version and hasn't seen this change."],[/^(\d+) fotos en un PDF$/,'$1 photos in one PDF'],[/^Iniciales en (\d+) páginas$/,'Initials on $1 pages'],[/^(.+) ha firmado · falta tu firma$/,'$1 has signed · your signature is missing'],[/^(.+) no firma$/,"$1 won't sign"],[/^Cambiar nombre: (.+)$/,'Rename: $1'],[/^(.+\.(?:png|jpe?g|gif|webp|heic)) añadido$/i,'$1 added']];
const SKIP='.pg,.sig,.stamp-box,.cert,.pltext,.tsig,#fname,.fcard > b,script,style,kbd,.a-noi18n';
function tr(t){ if(D[t]) return D[t]; for(const [re,rp] of P){ if(re.test(t)) return t.replace(re,rp); } return null; }
function i18n(root=document.body){
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT); let n;
  while((n=w.nextNode())){ const el=n.parentElement; if(!el||(el.closest(SKIP)&&!el.closest('.chip,.chipx'))) continue; const v=n.nodeValue, core=v.trim(); if(!core) continue;
    if(LANG==='en'){ const base=n._es??core; const t=tr(base); if(t&&core!==t){ n._es=base; n.nodeValue=v.replace(core,t); } }
    else if(n._es&&core!==n._es){ n.nodeValue=v.replace(core,n._es); delete n._es; } }
  (root.querySelectorAll?root.querySelectorAll('[title],[aria-label],[placeholder]'):[]).forEach(el=>{ if(el.closest(SKIP)&&!el.matches('#fname')&&!el.closest('.chip,.chipx')) return; ['title','aria-label','placeholder'].forEach(a=>{ const v=el.getAttribute(a); if(!v) return; el._esA=el._esA||{};
    if(LANG==='en'){ const base=el._esA[a]??v; const t=tr(base); if(t&&v!==t){ el._esA[a]=base; el.setAttribute(a,t); } }
    else if(el._esA[a]&&v!==el._esA[a]){ el.setAttribute(a,el._esA[a]); delete el._esA[a]; } }); });
}
let i18nBusy=false;
new MutationObserver(ms=>{ if(LANG!=='en'||i18nBusy) return; i18nBusy=true; ms.forEach(m=>{ if(m.type==='characterData'){ const n=m.target; if(n._es&&tr(n._es)!==n.nodeValue.trim()) delete n._es; i18n(n.parentElement||document.body); } else if(m.type==='attributes'){ const el=m.target; if(el._esA) delete el._esA[m.attributeName]; i18n(el.parentElement||el); } else m.addedNodes.forEach(a=>a.nodeType===1?i18n(a):a.parentElement&&i18n(a.parentElement)); }); i18nBusy=false; }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','aria-label','placeholder']});
function setLang(l){ LANG=l; today=new Date().toLocaleDateString(l==='en'?'en-GB':'es-ES',{day:'numeric',month:'long',year:'numeric'}); document.documentElement.lang=l; i18nBusy=true; i18n(); i18nBusy=false; }

/* arrow keys move through open menus */
document.addEventListener('keydown',e=>{ const m=[$('#addMenu')].find(x=>!x.hidden); if(!m||!['ArrowDown','ArrowUp'].includes(e.key)) return; const it=[...m.querySelectorAll('button')].filter(b=>!b.hidden&&!b.disabled); if(!it.length) return; e.preventDefault(); const i=it.indexOf(document.activeElement); const n=e.key==='ArrowDown'?(i+1)%it.length:(i-1+it.length)%it.length; it[n<0?0:n].focus(); });
/* ---------- opening files ---------- */
let docSeq=0;
function freshDoc(){ return {pages:[{id:1,rot:0},{id:2,rot:0},{id:3,rot:0}],fields:{name:'',dni:'',address:'',email:'',date:''},stage:'fill',mine:'ghost',theirs:'none',theirSig:null,annex:false,openedAt:Date.now(),who:'Juan'}; }
function addCard(key){ $('.fgrid').insertAdjacentHTML('afterbegin',`<button class="fcard" data-open="${key}" type="button"><span class="mini" data-mini="${key}"></span><b>${esc(NAMES[key])}</b><span class="frm" role="button" tabindex="0" aria-label="Quitar de tus archivos" title="Quitar de tus archivos">×</span></button>`); }
/* PDF opens as is; documents, spreadsheets, slides and photos are turned into a PDF first */
const OPENABLE=/\.(pdf|docx?|odt|rtf|txt|pages|xlsx?|ods|csv|pptx?|odp|key|numbers|jpe?g|png|heic|webp)$/i;
function openFiles(list){ const f=[...(list||[])].find(x=>OPENABLE.test(x.name)); if(!f) return toast('Este archivo no se puede abrir. Prueba con un documento, un PDF o una foto.'); if(/\.pdf$/i.test(f.name)) return openReal(f);
  const key='d'+(++docSeq); NAMES[key]=f.name.replace(/\.[^.]+$/,''); DOCS[key]=freshDoc(); addCard(key); openDoc(key); const pg=$('#pages'); pg.classList.add('loading'); setTimeout(()=>pg.classList.remove('loading'),650); if(/\.(jpe?g|png|heic|webp)$/i.test(f.name)){ setTimeout(()=>toast('Leyendo el texto…'),700); setTimeout(()=>toast('Texto leído. Ya se puede rellenar.'),2100); } else if(!/\.pdf$/i.test(f.name)) setTimeout(()=>toast('Convertido a PDF'),700); }
function openFile(f){ openFiles(f?[f]:[]); }
$('#fileIn').onchange=e=>openFiles(e.target.files);
$('#pdfIn').onchange=e=>{ const f=e.target.files[0]; if(f) addFile(f); };
/* rename by clicking the title */
$('#fname').title='Cambiar nombre';
$('#fname').addEventListener('click',()=>{ const t=$('#fname'); if(t.isContentEditable) return; t.contentEditable='plaintext-only'; t.focus(); const r=document.createRange(); r.selectNodeContents(t); getSelection().removeAllRanges(); getSelection().addRange(r); });
function saveName(){ const t=$('#fname'); if(!t.isContentEditable) return; t.removeAttribute('contenteditable'); const v=t.textContent.trim(); if(!v){ t.textContent=NAMES[curDoc]; return; } if(v!==NAMES[curDoc]){ NAMES[curDoc]=v; renameReal(curDoc); } }
$('#fname').addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key==='Escape'){ e.preventDefault(); if(e.key==='Escape') $('#fname').textContent=NAMES[curDoc]; saveName(); $('#fname').blur(); } });
$('#fname').addEventListener('blur',saveName);

/* ---------- real PDFs: the logic lives in ../pdf and ../files; these are the calls ---------- */
const FILES={}, SAVET={}, GONE={};
const isReal=()=>S.pages.some(p=>p.src);
function realSheet(sh,p){ const {w,h}=pageSize(p); sh.style.aspectRatio=`${w} / ${h}`; const c=document.createElement('div'); c.style.cssText='position:absolute;inset:0'; sh.firstElementChild.prepend(c); mountPage(c,p,600); }
/* the password window: resolves with the text, or null when it is cancelled or closed */
function askPassword(reason){ return new Promise(res=>{
  const s=modal(`<h2>Este PDF tiene contraseña</h2>${reason==='incorrect'?'<p class="muted" style="margin:-8px 0 0;font-size:12px">Contraseña incorrecta. Prueba otra vez</p>':''}<div class="field"><label for="pwIn">Contraseña</label><input id="pwIn" type="password" autocomplete="off"></div><div class="actions"><button class="btn g" type="button" id="pwx">Cancelar</button><button class="btn primary" type="button" id="pwo" disabled>Abrir</button></div>`);
  const i=s.querySelector('#pwIn'), o=s.querySelector('#pwo'); let val=null;
  i.oninput=()=>o.disabled=!i.value; s.querySelector('#pwx').onclick=close; o.onclick=()=>{ val=i.value; close(); };
  const mo=new MutationObserver(()=>{ if(!s.isConnected){ mo.disconnect(); res(val); } }); mo.observe($('#layer'),{childList:true}); }); }
function pdfFail(e,adding){ const c=e?.code; if(c===PASSWORD_CANCELLED) return; if(c===DAMAGED||c===NOT_PDF) return toast(adding?'No se puede añadir este archivo':'No se puede abrir este PDF'); captureError(e); toast('Algo ha fallado. Inténtalo de nuevo.'); }
async function openReal(f){
  let r; try{ r=await openPdf(f,{askPassword}); }catch(e){ return pdfFail(e); }
  const key='d'+(++docSeq); NAMES[key]=r.name; DOCS[key]={...freshDoc(),pages:r.pages}; if(r.saved) FILES[key]=r.srcId; addCard(key); openDoc(key);
  if(r.signed) toast('Este PDF tiene firma digital: cambiarlo rompe la firma');
  if(!r.saved) setTimeout(()=>toast('No se ha podido guardar en este navegador'),r.signed?3000:0);
}
function addFile(f){
  if(!isReal()) return OPENABLE.test(f.name)?merge(f.name):toast('Este archivo no se puede añadir. Prueba con un documento, un PDF o una foto.');
  if(!/\.pdf$/i.test(f.name)) return toast('No se puede añadir este archivo');
  const k=curDoc;
  addPdf(f,{askPassword}).then(pages=>{ if(k!==curDoc) return; push(); S.pages.push(...pages); render();
    [[...document.querySelectorAll('#pages .sheet')].pop(),[...document.querySelectorAll('#rail .thumb')].pop()].forEach(el=>el?.animate([{opacity:0,transform:'translateY(12px) scale(.96)'},{opacity:1,transform:'none'}],{duration:400,easing:EO}));
    document.querySelectorAll('#rail .thumb')[S.pages.length-1]?.scrollIntoView({behavior:'smooth',block:'nearest'}); chg(`${f.name} añadido`); },e=>pdfFail(e,true));
}
/* a saved file needs its originals in memory (and its passwords) before it opens */
async function openCard(k){
  const pages=(DOCS[k]?.pages||[]).filter(p=>p.src);
  if(pages.some(p=>!hasSource(p.src))){ try{ await reopenPdf({sources:[...new Set(pages.map(p=>p.src))],pages},{askPassword}); }catch(e){ return pdfFail(e); } }
  openDoc(k);
}
/* every render of a real document saves its page list; the original never changes */
function saveReal(){ const k=curDoc, id=FILES[k]; if(!id||!isReal()) return;
  const pages=S.pages.filter(p=>p.src).map(({id,rot,src,n})=>({id,rot,src,n})), rec={id,pages,sources:[...new Set(pages.map(p=>p.src))]};
  clearTimeout(SAVET[k]); SAVET[k]=setTimeout(()=>{ if(!REMOVED.has(k)) saveFile({...rec,name:NAMES[k]}).catch(()=>toast('No se ha podido guardar en este navegador')); },400); }
function renameReal(k){ if(FILES[k]) renameFile(FILES[k],NAMES[k]).catch(()=>toast('No se ha podido guardar en este navegador')); }
function dropReal(k){ if(!FILES[k]) return; clearTimeout(SAVET[k]); GONE[k]=removeFile(FILES[k]).catch(()=>null); }
function backReal(k){ const g=GONE[k]; if(!g) return; delete GONE[k]; g.then(restoreFile).catch(()=>toast('No se ha podido guardar en este navegador')); }
async function realDownload(kind,base){
  const all=S.pages.filter(p=>p.src), i=curPage()-1;
  if(kind==='pdf') return downloadPdf(all,base);
  if(kind==='page') return downloadPage(S.pages,i,base);
  if(kind==='sel') return downloadSelection(S.pages,pickedIdx(),base);
  if(kind==='imgpage') return downloadPagePng(S.pages,i,base);
  if(kind==='imgall') return downloadPngs(all,base);
}
/* Archivos: the saved files come back as cards; their first page is drawn once the original is read */
listFiles().then(files=>{ if(!files.length) return;
  [...files].reverse().forEach(rec=>{ const key='d'+(++docSeq); NAMES[key]=rec.name; DOCS[key]={...freshDoc(),pages:rec.pages}; FILES[key]=rec.id; addCard(key); });
  minis(); files.forEach(rec=>reopenPdf(rec,{askPassword:async()=>null}).then(minis,()=>{})); }).catch(()=>{});

/* ---------- drop a certificate on the document ---------- */
['dragenter','dragover'].forEach(ev=>$('#doc').addEventListener(ev,e=>{ if([...(e.dataTransfer?.items||[])].some(i=>i.kind==='file')) e.preventDefault(); }));
$('#doc').addEventListener('drop',e=>{ const f=e.dataTransfer?.files?.[0]; if(!f) return; if(/\.(p12|pfx)$/i.test(f.name)){ e.preventDefault(); e.stopPropagation(); openCert(null,f); } else if(OPENABLE.test(f.name)&&!e.target.closest?.('.addpdf,.filebox')){ e.preventDefault(); e.stopPropagation(); addFile(f); } },true);

/* ---------- add to page ---------- */
let placing=null, selPl=null;
const CROSS='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const CHECK='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';
let INI='';
function initials(){ return INI||(SIGTXT||ME.name||S.fields?.name||'').split(/\s+/).filter(Boolean).slice(0,3).map(w=>w[0]).join('').toUpperCase(); }
function openInitials(then){ const s=modal(`<h2>Tus iniciales</h2><div class="field"><label for="iniIn">Iniciales</label><input id="iniIn" maxlength="4" placeholder="MG" autocomplete="off" style="text-transform:uppercase"></div><div class="actions"><button class="btn g" type="button" id="ix">Cancelar</button><button class="btn primary" type="button" id="io" disabled>Guardar</button></div>`);
  const i=s.querySelector('#iniIn'), o=s.querySelector('#io'); i.oninput=()=>o.disabled=!i.value.trim(); s.querySelector('#ix').onclick=close; o.onclick=()=>{ INI=i.value.trim().toUpperCase(); close(); then(); }; }
function certWho(){ return esc(((ME.name||S.fields?.name||'Laura Martín Ruiz').toUpperCase())+' - '+(ME.dni||S.fields?.dni||'12345678Z').toUpperCase()); }
function addsHTML(p,i){
  return (p.adds||[]).map((a,j)=>{
    let inner='';
    if(a.t==='sig') inner=mySig?`<img src="${mySig}" alt="Tu firma">`:`<span style="color:${INK}">${esc(SIGTXT)}</span>`;
    if(a.t==='ini') inner=initials();
    if(a.t==='cert') inner=`<div class="cert"><b>Firmado digitalmente por</b>${certWho()}<br>Fecha: ${new Date().toISOString().slice(0,10).replace(/-/g,'.')}</div>`;
    if(a.t==='text') inner=`<span class="pltext" data-ph="${LANG==='en'?'Type here':'Escribe aquí'}" contenteditable="plaintext-only" spellcheck="false">${esc(a.text||'')}</span>`;
    if(a.t==='date') inner=today;
    if(a.t==='check') inner=a.cross?CROSS:CHECK;
    if(a.t==='stamp') inner=stampHTML(a);
    return `<div class="pl pl-${a.t}${a.k===JUSTADD?' new':''}" data-p="${i}" data-j="${j}" style="left:${a.x}%;top:${a.y}%;--s:${a.s||1}">${inner}<span class="plsize" title="Cambiar tamaño"></span><button class="pldel" type="button" aria-label="Quitar"><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></button></div>`;
  }).join('');
}
let JUSTADD=null;
const fab=$('#fab'), addMenu=$('#addMenu');
function setAddMenu(open){ addMenu.hidden=!open; fab.setAttribute('aria-expanded',open); }
fab.onclick=()=>{ cancelPlace(true); endEditText(); setAddMenu(addMenu.hidden); };
document.addEventListener('click',e=>{ if(!e.target.closest?.('#fab,#addMenu')) setAddMenu(false); });
addMenu.onclick=e=>{
  const b=e.target.closest?.('[data-add]'); if(!b) return; setAddMenu(false);
  const t=b.dataset.add;
  if(t==='edit') return startEditText();
  if(t==='page'){ const at=curPage(); push(); S.pages.splice(at,0,{id:'blank'+Date.now(),rot:0}); render();
    const sh=document.querySelectorAll('#pages .sheet')[at]; sh?.animate([{opacity:0,transform:'translateY(12px) scale(.96)'},{opacity:1,transform:'none'}],{duration:400,easing:EO}); sh?.scrollIntoView({behavior:'smooth',block:'center'});
    return chg(`Página en blanco añadida tras la página ${at}`); }
  if(t==='cert') return openCert(()=>startPlace('cert'));
  if(t==='stamp') return openStamp();
  if((t==='sig'||t==='ini')&&!sigSaved) return openSigPad({then:()=>t==='ini'&&!initials()?openInitials(()=>startPlace(t)):startPlace(t),label:'Guardar'});
  if(t==='ini'&&!initials()) return openInitials(()=>startPlace(t));
  startPlace(t);
};
const EDITSEL='.pg > h1, .pg > h2, .pg > p';
const BLANKS='.blank,.signerfill';
/* text edits keep {{bN}} where a blank sits, so blanks stay live after a replace */
function applyEdits(root,pid){ const ed=S.textEdits?.[pid]; if(!ed) return; root.querySelectorAll(EDITSEL).forEach((el,n)=>{ if(ed[n]===undefined) return; const bl=[...el.querySelectorAll(BLANKS)].map(x=>x.outerHTML); el.innerHTML=ed[n].replace(/\{\{b(\d+)\}\}/g,(_,j)=>bl[j]||''); }); }
let editingText=false;
function startEditText(){ cancelPlace(true); editingText=true; document.body.classList.add('textedit'); toast('Haz clic en cualquier texto para cambiarlo',false,{label:'Hecho',fn:endEditText,stay:true}); }
function endEditText(){ if(!editingText) return; document.activeElement?.blur?.(); editingText=false; document.body.classList.remove('textedit'); $('.toast')?.remove(); }
document.addEventListener('pointerdown',e=>{
  if(placing) return; const el=e.target.closest?.('#pages '+EDITSEL.split(', ').join(', #pages ')); if(!el||el.querySelector('.blank')||el.isContentEditable) return;
  el.contentEditable='true'; el.spellcheck=false; el.dataset.before=el.innerHTML;
  const pid=S.pages[[...document.querySelectorAll('#pages .sheet')].indexOf(el.closest('.sheet'))].id, n=[...el.closest('.pg').querySelectorAll(EDITSEL)].indexOf(el);
  delete el.dataset.done;
  el._commit=()=>{ if(el.dataset.done) return; el.dataset.done=1; el.removeAttribute('contenteditable');
    if(el.innerHTML!==el.dataset.before){ push(); ((S.textEdits||={})[pid]||={})[n]=el.innerHTML; render(); chg('Texto cambiado'); } };
  el.addEventListener('blur',()=>el._commit(),{once:true});
  setTimeout(()=>el.focus(),0);
});
document.addEventListener('keydown',e=>{ if(e.target.closest?.('#pages [contenteditable="true"]')&&(e.key==='Escape'||(e.key==='Enter'&&!e.shiftKey))){ e.preventDefault(); const t=e.target.closest?.('[contenteditable="true"]'); if(e.key==='Escape') t.innerHTML=t.dataset.before; t._commit?.(); t.blur(); e.stopPropagation(); } },true);
let STAMP={name:'',cif:'',city:''};
function openStamp(edit){
  const cur=edit?S.pages[edit.i].adds[edit.j]:STAMP;
  const s=modal(`<h2>Sello de empresa</h2>
    <div class="field"><label for="stN">Nombre de la empresa</label><input id="stN" value="${esc(cur.name)}" placeholder="Estudio López, S.L."></div>
    <div class="field"><label for="stC">CIF / NIF</label><input id="stC" value="${esc(cur.cif)}" placeholder="B12345678"></div>
    <div class="field"><label for="stA">Ciudad</label><input id="stA" value="${esc(cur.city)}" placeholder="Madrid"></div>
    <div class="stprev" id="stP"></div>
    <div class="actions"><button class="btn g" type="button" id="stX">Cancelar</button><button class="btn primary" type="button" id="stO">${edit?'Guardar':'Colocar sello'}</button></div>`);
  const prev=()=>{ s.querySelector('#stP').innerHTML=stampHTML({name:s.querySelector('#stN').value,cif:s.querySelector('#stC').value,city:s.querySelector('#stA').value}); };
  const okSt=()=>s.querySelector('#stO').disabled=!s.querySelector('#stN').value.trim();
  prev(); okSt(); s.querySelectorAll('input').forEach(i=>i.oninput=()=>{ prev(); okSt(); });
  s.querySelector('#stX').onclick=close;
  s.querySelector('#stO').onclick=()=>{ STAMP={name:s.querySelector('#stN').value,cif:s.querySelector('#stC').value,city:s.querySelector('#stA').value}; close(); if(edit){ push(); Object.assign(S.pages[edit.i].adds[edit.j],STAMP); render(); return chg('Sello cambiado'); } startPlace('stamp',{...STAMP}); };
}
function stampHTML(a){ return `<div class="stamp-box${a.name?'':' empty'}"><b>${esc(a.name||'Estudio López, S.L.')}</b>${a.cif||!a.name?`<span>${esc(a.cif||'B12345678')}</span>`:''}${a.city||!a.name?`<span>${esc(a.city||'Madrid')}</span>`:''}</div>`; }
const placeName={stamp:'el sello',sig:'tu firma',ini:'tus iniciales',cert:'la firma digital',text:'el texto',date:'la fecha',check:'la marca'};
const placeLabel={stamp:'Sello',sig:'Firma',ini:'Iniciales',cert:'Firma digital',text:'Texto',date:'Fecha',check:'Marca'};
document.addEventListener('mousemove',e=>{ const g=$('#placeTag'); if(!placing){ g.hidden=true; return; } g.hidden=!e.target.closest?.('#pages .sheet'); g.style.transform=`translate(${e.clientX+14}px,${e.clientY+14}px)`; });
const TAPW=mm('(pointer: coarse)').matches?'Toca':'Haz clic';
function startPlace(t,data={}){ endEditText(); $('#placeTag').textContent=placeLabel[t]; placing={t,...data}; document.body.classList.add('placing'); toast(`${TAPW} donde va ${placeName[t]}`,false,{label:'Cancelar',fn:()=>cancelPlace()}); }
function cancelPlace(silent){ if(!placing) return; placing=null; $('#placeTag').hidden=true; document.body.classList.remove('placing'); if(!silent) $('.toast')?.remove(); }
$('#pages').addEventListener('click',e=>{
  if(!placing) return; const c=e.target.closest?.('.sheet .content'); if(!c){ cancelPlace(); return; }
  const i=[...document.querySelectorAll('#pages .sheet')].indexOf(c.parentElement), [px,py]=localPct(c,e.clientX,e.clientY);
  const x=Math.max(4,Math.min(96,px)), y=Math.max(3,Math.min(97,py));
  const placing0=placing, a={...placing,x:isFinite(x)?+x.toFixed(2):50,y:isFinite(y)?+y.toFixed(2):50,k:Date.now()}; cancelPlace(true); $('.toast')?.remove();
  push(); delete a.mine; (S.pages[i].adds||=[]).push(a); const signs=placing0.mine||a.t==='cert'||(a.t==='sig'&&!pageOf(3)); if(signs){ S.mine=a.t==='cert'?'cert':'sig'; S.stage='done'; S.signedAt=Date.now(); } JUSTADD=a.k; render(); JUSTADD=null;
  const el=document.querySelector(`#pages .pl[data-p="${i}"][data-j="${S.pages[i].adds.length-1}"]`); select(el);
  if(a.t==='text') setTimeout(()=>el?.querySelector('.pltext')?.focus(),50); else if(signs&&a.t==='sig') toast('Firmado',true); else if(a.t==='cert') toast('Firmado con certificado',true); else chg('Añadido');
},true);
function pruneEmpty(){ let ch=false; S.pages.forEach(p=>{ if(!p.adds) return; const n=p.adds.length; p.adds=p.adds.filter(a=>a.t!=='text'||(a.text||'').trim()); if(p.adds.length!==n) ch=true; }); if(ch) render(); }
/* a click on screen → % of the page, undoing the page's rotation */
function localPct(c,X,Y){ const r=c.getBoundingClientRect(), dx=X-(r.left+r.width/2), dy=Y-(r.top+r.height/2), rot=+(c.parentElement.className.match(/\br(90|180|270)\b/)?.[1]||0), W=c.offsetWidth||r.width, H=c.offsetHeight||r.height;
  const [lx,ly]=rot===90?[dy,-dx]:rot===180?[-dx,-dy]:rot===270?[-dy,dx]:[dx,dy]; return [(lx+W/2)/W*100,(ly+H/2)/H*100]; }
function select(el){ document.querySelectorAll('#pages .pl.sel').forEach(x=>x.classList.remove('sel')); selPl=el||null; el?.classList.add('sel'); }
function removePl(el){ if(removePl.busy||!el?.isConnected) return; removePl.busy=true; const i=+el.dataset.p, j=+el.dataset.j; push(); el.animate([{opacity:1},{opacity:0,transform:'translate(-50%,-50%) scale(.8)'}],{duration:150,easing:'ease-in',fill:'forwards'}); setTimeout(()=>{ removePl.busy=false; const [gone]=S.pages[i].adds.splice(j,1); selPl=null; if((gone.t==='sig'||gone.t==='cert')&&!pageOf(3)&&!S.pages.some(p=>p.adds?.some(a=>a.t==='sig'||a.t==='cert'))){ S.mine=null; S.stage='sign'; } if(gone.t==='cert'&&S.mine==='cert'&&pageOf(3)&&!hasPlacedCert()){ S.mine=null; S.stage='sign'; } render(); chg('Quitado'); },140); }
document.addEventListener('pointerdown',e=>{
  const hz=e.target.closest?.('.plsize');
  if(hz){ e.preventDefault(); e.stopPropagation(); const el=hz.closest('.pl'), a=S.pages[+el.dataset.p].adds[+el.dataset.j], s0=a.s||1, sx=e.clientX; push();
    const mv=ev=>{ a.s=Math.max(.5,Math.min(2.5,s0+(ev.clientX-sx)/120)); el.style.setProperty('--s',a.s); };
    const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); };
    addEventListener('pointermove',mv); addEventListener('pointerup',up); return; }
  if(e.target.closest?.('.pldel')) return;
  const el=e.target.closest?.('#pages .pl');
  if(!el){ if(!e.target.closest?.('.toast')){ select(null); if(!e.target.closest?.('.pltext')) pruneEmpty(); } return; }
  if(e.target.closest?.('.pltext')&&document.activeElement===e.target.closest?.('.pltext')) return;
  e.preventDefault(); el.classList.toggle('was-sel',el.classList.contains('sel')); select(el);
  const ce=el.parentElement, sx=e.clientX, sy=e.clientY, [x0,y0]=localPct(ce,sx,sy), ox=parseFloat(el.style.left), oy=parseFloat(el.style.top); let moved=false;
  const mv=ev=>{ const dx=ev.clientX-sx, dy=ev.clientY-sy; if(!moved&&Math.hypot(dx,dy)<3) return; if(!moved){moved=true; push(); el.classList.add('dragging');}
    const [x1,y1]=localPct(ce,ev.clientX,ev.clientY); el.style.left=Math.max(2,Math.min(98,ox+x1-x0))+'%'; el.style.top=Math.max(2,Math.min(98,oy+y1-y0))+'%'; };
  const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); el.classList.remove('dragging');
    const a=S.pages[+el.dataset.p].adds[+el.dataset.j];
    if(moved){ a.x=+parseFloat(el.style.left).toFixed(2); a.y=+parseFloat(el.style.top).toFixed(2); }
    else if(a.t==='text') el.querySelector('.pltext').focus();
    else if(a.t==='check'&&el.classList.contains('was-sel')){ push(); a.cross=!a.cross; render(); toast(a.cross?'Cambiado a ✗':'Cambiado a ✓',true); } };
  addEventListener('pointermove',mv); addEventListener('pointerup',up);
});
document.addEventListener('click',e=>{ const d=e.target.closest?.('.pldel'); if(d) removePl(d.closest('.pl')); });
document.addEventListener('focusout',e=>{ const t=e.target.closest?.('#pages .pltext'); if(!t||t.textContent.trim()) return; const el=t.closest('.pl'); setTimeout(()=>{ if(!el.isConnected) return; S.pages[+el.dataset.p].adds.splice(+el.dataset.j,1); selPl=null; render(); },0); });
document.addEventListener('input',e=>{ const t=e.target.closest?.('#pages .pltext'); if(!t) return; const el=t.closest('.pl'); S.pages[+el.dataset.p].adds[+el.dataset.j].text=t.textContent; });
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){ cancelPlace(); setAddMenu(false); select(null); endEditText(); clearPicks(); }
  if((e.key==='Backspace'||e.key==='Delete')&&selPl&&!e.target.closest?.('[contenteditable],input')){ e.preventDefault(); removePl(selPl); }
  const arrows={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  if(arrows[e.key]&&selPl&&!e.target.closest?.('[contenteditable],input')){ e.preventDefault(); const a=S.pages[+selPl.dataset.p].adds[+selPl.dataset.j], st=e.shiftKey?2:.4; push(); a.x=Math.max(2,Math.min(98,a.x+arrows[e.key][0]*st)); a.y=Math.max(2,Math.min(98,a.y+arrows[e.key][1]*st)); selPl.style.left=a.x+'%'; selPl.style.top=a.y+'%'; }
  if(e.key==='Enter'&&e.target.closest?.('.pltext')){ e.preventDefault(); e.target.blur(); }
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='d'&&selPl&&!e.target.closest?.('[contenteditable],input,textarea')){ e.preventDefault(); const i=+selPl.dataset.p, a=S.pages[i].adds[+selPl.dataset.j]; push();
    const b={...JSON.parse(JSON.stringify(a)),x:Math.min(96,a.x+3),y:Math.min(97,a.y+3),k:Date.now()}; S.pages[i].adds.push(b); JUSTADD=b.k; render(); JUSTADD=null;
    select(document.querySelector(`#pages .pl[data-p="${i}"][data-j="${S.pages[i].adds.length-1}"]`)); chg('Duplicado'); }
});
document.addEventListener('dblclick',e=>{ const el=e.target.closest?.('#pages .pl'); if(!el) return; const i=+el.dataset.p, j=+el.dataset.j, a=S.pages[i].adds[j];
  if(a.t==='date'){ push(); S.pages[i].adds[j]={t:'text',text:today,x:a.x,y:a.y,s:a.s,k:Date.now()}; render(); const t=document.querySelector(`#pages .pl[data-p="${i}"][data-j="${j}"] .pltext`); t?.focus(); if(t) getSelection().selectAllChildren(t); }
  if(a.t==='stamp') openStamp({i,j}); });

function curPage(){ const i=[...document.querySelectorAll('.thumb')].findIndex(t=>t.classList.contains('cur')); return i<0?1:i+1; }
function doDownload(kind){
  if(isReal()&&['small','flat','record'].includes(kind)) return answer(NOT_AVAILABLE_MESSAGE);
  if(kind==='record') return openRecord();
  lastDl=kind==='sel'?'pdf':kind;
  const base=NAMES[curDoc]+(S.stage==='done'?' (firmado)':'');
  const msg={pdf:`Guardado ${base}.pdf`, small:`Guardado ${base} (pequeño).pdf, 310 KB`, page:`Guardada la página ${curPage()} como ${base} p${curPage()}.pdf`, flat:`Guardado ${base} (bloqueado).pdf`, sel:`Guardadas las páginas ${listPages(pickedIdx())} en ${base} (extracto).pdf`, record:'Guardado Registro de firma.pdf con quién firmó y cuándo', imgpage:`Guardada la página ${curPage()} como ${base} p${curPage()}.png`, imgall:`Guardado ${base} (imágenes).zip`}[kind];
  const say=()=>toast(S.stage==='done'&&S.theirs==='waiting'&&kind!=='record'?`Guardado · falta la firma de ${WHO}`:msg);
  if(!isReal()) return say();
  realDownload(kind,base).then(say,e=>{ captureError(e); toast('Algo ha fallado. Inténtalo de nuevo.'); });
}
function hhmm(t){ return t?new Date(t).toLocaleTimeString(LANG==='en'?'en-GB':'es-ES',{hour:'2-digit',minute:'2-digit'}):'—'; }
function openRecord(){
  const ev=[['Abierto',S.openedAt],S.filledAt&&['Rellenado con tus datos',S.filledAt],(S.mine==='sig'||S.mine==='cert')&&[(S.fields.name||ME.name?`Firmado por ${S.fields.name||ME.name}`:'Firmado por ti')+(S.mine==='cert'?' con certificado':''),S.signedAt],S.sentAt&&[`Enviado a ${WHO}`,S.sentAt],S.theirs==='signed'&&[`Firmado por ${WHO}`,S.theirAt]].filter(Boolean).sort((a,b)=>(a[1]||0)-(b[1]||0));
  const s=modal(`<h2>Registro de firma</h2><p class="muted" style="margin:-8px 0 0;font-size:12px">${esc(NAMES[curDoc])}</p>
    <div class="rec">${ev.map(x=>`<div><span>${esc(x[0])}</span><time>${hhmm(x[1])}</time></div>`).join('')}<div><span>Huella del documento</span><span class="hash a-noi18n">3f9a…c21e</span></div></div>
    <div class="actions"><button class="btn g" type="button" id="rx">Cerrar</button><button class="btn primary" type="button" id="rd">${IDL}Descargar</button></div>`);
  s.querySelector('#rx').onclick=close; s.querySelector('#rd').onclick=()=>{ close(); lastDl='record'; toast('Guardado Registro de firma.pdf'); };
}
$('#dlBtn').onclick=openDownload;
$('#myData').onclick=()=>openDetails(true);
$('#sendBtn').onclick=()=>openSend();

/* ---------- ask box ---------- */
const nums={uno:1,una:1,dos:2,tres:3,cuatro:4,one:1,two:2,three:3,four:4,first:1,second:2,third:3,primera:1,segunda:2,tercera:3,last:-1,'última':-1,ultima:-1};
function pageNum(t){ const m=t.match(/\d+/); if(m) return +m[0]; for(const w in nums) if(new RegExp('(^|\\s)'+w+'(\\s|$)').test(t)) return nums[w]===-1?S.pages.length:nums[w]; return null; }
let asks=0;
let lastAsk='', HIST=[], hIdx=0;
function ask(q){
  const t=q.toLowerCase().trim(); if(!t) return; lastAsk=q.trim(); if(HIST.at(-1)!==lastAsk) HIST.push(lastAsk); hIdx=HIST.length;
  const free=/\?|^(¿|qué|que |what|cuál|cual|cuándo|cuando|quién|quien|cómo|como|dónde|donde|de qué|resume|resumen|summary|explica|trad[uú]|translate)/.test(t); // answered on the device in Chrome: free
  if(BLOCK.test(t)){ $('#askIn').value=''; return answer('Solo puedo ayudarte con este documento.'); }
  if(!free&&asks>=10){ $('#askIn').value=''; $('#askIn').placeholder='Hoy ya solo preguntas'; return answer('Has usado las 10 peticiones de hoy. Las preguntas siguen funcionando.'); }
  if(!free) asks++; const left=10-asks; $('#askIn').placeholder=left<=0?'Hoy ya solo preguntas':left<=3?`Di lo que necesitas · te quedan ${left}`:'Di lo que necesitas';
  $('#askForm .go').disabled=true;
  const out=$('#askOut'); out.innerHTML='<div class="answer glass"><span class="dots"><i></i><i></i><i></i></span></div>';
  $('#askIn').value='';
  setTimeout(()=>{
    out.innerHTML=''; $('#askForm .go').disabled=!$('#askIn').value.trim();
    const steps=splitSteps(q); if(steps.length>1) return runSteps(steps);
    doStep(q);
  },650);
}
/* several steps in one request ("rellénalo, fírmalo y envíaselo a Laura"): run them in order and show each one */
const STEPSPLIT=new RegExp('\\s*(?:,|;|\\by luego\\b|\\by después\\b|\\bluego\\b|\\bdespués\\b|\\by\\b|\\band then\\b|\\bthen\\b|\\band\\b)\\s+(?=(?:quita|borra|elimina|saca|gira|rota|mueve|pasa|rell[eé]n|firma|f[ií]rmal|env[ií]a|m[aá]nd|pon|añade|escribe|cambia|reemplaza|desc[aá]rga|trad[uú]c|desh[aá]z|reh[aá]z|busca|comprime|une|junta|recu[eé]rda|renombra|delete|remove|rotate|fill|sign|send|add|put|write|change|download|translate|undo|redo))','gi');
function splitSteps(q){ return q.replace(STEPSPLIT,'\u0001').split('\u0001').map(x=>x.trim()).filter(Boolean); }
async function runSteps(steps){ const bar=document.createElement('div'); bar.className='agent glass'; bar.setAttribute('role','status'); document.body.appendChild(bar);
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  for(let k=0;k<steps.length;k++){ bar.innerHTML=`<abbr class="ai" tabindex="0" title="Responde una IA (Claude Haiku 5.5). Puede equivocarse.">IA</abbr><b>Paso ${k+1} de ${steps.length}</b><span></span>`; aiTip(bar); bar.querySelector('span').textContent=steps[k]; doStep(steps[k]); await wait(700);
    while($('#layer .modal')||placing) await wait(300); await wait(500); }
  bar.innerHTML='<b>Hecho</b>'; setTimeout(()=>bar.remove(),1400); }
/* one step of a request: what Haiku's tools do in the real app */
function doStep(q){
    const t=q.toLowerCase().trim();
    const tp=t.replace(/\d+\s*(grados|º|°|degrees)/g,''); // "90 grados" is not a page
    const n=pageNum(tp), isQ=/\?|^(¿|qué|que |what|cuál|cual|cuándo|cuando|quién|quien|cómo|como|dónde|donde|ha |has |is |did |does )/.test(t);
    const rm=/(delete|remove|quita|borra|elimina|saca)/.test(t), pg=/(p[aá]gina|page|hoja|última|ultima|primera|last|first)/.test(t);
    const nda=curDoc==='nda', signed=S.mine==='sig'||S.mine==='cert'||hasCert();
    const say=text=>act('answer',{text});
    const dg=+(t.match(/(\d+)\s*(?:grados|º|°|degrees)/)?.[1]), degrees=[90,180,270].includes(dg)?dg:90;
    if(/(trad[uú]|translate)/.test(t)){ const language=/(franc|french)/.test(t)?'fr':/(alem|german)/.test(t)?'de':/(ital)/.test(t)?'it':/(portug)/.test(t)?'pt':'en'; return act('translate',{language}); }
    if(/^(deshaz|deshacer|undo)/.test(t)) return act('undo',{});
    if(/^(rehaz|rehacer|redo)/.test(t)) return act('redo',{});
    const fd=q.trim().match(/^(?:busca|encuentra|find|search)\s+(.+)$/i); if(fd) return act('find_text',{text:fd[1]});
    if(/(móvil|movil|phone)/.test(t)&&/(firma|sign)/.test(t)&&!/(envía|envia|send|whatsapp)/.test(t)){ act('ask_user',{window:'signature'}); if(mm('(pointer:coarse)').matches) return; return setTimeout(()=>$('#phoneBtn')?.click(),0); }
    if(/(registro|record)/.test(t)&&/(desc[aá]rg|download|baja|guarda)/.test(t)) return doDownload('record');
    if(/(desc[aá]rg|download|guárdalo|guardar|b[aá]jalo)/.test(t)) return act('download',{format:/(imagen|png|image|foto)/.test(t)?'images':/pdf/.test(t)?'pdf':lastFmt==='img'?'images':'pdf'});
    if(/(quién|quien|who).*(firm|sign)/.test(t)) return say(`Firmáis tú${sender().full?' ('+sender().full+')':''} y ${WHO}.`);
    const cb=q.trim().match(/^(?:cambia|reemplaza|sustituye|replace|change)\s+["«“]?(.+?)["»”]?\s+(?:por|with|to|con)\s+["«“]?(.+?)["»”]?$/i); if(cb) return act('replace_text',{find:cb[1],replace:cb[2]});
    if(/(iniciales|initials)/.test(t)&&/(todas|cada|all|every)/.test(t)) return act('add_item',{type:'initials',all_pages:true});
    const all=/(todas|all|every)/.test(t), ns=(tp.match(/\d+/g)||[]).map(Number);
    if(/(rotate|gira|rota|turn)/.test(t)&&all) return act('rotate_pages',{pages:S.pages.map((p,i)=>i+1),degrees});
    if(rm&&/(firma|signature|fecha|date|dato|nombre|dni)/.test(t)) return say('Haz clic en lo que quieras quitar, o usa Deshacer.');
    if(rm&&pg&&ns.length>1) return act('delete_pages',{pages:ns});
    if(/(rotate|gira|rota|turn)/.test(t)&&ns.length>1&&pg) return act('rotate_pages',{pages:ns,degrees});
    if(rm&&pg&&n) return act('delete_pages',{pages:[n]});
    if(/(rotate|gira|rota|turn)/.test(t)&&n) return act('rotate_pages',{pages:[n],degrees});
    const mv=t.match(/(?:mueve|move|pasa)\D*(\d+)\D*(principio|inicio|start|first|final|end|last)/);
    if(mv) return act('move_page',{from:+mv[1],to:/principio|inicio|start|first/.test(mv[2])?1:S.pages.length});
    if(/(date|fecha|hoy|today)/.test(t)&&!isQ) return act('add_item',{type:'date'});
    const ad=q.trim().match(/^(?:añade|anade|pon|escribe|add|write)\s+(?:el\s+|la\s+|the\s+)?(.+)$/i);
    if(/(iniciales|initials)/.test(t)&&!isQ) return act('add_item',{type:'initials'});
    if(ad && !/(fecha|date|hoy|today|anexo|annex|página|page|firma|signature|sello|stamp|dato|dni|nombre|marca|check|tick|inicial)/i.test(ad[1])) return act('add_item',{type:'text',text:ad[1]});
    if(/(fill|rell[eé]n)/.test(t)&&!isQ) return act('fill',{});
    if(/(send|env[ií]a|envíalo|enviar|whatsapp|para que firme|m[aá]nd)/.test(t)&&!isQ){ const nm=q.match(/\b(?:a|to)\s+([A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)?)/); return act('send',nm?{signer:nm[1]}:{}); }
    if(/(compress|comprim|small|pequeñ|email|correo)/.test(t)&&!isQ) return toast('Comprimido de 2,4 MB a 310 KB');
    if(/(merge|\bune\b|únelo|unelo|junta|anexo|annex)/.test(t)&&!isQ) return merge();
    if(/(certific)/.test(t)&&!isQ&&S.stage!=='done') return act('ask_user',{window:'certificate'});
    if(/(mis datos|tus datos|my details)/.test(t)&&!isQ) return act('ask_user',{window:'details'});
    if(isQ&&/(ha firmado|firmó|firmo juan|has .* signed|did .* sign)/.test(t)&&!/(dónde|donde|where)/.test(t)) return say(S.theirs==='signed'?`Sí, ${WHO} ya ha firmado.`:S.theirs==='waiting'?`Aún no. Pulsa "Esperando a ${WHO}" para recordárselo.`:`Aún no se lo has enviado a ${WHO}.`);
    if(nda&&isQ) return say('Un acuerdo de confidencialidad de dos años. Ya lo habéis firmado los dos.');
    if(/(dónde firmo|donde firmo|dónde tengo que firmar|donde tengo que firmar|where do i sign)/.test(t)){ const sp=pageOf(3); if(!sp) return say('Quitaste la página de la firma. Deshaz para recuperarla.'); toSig(); return say(S.mine==='sig'||S.mine==='cert'?`Ya has firmado, en la página ${sp}.`:`En la página ${sp}, sobre "Fdo. El profesional".`); }
    if(/(dónde firma|donde firma|where does)/.test(t)) return say(`${WHO} firma en la página ${pageOf(3)||'de la firma'}, sobre "Fdo. El cliente".`);
    if(/(sign|f[ií]rm)/.test(t)&&!isQ&&!rm&&S.stage!=='done') return S.stage==='fill'&&!NEED.some(([k])=>!S.fields[k]&&!ME[k])?(act('fill',{}),setTimeout(()=>act('sign',{}),1700)):act('sign',{});
    if(/(sign|f[ií]rm)/.test(t)&&!isQ&&S.stage==='done') return say(signed?'Ya está firmado.':'Ya está firmado. Si quieres otra firma, usa +.');
    { const parts=[]; if(/(price|precio|cuánto cuesta|cuanto cuesta|how much)/.test(t)) parts.push(pageOf(2)?`1.800 € + IVA, 50 % al firmar y 50 % a la entrega`:''); if(/(dura|duración|duracion|plazo|how long)/.test(t)) parts.push('tres meses desde la firma'); if(parts.filter(Boolean).length>1) return say(parts.filter(Boolean).map((x,k)=>k?x:x[0].toUpperCase()+x.slice(1)).join('; ')+'.'); }
    if(/(dura|duración|duracion|acaba|termina|plazo|how long|end)/.test(t)) return say('Tres meses desde la fecha de firma (cláusula tercera).');
    if(/(price|precio|cuánto|cuanto|how much)/.test(t)) return say(pageOf(2)?`1.800 € + IVA: 50 % al firmar y 50 % a la entrega (página ${pageOf(2)}).`:'El precio estaba en una página que quitaste.');
    if(isQ||/^(de qué|resume|resumen|summary|explica)/.test(t)) return say(`Un contrato de 3 meses para diseñar la web de Estudio Pérez por 1.800 € + IVA. Tú firmas como profesional${pageOf(3)?` en la página ${pageOf(3)}`:''} y Juan Pérez como cliente.`);
    if(/(sello|stamp)/.test(t)) return act('add_item',{type:'stamp'});
    if(/(marca|check|tick|✓)/.test(t)) return act('add_item',{type:'check'});
    if(/(recu[eé]rd|remind)/.test(t)) return act('remind',{});
    const rn=q.match(/(?:renombra|ll[aá]malo|rename)(?:lo)?\s+(?:como\s+|a\s+|to\s+)?["«“]?(.+?)["»”]?$/i); if(rn){ NAMES[curDoc]=rn[1].trim(); renameReal(curDoc); $('#fname').textContent=NAMES[curDoc]; return toast(`Ahora se llama ${NAMES[curDoc]}`); }
    if(/(mis datos|tus datos|my details|mi direcci|mi correo|mi tel|mi iban)/.test(t)) return act('ask_user',{window:'details'});
    if(/(no lo env|oculta|hide)/.test(t)&&/(env|send|juan|chip)/.test(t)){ push(); S.noChip=true; render(); return toast('Oculto',true); }
    if(/(a[ñn]ade|añadir|abre|open|add)/.test(t)&&/(archivo|pdf|documento|file|foto|photo|word)/.test(t)) return act('open_file',{mode:'add'});
    say('Aún no sé hacer eso. Prueba "quita la página 2".');
}

/* every step goes through run(): the request decides the action, the registry does it.
   An action that doesn't exist answers with its message; one that throws shows a warning and is reported. */
function act(name,input){
  return Promise.resolve(run(name,input)).then(res=>{ if(res&&res.ok===false&&res.reason==='not_available') answer(res.message); return res; },
    err=>{ captureError(err); toast('Algo ha fallado. Inténtalo de nuevo.'); });
}
const done=()=>({ok:true});
function addDate(){ push(); S.fields.date=today; render(); flash('date'); chg(`Añadido ${today}`); }
function addText(text,page){ const i=page?page-1:Math.max(0,curPage()-1); if(!S.pages[i]) return toast(`No hay página ${page}`); push(); (S.pages[i].adds||=[]).push({t:'text',text,x:50,y:62,k:Date.now()}); JUSTADD=S.pages[i].adds.at(-1).k; render(); JUSTADD=null; chg('Añadido. Arrástralo a su sitio.'); }
function addInitialsEverywhere(){ const go3=()=>{ push(); const k=Date.now(); S.pages.forEach((p,i)=>(p.adds||=[]).push({t:'ini',x:92,y:95,k:k+i})); render(); chg(`Iniciales en ${S.pages.length} páginas`); }; return initials()?go3():openInitials(go3); }
function movePage(from,to){ const i=from-1, j=to-1; if(!S.pages[i]) return toast(`No hay página ${from}`); if(!S.pages[j]) return toast(`No hay página ${to}`); if(i===j) return; push(); const [pg]=S.pages.splice(i,1); S.pages.splice(j,0,pg); render(); chg(`Página ${from} movida`); }
function badPage(pages){ const bad=pages.find(x=>!S.pages[x-1]); if(bad===undefined) return false; toast(`No hay página ${bad}`); return true; }
const invalid=()=>({ok:false,reason:'invalid_input'});
/* the actions of the prototype, with the names of shared/tools.json; the input follows each input_schema */
register('answer',({text})=>{ answer(text); return done(); });
register('open_file',({mode})=>{ if(mode==='open'){ $('#fileIn').value=''; $('#fileIn').click(); } else { $('#pdfIn').value=''; $('#pdfIn').click(); } return done(); });
register('delete_pages',({pages})=>{ if(badPage(pages)) return invalid(); delIdx(pages.map(x=>x-1)); return done(); });
register('rotate_pages',({pages,degrees})=>{ if(badPage(pages)) return invalid(); rotIdx(pages.map(x=>x-1),degrees); return done(); });
register('move_page',({from,to})=>{ if(badPage([from,to])) return invalid(); movePage(from,to); return done(); });
register('fill',()=>{ fill(); return done(); });
register('sign',()=>{ signMine(false); return done(); });
register('add_item',({type,page,text,all_pages})=>{
  if(type==='date') addDate();
  else if(type==='text') addText(text||'',page);
  else if(type==='initials'&&all_pages) addInitialsEverywhere();
  else $(`#addMenu [data-add="${({signature:'sig',initials:'ini',stamp:'stamp',check:'check'})[type]}"]`).click();
  return done(); });
register('replace_text',({find,replace})=>{ replaceText(find,replace); return done(); });
register('find_text',({text})=>{ findText(text); return done(); });
register('download',({format}={})=>{ if(format==='page') doDownload('page'); else openDownload(format==='images'?'img':format==='pdf'?'pdf':undefined); return done(); });
register('undo',()=>{ undo(); return done(); });
register('redo',()=>{ redo(); return done(); });
register('ask_user',({window})=>{
  if(window==='details') openDetails(true);
  else if(window==='signature') openSigPad(S.stage==='done'?{}:{then:()=>signMine(false)});
  else if(window==='signer') go('signer');
  else if(window==='certificate'){ openSigPad({then:()=>signMine(false)}); setTimeout(()=>$('[data-m="cert"]')?.click(),0); }
  return done(); });
register('send',({signer}={})=>{ openSend(signer); return done(); });
register('remind',()=>{ S.theirs==='waiting'?toast(`Recordatorio enviado a ${WHO}`):answer(`Aún no se lo has enviado a ${WHO}.`); return done(); });
register('translate',({language})=>{ if(/^en/i.test(language||'')) openTranslation(); else answer('En el prototipo solo está el inglés.'); return done(); });

function hasPlacedCert(){ return S.pages.some(p=>p.adds?.some(a=>a.t==='cert')); }
function hasCert(){ return S.mine==='cert'||S.pages.some(p=>p.adds?.some(a=>a.t==='cert')); }
/* translation: a reading copy made on the device (Chrome's Translator API); the document doesn't change */
function openTranslation(){ if(curDoc==='nda') return answer('Un acuerdo de confidencialidad de dos años. Ya lo habéis firmado los dos.');
  const s=modal(`<h2>Traducción al inglés</h2><p class="muted" style="margin:-8px 0 0;font-size:12px">Copia para leer. El documento no cambia.</p><div class="trans a-noi18n"><h3>SERVICES AGREEMENT</h3><p><b>Parties.</b> The client, Estudio Pérez, S.L. (CIF B87654321), represented by Juan Pérez Gómez, and the professional named on page 1. Both agree to the following terms.</p><p><b>1. Scope.</b> The professional will design and deliver the client's website: up to six pages and two rounds of changes.</p><p><b>2. Price.</b> €1,800 plus VAT, paid in two parts: 50% on signing and 50% on delivery.</p><p><b>3. Term.</b> Three months from the date of signing.</p><p><b>4. Ownership.</b> Once paid, the rights to use the design pass to the client.</p><p><b>5. Confidentiality.</b> Both parties keep private what they learn through this agreement.</p><p><b>6. Law.</b> Spanish law applies; disputes go to the courts of Madrid.</p></div><div class="actions"><button class="btn primary" type="button" id="tx">Cerrar</button></div>`);
  s.querySelector('#tx').onclick=close; }
function pageOf(id){ return S.pages.findIndex(p=>p.id===id)+1; }
function replaceText(a,b){ const re=new RegExp(esc(a).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'); const sheets=[...document.querySelectorAll('#pages .sheet')]; let n=0; const ch=[];
  S.pages.forEach((p,i)=>sheets[i]?.querySelectorAll(EDITSEL).forEach((el,k)=>{ const c=el.cloneNode(true); c.querySelectorAll(BLANKS).forEach((x,j)=>x.replaceWith(`{{b${j}}}`)); const m=c.innerHTML.match(re); if(!m) return; n+=m.length; ch.push([p.id,k,c.innerHTML.replace(re,esc(b))]); }));
  if(!n) return toast('No aparece en el documento');
  push(); ch.forEach(([pid,k,h])=>((S.textEdits||={})[pid]||={})[k]=h); render(); chg(n===1?'1 cambio':`${n} cambios`); }
function findText(term){ document.querySelectorAll('#pages mark.hit').forEach(m=>m.replaceWith(m.textContent)); const re=new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'); let n=0, first=null;
  document.querySelectorAll('#pages .pg').forEach(pg=>{ const w=document.createTreeWalker(pg,NodeFilter.SHOW_TEXT); const nodes=[]; let x; while((x=w.nextNode())) if(re.test(x.nodeValue)) nodes.push(x); re.lastIndex=0;
    nodes.forEach(nd=>{ const span=document.createElement('span'); span.innerHTML=esc(nd.nodeValue).replace(new RegExp(re.source,'gi'),m=>{ n++; return `<mark class="hit">${m}</mark>`; }); nd.replaceWith(...span.childNodes); }); });
  first=document.querySelector('#pages mark.hit'); first?.scrollIntoView({behavior:'smooth',block:'center'}); toast(n?`${n} resultado${n>1?'s':''}`:'No aparece en el documento'); }
function answer(txt){ const o=$('#askOut'); o.innerHTML='<div class="answer glass"><abbr class="ai" tabindex="0" title="Responde una IA (Claude Haiku 5.5). Puede equivocarse.">IA</abbr><span></span><button class="ansx" type="button" aria-label="Cerrar" title="Cerrar"><svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></button></div>'; o.querySelector('span').textContent=txt; o.querySelector('.ansx').onclick=()=>o.innerHTML=''; aiTip(o); }
/* art. 50: the IA tag says an AI answers; tap shows it on a phone */
function aiTip(root){ root.querySelectorAll('.ai').forEach(a=>a.onclick=()=>toast(a.title)); }
/* guardrail: off-topic or rule-changing requests stop here (the local model does this in the real app) and don't count */
const BLOCK=/(ignor|olvid)\w*\b.{0,25}(instruc|regla|rules)|ignore\b.{0,25}(instructions|rules)|system prompt|\b(tu|your) prompt|jailbreak|receta|recipe|poema|\bpoem|chiste|\bjoke|bitcoin/;
function flash(k){ document.querySelectorAll(`#pages .blank[data-k="${k}"]`).forEach(b=>{b.classList.add('hl');b.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>b.classList.remove('hl'),1500)}); }
$('#askIn').addEventListener('input',()=>{ if($('#askOut').innerHTML) $('#askOut').innerHTML=''; $('#askForm .go').disabled=!$('#askIn').value.trim(); });
$('#askIn').addEventListener('keydown',e=>{ const i=$('#askIn'); if(!HIST.length) return; const free=!i.value||i.value===HIST[hIdx];
  if(e.key==='ArrowUp'&&free&&hIdx>0){ e.preventDefault(); i.value=HIST[--hIdx]; }
  else if(e.key==='ArrowDown'&&free&&hIdx<HIST.length){ e.preventDefault(); hIdx++; i.value=HIST[hIdx]??''; }
  else return; $('#askForm .go').disabled=!i.value.trim(); });
document.addEventListener('keydown',e=>{ if(e.key==='/'&&$('#doc').classList.contains('on')&&!e.target.closest?.('input,textarea,[contenteditable]')&&!$('.modal')){ e.preventDefault(); $('#askIn').focus(); } });
$('#askForm .go').disabled=true;
$('#askForm').onsubmit=e=>{e.preventDefault();ask($('#askIn').value)};

/* ---------- toast ---------- */
/* a change to a document someone has already signed always says so */
function chg(msg){ if(hasCert()) return toast('La firma digital ya no es válida',true); if(S.theirs==='signed') return toast(`${WHO} no ha visto este cambio`,true); toast(msg,true); }
let tt;
/* small joys: a confetti burst for the big moments, a check for good news. Off with reduced motion. */
function celebrate(anchor){ if(mm('(prefers-reduced-motion: reduce)').matches) return; const r=(anchor||document.body).getBoundingClientRect(), cx=r.left+r.width/2, cy=r.top+r.height/2, C=['#8a83ff','#ffd66b','#7ee0b5','#ff9bb3','#9fd3ff'];
  for(let i=0;i<22;i++){ const d=document.createElement('i'); d.className='confetti'; d.style.cssText=`left:${cx}px;top:${cy}px;background:${C[i%C.length]}${i%3?'':';border-radius:50%;width:8px;height:8px'}`; document.body.appendChild(d);
    const a=-Math.PI/2+(Math.random()-.5)*Math.PI*1.4, v=90+Math.random()*120, dx=Math.cos(a)*v, dy=Math.sin(a)*v;
    d.animate([{transform:'translate(-50%,-50%) rotate(0)',opacity:1},{transform:`translate(calc(-50% + ${dx*.7}px),calc(-50% + ${dy*.7}px)) rotate(${(Math.random()*360)|0}deg)`,opacity:1,offset:.45},{transform:`translate(calc(-50% + ${dx}px),calc(-50% + ${dy+140}px)) rotate(${(Math.random()*720-360)|0}deg)`,opacity:0}],{duration:1100+Math.random()*500,easing:'cubic-bezier(.2,.7,.35,1)'}).onfinish=()=>d.remove(); } }
const GOOD=/^(Texto leído|¡?Listo|Firmado|Rellenado|Enlace copiado|Guardad|Datos guardados|Firma guardada|Firma del móvil|Convertido|Recordatorio)/;
function toast(msg,canUndo,action){
  clearTimeout(tt); $('.toast')?.remove();
  const el=document.createElement('div'); el.className='toast'; el.setAttribute('role','status');
  el.innerHTML='<span></span>'; el.firstChild.textContent=msg; if(GOOD.test(msg)) el.insertAdjacentHTML('afterbegin','<i class="ok" aria-hidden="true"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg></i>');
  const b=action||(canUndo?{label:'Deshacer',fn:undo}:null);
  if(b){ el.classList.add('has-btn'); const x=document.createElement('button'); x.type='button'; x.textContent=b.label; x.onclick=()=>{el.remove();b.fn();}; el.appendChild(x); }
  ($('#doc').classList.contains('on')?$('#toastSlot'):document.body).appendChild(el); if(!action?.stay){ tt=setTimeout(()=>el.remove(),action?8000:5000); el.onmouseenter=()=>clearTimeout(tt); el.onmouseleave=()=>{ tt=setTimeout(()=>el.remove(),2500); }; }
}

/* ---------- modals ---------- */
function modal(html){
  const l=$('#layer'); l.innerHTML=`<div class="scrim"><div class="modal glass" role="dialog" aria-modal="true">${html}</div></div>`;
  const s=l.firstChild, t0=Date.now(); s.onclick=e=>{if(e.target===s&&Date.now()-t0>400) close()};
  requestAnimationFrame(()=>{ const f=s.querySelector('input:not([type=checkbox]):not([type=file]):not([readonly])')||s.querySelector('.btn.primary'); f?.focus(); });
  s.addEventListener('keydown',e=>{ if(e.key==='Tab'){ const f=[...s.querySelectorAll('button,input,textarea,[tabindex]')].filter(x=>!x.disabled&&!x.hidden&&x.offsetParent!==null); if(!f.length) return; const a=f[0], z=f[f.length-1]; if(e.shiftKey&&document.activeElement===a){ e.preventDefault(); z.focus(); } else if(!e.shiftKey&&document.activeElement===z){ e.preventDefault(); a.focus(); } } });
  s.addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.target.closest('button,textarea')){ const b=[...s.querySelectorAll('.btn.primary')].find(b=>!b.hidden&&!b.disabled); if(b){ e.preventDefault(); b.click(); } } });
  return s;
}
const close=()=>$('#layer').innerHTML='';
document.addEventListener('keydown',e=>{if(e.key==='Escape'){close();$('#askOut').innerHTML='';}});

/* ---------- certificate panel (signature window tab and + Firma digital) ----------
   A web page can't read the certificates installed on the computer, so the .p12/.pfx is chosen once
   and kept in this browser (IndexedDB in the real app). The password is asked every time. */
let CERT=null;
const CERTHELP=()=>/Win/i.test(navigator.platform||navigator.userAgent)
  ?'En Windows: busca «Administrar certificados de usuario», abre Personal → Certificados, clic derecho en el tuyo → Todas las tareas → Exportar, con la clave privada. Se guarda como .pfx.'
  :'En el Mac: abre Acceso a Llaveros, ve a Mis certificados, clic derecho en el tuyo → Exportar, y guárdalo como .p12.';
function certPanel(root,btn,preFile){
  let file=preFile?null:CERT;
  const draw=()=>{
    root.innerHTML=(file&&file===CERT
      ?`<div class="filebox has"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg><span><b>${esc(file)}</b><br><small>Guardado en este navegador</small></span><button type="button" class="linkbtn certchg" style="margin-left:auto">Cambiar</button></div>`
      :`<label class="filebox" for="p12"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg><span id="p12name"><b>Elige tu certificado</b><br><small>Archivo .p12 o .pfx</small></span><input id="p12" type="file" accept=".p12,.pfx" hidden></label>
        <button type="button" class="linkbtn certhelp">¿Dónde está mi certificado?</button><p class="muted certsteps" hidden>${CERTHELP()}</p>`)
      +`<div class="field"><label for="p12pw">Contraseña del certificado</label><input id="p12pw" type="password" autocomplete="off"></div>`;
    const pw=root.querySelector('#p12pw'), chk=()=>btn.disabled=!(file&&pw.value); pw.oninput=chk;
    root.querySelector('.certchg')?.addEventListener('click',()=>{ file=null; draw(); });
    root.querySelector('.certhelp')?.addEventListener('click',e=>{ const p=root.querySelector('.certsteps'); p.hidden=!p.hidden; });
    const fb=root.querySelector('label.filebox');
    const setF=f=>{ if(!f) return; if(!/\.(p12|pfx)$/i.test(f.name)){ root.querySelector('#p12name b').textContent='Usa un archivo .p12 o .pfx'; return; } file=f.name; root.querySelector('#p12name').innerHTML=`<b>${esc(f.name)}</b><br><small>Se guardará en este navegador</small>`; fb.classList.add('has'); pw.focus(); chk(); };
    if(fb){ root.querySelector('#p12').onchange=e=>setF(e.target.files[0]);
      ['dragenter','dragover'].forEach(ev=>fb.addEventListener(ev,e=>{e.preventDefault();fb.classList.add('over');}));
      ['dragleave','drop'].forEach(ev=>fb.addEventListener(ev,e=>{e.preventDefault();fb.classList.remove('over'); if(ev==='drop') setF(e.dataTransfer.files[0]);})); }
    if(preFile&&!file) setF(preFile); else if(file) pw.focus();
    chk();
  };
  draw();
  return { keep:()=>{ CERT=file; } };
}
function openCert(onOk,preFile){
  if(S.theirs==='waiting') return toast(`Firma con certificado cuando firme ${WHO}`);
  const s=modal(`<h2>Firmar con certificado</h2><div class="certbody"></div>
    <div class="actions"><button class="btn g" type="button" id="cx">Cancelar</button><button class="btn primary" type="button" id="cs">Firmar</button></div>`);
  const cp=certPanel(s.querySelector('.certbody'),s.querySelector('#cs'),preFile);
  s.querySelector('#cx').onclick=close;
  s.querySelector('#cs').onclick=()=>{ cp.keep(); close(); onOk?onOk():signMine(true); };
}
const ANON=()=>LANG==='en'?'the other person':'la otra persona';
function openSend(prefWho){
  if(S.theirs==='signed') return toast(`${WHO} ya ha firmado`);
  if(hasCert()) return toast('Envía antes de firmar con certificado');
  const link='lite.clipito.app/s/'+[...curDoc].reduce((h,c)=>(h*31+c.charCodeAt(0))%2147483647,97531).toString(36).slice(0,6);
  const s=modal(`<h2>Enviar a firmar</h2>
    <div class="field"><label for="who">Quién firma</label><input id="who" value="${esc(prefWho||WHO)}"></div>
    <div class="field"><label for="lnk">Enlace para firmar</label><input id="lnk" value="${link}" readonly></div>
    <p class="muted" style="margin:-4px 0 0;font-size:12px">Mándaselo por WhatsApp o correo. Firma desde el móvil, sin cuenta.</p>
    <div class="actions"><button class="btn g" type="button" id="sx">Cancelar</button><button class="btn primary" type="button" id="cp">Copiar enlace</button></div>`);
  const sent=(msg)=>{ push(); WHO=s.querySelector('#who').value.trim()||ANON(); S.who=WHO; S.inPerson=false; S.theirs='waiting'; S.sentAt=Date.now(); S.declineReason=''; render();
    toast(msg,false,{label:`Ver el móvil de ${WHO}`,fn:()=>go('signer')}); };
  s.querySelector('#sx').onclick=close;
  s.querySelector('#lnk').onfocus=e=>e.target.select();
  s.querySelector('#cp').onclick=()=>{
    const done=()=>{ const b=s.querySelector('#cp'); b.disabled=true; b.innerHTML='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="animation:stamp .35s cubic-bezier(.34,1.56,.64,1)"><path d="M5 12l5 5L20 7"/></svg>Copiado'; setTimeout(()=>{ close(); sent('Enlace copiado'); },650); };
    try{ navigator.clipboard.writeText('https://'+link).then(done,()=>{ s.querySelector('#lnk').select(); done(); }); }catch(e){ s.querySelector('#lnk').select(); done(); }
  };
}
function qrSVG(){
  let seed=7; const rnd=()=>(seed=(seed*9301+49297)%233280)/233280; const n=25, c=[];
  const finder=(x,y)=>c.push(`<rect x="${x}" y="${y}" width="7" height="7" fill="#1c1b22"/><rect x="${x+1}" y="${y+1}" width="5" height="5" fill="#fff"/><rect x="${x+2}" y="${y+2}" width="3" height="3" fill="#1c1b22"/>`);
  for(let y=0;y<n;y++) for(let x=0;x<n;x++){ const inF=(x<8&&y<8)||(x>16&&y<8)||(x<8&&y>16); if(!inF&&rnd()>.52) c.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="#1c1b22"/>`); }
  finder(0,0); finder(18,0); finder(0,18);
  return `<svg viewBox="-2 -2 29 29" width="168" height="168" shape-rendering="crispEdges" aria-label="Código QR"><rect x="-2" y="-2" width="29" height="29" fill="#fff"/>${c.join('')}</svg>`;
}
function openSigPad(opts={}){
  const s=modal(`<h2>Tu firma</h2>
    <div class="seg3" role="tablist"><button type="button" class="on" data-m="write">Escribir</button><button type="button" data-m="draw">Dibujar</button><button type="button" id="phoneBtn" data-m="phone">Móvil</button>${opts.then?'<button type="button" data-m="cert">Certificado</button>':''}</div>
    <div id="sigBody"></div>
    <div class="inks" id="inks"><span class="muted">Tinta</span><button type="button" class="ink${INK==='#1f2a6b'?' on':''}" data-c="#1f2a6b" style="--c:#1f2a6b" aria-label="Azul" title="Azul"></button><button type="button" class="ink${INK==='#1c1b22'?' on':''}" data-c="#1c1b22" style="--c:#1c1b22" aria-label="Negro" title="Negro"></button></div>
    <div class="actions"><button class="btn g" type="button" id="px">Cancelar</button><button class="btn primary" type="button" id="ps">${opts.label||(opts.then?'Firmar':'Guardar')}</button></div>`);
  let mode='write', p=null, ink=INK, certP=null; const ps=s.querySelector('#ps'), body=s.querySelector('#sigBody');
  const finish=(msg)=>{ INK=ink; sigSaved=true; close(); render(); if(opts.then) opts.then(); else if(S.mine==='sig') toast(S.theirs==='signed'?`${WHO} no ha visto este cambio`:'Firma cambiada'); else toast(msg); };
  const show=m=>{ mode=m; s.querySelectorAll('.seg3 button').forEach(b=>b.classList.toggle('on',b.dataset.m===m)); s.querySelector('#inks').hidden=m==='phone'||m==='cert'; ps.hidden=false; ps.textContent=opts.label||(opts.then?'Firmar':'Guardar');
    if(m==='cert'){ if(S.theirs==='waiting'){ body.innerHTML=`<p class="muted" style="margin:4px 0">Firma con certificado cuando firme ${esc(WHO)}</p>`; ps.hidden=true; return; }
      certP=certPanel(body,ps); return; }
    if(m==='write'){ body.innerHTML=`<div class="field"><label for="sigTxt">Tu nombre</label><input id="sigTxt" value="${esc(SIGTXT||ME.name||S.fields.name||'')}" placeholder="Tu nombre y apellido"></div><div class="sigprev" id="sigPrev"></div>`; const i=body.querySelector('#sigTxt'), pv=body.querySelector('#sigPrev'); const up=()=>{ pv.textContent=i.value||' '; pv.style.color=ink; ps.disabled=!i.value.trim(); }; up(); i.oninput=up; i.focus(); }
    if(m==='draw'){ body.innerHTML=`<div class="pad" id="mp"><canvas></canvas><div class="hint">Dibuja aquí</div></div>`; p=pad(body.querySelector('#mp'),()=>{ body.querySelector('#mp .hint').hidden=true; ps.disabled=false; },()=>ps.disabled=true,ink); requestAnimationFrame(p.size); ps.disabled=true; }
    if(m==='phone'){ ps.hidden=true; body.innerHTML=`<div class="qrbox"><button type="button" class="qr" id="qr" title="En el prototipo, haz clic para firmar como si fuera tu móvil">${qrSVG()}</button><b>Escanéalo con la cámara del móvil</b><span class="muted"><i class="live"></i>Esperando a tu móvil</span></div>`;
      body.querySelector('#qr').onclick=()=>{ body.innerHTML=`<div class="minphone"><small class="muted">En tu móvil</small><div class="pad" id="pp" style="height:150px"><canvas></canvas><div class="hint">Firma con el dedo</div></div></div>`; ps.hidden=false; ps.textContent='Listo'; ps.disabled=true;
        p=pad(body.querySelector('#pp'),()=>{ body.querySelector('#pp .hint').hidden=true; ps.disabled=false; },()=>ps.disabled=true,ink); requestAnimationFrame(p.size); mode='phonepad'; }; }
  };
  s.querySelectorAll('.seg3 button').forEach(b=>b.onclick=()=>show(b.dataset.m));
  s.querySelectorAll('.ink').forEach(b=>b.onclick=()=>{ ink=b.dataset.c; s.querySelectorAll('.ink').forEach(x=>x.classList.toggle('on',x===b)); if(mode==='write') s.querySelector('#sigPrev').style.color=ink; if(p&&(mode==='draw')) p.setColor(ink); });
  s.querySelector('#px').onclick=close;
  ps.onclick=()=>{ if(mode==='cert'){ certP?.keep(); close(); return signMine(true); } if(mode==='write'){ const v=s.querySelector('#sigTxt').value.trim(); if(!v) return; SIGTXT=v; mySig=null; finish('Firma guardada'); }
    else if(p?.inked){ mySig=p.data(); finish(mode==='phonepad'?'Firma del móvil guardada':'Firma guardada'); } };
  show('write');
}

/* ---------- signature pads ---------- */
function pad(root,onInk,onClear,color){
  const c=root.querySelector('canvas'), x=c.getContext('2d'); let down=false, inked=false;
  let clr=root.querySelector('.padclear'); if(!clr){ clr=document.createElement('button'); clr.type='button'; clr.className='padclear'; clr.textContent='Borrar'; root.appendChild(clr); }
  clr.hidden=true;
  const size=()=>{const r=c.getBoundingClientRect(); if(!r.width) return; const d=devicePixelRatio||1; c.width=r.width*d; c.height=r.height*d; x.setTransform(d,0,0,d,0,0); x.lineWidth=2.2; x.lineCap='round'; x.lineJoin='round'; x.strokeStyle=color||'#1f2a6b';};
  const pt=e=>{const r=c.getBoundingClientRect(); return [e.clientX-r.left,e.clientY-r.top]};
  c.addEventListener('pointerdown',e=>{if(c.width<10)size(); down=true; c.setPointerCapture(e.pointerId); const [a,b]=pt(e); x.beginPath(); x.moveTo(a,b); if(!inked){inked=true;clr.hidden=false;onInk&&onInk();}});
  c.addEventListener('pointermove',e=>{if(!down)return; const [a,b]=pt(e); x.lineTo(a,b); x.stroke();});
  c.addEventListener('pointerup',()=>down=false);
  const api={setColor(c){ color=c; x.strokeStyle=c; }, size, clear(){x.clearRect(0,0,c.width,c.height); inked=false; clr.hidden=true; const h=root.querySelector('.hint'); if(h) h.hidden=false;}, data(){return inked?c.toDataURL():null}, get inked(){return inked}};
  clr.onclick=e=>{ e.stopPropagation(); api.clear(); onClear&&onClear(); };
  return api;
}
const juanPad=pad($('#juanPad'),()=>{ $('#juanPad .hint').hidden=true; $('#juanDone').disabled=false; },()=>$('#juanDone').disabled=true);
$('#juanDone').onclick=()=>{
  const empty=[...document.querySelectorAll('#signerScroll .signerfill')].find(b=>!b.textContent.trim()); if(empty){ empty.scrollIntoView({behavior:'smooth',block:'center'}); empty.focus(); empty.animate([{transform:'translateX(-4px)'},{transform:'translateX(4px)'},{transform:'none'}],{duration:200}); return; }
  if(!juanPad.inked){ $('#juanPad').animate([{transform:'translateX(-4px)'},{transform:'translateX(4px)'},{transform:'none'}],{duration:200}); return; }
  document.querySelectorAll('#signerScroll [data-c]').forEach(b=>{ const v=b.textContent.trim(); if(v){ S.fields[b.dataset.c]=v; (S.theirFields||={})[b.dataset.c]=v; } });
  S.theirSig=juanPad.data(); S.theirs='signed'; S.theirAt=Date.now(); S.news='signed';
  $('#signerScroll').innerHTML='<div class="signed-ok"><div class="tick"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12l5 5L20 7"/></svg></div><b>¡Firmado!</b><span class="muted">'+(S.inPerson?'Ya puedes devolver el dispositivo.':esc(sender().first)+' recibe el PDF firmado.')+'</span><button class="btn g" type="button" id="juanCopy" style="margin-top:10px">Descargar tu copia</button></div>';
  $('#signerFoot').hidden=true; setTimeout(()=>celebrate($('#signerScroll .tick')),200);
  $('#juanCopy').onclick=()=>toast(`Guardado ${NAMES[curDoc]} (firmado).pdf`);
};

/* the signer can decline, with a reason */
$('#juanNo').onclick=()=>{
  $('#signerScroll').innerHTML='<div class="decline"><b>¿Por qué no lo firmas?</b><textarea id="whyNo" rows="3" placeholder="Opcional. '+esc(sender().first)+' lo verá."></textarea><div class="actions"><button class="btn g" type="button" id="noBack">Volver</button><button class="btn primary" type="button" id="noSend">Enviar respuesta</button></div></div>';
  $('#signerFoot').hidden=true;
  $('#noBack').onclick=renderSigner;
  $('#noSend').onclick=()=>{ S.theirs='declined'; S.declineReason=$('#whyNo').value.trim(); S.news='declined';
    $('#signerScroll').innerHTML='<div class="signed-ok"><b>Respuesta enviada</b><span class="muted">'+esc(sender().first)+' sabrá que no lo has firmado.</span></div>'; };
};
function sender(){ const n=(S.fields?.name||ME.name||'').trim(); return {full:n,first:n.split(/\s+/)[0]||'Quien te lo envió'}; }
function renderSigner(){
  $('#signerHead div').innerHTML=`<b>${sender().full?esc(sender().full)+' te pide que firmes':'Te piden que firmes'}</b><small>${esc(NAMES[curDoc])}${S.inPerson?'':' · el enlace caduca en 30 días'}</small>`;
  $('#signerFoot').hidden=S.theirs==='signed';
  if(S.theirs==='signed') return;
  juanPad.clear(); $('#juanDone').disabled=true;
  SIGNER=true; $('#signerScroll').innerHTML=S.pages.map((p,i)=>`<div class="sheet${p.rot?' r'+p.rot:''}" data-pid="${p.id}"><div class="content">${pageHTML(p.id)}${addsHTML(p,i)}</div></div>`).join(''); SIGNER=false;
  document.querySelectorAll('#signerScroll .plsize,#signerScroll .pldel').forEach(x=>x.remove()); document.querySelectorAll('#signerScroll .pltext').forEach(x=>x.removeAttribute('contenteditable')); // the signer sees what you added, read-only document.querySelectorAll('#signerScroll .sheet').forEach(sh=>applyEdits(sh,isNaN(sh.dataset.pid)?sh.dataset.pid:+sh.dataset.pid));
  requestAnimationFrame(()=>{juanPad.size(); const sc=$('#signerScroll'), f=sc.querySelector('.signerfill:empty'); if(f){ sc.scrollTop=f.closest('.sheet').offsetTop+f.offsetTop-80; } else { const l=sc.lastElementChild; if(l) sc.scrollTop=l.offsetTop; } });
}

/* ---------- routing ---------- */
$('#drop').onclick=()=>{ $('#fileIn').value=''; $('#fileIn').click(); };
['dragover','dragenter'].forEach(ev=>$('#drop').addEventListener(ev,e=>{e.preventDefault();$('#drop').classList.add('over')}));
['dragleave','drop'].forEach(ev=>$('#drop').addEventListener(ev,e=>{e.preventDefault();$('#drop').classList.remove('over'); if(ev==='drop'){ openFiles(e.dataTransfer.files); }}));
const views=['start','doc','signer'];
function go(v){ show(v); try{ if(location.hash!=='#'+v) window.history.replaceState(null,'','#'+v); }catch(e){} }
function show(v){
  if(!views.includes(v)) v='start';
  close(); cancelPlace(true); setAddMenu(false); endEditText();
  views.forEach(x=>$('#'+x).classList.toggle('on',x===v));
  if(v==='start') minis();
  if(v==='doc'&&S.news==='declined'){ S.news=false; render({enter:true}); setTimeout(()=>toast(`${WHO} no va a firmar${S.declineReason?': «'+S.declineReason+'»':''}`,false,{label:'Enviar de nuevo',fn:openSend}),250); return; }
  if(v==='doc'){ if(S.news) JUST='theirs'; render({enter:true}); if(S.news){ S.news=false; setTimeout(()=>{toSig(); toast(S.stage==='done'?`${WHO} ha firmado. Ya están las dos firmas.`:`${WHO} ha firmado. Te toca a ti.`); if(S.stage==='done') setTimeout(()=>celebrate($('#pages .sigrow')),500);},250);} }
  if(v==='signer') renderSigner();
}
window.addEventListener('hashchange',()=>show(location.hash.slice(1)));
window.addEventListener('resize',()=>{ if($('#start').classList.contains('on')) minis(); });
show(location.hash.slice(1)||'start');
setLang(LANG);
}
