/**
 * env.ts — loads Secateurs settings from the environment and `.env` files.
 *
 * What: a tiny, dependency-free `.env` reader plus the safety checks around it.
 * Why:  the user keeps their TypeSafe (Jev) API key in `.env`. That key is the one
 *       real secret this plugin handles, so loading it is security-critical:
 *         - only known keys are accepted (no surprise variables leak in),
 *         - `$VAR` references are NOT expanded (no indirection tricks),
 *         - a world-readable or git-tracked `.env` is refused.
 * How it helps: the rest of the code receives a typed `Config`. The API key is
 *       hidden behind a non-enumerable getter, so `JSON.stringify(config)`,
 *       `console.log(config)` or an error dump can never print it.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { dataDir, pluginRoot } from "./paths.ts";

/** The only keys Secateurs reads. Anything else in `.env` is ignored. */
const KNOWN_KEYS = [
  "TYPESAFE_API_KEY",
  "SECATEURS_SEND_TO_JEV",
  "SECATEURS_JEV_MODEL",
  "SECATEURS_DRIFT_THRESHOLD",
  "SECATEURS_NUDGE",
  "SECATEURS_REDACT_PATHS",
  "SECATEURS_RETENTION_DAYS",
] as const;
type Key = (typeof KNOWN_KEYS)[number];

/** Effective settings. Read-only so nothing can flip the consent gate after loading. */
export interface Config {
  /** True only when the user explicitly consented AND a key exists. Gate for all egress. */
  readonly jevEnabled: boolean;
  readonly sendToJev: boolean;
  readonly hasApiKey: boolean;
  readonly model: string;
  readonly threshold: number;
  readonly nudge: boolean;
  readonly redactPaths: boolean;
  readonly retentionDays: number;
  /** Where the .env was found (for diagnostics; never its contents). */
  readonly envFile?: string;
  /** Returns the API key. Non-enumerable: invisible to JSON/console/inspection. */
  readonly apiKey: () => string | undefined;
}

/**
 * Parse `.env` text. Supports `KEY=value`, quotes, `# comments` and `export KEY=`.
 * SECURITY: no variable expansion, and unknown keys are dropped.
 */
export function parseDotenv(text: string): Partial<Record<Key, string>> {
  const out: Partial<Record<Key, string>> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1] as Key;
    if (!KNOWN_KEYS.includes(key)) continue;
    let value = m[2] ?? "";
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      // Strip trailing inline comment for unquoted values: KEY=abc  # note
      value = value.replace(/\s+#.*$/, "");
    }
    out[key] = value.trim();
  }
  return out;
}

/** Resolve to the canonical long path (expands 8.3 short names and links); falls back to resolve(). */
function realPath(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return resolve(p);
  }
}

/**
 * Refuse a `.env` that could expose the key.
 * SECURITY:
 *  - POSIX: group/other permission bits must be clear (chmod 600), like ssh does for keys.
 *  - Windows: file must live under the user profile (whose default ACL is private).
 *  - Any OS: if the file sits in a git work tree, git must ignore it — otherwise the key
 *    is one `git add .` away from being pushed to GitHub.
 */
export function assertEnvFileSafe(file: string): void {
  const st = statSync(file);
  if (process.platform !== "win32") {
    if ((st.mode & 0o077) !== 0) {
      throw new Error(`${file} is readable by other users. Run: chmod 600 "${file}"`);
    }
  } else {
    // Compare real long paths: the same folder can be spelled with 8.3 short names
    // (C:\Users\RUNNER~1\...) or through a junction, which a string compare would reject.
    const home = realPath(homedir()).toLowerCase() + sep;
    if (!realPath(file).toLowerCase().startsWith(home)) {
      throw new Error(`${file} must be inside your user profile folder.`);
    }
  }
  try {
    // check-ignore exits 0 = ignored, 1 = NOT ignored, 128 = not a git repo.
    const real = realPath(file);
    execFileSync("git", ["check-ignore", "-q", real], { cwd: dirname(real), stdio: "ignore", timeout: 3000 });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 1) {
      throw new Error(`${file} is inside a git repository but not git-ignored. Add ".env" to .gitignore first.`);
    }
    // 128 / git missing / timeout → not a repo or can't tell; nothing to protect against.
  }
}

/**
 * Build the effective config.
 * Precedence (first wins, per key): real env → ${CLAUDE_PLUGIN_DATA}/.env → plugin-root/.env.
 * Why this order: env vars let CI/power users override; the data-dir .env survives plugin
 * updates (the plugin root is replaced on every version); the root .env serves local dev.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const files = [join(dataDir(), ".env"), join(pluginRoot(), ".env")];
  const merged: Partial<Record<Key, string>> = {};
  let envFile: string | undefined;
  for (const f of files.reverse()) {
    // reversed so the higher-precedence file overwrites the lower one
    if (!existsSync(f)) continue;
    assertEnvFileSafe(f);
    Object.assign(merged, parseDotenv(readFileSync(f, "utf8")));
    envFile = f;
  }
  for (const k of KNOWN_KEYS) {
    const v = env[k];
    if (v !== undefined && v !== "") merged[k] = v;
  }

  const key = merged.TYPESAFE_API_KEY || undefined;
  const sendToJev = merged.SECATEURS_SEND_TO_JEV === "true"; // SECURITY: exact opt-in, not truthy-ish
  const num = (v: string | undefined, d: number, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
  };

  const cfg = {
    jevEnabled: sendToJev && !!key,
    sendToJev,
    hasApiKey: !!key,
    model: /^[a-z0-9.\-]+$/i.test(merged.SECATEURS_JEV_MODEL ?? "") ? merged.SECATEURS_JEV_MODEL! : "jev-1.14.0",
    threshold: num(merged.SECATEURS_DRIFT_THRESHOLD, 0.6, 0.05, 0.99),
    nudge: merged.SECATEURS_NUDGE === "true",
    redactPaths: merged.SECATEURS_REDACT_PATHS !== "false",
    retentionDays: num(merged.SECATEURS_RETENTION_DAYS, 30, 1, 3650),
    envFile,
  } as Config;
  // SECURITY: non-enumerable so the key never appears in serialisation or logs.
  Object.defineProperty(cfg, "apiKey", { value: () => key, enumerable: false });
  return cfg;
}
