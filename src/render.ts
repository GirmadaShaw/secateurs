/**
 * render.ts — draws the drift tree as a self-contained HTML page and as chat text.
 *
 * What: one static HTML file (no server, no external assets): the session is a straight
 *       line with one dot per prompt. Where context drifted, a branch peels off from the
 *       last on-goal dot and carries the drifted prompts. Clicking a dot shows the prompt
 *       and the exact `snip` command to prune that prompt (p7) or its whole branch (b2).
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
:root{--bg:#fbfaf7;--fg:#22251f;--mute:#6b6f66;--trunk:#5b7b3a;--branch:#c2662d;--card:#fff;--line:#e4e1d8;--sel:#2f5fd0}
@media (prefers-color-scheme:dark){:root{--bg:#161814;--fg:#e8e9e3;--mute:#9a9e93;--trunk:#8fbf5f;--branch:#ef9a5c;--card:#1f221c;--line:#2e322a;--sel:#7ea6ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 20px 80px}
h1{font-size:22px;margin:0 0 4px}.sub{color:var(--mute);margin:0 0 20px;overflow-wrap:anywhere}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:0 0 22px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.stat b{display:block;font-size:20px}.stat span{color:var(--mute);font-size:13px}
.legend{display:flex;flex-wrap:wrap;gap:16px;color:var(--mute);font-size:13px;margin:0 0 8px}
.legend i{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:6px;vertical-align:-1px}
.lg-t{background:var(--trunk)}.lg-b{background:var(--branch)}.lg-f{border:3px solid var(--branch);background:var(--bg)}
.mapwrap{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow-x:auto;padding:4px 0}
svg{display:block}
.trunk{stroke:var(--trunk);stroke-width:4;stroke-linecap:round;fill:none}
.twig{stroke:var(--branch);stroke-width:3;fill:none;stroke-linecap:round}
.dot{cursor:pointer;outline:none}
.dot circle{stroke-width:3}
.dot.t circle{fill:var(--trunk);stroke:var(--trunk)}
.dot.b circle{fill:var(--branch);stroke:var(--branch)}
.dot.f circle{fill:var(--bg);stroke:var(--branch);stroke-width:4}
.dot .halo{fill:none;stroke:transparent;stroke-width:3}
.dot:hover .halo,.dot:focus .halo{stroke:var(--mute)}
.dot.sel .halo{stroke:var(--sel)}
.num{fill:var(--mute);font-size:11px;text-anchor:middle;pointer-events:none}
.blabel{fill:var(--branch);font-size:12px;font-weight:600;pointer-events:none}
.cmark{stroke:var(--mute);stroke-dasharray:3 4;stroke-width:1.5}
.ctext{fill:var(--mute);font-size:11px;pointer-events:none}
.hint{color:var(--mute);font-size:13px;margin:8px 2px 18px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:0 0 22px}
.panel h2{font-size:17px;margin:0 0 6px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.chip{font-size:12px;font-weight:600;border-radius:999px;padding:2px 10px;border:1px solid var(--line)}
.chip.ok{color:var(--trunk);border-color:var(--trunk)}.chip.dr{color:var(--branch);border-color:var(--branch)}
.prompt{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px 12px;max-height:260px;overflow:auto;margin:8px 0}
.meta{color:var(--mute);font-size:13px}
.prune{margin-top:12px;display:grid;gap:8px}
.cmd{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.cmd span{min-width:190px;font-size:14px}
.cmd code{background:var(--line);padding:4px 10px;border-radius:6px;font-size:13.5px;user-select:all}
.cmd button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:6px;padding:3px 10px;cursor:pointer}
.cmd button:hover{border-color:var(--sel)}
h3.sec{font-size:15px;margin:0 0 8px}
.cards{display:grid;gap:10px}
.card{background:var(--card);border:1px solid var(--line);border-left:5px solid var(--branch);border-radius:8px;padding:10px 12px;cursor:pointer}
.card:hover,.card:focus{border-color:var(--sel);outline:none}
.card b{color:var(--branch)}
footer{color:var(--mute);font-size:12.5px;margin-top:28px}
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
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=String(text);return e;}
function sv(tag,attrs,cls){var e=document.createElementNS(NS,tag);for(var a in attrs)e.setAttribute(a,String(attrs[a]));if(cls)e.setAttribute('class',cls);return e;}
function k(n){return n>=1000?(n/1000).toFixed(n>=10000?0:1)+'k':String(n);}
var root=document.getElementById('app');
root.appendChild(el('h1',null,d.title||'Untitled session'));
root.appendChild(el('p','sub','Goal: '+d.goal));
var st=el('div','stats');
[[d.totals.turns,'prompts'],[d.branches.length,'drift branches'],[k(d.totals.driftTokens)+' / '+k(d.totals.contextTokens),'tokens in drift / total'],[Math.round(d.totals.driftShare*100)+'%','of context is drift'],[k(d.totals.rereadTokens),'drift tokens re-read so far']]
.forEach(function(s){var c=el('div','stat');c.appendChild(el('b',null,s[0]));c.appendChild(el('span',null,s[1]));st.appendChild(c);});
root.appendChild(st);

var lg=el('div','legend');
[['lg-t','on the goal (trunk)'],['lg-f','context drifted from here'],['lg-b','drifted prompt (branch)']].forEach(function(x){var s=el('span');s.appendChild(el('i',x[0]));s.appendChild(document.createTextNode(x[1]));lg.appendChild(s);});
root.appendChild(lg);

var byId={};d.branches.forEach(function(b){byId[b.id]=b;});
var forkAt={};d.branches.forEach(function(b){if(b.start>1)forkAt[b.start-1]=b;});
var turns=d.turns,N=turns.length;
var GAP=64,X0=48,TY=64,BY=150,H=200;
function X(n){return X0+(n-1)*GAP;}
var W=X0*2+Math.max(0,N-1)*GAP;
var svg=sv('svg',{width:W,height:H,viewBox:'0 0 '+W+' '+H,role:'img','aria-label':'Session map: one dot per prompt'});

d.compactions.forEach(function(c){var x=X(c.beforeTurn)-GAP/2;svg.appendChild(sv('line',{x1:x,y1:12,x2:x,y2:H-12},'cmark'));var t=sv('text',{x:x+4,y:20},'ctext');t.textContent='compacted';svg.appendChild(t);});
if(N>1)svg.appendChild(sv('line',{x1:X(1),y1:TY,x2:X(N),y2:TY},'trunk'));
d.branches.forEach(function(b){
  var from=Math.max(1,b.start-1),x0=X(from),x1=X(b.start),x2=X(b.end);
  svg.appendChild(sv('path',{d:'M'+x0+' '+TY+' C'+(x0+GAP*0.55)+' '+TY+' '+(x1-GAP*0.55)+' '+BY+' '+x1+' '+BY+(x2>x1?' L'+x2+' '+BY:'')},'twig'));
  var t=sv('text',{x:x1+10,y:BY+30},'blabel');t.textContent='\\u2702 '+b.id;svg.appendChild(t);
});

var dots={},sel=0;
turns.forEach(function(t){
  var inB=!!t.branch,cls=inB?'b':(forkAt[t.n]?'f':'t');
  var g=sv('g',{tabindex:0,role:'button','aria-label':'Prompt '+t.n},'dot '+cls);
  var x=X(t.n),y=inB?BY:TY;
  g.appendChild(sv('circle',{cx:x,cy:y,r:16},'halo'));
  g.appendChild(sv('circle',{cx:x,cy:y,r:9}));
  var tip=sv('title',{});tip.textContent='#'+t.n+': '+(t.prompt.length>120?t.prompt.slice(0,120)+'\\u2026':t.prompt);g.appendChild(tip);
  var lab=sv('text',{x:x,y:inB?y+30:y-22},'num');lab.textContent='#'+t.n;
  g.addEventListener('click',function(){select(t.n);});
  g.addEventListener('keydown',function(e){
    if(e.key==='Enter'||e.key===' '){e.preventDefault();select(t.n);}
    else if(e.key==='ArrowRight'&&t.n<N){e.preventDefault();select(t.n+1,true);}
    else if(e.key==='ArrowLeft'&&t.n>1){e.preventDefault();select(t.n-1,true);}
  });
  svg.appendChild(g);svg.appendChild(lab);dots[t.n]=g;
});
var wrap=el('div','mapwrap');wrap.appendChild(svg);root.appendChild(wrap);
root.appendChild(el('p','hint','Click a dot to read the prompt you sent. Use its id to prune just that prompt, or the branch id to prune the whole detour. Arrow keys move between dots.'));

var panel=el('section','panel');panel.setAttribute('aria-live','polite');root.appendChild(panel);

function copyBtn(text){
  var b=el('button',null,'Copy');b.type='button';
  b.addEventListener('click',function(){
    function done(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy';},1400);}
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){fallback();});}else fallback();
    function fallback(){var c=b.previousSibling;var r=document.createRange();r.selectNodeContents(c);var s=window.getSelection();s.removeAllRanges();s.addRange(r);try{document.execCommand('copy');done();}catch(e){b.textContent='Press Ctrl+C';}}
  });
  return b;
}
function cmdRow(label,cmd){var r=el('div','cmd');r.appendChild(el('span',null,label));r.appendChild(el('code',null,cmd));r.appendChild(copyBtn(cmd));return r;}

function select(n,focus){
  if(dots[sel])dots[sel].classList.remove('sel');
  sel=n;var g=dots[n];g.classList.add('sel');if(focus)g.focus();
  var cx=X(n);if(cx<wrap.scrollLeft+40||cx>wrap.scrollLeft+wrap.clientWidth-40)wrap.scrollLeft=cx-wrap.clientWidth/2;
  var t=turns[n-1],b=t.branch?byId[t.branch]:null,f=forkAt[n];
  while(panel.firstChild)panel.removeChild(panel.firstChild);
  var h=el('h2');h.appendChild(document.createTextNode('Prompt #'+n));
  h.appendChild(el('span','chip',n===1?'goal':'id p'+n));
  if(b)h.appendChild(el('span','chip dr','drift \\u00b7 branch '+b.id));
  else h.appendChild(el('span','chip ok','on the goal'));
  panel.appendChild(h);
  panel.appendChild(el('div','prompt',t.prompt.length>4000?t.prompt.slice(0,4000)+'\\u2026':t.prompt));
  panel.appendChild(el('div','meta',t.relation+' \\u00b7 drift '+Math.round(t.drift*100)+'% \\u00b7 '+k(t.contextTokens)+' tokens in context'+(t.files.length?' \\u00b7 files: '+t.files.slice(0,6).join(', '):'')));
  if(f)panel.appendChild(el('div','meta','Context drifted right after this prompt: branch '+f.id+' starts at #'+f.start+'.'));
  var p=el('div','prune');
  if(n===1){p.appendChild(el('div','meta','This prompt sets the session goal, so it stays. To start over, use /clear.'));}
  else{
    if(b)p.appendChild(cmdRow('Prune the whole branch '+b.id+' (#'+b.start+(b.end>b.start?'\\u2013#'+b.end:'')+')','/secateurs:snip '+b.id));
    p.appendChild(cmdRow('Prune only this prompt','/secateurs:snip p'+n));
    p.appendChild(el('div','meta','Paste the command into Claude Code. It tells you the one next step (/compact, /clear or /rewind). Files changed during a pruned prompt are not undone.'));
  }
  panel.appendChild(p);
}

if(d.branches.length){
  root.appendChild(el('h3','sec','Drift branches'));
  var cards=el('div','cards');
  d.branches.forEach(function(b){
    var c=el('div','card');c.tabIndex=0;
    var top=el('div');top.appendChild(el('b',null,'\\u2702 '+b.id));top.appendChild(document.createTextNode(' \\u00b7 '+(b.kind==='new_task'?'new task':'tangent')+' \\u00b7 prompts #'+b.start+(b.end>b.start?'\\u2013#'+b.end:'')+' \\u00b7 '+b.label));
    c.appendChild(top);
    c.appendChild(el('div','meta',k(b.contextTokens)+' tokens in context \\u00b7 ~'+k(b.rereadTokens)+' re-read so far \\u00b7 confidence '+Math.round(b.confidence*100)+'% ('+b.source+') \\u00b7 suggested: /secateurs:snip '+b.id+' '+b.recommended));
    c.addEventListener('click',function(){select(b.start,true);});
    c.addEventListener('keydown',function(e){if(e.key==='Enter'){select(b.start,true);}});
    cards.appendChild(c);
  });
  root.appendChild(cards);
}
select(d.branches.length?d.branches[0].start:N);
root.appendChild(el('footer',null,'Detector: '+d.detector+' \\u00b7 generated '+d.generatedAt+' \\u00b7 Secateurs never edits your transcripts. Pruning removes prompts from Claude\\u2019s context, not the file changes they made.'));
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
 * Compact text tree for the chat, so the user sees the result without opening a browser.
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
    lines.push(`├─✂ ${b.id} ${b.kind === "new_task" ? "new task" : "tangent"} at ${span}: "${b.label}"`);
    lines.push(`│    ${k(b.contextTokens)} tokens · confidence ${Math.round(b.confidence * 100)}% · prune with /secateurs:snip ${b.id} ${b.recommended}`);
    const ids = Array.from({ length: Math.min(b.end - b.start + 1, 12) }, (_, i) => `p${b.start + i}`);
    lines.push(`│    one prompt only: /secateurs:snip ${ids.join(" | ")}${b.end - b.start + 1 > 12 ? " …" : ""}`);
  }
  return lines.join("\n");
}
