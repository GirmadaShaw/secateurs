/**
 * render.ts — draws the drift tree as a self-contained HTML page and a short chat summary.
 *
 * What: one static HTML file (no server, no external assets): the session is a straight
 *       line with one dot per prompt. Where context drifted, a branch peels off from the
 *       last on-goal dot; a branch that drifts again grows its own sub-branch one lane
 *       lower. Clicking a dot shows the prompt and the exact `snip` command to prune that
 *       prompt (p7), its branch (b2) or the whole detour. Light, dark and auto themes.
 * Why static HTML: a local web server is an attack surface (DNS rebinding, CSRF —
 *       both have hit Claude Code tooling before). A file:// page with no network
 *       access has none of that.
 *
 * SECURITY — transcript text is untrusted (it can contain web pages, tool output,
 * or a deliberate injection like `</script><script>…`). Defences, in depth:
 *   1. Data is embedded as JSON inside <script type="application/json">, with every
 *      `<`, `>`, `&`, U+2028 and U+2029 escaped, so it cannot close the tag.
 *   2. The page script inserts all text with `textContent` — never innerHTML.
 *   3. A strict CSP allows only the exact inline script/style (by sha256 hash) and
 *      forbids every network request, image, form, frame and base-URI change. Even if
 *      1 and 2 failed, injected markup could neither run nor phone home.
 */
import { createHash } from "node:crypto";
import type { DriftTree } from "./tree.ts";

/**
 * Serialise data for embedding in HTML.
 * SECURITY: escapes characters that could terminate the <script> element or break
 * JavaScript string parsing.
 */
export function safeJson(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

const sha = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;

const STYLE = `
/* VOICE work: a technical map, quiet and exact
   IDEA a branch graph: one straight trunk, detours peeling off it and off each other
   PICTURE the graph, full width under the title; nothing else competes with it
   COLOUR plain white or near-black ground, neutral ink trunk; orange, blue, aqua for branch depth 1, 2, 3 (dataviz palette, CVD-validated both modes)
   TYPE system UI (the page's CSP forbids web fonts), four sizes
   LAYOUT title and one-line finding left, theme switch right; graph band; selected prompt; list view folded */
:root{color-scheme:light dark;--bg:light-dark(#ffffff,#191919);--ink:light-dark(#191919,#efefef);--mute:light-dark(#666666,#9c9c9c);--line:light-dark(#e6e6e6,#303030);--panel:light-dark(#f7f7f7,#202020);--trunk:light-dark(#3d3d3d,#cfcfcf);--d1:light-dark(#f47230,#e76624);--d2:light-dark(#257de0,#338ced);--d3:light-dark(#00b894,#00a888);--focus:light-dark(#257de0,#338ced)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-x:clip}
main{max-width:1240px;margin:0 auto;padding:28px max(16px,4vw) 56px}
header{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:flex-start;justify-content:space-between;margin-bottom:18px}
h1{font-size:clamp(24px,3vw,32px);line-height:1.1;letter-spacing:-.02em;margin:0 0 6px}
.find{margin:0;font-size:16px}.find b{font-weight:650}
.goal{margin:4px 0 0;color:var(--mute);font-size:14px;max-width:70ch;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.theme{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden;flex:none}
.theme button{font:inherit;font-size:13px;background:none;color:var(--mute);border:0;padding:6px 12px;min-height:32px;cursor:pointer}
.theme button[aria-pressed=true]{background:var(--panel);color:var(--ink);font-weight:600}
.theme button:focus-visible,.copy:focus-visible,summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.graph{position:relative;overflow-x:auto;border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:6px 0}
svg{display:block}
svg text{paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.trunk{stroke:var(--trunk);stroke-width:3;fill:none;stroke-linecap:round}
.ln{fill:none;stroke-width:2.5;stroke-linecap:round}
.c1{stroke:var(--d1)}.c2{stroke:var(--d2)}.c3{stroke:var(--d3)}
.f1{fill:var(--d1)}.f2{fill:var(--d2)}.f3{fill:var(--d3)}.ft{fill:var(--trunk)}
.dot{cursor:pointer;outline:none}
.dot .hit{fill:transparent}
.dot .ring{fill:none;stroke:transparent;stroke-width:2}
.dot:hover .ring{stroke:var(--mute)}
.dot:focus-visible .ring,.dot.sel .ring{stroke:var(--focus)}
.dot .core{stroke:var(--bg);stroke-width:2}
.num{fill:var(--mute);font-size:12px;text-anchor:middle;pointer-events:none}
.bl{fill:var(--ink);font-size:13px;font-weight:600;pointer-events:none}
.bl tspan{font-weight:400;fill:var(--mute)}
.cm{stroke:var(--mute);stroke-dasharray:2 4;stroke-width:1}
.ct{fill:var(--mute);font-size:12px;pointer-events:none}
.tip{position:absolute;pointer-events:none;background:var(--ink);color:var(--bg);font-size:13px;line-height:1.4;padding:6px 9px;border-radius:6px;max-width:300px;opacity:0;transform:translate(-50%,-100%);white-space:normal}
.tip.on{opacity:1}
.sel-panel{margin-top:20px;display:grid;gap:10px}
.sel-head{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline}
.sel-head h2{font-size:18px;margin:0}
.where{font-size:14px;color:var(--mute)}
.key{display:inline-block;width:14px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px}
.prompt{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--panel);border-radius:8px;padding:12px 14px;max-height:240px;overflow:auto;font-size:15px}
.cmds{display:grid;gap:6px}
.cmd{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;font-size:14px}
.cmd span{color:var(--mute);min-width:150px}
.cmd code{font:13.5px ui-monospace,SFMono-Regular,Consolas,monospace;background:var(--panel);border:1px solid var(--line);padding:4px 8px;border-radius:6px;user-select:all}
.copy{font:inherit;font-size:13px;background:none;color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:4px 12px;min-height:32px;cursor:pointer}
.copy:hover{border-color:var(--mute)}
.note{color:var(--mute);font-size:13px;margin:0}
details{margin-top:28px;border-top:1px solid var(--line);padding-top:12px}
summary{cursor:pointer;font-size:14px;color:var(--mute)}
.list{overflow-x:auto;margin-top:10px}
table{border-collapse:collapse;width:100%;font-size:14px}
th{text-align:left;color:var(--mute);font-weight:500;padding:6px 8px;border-bottom:1px solid var(--line)}
td{padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
td.n{white-space:nowrap;color:var(--mute)}
tr.pick{cursor:pointer}tr.pick:hover td{background:var(--panel)}
footer{margin-top:24px;color:var(--mute);font-size:13px}
@media(max-width:600px){.cmd span{min-width:0;width:100%}table{font-size:13px}}
`;

/**
 * Page logic. Plain DOM APIs only; every string goes through textContent, SVG is built
 * with createElementNS + setAttribute on fixed attribute names.
 * SECURITY: no innerHTML / insertAdjacentHTML / eval anywhere in this script.
 */
const SCRIPT = `
(function(){
var d=JSON.parse(document.getElementById('data').textContent);
var NS='http://www.w3.org/2000/svg';
/* el/sv build HTML and SVG nodes; text always goes through textContent (never markup) */
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=String(text);return e;}
function sv(tag,attrs,cls){var e=document.createElementNS(NS,tag);for(var a in attrs)e.setAttribute(a,String(attrs[a]));if(cls)e.setAttribute('class',cls);return e;}
/* 1234 -> 1.2k */
function k(n){return n>=1000?(n/1000).toFixed(n>=10000?0:1)+'k':String(n);}
function cut(s,n){s=String(s).replace(/\\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'\\u2026':s;}
var root=document.getElementById('app'),docEl=document.documentElement;

/* theme: Auto follows the OS; Light/Dark pin it */
var saved=null;try{saved=localStorage.getItem('secateurs-theme');}catch(e){}
function setTheme(m){if(m==='auto')delete docEl.dataset.theme;else docEl.dataset.theme=m;try{localStorage.setItem('secateurs-theme',m);}catch(e){}
  [].forEach.call(document.querySelectorAll('.theme button'),function(b){b.setAttribute('aria-pressed',String(b.dataset.m===m));});}

/* header: title, one-line finding, goal, theme switch */
var turns=d.turns,N=turns.length,byId={};d.branches.forEach(function(b){byId[b.id]=b;});
var top=d.branches.filter(function(b){return !b.parent;});

var hd=el('header');var hl=el('div');
hl.appendChild(el('h1',null,d.title||'Session map'));
var f=el('p','find');
if(d.branches.length){var bb=el('b',null,top.length+(top.length===1?' detour':' detours')+(d.branches.length>top.length?' ('+(d.branches.length-top.length)+' nested)':''));f.appendChild(bb);
  f.appendChild(document.createTextNode(' \\u00b7 '+Math.round(d.totals.driftShare*100)+'% of context ('+k(d.totals.driftTokens)+' of '+k(d.totals.contextTokens)+' tokens) \\u00b7 '+N+' prompts'));}
else f.appendChild(document.createTextNode('No drift \\u00b7 '+N+' prompts stayed on the goal'));
hl.appendChild(f);hl.appendChild(el('p','goal','Goal: '+d.goal));hd.appendChild(hl);
var tg=el('div','theme');tg.setAttribute('role','group');tg.setAttribute('aria-label','Colour theme');
[['auto','Auto'],['light','Light'],['dark','Dark']].forEach(function(x){var b=el('button',null,x[1]);b.type='button';b.dataset.m=x[0];b.addEventListener('click',function(){setTheme(x[0]);});tg.appendChild(b);});
hd.appendChild(tg);root.appendChild(hd);
setTheme(saved==='light'||saved==='dark'?saved:'auto');

var wrap=el('div','graph');root.appendChild(wrap);
var tip=el('div','tip');tip.setAttribute('aria-hidden','true');wrap.appendChild(tip);
var panel=el('section','sel-panel');panel.setAttribute('aria-live','polite');root.appendChild(panel);

/* layout: trunk at TY, one lane per branch depth below it. GAP is recomputed in draw() to fill the width */
var depthOf={};turns.forEach(function(t){depthOf[t.n]=t.branch?byId[t.branch].depth:0;});
var maxD=0;d.branches.forEach(function(b){if(b.depth>maxD)maxD=b.depth;});
var MINGAP=N>60?40:52,GAP=MINGAP,PAD=40,TY=46,LANE=72;
var H=TY+maxD*LANE+(maxD?44:34);
var dots={},sel=0,svg,Xs;
function X(n){return PAD+(n-1)*GAP;}
function Y(depth){return TY+depth*LANE;}
function cls(depth){return depth===0?'t':String(Math.min(depth,3));}
function where(t){var b=t.branch?byId[t.branch]:null;return b?(b.parent?'branch '+b.id+', off '+b.parent:'branch '+b.id):'on the goal';}

/* draw (or redraw on resize) the whole graph. Order matters: lines, then dots, then labels on top */
function draw(){
  if(svg)wrap.removeChild(svg);
  /* spread the dots over the available width (up to 120px apart); scroll sideways only when they can't fit */
  GAP=N>1?Math.max(MINGAP,Math.min(120,(wrap.clientWidth-PAD*2)/(N-1))):MINGAP;
  var W=Math.max(wrap.clientWidth,PAD*2+(N-1)*GAP);
  svg=sv('svg',{width:W,height:H,viewBox:'0 0 '+W+' '+H,role:'group','aria-label':'Session graph. One dot per prompt; branches are detours from the goal.'});
  d.compactions.forEach(function(c){var x=X(c.beforeTurn)-GAP/2;svg.appendChild(sv('line',{x1:x,y1:6,x2:x,y2:H-6},'cm'));var t=sv('text',{x:x+5,y:H-8},'ct');t.textContent='compacted';svg.appendChild(t);});
  if(N>1)svg.appendChild(sv('line',{x1:X(1),y1:TY,x2:X(N),y2:TY},'trunk'));
  /* each branch: a curve from its fork dot on the parent lane down to its first prompt, then straight to its last own prompt */
  d.branches.forEach(function(b){
    var c='ln c'+Math.min(b.depth,3),fy=Y(b.parent?byId[b.parent].depth:0),y=Y(b.depth),x0=X(b.forkFrom),x1=X(b.start),xl=X(b.own[b.own.length-1]);
    svg.appendChild(sv('path',{d:'M'+x0+' '+fy+' C'+(x0+GAP*0.6)+' '+fy+' '+(x1-GAP*0.6)+' '+y+' '+x1+' '+y+(xl>x1?' L'+xl+' '+y:'')},c));
  });
  /* dots: a large invisible hit circle (easy to click), a focus ring, and the visible dot. Long sessions number every 5th dot */
  var every=N>40?5:1;
  turns.forEach(function(t){
    var dep=depthOf[t.n],x=X(t.n),y=Y(dep),b=t.branch?byId[t.branch]:null;
    var g=sv('g',{tabindex:0,role:'button','aria-label':'Prompt '+t.n+', '+where(t)+': '+cut(t.prompt,80)},'dot');
    g.appendChild(sv('circle',{cx:x,cy:y,r:Math.min(16,GAP/2-2)},'hit'));
    g.appendChild(sv('circle',{cx:x,cy:y,r:11},'ring'));
    g.appendChild(sv('circle',{cx:x,cy:y,r:6.5},'core f'+cls(dep)));
    g.addEventListener('click',function(){select(t.n);});
    g.addEventListener('keydown',function(e){
      if(e.key==='Enter'||e.key===' '){e.preventDefault();select(t.n);}
      else if(e.key==='ArrowRight'&&t.n<N){e.preventDefault();select(t.n+1,true);}
      else if(e.key==='ArrowLeft'&&t.n>1){e.preventDefault();select(t.n-1,true);}
    });
    g.addEventListener('pointerenter',function(){showTip(t,x,y);});g.addEventListener('pointerleave',hideTip);
    g.addEventListener('focus',function(){showTip(t,x,y);});g.addEventListener('blur',hideTip);
    svg.appendChild(g);dots[t.n]=g;
    if(t.n===1||t.n===N||t.n%every===0||b&&b.start===t.n){var lab=sv('text',{x:x,y:dep?y+24:y-16},'num');lab.textContent=String(t.n);svg.appendChild(lab);}
  });
  /* branch titles: id + a few words, clipped before the next title on the same lane */
  d.branches.forEach(function(b){
    var y=Y(b.depth),x=X(b.start)+14;
    var next=d.branches.filter(function(o){return o.depth===b.depth&&o.start>b.start;})[0];
    var room=(next?X(next.start)-14:W-8)-x;
    if(room<40)return;
    var t=sv('text',{x:x,y:y-12},'bl');t.textContent=b.id;
    var chars=Math.floor((room-(b.id.length*8+8))/7);
    if(chars>6){var ts=sv('tspan',{dx:6});ts.textContent=cut(b.triggerPrompt,chars);t.appendChild(ts);}
    svg.appendChild(t);
  });
  wrap.appendChild(svg);
  if(sel&&dots[sel])dots[sel].classList.add('sel');
}
/* tooltip: kept inside the visible part of the scroll area */
function showTip(t,x,y){tip.textContent='#'+t.n+' \\u00b7 '+where(t)+' \\u2014 '+cut(t.prompt,110);tip.style.left=Math.max(150,Math.min(x-wrap.scrollLeft,wrap.clientWidth-150))+'px';tip.style.top=(y-14)+'px';tip.classList.add('on');}
function hideTip(){tip.classList.remove('on');}

/* copy button: Clipboard API where allowed; on file:// pages it can be refused, so fall back to selecting the text */
function copyBtn(text){
  var b=el('button','copy','Copy');b.type='button';b.setAttribute('aria-label','Copy '+text);
  b.addEventListener('click',function(){
    function ok(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy';},1400);}
    function fb(){var c=b.previousSibling,r=document.createRange();r.selectNodeContents(c);var s=window.getSelection();s.removeAllRanges();s.addRange(r);try{document.execCommand('copy');ok();}catch(e){b.textContent='Press Ctrl+C';}}
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(ok,fb);else fb();
  });
  return b;
}
function cmdRow(label,cmd){var r=el('div','cmd');r.appendChild(el('span',null,label));r.appendChild(el('code',null,cmd));r.appendChild(copyBtn(cmd));return r;}

/* show one prompt: where it sits, its full text, and the snip commands that apply (branch, whole detour, this prompt) */
function select(n,focus){
  if(dots[sel])dots[sel].classList.remove('sel');
  sel=n;var g=dots[n];g.classList.add('sel');if(focus)g.focus();
  var cx=X(n);if(cx<wrap.scrollLeft+40||cx>wrap.scrollLeft+wrap.clientWidth-40)wrap.scrollLeft=cx-wrap.clientWidth/2;
  var t=turns[n-1],b=t.branch?byId[t.branch]:null;
  while(panel.firstChild)panel.removeChild(panel.firstChild);
  var h=el('div','sel-head');h.appendChild(el('h2',null,'Prompt #'+n));
  var w=el('span','where');var key=el('span','key');key.style.background='var(--'+(b?'d'+Math.min(b.depth,3):'trunk')+')';w.appendChild(key);
  w.appendChild(document.createTextNode((b?where(t):'On the goal')+' \\u00b7 '+k(t.contextTokens)+' tokens'));h.appendChild(w);panel.appendChild(h);
  panel.appendChild(el('p','prompt',t.prompt.length>4000?t.prompt.slice(0,4000)+'\\u2026':t.prompt));
  var c=el('div','cmds');
  if(n===1)c.appendChild(el('p','note','This prompt sets the goal, so it stays. To start over, use /clear.'));
  else{
    if(b){c.appendChild(cmdRow('Prune branch '+b.id+' (#'+b.start+(b.end>b.start?'\\u2013'+b.end:'')+')','/secateurs:snip '+b.id));
      var tb=d.branches.filter(function(x){return !x.parent&&x.start<=b.start&&x.end>=b.end;})[0];
      if(tb&&tb.id!==b.id)c.appendChild(cmdRow('Prune the whole detour '+tb.id,'/secateurs:snip '+tb.id));}
    c.appendChild(cmdRow('Prune only this prompt','/secateurs:snip p'+n));
    c.appendChild(el('p','note','Paste into Claude Code; it tells you the one next step. Files changed by a pruned prompt are not undone.'));
  }
  panel.appendChild(c);
}

/* list view: every prompt as a row, for screen readers and long sessions */
var det=el('details');det.appendChild(el('summary',null,'All '+N+' prompts as a list'));
var lw=el('div','list'),tb=el('table'),th=el('thead'),hr=el('tr');
['#','Where','Prompt'].forEach(function(x){hr.appendChild(el('th',null,x));});th.appendChild(hr);tb.appendChild(th);
var body=el('tbody');
turns.forEach(function(t){var r=el('tr','pick');r.appendChild(el('td','n','p'+t.n));r.appendChild(el('td','n',t.branch||'goal'));r.appendChild(el('td',null,cut(t.prompt,140)));
  r.tabIndex=0;r.addEventListener('click',function(){select(t.n,true);});r.addEventListener('keydown',function(e){if(e.key==='Enter')select(t.n,true);});body.appendChild(r);});
tb.appendChild(body);lw.appendChild(tb);det.appendChild(lw);root.appendChild(det);
root.appendChild(el('footer',null,'Detector: '+d.detector+' \\u00b7 '+d.generatedAt.slice(0,16).replace('T',' ')+' UTC \\u00b7 Secateurs never edits your transcripts.'));

draw();
/* redraw only when the width really changes: a redraw can toggle the scrollbar, which would otherwise re-trigger the observer forever */
var lastW=wrap.clientWidth;var ro=new ResizeObserver(function(){if(wrap.clientWidth!==lastW){lastW=wrap.clientWidth;draw();}});ro.observe(wrap);
select(d.branches.length?d.branches[0].start:N);
})();
`;

/** Render the full HTML page. */
export function renderHtml(tree: DriftTree): string {
  const csp = [
    "default-src 'none'",
    `script-src ${sha(SCRIPT)}`,
    `style-src ${sha(STYLE)}`,
    "img-src 'none'",
    "connect-src 'none'",
    "font-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Secateurs · drift map</title>
<style>${STYLE}</style></head>
<body><main id="app"></main>
<script type="application/json" id="data">${safeJson(tree)}</script>
<script>${SCRIPT}</script>
</body></html>`;
}

/**
 * Short text summary for the chat (branches indented by depth), so the result is visible without a browser.
 * Why short: this text lands in Claude's context too; it must stay small.
 */
export function renderText(tree: DriftTree): string {
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const lines = [
    `🌳 ${tree.title ?? "Session"} — ${tree.totals.turns} prompts, ${tree.branches.length} drift branch(es), ${Math.round(tree.totals.driftShare * 100)}% of context is drift (${k(tree.totals.driftTokens)} tokens; ~${k(tree.totals.rereadTokens)} re-read so far). Detector: ${tree.detector}.`,
  ];
  if (!tree.branches.length) lines.push("│ No drift found — this session stayed on its goal.");
  for (const b of tree.branches) {
    const span = b.end > b.start ? `#${b.start}–#${b.end}` : `#${b.start}`;
    const pad = "│    ".repeat(Math.max(0, b.depth - 1));
    const from = b.parent ? `drifted off ${b.parent} after #${b.forkFrom}` : `after #${b.forkFrom}`;
    lines.push(`${pad}├─✂ ${b.id} ${span} (${from}): "${b.label}"`);
    const own = b.own.slice(0, 8).map((n) => `p${n}`).join(" ") + (b.own.length > 8 ? " …" : "");
    lines.push(`${pad}│    ${k(b.contextTokens)} tokens · prune all: /secateurs:snip ${b.id} · one prompt: ${own}`);
  }
  return lines.join("\n");
}
