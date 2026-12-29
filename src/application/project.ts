import { dirname, isAbsolute, relative, resolve } from "node:path";
import { ProjectError } from "../domain/contracts.js";
import type { ProjectAccess } from "./ports.js";
import type { JstProject } from "./check.js";
import {
  hasJstDependency,
  missingMarkers,
  PROJECT_MARKERS,
} from "../domain/projectMarker.js";
import { packageVersions } from "../domain/projectStack.js";

export interface ProjectDetection {
  code: "INVALID_PROJECT";
  cwd: string;
  nearestRoot: string | null;
  candidates: string[];
  missing: string[];
  command: string | null;
  modifiedFiles: [];
}

export async function requireJstProject(
  project: ProjectAccess,
  cwd: string,
  projectRoot: string,
): Promise<JstProject> {
  const root = await resolveWorkspaceRoot(project, cwd, projectRoot);
  const missing = await markersMissingAt(project, root);
  if (missing.length > 0) {
    throw await detectionError(project, cwd, root, missing);
  }
  const record = await readManifest(project, root);
  const scripts = readScripts(root, record);
  const packageManager =
    typeof record.packageManager === "string" && record.packageManager.startsWith("pnpm@")
      ? "pnpm"
      : "npm";
  return {
    root,
    scripts,
    name: typeof record.name === "string" ? record.name : "jst-project",
    packageManager,
    dependencies: packageVersions(record.dependencies),
    devDependencies: packageVersions(record.devDependencies),
  };
}

async function markersMissingAt(project: ProjectAccess, root: string): Promise<string[]> {
  let record: Record<string, unknown> = {};
  let hasManifest = true;
  try {
    const manifest = await project.readPackageJson(root);
    if (typeof manifest !== "object" || manifest === null) {
      hasManifest = false;
    } else {
      record = manifest as Record<string, unknown>;
    }
  } catch {
    hasManifest = false;
  }
  let hasPolicy = true;
  try {
    await project.readTextFile(resolve(root, PROJECT_MARKERS.policy));
  } catch {
    hasPolicy = false;
  }
  let hasSkill = true;
  try {
    await project.readTextFile(resolve(root, PROJECT_MARKERS.skill));
  } catch {
    hasSkill = false;
  }
  const scripts = record.scripts;
  return missingMarkers({
    hasJstDependency: hasManifest && hasJstDependency(record),
    hasManifest,
    hasPolicy,
    hasSkill,
    scripts:
      typeof scripts === "object" && scripts !== null ? Object.keys(scripts as Record<string, unknown>) : [],
  });
}

async function detectionError(
  project: ProjectAccess,
  cwd: string,
  requested: string,
  missing: string[],
): Promise<ProjectError> {
  const candidates: string[] = [];
  let nearestRoot: string | null = null;
  let current = requested;
  for (;;) {
    candidates.push(current);
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  for (const candidate of candidates) {
    if (candidate === requested) {
      continue;
    }
    if ((await markersMissingAt(project, candidate)).length === 0) {
      nearestRoot = candidate;
      break;
    }
  }
  const command = nearestRoot ? `cd ${nearestRoot} && jst_check` : null;
  const detection: ProjectDetection = {
    candidates,
    code: "INVALID_PROJECT",
    command,
    cwd,
    missing,
    modifiedFiles: [],
    nearestRoot,
  };
  const parts = [
    `Not a JST project (${requested}): missing ${missing.join(", ")}.`,
    nearestRoot
      ? `Nearest JST root: ${nearestRoot}. Run: ${command}`
      : "No JST project root found in any enclosing directory.",
    `Candidates: ${candidates.join(", ")}.`,
    "No files were modified.",
  ];
  const error = new ProjectError(parts.join(" "));
  (error as ProjectError & { detection?: ProjectDetection }).detection = detection;
  return error;
}

async function resolveWorkspaceRoot(
  project: ProjectAccess,
  cwd: string,
  projectRoot: string,
): Promise<string> {
  const candidate = resolve(cwd, projectRoot);
  if (!(await project.isDirectory(candidate))) {
    throw new ProjectError(`Project root is not a directory: ${candidate}`);
  }
  const [workspaceRoot, root] = await Promise.all([
    project.realPath(cwd),
    project.realPath(candidate),
  ]);
  const workspaceRelativePath = relative(workspaceRoot, root);
  if (
    workspaceRelativePath === ".." ||
    workspaceRelativePath.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) ||
    isAbsolute(workspaceRelativePath)
  ) {
    throw new ProjectError(`Project root must stay inside the MCP workspace: ${workspaceRoot}`);
  }
  return root;
}

async function readManifest(project: ProjectAccess, root: string): Promise<Record<string, unknown>> {
  let manifest: unknown;
  try {
    manifest = await project.readPackageJson(root);
  } catch {
    throw new ProjectError(`package.json not found at ${root}`);
  }
  if (typeof manifest !== "object" || manifest === null) {
    throw new ProjectError(`Invalid package.json at ${root}`);
  }
  return manifest as Record<string, unknown>;
}

function readScripts(root: string, record: Record<string, unknown>): Record<string, string> {
  const scripts = record.scripts;
  if (typeof scripts !== "object" || scripts === null) {
    throw new ProjectError(`No "scripts" section in ${root}/package.json`);
  }
  return scripts as Record<string, string>;
}

