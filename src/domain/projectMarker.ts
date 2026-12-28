import { SKILL_RELATIVE_PATH } from "./operational.js";

export const POLICY_MARKER = "jst.config.ts";
export const REQUIRED_SCRIPTS = ["create:slice", "check"] as const;

export interface ProjectMarkers {
  policy: string;
  skill: string;
  packageManifest: string;
  dependencyPrefix: string;
  requiredScripts: readonly string[];
}

export const PROJECT_MARKERS: ProjectMarkers = Object.freeze({
  policy: POLICY_MARKER,
  skill: SKILL_RELATIVE_PATH,
  packageManifest: "package.json",
  dependencyPrefix: "@jst-stack/",
  requiredScripts: REQUIRED_SCRIPTS,
});

export interface MarkerEvidence {
  hasPolicy: boolean;
  hasSkill: boolean;
  hasManifest: boolean;
  hasJstDependency: boolean;
  scripts: string[];
}

export function missingMarkers(evidence: MarkerEvidence): string[] {
  const missing: string[] = [];
  if (!evidence.hasPolicy) {
    missing.push(PROJECT_MARKERS.policy);
  }
  if (!evidence.hasManifest) {
    missing.push(PROJECT_MARKERS.packageManifest);
  } else {
    if (!evidence.hasJstDependency) {
      missing.push(`${PROJECT_MARKERS.packageManifest} dependency ${PROJECT_MARKERS.dependencyPrefix}*`);
    }
    for (const script of PROJECT_MARKERS.requiredScripts) {
      if (!evidence.scripts.includes(script)) {
        missing.push(`${PROJECT_MARKERS.packageManifest} script "${script}"`);
      }
    }
  }
  if (!evidence.hasSkill) {
    missing.push(PROJECT_MARKERS.skill);
  }
  return missing;
}

export function hasJstDependency(record: Record<string, unknown>): boolean {
  for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
    const value = record[field];
    if (typeof value !== "object" || value === null) {
      continue;
    }
    for (const name of Object.keys(value as Record<string, unknown>)) {
      if (name.startsWith(PROJECT_MARKERS.dependencyPrefix)) {
        return true;
      }
    }
  }
  return false;
}

