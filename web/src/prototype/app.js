import { register, run } from '../actions.js';
import { captureError } from '../sentry.js';
import { track } from '../pending.js';
import { startAsk, pageLines, documentText, translateDocument, forgetOwnKey, forgetConversations, showConversation, openChat, foldChat, foldThread, chatNote, hasOwnKey, quoteList, askNow, showNext, chatQuestion, isChatAsking, NEXT_EN, chatLanguage } from '../ask/index.js';
import { startFill, applyEdits as editedItems, FILL_EN, FILL_PATTERNS, AUTOFILL } from '../fill/index.js';
import { startDownload, DOWNLOAD_EN, DOWNLOAD_PATTERNS } from '../download/index.js';
import '../download/download.css';
import { shrinkToFit, findPageText, findPageReading, findSignSpots, isDocument, convertDocument, BAD_IMAGE, HEIC_UNSUPPORTED, openPdf, addPdf, reopenPdf, hasSource, isSignedSource, sourceIds, pageSize, buildPdfBytes, prepareExport, compressedSize, drawCompression, plainName, saveDownload, DAMAGED, NOT_PDF, PASSWORD_CANCELLED } from '../pdf/index.js';
import { mountPage, mountMini } from '../pdf/view.js';
import { PDF_EN, CONVERTER_WAKING, CONVERT_MESSAGES, DAMAGED_OPEN, DAMAGED_ADD } from '../pdf/strings.js';
import '../pdf/pdf.css';
import { isMark, markHTML, markStyle, drawMark } from '../sign/index.js';
import { setupSigning, changeSignature, signForMe, isSigning, showSignPreview, recallSigning, rememberSignature, rememberInitials, rememberStamp, stampSpec, stampArt, stampWidth, STAMP_INKS, forgetSigning, syncTextBar, textAttrs, pdfItems, findSignSite, askSignSite, isEmptySpot, keyOf, parseKey, boxFrom, touches, toggleKey, moveGroup, removeMany, fitPlaced, fitCertificateStamp, askItems, sideForFill, endQuestion, signSpotAt, signAtSpot, theirSpotAt, claimSide, revealSite, revealEl } from '../sign/index.js';
import { SIGN_EN, SIGN_PATTERNS } from '../sign/strings.js';
import { installCursors, setHighlightColor, setInkColor, buttonImage, HL_COLORS, hlRgba, INK_COLORS } from '../sign/index.js';
import { plusKey, plusLetter, isSticky, pickTool, toolStatus } from './plus-keys.js';
import { watchVersion } from '../version.js';
import '../sign/sign.css';
import { sweepPage, fillIn, drawSignature, glow, animate, scrollBehavior } from '../motion/index.js';
import '../motion/motion.css';
import { setupCertificate, openCertificate, askCertificate, isAskingCertificate, certificatePanel, findSignedPdf, rememberSignedPdf, noticeChange, findCertificateSummary, forgetCertificate, isCertificateName, CERT_EN } from '../certificate/index.js';
import { RESIGN } from '../certificate/strings.js';
import { listFiles, saveFile, renameFile, removeFile, restoreFile, removeUnusedSources, forgetFiles, saveSignedCopy, findSignedCopy, saveConversation, findConversation, recordOf, docOf } from '../files/index.js';
import { startSend, startSigning, loadShared, forgetSends, hasSends, recordPdf, SEND_EN, SEND_PATTERNS, SIGNING_PROBLEMS, SIGNING_FAILED } from '../send/index.js';
import '../send/send.css';
import { showStatus, STATUS_EN, OPENING, OPENING_PHOTO, CONVERTING as CONVERTING_TO_PDF, CONVERT_HINT, READING_TEXT, PHOTO_HINT, LONG_HINT, PREPARING_PDF, COMPRESSING, LOCKING, PREPARING_IMAGES, PREPARING_RECORD } from '../status/index.js';
import '../status/status.css';
import { setupReveal } from '../reveal/index.js';

/* The prototype script, moved as is into one module. The state and the functions stay in this closure;
   what changed: the main button and the ask box run their actions through run(), and the actions are registered at the end. */
export function start(){
const $ = s => document.querySelector(s);
const mm = q => typeof matchMedia==='function'?matchMedia(q):{matches:false};
const ME = {name:'', dni:'', address:'', email:'', phone:'', iban:''};
let fx = null; // the fill module (Rellenar por mí on real PDFs, Tus datos), started at the end
const EX={name:'Laura Martín Ruiz',dni:'12345678Z',address:'Calle del Pez 14, 28004 Madrid',email:'laura@correo.es',phone:'600 000 000',iban:'ES00 0000 0000 0000 0000 0000'};
let mySig = null, SIGTXT='', INK='#1f2a6b', sigSaved=false, WHO='Juan';
let today = new Date().toLocaleDateString('es-ES',{day:'numeric',month:'long',year:'numeric'});

const S = {
  pages:[{id:1,rot:0},{id:2,rot:0},{id:3,rot:0}],
  fields:{name:'',dni:'',address:'',email:'',date:''},
  stage:'fill', mine:'ghost', theirs:'none', theirSig:null, annex:false, openedAt:Date.now()
};
/* Undo and redo of the open document. Each entry is { s: the state, name: the document's name }, so a rename undoes too.
   Every document keeps its own history for the visit (HISTORY while another one is open), up to MAX_UNDO changes. */
let past=[], future=[];
const snap=()=>JSON.parse(JSON.stringify(S));
let depth=0;
const MAX_UNDO=1000;
const HISTORY={}, DOCNUM={}; let docNums=0;
const entry=()=>({s:snap(),name:NAMES[curDoc]});
const push=()=>{ past.push(entry()); future=[]; depth++; if(past.length>MAX_UNDO) past.shift();};
/* Changes done and not undone; unlike past.length it keeps counting after past drops its oldest entries.
   Each document counts in its own range, so Deshacer todo of a request made in another document undoes nothing here. */
const undoDepth=()=>(DOCNUM[curDoc]??=++docNums)*1e6+depth;
const EXT=['theirs','theirSig','theirAt','sentAt','declineReason','news','who','theirFields','record'];
/* KEPT: what no undo takes back, the side the person chose and whether the document has had their signature (see sign/). */
const KEPT=['side','signedOnce'];
const restoreS=h=>{ const keep={}; if(S.theirs&&S.theirs!=='none') EXT.forEach(k=>keep[k]=S[k]); KEPT.forEach(k=>{ if(S[k]!==undefined) keep[k]=S[k]; }); Object.keys(S).forEach(k=>delete S[k]); Object.assign(S,h,keep); if(S.theirFields) S.fields={...S.fields,...S.theirFields}; WHO=S.who||'Juan'; render(); };
/* An entry back on screen: its name too, in the title, the card and Archivos. */
const restore=h=>{ if(h.name!==undefined&&h.name!==NAMES[curDoc]){ NAMES[curDoc]=h.name; $('#fname').textContent=h.name; renameReal(curDoc); } restoreS(h.s); };
const undo=()=>{ const h=past.pop(); if(!h) return toast('Nada que deshacer'); depth--; future.push(entry()); restore(h); toast(S.theirs==='signed'?`Deshecho · ${WHO} no ha visto este cambio`:'Deshecho',false,{label:'Rehacer',fn:redo}); };
const redo=()=>{ const h=future.pop(); if(!h) return toast('Nada que rehacer'); past.push(entry()); depth++; restore(h); toast('Rehecho',true); };
/* Undoes n entries in a row with one «Deshecho» notice. */
const undoSteps=n=>{ if(n<=0||!past.length) return toast('Nada que deshacer'); let h; for(let i=0;i<n&&past.length;i++){ h=past.pop(); depth--; future.push(entry()); restore(h); } toast(S.theirs==='signed'?`Deshecho · ${WHO} no ha visto este cambio`:'Deshecho',false,{label:'Rehacer',fn:redo}); };

/* ---------- page content ---------- */
const esc=v=>String(v).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let EDIT=false, JUST=null;
const blank=k=>EDIT&&!S.fields[k]&&S.filledOnce&&NEED.some(([n])=>n===k)?`<span class="blank missing" data-k="${k}" contenteditable="plaintext-only" spellcheck="false" title="${LANG==='en'?'Missing detail':'Falta este dato'}"></span>`:EDIT?`<span class="blank" data-k="${k}" contenteditable="plaintext-only" spellcheck="false">${S.fields[k]?esc(S.fields[k]):''}</span>`:`<span class="blank" data-k="${k}">${S.fields[k]?esc(S.fields[k]):'&nbsp;'}</span>`;
const IMGP={};
/* a copy of a page (duplicate_pages) has the id of its original with ~ and a number after it: it draws like the original */
const baseOf=id=>{ const t=String(id), k=t.indexOf('~'); if(k<0) return id; const b=t.slice(0,k); return /^\d+$/.test(b)?+b:b; };
function pageHTML(id){
  id=baseOf(id);
  if(String(id).includes(':')) return '<div class="pg"></div>'; // a real PDF page: view.js draws it
  if(String(id).startsWith('imgp')) return `<div class="pg imgpg"><img src="${IMGP[id]}" alt=""></div>`;
  if(id===1) return `<div class="pg">
    <h1>CONTRATO DE PRESTACIÓN DE SERVICIOS</h1>
    <h2>REUNIDOS</h2>
    <p>De una parte, <b>EL CLIENTE</b>: Estudio Pérez, S.L., con CIF B87654321, representada por D. Juan Pérez Gómez, con DNI ${blank('cdni')}.</p>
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
    if(S.mine==='ghost') mine=sigInner('ghost');
    if(S.mine==='sig') mine=sigInner(JUST==='mine'?'write':'');
    if(S.mine==='cert'&&!hasPlacedCert()) mine=`<div class="cert ${JUST==='mine'?'stamp':''}">${certText()}</div>`;
    let theirs='';
    if(S.theirs==='signed') theirs=S.theirSig?`<span class="sig ${JUST==='theirs'?'write':''}"><img src="${S.theirSig}" alt="Firma de ${esc(WHO)}"></span>`:`<span class="sig ${JUST==='theirs'?'write':''}">J. Pérez</span>`;
    return `<div class="pg">
      <h2>QUINTA. CONFIDENCIALIDAD</h2><p>Las partes guardarán reserva sobre la información que conozcan por razón de este contrato.</p>
      <h2>SEXTA. LEY Y JURISDICCIÓN</h2><p>Este contrato se rige por la ley española. Las partes se someten a los juzgados de Madrid.</p>
      <p style="margin-top:2em">En Madrid, a ${blank('date')}</p>
      <div class="sigrow">
        <div class="sigbox">${theirs}<span class="lbl">Fdo. El cliente</span></div>
        <div class="sigbox" ${S.mine==='ghost'?(LANG==='en'?'data-act="sign" title="Press to sign here"':'data-act="sign" title="Pulsa para firmar aquí"'):(S.mine==='sig'||S.mine==='cert')&&EDIT?(LANG==='en'?'data-act="resign" title="Change your signature"':'data-act="resign" title="Cambiar tu firma"'):''}>${mine}<span class="lbl">Fdo. El profesional</span></div>
      </div></div>`;
  }
  if(id===4||String(id).startsWith('annex')) return `<div class="pg"><h1>ANEXO I</h1><h2>Calendario de entregas</h2>
    <p>Semana 2: propuesta de diseño.</p><p>Semana 6: primera versión.</p><p>Semana 10: entrega final.</p></div>`;
  if(String(id).startsWith('blank')) return '<div class="pg"></div>';
  if(id==='nda') return `<div class="pg"><h1>ACUERDO DE CONFIDENCIALIDAD</h1><p>Entre Estudio Pérez, S.L. y Laura Martín Ruiz.</p><h2>1. Información confidencial</h2><p>Toda información técnica o comercial que una parte comparta con la otra.</p><h2>2. Duración</h2><p>Dos años desde la firma.</p><div class="sigrow"><div class="sigbox"><span class="sig">J. Pérez</span></div><div class="sigbox"><span class="sig">Laura Martín</span></div></div></div>`;
}
/* a preview with nothing saved shows the empty spot, never a name typed for the person (#196): the sample's own line says «Firma aquí»,
   and a preview of sign/ leaves the words to its «Firma aquí» tab (cue false) */
const ownSig=(d=S)=>d?.sigCopy||{png:mySig,text:SIGTXT,ink:INK}; // a document keeps its own copy of the signature once the saved one is erased (Borrar firma)
function sigInner(cls,cue=true){ if(cls!=='ghost'&&S.sigCopy){ const o=S.sigCopy; return o.png?`<span class="sig ${cls}"><img src="${o.png}" alt="Tu firma"></span>`:`<span class="sig ${cls}" style="color:${o.ink}">${esc(o.text||'')}</span>`; } if(cls==='ghost'&&!mySig&&!SIGTXT) return cue?`<span class="sig ghost sigempty cue"><span class="signpill">${IC.pen}<span>${LANG==='en'?'Sign here':'Firma aquí'}</span></span></span>`:'<span class="sig ghost sigempty"></span>'; return mySig?`<span class="sig ${cls}"><img src="${mySig}" alt="Tu firma"></span>`:`<span class="sig ${cls}" style="color:${INK}">${esc(SIGTXT||ME.name||S.fields?.name||(LANG==='en'?'Your signature':'Tu firma'))}</span>`; }

/* ---------- render ---------- */
/* Functions that come later: change a value to true to show one again. */
const LATER={send:true,phone:true,cert:true};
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
  del:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  up:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  down:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg>'
};
let lastLabel='', send=null; // send: the send module, started at the end
/* Enviar in the top bar: shown with a real PDF, with the state of its send; the main button takes over when sending is the next step */
function paintSend(){ const b=$('#sendBtn'); b.hidden=!LATER.send||!isReal()||mainMode==='send'||SIGNER?.key===curDoc; if(!b.hidden) send?.paintButton(b); }
/* whether the document has a site for the other person can only be read asynchronously: when the answer changes the buttons are drawn again */
function refreshSend(){ send?.refresh().then(changed=>{ if(changed&&isReal()){ setMain(); paintSend(); $('#dlSplit').hidden=mainMode==='download'; } },()=>{}); }
function needNow(){ return isReal()?(fx?fx.needed(S):[]):curDoc!=='nda'&&pageOf(1)?NEED:[]; }
function missingN(){ return S.photo?0:isReal()?(fx?fx.missing(S).length:0):needNow().filter(([k])=>!S.fields[k]).length; }
function setMain(){
  $('#noSign').hidden=!signingHere();
  if(signingHere()) return setSignerMain();
  $('#signToo').dataset.m='sign';
  const done=S.stage==='done', n=missingN();
  /* signed while blanks of hers are still empty: the chat does not say «Firmado» as if all was done, and Rellenar por mí stays beside the button (QA 17 Dec) */
  const early=done&&!S.photo&&n>0&&isReal()&&SIGNER?.key!==curDoc;
  mainMode=S.photo?'download':done?'download':S.stage==='fill'&&n===0?'sign':S.stage==='sign'&&n>0&&S.filledOnce?'missing':S.stage;
  if(!LATER.send&&mainMode==='send') mainMode='download';
  if(mainMode==='download'&&!S.photo&&send?.offersSend()&&SIGNER?.key!==curDoc) mainMode='send'; // I signed and the document has another site: sending is the next step
  const L={fill:['Rellenar por mí',IC.spark],sign:['Firmar por mí',IC.spark],missing:[n===1?'Falta 1 dato':`Faltan ${n} datos`,IC.pen],send:[send?send.mainText():'Enviar',IC.send],download:['Descargar',IC.dl]}[mainMode];
  $('#signToo').hidden=mainMode!=='missing'&&!early;
  if(early){ const t=$('#signToo'); t.dataset.m='fill'; t.setAttribute('aria-label','Rellenar por mí'); t.querySelector('span').textContent='Rellenar por mí'; }
  else if(SIGNER?.key!==curDoc){ const t=$('#signToo'); t.setAttribute('aria-label','Firmar por mí'); t.querySelector('span').textContent='Firmar por mí'; } // details missing: Firmar por mí stays at hand next to Faltan N datos
  $('#main').innerHTML=L[1]+'<span>'+L[0]+'</span>'; $('#main').title={fill:'Rellena los huecos con tus datos',sign:'Pone tu firma donde toca',missing:'Ir al primer hueco vacío',send:'Enviar para que firme',download:'Elige cómo descargarlo'}[mainMode];
  /* the new label slides in only on a page that is shown: a hidden tab does not run the animation, and its first frame would leave the pill empty when it comes back (QA 16 Dec, 05-normas) */
  $('#main').classList.remove('swap'); if(lastLabel&&lastLabel!==L[0]&&document.visibilityState==='visible'){ void $('#main').offsetWidth; $('#main').classList.add('swap'); }
  lastLabel=L[0];
  const gaveBack=Boolean(SIGNER?.done&&SIGNER.key===curDoc); /* she signed a document sent to her: «¡Firmado!» said it; the chat offers no next step (no Enviar) */
  showNext(mainMode,{lacking:early,signed:signedNow(),canSend:LATER.send&&!gaveBack,photo:!!S.photo||gaveBack,theirs:isReal()&&mainMode!=='fill'?S.theirs:'',who:S.who}); if(DPROMPT) $('#askIn').placeholder=DPROMPT; /* a detail asked in the box keeps its own text */ $('.ask').classList.toggle('first',mainMode==='fill'&&!S.filledOnce); /* the box says the next step; before the first one it is the thing to look at */
}
/* her signature is on the document now: the sample's signature row, a signature or certificate placed on a page, or the PDF signed
   with her certificate. The stage alone does not say it: «done» outlives a signature that went with a deleted page, and the chat
   must not say «Firmado» then */
function signedNow(){ return (!isReal()&&(S.mine==='sig'||S.mine==='cert')&&pageOf(3)>0)||S.pages.some(p=>p.adds?.some(a=>a.t==='sig'||a.t==='cert'))||(isReal()&&(isSignedSource(S.pages)||!!findSignedPdf(docKey(),curDoc))); }
function toMissing(){ const b=document.querySelector('#pages .blank.missing')||[...document.querySelectorAll('#pages .blank[data-k]')].find(x=>!x.textContent.trim()&&NEED.some(([n])=>n===x.dataset.k)); if(!b) return; b.scrollIntoView({behavior:scrollBehavior(),block:'center'}); b.classList.add('hl'); setTimeout(()=>b.classList.remove('hl'),1500); b.focus(); }
const SELP=new Set(); let lastPick=null;
function paintPicks(){ document.querySelectorAll('#rail .thumb').forEach(t=>{ t.classList.toggle('picked',SELP.has(t.dataset.id)); t.setAttribute('aria-selected',SELP.has(t.dataset.id)); }); }
function clearPicks(){ if(!SELP.size) return; SELP.clear(); lastPick=null; paintPicks(); }
function pickPage(i,range){ const id=String(S.pages[i].id); if(range&&lastPick!==null){ const a=Math.min(lastPick,i), b=Math.max(lastPick,i); for(let k=a;k<=b;k++) SELP.add(String(S.pages[k].id)); } else { SELP.has(id)?SELP.delete(id):SELP.add(id); } lastPick=i; paintPicks(); }
function pickedIdx(){ return S.pages.map((p,i)=>SELP.has(String(p.id))?i:-1).filter(i=>i>=0); }
function rotIdx(idx,deg=90){ if(idx.length<2) return rotate(idx[0]??0,deg); push(); idx.forEach(i=>S.pages[i].rot=(S.pages[i].rot+deg)%360); render();
  idx.forEach(i=>animate(document.querySelectorAll('#pages .sheet')[i]?.firstElementChild,[{rotate:`-${deg}deg`,scale:.85,opacity:.5},{rotate:'0deg',scale:1,opacity:1}],{duration:380,easing:EO,composite:'add'}));
  chg(`${idx.length} páginas giradas`); }
function delIdx(idx){ idx=idx.filter(i=>S.pages[i]); if(!idx.length) return; if(idx.length===1) return del(idx[0]); if(idx.length>=S.pages.length) return toast('Un PDF necesita al menos una página');
  push(); const n=idx.length; S.pages=S.pages.filter((p,i)=>!idx.includes(i)); SELP.clear(); lastPick=null; render(); chg(`${n} páginas borradas`); }
function render(opts={}){
  const before={}; document.querySelectorAll('#rail .thumb').forEach(t=>before[t.dataset.id]=t.getBoundingClientRect().top);
  $('#doc').classList.toggle('quiet',!opts.enter);
  const pg=$('#pages'), rail=$('#rail'), keepY=opts.enter?null:pg.scrollTop; pg.innerHTML=''; rail.innerHTML=''; // the pages are drawn again where they were: placing something never moves the view
  S.pages.forEach((p,i)=>{
    const sh=document.createElement('div'); sh.className='sheet'+(p.rot&&!p.src?' r'+p.rot:''); EDIT=true; sh.innerHTML=`<div class="content">${p.src?'':pageHTML(p.id)}</div>`; EDIT=false; if(p.src){ realSheet(sh,p); fx?.decorate(sh,p,S); } applyEdits(sh,p.id); sh.firstElementChild.insertAdjacentHTML('beforeend',addsHTML(p,i)); pg.appendChild(sh); if(S.pages.length>1) pg.insertAdjacentHTML('beforeend',`<div class="pnum" aria-hidden="true">${i+1} / ${S.pages.length}</div>`);
    const t=document.createElement('div'); t.className='thumb'; t.draggable=true; t.dataset.i=i; t.dataset.id=p.id; sh.dataset.id=p.id;
    const needsSig=p.id===3&&S.mine!=='sig'&&S.mine!=='cert';
    t.innerHTML=`${needsSig?'<i class="tdot" title="Falta tu firma"></i>':''}${p.src?'<div class="mini"></div>':`<div class="mini" style="${p.rot?`transform:rotate(${p.rot}deg)${p.rot%180?' scale(.77)':''}`:''}"><div>${pageHTML(p.id)}</div></div>`}<small>${i+1}</small>
      <div class="tools"><button type="button" data-rot="${i}" aria-label="Girar página ${i+1}" title="Girar">${ico.rot}</button><button type="button" data-del="${i}" aria-label="Borrar página ${i+1}" title="Borrar">${ico.del}</button>${i?`<button type="button" data-up="${i}" aria-label="Subir página ${i+1}" title="Subir">${ico.up}</button>`:''}${i<S.pages.length-1?`<button type="button" data-down="${i}" aria-label="Bajar página ${i+1}" title="Bajar">${ico.down}</button>`:''}</div>`;
    applyEdits(t,p.id); if(p.src) mountMini(t.querySelector('.mini'),p);
    t.tabIndex=0; t.setAttribute('aria-label',`Página ${i+1}`);
    t.addEventListener('keydown',e=>{ if(e.target!==t) return; const many=SELP.size>1&&SELP.has(String(p.id));
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='a'){ e.preventDefault(); S.pages.forEach(q=>SELP.add(String(q.id))); paintPicks(); return toast(`${S.pages.length} páginas elegidas`); }
      if(e.altKey&&STEP[e.key]){ e.preventDefault(); e.stopPropagation(); return moveBy(i,STEP[e.key]); } // Alt+arrow: one place earlier or later
      if(e.key==='Enter') sh.scrollIntoView({behavior:scrollBehavior(),block:'start'}); if(e.key==='r'||e.key==='R') many?rotIdx(pickedIdx()):rotate(i); if(e.key==='Delete'||e.key==='Backspace'){ e.preventDefault(); many?delIdx(pickedIdx()):del(i); } });
    t.addEventListener('click',e=>{ if(e.target.closest?.('.tools')) return; if(e.shiftKey||e.metaKey||e.ctrlKey){ e.preventDefault(); return pickPage(i,e.shiftKey); } clearPicks(); lastPick=i; sh.scrollIntoView({behavior:scrollBehavior(),block:'start'}); });
    rail.appendChild(t);
  });
  const add=document.createElement('button'); add.type='button'; add.className='addpdf'; add.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'; add.setAttribute('aria-label',LANG==='en'?'Add file':'Añadir archivo'); add.title=LANG==='en'?'Click or drop a document, PDF or photo':'Haz clic o suelta un documento, un PDF o una foto';
  add.onclick=()=>{ $('#pdfIn').value=''; $('#pdfIn').click(); };
  ['dragover','dragenter'].forEach(ev=>add.addEventListener(ev,e=>{e.preventDefault();add.classList.add('over')}));
  add.addEventListener('dragleave',()=>add.classList.remove('over'));
  add.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();add.classList.remove('over');const f=e.dataTransfer.files[0]; if(f) addFile(f);});
  rail.appendChild(add);
  if(keepY){ pg.scrollTop=keepY; requestAnimationFrame?.(()=>{ if(Math.abs(pg.scrollTop-keepY)>1&&pg.scrollTop<keepY) pg.scrollTop=keepY; }); }
  bindDrag();
  [...SELP].forEach(id=>{ if(!S.pages.some(p=>String(p.id)===id)) SELP.delete(id); }); paintPicks();
  setMain();
  if(!opts.enter) document.querySelectorAll('#rail .thumb').forEach(t=>{ const b=before[t.dataset.id]; if(b===undefined) return; const d=b-t.getBoundingClientRect().top; if(Math.abs(d)>1) animate(t,[{transform:`translateY(${d}px)`},{transform:'none'}],{duration:320,easing:'cubic-bezier(.16,1,.3,1)'}); });
  if(selPl){ const k=selPl.dataset; selPl=null; const el=document.querySelector(`#pages .pl[data-p="${k.p}"][data-j="${k.j}"]`); if(el&&S.pages[+k.p]?.adds?.[+k.j]) select(el); }
  if(GROUP.size) setGroup([...GROUP].filter(k=>plOf(k)));
  JUST=null; if(!opts.keepAns&&!$('#askOut .guide')) $('#askOut').innerHTML=''; // a question of the guided fill stays (#224)
  paintSend(); refreshSend();
  $('#dlSplit').hidden=mainMode==='download';
  $('#split').classList.add('solo');
  watchPages(); saveReal(); showSignPreview(); markSignerSite(); if(isReal()) noticeChange(docKey(),curDoc);
}
function minis(){ const vis=[...document.querySelectorAll('[data-open]')].filter(c=>!REMOVED.has(c.dataset.open)); $('.files').hidden=!vis.length; const EXN=new Set([...document.querySelectorAll('.excard')].map(b=>b.dataset.name)); $('.examples').hidden=vis.some(c=>!EXN.has(NAMES[c.dataset.open])); /* Ejemplos go once a document of your own is in Archivos */ if(fx) $('#myData').hidden=!fx.hasSavedData(); /* a saved file is something Olvidar deletes */ document.querySelectorAll('[data-open]').forEach(c=>{ c.hidden=REMOVED.has(c.dataset.open); c.querySelector(':scope > b').textContent=NAMES[c.dataset.open]; c.title=NAMES[c.dataset.open]; c.style.order=-(OPENED[c.dataset.open]||0);
    const st=FILES[c.dataset.open]&&send?send.statusOf(FILES[c.dataset.open]):'', tag=c.querySelector(':scope > .fst'); // the state of its send, if it was sent
    if(!st) tag?.remove(); else if(tag) tag.textContent=st; else c.querySelector('.frm').insertAdjacentHTML('beforebegin',`<small class="fst">${esc(st)}</small>`); });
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
  const up=e.target.closest?.('[data-up]'), dn=e.target.closest?.('[data-down]');
  if(up) return moveBy(+up.dataset.up,-1);
  if(dn) return moveBy(+dn.dataset.down,1);
  if(r) return manyOf(+r.dataset.rot)?rotIdx(pickedIdx()):rotate(+r.dataset.rot);
  if(d) return manyOf(+d.dataset.del)?delIdx(pickedIdx()):del(+d.dataset.del);
  const a=e.target.closest?.('[data-act]');
  if(a?.dataset.act==='sign') signMine(false);
  if(a?.dataset.act==='resign') openSigPad({then:()=>signMine(false)});
  const g=e.target.closest?.('[data-go]'); if(g) go(g.dataset.go);
  const rm=e.target.closest?.('.frm'); if(rm){ e.stopPropagation(); const k=rm.closest('[data-open]').dataset.open; REMOVED.add(k); dropReal(k); if(FILES[k]) SENDS[k]=send?.drop(FILES[k]); RECENT.push(k); clearTimeout(RECENT.t); RECENT.t=setTimeout(()=>RECENT.length=0,8000); minis(); toast(RECENT.length>1?`${RECENT.length} archivos quitados`:'Quitado de tus archivos',false,{label:'Deshacer',fn:()=>{ RECENT.forEach(x=>{ REMOVED.delete(x); backReal(x); if(SENDS[x]) send?.restore(FILES[x],SENDS[x]); delete SENDS[x]; }); RECENT.length=0; minis(); watchCards(); }}); return; }
  const od=e.target.closest?.('[data-open]'); if(od) track(openCard(od.dataset.open));
});
const EO='cubic-bezier(.16,1,.3,1)';
function rotate(i,deg=90){ if(!S.pages[i]) return toast(`No hay página ${i+1}`); push(); S.pages[i].rot=(S.pages[i].rot+deg)%360; render();
  animate(document.querySelectorAll('#pages .sheet')[i]?.firstElementChild,[{rotate:`-${deg}deg`,scale:.85,opacity:.5},{rotate:'0deg',scale:1,opacity:1}],{duration:380,easing:EO,composite:'add'});
  animate(document.querySelectorAll('#rail .thumb .mini')[i],[{rotate:`-${deg}deg`},{rotate:'0deg'}],{duration:380,easing:EO,composite:'add'});
  chg(`Página ${i+1} girada`); }
function del(i){ if(!S.pages[i]) return toast(`No hay página ${i+1}`); if(S.pages.length===1) return toast('Un PDF necesita al menos una página');
  const out=[document.querySelectorAll('#pages .sheet')[i],document.querySelectorAll('#rail .thumb')[i]].filter(Boolean);
  if(del.busy) return; del.busy=true; const go2=()=>{ del.busy=false; if(S.pages.length<2) return; push(); S.pages.splice(i,1); render(); chg(`Página ${i+1} borrada`); };
  if(mm('(prefers-reduced-motion: reduce)').matches||!out.length) return go2();
  out.forEach(el=>animate(el,[{opacity:1,transform:'none'},{opacity:0,transform:'scale(.92)'}],{duration:180,easing:'ease-in',fill:'forwards'}));
  setTimeout(go2,170); }
/* copies copies of each page at idx (0-based) right after it, with what was added on it, what was filled in and the text edits (#212) */
function dupIdx(idx,copies=1){ idx=[...new Set(idx)].filter(i=>S.pages[i]).sort((a,b)=>b-a); if(!idx.length) return; push(); const k=Date.now(); let n=0;
  const per=key=>{ const o=S[key]; return o&&typeof o==='object'?o:null; };
  idx.forEach(i=>{ const p=S.pages[i]; const made=Array.from({length:copies},()=>{ const id=`${baseOf(p.id)}~${k}${n++}`;
    ['fills','pdfEdits','textEdits'].forEach(key=>{ const o=per(key); if(o?.[p.id]!==undefined) o[id]=JSON.parse(JSON.stringify(o[p.id])); });
    return {...JSON.parse(JSON.stringify(p)),id,adds:(p.adds||[]).map((a,j)=>({...JSON.parse(JSON.stringify(a)),k:k+n*1000+j}))}; });
    S.pages.splice(i+1,0,...made); });
  SELP.clear(); lastPick=null; render(); const total=idx.length*copies; chg(total===1?'Página duplicada':`${total} páginas añadidas`); }
/* Subir, Bajar and Alt+arrows on a thumbnail: page i (0-based) one place earlier (d -1) or later (d 1); its page stays in view and its thumbnail keeps the focus */
const STEP={ArrowUp:-1,ArrowLeft:-1,ArrowDown:1,ArrowRight:1};
function moveBy(i,d){ const j=i+d; if(!S.pages[i]||!S.pages[j]) return; push(); const [p]=S.pages.splice(i,1); S.pages.splice(j,0,p); render();
  document.querySelectorAll('#pages .sheet')[j]?.scrollIntoView({behavior:scrollBehavior(),block:'start'}); document.querySelectorAll('#rail .thumb')[j]?.focus();
  chg(`Página ${i+1} movida a ${j+1}`); }
function merge(name='Anexo I.pdf'){ push(); S.pages.push({id:'annex'+Date.now(),rot:0}); S.annex=true; render();
  const sh=[...document.querySelectorAll('#pages .sheet')].pop(), th=[...document.querySelectorAll('#rail .thumb')].pop();
  [sh,th].forEach(el=>animate(el,[{opacity:0,transform:'translateY(12px) scale(.96)'},{opacity:1,transform:'none'}],{duration:400,easing:EO}));
  th?.scrollIntoView({behavior:scrollBehavior(),block:'nearest'});
  chg(`${name} añadido`); }

/* ---------- main flow ---------- */
function toSig(){ $('#pages .sigrow')?.scrollIntoView({behavior:scrollBehavior(),block:'center'}); }
function fill(vals,pushed){
  if(!needNow().length) return toast('No hay nada que rellenar');
  if(!fillOnce&&needNow().some(([k])=>!S.fields[k])) return openDetails(); // saved details too: the box shows them before they go in
  fillOnce=false; const V=vals&&typeof vals==='object'&&!('target' in vals)?vals:ME; // the details of the chat, kept or not in Tus datos
  if(pushed!==true) push(); S.filledOnce=true; S.filledAt=Date.now();
  NEED.forEach(([k])=>S.fields[k]=S.fields[k]||V[k]||''); if(!S.fields.date) S.fields.date=today;
  const signed=S.mine==='sig'||S.mine==='cert'; if(!signed){ S.stage='sign'; S.mine='ghost'; } render();
  $('#pages').scrollTo({top:0,behavior:scrollBehavior()});
  fillIn(document.querySelectorAll('#pages .blank[contenteditable]'));
  const n=missingN(); signed||S.theirs==='signed'?chg('Rellenado'):toast(n?'Rellenado':'Rellenado con tus datos',true); if(n) setTimeout(toMissing,500);
}
function signMine(withCert,shown){
  if(!withCert&&isReal()) return signForMe(); // a real PDF: sign/ picks the site
  if(!withCert&&!sigSaved) return openSigPad({then:()=>signMine(false)});
  if(!pageOf(3)) return startPlace(withCert?'cert':'sig',{mine:true}); // no signature line left: place it by hand
  if(!shown){ const row=$('#pages .sigrow'), wait=revealEl(row); if(wait){ glow([row]); return void wait.then(()=>signMine(withCert,true)); } } // the line comes into view first
  push();
  S.mine=withCert?'cert':'sig'; S.stage='done'; S.signedAt=Date.now(); JUST='mine'; render(); drawSignature(document.querySelector('#pages .sig.write')); toSig();
  toast(S.theirs==='signed'?'¡Listo! Ya están las dos firmas.':withCert?'Firmado con certificado':'Firmado',true); if(S.theirs==='signed') setTimeout(()=>celebrate($('#pages .sigrow')),450);
}
let mainClickAt=0;
$('#signToo').onclick=()=>{ if(Date.now()-(mainClickAt||0)<450) return; mainClickAt=Date.now(); return act($('#signToo').dataset.m||'sign',{}); };
$('#noSign').onclick=()=>declineToSign();
$('#main').onclick=()=>{ if(Date.now()-(mainClickAt||0)<450) return; mainClickAt=Date.now(); return ({missing:toMissing,fill:()=>askNow('Rellénalo','fill'), /* the same path as typing it: one conversation */sign:()=>act('sign',{}),giveBack:returnSigned,send:()=>act('send',{}),download:()=>act('download',{format:dl.lastFormat()==='png'?'images':dl.lastFormat()==='pdf'?'pdf':undefined})})[mainMode](); };
function download(){ openDownload(); }
document.addEventListener('input',e=>{ const b=e.target.closest?.('#pages .blank[contenteditable]'); if(!b) return; if(!b._pushed){ b._pushed=true; push(); if(S.theirs==='signed'||hasCert()) chg(''); } const k=b.dataset.k, v=b.textContent.trim(); S.fields[k]=v; if(v) b.classList.remove('missing'); setMain(); });

document.addEventListener('keydown',e=>{ if(e.key==='Enter'&&e.target.closest?.('.blank[contenteditable]')){e.preventDefault();e.target.blur();} });
/* first signature, initials or stamp: ask for it before placing */
let dl;
const openDownload=f=>dl.openDownload(f);


/* ---------- documents and details ---------- */
let curDoc='contrato'; const DOCS={}; const NAMES={contrato:'Contrato prestación servicios',nda:'NDA Estudio Pérez'}; const OPENED={}; let openSeq=0; const REMOVED=new Set(), RECENT=[];
let releaseTop=()=>{}; /* ends the hold on the first page of the document just opened */
function openDoc(key){
  endTool(); releaseTop();
  if(key!==curDoc){ DOCS[curDoc]=snap(); 
    const next=DOCS[key]||(key==='nda'?{pages:[{id:'nda',rot:0}],fields:{name:'',dni:'',address:'',email:'',date:''},stage:'done',mine:'sig',theirs:'signed',who:'Juan',signedAt:Date.now()-864e5*12,theirAt:Date.now()-864e5*12,theirSig:null,annex:true,noSuggest:true,noChip:true}:null);
    if(next){ Object.keys(S).forEach(k=>delete S[k]); Object.assign(S,JSON.parse(JSON.stringify(next))); }
    HISTORY[curDoc]={past,future,depth}; curDoc=key; ({past,future,depth}=HISTORY[key]||{past:[],future:[],depth:0}); SELP.clear(); lastPick=null; }
  WHO=S.who||'Juan';
  OPENED[key]=++openSeq; S.openedAt||=Date.now(); $('#fname').textContent=NAMES[key];
  go('doc'); showConversation(); /* the list above the box shows this document's conversation (#211) */
  { let mine=true; const stop=releaseTop=()=>{ mine=false; }; ['wheel','touchstart','keydown','pointerdown'].forEach(e=>addEventListener(e,stop,{once:true,capture:true}));
    const top=()=>{ if(!mine) return; const ps=$('#pages'); if(ps) ps.scrollTop=0; window.scrollTo?.(0,0); };
    top(); requestAnimationFrame?.(top); [300,800,1500,2500,4000].forEach(t=>setTimeout(top,t)); } /* a document always opens on its first page, even when reading it later moves the view; her own scroll or click wins, and so does releaseTop */
  if(isReal()) fx?.scan(S.pages).then(moved=>{ if(typeof document==='undefined') return; /* the page went away while it scanned */ if(isReal()){ if(moved) render(); setMain(); if(!signingHere()&&S.xfa!=='dynamic') fx.prepare(); } }); // who opens a document to sign it is not asked about its blanks unasked, nor about a dynamic XFA form's (it is not filled here): Rellenar por mí is there
}
let fillOnce=false;
function validId(v){ v=v.toUpperCase().replace(/[\s-]/g,''); const m=v.match(/^([XYZ]?)(\d{7,8})([A-Z])$/); if(!m) return false; const n=+(({X:'0',Y:'1',Z:'2'}[m[1]]||'')+m[2]); return 'TRWAGMYFPDXBNJZSQVHLCKE'[n%23]===m[3]; }
// Ask only for what this document needs. Saved on this device only if the person leaves "Recordar" on.
const NEED=[['name','Nombre'],['dni','DNI / NIE'],['address','Domicilio'],['email','Correo']];
const ALLD=[...NEED,['phone','Teléfono'],['iban','IBAN']]; // everything Tus datos keeps
function openDetails(){ // the sample document: ask for what it needs, then fill; resolves {ok:false,reason:'cancelled'} if the window closes without them
  const missing=needNow().filter(([k])=>!S.fields[k]);
  if(!missing.length){ fillOnce=true; return fill(); }
  /* asked in the box, never a window: the saved ones first («Voy a usar: …», Usar / Cambiar), then each missing one; nothing goes in before */
  let pushed=false; /* each answer shows on its line at once, in the same undo step as the fill */
  const each=next=>{ const ks=missing.map(([k])=>k).filter(k=>next[k]&&S.fields[k]!==next[k]); if(!ks.length) return; if(!pushed){ push(); pushed=true; } ks.forEach(k=>S.fields[k]=next[k]); render(); ks.forEach(flash); };
  return new Promise(res=>fx.confirmDetails(missing.map(([k])=>k), { saved:()=>({...ME}), onEach:each, onDone:next=>{ fillOnce=true; fill(next,pushed); sayInBox('Rellenado.'); res(done()); }, onCancel:()=>res({ok:false,reason:'cancelled'}) }));
}
// the sample document updates its own blanks when Tus datos changes
function sampleDetailsChanged(old){
  const upd=S.filledOnce&&S.stage!=='done'?NEED.filter(([k])=>ME[k]&&ME[k]!==S.fields[k]&&(!S.fields[k]||S.fields[k]===old[k])):[];
  if(upd.length){ push(); upd.forEach(([k])=>S.fields[k]=ME[k]); render(); upd.forEach(([k])=>flash(k)); return toast('Datos cambiados también en este documento',true); }
  toast('Datos guardados en este navegador');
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
  const K=[['⌘/Ctrl Z','Deshacer'],['⌘/Ctrl ⇧ Z','Rehacer'],['⌘/Ctrl S','Descargar'],['⌘/Ctrl + / −','Zoom'],['/','Escribir en la caja'],['R','Girar la página elegida'],['Alt ↑ ↓','Mover la página elegida'],['Supr','Borrar lo elegido'],['Flechas','Mover lo elegido'],['⌘/Ctrl D','Duplicar lo elegido'],['⌘/Ctrl V','Pegar una imagen'],['⇧ / ⌘ clic','Elegir varias páginas'],['↑ ↓','Peticiones anteriores'],['Esc','Cancelar']];
  const s=modal(`<h2>Atajos de teclado</h2><div class="keys">${K.map(k=>`<span>${k[1]}</span><kbd>${k[0]}</kbd>`).join('')}</div><div class="actions"><button class="btn primary" type="button" id="kx">Cerrar</button></div>`); s.querySelector('#kx').onclick=close; } });

/* ---------- language: Spanish by default, English on request ---------- */
// Spanish by default; English with ?lang=en (no switch in the interface)
let LANG=/[?&]lang=en\b/.test(location.search)?'en':'es';
setupReveal(document,{lang:LANG}); // the eye on every password field
const D={"Aún no sé hacer eso":"I can't do that yet","Firmar igual":"Sign anyway","Esperar":"Wait","Algo ha fallado. Inténtalo de nuevo.":"Something went wrong. Try again.","Hecho":"Done","IA":"AI","Responde una IA (Claude Haiku 5.5). Puede equivocarse.":"An AI (Claude Haiku 5.5) answers. It can be wrong.","Solo puedo ayudarte con este documento":"I can only help with this document","Límite de hoy alcanzado":"Today's limit reached","Hoy ya solo preguntas":"Only questions for today","Has usado las 50 peticiones de hoy. Las preguntas siguen funcionando.":"You've used today's 50 requests. Questions still work.","Leyendo el texto…":"Reading the text…","Texto leído. Ya se puede rellenar.":"Text read. Ready to fill in.","Traducción al inglés":"English translation","Copia para leer. El documento no cambia.":"A copy to read. The document doesn't change.","En el prototipo solo está el inglés.":"The prototype only has English.","¡Firmado!":"Signed!","Documento de Word":"Word document",".docx, para seguir editándolo":".docx, to keep editing it","Formato":"Format","Este archivo no se puede abrir. Prueba con un documento, un PDF o una foto.":"This file can't be opened. Try a document, a PDF or a photo.","Este archivo no se puede añadir. Prueba con un documento, un PDF o una foto.":"This file can't be added. Try a document, a PDF or a photo.","Convertido a PDF":"Converted to PDF","Añadir archivo":"Add file","Máximo 50 MB":"50 MB max","Conversación borrada":"Conversation deleted","Mándaselo por WhatsApp o correo. Firma desde el móvil, sin cuenta.":"Send it on WhatsApp or by email. They sign on their phone, no account needed.","Elige tu certificado":"Choose your certificate","Archivo .p12 o .pfx":"A .p12 or .pfx file","¿Dónde está mi certificado?":"Where is my certificate?","Contraseña del certificado":"Certificate password","Guardado en este navegador":"Saved in this browser","Se guardará en este navegador":"Will be saved in this browser","Cambiar":"Change","Móvil":"Phone","En Windows: busca «Administrar certificados de usuario», abre Personal → Certificados, clic derecho en el tuyo → Todas las tareas → Exportar, con la clave privada. Se guarda como .pfx.":"On Windows: search for “Manage user certificates”, open Personal → Certificates, right-click yours → All Tasks → Export, with the private key. It saves as .pfx.","En el Mac: abre Acceso a Llaveros, ve a Mis certificados, clic derecho en el tuyo → Exportar, y guárdalo como .p12.":"On a Mac: open Keychain Access, go to My Certificates, right-click yours → Export, and save it as .p12.","Certificado":"Certificate","Sello":"Stamp","Haz clic o suelta aquí un PDF":"Click or drop a PDF here","No hay nada que rellenar":"Nothing to fill in","Firmado con certificado":"Signed with certificate","Enviar para que firme":"Send to sign","Cambiado a ✓":"Changed to ✓","Cambiado a ✗":"Changed to ✗","Tu nombre y apellidos":"Your full name","Usa un archivo .p12 o .pfx":"Use a .p12 or .pfx file","Haz clic en lo que quieras quitar, o usa Deshacer.":"Click what you want to remove, or use Undo.","Un acuerdo de confidencialidad de dos años. Ya lo habéis firmado los dos.":"A two-year confidentiality agreement. You have both signed it already.","Firma cambiada":"Signature changed","Abre un documento":"Open a document","o suéltalo aquí":"or drop it here","Tus archivos":"Your files","Ejemplos":"Examples","Contrato del trastero":"Storage unit contract","Excursión del jamón":"Ham school trip","Web de la churrería":"Churro shop website","Aquí aparecerán los documentos que abras.":"Documents you open will show up here.","Archivos":"Files","Enviar":"Send","Descargar":"Download","Rellenar por mí":"Fill for me","Firmar por mí":"Sign for me","Rellenar y firmar":"Fill & sign","Mostrar sugerencia":"Show suggestion","Tus datos":"Your details","Firmar con el móvil":"Sign with your phone","Firmar con certificado":"Sign with certificate","Dibujar una firma nueva":"Draw a new signature","Añadir PDF":"Add PDF","Di lo que necesitas":"Say what you need","Firma":"Signature","Iniciales":"Initials","Firma digital":"Digital signature","Sello de empresa":"Company stamp","Texto":"Text","Fecha":"Date","Marca":"Checkmark","Imagen":"Image","Cancelar":"Cancel","Guardar":"Save","Listo":"Done","Firmar":"Sign","Rellenar":"Fill","Cerrar":"Close","Volver":"Back","Olvidar":"Forget","Nombre":"Name","Domicilio":"Address","Correo":"Email","DNI / NIE":"DNI / NIE","Recordar en este navegador":"Remember in this browser","Tu firma":"Your signature","Escribir":"Type","Dibujar":"Draw","Con el móvil":"With your phone","Tu nombre":"Your name","Tinta":"Ink","Azul":"Blue","Negro":"Black","Dibuja aquí":"Draw here","Borrar":"Clear","Escanéalo con la cámara del móvil":"Scan it with your phone camera","Esperando a tu móvil":"Waiting for your phone","En tu móvil":"On your phone","Firma con el dedo":"Sign with your finger","Firmar con certificado":"Sign with certificate","Suelta aquí tu .p12 o .pfx":"Drop your .p12 or .pfx here","o haz clic para elegirlo":"or click to choose it","Contraseña":"Password","El certificado y la contraseña no salen de tu navegador.":"The certificate and password never leave your browser.","Enviar a firmar":"Send for signature","Quién firma":"Who signs","Número de WhatsApp":"WhatsApp number","Enlace para firmar":"Signing link","Copiar enlace":"Copy link","Copiado":"Copied","Abrir WhatsApp":"Open WhatsApp","Sello de empresa":"Company stamp","Nombre de la empresa":"Company name","Ciudad":"City","Subir imagen":"Upload image","Colocar sello":"Place stamp","Atajos de teclado":"Keyboard shortcuts","Deshacer":"Undo","Rehacer":"Redo","Escribir en la caja":"Type in the box","Girar la página elegida":"Rotate the chosen page","Borrar lo elegido":"Delete the selection","Mover lo elegido":"Move the selection","Cancelar":"Cancel","Zoom":"Zoom","Flechas":"Arrows","Supr":"Del","Firma aquí":"Sign here","Firma aquí con el dedo":"Sign here with your finger","No firmar":"Don't sign","¿Por qué no lo firmas?":"Why aren't you signing?","Opcional. Laura lo verá.":"Optional. Laura will see it.","Enviar respuesta":"Send reply","Respuesta enviada":"Reply sent","Laura sabrá que no lo has firmado.":"Laura will know you didn't sign.","Firmado":"Signed","Laura recibe el PDF firmado.":"Laura gets the signed PDF.","Descargar tu copia":"Download your copy","Laura Martín te pide que firmes":"Laura Martín asks you to sign","Volver a la pantalla de Laura":"Back to Laura's screen","No firmado · Enviar de nuevo":"Not signed · Send again","Enviar de nuevo":"Send again","Rellenado con tus datos":"Filled with your details","Deshecho":"Undone","Rehecho":"Redone","Nada que deshacer":"Nothing to undo","Nada que rehacer":"Nothing to redo","Añadido":"Added","Quitado":"Removed","Oculto":"Hidden","Texto cambiado":"Text changed","Nombre cambiado":"Name changed","Enlace copiado":"Link copied","Firma guardada":"Signature saved","Firma del móvil guardada":"Signature from your phone saved","Un PDF necesita al menos una página":"A PDF needs at least one page","Solo se pueden añadir PDF":"Only PDFs can be added","Eso no es un PDF. Abre un archivo .pdf":"That isn't a PDF. Open a .pdf file","Quitado de tus archivos":"Removed from your files","Eliminar":"Delete","Datos olvidados en este navegador":"Details forgotten in this browser","Datos guardados en este navegador":"Details saved in this browser","Datos sin guardar":"Details not saved","Revisa el DNI/NIE: la letra no coincide.":"Check the DNI/NIE: the letter doesn't match.","Sugerencia oculta. Rellenar y firmar siguen en Rellenar y firmar.":"Suggestion hidden. Fill and sign are under Fill & sign.","Eso aún no sé hacerlo. Prueba con «quita la página 2», «añade la fecha de hoy» o una pregunta sobre el documento.":"I can't do that yet. Try \"delete page 2\", \"add today's date\" or a question about the document.","Un contrato de 3 meses para diseñar la web de Estudio Pérez por 1.800 € + IVA. Tú firmas como profesional en la página 3 y Juan Pérez como cliente.":"A 3-month contract to design Estudio Pérez's website for €1,800 + VAT. You sign as the professional on page 3 and Juan Pérez as the client.","1.800 € + IVA: 50 % al firmar y 50 % a la entrega (página 2).":"€1,800 + VAT: 50% on signing and 50% on delivery (page 2).","Añadido. Arrástralo a su sitio.":"Added. Drag it into place.","Ocultar sugerencia":"Hide suggestion","Más formas de firmar":"More ways to sign","Añadir a la página":"Add to page","Girar":"Rotate","Quitar":"Remove","Cambiar tamaño":"Resize","Pulsa para firmar aquí":"Click to sign here","Ocultar":"Hide","Enviar petición":"Send request","Rellena los huecos con tus datos":"Fills the blanks with your details","Pone tu firma donde toca":"Puts your signature where it goes","Rellenar, firmar y más":"Fill, sign and more","Elige cómo descargarlo":"Choose how to download it","Código QR":"QR code","En el prototipo, haz clic para firmar como si fuera tu móvil":"In the prototype, click to sign as if on your phone","Recordar a Juan que firme":"Remind Juan to sign","Ya está firmado":"Already signed","Vuelve mañana para pedir más":"Come back tomorrow for more","Preparando…":"Preparing…","No aparece en el documento":"Not found in the document","Opcional":"Optional","Guardados en este navegador":"Saved in this browser","Aún no hay nada guardado":"Nothing saved yet","El documento ya está firmado por los dos. Este cambio no lo ha visto la otra persona.":"Both of you have signed. The other person hasn't seen this change.","Falta este dato":"This detail is missing","Falta tu firma":"Your signature is missing","Falta 1 dato":"1 detail missing","Rellenado":"Filled","Envía antes de firmar con certificado":"Send it before signing with a certificate","Aún no sé hacer eso. Prueba con «quita la página 2».":"I can't do that yet. Try \"delete page 2\".","Has usado las 50 peticiones de hoy.":"You've used today's 50 requests.","La firma digital ya no es válida":"The digital signature is no longer valid","Sugerencia oculta":"Suggestion hidden","Ya has firmado con certificado. Si otra persona firma ahora, tu firma deja de valer, así que envíalo antes de firmar con certificado.":"You've signed with a certificate. If someone else signs now, your signature stops being valid, so send it before signing with a certificate.","Teléfono":"Phone","Este documento pide 1 dato":"This document needs 1 detail","Se guardan solo en este navegador":"Saved only in this browser","Abre un PDF o una foto":"Open a PDF or a photo","Foto abierta como PDF":"Photo opened as a PDF","Ya puedes devolver el dispositivo.":"You can hand the device back now.","Firmado por los dos":"Signed by both","Que firme aquí, en persona":"Have them sign here, in person","En la página 3, sobre «Fdo. El profesional».":"On page 3, above \"Fdo. El profesional\".","Tres meses desde la fecha de firma (cláusula tercera).":"Three months from the signing date (clause three).","Tus iniciales":"Your initials","Te piden que firmes":"You're asked to sign","Volver a tu documento":"Back to your document","Ir al primer hueco vacío":"Go to the first empty gap","Rellenado. Falta 1 dato.":"Filled. 1 detail missing.","Datos cambiados también en este documento":"Details also changed in this document","Mensaje":"Message","Duplicado":"Duplicated","Página duplicada":"Page duplicated","Sello cambiado":"Stamp changed","Imagen añadida":"Image added","Ya está firmado.":"It's already signed.","Ya está firmado. Si quieres otra firma, usa +.":"It's already signed. For another signature, use +.","Solo se pueden añadir PDF o imágenes":"Only PDFs or images can be added","Haz clic o suelta aquí un PDF o una imagen":"Click or drop a PDF or an image here","Duplicar lo elegido":"Duplicate the selection","Pegar una imagen":"Paste an image","Elegir varias páginas":"Select several pages","Peticiones anteriores":"Previous requests","⇧ / ⌘ clic":"⇧ / ⌘ click","1 cambio":"1 change","Colocar sello":"Place stamp","Forma":"Shape","Rectangular":"Rectangular","Redondo":"Round","Ovalado":"Oval","Dirección":"Address","Código postal y ciudad":"Postcode and city","Violeta":"Violet","Rojo":"Red","CIF / NIF":"Tax ID"};
Object.assign(D,PDF_EN,SIGN_EN,FILL_EN,DOWNLOAD_EN,CERT_EN,SEND_EN,STATUS_EN,NEXT_EN);
D['Avisos de terceros']='Third-party notices';
Object.assign(D,{'Hay una versión nueva':'A new version is out','Recargar':'Reload'});
Object.assign(D,{'Subir':'Move up','Bajar':'Move down','Mover la página elegida':'Move the chosen page'});
const PLACE_EN={'el sello':'the stamp','tu firma':'your signature','tus iniciales':'your initials','la firma digital':'the digital signature','el texto':'the text','la fecha':'the date','la marca':'the checkmark','la imagen':'the image'};
const P=[[/^Paso (\d+) de (\d+)$/,'Step $1 of $2'],[/^Ahora se llama (.+)$/,'Now called $1'],[/^Página (\d+) en PNG$/,'Page $1 as PNG'],[/^Certificado: (.+)$/,'Certificate: $1'],[/^Caduca el (\d\d\/\d\d\/\d{4})$/,'Expires $1'],[/^Firmado por ti con certificado$/,'Signed by you with certificate'],[/^Firmado por ti$/,'Signed by you'],[/^Guardada la página (\d+) como (.+)$/,'Saved page $1 as $2'],[/^(.+) ya ha firmado$/,'$1 has already signed'],[/^Sí, (.+) ya ha firmado\.$/,'Yes, $1 has already signed.'],[/^Aún no\. Pulsa «Esperando a (.+)» para recordárselo\.$/,'Not yet. Press "Waiting for $1" to remind them.'],[/^Aún no se lo has enviado a (.+)\.$/,"You haven't sent it to $1 yet."],[/^(.+) firma en la página (\d+|de la firma), sobre «Fdo\. El cliente»\.$/,(m,a,b)=>`${a} signs on ${/\d/.test(b)?'page '+b:'the signature page'}, above "Fdo. El cliente".`],[/^Deshecho · (.+) no ha visto este cambio$/,"Undone · $1 hasn't seen this change"],[/^En la página (\d+), sobre «Fdo\. El profesional»\.$/,'On page $1, above "Fdo. El profesional".'],[/^Ya has firmado, en la página (\d+)\.$/,"You've already signed, on page $1."],[/^1\.800 € \+ IVA: 50 % al firmar y 50 % a la entrega \(página (\d+)\)\.$/,'€1,800 + VAT: 50% on signing and 50% on delivery (page $1).'],[/^Un contrato de 3 meses para diseñar la web de Estudio Pérez por 1\.800 € \+ IVA\. Tú firmas como profesional(?: en la página (\d+))? y Juan Pérez como cliente\.$/,(m,n)=>`A 3-month contract to design Estudio Pérez's website for €1,800 + VAT. You sign as the professional${n?' on page '+n:''} and Juan Pérez as the client.`],[/^Quitaste la página de la firma\. Deshaz para recuperarla\.$/,'You removed the signature page. Undo to get it back.'],[/^El precio estaba en una página que quitaste\.$/,'The price was on a page you removed.'],[/^Guardado (.+)\. (.+) aún no ha firmado\.$/,"Saved $1. $2 hasn't signed yet."],[/^Esperando a (.+) · ahora$/,'Waiting for $1 · just now'],[/^Esperando a (.+) · hace (\d+) min$/,'Waiting for $1 · $2 min ago'],[/^Esperando a (.+)$/,'Waiting for $1'],[/^Enviar a (.+) para que firme$/,'Send to $1 to sign'],[/^Enviar a (.+)$/,'Send to $1'],[/^Recordatorio enviado a (.+)$/,'Reminder sent to $1'],[/^Recordar a (.+) que firme$/,'Remind $1 to sign'],[/^Ver el móvil de (.+)$/,"See $1's phone"],[/^Ver su móvil$/,'See their phone'],[/^Enviado a (.+)$/,'Sent to $1'],[/^(.+) ha firmado\. Ya están las dos firmas\.$/,'$1 has signed. Both signatures are in.'],[/^(.+) ha firmado\. Te toca a ti\.$/,'$1 has signed. Your turn.'],[/^Listo\. Ya están las dos firmas\.$/,'Done. Both signatures are in.'],[/^¡Listo! Ya están las dos firmas\.$/,'All done! Both signatures are in.'],[/^(.+) no va a firmar: «(.+)»$/,"$1 won't sign: “$2”"],[/^(.+) no va a firmar$/,"$1 won't sign"],[/^Página (\d+) girada$/,'Page $1 rotated'],[/^Página (\d+) borrada$/,'Page $1 deleted'],[/^Página (\d+) movida a (\d+)$/,'Moved page $1 to $2'],[/^Página (\d+) movida$/,'Page $1 moved'],[/^No hay página (\d+)$/,"There's no page $1"],[/^Girar página (\d+)$/,'Rotate page $1'],[/^Subir página (\d+)$/,'Move page $1 up'],[/^Bajar página (\d+)$/,'Move page $1 down'],[/^Borrar página (\d+)$/,'Delete page $1'],[/^Página (\d+)$/,'Page $1'],[/^Faltan (\d+) datos$/,'$1 details missing'],[/^Rellenado\. Faltan (\d+) datos\.$/,'Filled. $1 details missing.'],[/^(\d+) páginas giradas$/,'$1 pages rotated'],[/^(\d+) páginas borradas$/,'$1 pages deleted'],[/^(\d+) páginas añadidas$/,'$1 pages added'],[/^(\d+) páginas elegidas$/,'$1 pages selected'],[/^(\d+) cambios$/,'$1 changes'],[/^Páginas (.+)$/,(m,a)=>'Pages '+a.replace(' y ',' and ')],[/^Guardadas las páginas (.+) en (.+) \(extracto\)\.pdf$/,(m,a,b)=>`Saved pages ${a.replace(' y ',' and ')} to ${b} (extract).pdf`],[/^Firmado por (.+) con certificado$/,'Signed by $1 with certificate'],[/^Firmado por (.+)$/,'Signed by $1'],[/^(.+\.pdf) añadido$/,'$1 added'],[/^Añadido (.+)$/,'Added $1'],[/^Zoom (\d+) %$/,'Zoom $1%'],[/^Guardado (.+)$/,(m,a)=>'Saved '+a.replace('(imágenes)','(images)').replace('(firmado)','(signed)').replace('(pequeño)','(small)').replace('(bloqueado)','(locked)')],[/^(.+) · Esc para terminar$/,(m,a)=>`${D[a]||a} · Esc to finish`],[/^(Haz clic|Toca) donde va (.+)$/,(m,a,b)=>`${a==='Toca'?'Tap':'Click'} where ${PLACE_EN[b]||b} goes`],[/^Este documento pide (\d+) datos$/,'This document needs $1 details'],[/^(.+) · el enlace caduca en 30 días$/,'$1 · the link expires in 30 days'],[/^(\d+) resultados?$/,'$1 found'],[/^Firmáis tú(?: \((.+)\))? y (.+)\.$/,(m,a,b)=>`You${a?' ('+a+')':''} and ${b} sign.`],[/^(.+) recibe el PDF firmado\.$/,(m,a)=>`${a==='Quien te lo envió'?'The sender':a} gets the signed PDF.`],[/^Opcional\. (.+) lo verá\.$/,(m,a)=>`Optional. ${a==='Quien te lo envió'?'The sender':a} will see it.`],[/^(.+) sabrá que no lo has firmado\.$/,(m,a)=>`${a==='Quien te lo envió'?'The sender':a} will know you didn't sign.`],[/^(.+) te pide que firmes$/,'$1 asks you to sign'],[/^(\d+) archivos quitados$/,'$1 files removed'],[/^Guardado · falta la firma de (.+)$/,"Saved · $1 hasn't signed yet"],[/^Si (.+) firma después, tu firma digital dejará de ser válida\.$/,'If $1 signs later, your digital signature will no longer be valid.'],[/^(.+) no ha visto este cambio$/,"$1 hasn't seen this change"],[/^(.+) aún tiene que firmar\. Firma con el certificado cuando lo haya hecho\.$/,'$1 still has to sign. Sign with the certificate after they do.'],[/^(.+) firmó la versión anterior\. Este cambio no lo ha visto\.$/,"$1 signed the previous version and hasn't seen this change."],[/^(\d+) fotos en un PDF$/,'$1 photos in one PDF'],[/^Iniciales en (\d+) páginas$/,'Initials on $1 pages'],[/^(.+) ha firmado · falta tu firma$/,'$1 has signed · your signature is missing'],[/^(.+) no firma$/,"$1 won't sign"],[/^Cambiar nombre: (.+)$/,'Rename: $1'],[/^(.+\.(?:png|jpe?g|gif|webp|heic)) añadido$/i,'$1 added']];
P.push(...DOWNLOAD_PATTERNS,...SEND_PATTERNS,...SIGN_PATTERNS,...FILL_PATTERNS);
const SKIP='.pg,.sig,.stamp-art,.cert,.pltext,.tsig,#fname,.fcard > b,script,style,kbd,.a-noi18n';
function tr(t){ if(D[t]) return D[t]; for(const [re,rp] of P){ if(re.test(t)) return t.replace(re,rp); } if(t.includes('\n')){ const ls=t.split('\n'), out=ls.map(l=>(l.trim()&&tr(l.trim()))||l); if(out.some((l,i)=>l!==ls[i])) return out.join('\n'); } return null; }
// The chat speaks the language she types in (chat-lang.js): its box and notices follow it, the rest of the page follows LANG.
const CHAT_SCOPE='.ask,#toastLive,.agent', enAt=el=>el?.closest?.(CHAT_SCOPE)?chatLanguage.current()==='en':LANG==='en';
function i18n(root=document.body){
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT); let n;
  while((n=w.nextNode())){ const el=n.parentElement; if(!el||(el.closest(SKIP)&&!el.closest('.chip,.chipx'))) continue; const v=n.nodeValue, core=v.trim(); if(!core) continue;
    if(enAt(el)){ const base=n._es??core; const t=tr(base); if(t&&core!==t){ n._es=base; n.nodeValue=v.replace(core,t); } }
    else if(n._es&&core!==n._es){ n.nodeValue=v.replace(core,n._es); delete n._es; } }
  (root.querySelectorAll?root.querySelectorAll('[title],[aria-label],[placeholder]'):[]).forEach(el=>{ if(el.closest(SKIP)&&!el.matches('#fname')&&!el.closest('.chip,.chipx')) return; ['title','aria-label','placeholder'].forEach(a=>{ const v=el.getAttribute(a); if(!v) return; el._esA=el._esA||{};
    if(enAt(el)){ const base=el._esA[a]??v; const t=tr(base); if(t&&v!==t){ el._esA[a]=base; el.setAttribute(a,t); } }
    else if(el._esA[a]&&v!==el._esA[a]){ el.setAttribute(a,el._esA[a]); delete el._esA[a]; } }); });
}
// Fixed answers of /api/ask (api/ask/domain.py): more than 8 steps, a quote that is not in the document, someone else's data.
D['Pide como mucho 8 pasos a la vez.']='Ask for at most 8 steps at a time.';
D['No lo encuentro en el documento']="I can't find it in the document";
D['No puedo mostrar datos personales de otra persona']="I can't show another person's personal data";
D['Estado del envío']='Send status';
P.push([/^pág\. (\d+)$/,'p. $1'],[/^Borrar \((\d+)\)$/,'Delete ($1)']);
let i18nBusy=false;
new MutationObserver(ms=>{ if((LANG!=='en'&&chatLanguage.current()!=='en')||i18nBusy) return; i18nBusy=true; ms.forEach(m=>{ if(m.type==='characterData'){ const n=m.target; if(n._es&&tr(n._es)!==n.nodeValue.trim()) delete n._es; i18n(n.parentElement||document.body); } else if(m.type==='attributes'){ const el=m.target; if(el._esA) delete el._esA[m.attributeName]; i18n(el.parentElement||el); } else m.addedNodes.forEach(a=>a.nodeType===1?i18n(a):a.parentElement&&i18n(a.parentElement)); }); i18nBusy=false; }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','aria-label','placeholder']});
chatLanguage.onChange(()=>{ i18nBusy=true; document.querySelectorAll(CHAT_SCOPE).forEach(el=>i18n(el)); i18nBusy=false; });
function setLang(l){ LANG=l; today=new Date().toLocaleDateString(l==='en'?'en-GB':'es-ES',{day:'numeric',month:'long',year:'numeric'}); document.documentElement.lang=l; i18nBusy=true; i18n(); i18nBusy=false; }

/* arrow keys move through open menus */
document.addEventListener('keydown',e=>{ const m=[$('#addMenu')].find(x=>!x.hidden); if(!m||!['ArrowDown','ArrowUp'].includes(e.key)) return; const it=[...m.querySelectorAll('button')].filter(b=>!b.hidden&&!b.disabled); if(!it.length) return; e.preventDefault(); const i=it.indexOf(document.activeElement); const n=e.key==='ArrowDown'?(i+1)%it.length:(i-1+it.length)%it.length; it[n<0?0:n].focus(); });
/* ---------- opening files ---------- */
let docSeq=0;
function freshDoc(){ return {pages:[{id:1,rot:0},{id:2,rot:0},{id:3,rot:0}],fields:{name:'',dni:'',address:'',email:'',date:''},stage:'fill',mine:'ghost',theirs:'none',theirSig:null,annex:false,openedAt:Date.now(),who:'Juan'}; }
/* Tus archivos: the × is a focusable control inside the card; Enter or Space on it deletes, not opens */
document.addEventListener('keydown',e=>{ const rm=(e.key==='Enter'||e.key===' ')&&e.target.closest?.('.frm'); if(rm){ e.preventDefault(); e.stopPropagation(); rm.click(); } },true);
function addCard(key){ $('.fgrid').insertAdjacentHTML('afterbegin',`<button class="fcard" data-open="${key}" type="button"><span class="mini" data-mini="${key}"></span><b>${esc(NAMES[key])}</b><span class="frm" role="button" tabindex="0" aria-label="Eliminar" title="Eliminar">×</span></button>`); }
/* PDF opens as is; documents, spreadsheets, slides and photos are turned into a PDF first */
const OPENABLE=/\.(pdf|docx?|odt|rtf|txt|pages|xlsx?|ods|csv|pptx?|odp|key|numbers|jpe?g|png|heic|webp)$/i;
/* Turns a document into a PDF File through the API; says it is converting (Cancelar stops it), and null after saying why it failed or when cancelled. */
async function convertDoc(f){
  const stop=new AbortController(), st=showStatus({text:CONVERTING_TO_PDF,hint:CONVERT_HINT,onCancel:()=>stop.abort()});
  try{ return await convertDocument(f,{onSlow:()=>st.update({hint:CONVERTER_WAKING}),signal:stop.signal}); }
  catch(e){ if(stop.signal.aborted) return null; const m=CONVERT_MESSAGES[e?.code]; if(m) toast(m); else { captureError(e); toast('Algo ha fallado. Inténtalo de nuevo.'); } return null; }
  finally{ st.close(); }
}
/* The status of opening a file, shown only when it takes longer than a moment. */
const opening=(f,work)=>{ const st=showStatus({text:PHOTO.test(f?.name||'')?OPENING_PHOTO:OPENING,hint:LONG_HINT,delayMs:400}); return Promise.resolve().then(work).finally(()=>st.close()); };
const MAX_OPEN_MB=50; // a bigger file froze the tab for minutes while it was read (QA 17 Dec): it is refused before reading
function openFiles(list){ const f=[...(list||[])].find(x=>OPENABLE.test(x.name)); if(!f) return toast('Este archivo no se puede abrir. Prueba con un documento, un PDF o una foto.');
  if(f.size>MAX_OPEN_MB*1024*1024) return toast(`Máximo ${MAX_OPEN_MB} MB`);
  if(!isDocument(f)) return track(openReal(f));
  return track(convertDoc(f).then(pdf=>pdf&&openReal(pdf))); }
function openFile(f){ openFiles(f?[f]:[]); }
/* each choice empties its input, so choosing the same file again (after Quitar or Olvidar) opens it again */
$('#fileIn').onchange=e=>{ const files=[...(e.target.files||[])]; e.target.value=''; openFiles(files); };
$('#pdfIn').onchange=e=>{ const f=e.target.files[0]; e.target.value=''; if(f) addFile(f); };
/* rename by clicking the title */
$('#fname').title='Cambiar nombre';
$('#fname').addEventListener('click',()=>{ const t=$('#fname'); if(t.isContentEditable) return; t.contentEditable='plaintext-only'; t.focus(); const r=document.createRange(); r.selectNodeContents(t); getSelection().removeAllRanges(); getSelection().addRange(r); });
function saveName(){ const t=$('#fname'); if(!t.isContentEditable) return; t.removeAttribute('contenteditable'); const v=t.textContent.trim(); if(!v){ t.textContent=NAMES[curDoc]; return; } if(v!==NAMES[curDoc]){ push(); NAMES[curDoc]=v; renameReal(curDoc); toast('Nombre cambiado',true); } }
$('#fname').addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key==='Escape'){ e.preventDefault(); if(e.key==='Escape') $('#fname').textContent=NAMES[curDoc]; saveName(); $('#fname').blur(); } });
$('#fname').addEventListener('blur',saveName);

/* ---------- real PDFs: the logic lives in ../pdf and ../files; these are the calls ---------- */
const FILES={}, SAVET={}, GONE={}, SENDS={};
/* storage that fails (a private window, a stuck IndexedDB) is said once per visit: the work goes on in memory */
let noSaveSaid=false; function noSaveToast(){ if(noSaveSaid) return; noSaveSaid=true; toast('No se puede guardar en este navegador'); }
/* the id of the open file in Archivos; a file that could not be saved has only this visit's key */
const fileIdOf=k=>FILES[k]||'session:'+k;
const isReal=()=>S.pages.some(p=>p.src);
function realSheet(sh,p){ const {w,h}=pageSize(p); sh.style.aspectRatio=`${w} / ${h}`; const c=document.createElement('div'); c.style.cssText='position:absolute;inset:0'; sh.firstElementChild.prepend(c); mountPage(c,p,600); }
/* the password window: resolves with the text, or null when it is cancelled or closed */
/* saved: a file of Archivos opened again after a reload, whose password is not kept: one line says why it is asked again */
function askPassword(reason,{saved=false}={}){ return new Promise(res=>{
  const note=reason==='incorrect'?'Contraseña incorrecta. Prueba otra vez':saved?'Por seguridad, la contraseña no se guarda.':'';
  const s=modal(`<h2>Este PDF tiene contraseña</h2>${note?`<p class="muted" style="margin:-8px 0 0;font-size:12px">${note}</p>`:''}<div class="field"><label for="pwIn">Contraseña</label><input id="pwIn" type="password" autocomplete="off"></div><div class="actions"><button class="btn g" type="button" id="pwx">Cancelar</button><button class="btn primary" type="button" id="pwo" disabled>Abrir</button></div>`);
  const i=s.querySelector('#pwIn'), o=s.querySelector('#pwo'); let val=null;
  i.oninput=()=>o.disabled=!i.value; i.onkeydown=e=>{ if(e.key==='Enter'&&i.value){ e.preventDefault(); o.click(); } }; /* Enter opens it */ s.querySelector('#pwx').onclick=close; o.onclick=()=>{ val=i.value; close(); };
  const mo=new MutationObserver(()=>{ if(!s.isConnected){ mo.disconnect(); res(val); } }); mo.observe($('#layer'),{childList:true}); }); }
const PHOTO=/\.(jpe?g|png|heic|webp)$/i;
const SIGNED_PDF='Este PDF tiene firma digital: cambiarlo rompe la firma';
/* tells the person that a photo or scan is being read, and how it went */
async function noticeReading(page){
  const st=showStatus({text:READING_TEXT,hint:PHOTO_HINT});
  let r; try{ r=await findPageReading(page); }catch{ return; }finally{ st.close(); }
  if(r.failed){ captureError(r.error); return toast('No se ha podido leer el texto. Escribe a mano en los huecos.'); }
  toast(r.blurry?'La foto está demasiado borrosa para leerla. Escribe a mano en los huecos.':'Texto leído. Ya se puede rellenar.');
}
function pdfFail(e,adding){ const c=e?.code; if(c===PASSWORD_CANCELLED) return; if(c===HEIC_UNSUPPORTED) return toast(adding?'Este navegador no abre fotos .heic. Añádela como JPG o PNG.':'Este navegador no abre fotos .heic. Ábrela como JPG o PNG.'); if(c===BAD_IMAGE) return toast(adding?'Esta foto no se puede añadir':'Esta foto no se puede abrir'); if(c===DAMAGED) return toast(adding?DAMAGED_ADD:DAMAGED_OPEN); if(c===NOT_PDF) return toast(adding?'No se puede añadir este archivo':'No se puede abrir este PDF'); captureError(e); toast('Algo ha fallado. Inténtalo de nuevo.'); }
async function openReal(f){
  let r; try{ r=await opening(f,()=>openPdf(f,{askPassword})); }catch(e){ return pdfFail(e); }
  const key='d'+(++docSeq); NAMES[key]=r.name; DOCS[key]={...freshDoc(),pages:r.pages,...(r.xfa==='dynamic'&&{xfa:'dynamic'})}; if(r.saved) FILES[key]=r.srcId; addCard(key); openDoc(key);
  if(r.signed) toast(SIGNED_PDF);
  if(!r.saved) setTimeout(()=>noSaveToast(),r.signed?3000:0);
  if(r.scanned) noticeReading(r.pages[0]);
  if(r.notice) setTimeout(()=>toast(r.notice),r.signed?3000:0); // a dynamic XFA form or a repaired file: one line on what it means
}
function addFile(f){
  if(!isReal()) return OPENABLE.test(f.name)?merge(f.name):toast('Este archivo no se puede añadir. Prueba con un documento, un PDF o una foto.');
  const doc=isDocument(f);
  if(!doc&&!/\.pdf$/i.test(f.name)&&!PHOTO.test(f.name)) return toast('No se puede añadir este archivo');
  if(f.size>MAX_OPEN_MB*1024*1024) return toast(`Máximo ${MAX_OPEN_MB} MB`);
  const k=curDoc;
  track((doc?convertDoc(f):Promise.resolve(f)).then(file=>file&&opening(file,()=>addPdf(file,{askPassword}))).then(pages=>{ if(!pages||k!==curDoc) return; push(); S.pages.push(...pages); render(); if(PHOTO.test(f.name)) noticeReading(pages[0]);
    [[...document.querySelectorAll('#pages .sheet')].pop(),[...document.querySelectorAll('#rail .thumb')].pop()].forEach(el=>animate(el,[{opacity:0,transform:'translateY(12px) scale(.96)'},{opacity:1,transform:'none'}],{duration:400,easing:EO}));
    document.querySelectorAll('#rail .thumb')[S.pages.length-1]?.scrollIntoView({behavior:scrollBehavior(),block:'nearest'}); if(isSignedSource(pages)) toast(SIGNED_PDF,true); else chg(`${f.name} añadido`); },e=>pdfFail(e,true)));
}
/* a saved file needs its originals in memory (and its passwords) before it opens */
async function openCard(k){
  const pages=(DOCS[k]?.pages||[]).filter(p=>p.src);
  // only the originals not in memory are read; its fills, edits and signature are in DOCS[k] and come back once it opens
  let signed=false; try{ ({signed}=await opening(null,()=>reopenPdf({sources:[...new Set(pages.map(p=>p.src))],pages},{askPassword:r=>askPassword(r,{saved:true})}))); }catch(e){ return pdfFail(e); }
  document.querySelector(`[data-mini="${k}"]`)?.classList.remove('locked');
  let copy=null; if(FILES[k]){ try{ copy=await findSignedCopy(FILES[k]); }catch{ copy=null; } }
  if(copy) rememberSignedPdf({docId:k,key:copy.key,bytes:copy.bytes});
  openDoc(k);
  if(signed) toast(SIGNED_PDF);
}
/* every render of a real document saves its page list; the original never changes */
function realRecord(){ const id=FILES[curDoc]; if(!id||!isReal()) return null; return {id,...recordOf(S)}; }
function saveReal(){ const k=curDoc, rec=realRecord(); if(!rec) return;
  clearTimeout(SAVET[k]); SAVET[k]=setTimeout(()=>{ if(!REMOVED.has(k)) saveFile({...rec,name:NAMES[k]}).catch(()=>noSaveToast()); },400); }
function renameReal(k){ if(FILES[k]) renameFile(FILES[k],NAMES[k]).catch(()=>noSaveToast()); }
function dropReal(k){ if(!FILES[k]) return; clearTimeout(SAVET[k]); GONE[k]=removeFile(FILES[k]).catch(()=>null); }
function backReal(k){ const g=GONE[k]; if(!g) return; delete GONE[k]; g.then(restoreFile).catch(()=>noSaveToast()); }
/* The file of one download choice, prepared but not saved: the signature record alone, or the chosen pages as a PDF with its options,
   as images or as text (see prepareExport). A demo document has no file: only its name. */
async function prepareDownload(choice){
  if(choice.format==='record'){ const filename=`${NAMES[curDoc]} (registro de firma).pdf`; if(!isReal()||!S.record) return {filename};
    return {blob:new Blob([await recordPdf(S.record,{lang:LANG})],{type:'application/pdf'}),filename,skipped:0}; }
  const base=await basePdf(choice);
  if(!base.bytes) return {filename:demoName(base,choice)};
  return prepareExport(base,{...choice,lang:LANG});
}
/* The PDF of the chosen pages with what was filled, signed and added: { bytes, name, suffix, skipped, numbers }; no bytes for a demo document.
   All the pages of a document signed with a certificate are its signed PDF, as it is. */
async function basePdf({pages='all',range},{quiet}={}){
  const name=NAMES[curDoc]+(S.stage==='done'&&!missingN()&&!/ \(firmado\)$/.test(NAMES[curDoc])?' (firmado)':''), /* «(firmado)» only when nothing is left to fill */ all=S.pages.filter(p=>p.src), n=curPage(), pk=pickedIdx();
  const list=pages==='current'?[S.pages[n-1]]:pages==='selected'?pk.map(i=>S.pages[i]):pages==='range'?range.map(i=>all[i]):all;
  const numbers=pages==='current'?[n]:pages==='selected'?pk.map(i=>i+1):pages==='range'?range.map(i=>i+1):all.map((_,i)=>i+1);
  const suffix=pages==='current'?` p${n}`:pages==='selected'?' (extracto)':pages==='range'?(range.length===all.length&&range.every((v,i)=>v===i)?'':' (extracto)'):'';
  if(!isReal()) return {name,suffix,numbers};
  if(pages==='all'){ const bytes=findSignedPdf(docKey(),curDoc); if(bytes) return {bytes,name,suffix,skipped:0,numbers}; if(hasPlacedCert()&&!quiet) toast(RESIGN); }
  const items=await pdfItems(list), {bytes,skipped}=await buildPdfBytes(list,{...fx.marksFor(S),items});
  return {bytes,name,suffix,skipped,numbers};
}
function demoName({name,suffix,numbers},{format,locked,compress}){
  if(format==='jpg'||format==='png') return numbers.length>1?`${name} (imágenes).zip`:`${name} p${numbers[0]}.${format}`;
  if(format!=='pdf') return `${name}${suffix}.${format}`;
  return `${name}${suffix}${locked?' (bloqueado)':compress?' (reducido)':''}.pdf`;
}
/* The sizes and the close-up of the compression levels are of the whole document, read once per state of it. */
let EST=null;
function estimateBase(){ const k=curDoc+docKey(); if(EST?.k!==k){ const p=basePdf({pages:'all'},{quiet:true}).then(b=>b.bytes||null); EST={k,p}; p.catch(()=>{ if(EST?.p===p) EST=null; }); } return EST.p; }
/* Firma digital from Descargar: the certificate signs the PDF of the window's options (numbers, watermark, searchable, compression), with its stamp
   placed as + Firma digital places it, and that signed PDF is the download. null when the person closes the password field. */
let certExport=null;
function signExport(choice){
  certExport?.resolve(null);
  return new Promise(resolve=>{
    // the signed file (job.result, from keepSigned) downloads once the password field has closed, after the certificate's own notice
    const job={choice,result:null,resolve:r=>{ if(certExport===job) certExport=null; resolve(r); }};
    certExport=job;
    Promise.resolve(askCertificate()).then(()=>{ const t=setInterval(()=>{ if(certExport!==job){ clearInterval(t); return; } if(isAskingCertificate()||$('#layer .modal')) return; clearInterval(t); setTimeout(()=>{ if(certExport===job) job.resolve(job.result); },300); },250); },()=>job.resolve(null));
  });
}
/* The PDF the certificate signs, with the options of a Descargar that asked for it (the password, lock and split never come with it). */
async function withExportOptions(bytes){
  const c=certExport?.choice; if(!c) return bytes;
  const r=await prepareExport({bytes,name:NAMES[curDoc]},{...c,format:'pdf',password:'',locked:false,split:null,lang:LANG});
  return new Uint8Array(await r.blob.arrayBuffer());
}
/* what the certificate module needs from this page */
const docKey=()=>JSON.stringify([S.pages.map(({id,rot,src,n,adds})=>[id,rot,src,n,adds]),S.fills||{},S.pdfEdits||{},S.textEdits||{},S.fields]);
const keepSigned=async({key,bytes})=>{ const job=certExport; if(job){ const c=job.choice, name=NAMES[curDoc].replace(/ \(firmado\)$/,'')+' (firmado)'; job.result=({blob:new Blob([bytes],{type:'application/pdf'}),filename:`${c.gov?plainName(name):name}.pdf`,skipped:0}); } const id=FILES[curDoc]; if(!id) return; try{ await saveSignedCopy(id,{key,bytes}); }catch{ noSaveToast(); } };
setupCertificate({ isReal, docKey, keepSigned, docId:()=>curDoc, askFirst:()=>certAskFirst(), toast:(m,u)=>toast(m,u), modal:h=>modal(h), close:()=>close(), signSite:async()=>(await findSignSite())??(close(),askSignSite()), // the side question shows over the page, so the window closes first, as placeStamp does
  placeStamp:()=>{ close(); return new Promise(resolve=>startPlace('cert',{resolve})); },
  fitStamp:(at,lines)=>fitCertificateStamp(at,lines), reveal:at=>revealSite(at),
  addStamp:({page,x,y,s,lines})=>{ push(); for(const pg of S.pages){ if(pg.adds) pg.adds=pg.adds.filter(i=>i.t!=='cert'); } const a={t:'cert',x:+x.toFixed(2),y:+y.toFixed(2),k:Date.now(),lines}; if(s&&s!==1) a.s=+s.toFixed(3); (S.pages[page].adds||=[]).push(a); S.mine='cert'; S.stage='done'; S.signedAt=Date.now(); render(); return a; },
  removeStamp:()=>{ const h=past.pop(); if(h){ depth--; restore(h); } },
  pdfFor:async()=>{ const all=S.pages.filter(p=>p.src), items=await pdfItems(all,{withCertificate:true}), {bytes}=await buildPdfBytes(all,{...fx.marksFor(S),items}); return {bytes:await withExportOptions(bytes),page:Math.max(0,all.findIndex(p=>p.adds?.some(a=>a.t==='cert')))}; },
  signProto:placeByHand=>placeByHand?startPlace('cert'):signMine(true),
  pageAt:i=>document.querySelectorAll('#pages .sheet')[i]?.querySelector('.content')??null,
  signedWarning:()=>isSignedSource(S.pages)||findSignedPdf(docKey(),curDoc)?SIGNED_PDF:'' });
/* Archivos: the saved files come back as cards; their first page is drawn once the original is read */
listFiles().then(files=>{ if(!files.length) return;
  const keys=new Map(); [...files].reverse().forEach(rec=>{ const key='d'+(++docSeq); NAMES[key]=rec.name; DOCS[key]={...freshDoc(),...docOf(rec)}; FILES[key]=rec.id; addCard(key); keys.set(rec,key); });
  // a PDF with a password cannot be drawn until it is typed again: its card shows a lock instead of a blank page
  minis(); watchCards(); files.forEach(rec=>reopenPdf(rec,{askPassword:async()=>null}).then(minis,e=>{ if(e?.code===PASSWORD_CANCELLED) document.querySelector(`[data-mini="${keys.get(rec)}"]`)?.classList.add('locked'); })); }).catch(()=>{});

/* ---------- drop a certificate on the document ---------- */
['dragenter','dragover'].forEach(ev=>$('#doc').addEventListener(ev,e=>{ if([...(e.dataTransfer?.items||[])].some(i=>i.kind==='file')) e.preventDefault(); }));
$('#doc').addEventListener('drop',e=>{ const f=e.dataTransfer?.files?.[0]; if(!f) return; if(isCertificateName(f.name)){ e.preventDefault(); e.stopPropagation(); openCert(f); } else if(OPENABLE.test(f.name)&&!e.target.closest?.('.addpdf,.filebox')){ e.preventDefault(); e.stopPropagation(); addFile(f); } },true);

/* ---------- add to page ---------- */
let placing=null, selPl=null;
const CROSS='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const CHECK='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';
let INI='';
function initials(){ return INI||(SIGTXT||ME.name||S.fields?.name||'').split(/\s+/).filter(Boolean).slice(0,3).map(w=>w[0]).join('').toUpperCase(); }
function openInitials(then){ const s=modal(`<h2>Tus iniciales</h2><div class="field"><label for="iniIn">Iniciales</label><input id="iniIn" maxlength="4" placeholder="MG" autocomplete="off" style="text-transform:uppercase"></div><div class="actions"><button class="btn g" type="button" id="ix">Cancelar</button><button class="btn primary" type="button" id="io" disabled>Guardar</button></div>`);
  const i=s.querySelector('#iniIn'), o=s.querySelector('#io'); i.oninput=()=>o.disabled=!i.value.trim(); s.querySelector('#ix').onclick=close; o.onclick=()=>{ INI=i.value.trim().toUpperCase(); close(); then(); rememberInitials(INI); }; }
function certWho(){ return esc(((ME.name||S.fields?.name||'Laura Martín Ruiz').toUpperCase())+' - '+(ME.dni||S.fields?.dni||'12345678Z').toUpperCase()); }
/* the sample's stamp, with the wording of AutoFirma's default visible signature (see stampLines in certificate/service.js) */
function certText(){ const d=new Date(), p=n=>String(n).padStart(2,'0'); return `Firmado por ${certWho()} el día ${p(d.getDate())}/${p(d.getMonth()+1)}/${d.getFullYear()} con un certificado emitido por AC FNMT Usuarios`; }
function addsHTML(p,i){
  return (p.adds||[]).map((a,j)=>{
    let inner='';
    if(a.t==='sig'){ const o=ownSig(); inner=o.png?`<img src="${o.png}" alt="Tu firma">`:`<span style="color:${o.ink}">${esc(o.text)}</span>`; }
    if(a.t==='ini') inner=initials();
    if(a.t==='cert'&&a.lines) inner=`<div class="cert">${a.lines.map(esc).join('<br>')}</div>`;
    else if(a.t==='cert') inner=`<div class="cert">${certText()}</div>`;
    if(a.t==='text') inner=`<span class="pltext" data-ph="${LANG==='en'?'Type here':'Escribe aquí'}" contenteditable="plaintext-only" spellcheck="false">${esc(a.text||'')}</span>`;
    if(a.t==='date') inner=today;
    if(a.t==='check') inner=a.cross?CROSS:CHECK;
    if(a.t==='stamp') inner=stampHTML(a);
    if(isMark(a.t)) inner=markHTML(a);
    return `<div class="pl pl-${a.t}${a.k===JUSTADD?' new':''}" data-p="${i}" data-j="${j}" style="left:${a.x}%;top:${a.y}%;--s:${a.s||1}${isMark(a.t)?markStyle(a):''}"${a.t==='text'?textAttrs(a):''}>${inner}<span class="plsize" title="Cambiar tamaño"></span><button class="pldel" type="button" aria-label="Quitar"><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></button></div>`;
  }).join('');
}
let JUSTADD=null;
const fab=$('#fab'), addMenu=$('#addMenu');
function setAddMenu(open){ addMenu.hidden=!open; fab.setAttribute('aria-expanded',open); }
fab.onclick=()=>{ cancelPlace(true); endEditText(); setAddMenu(addMenu.hidden); };
document.addEventListener('click',e=>{ if(!e.target.closest?.('#fab,#addMenu')) setAddMenu(false); });
addMenu.onclick=e=>{ const b=e.target.closest?.('[data-add]'); if(!b) return; const back=addMenu.contains(document.activeElement); setAddMenu(false); if(back) fab.focus(); cancelPlace(true); addKind(b.dataset.add); };
/* a letter for each row (plus-keys.js): it does what choosing the row does, only with the menu open or the focus on + (#240) */
addMenu.querySelectorAll('[data-add]').forEach(b=>{ const k=plusLetter(b.dataset.add); if(!k) return; b.setAttribute('aria-keyshortcuts',k); b.insertAdjacentHTML('beforeend',`<kbd aria-hidden="true">${k}</kbd>`); });
document.addEventListener('keydown',e=>{ if(e.defaultPrevented) return; const k=plusKey(e,{doc:$('#doc').classList.contains('on'),dialog:Boolean($('#layer .modal')),menu:!addMenu.hidden||document.activeElement===fab||Boolean(placing?.sticky)}); if(!k) return;
  const b=addMenu.querySelector(`[data-add="${k}"]`); if(!b||b.hidden||b.disabled) return; e.preventDefault(); if(addMenu.hidden){ if(pickTool(placing?.sticky&&placing.t,k)==='end') return cancelPlace(); endEditText(); } b.click(); }); // the letter of a row that is on ends it (#213)
function addKind(t){
  if(t==='edit') return startEditText();
  if(t==='page'){ const at=curPage(); push(); S.pages.splice(at,0,{id:'blank'+Date.now(),rot:0}); render();
    const sh=document.querySelectorAll('#pages .sheet')[at]; animate(sh,[{opacity:0,transform:'translateY(12px) scale(.96)'},{opacity:1,transform:'none'}],{duration:400,easing:EO}); sh?.scrollIntoView({behavior:scrollBehavior(),block:'center'});
    return chg(`Página en blanco añadida tras la página ${at}`); }
  if(t==='cert') return openCert(null,true);
  if(t==='stamp') return openStamp();
  const go=()=>startPlace(t,isSticky(t)?{sticky:true}:{});
  if(t==='sig'&&!sigSaved) return openSigPad({then:go,label:'Guardar'}); // Iniciales asks only for the initials (Tus iniciales), never the signature
  if(t==='ini'&&!initials()) return openInitials(go);
  go();
}
const EDITSEL='.pg > h1, .pg > h2, .pg > p';
const BLANKS='.blank';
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
/* the company stamp, as the Mac app makes it (sign/stamp-art.js): a picture the page and the download share */
let STAMP=stampSpec();
const STAMP_SHAPE={rect:'Rectangular',round:'Redondo',oval:'Ovalado'}, STAMP_INK={blue:'Azul',violet:'Violeta',black:'Negro',red:'Rojo'};
function openStamp(edit){
  const cur=stampSpec(edit?S.pages[edit.i].adds[edit.j]:STAMP); let shape=cur.shape, ink=cur.ink;
  const inp=(id,label,v,ph)=>`<div class="field"><label for="${id}">${label}</label><input id="${id}" value="${esc(v)}" placeholder="${ph}" autocomplete="off" spellcheck="false"></div>`;
  const s=modal(`<h2>Sello de empresa</h2>
    <div class="stprev" id="stP"></div>
    <div class="seg3" id="stShape" role="radiogroup" aria-label="Forma">${Object.entries(STAMP_SHAPE).map(([k,l])=>`<button type="button" role="radio" data-shape="${k}">${l}</button>`).join('')}</div>
    ${inp('stN','Nombre de la empresa',cur.name,'Estudio López, S.L.')}
    <div class="strow">${inp('stC','CIF / NIF',cur.cif,'B12345678')}${inp('stT','Teléfono',cur.phone,'Opcional')}</div>
    ${inp('stD','Dirección',cur.address,'Calle Mayor 1')}
    ${inp('stA','Código postal y ciudad',cur.city,'28001 Madrid')}
    <div class="inks" id="stInk" role="radiogroup" aria-label="Tinta"><span class="muted">Tinta</span>${Object.entries(STAMP_INK).map(([k,l])=>`<button type="button" role="radio" class="ink" data-ink="${k}" style="--c:${STAMP_INKS[k]}" aria-label="${l}" title="${l}"></button>`).join('')}</div>
    <div class="actions"><button class="btn g" type="button" id="stX">Cancelar</button><button class="btn primary" type="button" id="stO">${edit?'Guardar':'Colocar sello'}</button></div>`);
  const v=id=>s.querySelector('#'+id).value;
  const spec=()=>stampSpec({shape,ink,name:v('stN'),cif:v('stC'),address:v('stD'),city:v('stA'),phone:v('stT')});
  const marks=()=>{ s.querySelectorAll('#stShape button').forEach(b=>{ const on=b.dataset.shape===shape; b.classList.toggle('on',on); b.setAttribute('aria-checked',on); }); s.querySelectorAll('#stInk .ink').forEach(b=>{ const on=b.dataset.ink===ink; b.classList.toggle('on',on); b.setAttribute('aria-checked',on); }); };
  let timer=0; const prev=()=>{ clearTimeout(timer); timer=setTimeout(()=>{ if(s.isConnected) s.querySelector('#stP').innerHTML=stampHTML(spec(),true); },80); };
  const okSt=()=>s.querySelector('#stO').disabled=!v('stN').trim();
  marks(); s.querySelector('#stP').innerHTML=stampHTML(spec(),true); okSt();
  s.querySelectorAll('input').forEach(i=>i.oninput=()=>{ prev(); okSt(); });
  s.querySelector('#stShape').onclick=e=>{ const b=e.target.closest('[data-shape]'); if(!b) return; shape=b.dataset.shape; marks(); prev(); };
  s.querySelector('#stInk').onclick=e=>{ const b=e.target.closest('[data-ink]'); if(!b) return; ink=b.dataset.ink; marks(); prev(); };
  s.querySelector('#stX').onclick=close;
  s.querySelector('#stO').onclick=()=>{ if(!v('stN').trim()) return; STAMP=spec(); rememberStamp(STAMP); close(); if(edit){ push(); Object.assign(S.pages[edit.i].adds[edit.j],STAMP); render(); return chg('Sello cambiado'); } startPlace('stamp',{...STAMP,sticky:true}); };
  setTimeout(()=>s.querySelector(cur.name?'#stD':'#stN')?.focus(),0);
}
/* the stamp's picture; in the window (inWindow) an empty one shows the example, faint */
function stampHTML(a,inWindow){ const sp=stampSpec(a), empty=!sp.name; const art=stampArt(empty&&inWindow?{...sp,name:'Estudio López, S.L.',cif:'B12345678',city:'Madrid'}:sp);
  return `<img class="stamp-art${empty?' empty':''}" src="${art.src}" alt="${esc(sp.name||'Sello de empresa')}" draggable="false" style="--w:${stampWidth(art).toFixed(2)}">`; }
const placeName={stamp:'el sello',sig:'tu firma',ini:'tus iniciales',cert:'la firma digital',text:'el texto',date:'la fecha',check:'la marca',ink:'el dibujo',hl:'el resaltado',white:'lo tapado',redact:'lo tachado'};
const placeLabel={stamp:'Sello',sig:'Firma',ini:'Iniciales',cert:'Firma digital',text:'Texto',date:'Fecha',check:'Marca',ink:'Dibujar',hl:'Resaltar',white:'Tapar',redact:'Tachar'};
/* no label follows the pointer while a row is on: the cursor and the notice at the bottom say it (#placeTag stays hidden) */
const TAPW=mm('(pointer: coarse)').matches?'Toca':'Haz clic';
function startPlace(t,data={}){ endEditText(); $('#placeTag').textContent=placeLabel[t]; placing={t,...data}; document.body.classList.add('placing'); document.body.classList.toggle('marking',isMark(t)); document.body.classList.remove('tool-ink','tool-hl','tool-white','tool-redact'); if(isMark(t)) document.body.classList.add('tool-'+t); if(data.mine) foldThread(); /* Firmar por mí with no line to sign on: the page is what the person taps now, the chat does not cover it */ placeHint(); }
/* the hint while placing; a row that stays on (issue #213) says so until it ends: «Firma · Esc para terminar», on a phone with Listo */
function placeHint(){ const t=placing.t; if(!placing.sticky) return toast(`${TAPW} donde va ${placeName[t]}`,false,{label:'Cancelar',fn:()=>cancelPlace()});
  toast(toolStatus(placeLabel[t],placeName[t],TAPW==='Toca',t),false,TAPW==='Toca'?{label:'Listo',fn:()=>cancelPlace(),stay:true}:{buttons:[],stay:true}); $('.toast')._tool=true; if(t==='hl'||t==='ink') hlDots($('.toast'),t); }
function cancelPlace(silent){ if(!placing) return; const sticky=placing.sticky; placing.resolve?.(null); placing=null; $('#placeTag').hidden=true; document.body.classList.remove('placing','marking','tool-ink','tool-hl','tool-white','tool-redact'); const t=$('.toast'); if(!silent||(sticky&&t?._tool)) t?.remove(); }
/* a dialog or another document ends a row that stays on */
function endTool(){ if(placing?.sticky) cancelPlace(); }
let BUSY=false, SIGNDOWN=null;
/* the empty spot of a page or the line of underscores under the pointer: where a click may sign */
const siteTarget=t=>isEmptySpot(t)||(Boolean(t.closest?.('#pages .pdftext span[data-item]'))&&/^[\s_.…-]+$/.test(t.textContent||''));
$('#pages').addEventListener('pointerdown',e=>{ BUSY=editingText||!!selPl||GROUP.size>0||!!document.activeElement?.closest?.('[contenteditable]');
  // with a text open, this press closes it and the page is drawn again, so no click follows: a press on your own site signs when it is let go
  SIGNDOWN=null; if(BUSY&&!editingText&&!GROUP.size&&!placing&&e.button===0&&siteTarget(e.target)){ const spot=spotClicked(e); if(spot) SIGNDOWN={spot,x:e.clientX,y:e.clientY}; } },true);
document.addEventListener('pointerup',e=>{ const d=SIGNDOWN; SIGNDOWN=null; if(d&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<4) signAtSpot(d.spot).catch(captureError); },true);
/* Dibujar, Resaltar, Tapar and Tachar (sign/marks.js): with the row on, a press on a page draws the line or the box, over what is there too;
   each mark is its own Deshacer step and the row stays on. A click without a drag does nothing and the row stays on (Esc or Listo end it):
   it never falls through to a text or a signature. */
let markPressAt=0;
['selectstart','dragstart'].forEach(t=>$('#pages').addEventListener(t,e=>{ if(placing&&isMark(placing.t)) e.preventDefault(); },true));
$('#pages').addEventListener('pointerdown',e=>{ if(!placing||!isMark(placing.t)||(e.pointerType==='mouse'&&e.button!==0)) return; const c=e.target.closest?.('.sheet .content'); if(!c) return;
  e.preventDefault(); e.stopPropagation(); markPressAt=Date.now(); getSelection()?.removeAllRanges(); document.activeElement?.closest?.('#pages')&&document.activeElement.blur(); select(null); const kind=placing.t, i=[...document.querySelectorAll('#pages .sheet')].indexOf(c.parentElement);
  drawMark(e,{content:c,kind,toPct:(X,Y)=>localPct(c,X,Y)}).then(m=>{ markPressAt=Date.now(); if(placing?.t!==kind||!m) return;
    push(); const a={...m,k:Date.now(),...(kind==='hl'?{c:hlNow()}:kind==='ink'?{c:inkNow()}:{})}; (S.pages[i].adds||=[]).push(a); JUSTADD=a.k; render(); JUSTADD=null; if(!$('.toast')?._tool) placeHint(); }); },true);
$('#pages').addEventListener('click',e=>{
  if((placing&&isMark(placing.t))||Date.now()-markPressAt<600){ e.stopPropagation(); return; } // the press drew (or was a plain click); its click places nothing
  // a click on a signature site (the room by its label, its line of underscores, a signature field) signs there; elsewhere on an empty spot it starts a text
  const empty=isEmptySpot(e.target), onRule=!empty&&Boolean(e.target.closest?.('#pages .pdftext span[data-item]'))&&/^[\s_.…-]+$/.test(e.target.textContent||'');
  // your own site signs at once, even with a text open (the pointerdown has just closed it); the other party's site says whose it is and offers to send it, never an empty text
  if(!placing&&!editingText&&!GROUP.size&&e.detail===1&&getSelection().isCollapsed&&(empty||onRule)){ const spot=spotClicked(e); if(spot){ e.stopPropagation(); if(!BUSY) signAtSpot(spot).catch(captureError); return; }
    const theirs=theirClicked(e); if(theirs){ e.stopPropagation(); theirSite(theirs.role); return; }
    /* an empty spot starts nothing: a text is added only with + › Texto (17 Dec: a click on the page is often just a click) */ }
  if(!placing) return; const c=e.target.closest?.('.sheet .content'); if(!c){ cancelPlace(); return; }
  if(placing.sticky&&e.target.closest?.('.pl')){ cancelPlace(); return; } // a click on a placed item selects it and ends the row
  const i=[...document.querySelectorAll('#pages .sheet')].indexOf(c.parentElement), [px,py]=localPct(c,e.clientX,e.clientY);
  const x=Math.max(4,Math.min(96,px)), y=Math.max(3,Math.min(97,py));
  const placing0=placing; if(placing0.resolve){ const give=placing0.resolve; placing0.resolve=null; cancelPlace(true); $('.toast')?.remove(); give({page:i,x:+x.toFixed(2),y:+y.toFixed(2)}); return; }
  const a={...placing,x:isFinite(x)?+x.toFixed(2):50,y:isFinite(y)?+y.toFixed(2):50,k:Date.now()}; const sticky=placing0.sticky; if(!sticky){ cancelPlace(true); $('.toast')?.remove(); }
  push(); delete a.mine; delete a.sticky; (S.pages[i].adds||=[]).push(a); const signs=placing0.mine||a.t==='cert'||(a.t==='sig'&&!pageOf(3)); if(signs){ S.mine=a.t==='cert'?'cert':'sig'; S.stage='done'; S.signedAt=Date.now(); } JUSTADD=a.k; render(); JUSTADD=null;
  const el=document.querySelector(`#pages .pl[data-p="${i}"][data-j="${S.pages[i].adds.length-1}"]`); select(el); a.t==='sig'?drawSignature(el):glow(el);
  if(a.t==='sig'&&isReal()) fitClicked(i,a,el);
  if(sticky){ if(hasCert()||S.theirs==='signed') chg('Añadido'); else if(!$('.toast')?._tool) placeHint(); } // each click is its own Undo step; the status stays
  else if(a.t==='text') focusEnd(el?.querySelector('.pltext')); else if(signs&&a.t==='sig') toast('Firmado',true); else if(a.t==='cert') toast('Firmado con certificado',true); else chg('Añadido');
},true);
/* a click on an empty spot of a real page that lands on a signature site (its area plus SPOT_PAD px): that site; null elsewhere */
const SPOT_PAD=12;
function spotClicked(e){ if(!isReal()) return null; const c=e.target.closest?.('.sheet .content'); if(!c) return null; const i=[...document.querySelectorAll('#pages .sheet')].indexOf(c.parentElement), [x,y]=localPct(c,e.clientX,e.clientY), W=c.offsetWidth||1, H=c.offsetHeight||1;
  return signSpotAt({page:i,x,y},{x:SPOT_PAD/W*100,y:SPOT_PAD/H*100}); }
/* the other party's signature site under a click: { spot, role }, or null */
function theirClicked(e){ if(!isReal()) return null; const c=e.target.closest?.('.sheet .content'); if(!c) return null; const i=[...document.querySelectorAll('#pages .sheet')].indexOf(c.parentElement), [x,y]=localPct(c,e.clientX,e.clientY), W=c.offsetWidth||1, H=c.offsetHeight||1;
  return theirSpotAt({page:i,x,y},{x:SPOT_PAD/W*100,y:SPOT_PAD/H*100}); }
/* «Aquí firma el arrendatario», with the button that sends the document to them */
function theirSite(role){ const the=/a$/.test(role)?'la':'el'; toast(LANG==='en'?`The ${role} signs here`:`Aquí firma ${the} ${role}`,false,{label:LANG==='en'?'Send to sign':'Enviar para que firme',fn:()=>openSend(null,'sign')}); }
/* a signature placed with a click on a real page: its left edge on the click, smaller or moved off the text read on the page */
function fitClicked(i,a,el){ fitPlaced({page:i,x:a.x,y:a.y}).then(g=>{ if(!g||S.pages[i]?.adds?.at(-1)!==a) return; a.x=+g.x.toFixed(2); a.y=+g.y.toFixed(2); if(g.s!==1) a.s=g.s; else delete a.s; if(el?.isConnected){ el.style.left=a.x+'%'; el.style.top=a.y+'%'; el.style.setProperty('--s',a.s||1); } },e=>captureError(e)); }
function pruneEmpty(){ let ch=false; S.pages.forEach(p=>{ if(!p.adds) return; const n=p.adds.length; p.adds=p.adds.filter(a=>a.t!=='text'||(a.text||'').trim()); if(p.adds.length!==n) ch=true; }); if(ch) render(); }
/* a click on screen → % of the page, undoing the page's rotation */
function localPct(c,X,Y){ const r=c.getBoundingClientRect(), dx=X-(r.left+r.width/2), dy=Y-(r.top+r.height/2), rot=+(c.parentElement.className.match(/\br(90|180|270)\b/)?.[1]||0), W=c.offsetWidth||r.width, H=c.offsetHeight||r.height;
  const [lx,ly]=rot===90?[dy,-dx]:rot===180?[-dx,-dy]:rot===270?[-dy,dx]:[dx,dy]; return [(lx+W/2)/W*100,(ly+H/2)/H*100]; }
/* focus with the caret at the end, so the next key already types in it */
function focusEnd(t){ if(!t) return; t.focus(); const r=document.createRange(); r.selectNodeContents(t); r.collapse(false); const g=getSelection(); g.removeAllRanges(); g.addRange(r); }
function select(el){ if(GROUP.size){ GROUP.clear(); groupTouch=false; showGroup(); } const ae=document.activeElement; if(el&&ae&&ae!==document.body&&ae.closest?.('input,textarea,select,[contenteditable]')&&!el.contains(ae)) ae.blur(); document.querySelectorAll('#pages .pl.sel').forEach(x=>x.classList.remove('sel')); selPl=el||null; el?.classList.add('sel'); syncTextBar(); }
function removePl(el){ removePls([el]); }
/* Removes the elements as one change: one Deshacer brings them all back. */
function removePls(els){ els=els.filter(el=>el?.isConnected); if(els.length) removeKeys(els.map(plKey),els); }
/* The same removal by keys "page:index" (the ask box's remove_items); 'mine' is the sample's own signature line. Resolves when they are gone. */
function removeKeys(keys,els=[]){ const real=keys.filter(k=>k!=='mine'), own=keys.includes('mine'); if(removePls.busy||(!real.length&&!own)) return Promise.resolve(); removePls.busy=true; push();
  if(!els.length) els=real.map(k=>{ const {page,index}=parseKey(k); return document.querySelector(`#pages .pl[data-p="${page}"][data-j="${index}"]`); }).filter(Boolean);
  els.forEach(el=>animate(el,[{opacity:1},{opacity:0,transform:'translate(-50%,-50%) scale(.8)'}],{duration:150,easing:'ease-in',fill:'forwards'})); return new Promise(res=>setTimeout(()=>{ removePls.busy=false; const gone=removeMany(S.pages,real); if(own){ S.mine=null; S.stage='sign'; } selPl=null; GROUP.clear(); groupTouch=false; showGroup(); const has=t=>gone.some(g=>g.t===t); if((has('sig')||has('cert'))&&!pageOf(3)&&!S.pages.some(p=>p.adds?.some(a=>a.t==='sig'||a.t==='cert'))){ S.mine=null; S.stage='sign'; } if(has('cert')&&S.mine==='cert'&&pageOf(3)&&!hasPlacedCert()){ S.mine=null; S.stage='sign'; } render(); chg('Quitado'); res(); },140)); }
/* Several elements chosen together (GROUP: their keys "page:index"). With the mouse: a box dragged over the page, or Shift + click; on a phone: a long press, then taps.
   groupTouch: chosen by touch, so the bar shows Borrar (N) and a tap adds or takes out an element. One element chosen with the mouse is the usual selection (selPl). */
let GROUP=new Set(), groupTouch=false;
const plKey=el=>keyOf(+el.dataset.p,+el.dataset.j);
const plOf=k=>{ const [p,j]=k.split(':'); return S.pages[+p]?.adds?.[+j]?document.querySelector(`#pages .pl[data-p="${p}"][data-j="${j}"]`):null; };
const groupEls=()=>[...GROUP].map(plOf).filter(Boolean);
const itemOf=el=>S.pages[+el.dataset.p].adds[+el.dataset.j];
function showGroup(){
  document.querySelectorAll('#pages .pl.sel').forEach(x=>x.classList.remove('sel')); groupEls().forEach(el=>el.classList.add('sel')); $('#pages').classList.toggle('grp',GROUP.size>0);
  const bar=$('.toast.grpbar');
  if(!groupTouch||!GROUP.size) return bar?.remove();
  if(bar?.dataset.n===String(GROUP.size)) return;
  toast('',false,{label:`Borrar (${GROUP.size})`,fn:()=>removePls(groupEls()),stay:true}); const t=$('.toast'); t.classList.add('grpbar'); t.dataset.n=GROUP.size;
}
function setGroup(keys,touch=groupTouch){
  const ks=[...new Set(keys)].filter(k=>plOf(k));
  if(ks.length<2&&!(touch&&ks.length)) return select(ks.length?plOf(ks[0]):null);
  const ae=document.activeElement; if(ae&&ae!==document.body&&ae.closest?.('#pages [contenteditable]')) ae.blur();
  selPl=null; GROUP=new Set(ks); groupTouch=touch; showGroup(); syncTextBar();
}
/* Drags the group by the element under the pointer; without a move, a tap takes it out (phone) or leaves it alone chosen (mouse). One Deshacer undoes the move. */
function dragGroup(e,el){
  const key=plKey(el), was=GROUP.has(key); if(!was) setGroup([...GROUP,key]);
  const els=groupEls(), ce=el.parentElement, sx=e.clientX, sy=e.clientY, [x0,y0]=localPct(ce,sx,sy), from=els.map(g=>({x:parseFloat(g.style.left),y:parseFloat(g.style.top)})); let moved=false;
  const mv=ev=>{ if(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<3) return; if(!moved){ moved=true; push(); els.forEach(g=>g.classList.add('dragging')); }
    const [x1,y1]=localPct(ce,ev.clientX,ev.clientY); moveGroup(from,x1-x0,y1-y0).forEach((p,i)=>{ els[i].style.left=p.x+'%'; els[i].style.top=p.y+'%'; }); };
  const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); removeEventListener('pointercancel',up); els.forEach(g=>g.classList.remove('dragging'));
    if(moved) return els.forEach(g=>{ const a=itemOf(g); a.x=+parseFloat(g.style.left).toFixed(2); a.y=+parseFloat(g.style.top).toFixed(2); });
    if(!was) return; if(groupTouch) setGroup([...GROUP].filter(k=>k!==key)); else select(el); };
  addEventListener('pointermove',mv); addEventListener('pointerup',up); addEventListener('pointercancel',up);
}
/* The box dragged with the mouse from an empty spot of a page: every element it touches is chosen (with Shift, added to what was chosen). */
function startMarquee(e,base){
  const sx=e.clientX, sy=e.clientY; let box=null;
  const mv=ev=>{ if(!box&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<4) return;
    if(!box){ box=document.createElement('div'); box.className='marquee'; document.body.appendChild(box); document.body.classList.add('marqueeing'); getSelection()?.removeAllRanges(); }
    const r=boxFrom(sx,sy,ev.clientX,ev.clientY); Object.assign(box.style,{left:r.left+'px',top:r.top+'px',width:(r.right-r.left)+'px',height:(r.bottom-r.top)+'px'});
    const hit=[...document.querySelectorAll('#pages .pl')].filter(el=>touches(r,el.getBoundingClientRect())).map(plKey);
    setGroup([...base,...hit.filter(k=>!base.includes(k))],false); };
  const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); removeEventListener('pointercancel',up); if(!box) return;
    box.remove(); document.body.classList.remove('marqueeing');
    const eat=ev=>{ ev.stopPropagation(); ev.preventDefault(); }; addEventListener('click',eat,{capture:true,once:true}); setTimeout(()=>removeEventListener('click',eat,{capture:true}),0); };
  addEventListener('pointermove',mv); addEventListener('pointerup',up); addEventListener('pointercancel',up);
}
document.addEventListener('pointerdown',e=>{
  const hz=e.target.closest?.('.plsize');
  if(hz){ e.preventDefault(); e.stopPropagation(); const el=hz.closest('.pl'), a=S.pages[+el.dataset.p].adds[+el.dataset.j], s0=a.s||1, sx=e.clientX; push();
    const mv=ev=>{ a.s=Math.max(.5,Math.min(2.5,s0+(ev.clientX-sx)/120)); el.style.setProperty('--s',a.s); };
    const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); };
    addEventListener('pointermove',mv); addEventListener('pointerup',up); return; }
  if(e.target.closest?.('.pldel')) return;
  const el=e.target.closest?.('#pages .pl');
  const chosen=GROUP.size?[...GROUP]:selPl?[plKey(selPl)]:[], mouse=e.pointerType!=='touch';
  if(!el){ if(e.target.closest?.('.toast')) return; const box=mouse&&e.button===0&&!placing&&!editingText&&isEmptySpot(e.target);
    if(!(box&&e.shiftKey)){ select(null); if(!e.target.closest?.('.pltext')) pruneEmpty(); }
    if(box) startMarquee(e,e.shiftKey?chosen.filter(k=>plOf(k)):[]); return; }
  if(e.target.closest?.('.pltext')&&document.activeElement===e.target.closest?.('.pltext')) return;
  if(e.shiftKey&&mouse){ e.preventDefault(); return setGroup(toggleKey(chosen,plKey(el)),false); }
  if(GROUP.size&&(GROUP.has(plKey(el))||groupTouch)){ e.preventDefault(); return dragGroup(e,el); }
  e.preventDefault(); el.classList.toggle('was-sel',el.classList.contains('sel')); select(el);
  const ce=el.parentElement, sx=e.clientX, sy=e.clientY, [x0,y0]=localPct(ce,sx,sy), ox=parseFloat(el.style.left), oy=parseFloat(el.style.top); let moved=false, long=false;
  // on a phone, a long press without moving starts choosing several elements
  const lp=e.pointerType==='touch'?setTimeout(()=>{ if(moved||!el.isConnected) return; long=true; setGroup([plKey(el)],true); },500):0;
  const mv=ev=>{ const dx=ev.clientX-sx, dy=ev.clientY-sy; if(long||(!moved&&Math.hypot(dx,dy)<3)) return; if(!moved){moved=true; clearTimeout(lp); push(); el.classList.add('dragging');}
    const [x1,y1]=localPct(ce,ev.clientX,ev.clientY); el.style.left=Math.max(2,Math.min(98,ox+x1-x0))+'%'; el.style.top=Math.max(2,Math.min(98,oy+y1-y0))+'%'; };
  const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); removeEventListener('pointercancel',up); clearTimeout(lp); el.classList.remove('dragging'); if(long) return;
    const a=S.pages[+el.dataset.p].adds[+el.dataset.j];
    if(moved){ a.x=+parseFloat(el.style.left).toFixed(2); a.y=+parseFloat(el.style.top).toFixed(2); }
    else if(a.t==='sig'&&el.classList.contains('was-sel')) changeSignature();
    else if(a.t==='check'&&el.classList.contains('was-sel')){ push(); a.cross=!a.cross; render(); toast(a.cross?'Cambiado a ✗':'Cambiado a ✓',true); } };
  addEventListener('pointermove',mv); addEventListener('pointerup',up); addEventListener('pointercancel',up);
});
document.addEventListener('click',e=>{ const d=e.target.closest?.('.pldel'); if(d) removePl(d.closest('.pl')); });
document.addEventListener('focusout',e=>{ const t=e.target.closest?.('#pages .pltext'); if(!t||t.textContent.trim()) return; const el=t.closest('.pl'); setTimeout(()=>{ if(!el.isConnected) return; S.pages[+el.dataset.p].adds.splice(+el.dataset.j,1); selPl=null; render(); },0); });
document.addEventListener('input',e=>{ const t=e.target.closest?.('#pages .pltext'); if(!t) return; const el=t.closest('.pl'); S.pages[+el.dataset.p].adds[+el.dataset.j].text=t.textContent; });
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){ const a=document.activeElement, back=(!addMenu.hidden||placing)&&!$('#layer .modal')&&(addMenu.contains(a)||!a||a===document.body); cancelPlace(); setAddMenu(false); select(null); endEditText(); clearPicks(); if(back) fab.focus(); }
  if((e.key==='Backspace'||e.key==='Delete')&&selPl&&!e.target.closest?.('[contenteditable],input')){ e.preventDefault(); removePl(selPl); }
  if((e.key==='Backspace'||e.key==='Delete')&&GROUP.size&&!e.target.closest?.('[contenteditable],input,textarea')){ e.preventDefault(); removePls(groupEls()); }
  const arrows={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  if(arrows[e.key]&&GROUP.size&&!e.target.closest?.('[contenteditable],input,textarea')){ e.preventDefault(); const els=groupEls(), st=e.shiftKey?2:.4; push(); moveGroup(els.map(itemOf),arrows[e.key][0]*st,arrows[e.key][1]*st).forEach((p,i)=>{ const a=itemOf(els[i]); a.x=+p.x.toFixed(2); a.y=+p.y.toFixed(2); els[i].style.left=a.x+'%'; els[i].style.top=a.y+'%'; }); }
  if(arrows[e.key]&&selPl&&!e.target.closest?.('[contenteditable],input')){ e.preventDefault(); const a=S.pages[+selPl.dataset.p].adds[+selPl.dataset.j], st=e.shiftKey?2:.4; push(); a.x=Math.max(2,Math.min(98,a.x+arrows[e.key][0]*st)); a.y=Math.max(2,Math.min(98,a.y+arrows[e.key][1]*st)); selPl.style.left=a.x+'%'; selPl.style.top=a.y+'%'; }
  if(e.key==='Enter'&&!e.shiftKey&&e.target.closest?.('.pltext')){ e.preventDefault(); e.target.blur(); }
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='d'&&selPl&&!e.target.closest?.('[contenteditable],input,textarea')){ e.preventDefault(); const i=+selPl.dataset.p, a=S.pages[i].adds[+selPl.dataset.j]; push();
    const b={...JSON.parse(JSON.stringify(a)),x:Math.min(96,a.x+3),y:Math.min(97,a.y+3),k:Date.now()}; S.pages[i].adds.push(b); JUSTADD=b.k; render(); JUSTADD=null;
    select(document.querySelector(`#pages .pl[data-p="${i}"][data-j="${S.pages[i].adds.length-1}"]`)); chg('Duplicado'); }
});
document.addEventListener('dblclick',e=>{ const el=e.target.closest?.('#pages .pl'); if(!el) return; const i=+el.dataset.p, j=+el.dataset.j, a=S.pages[i].adds[j];
  if(a.t==='text') el.querySelector('.pltext')?.focus();
  if(a.t==='date'){ push(); S.pages[i].adds[j]={t:'text',text:today,x:a.x,y:a.y,s:a.s,k:Date.now()}; render(); const t=document.querySelector(`#pages .pl[data-p="${i}"][data-j="${j}"] .pltext`); t?.focus(); if(t) getSelection().selectAllChildren(t); }
  if(a.t==='stamp') openStamp({i,j}); });

function curPage(){ const i=[...document.querySelectorAll('.thumb')].findIndex(t=>t.classList.contains('cur')); return i<0?1:i+1; }
$('#dlBtn').onclick=()=>openDownload();
$('#myData').onclick=()=>fx.openDetails();
$('#sendBtn').onclick=()=>openSend();

/* ---------- ask box ---------- */
let HIST=[], hIdx=0;  // request history for the arrow keys; the ask module calls remember()

/* every step goes through run(): the request decides the action, the registry does it.
   An action that doesn't exist answers with its message; one that throws shows a warning and is reported. */
function act(name,input){
  return Promise.resolve(run(name,input)).then(res=>{ if(res&&res.ok===false&&res.reason==='not_available') answer(res.message); return res; },
    err=>{ captureError(err); toast('Algo ha fallado. Inténtalo de nuevo.'); });
}
const done=()=>({ok:true});
/* an element at the page i (0-based): the text and the date stay on the page, selected so they can be moved */
function putItem(i,a){ push(); (S.pages[i].adds||=[]).push({...a,k:Date.now()}); JUSTADD=S.pages[i].adds.at(-1).k; render(); JUSTADD=null;
  const added=document.querySelector(`#pages .pl[data-p="${i}"][data-j="${S.pages[i].adds.length-1}"]`); select(added); glow(added); chg('Añadido. Arrástralo a su sitio.'); }
function addInitialsEverywhere(){ const go3=()=>{ push(); const k=Date.now(); S.pages.forEach((p,i)=>(p.adds||=[]).push({t:'ini',x:92,y:95,k:k+i})); render(); glow(document.querySelectorAll('#pages .pl-ini')); chg(`Iniciales en ${S.pages.length} páginas`); }; return initials()?go3():openInitials(go3); }
function movePage(from,to){ const i=from-1, j=to-1; if(!S.pages[i]) return toast(`No hay página ${from}`); if(!S.pages[j]) return toast(`No hay página ${to}`); if(i===j) return; push(); const [pg]=S.pages.splice(i,1); S.pages.splice(j,0,pg); render(); chg(`Página ${from} movida`); }
function badPage(pages){ const bad=pages.find(x=>!S.pages[x-1]); if(bad===undefined) return false; toast(`No hay página ${bad}`); return true; }
const invalid=()=>({ok:false,reason:'invalid_input'});
/* the signature, the initials and the stamp kept in this browser */
{ const sv=recallSigning(); if(sv?.signature){ ({text:SIGTXT='',png:mySig=null,ink:INK=INK}=sv.signature); sigSaved=Boolean(SIGTXT||mySig); } if(sv?.initials) INI=sv.initials; if(sv?.stamp) STAMP=stampSpec(sv.stamp); }
/* Firmar por mí on a real PDF: the signature goes at page i (0-based), x and y in % of the page */
function putSignature(i,x,y,align){ if(!S.pages[i]) return; push(); const a={t:'sig',x,y,k:Date.now()}; (S.pages[i].adds||=[]).push(a);
  S.mine='sig'; S.stage='done'; S.signedAt=Date.now(); JUSTADD=a.k; render(); JUSTADD=null;
  const el=document.querySelector(`#pages .pl[data-p="${i}"][data-j="${S.pages[i].adds.length-1}"]`);
  if(align==='start'&&el){ const left=async()=>{ try{ await el.querySelector('img')?.decode(); }catch{} const w=el.offsetParent?.clientWidth; if(w&&el.isConnected){ a.x=Math.min(x+el.offsetWidth/2/w*100,100-el.offsetWidth/2/w*100); el.style.left=a.x+'%'; } }; left(); }
  select(el); drawSignature(el); toast('Firmado',true); }
/* the actions of the prototype, with the names of shared/tools.json; the input follows each input_schema */
register('answer',({text,evidence})=>{ answer(text,evidence); return done(); });
register('open_file',({mode})=>{ if(mode==='open'){ $('#fileIn').value=''; $('#fileIn').click(); } else { $('#pdfIn').value=''; $('#pdfIn').click(); } return done(); });
register('delete_pages',({pages})=>{ if(badPage(pages)) return invalid(); delIdx(pages.map(x=>x-1)); return done(); });
const glowPages=idx=>glow(idx.flatMap(i=>[document.querySelectorAll('#pages .sheet')[i],document.querySelectorAll('#rail .thumb .mini')[i]]));
register('rotate_pages',({pages,degrees})=>{ if(badPage(pages)) return invalid(); rotIdx(pages.map(x=>x-1),degrees); glowPages(pages.map(x=>x-1)); return done(); });
register('duplicate_pages',({pages,copies=1})=>{ if(badPage(pages)||!Number.isInteger(copies)||copies<1||copies>10) return invalid(); dupIdx(pages.map(x=>x-1),copies); return done(); });
register('move_page',({from,to})=>{ if(badPage([from,to])) return invalid(); movePage(from,to); glowPages([to-1]); return done(); });
register('download',({format}={})=>{ if(format==='page') dl.downloadNow({format:'pdf',pages:'current'}); else openDownload(format==='images'?'png':format==='pdf'?'pdf':undefined); return done(); });
register('undo',()=>{ undo(); return done(); });
register('redo',()=>{ redo(); return done(); });
setupSigning({ // sign/ registers sign, add_item and ask_user; this is what it needs from the prototype
  state:()=>S, docId:()=>curDoc, side:()=>S.side||'', setSide:r=>{ S.side=r; saveReal(); }, isReal, details:()=>({name:ME.name||S.fields?.name||'',dni:ME.dni||S.fields?.dni||''}),
  hasSignature:()=>sigSaved, canSign:()=>mainMode==='sign'||mainMode==='missing', signatureHtml:()=>sigInner('ghost',false), fillDate:p=>fx?fx.putDate(p):false,
  openSignature:then=>openSigPad(then?{then}:{}), signProto:()=>signMine(false), chatQuestion, foldThread,
  placeSignature:({page,x,y,align})=>putSignature(page,x,y,align), startPlace,
  currentPage:()=>Math.max(0,curPage()-1), putItem, addKind, initialsEverywhere:addInitialsEverywhere,
  showPage:i=>document.querySelectorAll('#pages .sheet')[i]?.scrollIntoView({behavior:scrollBehavior(),block:'center'}),
  askUser:w=>{ if(w==='details') fx.openDetails(); else askUserOther({window:w}); },
  selected:()=>{ const a=selPl&&S.pages[+selPl.dataset.p]?.adds?.[+selPl.dataset.j]; return a?{page:+selPl.dataset.p,index:+selPl.dataset.j,item:a,el:selPl}:null; },
  push, removeSelected:()=>removePl(selPl), removeItems:keys=>removeKeys(keys),
  ownItems:()=>{ const p=pageOf(3); return p&&S.mine==='sig'?[{type:'signature',page:p,id:'mine',key:'mine'}]:p&&S.mine==='cert'&&!hasPlacedCert()?[{type:'cert',page:p,id:'mine',key:'mine'}]:[]; }, refreshItem:(el,a)=>{ el.style.setProperty('--s',a.s||1); el.setAttribute('data-align',a.align||'left'); el.setAttribute('data-color',a.color||'blue'); el.toggleAttribute('data-bold',!!a.bold); },
  signing:()=>{ const o=ownSig(); return {png:o.png,text:o.text,ink:o.ink,initials:initials(),today}; },
  toast, clearSigning:()=>{ mySig=null; SIGTXT=''; INK='#1f2a6b'; sigSaved=false; INI=''; STAMP=stampSpec(); [S,...Object.values(DOCS)].forEach(d=>delete d.side); render(); } });
// ask_user: fill registers it last and takes 'details'; the rest comes here. The signature window behaves as sign/ wants.
const askUserOther=({window})=>{
  if(window==='signature') openSigPad(S.stage==='done'?{}:{then:()=>signForMe()});
  else if(window==='signer') openSend();
  else if(window==='certificate') askCertificate(); // the ask box: the saved certificate asks only for the password, at the signature site
};
if(LATER.send){
register('send',({signer}={})=>{ openSend(signer,'sign'); return done(); }); // the action sends for a signature: the window opens on «Para que firme»
register('remind',()=>{ if(!isReal()) openSend(); else send.remind(); return done(); });
}
$('[data-add="cert"]').hidden=!LATER.cert;
register('translate',async input=>{ await openTranslation(input); return done(); });

function hasPlacedCert(){ return S.pages.some(p=>p.adds?.some(a=>a.t==='cert')); }
function hasCert(){ return S.mine==='cert'||S.pages.some(p=>p.adds?.some(a=>a.t==='cert')); }
/* translation: a reading copy made on the device (Chrome's Translator API); the document doesn't change */
async function openTranslation(input={}){ const r=await translateDocument(input.language,input); if(!r.ok) return answer(r.message);
  const s=modal(`<h2></h2><p class="muted" style="margin:-8px 0 0;font-size:12px"></p><div class="trans a-noi18n"></div><div class="actions"><button class="btn primary" type="button" id="tx">Cerrar</button></div>`);
  const tag=document.createElement('abbr'); tag.className='ai'; tag.tabIndex=0; tag.title=r.aiTitle; tag.textContent='IA'; s.querySelector('h2').textContent=r.heading+' '; s.querySelector('h2').append(tag); aiTip(s);
  s.querySelector('.muted').textContent=r.note;
  s.querySelector('.trans').append(...r.pages.map(p=>{ const d=document.createElement('section'), h=document.createElement('h3'), t=document.createElement('p'); h.textContent=`${r.pageLabel} ${p.n}`; t.textContent=p.text; t.style.whiteSpace='pre-line'; d.append(h,t); return d; }));
  s.querySelector('#tx').onclick=close; }
function pageOf(id){ return S.pages.findIndex(p=>p.id===id)+1; }
function replaceText(a,b){ const re=new RegExp(esc(a).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'); const sheets=[...document.querySelectorAll('#pages .sheet')]; let n=0; const ch=[];
  S.pages.forEach((p,i)=>sheets[i]?.querySelectorAll(EDITSEL).forEach((el,k)=>{ const c=el.cloneNode(true); c.querySelectorAll(BLANKS).forEach((x,j)=>x.replaceWith(`{{b${j}}}`)); const m=c.innerHTML.match(re); if(!m) return; n+=m.length; ch.push([p.id,k,c.innerHTML.replace(re,esc(b))]); }));
  if(!n) return toast('No aparece en el documento');
  push(); ch.forEach(([pid,k,h])=>((S.textEdits||={})[pid]||={})[k]=h); render(); chg(n===1?'1 cambio':`${n} cambios`); }
function findText(term){ document.querySelectorAll('#pages mark.hit').forEach(m=>m.replaceWith(m.textContent)); const re=new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'); let n=0, first=null;
  document.querySelectorAll('#pages .pg').forEach(pg=>{ const w=document.createTreeWalker(pg,NodeFilter.SHOW_TEXT); const nodes=[]; let x; while((x=w.nextNode())) if(re.test(x.nodeValue)) nodes.push(x); re.lastIndex=0;
    nodes.forEach(nd=>{ const span=document.createElement('span'); span.innerHTML=esc(nd.nodeValue).replace(new RegExp(re.source,'gi'),m=>{ n++; return `<mark class="hit">${m}</mark>`; }); nd.replaceWith(...span.childNodes); }); });
  first=document.querySelector('#pages mark.hit'); first?.scrollIntoView({behavior:scrollBehavior(),block:'center'}); toast(n?`${n} resultado${n>1?'s':''}`:'No aparece en el documento'); }
/* an answer in the box; the ask module adds the IA label when a model answered (never on a blocked answer or a message of the app) */
function answer(txt,evidence){ const o=$('#askOut'); keepAnswers(o); o.innerHTML='<div class="answer glass"><div class="ansbody"><span class="anstext"></span></div><button class="ansx" type="button" aria-label="Cerrar" title="Cerrar"><svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></button></div>'; if(String(txt).includes('\n')) qText(o.querySelector('.anstext'),txt); else o.querySelector('.anstext').textContent=txt; /* «Rellenado.» with a muted line under it */
  /* the quotes the API checked, each in its block under the answer: a click scrolls to their page. The IA label and the thumbs go in the meta row (ask/view.js) */
  const q=quoteList(document,evidence,{onPage:n=>document.querySelectorAll('#pages .sheet')[n-1]?.scrollIntoView({behavior:scrollBehavior(),block:'start'})}); if(q) o.querySelector('.ansbody').append(q);
  o.querySelector('.ansx').onclick=()=>o.innerHTML=''; aiTip(o); }
/* the guided fill (#224): one question at a time in the box, with its buttons; the answer is typed in the box itself */
/* below: the question comes back under the answer the box just gave (a request made while it waited), which stays */
/* a question of the chat: its first line is the question, the next ones what helps with it; «· » lines are a list */
function qText(el,txt){ el.dataset.text=String(txt??''); const lines=String(txt??'').split('\n').map(l=>l.trim()).filter(Boolean); el.textContent=''; let ul=null;
  for(const l of lines){ if(l.startsWith('· ')){ if(!ul){ ul=document.createElement('ul'); ul.className='convo-list-items'; el.append(ul); } const li=document.createElement('li'); li.textContent=l.slice(2); ul.append(li); } else { ul=null; const sp=document.createElement('span'); sp.className='convo-line'; sp.textContent=l; el.append(sp); } } }
/* an answer on screen stays in the thread when the box shows something else (an answer given while the fill asked, then «Rellenado.») */
function keepAnswers(o,{remove=false}={}){ o.querySelectorAll(':scope > .answer:not(.guide):not(.convo-dup):not(.waiting):not(.waking)').forEach(c=>{ const at=c.querySelector('.anstext'), t=(at?.dataset.text||at?.textContent)?.trim(); if(t&&t!==READING){ chatNote('app',t); if(remove) c.remove(); } }); }
function askInBox(txt,buttons=[],{below=false}={}){ const o=$('#askOut'), html='<div class="answer glass guide"><div class="ansbody"><span class="anstext"></span><div class="guidebtns"></div></div></div>';
  o.querySelector('.guide')?.remove(); if(below&&o.querySelector('.answer')) o.insertAdjacentHTML('beforeend',html); else { keepAnswers(o); o.innerHTML=html; } /* an answer on screen stays in the thread */ const g=o.querySelector('.guide'); qText(g.querySelector('.anstext'),txt);
  const row=g.querySelector('.guidebtns'); buttons.forEach(b=>{ const x=document.createElement('button'); x.type='button'; x.className='btn g sm'; x.textContent=b.label; x.onclick=()=>{ answered(txt,b.label); b.fn(); }; row.append(x); });
  if(!mm('(pointer: coarse)').matches) $('#askIn').focus({preventScroll:true}); }
/* the end of a fill folds the chat the fill expanded: «Listo» or «Vale, lo dejo aquí» stays as the answer of the box */
/* the next step (¿Lo firmas tú o se lo envías a alguien? with its chips) follows it in the chat as the next message */
function sayInBox(txt){ const end=txt.startsWith('Rellenado.')||txt==='Vale, lo dejo aquí.'; if(end) foldChat(); if(end&&txt.includes('\n')) return chatNote('app',txt); /* «Rellenado.» with what was left blank goes in the thread above the next question */ answer(txt); if(txt==='Rellenado.') setTimeout(joinNext,0); }
/* «Rellenado.» and the next step are one message: «Rellenado. ¿Lo firmas tú o se lo envías a alguien?» with its chips */
function joinNext(){ const line=$('#nextStep:not([hidden]) .nsline'), card=$('#askOut .answer:not(.guide)'); if(!line||card?.querySelector('.anstext')?.textContent!=='Rellenado.'||line.textContent.startsWith('Rellenado.')) return; line.textContent=`Rellenado. ${line.textContent}`; card.remove(); }
/* a question of the chat answered with a chip or by typing: the question and her answer stay in the thread, in that order */
function answered(question,said){ keepAnswers($('#askOut'),{remove:true}); /* an answer above the question goes first, in its place */ chatNote('app',String(question??'').split('\n')[0]); chatNote('me',said); } // the question alone stays in the thread, its hint goes
/* the field says what the box asks for while it asks for a detail; '' gives the field its own text back */
let DPROMPT=''; function askPlaceholder(t,key){ DPROMPT=t||''; const a=AUTOFILL[key], i=$('#askIn'); i.autocomplete=DPROMPT&&a?a.ac:'off'; if(DPROMPT&&a) i.name=a.name; else i.removeAttribute('name'); if(DPROMPT) i.placeholder=DPROMPT; else setMain(); } // while the box asks a detail, the browser offers its saved value
/* while the box asks for a detail, what is typed is the answer, also while the request that asked waits for it */
window.addEventListener('submit',e=>{ if(e.target.id!=='askForm'||!fx?.askingDetails()) return; const v=$('#askIn').value.trim(); if(!v) return; const qe=$('#askOut .guide .anstext'), q=qe?.dataset.text??qe?.textContent??''; if(!fx.takeDetail(v)) return; /* not an answer: the box answers it and asks again */ e.preventDefault(); e.stopImmediatePropagation(); $('#askIn').value=''; $('#askIn').dispatchEvent(new Event('input',{bubbles:true})); answered(q,v); },true);
/* while the field map reads the document (a few seconds): a line in the box, gone when the map comes back unless something replaced it */
const READING='Leyendo el documento…';
function readingDoc(on){ if(on){ if(!$('#askOut').innerHTML.trim()) askInBox(READING); } else if($('#askOut .guide .anstext')?.textContent===READING) $('#askOut').innerHTML=''; }
/* art. 50: the IA tag says an AI answers; tap shows it on a phone */
function aiTip(root){ root.querySelectorAll('.ai').forEach(a=>a.onclick=()=>toast(a.title)); }
function flash(k){ document.querySelectorAll(`#pages .blank[data-k="${k}"]`).forEach(b=>{b.classList.add('hl');b.scrollIntoView({behavior:scrollBehavior(),block:'center'});setTimeout(()=>b.classList.remove('hl'),1500)}); }
$('#askIn').addEventListener('input',()=>{ if($('#askOut').innerHTML&&!$('#askOut .guide')) $('#askOut').innerHTML=''; $('#askForm .go').disabled=!$('#askIn').value.trim(); });
$('#askIn').addEventListener('keydown',e=>{ const i=$('#askIn'); if(!HIST.length) return; const free=!i.value||i.value===HIST[hIdx];
  if(e.key==='ArrowUp'&&free&&hIdx>0){ e.preventDefault(); i.value=HIST[--hIdx]; }
  else if(e.key==='ArrowDown'&&free&&hIdx<HIST.length){ e.preventDefault(); hIdx++; i.value=HIST[hIdx]??''; }
  else return; $('#askForm .go').disabled=!i.value.trim(); });
document.addEventListener('keydown',e=>{ if(e.key==='/'&&$('#doc').classList.contains('on')&&!e.target.closest?.('input,textarea,[contenteditable]')&&!$('.modal')){ e.preventDefault(); $('#askIn').focus(); } });
$('#askForm .go').disabled=true;

/* ---------- toast ---------- */
/* a change to a document someone has already signed always says so */
function chg(msg,action){ if(hasCert()) return toast('La firma digital ya no es válida',true); if(S.theirs==='signed') return toast(`${WHO} no ha visto este cambio`,true); toast(msg,true,action); }
let tt;
/* small joys: a confetti burst for the big moments, a check for good news. Off with reduced motion. */
function celebrate(anchor){ if(mm('(prefers-reduced-motion: reduce)').matches) return; const r=(anchor||document.body).getBoundingClientRect(), cx=r.left+r.width/2, cy=r.top+r.height/2, C=['#8a83ff','#ffd66b','#7ee0b5','#ff9bb3','#9fd3ff'];
  for(let i=0;i<22;i++){ const d=document.createElement('i'); d.className='confetti'; d.style.cssText=`left:${cx}px;top:${cy}px;background:${C[i%C.length]}${i%3?'':';border-radius:50%;width:8px;height:8px'}`; document.body.appendChild(d);
    const a=-Math.PI/2+(Math.random()-.5)*Math.PI*1.4, v=90+Math.random()*120, dx=Math.cos(a)*v, dy=Math.sin(a)*v;
    d.animate([{transform:'translate(-50%,-50%) rotate(0)',opacity:1},{transform:`translate(calc(-50% + ${dx*.7}px),calc(-50% + ${dy*.7}px)) rotate(${(Math.random()*360)|0}deg)`,opacity:1,offset:.45},{transform:`translate(calc(-50% + ${dx}px),calc(-50% + ${dy+140}px)) rotate(${(Math.random()*720-360)|0}deg)`,opacity:0}],{duration:1100+Math.random()*500,easing:'cubic-bezier(.2,.7,.35,1)'}).onfinish=()=>d.remove(); } }
const GOOD=/^(Texto leído|¡?Listo|Firmado|Rellenado|Enlace copiado|Descargado|Guardad|Datos guardados|Firma guardada|Firma del móvil|Convertido|Recordatorio)/;
/* action: { label, fn } or { buttons: [{ label, fn }] }; stay keeps it until a button; gone runs when it goes without one (another toast, Esc) */
/* The notice is written inside a live region that is there from the start (#toastSlot on the document, #toastLive elsewhere), so screen readers read it.
   A question (buttons that stay) takes the focus on its first button and gives it back when it goes: to where it was, or to the ask field or the + button. */
function toast(msg,canUndo,action){
  if(isChatAsking()) endQuestion(); /* any other notice closes the side question, as it closed it when it was a notice */
  clearTimeout(tt); const old=$('.toast'); old?.remove(); old?._gone?.();
  const el=document.createElement('div'); el.className='toast'; const asks=Boolean(action?.buttons&&action.stay), prev=asks?document.activeElement:null;
  const back=()=>{ if(!asks) return; const a=document.activeElement; if(a&&a!==document.body&&a.isConnected&&a.offsetParent!==null) return; const to=prev?.isConnected&&prev!==document.body&&prev.offsetParent!==null?prev:prev?.closest?.('#addMenu')?$('#fab'):$('#askIn'); if(to?.offsetParent!==null) to?.focus({preventScroll:true}); };
  if(msg){ el.innerHTML='<span></span>'; el.firstChild.textContent=msg; } else el.classList.add('bare'); if(GOOD.test(msg)) el.insertAdjacentHTML('afterbegin','<i class="ok" aria-hidden="true"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg></i>');
  const b=action||(canUndo?{label:'Deshacer',fn:undo}:null), bs=b?.buttons||(b?[b]:[]);
  if(bs.length) el.classList.add('has-btn'); if(bs.length>1) el.classList.add('many'); bs.forEach(b=>{ const x=document.createElement('button'); x.type='button'; x.textContent=b.label; x.onclick=()=>{el.remove();b.fn();back();}; el.appendChild(x); }); if(action?.gone||asks) el._gone=()=>{ action.gone?.(); back(); };
  (($('#doc').classList.contains('on')?$('#toastSlot'):$('#toastLive'))||document.body).appendChild(el); if(asks) el.querySelector('button')?.focus({preventScroll:true}); if(!action?.stay){ tt=setTimeout(()=>el.remove(),action?8000:5000); el.onmouseenter=()=>clearTimeout(tt); el.onmouseleave=()=>{ tt=setTimeout(()=>el.remove(),2500); }; }
}

/* ---------- modals ---------- */
/* Going to another tab or app and coming back is not a click outside (#220): after the page was hidden or lost the focus, the first click on the backdrop
   only brings the page back and the window stays open with what was typed in it. Any other click or key first, and the backdrop closes it again. */
let leftPage=false;
window.addEventListener('blur',()=>{ leftPage=true; });
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='hidden') leftPage=true; });
document.addEventListener('pointerdown',e=>{ if(!e.target.classList?.contains('scrim')) leftPage=false; },true);
document.addEventListener('keydown',()=>{ leftPage=false; },true);
/* the element that had the focus before a window opened; it gets it back when the layer empties (#235). A window that replaces another keeps the first opener. */
let opener=null, dlgSeq=0;
new MutationObserver(()=>{ if($('#layer').firstChild) return; const o=opener; opener=null; const a=document.activeElement;
  if(o?.isConnected&&(!a||a===document.body)) (o.closest('#addMenu')?fab:o).focus(); }).observe($('#layer'),{childList:true});
const XICON='<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
function modal(html){
  endTool();
  const l=$('#layer'), a=document.activeElement; if(a&&a!==document.body&&!l.contains(a)) opener=a;
  l.innerHTML=`<div class="scrim"><div class="modal glass" role="dialog" aria-modal="true">${html}</div></div>`;
  const s=l.firstChild, t0=Date.now();
  /* every window has the × of Descargar (top right, Cerrar): it does what the window's Cancelar does, or closes it as Esc does */
  if(!s.querySelector('.dl-close')){ const m=s.firstChild; m.classList.add('has-x'); m.insertAdjacentHTML('afterbegin',`<button type="button" class="dl-close mx" aria-label="Cerrar" title="Cerrar">${XICON}</button>`);
    m.firstChild.onclick=()=>{ const c=[...m.querySelectorAll('.actions button')].find(b=>!b.hidden&&!b.disabled&&b.offsetParent!==null&&/^(Cancelar|Volver|Cancel|Back)$/.test(b.textContent.trim())); if(c) c.click(); else close(); }; }
  const h=s.querySelector('.modal h2, .modal h1'); if(h){ h.id||=`dlgT${++dlgSeq}`; s.firstChild.setAttribute('aria-labelledby',h.id); } s.onclick=e=>{ if(e.target!==s||Date.now()-t0<=400) return; if(leftPage){ leftPage=false; return; } close(); };
  /* the initial focus is set once, a frame after opening, and never takes the focus from a field the person already touched or from one that has it */
  let touched=false; for(const n of ['pointerdown','focusin','input']) s.addEventListener(n,()=>{ touched=true; });
  requestAnimationFrame(()=>{ if(touched||!s.isConnected||s.contains(document.activeElement)) return; const f=s.querySelector('input:not([type=checkbox]):not([type=file]):not([readonly])')||s.querySelector('.btn.primary'); f?.focus(); });
  /* Tab stays inside the window, also when the focus fell to the page (a button that turned disabled, a click on the window's background) */
  const trap=e=>{ if(!s.isConnected) return document.removeEventListener('keydown',trap); if(e.key!=='Tab') return; const f=[...s.querySelectorAll('button,input,textarea,[tabindex]')].filter(x=>!x.disabled&&!x.hidden&&x.offsetParent!==null); if(!f.length) return; const a=f[0], z=f[f.length-1], at=document.activeElement;
    if(!s.contains(at)){ e.preventDefault(); (e.shiftKey?z:a).focus(); } else if(e.shiftKey&&at===a){ e.preventDefault(); z.focus(); } else if(!e.shiftKey&&at===z){ e.preventDefault(); a.focus(); } };
  document.addEventListener('keydown',trap);
  s.addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.target.closest('button,textarea')){ const b=[...s.querySelectorAll('.btn.primary')].find(b=>!b.hidden&&!b.disabled); if(b){ e.preventDefault(); b.click(); } } });
  return s;
}
/* Closes the window. With owner (the element modal() returned), only while that window is the one open: work that ends later never closes another window. */
const close=owner=>{ if(owner?.nodeType===1&&!owner.isConnected) return; $('#layer').innerHTML=''; };
document.addEventListener('keydown',e=>{if(e.key==='Escape'){close();$('#askOut').innerHTML=''; const t=$('.toast'); if(t?._gone){ t.remove(); t._gone(); }}});

/* ---------- certificate panel (signature window tab and + Firma digital) ----------
   A web page can't read the certificates installed on the computer, so the .p12/.pfx is chosen once
   and kept in this browser (IndexedDB in the real app). The password is asked every time. */
/* with a send pending, signing with the certificate is asked first and never blocked: the other signature, when it arrives, makes it no longer valid (the notice of that comes then) */
const certAskFirst=()=>S.theirs!=='waiting'?Promise.resolve(true):new Promise(resolve=>toast(`Si ${WHO} firma después, tu firma digital dejará de ser válida.`,false,{buttons:[{label:'Esperar',fn:()=>resolve(false)},{label:'Firmar igual',fn:()=>resolve(true)}],stay:true,gone:()=>resolve(false)}));
function openCert(file,fromMenu){ openCertificate({file,fromMenu}); }
/* Enviar: the send module opens its window, or copies the link again, or shows the record; here only what the prototype decides.
   A document signed with a certificate can still be sent to read (Solo enviar): the module leaves out «Para que firme». */
/* ---------- a document someone sent to sign, opened from its link on a computer ----------
   It opens as any document (thumbnails, ask box, +, edits, Rellenar por mí), with Firmar y devolver as the main button and No firmar beside it.
   It is not kept in this browser: no card in Archivos, and its original leaves IndexedDB once it is in memory (as on /firmar/).
   What goes back is what Descargar PDF would give, with her signature at her site fitted to its line as on /firmar/ (send/ signatureItem). */
let SIGNER=null; // { key, signing, info, done, busy }
const signingHere=()=>Boolean(SIGNER&&!SIGNER.done&&SIGNER.key===curDoc);
const senderOf=()=>SIGNER?.info?.senderName||'Quien te lo envió';
const stemOf=n=>String(n||'documento').replace(/\.pdf$/i,'');
async function openToSign(token){
  const signing=startSigning(token);
  toast('Abriendo el documento…');
  let got; try{ got=await signing.load(); }catch{ got={ok:false,reason:'network'}; }
  const problem=reason=>{ const [title,hint]=SIGNING_PROBLEMS[reason]??SIGNING_PROBLEMS.unavailable; toast(`${title} ${hint}`); };
  if(got.reason==='code_required') return location.replace(`/firmar/#${token}`); // the sender asked for a code: /firmar/ asks it, then comes back here
  if(!got.ok) return problem(got.reason);
  let r; try{ r=await openPdf(new File([got.bytes],`${stemOf(got.info.documentName)}.pdf`,{type:'application/pdf'}),{askPassword:async()=>null}); }catch(e){ captureError(e); return problem('bad_document'); }
  removeUnusedSources([r.srcId]).catch(e=>captureError(e)); // she reads and signs: nothing of the document stays in this browser
  const key='d'+(++docSeq); NAMES[key]=r.name; DOCS[key]={...freshDoc(),pages:r.pages};
  SIGNER={key,signing,info:got.info,done:false,busy:false,src:r.srcId,consent:false};
  openDoc(key);
  setTimeout(()=>{ const site=document.querySelector('#pages .signersite'); if(!site) return; releaseTop(); site.scrollIntoView({behavior:scrollBehavior(),block:'center'}); },600); // the view stays at her site, not on the first page
  toast(`${senderOf()==='Quien te lo envió'?'Te piden que firmes':`${senderOf()} te pide que firmes`}`);
}
/* Her site on the page while she signs: a dashed box with a «Firma aquí» button in it (.signpill); pressing either is Firmar y devolver.
   Drawn after each render, never part of the page: the download and the thumbnails do not have it. */
function markSignerSite(){
  document.querySelectorAll('#pages .signersite').forEach(el=>el.remove());
  const spot=signingHere()?SIGNER.info.spot:null; if(!spot||S.pages.some(p=>p.adds?.some(a=>a.t==='sig'))) return;
  const k=S.pages.findIndex(p=>p.src===SIGNER.src&&p.n===spot.page-1), c=document.querySelectorAll('#pages .sheet')[k]?.querySelector('.content'); if(!c) return;
  const b=document.createElement('button'); b.type='button'; b.className='signersite'; b.style.left=`${spot.x}%`; b.style.top=`${spot.y}%`;
  b.setAttribute('aria-label','Firma aquí'); b.title='Firma aquí'; b.innerHTML=`<span class="signpill" aria-hidden="true">${IC.pen}<span>${LANG==='en'?'Sign here':'Firma aquí'}</span></span>`;
  b.onclick=e=>{ e.stopPropagation(); returnSigned(); }; c.appendChild(b);
}
/* The main button while she signs: Firmar y devolver; Rellenar por mí beside it while her details can fill blanks of the document. */
function setSignerMain(){
  mainMode='giveBack';
  const fill=Boolean(fx)&&S.stage==='fill'&&(fx.needed(S)||[]).length>0, too=$('#signToo');
  too.hidden=!fill; too.dataset.m='fill'; too.setAttribute('aria-label','Rellenar por mí'); too.querySelector('span').textContent='Rellenar por mí';
  $('#main').innerHTML=IC.pen+'<span>Firmar y devolver</span>'; $('#main').title=`Firmar y devolver a ${senderOf()}`;
  lastLabel='Firmar y devolver'; paintSend(); $('#dlSplit').hidden=false; $('#askIn').placeholder='Pregunta algo sobre el documento';
}
/* Before the first Firmar y devolver she ticks that she agrees to sign electronically, as on /firmar/; the API records it with her IP and browser. */
function askConsent(then){
  const m=modal(`<h2>Firmar y devolver</h2><label class="sg-consent"><input type="checkbox" id="consentIn">Acepto firmar este documento de forma electrónica</label><div class="actions"><button class="btn g" type="button" id="consentX">Volver</button><button class="btn primary" type="button" id="consentGo" disabled>Firmar y devolver</button></div>`);
  const box=m.querySelector('#consentIn'), go=m.querySelector('#consentGo');
  box.onchange=()=>{ go.disabled=!box.checked; };
  m.querySelector('#consentX').onclick=close;
  go.onclick=()=>{ if(!box.checked) return; close(); then(); };
  box.focus();
}
/* Her signature (Tu firma opens on Dibujar if she has none), at her site, and the document back to who sent it, as /firmar/ sends it. */
async function returnSigned(){
  if(!signingHere()||SIGNER.busy) return;
  // whoever signs here draws their own signature: never the one saved in this browser (the sender's, when both use the same computer)
  if(!SIGNER.drawn){ const back={mySig,SIGTXT,INK,sigSaved}; return openSigPad({then:()=>{ if(!SIGNER) return; SIGNER.drawn=true; SIGNER.restore=()=>{ ({mySig,SIGTXT,INK,sigSaved}=back); }; returnSigned(); },mode:'draw',label:'Firmar y devolver',signer:true}); }
  if(!SIGNER.consent) return askConsent(()=>{ if(SIGNER) SIGNER.consent=true; returnSigned(); });
  const sg=SIGNER, all=S.pages.filter(p=>p.src);
  sg.busy=true; $('#main').disabled=true; toast('Enviando…');
  let result;
  try{
    const [items,[[sig]]]=await Promise.all([pdfItems(all),pdfItems([{adds:[{t:'sig',x:50,y:50}]}])]);
    // her own signature, unless she already put one on the page herself
    if(!all.some(p=>p.adds?.some(a=>a.t==='sig'))){
      const spot=sg.info.spot, k=spot?all.findIndex(p=>p.src===sg.src&&p.n===spot.page-1):-1;
      const at=spot?{page:(k<0?all.length-1:k)+1,x:spot.x,y:spot.y}:null;
      const item=at&&sig?.png?await sg.signing.signatureItem(all,at,sig.png):null;
      if(at&&!item) throw new Error('the signature could not be drawn');
      if(item) items[at.page-1].push(item);
      else if(!at){ sg.busy=false; $('#main').disabled=false; $('.toast')?.remove(); act('sign',{}).then(()=>{ if(SIGNER===sg&&!sg.done&&S.pages.some(p=>p.adds?.some(a=>a.t==='sig'))&&!$('#layer .modal')) returnSigned(); }); return; } // no site from the sender: her signature goes where Firmar por mí puts it and it goes back; when she has to choose the place, she presses again
    }
    const {bytes}=await buildPdfBytes(all,{...fx.marksFor(S),items});
    result=await sg.signing.sign(bytes,{consent:sg.consent===true});
    if(result.ok) result.bytes=bytes;
  }catch(e){ captureError(e); result={ok:false,reason:'bad_document'}; }
  sg.busy=false; $('#main').disabled=false;
  if(!result.ok){ $('.toast')?.remove(); return toast(SIGNING_FAILED[result.reason]??SIGNING_FAILED.network); } // nothing she did is lost
  sg.done=true; $('.toast')?.remove(); sg.restore?.(); // the signature of this browser is the sender's again
  let opened=null; try{ opened=await openPdf(new File([result.bytes],`${NAMES[sg.key]}.pdf`,{type:'application/pdf'}),{askPassword:async()=>null}); removeUnusedSources([opened.srcId]).catch(()=>{}); }catch(e){ captureError(e); }
  if(opened&&curDoc===sg.key){ Object.assign(S,{pages:opened.pages,fills:{},pdfEdits:{},textEdits:{},stage:'done'}); past=[]; future=[]; depth=0; SELP.clear(); lastPick=null; render({enter:true}); }
  setMain(); paintSend();
  const m=modal(`<div class="signed-ok" role="status" style="padding:28px 10px 8px"><div class="tick"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12l5 5L20 7"/></svg></div><b>¡Firmado!</b><span class="muted">${esc(`${senderOf()} recibe el PDF firmado.`)}</span></div><div class="actions"><button class="btn g" type="button" id="sdx">Cerrar</button><button class="btn primary" type="button" id="sdl">Descargar tu copia</button></div>`);
  m.querySelector('#sdx').onclick=close; m.querySelector('#sdl').onclick=()=>{ close(); act('download',{format:'pdf'}); };
  setTimeout(()=>celebrate(m.querySelector('.tick')),200);
}
/* No firmar: the reason, optional, as on /firmar/; the document stays open. */
function declineToSign(){
  if(!signingHere()) return;
  const sg=SIGNER, who=senderOf();
  const m=modal(`<h2>¿Por qué no lo firmas?</h2><div class="field"><textarea id="whyIn" rows="3" maxlength="500" aria-label="¿Por qué no lo firmas?" placeholder="${esc(who==='Quien te lo envió'?'Opcional. Quien te lo envió lo verá.':`Opcional. ${who} lo verá.`)}"></textarea></div><p class="sd-error" id="whyErr" role="alert" hidden></p><div class="actions"><button class="btn g" type="button" id="whyX">Volver</button><button class="btn primary" type="button" id="whyGo">Enviar respuesta</button></div>`);
  const go=m.querySelector('#whyGo'), err=m.querySelector('#whyErr');
  m.querySelector('#whyX').onclick=close; m.querySelector('#whyIn').focus();
  go.onclick=async()=>{ go.disabled=true; err.hidden=true; let r; try{ r=await sg.signing.decline(m.querySelector('#whyIn').value); }catch{ r={ok:false,reason:'network'}; }
    go.disabled=false;
    if(!r.ok){ err.textContent=SIGNING_FAILED[r.reason]??SIGNING_FAILED.network; i18n(err); err.hidden=false; return; } // what she wrote stays
    sg.done=true; close(); setMain(); paintSend();
    const d=modal(`<div class="signed-ok" role="status" style="padding:28px 10px 8px"><b>Respuesta enviada</b><span class="muted">${esc(`${who} sabrá que no lo has firmado.`)}</span></div><div class="actions"><button class="btn primary" type="button" id="dnx">Cerrar</button></div>`);
    d.querySelector('#dnx').onclick=close; };
}
function openSend(prefWho,mode){
  if(!isReal()) return toast('Abre un PDF para enviarlo');
  send.open(prefWho,mode);
}
/* what the send module needs from the prototype */
/* the state of this file's send (waiting, signed, declined, or none) as the document shows it */
function setTheirs(p){
  const t=p?.status||'none';
  if(S.theirs===t&&(S.who||'Juan')===(p?.name||'Juan')&&(S.declineReason||'')===(p?.reason||'')) return;
  S.theirs=t; S.who=p?.name||'Juan'; WHO=S.who; S.sentAt=p?.sentAt; S.declineReason=p?.reason||''; S.record=p?.record||null;
  if(t==='none'){ delete S.theirAt; delete S.sentAt; }
  if($('#doc').classList.contains('on')) render();
}
/* the signed copy came with its own original: the file is saved with it now, and only then are the originals it replaced deleted from IndexedDB */
async function dropReplaced(k,old){ const d=k===curDoc?S:DOCS[k], rec=FILES[k]&&d?{id:FILES[k],...recordOf(d)}:null; if(!rec||REMOVED.has(k)||!old.length) return; clearTimeout(SAVET[k]);
  try{ await saveFile({...rec,name:NAMES[k]}); await removeUnusedSources(old); }catch{ noSaveToast(); } }
/* the signed copy arrives: it becomes the content of the file fileId, open or in Archivos. What was filled in and added is already written in it. */
async function applySigned({fileId,bytes,name,record,changed}){
  const k=fileId===undefined?curDoc:Object.keys(NAMES).find(x=>!REMOVED.has(x)&&(x===curDoc?isReal():DOCS[x]?.pages?.some(p=>p.src))&&fileIdOf(x)===fileId);
  if(!k) return false;
  if(k===curDoc&&$('#doc').classList.contains('on')&&$('#layer .modal')) return false; // a window is open over this document: the signed copy comes on a later look, once it has closed (#220)
  const d=()=>k===curDoc?S:DOCS[k], mine=d().stage==='done', replaced=sourceIds(d().pages);
  let opened; try{ opened=await openPdf(new File([bytes],`${NAMES[k]}.pdf`,{type:'application/pdf'}),{askPassword:async()=>null}); }catch(e){ pdfFail(e); throw e; }
  if(REMOVED.has(k)||!d()) return false;
  Object.assign(d(),{pages:opened.pages,fills:{},pdfEdits:{},textEdits:{},theirs:'signed',who:name,theirAt:Date.now(),declineReason:'',record});
  if(k!==curDoc||!$('#doc').classList.contains('on')){ // in Archivos: saved now, and it opens as the signed copy
    if(k===curDoc){ WHO=name; past=[]; future=[]; depth=0; SELP.clear(); lastPick=null; } else HISTORY[k]={past:[],future:[],depth:0};
    await dropReplaced(k,replaced);
    return true;
  }
  WHO=name; past=[]; future=[]; depth=0; SELP.clear(); lastPick=null; // Deshacer never takes the signature away
  render({enter:true});
  dropReplaced(k,replaced);
  fx?.scan(S.pages).then(moved=>{ if(isReal()){ if(moved) render(); setMain(); } });
  setTimeout(()=>{ toast(mine?`${name} ha firmado. Ya están las dos firmas.`:`${name} ha firmado. Te toca a ti.`); if(mine) setTimeout(()=>celebrate($('#pages .sheet')),400);
    if(changed) setTimeout(()=>toast('Los cambios hechos después de enviar no están en la copia firmada'),5200); },250);
  return true;
}
/* the tab Móvil is for a computer: a phone can open the camera itself, and it needs a pointer to sit beside a phone.
   Who signs a sent document in the app has it too: the phone's request is a signature-only one of this browser, as the owner's.
   Certificado stays out while she signs: the document goes back as one PDF built here, which would undo a certificate signature. */
const phoneTabOffered=()=>LATER.phone&&Boolean(window.matchMedia?.('(pointer: fine)').matches);
/* a long typed name shrinks until it fits the preview, never cut at its ends */
function fitSig(pv){ pv.style.fontSize=''; let f=parseFloat(getComputedStyle(pv).fontSize)||42; while(f>16&&pv.scrollWidth>pv.clientWidth){ f-=2; pv.style.fontSize=f+'px'; } }
function openSigPad(opts={}){
  const s=modal(`<h2>Tu firma</h2>
    <div class="seg3" role="tablist"><button type="button" class="on" data-m="draw">Dibujar</button><button type="button" data-m="write">Escribir</button>${phoneTabOffered()?'<button type="button" id="phoneBtn" data-m="phone">Móvil</button>':''}${LATER.cert&&opts.then&&!signingHere()?'<button type="button" data-m="cert">Certificado</button>':''}</div>
    <div id="sigBody"></div>
    <div class="inks" id="inks"><span class="muted">Tinta</span><button type="button" class="ink${INK==='#1f2a6b'?' on':''}" data-c="#1f2a6b" style="--c:#1f2a6b" aria-label="Azul" title="Azul"></button><button type="button" class="ink${INK==='#1c1b22'?' on':''}" data-c="#1c1b22" style="--c:#1c1b22" aria-label="Negro" title="Negro"></button></div>
    <div class="actions">${sigSaved&&!opts.signer?'<button class="btn g" type="button" id="pdel" style="margin-right:auto">Borrar firma</button>':''}<button class="btn g" type="button" id="px">Cancelar</button><button class="btn primary" type="button" id="ps">${opts.label||(opts.then?'Firmar':'Guardar')}</button></div>`);
  let mode='draw', p=null, ink=INK, certP=null, phoneH=null; const ps=s.querySelector('#ps'), body=s.querySelector('#sigBody');
  // Borrar firma: the saved signature leaves this browser (initials and stamp stay); signatures already on pages stay until she removes them
  s.querySelector('#pdel')?.addEventListener('click',()=>{ const copy={png:mySig,text:SIGTXT,ink:INK}; [S,...Object.values(DOCS)].forEach(d=>{ if(d&&!d.sigCopy&&(d.mine==='sig'||d.pages?.some(p=>p.adds?.some(a=>a.t==='sig')))) d.sigCopy=copy; }); mySig=null; SIGTXT=''; sigSaved=false; try{ const k='clipito.signing', v=JSON.parse(localStorage.getItem(k)||'{}'); delete v.signature; localStorage.setItem(k,JSON.stringify(v)); }catch{} phoneH?.stop(); close(); render(); toast('Firma borrada de este navegador'); });
  const finish=(msg)=>{ phoneH?.stop(); INK=ink; sigSaved=true; if(!opts.signer) delete S.sigCopy; close(); render(); if(opts.then) opts.then(); else if(S.mine==='sig') toast(S.theirs==='signed'?`${WHO} no ha visto este cambio`:'Firma cambiada'); else toast(msg); if(!opts.signer) rememberSignature({text:SIGTXT,png:mySig,ink:INK}); };
  const show=m=>{ phoneH?.stop(); phoneH=null; mode=m; s.querySelectorAll('.seg3 button').forEach(b=>b.classList.toggle('on',b.dataset.m===m)); s.querySelector('#inks').hidden=m==='phone'||m==='cert'; ps.hidden=false; ps.textContent=opts.label||(opts.then?'Firmar':'Guardar');
    if(m==='cert'){ if(S.theirs==='waiting'&&!opts.certAsked){ close(); certAskFirst().then(ok=>{ if(!ok) return; openSigPad({...opts,certAsked:true}); $('#layer .seg3 [data-m="cert"]')?.click(); }); return; } // the question shows over the page, so the window closes and opens again on the tab
      certP=certificatePanel(body,ps,null); return; }
    if(m==='write'){ body.innerHTML=`<div class="field"><label for="sigTxt">Tu nombre</label><input id="sigTxt" value="${esc(opts.signer?'':SIGTXT||ME.name||S.fields.name||'')}" placeholder="Tu nombre y apellidos"></div><div class="sigprev" id="sigPrev"></div>`; const i=body.querySelector('#sigTxt'), pv=body.querySelector('#sigPrev'); const up=()=>{ pv.textContent=i.value||' '; pv.style.color=ink; fitSig(pv); ps.disabled=!i.value.trim(); }; up(); document.fonts?.ready.then(()=>{ if(pv.isConnected) fitSig(pv); }); i.oninput=up; i.focus(); }
    if(m==='draw'){ body.innerHTML=`<div class="pad" id="mp"><canvas></canvas><div class="hint">Dibuja aquí</div></div>`; p=pad(body.querySelector('#mp'),()=>{ body.querySelector('#mp .hint').hidden=true; ps.disabled=false; ps.title=''; },()=>{ ps.disabled=true; ps.title='Dibuja tu firma primero'; },ink); requestAnimationFrame(p.size); ps.disabled=true; ps.title='Dibuja tu firma primero'; }
    if(m==='phone'){ ps.hidden=true; phoneH=send.phoneTab(body,url=>{ phoneH=null; mySig=url; finish('Firma del móvil guardada'); }); } // the phone draws it; it arrives as the signature drawn here
  };
  s.querySelectorAll('.seg3 button').forEach(b=>b.onclick=()=>show(b.dataset.m));
  s.querySelectorAll('.ink').forEach(b=>b.onclick=()=>{ ink=b.dataset.c; s.querySelectorAll('.ink').forEach(x=>x.classList.toggle('on',x===b)); if(mode==='write') s.querySelector('#sigPrev').style.color=ink; if(p&&(mode==='draw')) p.setColor(ink); });
  s.querySelector('#px').onclick=()=>{ phoneH?.stop(); close(); };
  ps.onclick=()=>{ if(mode==='cert') return certP?.submit(); if(mode==='write'){ const v=s.querySelector('#sigTxt').value.trim(); if(!v) return; SIGTXT=v; mySig=null; finish('Firma guardada'); }
    else if(p?.inked){ mySig=p.data(); finish('Firma guardada'); } };
  show(opts.mode||'draw'); // a drawn signature is the default; Escribir stays as the other option
  s.querySelector(`.seg3 button[data-m="${opts.mode||'draw'}"]`)?.focus();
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
/* ---------- routing ---------- */
$('#drop').onclick=()=>{ $('#fileIn').value=''; $('#fileIn').click(); };
/* Ejemplos: a fresh copy of a bundled document (web/public/ejemplos/) opens like any file; the copy opened before from the same example leaves Archivos, so each click starts clean */
document.querySelectorAll('.excard').forEach(b=>b.addEventListener('click',async()=>{ if(b.getAttribute('aria-busy')==='true') return; b.setAttribute('aria-busy','true');
  try{ const r=await fetch(`/ejemplos/${b.dataset.example}.pdf`); if(!r.ok) throw new Error(`example ${b.dataset.example}: ${r.status}`);
    const f=new File([await r.blob()],`${b.dataset.name}.pdf`,{type:'application/pdf'}), before=curDoc; await openReal(f); if(curDoc===before) return;
    Object.keys(NAMES).filter(k=>k!==curDoc&&NAMES[k]===b.dataset.name&&!REMOVED.has(k)).forEach(k=>{ REMOVED.add(k); dropReal(k); if(FILES[k]) send?.drop(FILES[k]); }); minis(); }
  catch(e){ captureError(e); toast('Algo ha fallado. Inténtalo de nuevo.'); }
  finally{ b.removeAttribute('aria-busy'); } }));
['dragover','dragenter'].forEach(ev=>$('#drop').addEventListener(ev,e=>{e.preventDefault();$('#drop').classList.add('over')}));
['dragleave','drop'].forEach(ev=>$('#drop').addEventListener(ev,e=>{e.preventDefault();$('#drop').classList.remove('over'); if(ev==='drop'){ openFiles(e.dataTransfer.files); }}));
const views=['start','doc'];
/* Another screen or document: what belonged to the one on screen goes, so its buttons cannot act on the next one (the side question, a notice with Deshacer or Rehacer, a finished request's bar). */
function leaveScreen(){ endQuestion(); const t=$('.toast'); if(t){ t.remove(); t._gone?.(); } document.querySelectorAll('.agent').forEach(b=>{ if(b.querySelector('.did')) b.remove(); }); }
/* Opening a document adds a history entry, so the browser's back (button or swipe) returns to Archivos instead of leaving the app; Archivos replaces the entry, so nothing waits on the browser. */
function go(v){ leaveScreen();
  try{ if(v==='doc'&&location.hash!=='#doc') window.history.pushState({clipitoDoc:true},'','#doc');
    else if(location.hash!=='#'+v) window.history.replaceState(null,'','#'+v); }catch(e){}
  show(v); }
const sweepFirst=()=>sweepPage(document.querySelector('#pages .sheet'));
function show(v){
  if(!views.includes(v)||(v==='doc'&&!isReal())){ v='start'; try{ if(location.hash!=='#start') window.history.replaceState(null,'','#start'); }catch(e){} } // the sample is never shown: no real PDF, no #doc
  close(); cancelPlace(true); setAddMenu(false); endEditText();
  if(v==='doc'&&isReal()) send?.sync(); // the state of this file's send, kept in this browser
  views.forEach(x=>$('#'+x).classList.toggle('on',x===v));
  if(v==='start'){ minis(); if(fx) $('#myData').hidden=!fx.hasSavedData(); }
  if(v==='doc'){ render({enter:true}); sweepFirst(); }
  send?.watch(v==='doc'&&isReal()?fileIdOf(curDoc):null); // while the document is open, ask for the answer of a send that is waiting
  watchCards();
}
/* while Archivos is on screen, ask for the answer of every send that is waiting; each answer repaints the cards */
const sentCards=()=>Object.keys(FILES).filter(k=>!REMOVED.has(k)).map(k=>FILES[k]);
function watchCards(){ send?.watchFiles($('#start').classList.contains('on')?sentCards:null,minis); }
/* A signing link opened on a computer comes as /app/#firmar=<token> (send/signer-page.js): the token is read and leaves the address at once. */
/* «Abrir en Clipito» on /ver/ comes as /app/#ver=<token>: the document opens as a new file of this browser, with the whole app. */
const SHARE_TOKEN=(()=>{ const m=/^#ver=(.+)$/.exec(location.hash); if(!m) return null; try{ window.history.replaceState(null,'','#start'); }catch(e){} try{ return decodeURIComponent(m[1]); }catch{ return null; } })();
async function openShared(token){ toast('Abriendo el documento…'); let got; try{ got=await loadShared(token); }catch{ got={ok:false,reason:'network'}; }
  if(!got.ok){ const [title,hint]=SIGNING_PROBLEMS[got.reason]??SIGNING_PROBLEMS.unavailable; return toast(`${title} ${hint}`); }
  $('.toast')?.remove(); openFile(new File([got.bytes],`${got.name}.pdf`,{type:'application/pdf'})); }
const SIGN_TOKEN=(()=>{ const m=/^#firmar=(.+)$/.exec(location.hash); if(!m) return null; try{ window.history.replaceState(null,'','#start'); }catch(e){} try{ return decodeURIComponent(m[1]); }catch{ return null; } })();
window.addEventListener('hashchange',()=>show(location.hash.slice(1)));
window.addEventListener('resize',()=>{ if($('#start').classList.contains('on')) minis(); });
show(location.hash.slice(1)||'start');
setLang(LANG);
fx=startFill({ doc:()=>S, redraw:()=>render(), change:(mutate,message,action)=>{ push(); mutate(S); render(); chg(message,action); }, push, save:saveReal, toast, modal, close, idle:()=>!$('#layer .modal')&&!placing, toMissing, onDetails:d=>Object.assign(ME,d),
  certificate:findCertificateSummary, savedSigning:()=>Boolean(recallSigning()), savedOther:()=>Object.keys(FILES).some(k=>!REMOVED.has(k))||hasSends()||hasOwnKey(),
  forgotten:()=>{ forgetCertificate(); forgetSigning(); forgetSends(); forgetOwnKey(); forgetConversations(); Object.keys(FILES).forEach(k=>{ clearTimeout(SAVET[k]); REMOVED.add(k); delete GONE[k]; if(k!==curDoc) delete HISTORY[k]; document.querySelector(`[data-open="${k}"]`)?.remove(); /* nothing brings a forgotten file back */ }); RECENT.length=0; $('#fileIn').value=''; $('#pdfIn').value=''; forgetFiles().catch(()=>noSaveToast()); minis(); }, savedChanged:()=>{ $('#myData').hidden=!fx?.hasSavedData(); }, askUserOther, askInBox, sayInBox, clearAskInBox:()=>$('#askOut .guide')?.remove(), openChat, placeholder:askPlaceholder, claimSide, reading:readingDoc, side:sideForFill, sample:{ fill, replaceText, findText, detailsChanged:sampleDetailsChanged } });
Object.assign(ME,fx.details()); $('#myData').hidden=!fx.hasSavedData();
/* a tab left open across a deploy runs the older code: say so, and reload only when the person presses it (#198) */
watchVersion({ onNew:()=>toast('Hay una versión nueva',false,{label:'Recargar',fn:()=>location.reload(),stay:true}) });
send=startSend({ fileId:()=>isReal()?fileIdOf(curDoc):null, isReal, hasCert, signed:()=>S.stage==='done', docName:()=>NAMES[curDoc], senderName:()=>ME.name||'', lang:()=>LANG,
  sentPdf:async()=>{ const all=S.pages.filter(p=>p.src), items=await pdfItems(all), {bytes}=await buildPdfBytes(all,{...fx.marksFor(S),items}); return bytes; }, shrinkPdf:shrinkToFit,
  signSites:async()=>{ const all=S.pages.filter(p=>p.src), [found,mine]=await Promise.all([findSignSpots(all),findSignSite()]); const k=all.findIndex(p=>p.adds?.some(a=>a.t==='sig')), sig=k<0?null:all[k].adds.find(a=>a.t==='sig'); return {spots:found.spots,mine,signed:sig?{page:k,x:sig.x,y:sig.y}:null}; }, /* signed: where her signature is, so the other one never lands on it */
  blanks:()=>({pages:S.pages.filter(p=>p.src),fills:S.fills||{}}), pagesKey:()=>JSON.stringify(S.pages.map(p=>[p.src,p.n,p.rot])), contentKey:docKey,
  applySigned, setTheirs, toast, modal, close, save:saveDownload, onError:e=>{ captureError(e); toast('Algo ha fallado. Inténtalo de nuevo.'); } });
watchCards();
dl=startDownload({ pageCount:()=>isReal()?S.pages.filter(p=>p.src).length:Math.max(1,S.pages.length), currentPage:curPage, selectedCount:()=>pickedIdx().length, prepare:prepareDownload, save:saveDownload, modal, close, toast, lang:()=>LANG, waiting:()=>S.stage==='done'&&S.theirs==='waiting'?WHO:'', hasRecord:()=>S.theirs==='signed'&&(!isReal()||!!S.record), certified:()=>isReal()&&(isSignedSource(S.pages)||!!findSignedPdf(docKey(),curDoc)||hasPlacedCert()),
  preparing:(c,mount)=>showStatus({text:(c.format==='png'||c.format==='jpg')?PREPARING_IMAGES:c.format==='record'?PREPARING_RECORD:(c.variant==='small'||c.compress)?COMPRESSING:(c.variant==='locked'||c.password||c.locked)?LOCKING:PREPARING_PDF,hint:LONG_HINT,mount,delayMs:200}), sizes:async level=>{ if(!isReal()) return null; const b=await estimateBase(); return b?compressedSize(b,level):null; }, preview:async(level,before,after)=>{ const b=await estimateBase(); return b?drawCompression(b,level,before,after):null; }, certificate:()=>isReal()?(findCertificateSummary()||'').replace(/ \(.*$/,''):'',hasCertSignature:()=>isReal()&&hasCert(), signedHere:()=>isReal()&&!!findSignedPdf(docKey(),curDoc), signExport, signedHere:()=>isReal()&&!!findSignedPdf(docKey(),curDoc), onError:e=>{ captureError(e); toast('Algo ha fallado. Inténtalo de nuevo.'); } });
// Every page's text for the box, with the current page: the API chooses which ones the model reads.
// The box waits (isIdle) while a window is open, while signing or placing, and while a question at the foot of the page (a toast with gone) waits for its answer.
const readPages=async()=>{ const cur=curPage(), pgs=[...document.querySelectorAll('#pages .pg')]; const pages=await Promise.all(S.pages.map(async(p,i)=>{ let text=''; try{ text=p.src?pageLines(editedItems(await findPageText(p),S.pdfEdits?.[p.id])):/* the text as it reads now, with her changes */(pgs[i]?.textContent||''); }catch{} return {n:i+1,text}; })); return { pages, current:cur }; };
startAsk({ intercept:text=>fx.take(text), resume:()=>fx.reaskQuestion(), asking:()=>Boolean(fx?.askingDetails()), questioning:()=>Boolean(fx?.askingDetails()||fx?.guiding?.()), undoDepth, undoSteps, details:()=>({...ME}), pageText:async max=>{ const { pages, current }=await readPages(); return documentText(pages,current,max); }, pages:readPages,
  sendStatus:()=>isReal()?send?.context()??'':'', pageCount:()=>Math.max(1,S.pages.length), hasSignature:()=>sigSaved, items:askItems, isIdle:()=>!$('#layer .modal')&&!placing&&!isSigning()&&!isAskingCertificate()&&!isChatAsking()&&!$('.toast')?._gone, toast, remember:q=>{ if(HIST.at(-1)!==q) HIST.push(q); hIdx=HIST.length; },
  /* each document keeps its conversation with the box (#211): a saved file in IndexedDB with the file, a sample only in memory */
  documentKey:()=>FILES[curDoc]?`file:${FILES[curDoc]}`:`sample:${curDoc}`,
  conversations:{ find:key=>key.startsWith('file:')?findConversation(key.slice(5)):null, save:(key,c)=>key.startsWith('file:')?saveConversation(key.slice(5),c):undefined },
  onPage:n=>document.querySelectorAll('#pages .sheet')[n-1]?.scrollIntoView({behavior:scrollBehavior(),block:'start'}) });
const doneOpening=()=>document.documentElement.classList.remove('opening');
if(SIGN_TOKEN) openToSign(SIGN_TOKEN).finally(doneOpening);
else if(SHARE_TOKEN) openShared(SHARE_TOKEN).finally(doneOpening);
else doneOpening();
}

/* Resaltar's and Dibujar's colours, as in Clipito for the Mac: kept in this browser; the pen in the hand, the + menu row and what is drawn next follow it */
const PENS={hl:{key:'clipito.hlColor',list:HL_COLORS,names:['Amarillo','Verde','Azul','Rosa','Naranja'],paint:c=>hlPaint(c)},ink:{key:'clipito.inkColor',list:INK_COLORS,names:['Negro','Azul','Rojo','Verde','Morado'],paint:c=>inkPaint(c)}};
function penNow(t){ const {key,list}=PENS[t]; try{ const c=localStorage.getItem(key); return list.includes(c)?c:list[0]; }catch{ return list[0]; } }
const hlNow=()=>penNow('hl'), inkNow=()=>penNow('ink');
function rowPic(k,n,c){ const row=document.querySelector(`#addMenu [data-add="${k}"]`); if(row) buttonImage(n,c).then(src=>{ const img=row.querySelector('img.tool-pic'); if(img) img.src=src; }).catch(()=>{}); }
function hlPaint(c){ document.documentElement.style.setProperty('--hlc',hlRgba(c)); setHighlightColor(c); rowPic('hl','highlight',c); }
function inkPaint(c){ document.documentElement.style.setProperty('--inknow',c); setInkColor(c); rowPic('ink','ink',c); }
function hlDots(host,t='hl'){ if(!host) return; const {key,list,names,paint}=PENS[t], box=document.createElement('span'); box.className='hlcolors'+(t==='ink'?' inkcolors':'');
  list.forEach((c,i)=>{ const b=document.createElement('button'); b.type='button'; b.style.setProperty('--c',c); b.title=names[i]; b.setAttribute('aria-label',names[i]); b.setAttribute('aria-pressed',String(c===penNow(t)));
    b.addEventListener('click',e=>{ e.stopPropagation(); try{ localStorage.setItem(key,c); }catch{} box.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b))); paint(c); }); box.append(b); });
  (host.querySelector('.msg,span,p')||host).after?.(box) ?? host.append(box); }
/* the + menu rows of the four pens show the pens themselves */
(async()=>{ try{ await installCursors(hlNow(),inkNow()); hlPaint(hlNow()); inkPaint(inkNow());
  for(const [k,n] of [['ink','ink'],['hl','highlight'],['white','whiteout'],['redact','redact']]){ const row=document.querySelector(`#addMenu [data-add="${k}"]`), svg=row?.querySelector('svg'); if(!svg) continue;
    const img=document.createElement('img'); img.className='tool-pic'; img.alt=''; img.src=await buttonImage(n,k==='hl'?hlNow():k==='ink'?inkNow():null); svg.replaceWith(img); } }catch(e){ console.warn('pens',e); } })();
