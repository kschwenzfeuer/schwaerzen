{
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ico=(n,c='i')=>`<svg class="${c}"><use href="#i-${n}"/></svg>`;
const view=$('#view'),pagesEl=$('#pages');
if(window.pdfjsLib)pdfjsLib.GlobalWorkerOptions.workerSrc='vendor/pdf.worker.min.js';

/* ---------- detection patterns (chars use \n between lines) ---------- */
const U='\\p{Lu}',NW=`(?!(?:Herrn?|Frau|Dr|Prof|Vorname|Nachname|Name|Anschrift|Geburtsdatum|Straße|Telefon|Datum)(?![\\p{L}]))${U}[\\p{L}'’]+(?:-${U}[\\p{L}'’]+)*`;
const PART='(?:von|van|de|der|den|del|di|du|la|le|zu|zur|zum|vom|ten|ter|bin|ben|al|el)';
const TITLE="(?:(?:Dr|Prof|Dipl|Ing|med|jur|rer|nat|phil|dent|vet|Mag|RA|RAin|h\\.[ ]?c)\\.?(?:-(?:Ing|Kfm|Psych)\\.)?[ ]+)";
const FULL=`${TITLE}*(?:${PART}[ ])*${NW}(?:[ ](?:${PART}[ ])*${NW}){0,2}`;
const LBL='Grüßen|Grüße|Gruß|Regards|Kontoinhaber(?:in)?|Ansprechpartner(?:in)?|(?<![\\p{L}])Name|Vorname|Nachname|Absender(?:in)?|Unterschrift|Patient(?:in)?|Mieter(?:in)?|Vermieter(?:in)?|Antragsteller(?:in)?|Geschäftsführer(?:in)?|Geschäftsführung|Inhaber(?:in)?|Vorstand|Vorsitzende[rn]?|Sachbearbeiter(?:in)?|Bearbeiter(?:in)?|Versicherungsnehmer(?:in)?|Versicherte[rn]?|Steuerpflichtige[rn]?|Empfänger(?:in)?|Zahlungsempfänger(?:in)?|Auskunft erteilt|Es schreibt Ihnen|Ihr Ansprechpartner|Ihre Ansprechpartnerin';
const NOTNAME='(?!(?:Herr|Frau|Damen|Kund|Mitglied|Kolleg|Nachbar|Eltern|Team|Familie|Leser|Mieter|Patient|Versicherte|Interessent|Bewerber|Geschäftspartner|Abonnent)\\p{L}*)';
const CONN='(?:für|der|des|und|&|\\+|am|im|an|in|zur|zum|von|vom)',CAP="(?:(?:Gebr|Dr|St|Fa)\\.|[\\p{Lu}\\d](?:[\\p{L}\\d&.'’-]*[\\p{L}\\d])?)";
const LOW="(?!(?:der|die|das|den|dem|des|ein|eine[rmns]?|mit|bei|beim|von|vom|zur|zum|an|in|im|am|für|und|oder|als|durch|laut|gegen|über|unsere[rmn]?|ihre[rmn]?|sowie|ist|hat|wird|auch|siehe)[ ])\\p{Ll}[\\p{L}\\d&.'’-]+";
const LEGAL="(?:GmbH(?:[ ]?(?:&|\\+|u\\.|und)[ ]?Co\\.?[ ]?(?:KGaA|KG|OHG))?|gGmbH|mbH|AG(?:[ ]?&[ ]?Co\\.?[ ]?(?:KGaA|KG))?|SE(?:[ ]?&[ ]?Co\\.?[ ]?(?:KGaA|KG))?|KGaA|KG|OHG|UG(?:[ ]\\(haftungsbeschränkt\\))?|e\\.[ ]?K(?:fr|fm)?\\.|e\\.[ ]?V\\.|e\\.?G\\.?|GbR|PartG(?:[ ]?mbB)?|mbB|VVaG|AöR|KdöR|Ltd\\.?|Inc\\.?|LLC|B\\.V\\.|S\\.A\\.)";
const LEGAL_END=new RegExp(`[ ]?${LEGAL}$`,'u');
const RE={
 name:new RegExp([
  `(?<=(?<![\\p{L}])(?:Herrn?|Frau|Hr\\.|Fr\\.|Familie|Eheleute)\\s+)${FULL}`,
  `(?<=(?:${LBL})[ ]?[,:.]?\\s+(?:i\\.[ ]?[AV]\\.[ ]+)?(?:(?:Herrn?|Frau)[ ]+)?)${FULL}(?:,[ ]${NW})?`,
  `(?<=(?<![\\p{L}])(?:Liebe[rs]?|[Hh]allo|Hi|Moin|Guten[ ](?:Tag|Morgen|Abend))[ ]+)${NOTNAME}${NW}(?=[ ]?[,!\\n])`,
  `(?<=(?<![\\p{L}])(?:i\\.[ ]?[AV]\\.|gez\\.|geb\\.|geborene[rn]?)[ ]+)${NOTNAME}${FULL}`].join('|'),'gu'),
 firm:new RegExp(`(?<![\\p{L}\\d])(?:${CAP}(?:[ ](?:${CONN}[ ])?${CAP}){0,3}|${LOW}(?:[ ]${LOW})?)[ ](?<![ ]\\d+[ ])${LEGAL}(?![\\p{L}])`,'gu'),
 org:new RegExp(`(?<![\\p{L}])(?:Sparkasse|Volksbank|Raiffeisenbank|Finanzamt|Amtsgericht|Landgericht|Jobcenter|Stadtwerke|Stadtverwaltung|Kreisverwaltung|Landratsamt|Bürgeramt|Hauptzollamt|Kanzlei|Praxis|Autohaus|Bäckerei|Apotheke|Klinikum|Krankenhaus|Universität|Hochschule|Rechtsanwälte|Steuerberater|Notar(?:iat)?)(?:[ ](?:${PART}[ ])?${U}[\\p{L}.&'’-]+){1,3}`,'gu'),
 plz:/(?<![\p{L}\d])(?:D[- ])?\d{5}[ ](?!(?:Euro|EUR|Stück|Stk|Datum|Seite|Uhr|Tage?|Einheiten|Liter|Kilometer|Meter)\b)(?:(?:Bad|Sankt|St\.|Neu|Alt|Groß|Klein|Hohen|Ober|Unter|Nieder)[ ])?\p{Lu}[\p{L}.'’-]+(?:[ ](?:am|an der|ob der|im|in der|bei|vor der|a\.[ ]?d\.|a\.|i\.|v\.[ ]?d\.)[ ]\p{Lu}[\p{L}.-]+|[ ]\((?:\p{L}|[ .])+\))?/gu,
 street:/(?<![\p{L}\d])(?:(?:\p{Lu}[\p{L}.'’-]*[ ]){0,2}(?:Stra(?:ß|ss)e|Str\.|Weg|Allee|Platz|Gasse|Ring|Damm|Ufer|Chaussee|Markt|Hof|Graben|Wall|Tor|Brücke|Promenade|Landstra(?:ß|ss)e)|\p{Lu}[\p{L}.'’-]*(?:stra(?:ß|ss)e|str\.|STRASSE|STR\.|weg|WEG|allee|ALLEE|platz|PLATZ|gasse|ring|damm|ufer|chaussee|steig|stieg|pfad|hof|markt|graben|wall|kamp|twiete)|(?:Am|An[ ]der|An[ ]den|Auf[ ]dem|Auf[ ]der|Im|In[ ]der|In[ ]den|Zum|Zur|Unter[ ]den|Hinter[ ]dem|Vor[ ]dem)[ ](?!Jahr|Monat|Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag|Zeitraum|Alter|Wert|Fall|Rahmen|Anhang|Abschnitt|Kapitel|Punkt|Absatz|Stichtag|Vergleich|Durchschnitt)\p{Lu}[\p{L}-]+|Stra(?:ß|ss)e[ ]de[rs][ ][\p{L}\d. ]{2,25}?)[ ]?\d{1,4}(?:[ ]?[a-zA-Z])?(?:[ ]?[-–\/][ ]?\d{1,4}(?:[ ]?[a-zA-Z])?)?(?![\p{L}\d]|\.[ ]?\d|[ ]?(?:%|€|EUR|Euro|Uhr|Stück))/gu,
 num:/(?<=(?<![\p{L}])(?:(?:[\p{L}.]+-?)?(?:[Nn]ummer|NUMMER|[Nn]r\.?|NR\.?|[Zz]eichen|[Kk]onto|[- ]ID|[Rr]eferenz|[Kk]ennung)|Az\.?|IdNr\.?|HRB|HRA|BIC|BLZ|No\.)[ ]?[:.]?[ ]{0,3})(?=[A-Z0-9\/. -]{0,30}\d)[A-Z0-9](?:[A-Z0-9\/.-]|[ ](?=\d|[A-Z]{1,3}[ \d\/-])){0,38}[A-Z0-9]/gu,
 tel:/(?<![\p{L}\d.,\/-])(?:\+\d{1,3}[ ]?(?:\(0\))?|\(0\d{1,5}\)|0\d)[\d \/()-]{5,}\d(?<![ ]\d{1,2}(?=\.[ ]?(?:\d{1,2}\.|Jan|Feb|Mär|Apr|Mai|Jun|Jul|Aug|Sep|Okt|Nov|Dez)))(?!\d|,\d|[ ]?(?:€|EUR|%))/gu,
 bic:/(?<=(?<![\p{L}])(?:BIC|SWIFT)(?:-Code)?[ ]?:?[ ]?)[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?(?![A-Z0-9])/gu,
 date:/(?<![\d.])(?:\d{1,2}\.[ ]?(?:\d{1,2}\.[ ]?(?:\d{4}|\d{2})|(?:Jan(?:uar)?|Feb(?:ruar)?|März|Mrz|Apr(?:il)?|Mai|Juni?|Juli?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Okt(?:ober)?|Nov(?:ember)?|Dez(?:ember)?)\.?(?:[ ]?(?:\d{4}|\d{2}))?)|(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)[ ]\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})(?!\d)/gu,
 web:/(?<![\w@.-])(?:(?:https?:\/\/|www\.)[\w.\/%#?=&~+-]*[\w\/]|[\w-]+(?:\.[\w-]+)*\.(?:de|com|net|org|eu|at|ch|info|berlin|koeln|bayern))(?![\w@-])/giu,
 iban:/(?<![A-Z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,4})?(?![A-Z0-9])/gu,
 mail:/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu
};
const join=(...r)=>new RegExp(r.map(x=>x.source).join('|'),'gu');
const STOP=new Set('Sie Ihre Ihr Ihnen Ihrer Ihren Die Der Das Den Dem Des Ein Eine Einen Und Oder Mit Von Vom Zu Zum Zur Bei Für Auf Aus Im In Am An Als Wir Ich Es Er Sehr Bitte Danke Vielen Dank Hiermit Betreff Datum Seite Anlage Anlagen Rechnung Kunde Kundin Herr Herrn Frau Damen Herren Dr Prof Telefon Tel Fax E-Mail Mail Postfach Kontoinhaber Kontoinhaberin Ansprechpartner Ansprechpartnerin Name Vorname Nachname Gruß Grüße Grüßen Freundlichen Liebe Lieber Hallo Guten Tag Morgen Abend'.split(' '));
const PRESETS=[
 {id:'p-name',g:'t',label:'Personennamen',re:RE.name,expand:'w',trim:1},
 {id:'p-firm',g:'t',label:'Firmen & Behörden',re:join(RE.firm,RE.org),expand:'p',trim:1},
 {id:'p-addr',g:'t',label:'Adressen & Empfängerblock',re:join(RE.street,RE.plz,/Postfach[ ][\d ]*\d/u),block:1},
 {id:'p-num',g:'t',label:'Kunden-, Akten- & Steuernummern',re:join(RE.num,RE.bic)},
 {id:'p-iban',g:'t',label:'IBAN',re:RE.iban},
 {id:'p-mail',g:'t',label:'E-Mail-Adressen',re:RE.mail},
 {id:'p-web',g:'t',label:'Webadressen',re:RE.web},
 {id:'p-tel',g:'t',label:'Telefon & Fax',re:RE.tel},
 {id:'p-date',g:'x',label:'Datumsangaben',re:RE.date},
 {id:'p-ner',g:'m',label:'Namen & Firmen (Apple-Erkennung)',ner:1,expand:'w'},
 {id:'z-head',g:'z',label:'Briefkopf (Seite 1)',zone:i=>i===0?{x:0,y:0,w:1,h:.15}:null},
 {id:'z-addr',g:'z',label:'Anschriftfeld (Seite 1)',zone:i=>i===0?{x:.07,y:.145,w:.46,h:.18}:null},
 {id:'z-info',g:'z',label:'Infoblock rechts (Seite 1)',zone:i=>i===0?{x:.57,y:.15,w:.4,h:.19}:null},
 {id:'z-foot',g:'z',label:'Fußzeilen (alle Seiten)',zone:()=>({x:0,y:.9,w:1,h:.1})}
];
const PERSONAL=['p-name','p-firm','p-addr','p-num','p-iban','p-mail','p-web','p-tel'];
const PR=id=>PRESETS.find(x=>x.id===id);

const S={docs:[],cur:-1,terms:[],sel:null,zoom:1,see:false,hist:[],redo:[],dl:null};
let uid=0,drag=null,io=null,DK=null,MAC=null,macState='none',OS='';
const SYS=()=>OS==='win32'?'Windows':'Mac',NER_OK=()=>MAC&&OS==='darwin';

function toast(t,ms=2800){const el=$('#toast');el.textContent=t;el.classList.add('on');clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove('on'),ms)}
const allPages=(docs=S.docs)=>docs.flatMap(d=>d.pages);

/* ---------- matching ---------- */
function termRe(t){
  const P=PR(t.preset);if(P)return new RegExp(P.re.source,[...new Set((P.re.flags+'gu').split(''))].join(''));
  const txt=t.text.trim(),words=txt.split(/\s+/).map(w=>[...w].map(c=>c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('(?:[-\\u00AD]?[ ]?\\n)?'));
  let src=words.join('\\s+');
  if(words.length===1&&txt.length<5)src=`(?<![\\p{L}\\d])${src}(?:s|n|en|e|es)?(?![\\p{L}\\d])`;
  return new RegExp(src,'giu');
}
function eachMatch(p,re,fn){if(!p.chars)return;re.lastIndex=0;let m;while((m=re.exec(p.chars))){if(!m[0].length){re.lastIndex++;continue}fn(m.index,m.index+m[0].length,m[0])}}
function rangeBoxes(p,a,b){
  const res=[];let c0=null;
  for(let i=a;i<b;i++){const c=p.cb[i];if(!c)continue;
    if(c0&&(c[4]!==undefined?c[4]===c0.k:Math.abs(c[1]-c0.y)<c0.h*.5&&c[0]>=c0.x-c0.h)){const r=Math.max(c0.x+c0.w,c[0]+c[2]),bt=Math.max(c0.y+c0.h,c[1]+c[3]);c0.x=Math.min(c0.x,c[0]);c0.y=Math.min(c0.y,c[1]);c0.w=r-c0.x;c0.h=bt-c0.y}
    else{c0={x:c[0],y:c[1],w:c[2],h:c[3],k:c[4]};res.push(c0)}}
  const asp=p.h/p.w;return res.map(r=>{const e=Math.min(r.h,r.w/asp),px=e*.12*asp+.002,py=e*.08;return{x:r.x-px,y:r.y-py,w:r.w+2*px,h:r.h+2*py}});
}
function trimM(str,idx){
  const toks=[],re=/\S+/g;let k;while((k=re.exec(str)))toks.push([k.index,k.index+k[0].length,k[0].replace(/[.,:;]+$/,'')]);
  let i=0,j=toks.length-1;while(i<=j&&STOP.has(toks[i][2]))i++;while(j>=i&&STOP.has(toks[j][2]))j--;
  if(i>j)return null;return[idx+toks[i][0],idx+toks[j][1],str.slice(toks[i][0],toks[j][1])];
}
function lineInfo(p){
  if(p._li)return p._li;const L=[];let st=0;
  for(let i=0;i<=p.chars.length;i++)if(i===p.chars.length||p.chars[i]==='\n'){let y0=1,y1=0;for(let k=st;k<i;k++){const c=p.cb[k];if(c){y0=Math.min(y0,c[1]);y1=Math.max(y1,c[1]+c[3])}}L.push({a:st,b:i,y0,y1});st=i+1}
  return p._li=L;
}
function addrBlocks(p,ms){
  const L=lineInfo(p),out=[],seen=new Set();
  for(const[a,,s]of ms){
    if(!/^(?:D[- ])?\d{5}[ ]/.test(s))continue;
    const li=L.findIndex(l=>a>=l.a&&a<=l.b);if(li<0||seen.has(li))continue;seen.add(li);
    const tx=p.chars.slice(L[li].a,L[li].b);out.push([L[li].a,L[li].b,tx,'p']);
    if(/[·|•]/.test(tx))continue;
    for(let k=li-1;k>=Math.max(0,li-4);k--){
      const t=p.chars.slice(L[k].a,L[k].b).trim(),cur=L[k+1],pv=L[k];
      if(!t||t.length>45||(/[.!?;:,]$/.test(t)&&!/^(?:Herrn?|Frau|z\. ?Hd\.?)$/.test(t)))break;
      if(pv.y1<=pv.y0||cur.y0-pv.y1>(pv.y1-pv.y0)*1.3)break;
      seen.add(k);out.push([pv.a,pv.b,t,'p']);
    }
  }
  return out;
}
function directMatches(P,t,p){
  const out=[];if(!p.chars)return out;
  if(P&&P.ner){for(const[a0,b0,tag]of p.ner||[]){if(tag==='PlaceName')continue;const r=trimM(p.chars.slice(a0,b0),a0);if(!r||r[2].length<2)continue;out.push([r[0],r[1],r[2],tag==='PersonalName'?'w':'p'])}return out}
  eachMatch(p,termRe(t),(a,b,s)=>{if(P&&P.trim){const r=trimM(s,a);if(!r)return;[a,b,s]=r}out.push([a,b,s,P&&P.expand||'p'])});
  if(P&&P.block)out.push(...addrBlocks(p,out));
  return out;
}
function learn(found){
  const set=new Set();
  for(const[,,s,k]of found){
    if(k==='w'){for(const w of s.split(/\s+/)){const c=w.replace(/^[(„"]+|[.,:;)“"]+$/g,'');if(c.length>=3&&!STOP.has(c)&&!new RegExp(`^(?:${PART}|Dr|Prof|med|jur)\\.?$`,'u').test(c)&&/\p{Lu}/u.test(c[0]))set.add('w:'+c)}}
    else{const c=s.replace(LEGAL_END,'').trim();if(c.length>=4&&!STOP.has(c))set.add('p:'+c)}
  }
  return set;
}
function altRe(alts){
  if(!alts.length)return null;const e=x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');
  return new RegExp(`(?<![\\p{L}\\d])(?:${alts.map(a=>{const v=a.slice(2);return`(?:${e(v)}|${e(v.toUpperCase())})${a[0]==='w'?'s?':''}`}).join('|')})(?![\\p{L}\\d])`,'gu');
}
function addBoxes(p,a,b,src){for(const r of rangeBoxes(p,a,b)){const cx=r.x+r.w/2,cy=r.y+r.h/2;if(!p.boxes.some(o=>o.src===src&&cx>=o.x&&cx<=o.x+o.w&&cy>=o.y&&cy<=o.y+o.h))p.boxes.push({...r,src})}}
function applyTerm(t,docs=S.docs){
  const P=PR(t.preset);
  for(const p of allPages(docs))p.boxes=p.boxes.filter(b=>b.src!==t.id);
  if(P&&P.zone){for(const d of docs)d.pages.forEach((p,i)=>{const z=P.zone(i);if(z)p.boxes.push({...z,src:t.id})});return}
  const found=[];
  for(const p of allPages(docs))for(const m of directMatches(P,t,p)){addBoxes(p,m[0],m[1],t.id);found.push(m)}
  t.found=[...new Set([...(t.found||[]),...found.map(m=>m[2])])].slice(0,400);
  if(!P||!P.expand)return;
  const old=new Set(t.alts||[]),fresh=[...learn(found)].filter(a=>!old.has(a));t.alts=[...old,...fresh];
  const reAll=altRe(t.alts),reNew=altRe(fresh);
  for(const d of S.docs){const re=docs.includes(d)?reAll:reNew;if(!re)continue;for(const p of d.pages)eachMatch(p,re,(a,b)=>addBoxes(p,a,b,t.id))}
}
async function applyTermA(t,docs=S.docs){if(PR(t.preset)?.ner)await ensureNer(docs);applyTerm(t,docs)}
async function applyAll(docs){for(const t of S.terms){try{await applyTermA(t,docs)}catch(e){}}}
function hits(id){let n=0;for(const p of allPages())for(const b of p.boxes)if(b.src===id)n++;return n}

/* ---------- history ---------- */
const state=()=>({k:'s',v:JSON.stringify({t:S.terms,b:S.docs.map(d=>[d.id,d.pages.map(p=>p.boxes)])})});
function snap(){S.hist.push(state());if(S.hist.length>120)S.hist.shift();S.redo=[]}
function restore(e){
  const o=JSON.parse(e.v);S.terms=o.t;
  for(const[id,pb]of o.b){const d=S.docs.find(x=>x.id===id);if(d)d.pages.forEach((p,i)=>p.boxes=pb[i]||[])}
  const ok=new Set(['manual',...S.terms.map(t=>t.id)]);for(const p of allPages())p.boxes=p.boxes.filter(b=>ok.has(b.src));
}
function undo(){
  const e=S.hist.pop();if(!e){toast('Nichts zu widerrufen');return}
  if(e.k==='rm'){S.docs.splice(Math.min(e.i,S.docs.length),0,e.doc);S.cur=S.docs.indexOf(e.doc);S.redo.push(e);toast(`„${e.doc.name}“ wieder geöffnet`)}
  else{S.redo.push(state());restore(e)}
  S.sel=null;renderAll(true,true);
}
function redo(){
  const e=S.redo.pop();if(!e){toast('Nichts zu wiederholen');return}
  if(e.k==='rm'){const i=S.docs.indexOf(e.doc);if(i>=0){S.docs.splice(i,1);S.cur=Math.min(S.cur,S.docs.length-1)}S.hist.push(e)}
  else{S.hist.push(state());restore(e)}
  S.sel=null;renderAll(true,true);
}
function closeDoc(i){const d=S.docs[i];if(!d)return;S.docs.splice(i,1);S.hist.push({k:'rm',doc:d,i});S.redo=[];if(S.cur>=S.docs.length)S.cur=S.docs.length-1;else if(i<S.cur)S.cur--;S.sel=null;renderAll(true);toast(`„${d.name}“ geschlossen · ⌘Z holt es zurück`)}

/* ---------- loading ---------- */
const mc=document.createElement('canvas').getContext('2d');
function buildChars(items,vp,styles={}){
  let s='';const cb=[];let prev=null,ln=0;
  const sep=nl=>{if(!s)return;const l=s[s.length-1];if(nl){if(l===' '){s=s.slice(0,-1);cb.pop()}if(s[s.length-1]!=='\n'){s+='\n';cb.push(null)}}else if(l!==' '&&l!=='\n'){s+=' ';cb.push(null)}};
  for(const it of items){
    if(typeof it.str!=='string')continue;
    if(!it.str){if(it.hasEOL){sep(true);ln++;prev=null}continue}
    const tx=pdfjsLib.Util.transform(vp.transform,it.transform);
    const fh=Math.hypot(tx[2],tx[3])||Math.hypot(tx[0],tx[1])||10;
    const x=tx[4],base=tx[5],w=it.width*vp.scale,L=it.str.length;
    const al=Math.hypot(tx[0],tx[1])||1,ux=tx[0]/al,uy=tx[1]/al,nl=Math.hypot(tx[2],tx[3])||1,nx=tx[2]/nl,ny=tx[3]/nl;
    if(prev){const dx=x-prev.ex,dy=base-prev.ey,gap=dx*ux+dy*uy,off=Math.abs(dx*nx+dy*ny),same=off<fh*.5&&prev.ux*ux+prev.uy*uy>.98;if(!same){sep(true);ln++}else if(gap>fh*.25||gap<-fh)sep(false)}
    const fam=(styles[it.fontName]||{}).fontFamily||'sans-serif';
    mc.font=`100px "${it.fontName}", ${/mono/i.test(fam)?'monospace':/serif/i.test(fam)&&!/sans/i.test(fam)?'Times New Roman, serif':'Helvetica, Arial, sans-serif'}`;
    const spaced=L>=7&&/^(?:\S )+\S$/.test(it.str);
    const tot=mc.measureText(it.str).width||L,k2=w/tot;let ax=0;
    for(let k=0;k<L;k++){
      const ch=it.str[k],cw=mc.measureText(ch).width*k2;
      if(spaced&&ch===' '){ax+=cw;continue}
      s+=ch;
      if(ch.trim()){let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const a of[ax,ax+cw])for(const t of[.82*fh,-.26*fh]){const X=x+ux*a+nx*t,Y=base+uy*a+ny*t;x0=Math.min(x0,X);x1=Math.max(x1,X);y0=Math.min(y0,Y);y1=Math.max(y1,Y)}cb.push([x0/vp.width,y0/vp.height,(x1-x0)/vp.width,(y1-y0)/vp.height,ln])}
      else cb.push(null);
      ax+=cw;
    }
    prev={ex:x+ux*w,ey:base+uy*w,ux,uy};if(it.hasEOL){sep(true);ln++;prev=null}
  }
  return{chars:s,cb};
}
function askPassword(name,wrong){
  return new Promise(res=>{
    $('#pwm').textContent=wrong?'Das Passwort war falsch. Bitte noch einmal versuchen.':`„${name}“ ist mit einem Passwort geschützt.`;
    $('#pwi').value='';$('#pw').hidden=false;setTimeout(()=>$('#pwi').focus(),30);
    const done=v=>{$('#pw').hidden=true;$('#pwf').onsubmit=null;$('#pwc').onclick=null;res(v)};
    $('#pwf').onsubmit=e=>{e.preventDefault();done($('#pwi').value)};$('#pwc').onclick=()=>done(null);
  });
}
const hiW=(w,h)=>{let W=Math.min(w*170/72,3000);if(W*W*h/w>36e6)W=Math.sqrt(36e6*w/h);return Math.max(200,W)};
async function loadPdf(f,bytes){
  if(!window.pdfjsLib)throw new Error('PDF-Modul nicht geladen');
  const task=pdfjsLib.getDocument({data:bytes,isEvalSupported:false});
  task.onPassword=(update,reason)=>askPassword(f.name,reason===2).then(pw=>pw==null?task.destroy():update(pw));
  const pdf=await task.promise,pages=[],n=pdf.numPages;
  for(let i=1;i<=n;i++){
    if(n>3)toast(`${f.name}: Seite ${i} von ${n} wird gelesen …`,8000);
    const pg=await pdf.getPage(i),vp=pg.getViewport({scale:1}),tc=await pg.getTextContent();
    if(tc.items.some(t=>t.str&&t.str.trim())){await pg.getOperatorList();await Promise.all([...new Set(tc.items.map(t=>t.fontName).filter(Boolean))].map(fn=>Promise.race([new Promise(r=>{try{pg.commonObjs.get(fn,r)}catch(e){r()}}),new Promise(r=>setTimeout(r,1500))])))}
    let{chars,cb}=buildChars(tc.items,vp,tc.styles);
    for(const a of await pg.getAnnotations().catch(()=>[])){
      if(!a.rect||!/^(Widget|FreeText|Stamp|Text)$/.test(a.subtype))continue;
      const t=[a.fieldValue,a.contentsObj&&a.contentsObj.str].flat().filter(v=>typeof v==='string'&&v.trim()).join(' ');if(!t)continue;
      const[x1,y1,x2,y2]=vp.convertToViewportRectangle(a.rect),bx=[Math.min(x1,x2)/vp.width,Math.min(y1,y2)/vp.height,Math.abs(x2-x1)/vp.width,Math.abs(y2-y1)/vp.height,'a'+a.id];
      chars+='\n';cb.push(null);for(let k=0;k<t.length;k++){chars+=t[k];cb.push(t[k].trim()?bx:null)}
    }
    pages.push({w:vp.width,h:vp.height,chars,cb,boxes:[],scan:chars.replace(/\s/g,'').length<5,hiW:hiW(vp.width,vp.height),
      draw:async(c,pxW)=>{const v=pg.getViewport({scale:pxW/vp.width});c.width=Math.round(v.width);c.height=Math.round(v.height);const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);await pg.render({canvasContext:x,viewport:v}).promise}});
  }
  return{kind:'pdf',pages};
}
async function heicToJpeg(f){return new Blob([await DK.tools.heicToJpeg(new Uint8Array(await f.arrayBuffer()))],{type:'image/jpeg'})}
async function loadImg(f){
  const heic=/\.(heic|heif)$/i.test(f.name)||/hei[cf]/i.test(f.type);let src=f,bmp;
  if(heic){if(!MAC||OS!=='darwin')throw new Error('HEIC geht nur in der Mac-App mit Texterkennung – sonst bitte als JPEG exportieren');src=await heicToJpeg(f)}
  try{bmp=await createImageBitmap(src)}catch(e){throw new Error('Bild konnte nicht gelesen werden')}
  const ext=!heic&&(/png|gif|webp|bmp/i.test(f.type)||/\.(png|gif|webp|bmp)$/i.test(f.name))?'png':'jpg';
  const draw=(c,pxW)=>{c.width=Math.round(pxW);c.height=Math.round(pxW*bmp.height/bmp.width);c.getContext('2d').drawImage(bmp,0,0,c.width,c.height)};
  return{kind:'img',ext,pages:[{w:bmp.width,h:bmp.height,chars:'',cb:[],boxes:[],scan:true,draw,hiW:Math.min(bmp.width,hiW(bmp.width,bmp.height)*1.2)}]};
}
async function addFiles(list){
  const fresh=[];
  for(const f of list){
    const isPdf=f.type==='application/pdf'||/\.pdf$/i.test(f.name),isImg=f.type.startsWith('image/')||/\.(jpe?g|png|gif|webp|bmp|heic|heif|tiff?)$/i.test(f.name);
    if(!isPdf&&!isImg){toast(`${f.name}: nur PDF und Bilder werden unterstützt`);continue}
    try{const d=await(isPdf?loadPdf(f,new Uint8Array(await f.arrayBuffer())):loadImg(f));d.id=++uid;d.name=f.name||'Eingefügtes Bild.png';fresh.push(d)}
    catch(e){toast(`${f.name}: ${e&&e.name==='PasswordException'?'Öffnen abgebrochen':e&&e.message||'konnte nicht geöffnet werden'}`,5000)}
  }
  if(!fresh.length)return;
  if(S.docs.some(d=>d.sample)){S.docs=S.docs.filter(d=>!d.sample);S.hist=[];S.redo=[];for(const t of S.terms){t.alts=[];t.found=[]}}
  S.docs.push(...fresh);await applyAll(fresh);
  S.cur=S.docs.indexOf(fresh[0]);S.sel=null;renderAll(true);
  const scans=allPages(fresh).filter(p=>p.scan).length;
  toast(`${fresh.length===1?fresh[0].name+' geöffnet':fresh.length+' Dateien geöffnet'}${scans?` · ${scans} ${scans===1?'Seite ist ein Scan':'Seiten sind Scans'}${MAC?', Texterkennung läuft':''}`:''}`,3500);
  if(MAC)for(const d of fresh)queueOcr(d);
}

/* ---------- sample letter ---------- */
function makeSample(){
  const W=1240,H=1754,c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');
  x.fillStyle='#fff';x.fillRect(0,0,W,H);x.fillStyle='#1a1a1a';
  let s='';const cb=[];let ln=0;
  const L=[[22,0,'Petra Müller · Lindenstraße 14 · 50674 Köln'],[0],[28,0,'Stadtwerke Köln GmbH'],[28,0,'Kundenservice'],[28,0,'Postfach 10 22 33'],[28,0,'50462 Köln'],[0],[0],[28,0,'Köln, 12. November 2026'],[28,1,'Kundennummer 4471-208-93'],[0],[34,1,'Widerspruch gegen die Jahresabrechnung 2025'],[0],[28,0,'Sehr geehrte Damen und Herren,'],[0],
  [28,0,'hiermit widerspreche ich der Jahresabrechnung vom 3. November 2026.'],[28,0,'Der angegebene Zählerstand von 48.312 kWh ist nicht korrekt. Am'],[28,0,'Ablesetag lag der Stand laut beigefügtem Foto bei 41.906 kWh.'],[28,0,'Bitte korrigieren Sie die Abrechnung und erstatten Sie den zu viel'],[28,0,'gezahlten Betrag auf mein Konto:'],[0],
  [28,1,'IBAN DE89 3704 0044 0532 0130 00'],[28,0,'Kontoinhaberin: Petra Müller'],[0],[28,0,'Für Rückfragen erreichen Sie mich unter 0221 555 0187 oder'],[28,0,'per E-Mail an petra.mueller@example.de.'],[0],[28,0,'Mit freundlichen Grüßen'],[0],[0],[28,0,'Petra Müller']];
  let y=230;x.fillStyle='#1d4f8f';x.fillRect(150,150,940,4);x.fillStyle='#1a1a1a';
  for(const[sz,b,t]of L){
    if(!sz){y+=26;continue}
    x.font=`${b?'600':'400'} ${sz}px Helvetica, Arial, sans-serif`;y+=sz*1.5;
    if(s){s+='\n';cb.push(null)}
    for(let k=0;k<t.length;k++){const a=x.measureText(t.slice(0,k)).width,w=x.measureText(t[k]).width;s+=t[k];cb.push(t[k].trim()?[(150+a)/W,(y-sz*.82)/H,w/W,sz*1.08/H,ln]:null)}
    ln++;x.fillText(t,150,y);
  }
  x.strokeStyle='#1d4f8f';x.lineWidth=3;x.beginPath();x.moveTo(160,y-70);x.bezierCurveTo(220,y-140,250,y-20,300,y-80);x.bezierCurveTo(330,y-120,360,y-50,420,y-90);x.stroke();
  const p={w:595,h:842,chars:s,cb,boxes:[],scan:false,hiW:W,draw:(cv,pxW)=>{cv.width=Math.round(pxW);cv.height=Math.round(pxW*H/W);cv.getContext('2d').drawImage(c,0,0,cv.width,cv.height)}};
  for(const re of[/Petra Müller/gu,RE.iban,RE.tel,RE.mail,/4471-208-93/gu])eachMatch(p,new RegExp(re.source,'gu'),(a,b)=>addBoxes(p,a,b,'manual'));
  return{id:++uid,name:'Beispielbrief.pdf',kind:'sample',sample:true,pages:[p]};
}

/* ---------- rendering ---------- */
function renderTerms(){
  $('#terms').innerHTML=S.terms.map(t=>{const n=hits(t.id);return`<span class="tok glass${t.preset?'':' user'}">${esc(t.label)} <b class="${n?'':'zero'}">${n}</b><button data-rt="${esc(t.id)}" aria-label="${esc(t.label)} entfernen">${ico('x')}</button></span>`}).join('');
  if(!$('#pop').hidden)renderPop();
}
function renderSide(){
  $('#docs').innerHTML=S.docs.map((d,i)=>{const n=d.pages.reduce((a,p)=>a+p.boxes.length,0),sc=d.pages.filter(p=>p.scan).length;
    return`<div class="row${i===S.cur?' on':''}" data-doc="${i}" role="button" tabindex="0" title="${esc(d.name)}">${ico(d.kind==='img'?'photo':'doc')}<span><b>${esc(d.name)}</b><small>${d.sample?'Beispiel · ':''}${d.pages.length} ${d.pages.length===1?'Seite':'Seiten'} · ${n} Balken${sc?` · ${sc} Scan`:''}</small></span><button class="x" data-rm="${i}" aria-label="${esc(d.name)} schließen">${ico('x')}</button></div>`}).join('')+
    `<button class="add" id="add">${ico('plus')}PDF oder Bild hinzufügen</button>`+(S.docs.length>1?`<button class="add" id="saveall">${ico('save')}Alle speichern</button>`:'');
  $('#save').disabled=S.cur<0;
}
function renderInfo(){
  const d=S.docs[S.cur];if(!d){$('#info').innerHTML='';return}
  const sc=d.pages.filter(p=>p.scan).length,oc=d.pages.filter(p=>p.ocr).length;
  $('#info').innerHTML=`<h2>${esc(d.name)}</h2>${d.sample?'<span>Beispiel zum Ausprobieren</span>':''}${sc?`<span class="w">${sc===d.pages.length?(d.kind==='img'?'Bild':'Scan'):sc+' Scan-'+(sc===1?'Seite':'Seiten')}: ${MAC?'Texterkennung läuft …':'Wortsuche findet hier nichts, bitte Rechtecke ziehen'}</span>`:''}${oc?`<span>Text per ${SYS()} erkannt – Treffer bitte prüfen</span>`:''}<span>Ziehen setzt Balken · ⌫ löscht · Pfeiltasten verschieben</span>`;
}
function pageW(){return Math.round(Math.max(220,Math.min(view.clientWidth-(innerWidth<600?20:36),860))*S.zoom)}
function pageLab(d,p,i){const b=p.scan?`<span class="badge">${MAC?'Scan · wird erkannt':'Scan – nicht durchsucht'}</span>`:p.ocr?'<span class="badge ok">Text erkannt</span>':'';return(d.pages.length>1?`Seite ${i+1}`:'')+b}
function renderView(keep){
  let anchor=null;
  if(keep){const els=[...pagesEl.querySelectorAll('.pg')],top=view.scrollTop+130;const el=els.find(e=>e.offsetTop+e.offsetHeight>top);if(el)anchor=[+el.dataset.pg,(top-el.offsetTop)/el.offsetHeight]}
  if(io)io.disconnect();
  const d=S.docs[S.cur];renderInfo();
  if(!d){pagesEl.innerHTML=`<div class="empty glass">${ico('open','i big')}<h3>PDF oder Bild hierher ziehen</h3><p>Briefe, Rechnungen, Scans und Fotos. Danach Rechtecke ziehen oder oben Wörter eingeben.</p><button class="pri" id="add3">${ico('plus')}Dateien auswählen</button></div>`;return}
  const pw=pageW();
  pagesEl.innerHTML=d.pages.map((p,i)=>`<div class="pg${S.see?' see':''}" style="width:${pw}px;height:${Math.round(pw*p.h/p.w)}px" data-pg="${i}"><div class="lab">${pageLab(d,p,i)}</div><canvas></canvas><div class="ov" data-p="${i}"></div></div>`).join('');
  d.pages.forEach((p,i)=>drawBoxes(i));
  io=new IntersectionObserver(es=>{for(const e of es)e.isIntersecting?paint(e.target):release(e.target)},{root:view,rootMargin:'1000px 0px'});
  pagesEl.querySelectorAll('.pg').forEach(el=>io.observe(el));
  if(anchor){const el=pagesEl.querySelector(`.pg[data-pg="${anchor[0]}"]`);if(el)view.scrollTop=el.offsetTop+anchor[1]*el.offsetHeight-130}
}
async function paint(el){
  if(el._on)return;el._on=true;const tok=el._tok=(el._tok||0)+1;
  const d=S.docs[S.cur],p=d&&d.pages[+el.dataset.pg];if(!p)return;
  const c=document.createElement('canvas');
  try{await p.draw(c,Math.min(el.clientWidth*Math.min(devicePixelRatio||1,2),2400));if(el._tok===tok&&el._on&&el.isConnected)el.querySelector('canvas').replaceWith(c);else c.width=0}catch(e){}
}
function release(el){if(!el._on)return;el._on=false;el._tok=(el._tok||0)+1;const c=el.querySelector('canvas');if(c&&c.width){const n=document.createElement('canvas');c.replaceWith(n);c.width=0}}
function drawBoxes(pi){
  const ov=pagesEl.querySelector(`.ov[data-p="${pi}"]`);if(!ov)return;
  const p=S.docs[S.cur].pages[pi];
  ov.innerHTML=p.boxes.map((b,i)=>{const sel=S.sel&&S.sel.p===pi&&S.sel.i===i;
    return`<div class="bx${sel?' sel':''}" data-i="${i}" style="left:${b.x*100}%;top:${b.y*100}%;width:${b.w*100}%;height:${b.h*100}%">${sel?'<span class="h" data-h="nw"></span><span class="h" data-h="ne"></span><span class="h" data-h="sw"></span><span class="h" data-h="se"></span><button class="del" aria-label="Balken löschen">'+ico('x')+'</button>':''}</div>`}).join('');
}
function redrawBoxes(){const d=S.docs[S.cur];if(d)d.pages.forEach((p,i)=>drawBoxes(i))}
function renderAll(full,keep){renderTerms();renderSide();if(full===false){renderInfo();redrawBoxes()}else renderView(keep)}
function refreshLabels(){const d=S.docs[S.cur];if(!d)return;pagesEl.querySelectorAll('.pg').forEach(el=>{const i=+el.dataset.pg;el.querySelector('.lab').innerHTML=pageLab(d,d.pages[i],i)});renderInfo()}

/* ---------- popover: automatic presets ---------- */
function renderPop(){
  const on=id=>S.terms.some(t=>t.id===id),row=P=>{const n=on(P.id)?hits(P.id):null,dis=P.ner&&!NER_OK();
    return`<button class="opt" role="menuitemcheckbox" aria-checked="${on(P.id)}" data-pre="${P.id}"${dis?' disabled':''}>${ico('ck','i ck')}<span>${esc(P.label)}</span><small>${n!=null?n:''}</small></button>`};
  const g=k=>PRESETS.filter(P=>P.g===k).map(row).join('');
  $('#pop').innerHTML=`<button class="allb" data-pre="all">${ico('wand')}Alles Persönliche schwärzen</button><h4>Im Text finden</h4>${g('t')}${g('x')}<h4>Mit dem Mac erkennen</h4>${g('m')}<p>${NER_OK()?'Apple-Spracherkennung, komplett offline auf diesem Mac.':OS==='win32'?'Gibt es nur auf dem Mac. Unter Windows bleibt die Erkennung im Text oben.':'Nur in der installierten Mac-App mit eingeschalteter Texterkennung.'}</p><h4>Bereiche</h4>${g('z')}<p>Bereiche passen auch für Scans und Logos. Größe an den Ecken anpassen.</p>`;
}
function openPop(){const b=$('#auto').getBoundingClientRect(),pop=$('#pop');renderPop();pop.hidden=false;pop.style.top=b.bottom+8+'px';pop.style.left=Math.max(8,Math.min(b.left,innerWidth-pop.offsetWidth-8))+'px';$('#auto').setAttribute('aria-expanded','true')}
function closePop(){$('#pop').hidden=true;$('#auto').setAttribute('aria-expanded','false')}
async function togglePreset(id){
  snap();
  const ids=id==='all'?[...PERSONAL,...(NER_OK()?['p-ner']:[])].filter(x=>!S.terms.some(t=>t.id===x)):[id];
  if(id!=='all'&&S.terms.some(t=>t.id===id)){S.terms=S.terms.filter(t=>t.id!==id);for(const p of allPages())p.boxes=p.boxes.filter(b=>b.src!==id);renderAll(false);return}
  let n=0;const mk=x=>{const P=PR(x),t={id:x,preset:x,label:P.label.replace(/ \(.*\)$/,'')};S.terms.push(t);return t};
  for(const x of ids.filter(x=>!PR(x).ner)){const t=mk(x);try{applyTerm(t)}catch(e){S.terms=S.terms.filter(q=>q!==t);macLog(`${PR(x).label}: ${e.message}`);continue}n+=hits(x)}
  renderAll(false);
  const P=PR(ids[0]);if(!P)return;
  if(!P.ner)toast(ids.length>1?`${n} Angaben im Text geschwärzt${ids.includes('p-ner')?' · Apple-Namenserkennung läuft …':' – bitte durchsehen'}`:P.zone?`${P.label}: Balken gesetzt, Größe an den Ecken anpassen`:`${P.label}: ${n} Treffer${scanNote()}`,ids.includes('p-ner')?20000:3500);
  if(ids.includes('p-ner')){
    if(P.ner)toast('Apple-Namenserkennung läuft …',20000);
    const t=mk('p-ner');
    try{await applyTermA(t);renderAll(false);toast(`Apple-Namenserkennung: ${hits('p-ner')} Treffer`,3500)}
    catch(e){S.terms=S.terms.filter(q=>q!==t);renderAll(false);macLog(`Namenserkennung: ${e.message}`)}
  }
}
function macLog(m){S.lastErr=m;toast(m,9000);renderMac()}
function scanNote(){const n=allPages().filter(p=>p.scan).length;return n?` · ${n} Scan-${n===1?'Seite':'Seiten'} nicht durchsucht`:''}

/* ---------- interaction ---------- */
const clamp=v=>Math.min(1,Math.max(0,v));
view.addEventListener('pointerdown',e=>{
  const ov=e.target.closest('.ov');if(!ov||e.button>0)return;
  const pi=+ov.dataset.p,p=S.docs[S.cur].pages[pi],r=ov.getBoundingClientRect();
  const pt={x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};
  if(e.target.closest('.del')){snap();p.boxes.splice(S.sel.i,1);S.sel=null;drawBoxes(pi);renderTerms();renderSide();return}
  const bx=e.target.closest('.bx');
  if(bx){const i=+bx.dataset.i;S.sel={p:pi,i};drag={mode:e.target.dataset.h||'move',pi,i,r,pt,o:{...p.boxes[i]},snapped:false}}
  else{snap();p.boxes.push({x:pt.x,y:pt.y,w:0,h:0,src:'manual'});const i=p.boxes.length-1;S.sel={p:pi,i};drag={mode:'new',pi,i,r,pt,snapped:true}}
  ov.setPointerCapture(e.pointerId);e.preventDefault();document.activeElement?.blur?.();
  pagesEl.querySelectorAll('.ov').forEach(o=>{if(o!==ov)drawBoxes(+o.dataset.p)});drawBoxes(pi);
});
view.addEventListener('pointermove',e=>{
  if(!drag)return;const{r,pt,o}=drag,b=S.docs[S.cur].pages[drag.pi].boxes[drag.i];
  const x=clamp((e.clientX-r.left)/r.width),y=clamp((e.clientY-r.top)/r.height);
  if(!drag.snapped&&(Math.abs(x-pt.x)+Math.abs(y-pt.y))>.002){snap();drag.snapped=true}
  if(drag.mode==='new'){b.x=Math.min(x,pt.x);b.y=Math.min(y,pt.y);b.w=Math.abs(x-pt.x);b.h=Math.abs(y-pt.y)}
  else if(drag.mode==='move'){b.x=Math.min(clamp(o.x+x-pt.x),1-b.w);b.y=Math.min(clamp(o.y+y-pt.y),1-b.h)}
  else{let l=o.x,t=o.y,rr=o.x+o.w,bb=o.y+o.h;const m=drag.mode;if(m.includes('w'))l=x;if(m.includes('e'))rr=x;if(m.includes('n'))t=y;if(m.includes('s'))bb=y;b.x=Math.min(l,rr);b.y=Math.min(t,bb);b.w=Math.max(.004,Math.abs(rr-l));b.h=Math.max(.003,Math.abs(bb-t))}
  const el=pagesEl.querySelector(`.ov[data-p="${drag.pi}"] .bx[data-i="${drag.i}"]`);
  if(el)Object.assign(el.style,{left:b.x*100+'%',top:b.y*100+'%',width:b.w*100+'%',height:b.h*100+'%'});
});
const endDrag=()=>{
  if(!drag)return;const p=S.docs[S.cur].pages[drag.pi],b=p.boxes[drag.i];
  if(drag.mode==='new'&&(b.w*drag.r.width<5||b.h*drag.r.height<5)){p.boxes.splice(drag.i,1);S.hist.pop();S.sel=null}
  const pi=drag.pi;drag=null;drawBoxes(pi);renderSide();renderTerms();
};
view.addEventListener('pointerup',endDrag);view.addEventListener('pointercancel',endDrag);
view.addEventListener('click',e=>{if(e.target.closest('#add3'))$('#pick').click()});
$('#docs').addEventListener('click',e=>{
  const rm=e.target.closest('[data-rm]');if(rm){closeDoc(+rm.dataset.rm);return}
  if(e.target.closest('#add')){$('#pick').click();return}
  if(e.target.closest('#saveall')){saveAll();return}
  const d=e.target.closest('[data-doc]');if(d&&+d.dataset.doc!==S.cur){S.cur=+d.dataset.doc;S.sel=null;renderSide();renderView();view.scrollTop=0}
});
$('#docs').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.dataset.doc)e.target.click()});
$('#open').onclick=()=>$('#pick').click();
$('#pick').onchange=e=>{addFiles([...e.target.files]);e.target.value=''};
$('#undo').onclick=undo;$('#redo').onclick=redo;
const setSee=v=>{S.see=v;$('#see').setAttribute('aria-pressed',v);pagesEl.querySelectorAll('.pg').forEach(p=>p.classList.toggle('see',v))};
$('#see').onclick=()=>setSee(!S.see);
$('#find').onsubmit=async e=>{
  e.preventDefault();const v=$('#q').value.trim();if(!v)return;
  const parts=v.split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean);let total=0;const zero=[];snap();
  for(const text of parts){if(S.terms.some(t=>!t.preset&&t.text.toLowerCase()===text.toLowerCase()))continue;const t={id:'t'+(++uid),text,label:text};S.terms.push(t);applyTerm(t);const n=hits(t.id);total+=n;if(!n)zero.push(text)}
  $('#q').value='';renderAll(false);
  toast(`${total} ${total===1?'Stelle':'Stellen'} geschwärzt${zero.length?` · „${zero.join('“, „')}“ nicht gefunden`:''}${scanNote()}`,4000);
};
$('#terms').addEventListener('click',e=>{
  const rt=e.target.closest('[data-rt]');if(!rt)return;snap();const id=rt.dataset.rt;
  S.terms=S.terms.filter(t=>t.id!==id);for(const p of allPages())p.boxes=p.boxes.filter(b=>b.src!==id);S.sel=null;renderAll(false);
});
$('#auto').onclick=e=>{e.stopPropagation();$('#pop').hidden?openPop():closePop()};
$('#pop').addEventListener('click',e=>{e.stopPropagation();const b=e.target.closest('[data-pre]');if(!b||b.disabled)return;togglePreset(b.dataset.pre).then(()=>{if(b.dataset.pre==='all')closePop()})});
document.addEventListener('click',e=>{if(!$('#pop').hidden&&!e.target.closest('#pop'))closePop()});
const setZoom=z=>{S.zoom=Math.min(3,Math.max(.4,Math.round(z*10)/10));$('#zv').textContent=Math.round(S.zoom*100)+' %';renderView(true)};
$('#zi').onclick=()=>setZoom(S.zoom+.2);$('#zo').onclick=()=>setZoom(S.zoom-.2);
let rw=0;const ro=new ResizeObserver(()=>{const w=view.clientWidth;if(Math.abs(w-rw)>30){rw=w;clearTimeout(ro.t);ro.t=setTimeout(()=>renderView(true),150)}});ro.observe(view);
addEventListener('dragover',e=>{e.preventDefault();document.body.classList.add('drag')});
addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag')});
addEventListener('drop',e=>{e.preventDefault();document.body.classList.remove('drag');if(e.dataTransfer?.files?.length)addFiles([...e.dataTransfer.files])});
document.addEventListener('paste',e=>{if(/INPUT/.test(document.activeElement?.tagName))return;const fs=[...(e.clipboardData?.files||[])];if(fs.length){e.preventDefault();addFiles(fs.map((f,i)=>f.name&&f.name!=='image.png'?f:new File([f],`Eingefügt ${new Date().toLocaleTimeString('de-DE').replace(/:/g,'.')}${i?'-'+i:''}.png`,{type:f.type})))}});
let lastAct={n:'',t:0};
function act(n){
  const now=Date.now();if(lastAct.n===n&&now-lastAct.t<250)return;lastAct={n,t:now};
  const sheet=!$('#pv').hidden||!$('#pw').hidden,typing=/INPUT/.test(document.activeElement?.tagName);
  if(sheet)return;
  ({open:()=>$('#pick').click(),save:()=>preview(),saveall:()=>saveAll(),find:()=>{$('#q').focus();$('#q').select()},
    undo:()=>typing?document.execCommand('undo'):undo(),redo:()=>typing?document.execCommand('redo'):redo(),
    zin:()=>setZoom(S.zoom+.2),zout:()=>setZoom(S.zoom-.2),z0:()=>setZoom(1),see:()=>setSee(!S.see)}[n]||(()=>{}))();
}
document.addEventListener('keydown',e=>{
  const m=e.metaKey||e.ctrlKey,k=e.key.toLowerCase(),typing=/INPUT|TEXTAREA/.test(document.activeElement?.tagName);
  if(e.key==='Escape'){if(!$('#pop').hidden)closePop();else if(!$('#pv').hidden)closePv();else if(S.sel){const pi=S.sel.p;S.sel=null;drawBoxes(pi)}return}
  if(!$('#pv').hidden||!$('#pw').hidden)return;
  if(m){const map={o:'open',s:e.altKey?'saveall':'save',f:'find',z:e.shiftKey?'redo':'undo',y:'redo','+':'zin','=':'zin','-':'zout','0':'z0',j:'see'};const n=map[k];if(n&&!(typing&&(n==='undo'||n==='redo'))){e.preventDefault();act(n)}return}
  if(typing||!S.sel)return;
  const p=S.docs[S.cur]?.pages[S.sel.p],b=p&&p.boxes[S.sel.i];if(!b)return;
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();snap();p.boxes.splice(S.sel.i,1);const pi=S.sel.p;S.sel=null;drawBoxes(pi);renderSide();renderTerms();return}
  const st=e.shiftKey?.01:.002,mv={ArrowLeft:[-st,0],ArrowRight:[st,0],ArrowUp:[0,-st],ArrowDown:[0,st]}[e.key];
  if(mv){e.preventDefault();if(!e.repeat)snap();b.x=Math.min(clamp(b.x+mv[0]),1-b.w);b.y=Math.min(clamp(b.y+mv[1]),1-b.h);drawBoxes(S.sel.p)}
});

/* ---------- export ---------- */
function paintBoxes(c,p){const x=c.getContext('2d');x.globalCompositeOperation='source-over';x.fillStyle='#000';for(const b of p.boxes)x.fillRect(Math.floor(b.x*c.width)-1,Math.floor(b.y*c.height)-1,Math.ceil(b.w*c.width)+2,Math.ceil(b.h*c.height)+2)}
async function exportDoc(d,prog){
  if(d.kind==='img'){
    const p=d.pages[0],c=document.createElement('canvas');await p.draw(c,p.hiW);
    if(d.ext==='jpg'){const x=c.getContext('2d');x.globalCompositeOperation='destination-over';x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height)}
    paintBoxes(c,p);const blob=await new Promise(r=>c.toBlob(r,d.ext==='png'?'image/png':'image/jpeg',.92));c.width=0;return{ext:d.ext,data:blob};
  }
  const{jsPDF}=window.jspdf;let pdf=null;
  for(let i=0;i<d.pages.length;i++){
    const p=d.pages[i],c=document.createElement('canvas');await p.draw(c,p.hiW);paintBoxes(c,p);
    const o=p.w>p.h?'l':'p';if(!pdf)pdf=new jsPDF({unit:'pt',format:[p.w,p.h],orientation:o,compress:true});else pdf.addPage([p.w,p.h],o);
    pdf.addImage(c.toDataURL('image/jpeg',.86),'JPEG',0,0,p.w,p.h,undefined,'FAST');c.width=0;prog&&prog(i+1,d.pages.length);
  }
  pdf.setProperties({title:'Geschwärztes Dokument',subject:'',author:'',keywords:'',creator:''});
  try{pdf.setCreationDate(new Date(Date.UTC(2000,0,1)))}catch(e){}
  return{ext:'pdf',data:pdf.output('blob')};
}
function leaky(d){
  const base=d.name.replace(/\.[^.]+$/,''),norm=base.replace(/[\s_.-]+/g,' ').toLowerCase();
  if(/\d{4,}/.test(base.replace(/(?:19|20)\d\d/g,'')))return true;
  for(const t of S.terms){const strs=[t.text,...(t.found||[]),...(t.alts||[]).map(a=>a.slice(2))].filter(Boolean);
    for(const s of strs){const n=s.replace(/[\s_.-]+/g,' ').toLowerCase().trim();if(n.length>=3&&norm.includes(n))return true;for(const w of n.split(' '))if(w.length>=4&&!/^(?:gmbh|straße|strasse)$/.test(w)&&norm.split(' ').includes(w))return true}}
  return false;
}
const suggest=d=>(leaky(d)?'Dokument':d.name.replace(/\.[^.]+$/,''))+'_geschwaerzt';
let pvFile=null,pvUrls=[];
async function preview(){
  const d=S.docs[S.cur];if(!d)return;closePop();
  pvUrls.forEach(u=>URL.revokeObjectURL(u));pvUrls=[];pvFile=null;
  const body=$('#pvb'),chk=$('#chk'),L=[],li=(c,t)=>L.push([c,t]);
  body.innerHTML='';chk.innerHTML=`<li class="c-info">${ico('infc')}Datei wird erzeugt und geprüft …</li>`;
  $('#fn').value=suggest(d);$('#fx').textContent='.'+(d.kind==='img'?d.ext:'pdf');$('#pv').hidden=false;$('#pvs').disabled=true;$('#pvc').focus();
  try{
    const f=await exportDoc(d,(i,n)=>{chk.innerHTML=`<li class="c-info">${ico('infc')}Seite ${i} von ${n} wird geschwärzt …</li>`});pvFile=f;
    const n=d.pages.reduce((a,p)=>a+p.boxes.length,0);
    li(n?'ok':'bad',n?`${n} Balken fest ins Bild eingebrannt`:'Noch nichts geschwärzt');
    if(d.kind==='img'){
      const u=URL.createObjectURL(f.data);pvUrls.push(u);const im=new Image();im.src=u;im.alt='Vorschau';body.append(im);
      li('ok','Bild komplett neu berechnet – unter den Balken gibt es keine Originalpixel mehr');
      li('ok','Keine EXIF-Daten (GPS-Ort, Kamera, Aufnahmezeit)');
    }else{
      const pdf=await pdfjsLib.getDocument({data:new Uint8Array(await f.data.arrayBuffer()),isEvalSupported:false}).promise,O=pdfjsLib.OPS;
      const TX=new Set([O.showText,O.showSpacedText,O.nextLineShowText,O.nextLineSetSpacingShowText]);let chars=0,txo=0,img=0,ann=0;
      for(let i=1;i<=pdf.numPages;i++){
        const pg=await pdf.getPage(i),tc=await pg.getTextContent(),ol=await pg.getOperatorList();
        chars+=tc.items.reduce((a,t)=>a+(t.str||'').replace(/\s/g,'').length,0);
        for(const fn of ol.fnArray){if(TX.has(fn))txo++;if(fn===O.paintImageXObject||fn===O.paintJpegXObject)img++}
        ann+=(await pg.getAnnotations()).length;
        const v0=pg.getViewport({scale:1}),c=document.createElement('canvas'),vp=pg.getViewport({scale:Math.min(860,body.clientWidth||860)*Math.min(devicePixelRatio||1,2)/v0.width});
        c.width=Math.round(vp.width);c.height=Math.round(vp.height);await pg.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;body.append(c);
      }
      const ou=await pdf.getOutline().catch(()=>null),at=await pdf.getAttachments().catch(()=>null),info=(await pdf.getMetadata().catch(()=>null))?.info||{};
      li(!chars&&!txo?'ok':'bad',!chars&&!txo?'Kein Text in der Datei – nichts zum Herauskopieren, Durchsuchen oder Auslesen':`${chars} Zeichen Text in der Datei gefunden`);
      li(img===pdf.numPages?'ok':'bad',img===pdf.numPages?'Jede Seite ist genau ein flaches Bild, darunter liegt nichts':'Seitenaufbau unerwartet – bitte nicht weitergeben');
      li(!ann&&!(ou&&ou.length)&&!(at&&Object.keys(at).length)?'ok':'bad','Keine Kommentare, Formularfelder, Lesezeichen oder Anhänge');
      li(!info.Author&&!info.Subject&&!info.Keywords&&!info.Creator?'ok':'bad','Keine Metadaten aus dem Original (Autor, Programm, Datum)');
    }
    const sc=d.pages.filter(p=>p.scan).length;
    if(sc&&S.terms.some(t=>!PR(t.preset)?.zone))li('bad',`${sc} Scan-${sc===1?'Seite':'Seiten'} ohne Texterkennung – Suchbegriffe wurden dort nicht gesucht`);
    if(leaky(d))li('info','Dateiname neutralisiert, weil der Originalname Geschwärztes enthält');
    li('info','Alles, was nicht geschwärzt ist, bleibt lesbar – für Menschen und für KI mit Texterkennung. Bitte die Seiten unten durchsehen.');
    chk.innerHTML=L.map(([c,t])=>`<li class="c-${c}">${ico(c==='ok'?'okc':c==='bad'?'badc':'infc')}<span>${esc(t)}</span></li>`).join('');
    $('#pvs').disabled=!S.dl;if(!S.dl)$('#pvs').title='Speichern geht nur in Claude oder in der Mac-App';
  }catch(e){chk.innerHTML=`<li class="c-bad">${ico('badc')}<span>Vorschau fehlgeschlagen${e&&e.message?': '+esc(e.message):''}</span></li>`}
}
function closePv(){$('#pv').hidden=true;$('#pvb').innerHTML='';pvUrls.forEach(u=>URL.revokeObjectURL(u));pvUrls=[]}
async function doSave(name,f){
  if(!S.dl){toast('Speichern ist gerade nicht möglich.',5000);return false}
  try{await S.dl.save({filename:`${name}.${f.ext}`,data:f.data});toast(`Gespeichert: ${name}.${f.ext}`);return true}
  catch(e){toast(e&&e.code==='declined'?'Speichern abgebrochen':`Fehler beim Speichern${e&&e.message?': '+e.message:''}`,4500);return e&&e.code==='declined'?null:false}
}
$('#pvc').onclick=closePv;
$('#pvs').onclick=async()=>{if(!pvFile)return;const nm=($('#fn').value.trim()||'Dokument_geschwaerzt').replace(/[\/\\:*?"<>|]+/g,'_');if(await doSave(nm,pvFile))closePv()};
$('#save').onclick=preview;
async function saveAll(){
  if(!S.dl){toast('Speichern ist gerade nicht möglich.',5000);return}
  for(const d of S.docs){toast(`${d.name} wird geschwärzt …`,30000);const f=await exportDoc(d);const r=await doSave(suggest(d),f);if(r===null)return}
}

/* ---------- System tools (Vision/Windows OCR, NaturalLanguage, sips) – run in the main process via DK.tools ---------- */
const pngBytes=c=>new Promise((res,rej)=>c.toBlob(b=>b?b.arrayBuffer().then(a=>res(new Uint8Array(a)),rej):rej(new Error('Bild konnte nicht erzeugt werden')),'image/png'));
function ocrToChars(res){
  let s='';const cb=[];const lines=res.lines.slice().sort((a,b)=>Math.abs(a.b[1]-b.b[1])<a.b[3]*.5?a.b[0]-b.b[0]:a.b[1]-b.b[1]);
  lines.forEach((L,li)=>{if(s){s+='\n';cb.push(null)}const t=L.t,W=L.w.length?L.w:[[0,t.length,...L.b]];
    for(let k=0;k<t.length;k++){const ch=t[k];s+=ch;if(!ch.trim()){cb.push(null);continue}
      const w=W.find(w=>k>=w[0]&&k<w[1]);if(!w){cb.push([L.b[0]+L.b[2]*k/t.length,L.b[1],L.b[2]/t.length,L.b[3],'o'+li]);continue}
      const n=w[1]-w[0],f=(k-w[0])/n;cb.push([w[2]+w[4]*f,w[3],w[4]/n,w[5],'o'+li])}});
  return{chars:s,cb};
}
let ocrChain=Promise.resolve();
function queueOcr(d){ocrChain=ocrChain.then(()=>ocrDoc(d)).catch(e=>macLog(`Texterkennung: ${e.message}`))}
async function selfTest(){
  S.diag='Selbsttest läuft …';renderMac();const r=[];
  try{const c=document.createElement('canvas');c.width=1400;c.height=360;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,1400,360);x.fillStyle='#000';x.font='44px Helvetica';
    x.fillText('Sehr geehrte Frau Petra Müller,',40,90);x.fillText('Ihre Kundennummer 4471-208-93.',40,170);x.fillText('Thomas Krüger, Stadtwerke Köln GmbH',40,250);
    const o=await DK.tools.ocr(await pngBytes(c));r.push(`Texterkennung: ${o.lines.length} von 3 Zeilen`)}
  catch(e){r.push('Texterkennung: Fehler – '+e.message)}
  if(NER_OK())try{const o=await DK.tools.ner('Sehr geehrte Frau Petra Müller, Thomas Krüger von der Stadtwerke Köln GmbH hat angerufen.');r.push(`Namenserkennung: ${o.ents.length} Treffer`)}
  catch(e){r.push('Namenserkennung: Fehler – '+e.message)}
  S.diag=r.join(' · ');renderMac();
}
async function ocrDoc(d){
  const todo=d.pages.filter(p=>p.scan&&!p.ocr);if(!todo.length||!S.docs.includes(d))return;
  for(const[i,p]of todo.entries()){
    if(todo.length>1)toast(`${d.name}: Texterkennung ${i+1} von ${todo.length} …`,10000);
    const c=document.createElement('canvas');await p.draw(c,Math.min(Math.max(p.hiW,1600),3000));
    const png=await pngBytes(c);c.width=0;
    const r=await DK.tools.ocr(png);const{chars,cb}=ocrToChars(r);p.chars=chars;p.cb=cb;p._li=null;p.ner=null;p.ocr=true;p.scan=!chars.trim();
  }
  await applyAll([d]);renderTerms();renderSide();if(S.docs[S.cur]===d){refreshLabels();redrawBoxes()}
  const n=todo.filter(p=>p.ocr&&!p.scan).length;toast(`${d.name}: Text auf ${n} ${n===1?'Seite':'Seiten'} erkannt${S.terms.length?' und Suchbegriffe angewendet':''}`,3500);
}
async function ensureNer(docs){
  if(!NER_OK())throw new Error('nur in der Mac-App mit Texterkennung');
  const todo=allPages(docs).filter(p=>p.chars&&p.chars.trim()&&!p.ner);
  for(const[i,p]of todo.entries()){
    if(todo.length>2)toast(`Namenserkennung: Seite ${i+1} von ${todo.length} …`,8000);
    p.ner=(await DK.tools.ner(p.chars)).ents;
  }
}
let MAC_ERR='';
function renderMac(){
  const el=$('#mac');
  if(macState==='on')el.innerHTML=`<div class="mac"><strong><span class="dot"></span>${SYS()}-Texterkennung aktiv</strong><p>Scans und Fotos${OS==='darwin'?' (auch HEIC)':''} werden offline auf diesem ${OS==='win32'?'PC':'Mac'} gelesen.</p>${S.lastErr?`<p style="color:var(--bad)">Letzter Fehler: ${esc(S.lastErr)}</p>`:''}${S.diag?`<p>${esc(S.diag)}</p>`:''}<button class="sbtn" id="mactest">Selbsttest</button></div>`;
  else if(macState==='prompt')el.innerHTML=`<div class="mac"><strong>Texterkennung mit ${OS==='win32'?'Windows':'dem Mac'}</strong><p>${OS==='win32'?'Liest Scans und Fotos mit der eingebauten Texterkennung von Windows, offline.':'Liest Scans und Fotos und erkennt Namen – mit Apples eingebauter Erkennung, offline.'}</p><button class="sbtn acc" id="macon">Einschalten …</button></div>`;
  else if(macState==='denied')el.innerHTML=`<div class="mac"><strong>Texterkennung ausgeschaltet</strong><p>Der Vollzugriff wurde abgelehnt.</p><button class="sbtn" id="macman">Berechtigungen …</button></div>`;
  else if(macState==='error')el.innerHTML=`<div class="mac"><strong>Texterkennung nicht verfügbar</strong><p>${esc(MAC_ERR)}</p></div>`;
  else if(macState==='install')el.innerHTML=`<div class="mac"><strong>Als Mac-App nutzen</strong><p>Eigenes Fenster, Tastenkürzel und Texterkennung für Scans.</p><button class="sbtn acc" id="inst">Als App installieren …</button></div>`;
  else if(macState==='installed')el.innerHTML=`<div class="mac"><strong><span class="dot"></span>Mac-App ist installiert</strong><p>Öffne „Schwärzen“ über das Dock oder hier.</p>${DK&&DK.install&&DK.install.open?'<button class="sbtn acc" id="iopen">App öffnen</button>':''}</div>`;
  else if(macState==='nodesk')el.innerHTML=`<div class="mac"><strong>Installation hier nicht möglich</strong><p>${esc(MAC_ERR)}</p></div>`;
  else el.innerHTML='';
}
$('#mac').addEventListener('click',async e=>{
  if(e.target.id==='macon'){try{await DK.permissions.request(['full-access'])}catch(err){}checkMac()}
  if(e.target.id==='macman'){try{await DK.permissions.manage()}catch(err){}checkMac()}
  if(e.target.id==='mactest'){selfTest();return}
  if(e.target.id==='iopen'){try{await DK.install.open()}catch(err){}}
  if(e.target.id==='inst'){try{const r=await DK.install.request();if(r==='installed'){macState='none';renderMac()}}catch(err){}}
});
async function checkMac(){
  let st='unavailable';try{st=await DK.permissions.state('full-access')}catch(e){}
  if(st==='granted'){try{await initMac();macState='on'}catch(e){macState='error';MAC_ERR=e.message||'Unbekannter Fehler'}}
  else macState=st==='prompt'?'prompt':st==='denied'?'denied':'none';
  renderMac();
  if(MAC){for(const d of S.docs)if(!d.sample)queueOcr(d);refreshLabels()}
}
async function initMac(){
  if(MAC)return;
  if(!DK||!DK.tools)throw new Error('Systemwerkzeuge nicht verfügbar');
  MAC={};
}
function menu(){return[
  {label:'Ablage',submenu:[{label:'Öffnen …',accelerator:'CmdOrCtrl+O',click:()=>act('open')},{type:'separator'},{label:'Speichern …',accelerator:'CmdOrCtrl+S',click:()=>act('save')},{label:'Alle speichern',accelerator:'Alt+CmdOrCtrl+S',click:()=>act('saveall')}]},
  {label:'Bearbeiten',submenu:[{label:'Widerrufen',accelerator:'CmdOrCtrl+Z',click:()=>act('undo')},{label:'Wiederholen',accelerator:'Shift+CmdOrCtrl+Z',click:()=>act('redo')},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'},{type:'separator'},{label:'Suchen …',accelerator:'CmdOrCtrl+F',click:()=>act('find')}]},
  {label:'Darstellung',submenu:[{label:'Vergrößern',accelerator:'CmdOrCtrl+Plus',click:()=>act('zin')},{label:'Verkleinern',accelerator:'CmdOrCtrl+-',click:()=>act('zout')},{label:'Originalgröße',accelerator:'CmdOrCtrl+0',click:()=>act('z0')},{type:'separator'},{label:'Balken durchsichtig prüfen',accelerator:'CmdOrCtrl+J',click:()=>act('see')}]}
]}
function icon(){
  const c=document.createElement('canvas');c.width=c.height=256;const x=c.getContext('2d');
  const g=x.createLinearGradient(0,0,0,256);g.addColorStop(0,'#ffffff');g.addColorStop(1,'#dfe4ec');
  x.fillStyle=g;x.beginPath();x.roundRect(12,12,232,232,56);x.fill();x.strokeStyle='rgba(0,0,0,.12)';x.lineWidth=2;x.stroke();
  x.shadowColor='rgba(0,0,0,.22)';x.shadowBlur=14;x.shadowOffsetY=5;x.fillStyle='#fff';x.beginPath();x.roundRect(66,40,124,168,10);x.fill();x.shadowColor='transparent';
  x.fillStyle='#c9ced6';for(const[y,w]of[[66,80],[158,88],[182,64]])x.fillRect(84,y,w,8);
  x.fillStyle='#111';x.beginPath();x.roundRect(80,88,96,20,3);x.fill();x.beginPath();x.roundRect(80,116,62,20,3);x.fill();
  x.fillStyle='#007aff';x.beginPath();x.roundRect(148,116,28,20,3);x.fill();
  return c.toDataURL('image/png');
}

/* ---------- start ---------- */
const APPV='12';
$('#ver').textContent=`App-Version ${APPV}`;
$('#logo').src=icon();
S.docs.push(makeSample());S.cur=0;renderAll(true);renderMac();
if(!window.pdfjsLib||!window.jspdf)toast('PDF-Bausteine konnten nicht geladen werden. Bitte neu laden.',6000);
(async()=>{
  const c=window.claude;if(!c?.use){macState='nodesk';MAC_ERR='Diese Seite läuft nicht in Claude. Öffne den Link in der Claude-Desktop-App für den Mac.';renderMac();return}
  c.use('downloads').then(d=>{S.dl=d}).catch(()=>{});
  let dk=null;try{dk=await c.use('desktop')}catch(e){}
  if(dk?.window){
    DK=dk;try{OS=await dk.os.platform()}catch(e){}
    if(OS==='darwin'){document.documentElement.classList.add('app');dk.window.setOptions({titleBarStyle:'hiddenInset',trafficLightPosition:{x:20,y:20},dragHeight:12,vibrancy:'sidebar',visualEffectState:'followWindow',minWidth:760,minHeight:540}).catch(()=>{})}
    dk.app.dock.setIcon(icon()).catch(()=>{});
    dk.Menu.setApplicationMenu(menu()).catch(()=>{});
    if(OS==='darwin'||OS==='win32')checkMac();
  }else if(dk?.install){
    let st='unavailable';try{st=await dk.install.state()}catch(e){}
    DK=dk;
    if(st==='available')macState='install';
    else if(st==='installed')macState='installed';
    else{macState='nodesk';MAC_ERR=/Macintosh|Mac OS/.test(navigator.userAgent)&&!/Electron|Claude/i.test(navigator.userAgent)?'Du bist im Browser. Installieren geht nur in der Claude-Desktop-App: dort diesen Chat öffnen und die App anklicken.':'Hier nicht verfügbar. Öffne die App in der Claude-Desktop-App im Chat-Fenster (nicht als eigenes Fenster) und aktualisiere Claude auf die neueste Version.'}
    renderMac();
  }else{macState='nodesk';MAC_ERR='Mac-Apps sind für dein Konto hier nicht freigeschaltet oder Claude ist veraltet. Bitte die Claude-Desktop-App aktualisieren und angemeldet sein.';renderMac()}
})();
}
