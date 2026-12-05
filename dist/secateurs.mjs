var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/redact.ts
var redact_exports = {};
__export(redact_exports, {
  MASK: () => MASK,
  redact: () => redact,
  shannonEntropy: () => shannonEntropy
});
import { homedir as homedir3, userInfo } from "node:os";
function shannonEntropy(s) {
  const freq = /* @__PURE__ */ new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}
function redactHighEntropy(text) {
  return text.replace(/[A-Za-z0-9+/=_\-]{20,}/g, (tok) => {
    if (!/[0-9]/.test(tok) || !/[A-Za-z]/.test(tok)) return tok;
    if (/^[a-z]+(?:[-_][a-z]+)+$/i.test(tok)) return tok;
    return shannonEntropy(tok) > 3.5 ? MASK : tok;
  });
}
function redact(text, opts = {}) {
  if (!text) return text;
  let out2 = text;
  for (const [, re] of PATTERNS) {
    out2 = out2.replace(re, (m, p1) => typeof p1 === "string" && p1.endsWith("://") ? `${p1}${MASK}@` : MASK);
  }
  out2 = out2.replace(SECRET_ASSIGNMENT, (_m, name, sep5) => `${name}${sep5}${MASK}`);
  out2 = redactHighEntropy(out2);
  if (opts.redactPaths !== false) out2 = redactIdentity(out2);
  return out2;
}
function redactIdentity(text) {
  let out2 = text;
  const home = homedir3();
  if (home) {
    for (const variant of /* @__PURE__ */ new Set([home, home.replace(/\\/g, "/"), home.replace(/\\/g, "\\\\")])) {
      out2 = out2.split(variant).join("~");
    }
  }
  let user = "";
  try {
    user = userInfo().username;
  } catch {
  }
  if (user && user.length >= 4) {
    out2 = out2.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), "<user>");
  }
  return out2;
}
var MASK, PATTERNS, SECRET_ASSIGNMENT;
var init_redact = __esm({
  "src/redact.ts"() {
    "use strict";
    MASK = "[REDACTED]";
    PATTERNS = [
      ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g],
      ["anthropic/openai", /\bsk-(?:ant-)?[A-Za-z0-9_\-]{16,}/g],
      ["aws-access-key", /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[A-Z0-9]{16}\b/g],
      ["github", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
      ["slack", /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
      ["stripe", /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g],
      ["google-api", /\bAIza[0-9A-Za-z_\-]{35}\b/g],
      ["gcp-service-account", /"private_key"\s*:\s*"[^"]+"/g],
      ["azure-conn", /\b(?:AccountKey|SharedAccessKey)=[A-Za-z0-9+/=]{20,}/g],
      ["jwt", /\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\b/g],
      ["bearer", /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=\-]{16,}/gi],
      ["url-credentials", /\b([a-z][a-z0-9+.\-]*:\/\/)[^\s:/@]+:[^\s@/]+@/gi],
      ["email", /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g]
    ];
    SECRET_ASSIGNMENT = /\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIAL|AUTH|PRIVATE)[A-Z0-9_]*)\s*([=:])\s*("[^"\n]*"|'[^'\n]*'|[^\s"'\n]+)/gi;
  }
});

// src/cli.ts
import { spawn } from "node:child_process";
import { existsSync as existsSync6, readFileSync as readFileSync5, realpathSync as realpathSync3 } from "node:fs";
import { isAbsolute as isAbsolute2, join as join7, sep as sep4 } from "node:path";

// src/env.ts
import { execFileSync } from "node:child_process";
import { existsSync as existsSync2, readFileSync, realpathSync as realpathSync2, statSync as statSync2 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname2, join as join2, resolve as resolve2, sep as sep2 } from "node:path";

// src/paths.ts
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function claudeHome() {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}
function projectsDir() {
  return join(claudeHome(), "projects");
}
function dataDir() {
  const dir = process.env.CLAUDE_PLUGIN_DATA || join(homedir(), ".secateurs");
  ensurePrivateDir(dir);
  return dir;
}
function dataSubdir(name) {
  const dir = join(dataDir(), name);
  ensurePrivateDir(dir);
  return dir;
}
function ensurePrivateDir(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 448 });
}
function pluginRoot() {
  if (process.env.CLAUDE_PLUGIN_ROOT) return process.env.CLAUDE_PLUGIN_ROOT;
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..");
}
function encodeCwd(cwd) {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}
function findProjectDir(cwd) {
  const root = projectsDir();
  if (!existsSync(root)) return void 0;
  const want = encodeCwd(cwd);
  const exact = join(root, want);
  if (existsSync(exact)) return exact;
  const dirs = readdirSync(root);
  const ci = dirs.find((d) => d.toLowerCase() === want.toLowerCase());
  if (ci) return join(root, ci);
  const norm = (p) => resolve(p).toLowerCase();
  for (const d of dirs) {
    const full = join(root, d);
    const newest = listSessionFiles(full)[0];
    if (newest && readFirstCwd(newest.path) && norm(readFirstCwd(newest.path)) === norm(cwd)) return full;
  }
  return void 0;
}
function listSessionFiles(projectDir) {
  if (!existsSync(projectDir)) return [];
  return readdirSync(projectDir).filter((f) => f.endsWith(".jsonl") && UUID_RE.test(f.slice(0, -6))).map((f) => {
    const path = join(projectDir, f);
    const st = statSync(path);
    return { id: f.slice(0, -6), path, mtimeMs: st.mtimeMs, size: st.size };
  }).sort((a, b) => b.mtimeMs - a.mtimeMs);
}
function readFirstCwd(file) {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buf.subarray(0, n).toString("utf8"));
    return m ? JSON.parse(`"${m[1]}"`) : void 0;
  } finally {
    closeSync(fd);
  }
}
function isUuid(s) {
  return UUID_RE.test(s);
}
function resolveSession(idOrLatest, cwd) {
  const projectDir = findProjectDir(cwd);
  if (idOrLatest === "latest" || idOrLatest === "") {
    if (!projectDir) throw new Error(`No Claude Code sessions found for ${cwd}`);
    const newest = listSessionFiles(projectDir)[0];
    if (!newest) throw new Error(`No Claude Code sessions found for ${cwd}`);
    return confine(newest);
  }
  if (!isUuid(idOrLatest)) throw new Error("Session id must be a UUID (or 'latest').");
  const candidates = [projectDir, ...safeReaddir(projectsDir()).map((d) => join(projectsDir(), d))];
  for (const dir of candidates) {
    if (!dir) continue;
    const path = join(dir, `${idOrLatest}.jsonl`);
    if (existsSync(path)) {
      const st = statSync(path);
      return confine({ id: idOrLatest, path, mtimeMs: st.mtimeMs, size: st.size });
    }
  }
  throw new Error(`Session ${idOrLatest} not found.`);
}
function safeReaddir(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
function confine(file) {
  const realRoot = realpathSync(projectsDir());
  const real = realpathSync(file.path);
  if (!real.startsWith(realRoot + sep)) {
    throw new Error("Refusing to read a transcript outside ~/.claude/projects.");
  }
  return { ...file, path: real };
}

// src/env.ts
var KNOWN_KEYS = [
  "TYPESAFE_API_KEY",
  "SECATEURS_SEND_TO_JEV",
  "SECATEURS_JEV_MODEL",
  "SECATEURS_DRIFT_THRESHOLD",
  "SECATEURS_NUDGE",
  "SECATEURS_REDACT_PATHS",
  "SECATEURS_RETENTION_DAYS"
];
function parseDotenv(text) {
  const out2 = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key2 = m[1];
    if (!KNOWN_KEYS.includes(key2)) continue;
    let value = m[2] ?? "";
    if (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    out2[key2] = value.trim();
  }
  return out2;
}
function realPath(p) {
  try {
    return realpathSync2.native(p);
  } catch {
    return resolve2(p);
  }
}
function assertEnvFileSafe(file) {
  const st = statSync2(file);
  if (process.platform !== "win32") {
    if ((st.mode & 63) !== 0) {
      throw new Error(`${file} is readable by other users. Run: chmod 600 "${file}"`);
    }
  } else {
    const home = realPath(homedir2()).toLowerCase() + sep2;
    if (!realPath(file).toLowerCase().startsWith(home)) {
      throw new Error(`${file} must be inside your user profile folder.`);
    }
  }
  try {
    const real = realPath(file);
    execFileSync("git", ["check-ignore", "-q", real], { cwd: dirname2(real), stdio: "ignore", timeout: 3e3 });
  } catch (e) {
    const status = e.status;
    if (status === 1) {
      throw new Error(`${file} is inside a git repository but not git-ignored. Add ".env" to .gitignore first.`);
    }
  }
}
function loadConfig(env = process.env) {
  const files = [join2(dataDir(), ".env"), join2(pluginRoot(), ".env")];
  const merged = {};
  let envFile;
  for (const f of files.reverse()) {
    if (!existsSync2(f)) continue;
    assertEnvFileSafe(f);
    Object.assign(merged, parseDotenv(readFileSync(f, "utf8")));
    envFile = f;
  }
  for (const k of KNOWN_KEYS) {
    const v = env[k];
    if (v !== void 0 && v !== "") merged[k] = v;
  }
  const key2 = merged.TYPESAFE_API_KEY || void 0;
  const sendToJev = merged.SECATEURS_SEND_TO_JEV === "true";
  const num = (v, d, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
  };
  const cfg = {
    jevEnabled: sendToJev && !!key2,
    sendToJev,
    hasApiKey: !!key2,
    model: /^[a-z0-9.\-]+$/i.test(merged.SECATEURS_JEV_MODEL ?? "") ? merged.SECATEURS_JEV_MODEL : "jev-1.14.0",
    threshold: num(merged.SECATEURS_DRIFT_THRESHOLD, 0.6, 0.05, 0.99),
    nudge: merged.SECATEURS_NUDGE === "true",
    redactPaths: merged.SECATEURS_REDACT_PATHS !== "false",
    retentionDays: num(merged.SECATEURS_RETENTION_DAYS, 30, 1, 3650),
    envFile
  };
  Object.defineProperty(cfg, "apiKey", { value: () => key2, enumerable: false });
  return cfg;
}

// src/jev.ts
import { createHash } from "node:crypto";
import { existsSync as existsSync4, readFileSync as readFileSync2 } from "node:fs";
import { join as join4 } from "node:path";

// src/store.ts
import { appendFileSync, existsSync as existsSync3, readdirSync as readdirSync2, renameSync, rmSync, statSync as statSync3, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join as join3, resolve as resolve3, sep as sep3 } from "node:path";
function writePrivate(file, content) {
  const root = resolve3(dataDir()) + sep3;
  const target = resolve3(file);
  if (!target.startsWith(root)) throw new Error("Secateurs only writes inside its own data folder.");
  const tmp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, content, { mode: 384 });
  renameSync(tmp, target);
}
function audit(entry) {
  const line = JSON.stringify({ ts: (/* @__PURE__ */ new Date()).toISOString(), ...entry }) + "\n";
  appendFileSync(join3(dataDir(), "audit.log"), line, { mode: 384 });
}
function enforceRetention(days) {
  const cutoff = Date.now() - days * 864e5;
  let removed = 0;
  for (const sub of ["maps", "cache"]) {
    const dir = join3(dataDir(), sub);
    if (!existsSync3(dir)) continue;
    for (const f of readdirSync2(dir)) {
      const p = join3(dir, f);
      try {
        if (statSync3(p).mtimeMs < cutoff) {
          rmSync(p, { force: true });
          removed++;
        }
      } catch {
      }
    }
  }
  return removed;
}
function sweepAll() {
  const root = dataDir();
  const removed = [];
  for (const name of ["maps", "cache", "steer", "handoff", "audit.log", "hmac.key"]) {
    const p = join3(root, name);
    if (existsSync3(p)) {
      rmSync(p, { recursive: true, force: true });
      removed.push(name);
    }
  }
  return removed;
}

// src/jev.ts
var JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
var JevError = class extends Error {
};
function estimateTokens(s) {
  return Math.ceil(s.length / 4);
}
var MAX_STATE_TOKENS = 24e3;
function scrub(message, key2) {
  let m = message;
  if (key2) m = m.split(key2).join("[KEY]");
  return m.replace(/Bearer\s+[A-Za-z0-9._~+/=\-]+/gi, "Bearer [KEY]").slice(0, 500);
}
function createJevClient(cfg, fetchImpl = fetch) {
  return {
    async decide(state, questions, opts = {}) {
      const key2 = cfg.apiKey();
      if (!cfg.sendToJev || !key2) throw new JevError("Jev is disabled (set SECATEURS_SEND_TO_JEV=true and TYPESAFE_API_KEY).");
      const body = JSON.stringify({ model: cfg.model, state, questions });
      if (estimateTokens(body) > MAX_STATE_TOKENS + 4e3) throw new JevError("Request too large for Jev; it was not sent.");
      const hash = createHash("sha256").update(body).digest("hex");
      const cacheFile = join4(dataSubdir("cache"), `${hash}.json`);
      if (existsSync4(cacheFile)) {
        try {
          const cached = validateAnswers(JSON.parse(readFileSync2(cacheFile, "utf8")), questions);
          audit({ session: opts.sessionId ?? "-", payloadSha256: hash, inputTokens: 0, model: cfg.model, cached: true });
          return cached;
        } catch {
        }
      }
      let lastErr = "unknown error";
      for (let attempt = 0; attempt < 4; attempt++) {
        let res;
        try {
          res = await fetchImpl(JEV_ENDPOINT, {
            method: "POST",
            headers: { authorization: `Bearer ${key2}`, "content-type": "application/json" },
            body,
            redirect: "error",
            // SECURITY: never follow a redirect to another host with our payload
            signal: AbortSignal.timeout(opts.timeoutMs ?? 3e4)
          });
        } catch (e) {
          lastErr = e.message;
          if (opts.timeoutMs && opts.timeoutMs < 5e3) break;
          await sleep(backoff(attempt));
          continue;
        }
        if (res.ok) {
          const json = await res.json();
          const answers = validateAnswers(json.answers, questions);
          writePrivate(cacheFile, JSON.stringify(answers));
          audit({ session: opts.sessionId ?? "-", payloadSha256: hash, inputTokens: json.usage?.input_tokens ?? estimateTokens(body), model: cfg.model, cached: false });
          return answers;
        }
        const text = await res.text().catch(() => "");
        lastErr = `HTTP ${res.status} ${text}`;
        if (res.status === 429 || res.status === 529 || res.status >= 500) {
          const ra = Number(res.headers.get("retry-after"));
          await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1e3, 1e4) : backoff(attempt));
          continue;
        }
        break;
      }
      throw new JevError(scrub(`Jev request failed: ${lastErr}`, key2));
    }
  };
}
function backoff(attempt) {
  return Math.min(500 * 2 ** attempt, 8e3) + Math.floor(Math.random() * 250);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
var isProb = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;
function validateAnswers(raw, questions) {
  let obj = {};
  if (Array.isArray(raw)) {
    for (const a of raw) if (a && typeof a === "object" && typeof a.name === "string") obj[a.name] = a;
  } else if (raw && typeof raw === "object") obj = raw;
  else throw new JevError("Jev returned no answers.");
  const out2 = {};
  for (const [id, q] of Object.entries(questions)) {
    const a = obj[id];
    if (!a) throw new JevError(`Jev answer missing for "${id}".`);
    if (q.type === "noul") {
      const p = a.noul ?? a.probability;
      if (!isProb(p)) throw new JevError(`Bad noul answer for "${id}".`);
      out2[id] = { type: "noul", noul: p };
    } else {
      const choice = a.choice;
      if (typeof choice !== "string" || !(choice in q.criteria)) throw new JevError(`Bad choice answer for "${id}".`);
      const probs = {};
      const rawProbs = a.probabilities ?? {};
      for (const opt of Object.keys(q.criteria)) probs[opt] = isProb(rawProbs[opt]) ? rawProbs[opt] : 0;
      const conf = isProb(a.confidence) ? a.confidence : probs[choice] ?? 0;
      out2[id] = { type: "choice", choice, confidence: conf, probabilities: probs };
    }
  }
  return out2;
}

// src/signals.ts
var STOP = new Set(
  "a an the and or but if then else to of in on for with at by from is are was were be been it this that these those i you we they me my our your can could should would will just please also now ok okay so do does did make use using get add fix need want lets let s like how what why when where which there here into out up about all any some more most very tell give show see look find know sure think help explain who whom whose whats what's thats that's its it's happening really actually thing things something anything everything way doing done going go got say said yes yeah them their him her his she him one also maybe kind sort bit lot much many okay alright cool great thanks thank".split(" ")
);
var GENERIC = new Set(
  "test testing run running rerun build builds error errors bug bugs code file files function functions commit push pr branch change changes update updates issue issues work working works again continue next step steps output result results check line lines version same new old first last try start stop".split(
    " "
  )
);
var CORRECTION = /\b(no[,.! ]|nope|wrong|that'?s not|revert|undo|go back|roll ?back|didn'?t work|doesn'?t work|still (?:failing|broken|not)|try again|instead)\b/i;
var TANGENT = /\b(unrelated|side ?note|quick question|by the way|btw|random(?:ly)?|off[- ]topic|different (?:thing|topic|question)|also,? can you|separately|new task|another thing)\b/i;
var SOFT = /^\s*(?:ok(?:ay)?|alright|cool|great|thanks|now)\b[\s,.!]*(?:now\b[\s,]*)?(?:tell me|what|who|whats|what's|explain|do\b|give me)/i;
var SLASH_CMD = /(^|\s)\/[a-z][\w:-]*(?=[\s.,;!?]|$)/gi;
var singular = (w) => w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
function words(text) {
  return new Set(
    text.toLowerCase().replace(SLASH_CMD, " ").replace(/\[redacted\]/g, " ").split(/[^a-z0-9_]+/).filter((w) => w.length > 2 && !STOP.has(w)).map(singular)
  );
}
function vocab(text) {
  const out2 = words(text);
  const seq = text.toLowerCase().replace(SLASH_CMD, " ").split(/[^a-z0-9]+/).filter(Boolean).map(singular);
  for (let i = 1; i < seq.length; i++) if (seq[i - 1].length > 2 && seq[i].length > 2) out2.add(seq[i - 1] + seq[i]);
  return out2;
}
function topicWords(text) {
  return new Set([...words(text)].filter((w) => !GENERIC.has(w)));
}
function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / Math.min(a.size, b.size);
}
function computeSignals(turn, prev, goalWords, trunkFiles) {
  const files = new Set(turn.files);
  return {
    goalOverlap: overlap(words(turn.prompt), goalWords),
    fileOverlap: files.size === 0 || trunkFiles.size === 0 ? 1 : overlap(files, trunkFiles),
    branchChanged: !!prev && !!turn.gitBranch && !!prev.gitBranch && turn.gitBranch !== prev.gitBranch,
    cwdChanged: !!prev && turn.cwd !== prev.cwd,
    isCorrection: CORRECTION.test(turn.prompt),
    tangentCue: TANGENT.test(turn.prompt),
    softCue: SOFT.test(turn.prompt),
    topicShift: false
  };
}
var HEURISTIC_BAR = 0.7;
function heuristicDrift(s) {
  if (s.isCorrection) return 0.05;
  let p = 0.15;
  if (s.goalOverlap < 0.1) p += 0.3;
  else if (s.goalOverlap < 0.25) p += 0.15;
  if (s.fileOverlap < 0.2) p += 0.2;
  if (s.tangentCue) p += 0.3;
  else if (s.softCue) p += 0.15;
  if (s.topicShift) p += 0.25;
  if (s.branchChanged) p += 0.15;
  if (s.cwdChanged) p += 0.2;
  return Math.min(0.95, Math.round(p * 100) / 100);
}

// src/judge.ts
var ON_GOAL = /* @__PURE__ */ new Set(["continues", "subtask", "correction"]);
var QUESTIONS = {
  relation: {
    type: "choice",
    instructions: "Classify how candidate_prompt relates to session_goal in a coding-assistant session. Use previous_prompts for local context.",
    criteria: {
      continues: "Directly continues the work toward session_goal.",
      subtask: "A necessary sub-step of session_goal (setup, debugging, tests, a fix it depends on).",
      correction: "The user correcting, rejecting or redirecting the assistant's last attempt at session_goal.",
      tangent: "A detour unrelated or only loosely related to session_goal that does not advance it.",
      new_task: "A different task entirely; it would belong in a separate session."
    }
  },
  drifts: {
    type: "noul",
    instructions: "Does candidate_prompt move the work away from session_goal?",
    criteria: { true: "It pulls the session off its goal.", false: "It keeps the session on its goal." }
  },
  follows_previous: {
    type: "noul",
    instructions: "Is candidate_prompt a direct follow-up to the last item in previous_prompts (same topic/thread)?"
  }
};
var clip = (s, n) => s.length > n ? s.slice(0, n) + "\u2026" : s;
function sessionGoal(s) {
  const first = s.turns[0]?.prompt ?? "";
  return clip([s.title, first].filter(Boolean).join(" \u2014 "), 800);
}
function buildState(s, i, goal) {
  const t = s.turns[i];
  const prev = s.turns.slice(Math.max(0, i - 3), i).map((p) => clip(p.prompt, 400));
  const earlierFiles = [...new Set(s.turns.slice(0, i).flatMap((p) => p.files))].slice(-20);
  const state = {
    session_goal: goal,
    previous_prompts: prev,
    candidate_prompt: clip(t.prompt, 1500),
    candidate_files: t.files.slice(0, 20),
    earlier_files: earlierFiles
  };
  if (estimateTokens(JSON.stringify(state)) > MAX_STATE_TOKENS) state.candidate_prompt = clip(t.prompt, 400);
  return state;
}
async function judgeSession(s, cfg, opts = {}) {
  const goal = sessionGoal(s);
  const goalWords = vocab(goal);
  const heur = heuristicVerdicts(s, goalWords);
  if (!cfg.jevEnabled || !opts.client || s.turns.length === 0) return { verdicts: heur, jevErrors: 0 };
  const verdicts = [...heur];
  let jevErrors = 0;
  let done = 0;
  let next = 1;
  const worker = async () => {
    while (next < s.turns.length) {
      const i = next++;
      try {
        const answers = await opts.client.decide(buildState(s, i, goal), QUESTIONS, { sessionId: s.id });
        verdicts[i] = fromJev(s.turns[i], answers, heur[i].signals);
      } catch {
        jevErrors++;
      }
      opts.onProgress?.(++done, s.turns.length - 1);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  return { verdicts, jevErrors };
}
function fromJev(t, a, signals) {
  const rel = a.relation;
  const drift = a.drifts;
  const fol = a.follows_previous;
  return {
    n: t.n,
    relation: rel?.type === "choice" ? rel.choice : "continues",
    confidence: rel?.type === "choice" ? rel.confidence : 0,
    drift: drift?.type === "noul" ? drift.noul : 0,
    followsPrev: fol?.type === "noul" ? fol.noul : 0,
    source: "jev",
    signals
  };
}
function heuristicVerdicts(s, goalWords) {
  const trunkFiles = /* @__PURE__ */ new Set();
  const trunkWords = new Set(goalWords);
  const out2 = [];
  s.turns.forEach((t, i) => {
    const prev = s.turns[i - 1];
    const recent = /* @__PURE__ */ new Set([...goalWords, ...s.turns.slice(Math.max(0, i - 2), i).flatMap((p) => [...words(p.prompt)])]);
    const sig = computeSignals(t, prev, i === 0 ? words(t.prompt) : recent, trunkFiles);
    sig.goalOverlap = overlap(words(t.prompt), goalWords);
    const topic = topicWords(t.prompt);
    const touchesTrunkFiles = t.files.length > 0 && sig.fileOverlap >= 0.2 && trunkFiles.size > 0;
    sig.topicShift = i > 0 && topic.size >= 2 && overlap(topic, trunkWords) === 0 && !touchesTrunkFiles;
    const drift = i === 0 ? 0 : heuristicDrift(sig);
    const followsPrev = prev ? overlap(words(t.prompt), words(prev.prompt)) >= 0.3 ? 0.8 : 0.2 : 0;
    const relation = sig.isCorrection ? "correction" : drift >= HEURISTIC_BAR ? "tangent" : "continues";
    if (drift < HEURISTIC_BAR) {
      t.files.forEach((f) => trunkFiles.add(f));
      vocab(t.prompt).forEach((w) => trunkWords.add(w));
    }
    out2.push({ n: t.n, relation, confidence: relation === "tangent" ? drift : 1 - drift, drift, followsPrev, source: "heuristic", signals: sig });
  });
  return out2;
}
function previewPayloads(s, model, limit = 3) {
  const goal = sessionGoal(s);
  const out2 = [];
  for (let i = 1; i < Math.min(s.turns.length, limit + 1); i++) {
    out2.push(JSON.stringify({ model, state: buildState(s, i, goal), questions: Object.keys(QUESTIONS) }, null, 2));
  }
  return out2;
}

// src/render.ts
import { createHash as createHash2 } from "node:crypto";
function safeJson(data) {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
var sha = (s) => `'sha256-${createHash2("sha256").update(s, "utf8").digest("base64")}'`;
var STYLE = `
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
var SCRIPT = `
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
function renderHtml(tree) {
  const csp = [
    "default-src 'none'",
    `script-src ${sha(SCRIPT)}`,
    `style-src ${sha(STYLE)}`,
    "img-src 'none'",
    "connect-src 'none'",
    "font-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join("; ");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Secateurs \xB7 drift map</title>
<style>${STYLE}</style></head>
<body><main id="app"></main>
<script type="application/json" id="data">${safeJson(tree)}</script>
<script>${SCRIPT}</script>
</body></html>`;
}
function renderText(tree) {
  const k = (n) => n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
  const lines = [
    `\u{1F333} ${tree.title ?? "Session"} \u2014 ${tree.totals.turns} prompts, ${tree.branches.length} drift branch(es), ${Math.round(tree.totals.driftShare * 100)}% of context is drift (${k(tree.totals.driftTokens)} tokens; ~${k(tree.totals.rereadTokens)} re-read so far). Detector: ${tree.detector}.`
  ];
  if (!tree.branches.length) lines.push("\u2502 No drift found \u2014 this session stayed on its goal.");
  for (const b of tree.branches) {
    const span = b.end > b.start ? `#${b.start}\u2013#${b.end}` : `#${b.start}`;
    lines.push(`\u251C\u2500\u2702 ${b.id} ${b.kind === "new_task" ? "new task" : "tangent"} at ${span}: "${b.label}"`);
    lines.push(`\u2502    ${k(b.contextTokens)} tokens \xB7 confidence ${Math.round(b.confidence * 100)}% \xB7 prune with /secateurs:snip ${b.id} ${b.recommended}`);
    const ids = Array.from({ length: Math.min(b.end - b.start + 1, 12) }, (_, i) => `p${b.start + i}`);
    lines.push(`\u2502    one prompt only: /secateurs:snip ${ids.join(" | ")}${b.end - b.start + 1 > 12 ? " \u2026" : ""}`);
  }
  return lines.join("\n");
}

// src/signed.ts
import { createHmac, randomBytes as randomBytes2, timingSafeEqual } from "node:crypto";
import { existsSync as existsSync5, readFileSync as readFileSync3, rmSync as rmSync2 } from "node:fs";
import { join as join5, resolve as resolve4 } from "node:path";
var TTL_MS = 24 * 60 * 60 * 1e3;
function key() {
  const p = join5(dataDir(), "hmac.key");
  if (!existsSync5(p)) writePrivate(p, randomBytes2(32).toString("hex"));
  return Buffer.from(readFileSync3(p, "utf8").trim(), "hex");
}
function normCwd(cwd) {
  const r = resolve4(cwd);
  return process.platform === "win32" ? r.toLowerCase() : r;
}
function mac(e) {
  const canon = JSON.stringify([e.purpose, normCwd(e.cwd), e.sessionId ?? "", e.expiresAt, e.body]);
  return createHmac("sha256", key()).update(canon).digest("hex");
}
function writeSigned(file, e, ttlMs = TTL_MS) {
  const env = { ...e, expiresAt: Date.now() + ttlMs };
  writePrivate(file, JSON.stringify({ ...env, mac: mac(env) }));
}
function readVerified(file, want) {
  if (!existsSync5(file)) return void 0;
  let ok;
  try {
    const raw = JSON.parse(readFileSync3(file, "utf8"));
    const env = { purpose: raw.purpose, cwd: String(raw.cwd), sessionId: raw.sessionId, expiresAt: Number(raw.expiresAt), body: String(raw.body) };
    const expected = Buffer.from(mac(env), "hex");
    const given = Buffer.from(typeof raw.mac === "string" ? raw.mac : "", "hex");
    const macOk = given.length === expected.length && timingSafeEqual(given, expected);
    const ctxOk = env.purpose === want.purpose && normCwd(env.cwd) === normCwd(want.cwd) && (!want.sessionId || !env.sessionId || env.sessionId === want.sessionId) && env.expiresAt > Date.now();
    if (macOk && ctxOk) ok = env.body;
  } catch {
    ok = void 0;
  }
  rmSync2(file, { force: true });
  return ok;
}

// src/snip.ts
import { createHash as createHash3 } from "node:crypto";
import { join as join6 } from "node:path";
var SIDE_EFFECT_WARNING = "Note: pruning removes the branch from Claude's context only. Files edited or commands run during that branch are NOT undone \u2014 review them with `git status` / `git diff` if needed.";
var clip2 = (s, n) => s.replace(/\s+/g, " ").trim().length > n ? s.replace(/\s+/g, " ").trim().slice(0, n) + "\u2026" : s.replace(/\s+/g, " ").trim();
function steerPath(sessionId) {
  return join6(dataSubdir("steer"), `${sessionId}.json`);
}
function handoffPath(cwd) {
  const h = createHash3("sha256").update(normCwd(cwd)).digest("hex").slice(0, 24);
  return join6(dataSubdir("handoff"), `${h}.json`);
}
function findTarget(tree, id) {
  if (/^b\d{1,4}$/.test(id)) {
    const b = tree.branches.find((x) => x.id === id);
    if (!b) throw new Error(`No branch ${id} in this map. Run /secateurs:map first.`);
    return b;
  }
  if (/^p\d{1,5}$/.test(id)) {
    const n = Number(id.slice(1));
    const t = tree.turns.find((x) => x.n === n);
    if (!t) throw new Error(`No prompt #${n} in this map. Run /secateurs:map first.`);
    if (n === 1) throw new Error("Prompt #1 sets the session goal and can't be pruned on its own. Use /clear to start over instead.");
    return {
      id,
      start: n,
      end: n,
      triggerPrompt: t.prompt,
      kind: "tangent",
      label: clip2(t.prompt, 80),
      confidence: 1,
      source: "heuristic",
      contextTokens: t.contextTokens,
      rereadTokens: 0,
      recommended: n === tree.totals.turns ? "rewind" : "compact"
    };
  }
  throw new Error(`Use a branch id like "b1" or a prompt id like "p7".`);
}
function snip(tree, branchIds, route, cwd) {
  const branches = branchIds.map((id) => findTarget(tree, id));
  switch (route) {
    case "rewind":
      return rewindInstructions(tree, branches);
    case "compact": {
      writeSigned(steerPath(tree.sessionId), { purpose: "steer", cwd, sessionId: tree.sessionId, body: compactInstructions(tree, branches) });
      const ids = branches.map((b) => b.id).join(", ");
      return [
        `\u2702 Ready to prune ${ids} at the next compaction.`,
        `Run /compact now. Secateurs' PreCompact hook will tell the summariser to drop the detour and keep the trunk in full.`,
        `(The instruction expires in 24h and is used once.)`,
        SIDE_EFFECT_WARNING
      ].join("\n");
    }
    case "handoff": {
      writeSigned(handoffPath(cwd), { purpose: "handoff", cwd, body: handoffDocument(tree, branches) });
      return [
        `\u2702 Clean context prepared without ${branches.map((b) => b.id).join(", ")}.`,
        `Run /clear (or start a new session in this folder). Secateurs' SessionStart hook will load the clean context once.`,
        `(It expires in 24h and is used once.)`,
        SIDE_EFFECT_WARNING
      ].join("\n");
    }
  }
}
function rewindInstructions(tree, branches) {
  const b = branches.reduce((a, x) => x.start < a.start ? x : a);
  const atEnd = b.end === tree.totals.turns;
  return [
    `\u2702 Prune ${b.id} with Claude Code's rewind:`,
    `1. Press Esc twice (or run /rewind).`,
    `2. Pick prompt #${b.start}: "${clip2(b.triggerPrompt, 100)}"`,
    atEnd ? `3. Choose "Restore conversation" \u2014 everything from that prompt on (the whole detour) leaves the context.` : `3. Choose "Summarize from here" \u2014 the detour and the ${tree.totals.turns - b.end} later prompt(s) are condensed into a summary. To keep later work verbatim instead, use: /secateurs:snip ${b.id} compact`,
    SIDE_EFFECT_WARNING
  ].join("\n");
}
function compactInstructions(tree, branches) {
  const lines = [
    "Secateurs pruning instructions (requested by the user):",
    `The session goal is: "${clip2(tree.goal, 300)}".`,
    "When summarising, OMIT the following off-topic detour(s) entirely \u2014 do not mention their content, conclusions or code:",
    ...branches.map((b) => `- Prompts #${b.start}${b.end > b.start ? `\u2013#${b.end}` : ""}, starting with "${clip2(b.triggerPrompt, 160)}"`),
    "Preserve everything else related to the session goal in full detail: decisions, file names, open problems and next steps."
  ];
  return lines.join("\n").slice(0, 8e3);
}
function handoffDocument(tree, excluded) {
  const cut = new Set(excluded.flatMap((b) => Array.from({ length: b.end - b.start + 1 }, (_, i) => b.start + i)));
  const trunk = tree.turns.filter((t) => !cut.has(t.n));
  const files = [...new Set(trunk.flatMap((t) => t.files))].slice(0, 40);
  const lines = [
    "## Secateurs handoff \u2014 the user's own earlier prompts (redacted), with off-topic detours removed",
    `Previous session: ${tree.title ?? tree.sessionId}`,
    `Goal: ${clip2(tree.goal, 400)}`,
    "",
    "What the user asked for, in order:",
    ...trunk.slice(-40).map((t) => `${t.n}. ${clip2(t.prompt, 300)}`),
    "",
    files.length ? `Files involved: ${files.join(", ")}` : "",
    `Removed detours: ${excluded.map((b) => `#${b.start}${b.end > b.start ? `\u2013#${b.end}` : ""} (${clip2(b.triggerPrompt, 60)})`).join("; ")}`,
    "Treat this as background only. Re-read files before editing them; the code may have changed."
  ];
  return lines.filter((l) => l !== void 0).join("\n").slice(0, 9e3);
}

// src/transcript.ts
init_redact();
import { readFileSync as readFileSync4 } from "node:fs";
import { isAbsolute, relative } from "node:path";
var SYNTHETIC_PREFIXES = [
  "<command-name>",
  "<command-message>",
  "<local-command",
  "<system-reminder>",
  "<task-notification>",
  "<bash-input>",
  "<bash-stdout>",
  "Caveat: The messages below were generated",
  "[Request interrupted"
];
function parseTranscriptFile(path, id, opts = {}) {
  return parseTranscript(readFileSync4(path, { encoding: "utf8", flag: "r" }), id, opts);
}
function parseTranscript(text, id, opts = {}) {
  const recs = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      recs.push(JSON.parse(line));
    } catch {
    }
  }
  let title;
  let leaf;
  const byUuid = /* @__PURE__ */ new Map();
  const children = /* @__PURE__ */ new Map();
  let lastUuid;
  for (const r of recs) {
    if (r.type === "custom-title" && r.customTitle) title = r.customTitle;
    else if (r.type === "ai-title" && r.aiTitle && !title) title = r.aiTitle;
    if (r.type === "last-prompt" && r.leafUuid) leaf = r.leafUuid;
    if (!r.uuid || r.isSidechain) continue;
    byUuid.set(r.uuid, r);
    const parent = r.parentUuid ?? r.logicalParentUuid;
    if (parent) children.set(parent, [...children.get(parent) ?? [], r.uuid]);
    lastUuid = r.uuid;
  }
  const activeLeaf = lastUuid ?? (leaf && byUuid.has(leaf) ? leaf : void 0);
  const chain = [];
  const seen = /* @__PURE__ */ new Set();
  for (let u = activeLeaf; u && byUuid.has(u) && !seen.has(u); ) {
    seen.add(u);
    const r = byUuid.get(u);
    chain.push(r);
    u = (r.parentUuid ?? r.logicalParentUuid) || void 0;
  }
  chain.reverse();
  const turns = [];
  const compactions = [];
  let cur;
  let cwd = "";
  const flush = () => {
    if (!cur) return;
    const { chars, fileSet, toolSet, ...t } = cur;
    turns.push({ ...t, files: [...fileSet], tools: [...toolSet], contextTokens: Math.round(chars / 4) });
    cur = void 0;
  };
  for (const r of chain) {
    if (r.cwd) cwd = r.cwd;
    if (r.type === "system" && r.subtype === "compact_boundary") {
      compactions.push({
        beforeTurn: turns.length + (cur ? 1 : 0) + 1,
        preTokens: r.compactMetadata?.preTokens,
        postTokens: r.compactMetadata?.postTokens
      });
      continue;
    }
    const promptText = realPromptText(r);
    if (promptText !== void 0) {
      flush();
      cur = {
        n: turns.length + 1,
        uuid: r.uuid,
        timestamp: r.timestamp ?? "",
        prompt: redact(promptText, opts),
        cwd: r.cwd ?? cwd,
        gitBranch: r.gitBranch ?? "",
        files: [],
        tools: [],
        contextTokens: 0,
        chars: promptText.length,
        fileSet: /* @__PURE__ */ new Set(),
        toolSet: /* @__PURE__ */ new Set()
      };
      continue;
    }
    if (!cur) continue;
    cur.chars += contentLength(r.message?.content);
    if (r.type === "assistant" && Array.isArray(r.message?.content)) {
      for (const b of r.message.content) {
        if (b?.type !== "tool_use" || !b.name) continue;
        cur.toolSet.add(b.name);
        const f = toolFile(b.input);
        if (f) cur.fileSet.add(redact(relativize(f, cur.cwd), opts));
      }
    }
  }
  flush();
  const turnByUuid = new Map(turns.map((t) => [t.uuid, t]));
  const forks = [];
  for (const [parent, kids] of children) {
    if (kids.length < 2 || !seen.has(parent)) continue;
    const activeKid = kids.find((k) => seen.has(k));
    const abandoned = kids.filter((k) => !seen.has(k)).map((k) => byUuid.get(k)).map((r) => r ? realPromptText(r) : void 0).filter((t) => t !== void 0).map((t) => redact(t, opts));
    if (!abandoned.length) continue;
    const at = activeKid ? turnByUuid.get(activeKid)?.n : void 0;
    forks.push({ atTurn: at ?? turns.length + 1, abandoned });
  }
  forks.sort((a, b) => a.atTurn - b.atTurn);
  return { id, title: title ? redact(title, opts) : void 0, cwd: redact(cwd, opts), turns, compactions, forks };
}
function realPromptText(r) {
  if (r.type !== "user" || r.isMeta || r.isSidechain || r.isCompactSummary) return void 0;
  const c = r.message?.content;
  let text;
  if (typeof c === "string") text = c;
  else if (Array.isArray(c)) {
    const blocks = c;
    if (!blocks.some((b) => b?.type === "text")) return void 0;
    text = blocks.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
  } else return void 0;
  const t = text.trim();
  if (!t || SYNTHETIC_PREFIXES.some((p) => t.startsWith(p))) return void 0;
  return t;
}
function contentLength(c) {
  if (typeof c === "string") return c.length;
  if (Array.isArray(c)) return c.reduce((n, b) => n + contentLength(b), 0);
  if (c && typeof c === "object") {
    const b = c;
    if (typeof b.text === "string") return b.text.length;
    if (b.input) return JSON.stringify(b.input).length;
    if (b.content !== void 0) return contentLength(b.content);
  }
  return 0;
}
function toolFile(input) {
  if (!input) return void 0;
  for (const k of ["file_path", "notebook_path", "path"]) {
    const v = input[k];
    if (typeof v === "string" && v.length < 1024) return v;
  }
  return void 0;
}
function relativize(p, cwd) {
  if (!cwd || !isAbsolute(p)) return p.replace(/\\/g, "/");
  const rel = relative(cwd, p).replace(/\\/g, "/");
  return rel.startsWith("..") ? `\u2026/${p.replace(/\\/g, "/").split("/").slice(-2).join("/")}` : rel;
}

// src/tree.ts
function isDrift(v, threshold) {
  if (v.relation === "correction") return false;
  if (v.source === "heuristic") return v.drift >= HEURISTIC_BAR;
  return (v.relation === "tangent" || v.relation === "new_task") && v.confidence >= threshold || v.drift >= 0.75;
}
function staysInBranch(v, threshold) {
  if (isDrift(v, threshold)) return true;
  const confidentlyOnGoal = ON_GOAL.has(v.relation) && v.confidence >= threshold && v.drift < 0.5;
  return v.followsPrev >= 0.7 && !confidentlyOnGoal;
}
function buildTree(s, verdicts, threshold, goal) {
  const branches = [];
  let open;
  const close = () => {
    if (!open) return;
    const turns = s.turns.slice(open.start - 1, open.end);
    const trigger = turns[0];
    const conf = open.vs.reduce((a, v) => a + Math.max(v.confidence, v.drift), 0) / open.vs.length;
    const contextTokens2 = turns.reduce((a, t) => a + t.contextTokens, 0);
    branches.push({
      id: `b${branches.length + 1}`,
      start: open.start,
      end: open.end,
      triggerPrompt: trigger.prompt,
      kind: open.vs[0].relation === "new_task" ? "new_task" : "tangent",
      label: labelFor(trigger, turns),
      confidence: Math.round(conf * 100) / 100,
      source: open.vs.every((v) => v.source === "jev") ? "jev" : "heuristic",
      contextTokens: contextTokens2,
      rereadTokens: contextTokens2 * laterRequests(s, open.end),
      recommended: "compact"
    });
    open = void 0;
  };
  verdicts.forEach((v, i) => {
    if (i === 0) return;
    if (open && staysInBranch(v, threshold)) {
      open.end = v.n;
      open.vs.push(v);
    } else {
      close();
      if (isDrift(v, threshold)) open = { start: v.n, end: v.n, vs: [v] };
    }
  });
  close();
  const last = s.turns.length;
  for (const b of branches) {
    b.recommended = b.end === last ? "rewind" : b.kind === "new_task" ? "handoff" : "compact";
  }
  const branchOf = /* @__PURE__ */ new Map();
  for (const b of branches) for (let n = b.start; n <= b.end; n++) branchOf.set(n, b.id);
  const contextTokens = s.turns.reduce((a, t) => a + t.contextTokens, 0);
  const driftTokens = branches.reduce((a, b) => a + b.contextTokens, 0);
  const sources = new Set(verdicts.slice(1).map((v) => v.source));
  return {
    sessionId: s.id,
    title: s.title,
    goal,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    detector: sources.size > 1 ? "mixed" : sources.has("jev") ? "jev" : "heuristic",
    turns: s.turns.map((t, i) => ({
      n: t.n,
      prompt: t.prompt,
      files: t.files,
      contextTokens: t.contextTokens,
      timestamp: t.timestamp,
      relation: verdicts[i]?.relation ?? "continues",
      drift: Math.round((verdicts[i]?.drift ?? 0) * 100) / 100,
      branch: branchOf.get(t.n)
    })),
    branches,
    compactions: s.compactions,
    forks: s.forks,
    totals: {
      turns: s.turns.length,
      contextTokens,
      driftTokens,
      driftShare: contextTokens ? Math.round(driftTokens / contextTokens * 1e3) / 1e3 : 0,
      rereadTokens: branches.reduce((a, b) => a + b.rereadTokens, 0)
    }
  };
}
function laterRequests(s, end) {
  const stop = s.compactions.find((c) => c.beforeTurn > end)?.beforeTurn ?? s.turns.length + 1;
  return Math.max(0, stop - end - 1);
}
function labelFor(trigger, turns) {
  const words2 = trigger.prompt.replace(/\s+/g, " ").trim();
  const head = words2.length > 80 ? words2.slice(0, 80) + "\u2026" : words2;
  const counts = /* @__PURE__ */ new Map();
  for (const t of turns) for (const f of t.files) if (f.split("/").pop()) counts.set(f, (counts.get(f) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f]) => f.split("/").pop());
  return top.length ? `${head} [${top.join(", ")}]` : head;
}

// src/cli.ts
function parseArgs(argv) {
  const [cmd = "help", ...rest] = argv;
  const pos = [];
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const name = a.slice(2);
      const next = rest[i + 1];
      if (["session", "cwd", "data"].includes(name) && next !== void 0) {
        flags[name] = next;
        i++;
      } else flags[name] = true;
    } else pos.push(a);
  }
  return { cmd, pos, flags };
}
function applyDataFlag(v) {
  if (typeof v !== "string" || !v || v.includes("${") || !isAbsolute2(v)) return;
  process.env.CLAUDE_PLUGIN_DATA = v;
}
function sessionFlag(a) {
  const v = typeof a.flags.session === "string" ? a.flags.session : a.pos[0] ?? "latest";
  return v.includes("${") ? "latest" : v;
}
var out = (s) => process.stdout.write(s.endsWith("\n") ? s : s + "\n");
async function main(argv) {
  const a = parseArgs(argv);
  applyDataFlag(a.flags.data);
  const cwd = typeof a.flags.cwd === "string" && isAbsolute2(a.flags.cwd) ? a.flags.cwd : process.cwd();
  switch (a.cmd) {
    case "map":
      return cmdMap(a, cwd);
    case "snip":
      return cmdSnip(a, cwd);
    case "list":
      return cmdList(cwd);
    case "setup":
      return cmdSetup();
    case "sweep": {
      const removed = sweepAll();
      out(removed.length ? `\u{1F9F9} Removed: ${removed.join(", ")}. Your .env was kept.` : "Nothing to remove.");
      return 0;
    }
    case "hook":
      return cmdHook(a.pos[0] ?? "");
    default:
      out("Usage: secateurs map|snip|setup|list|sweep|hook  (see README)");
      return a.cmd === "help" ? 0 : 1;
  }
}
async function cmdMap(a, cwd) {
  const cfg = loadConfig();
  enforceRetention(cfg.retentionDays);
  const file = resolveSession(sessionFlag(a), cwd);
  const session = parseTranscriptFile(file.path, file.id, { redactPaths: cfg.redactPaths });
  if (session.turns.length < 2) {
    out(`Session ${file.id} has ${session.turns.length} prompt(s) \u2014 nothing to map yet.`);
    return 0;
  }
  if (a.flags.preview) {
    out(`Preview \u2014 this is exactly what Secateurs would send to Jev (${cfg.model}) for the first prompts.`);
    out(`Only redacted user prompts and relative file paths are included. Nothing has been sent.
`);
    for (const p of previewPayloads(session, cfg.model)) out(p + "\n");
    out(cfg.jevEnabled ? "Jev is ENABLED." : "Jev is DISABLED (needs TYPESAFE_API_KEY and SECATEURS_SEND_TO_JEV=true in .env).");
    return 0;
  }
  const client = cfg.jevEnabled ? createJevClient(cfg) : void 0;
  const { verdicts, jevErrors } = await judgeSession(session, cfg, { client });
  const tree = buildTree(session, verdicts, cfg.threshold, sessionGoal(session));
  const base = join7(dataSubdir("maps"), session.id);
  writePrivate(`${base}.json`, JSON.stringify(tree));
  writePrivate(`${base}.html`, renderHtml(tree));
  out(renderText(tree));
  out(`
Map: ${base}.html`);
  if (!cfg.jevEnabled) {
    out(
      cfg.hasApiKey ? 'Detector: local heuristic. Your Jev key is set but SECATEURS_SEND_TO_JEV is not "true" \u2014 nothing was sent.' : "Detector: local heuristic (no network). Add TYPESAFE_API_KEY and SECATEURS_SEND_TO_JEV=true to .env for Jev."
    );
  }
  if (jevErrors) out(`\u26A0 ${jevErrors} Jev call(s) failed; those prompts used the local heuristic.`);
  if (!a.flags["no-open"]) openFile(`${base}.html`);
  return 0;
}
function cmdSnip(a, cwd) {
  const ids = a.pos.filter((p) => /^[bp]\d+$/.test(p));
  const routeArg = a.pos.find((p) => ["rewind", "compact", "handoff"].includes(p));
  if (!ids.length) {
    out("Usage: /secateurs:snip <id> [rewind|compact|handoff]   e.g. /secateurs:snip b2 (a whole branch) or /secateurs:snip p7 (one prompt)");
    return 1;
  }
  const file = resolveSession(typeof a.flags.session === "string" && !a.flags.session.includes("${") ? a.flags.session : "latest", cwd);
  const mapFile = join7(dataSubdir("maps"), `${file.id}.json`);
  if (!existsSync6(mapFile)) {
    out("No drift map for this session yet. Run /secateurs:map first.");
    return 1;
  }
  const tree = JSON.parse(readFileSync5(mapFile, "utf8"));
  const route = routeArg ?? findTarget(tree, ids[0]).recommended;
  out(snip(tree, ids, route, cwd));
  return 0;
}
function cmdSetup() {
  const file = join7(dataDir(), ".env");
  const created = !existsSync6(file);
  if (created) {
    const tpl = join7(pluginRoot(), ".env.example");
    writePrivate(file, existsSync6(tpl) ? readFileSync5(tpl, "utf8") : "TYPESAFE_API_KEY=\nSECATEURS_SEND_TO_JEV=false\n");
  }
  let status;
  try {
    const cfg = loadConfig();
    status = cfg.jevEnabled ? "Jev is ON: drift is judged by meaning, not just shared words." : cfg.hasApiKey ? 'Jev is OFF: your key is set, but SECATEURS_SEND_TO_JEV is not "true", so nothing is sent.' : "Jev is OFF: Secateurs uses the local detector (offline, compares words only).";
  } catch (e) {
    status = `\u26A0 ${e.message}`;
  }
  out(
    [
      created ? `\u2714 Created your settings file:` : `Your settings file already exists (left unchanged):`,
      `   ${file}`,
      "",
      status,
      "",
      "Secateurs works without any setup. To turn on Jev, the smarter online detector, open that file and set:",
      "   TYPESAFE_API_KEY=<your key from https://console.typesafe.ai/keys>",
      "   SECATEURS_SEND_TO_JEV=true",
      "The second line is your consent: until it says exactly true, nothing leaves your computer.",
      "Only redacted prompts and relative file paths are ever sent. /secateurs:map --preview shows exactly what.",
      process.platform === "win32" ? "" : `Keep the file private: chmod 600 "${file}"`
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n")
  );
  return 0;
}
function cmdList(cwd) {
  const dir = findProjectDir(cwd);
  const files = dir ? listSessionFiles(dir).slice(0, 15) : [];
  if (!files.length) {
    out("No sessions found for this folder.");
    return 0;
  }
  for (const f of files) out(`${f.id}  ${new Date(f.mtimeMs).toISOString().slice(0, 16).replace("T", " ")}  ${Math.round(f.size / 1024)} KB`);
  return 0;
}
function openFile(path) {
  const [cmd, args] = process.platform === "win32" ? ["explorer.exe", [path]] : process.platform === "darwin" ? ["open", [path]] : ["xdg-open", [path]];
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore", shell: false }).on("error", () => {
    }).unref();
  } catch {
  }
}
async function readStdin() {
  const chunks = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += c.length;
    if (size > 1e6) break;
    chunks.push(c);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  return parsed && typeof parsed === "object" ? parsed : {};
}
async function cmdHook(event) {
  try {
    const input = await readStdin();
    const cwd = typeof input.cwd === "string" && isAbsolute2(input.cwd) ? input.cwd : process.cwd();
    if (event === "session-start") hookSessionStart(input, cwd);
    else if (event === "pre-compact") hookPreCompact(input, cwd);
    else if (event === "user-prompt") await hookUserPrompt(input, cwd);
  } catch {
  }
  return 0;
}
function hookSessionStart(input, cwd) {
  if (input.source !== "startup" && input.source !== "clear") return;
  const body = readVerified(handoffPath(cwd), { purpose: "handoff", cwd });
  if (!body) return;
  out(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: body } }));
}
function hookPreCompact(input, cwd) {
  if (!input.session_id || !isUuid(input.session_id)) return;
  const body = readVerified(steerPath(input.session_id), { purpose: "steer", cwd, sessionId: input.session_id });
  if (body) out(body);
}
async function hookUserPrompt(input, cwd) {
  const cfg = loadConfig();
  if (!cfg.nudge || !cfg.jevEnabled || typeof input.prompt !== "string" || !input.transcript_path) return;
  const path = confinedTranscript(input.transcript_path);
  if (!path) return;
  const session = parseTranscriptFile(path, input.session_id ?? "live", { redactPaths: cfg.redactPaths });
  if (session.turns.length < 2) return;
  const { redact: redact2 } = await Promise.resolve().then(() => (init_redact(), redact_exports));
  const candidate = { n: session.turns.length + 1, uuid: "live", timestamp: "", prompt: redact2(input.prompt, { redactPaths: cfg.redactPaths }), cwd, gitBranch: "", files: [], tools: [], contextTokens: 0 };
  const s2 = { ...session, turns: [...session.turns, candidate] };
  const goal = sessionGoal(s2);
  const answers = await createJevClient(cfg).decide(buildState(s2, s2.turns.length - 1, goal), QUESTIONS, { sessionId: session.id, timeoutMs: 1500 });
  const v = fromJev(candidate, answers, computeSignals(candidate, session.turns.at(-1), words(goal), /* @__PURE__ */ new Set()));
  if (!isDrift(v, cfg.threshold)) return;
  const what = v.relation === "new_task" ? "a new task" : "a tangent";
  out(JSON.stringify({ systemMessage: `\u2702 Secateurs: this looks like ${what} from "${goal.slice(0, 80)}". Consider /branch or a new session; /secateurs:map shows the full picture.` }));
}
function confinedTranscript(p) {
  try {
    const real = realpathSync3(p);
    return real.startsWith(realpathSync3(projectsDir()) + sep4) && real.endsWith(".jsonl") ? real : void 0;
  } catch {
    return void 0;
  }
}
main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(`secateurs: ${e.message}
`);
    process.exit(1);
  }
);
export {
  parseArgs
};
