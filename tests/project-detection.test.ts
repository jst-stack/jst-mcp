import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { JstServices } from "../src/application/services.js";
import { NodeProjectAccess } from "../src/infrastructure/adapters.js";
import type { CommandResult, CommandRunner } from "../src/application/ports.js";

class SilentRunner implements CommandRunner {
  async run(): Promise<CommandResult> {
    return { exitCode: 0, stderr: "", stdout: "", timedOut: false };
  }
}

async function writeProject(dir: string, marker: string): Promise<void> {
  await mkdir(resolve(dir, "skills", "frontend-architecture"), { recursive: true });
  await writeFile(resolve(dir, marker), "export default {}\n");
  await writeFile(resolve(dir, "skills", "frontend-architecture", "SKILL.md"), "## Ownership\n\nBody.\n");
  await writeFile(
    resolve(dir, "package.json"),
    JSON.stringify({
      name: "fixture",
      scripts: { "create:slice": "node scripts/create-slice.mjs", check: "npm run validate" },
      devDependencies: { "@jst-stack/eslint-plugin": "^0.5.3" },
    }),
  );
}

describe("project detection", () => {
  it("names the missing markers and reports no modified files", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "jst-detect-"));
    try {
      await mkdir(resolve(root, "nested"), { recursive: true });
      const services = new JstServices(new SilentRunner(), new NodeProjectAccess(), root);
      await expect(services.startTask({ brief: "x", projectRoot: "nested" })).rejects.toThrow(
        /missing jst\.config\.ts/u,
      );
      await expect(services.startTask({ brief: "x", projectRoot: "nested" })).rejects.toThrow(
        /No files were modified\./u,
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("resolves a nested JST project to its own root instead of the enclosing one", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "jst-detect-"));
    try {
      await writeProject(root, "jst.config.ts");
      await writeProject(resolve(root, "packages", "inner"), "jst.config.ts");
      const services = new JstServices(new SilentRunner(), new NodeProjectAccess(), root);
      const result = await services.startTask({ brief: "update the docs", projectRoot: "packages/inner" });
      expect(result.project.root).toBe(resolve(await realpath(root), "packages", "inner"));
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("suggests the nearest JST root and command when started in a subdirectory", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "jst-detect-"));
    try {
      await writeProject(root, "jst.config.ts");
      await mkdir(resolve(root, "src", "features"), { recursive: true });
      const services = new JstServices(new SilentRunner(), new NodeProjectAccess(), root);
      const real = await realpath(root);
      await expect(services.startTask({ brief: "x", projectRoot: "src/features" })).rejects.toThrow(
        `Nearest JST root: ${real}`,
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});

interface DetectionFixture {
  description: string;
  files: Record<string, string>;
  start: string;
  expected: {
    outcome: "ok" | "error";
    root?: string;
    missing?: string[];
    nearestRoot?: string | null;
  };
}

const FIXTURE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "project-detection");

async function fixtureNames(): Promise<string[]> {
  return (await readdir(FIXTURE_ROOT, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function materialize(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const target = resolve(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

describe("project detection fixtures", () => {
  it("declares a fixture for every detection scenario", async () => {
    expect(await fixtureNames()).toEqual([
      "inside-parent-repo",
      "nested-project",
      "outside-project",
    ]);
  });

  it("matches the declared outcome for every fixture", async () => {
    for (const name of await fixtureNames()) {
      await assertFixture(name);
    }
  });
});

async function assertFixture(name: string): Promise<void> {
    const fixture = JSON.parse(
      await readFile(resolve(FIXTURE_ROOT, name, "fixture.json"), "utf8"),
    ) as DetectionFixture;
    const root = await mkdtemp(resolve(tmpdir(), "jst-detect-fixture-"));
    try {
      await materialize(root, fixture.files);
      const real = await realpath(root);
      const services = new JstServices(new SilentRunner(), new NodeProjectAccess(), real);
      if (fixture.expected.outcome === "ok") {
        const result = await services.startTask({ brief: "x", projectRoot: fixture.start });
        expect(result.project.root).toBe(resolve(real, fixture.expected.root ?? "."));
        return;
      }
      let detection: Record<string, unknown> | undefined;
      try {
        await services.startTask({ brief: "x", projectRoot: fixture.start });
      } catch (error) {
        detection = (error as { detection?: Record<string, unknown> }).detection;
      }
      expect(detection).toBeDefined();
      expect(detection?.missing, name).toEqual(fixture.expected.missing);
      expect(detection?.modifiedFiles).toEqual([]);
      const nearest = fixture.expected.nearestRoot;
      expect(detection?.nearestRoot).toBe(
        nearest === null || nearest === undefined ? null : resolve(real, nearest),
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
}
