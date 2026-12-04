/**
 * render.ts — draws the drift tree as a self-contained HTML page and as chat text.
 *
 * What: one static HTML file (no server, no external assets): the trunk runs down the
 *       left, each drift branch peels off to the right at the prompt that caused it,
 *       with its token cost and the `snip` command to prune it.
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
:root{--bg:#fbfaf7;--fg:#22251f;--mute:#6b6f66;--trunk:#5b7b3a;--branch:#c2662d;--card:#fff;--line:#e4e1d8}
@media (prefers-color-scheme:dark){:root{--bg:#161814;--fg:#e8e9e3;--mute:#9a9e93;--trunk:#8fbf5f;--branch:#ef9a5c;--card:#1f221c;--line:#2e322a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:980px;margin:0 auto;padding:32px 20px 80px}
h1{font-size:22px;margin:0 0 4px}.sub{color:var(--mute);margin:0 0 20px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:0 0 28px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.stat b{display:block;font-size:20px}.stat span{color:var(--mute);font-size:13px}
.row{display:grid;grid-template-columns:28px 34px 1fr;align-items:stretch;min-height:40px}
.rail{position:relative}.rail::before{content:"";position:absolute;left:12px;top:0;bottom:0;width:4px;background:var(--trunk);border-radius:2px}
.dot{position:absolute;left:7px;top:14px;width:14px;height:14px;border-radius:50%;background:var(--bg);border:3px solid var(--trunk)}
.twig{position:relative}.row.br .twig::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--branch);margin-left:14px}
.row.br.first .twig::after{content:"";position:absolute;left:-12px;top:20px;width:30px;height:3px;background:var(--branch)}
.row.br .dot{display:none}
.cell{padding:8px 0 8px 6px;border-bottom:1px solid var(--line);min-width:0}
.n{color:var(--mute);font-variant-numeric:tabular-nums;margin-right:8px}
.p{white-space:pre-wrap;overflow-wrap:anywhere}.row.br .p{color:var(--branch)}
.meta{color:var(--mute);font-size:12.5px;margin-top:2px}
.card{margin:6px 0 4px;background:var(--card);border:1px solid var(--branch);border-left-width:5px;border-radius:8px;padding:10px 12px}
.card h3{margin:0 0 4px;font-size:15px}.card code{background:var(--line);padding:1px 6px;border-radius:5px;font-size:13px}
.mark{color:var(--mute);font-size:12.5px;padding:6px 0 6px 6px;font-style:italic}
footer{color:var(--mute);font-size:12.5px;margin-top:28px}
`;

/**
 * Page logic. Plain DOM APIs only; every string goes through textContent.
 * SECURITY: no innerHTML / insertAdjacentHTML / eval anywhere in this script.
 */
const SCRIPT = `
(function(){
var d=JSON.parse(document.getElementById('data').textContent);
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=String(text);return e;}
function k(n){return n>=1000?(n/1000).toFixed(n>=10000?0:1)+'k':String(n);}
var root=document.getElementById('app');
root.appendChild(el('h1',null,d.title||'Untitled session'));
root.appendChild(el('p','sub','Goal: '+d.goal));
var st=el('div','stats');
[[d.totals.turns,'prompts'],[d.branches.length,'drift branches'],[k(d.totals.driftTokens)+' / '+k(d.totals.contextTokens),'tokens in drift / total'],[Math.round(d.totals.driftShare*100)+'%','of context is drift'],[k(d.totals.rereadTokens),'drift tokens re-read so far']]
.forEach(function(s){var c=el('div','stat');c.appendChild(el('b',null,s[0]));c.appendChild(el('span',null,s[1]));st.appendChild(c);});
root.appendChild(st);
var byId={};d.branches.forEach(function(b){byId[b.id]=b;});
var comp={};d.compactions.forEach(function(c){comp[c.beforeTurn]=c;});
var forks={};d.forks.forEach(function(f){forks[f.atTurn]=f;});
d.turns.forEach(function(t){
  if(comp[t.n]){root.appendChild(el('div','mark','— context compacted here'+(comp[t.n].preTokens?' ('+k(comp[t.n].preTokens)+' → '+k(comp[t.n].postTokens||0)+' tokens)':'')+' —'));}
  if(forks[t.n]){root.appendChild(el('div','mark','↺ rewound here; abandoned: '+forks[t.n].abandoned.map(function(a){return a.slice(0,80);}).join(' | ')));}
  var b=t.branch?byId[t.branch]:null;
  var row=el('div','row'+(b?' br':'')+(b&&b.start===t.n?' first':''));
  var rail=el('div','rail');rail.appendChild(el('span','dot'));row.appendChild(rail);
  row.appendChild(el('div','twig'));
  var cell=el('div','cell');
  if(b&&b.start===t.n){
    var c=el('div','card');
    c.appendChild(el('h3',null,'✂ '+b.id+' · '+(b.kind==='new_task'?'new task':'tangent')+' · prompts #'+b.start+(b.end>b.start?'–#'+b.end:'')));
    c.appendChild(el('div','meta',k(b.contextTokens)+' tokens in context · ~'+k(b.rereadTokens)+' re-read so far · confidence '+Math.round(b.confidence*100)+'% ('+b.source+')'));
    var how=el('div','meta','Prune: ');how.appendChild(el('code',null,'/secateurs:snip '+b.id+' '+b.recommended));c.appendChild(how);
    cell.appendChild(c);
  }
  var line=el('div','p');line.appendChild(el('span','n','#'+t.n));line.appendChild(document.createTextNode(t.prompt.length>600?t.prompt.slice(0,600)+'…':t.prompt));
  cell.appendChild(line);
  cell.appendChild(el('div','meta',t.relation+' · drift '+Math.round(t.drift*100)+'% · '+k(t.contextTokens)+' tokens'+(t.files.length?' · '+t.files.slice(0,4).join(', '):'')));
  row.appendChild(cell);root.appendChild(row);
});
root.appendChild(el('footer',null,'Detector: '+d.detector+' · generated '+d.generatedAt+' · Secateurs never edits your transcripts. Pruning removes a branch from context, not the file changes it made.'));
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
  }
  return lines.join("\n");
}
