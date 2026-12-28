import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CommandRunner } from "./ports.js";

export type GateCheckName =
  | "architecture"
  | "quality"
  | "consistency"
  | "dead-code"
  | "artifact"
  | "budgets"
  | "e2e"
  | "project";

export interface GateCheck {
  name: GateCheckName;
  script: string;
  status: "passed" | "failed" | "missing";
  exitCode: number | null;
  timedOut: boolean;
  summary: string;
  truncated: boolean;
}

export interface DeadCodeBreakdown {
  unusedFiles: string[];
  unusedExports: string[];
  unusedTypes: string[];
}

export interface ExceptionRecord {
  id: string;
  rule: string;
  file: string;
  owner: string;
  reason: string;
  expiresAt: string;
  active: boolean;
  expired: boolean;
}

export interface SuppressedViolation {
  rule: string;
  file: string;
  resolved: boolean;
  exceptionId?: string;
}

export interface GateReport {
  ok: boolean;
  checks: GateCheck[];
  deadCode: DeadCodeBreakdown;
  disabledRules: string[];
  activeExceptions: ExceptionRecord[];
  expiredExceptions: ExceptionRecord[];
  suppressed: SuppressedViolation[];
  summary: { total: number; passed: number; failed: number; missing: number };
}

const CHECKS: { name: GateCheckName; script: string }[] = [
  { name: "architecture", script: "lint:architecture" },
  { name: "quality", script: "lint" },
  { name: "consistency", script: "check:policy" },
  { name: "dead-code", script: "knip" },
  { name: "artifact", script: "lint:artifact" },
  { name: "budgets", script: "lint:budgets" },
  { name: "e2e", script: "test:e2e" },
  { name: "project", script: "check:projects" },
];

const SUMMARY_LIMIT = 4_000;

export function selectGateChecks(scripts: Record<string, string>): { name: GateCheckName; script: string }[] {
  return CHECKS.filter((check) => typeof scripts[check.script] === "string");
}

function bound(stdout: string, stderr: string): { summary: string; truncated: boolean } {
  const combined = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n") || "(no output)";
  if (combined.length <= SUMMARY_LIMIT) {
    return { summary: combined, truncated: false };
  }
  return {
    summary: `[output truncated, showing last ${SUMMARY_LIMIT} chars]\n...${combined.slice(-SUMMARY_LIMIT)}`,
    truncated: true,
  };
}

export async function runAggregatedGate(
  runner: CommandRunner,
  root: string,
  scripts: Record<string, string>,
  options: { timeoutMs?: number; cwd?: string } = {},
): Promise<GateReport> {
  const selected = selectGateChecks(scripts);
  const missing: GateCheck[] = CHECKS.filter((check) => !selected.some((item) => item.name === check.name)).map(
    (check) => ({
      exitCode: null,
      name: check.name,
      script: check.script,
      status: "missing",
      summary: `script "${check.script}" is not defined`,
      timedOut: false,
      truncated: false,
    }),
  );
  const results = await Promise.all(
    selected.map(async (check) => {
      const result = await runner.run("npm", ["run", check.script], {
        cwd: options.cwd ?? root,
        timeoutMs: options.timeoutMs,
      });
      const bounded = bound(result.stdout, result.stderr);
      const checkResult: GateCheck = {
        exitCode: result.exitCode,
        name: check.name,
        script: check.script,
        status: result.exitCode === 0 ? "passed" : "failed",
        summary: bounded.summary,
        timedOut: result.timedOut,
        truncated: bounded.truncated,
      };
      return checkResult;
    }),
  );
  const checks = [...results, ...missing];
  const deadCode = parseDeadCode(checks.find((check) => check.name === "dead-code")?.summary ?? "");
  const disabledRules = parseDisabledRules(checks);
  const exceptions = loadExceptionRecords(root);
  const suppressed = buildSuppressed(disabledRules, exceptions.active);
  const summary = {
    failed: checks.filter((check) => check.status === "failed").length,
    missing: checks.filter((check) => check.status === "missing").length,
    passed: checks.filter((check) => check.status === "passed").length,
    total: checks.length,
  };
  return {
    activeExceptions: exceptions.active,
    checks,
    deadCode,
    disabledRules,
    expiredExceptions: exceptions.expired,
    ok: summary.failed === 0 && summary.missing === 0 && suppressed.every((item) => item.resolved),
    summary,
    suppressed,
  };
}

export function parseDeadCode(summary: string): DeadCodeBreakdown {
  const breakdown: DeadCodeBreakdown = { unusedExports: [], unusedTypes: [], unusedFiles: [] };
  const classification = (line: string): keyof DeadCodeBreakdown => {
    if (/unused type|\.types\.|\binterface\b/iu.test(line)) {
      return "unusedTypes";
    }
    if (/unused export/iu.test(line)) {
      return "unusedExports";
    }
    return "unusedFiles";
  };
  for (const raw of summary.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!/^\S.*\.(?:[cm]?[jt]sx?)/u.test(line)) {
      continue;
    }
    const match = /([^\s:]+\.(?:[cm]?[jt]sx?))/u.exec(line);
    if (!match) {
      continue;
    }
    breakdown[classification(line)].push(match[1]!);
  }
  return breakdown;
}

export function parseDisabledRules(checks: GateCheck[]): string[] {
  const rules = new Set<string>();
  const pattern = /(?:disabled rule|rule disabled|eslint-disable[^:\n]*:)[\s:]*([\w@/-]+)/giu;
  for (const check of checks) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(check.summary)) !== null) {
      if (match[1]) {
        rules.add(match[1]);
      }
    }
  }
  return [...rules].sort();
}

export function buildSuppressed(disabledRules: string[], records: ExceptionRecord[]): SuppressedViolation[] {
  return disabledRules.map((rule) => {
    const active = records.find((record) => record.rule === rule && record.active && !record.expired);
    return active
      ? { exceptionId: active.id, file: active.file, resolved: true, rule }
      : { file: "", resolved: false, rule };
  });
}

export function loadExceptionRecords(root: string): { active: ExceptionRecord[]; expired: ExceptionRecord[] } {
  const list = readExceptionList(resolve(root, "jst-exceptions.json"));
  const now = Date.now();
  const active: ExceptionRecord[] = [];
  const expired: ExceptionRecord[] = [];
  for (const item of list) {
    const entry = toExceptionRecord(item, now);
    if (!entry) {
      continue;
    }
    if (entry.expired) {
      expired.push(entry);
    } else {
      active.push(entry);
    }
  }
  return { active, expired };
}

function readExceptionList(file: string): unknown[] {
  if (!existsSync(file)) {
    return [];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (Array.isArray(raw)) {
    return raw;
  }
  return asRecord(raw)?.exceptions instanceof Array ? (raw as { exceptions: unknown[] }).exceptions : [];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function toExceptionRecord(item: unknown, now: number): ExceptionRecord | undefined {
  const record = asRecord(item);
  if (!record) {
    return undefined;
  }
  const expiresAt = text(record.expiresAt);
  const isExpired = expiresAt ? Date.parse(expiresAt) < now : true;
  return {
    active: !isExpired,
    expired: isExpired,
    expiresAt,
    file: text(record.file),
    id: text(record.id, `${String(record.rule)}:${String(record.file)}`),
    owner: text(record.owner),
    reason: text(record.reason),
    rule: text(record.rule),
  };
}


