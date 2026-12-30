import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { JstServices } from "../src/application/services.js";
import { parseSections } from "../src/domain/markdown.js";
import type { RecipeName } from "../src/domain/contracts.js";
import type { CommandResult, CommandRunner, ProjectAccess } from "../src/application/ports.js";

const templateRoot = resolve(process.cwd(), "..", "js-template");
const contractPath = resolve(templateRoot, "docs", "reference", "skill-contract.json");
const skillPath = resolve(templateRoot, "skills", "frontend-architecture", "SKILL.md");
const hasContract = existsSync(contractPath) && existsSync(skillPath);

interface SkillContract {
  sections: string[];
  recipes: string[];
}

const skillMarkdown = hasContract ? readFileSync(skillPath, "utf8") : "";

class SkillProject implements ProjectAccess {
  async readPackageJson(): Promise<unknown> {
    return {
      name: "fixture",
      scripts: { "create:slice": "node scripts/create-slice.mjs", check: "npm run validate" },
      devDependencies: { "@jst-stack/eslint-plugin": "^0.5.3" },
    };
  }
  async isDirectory(): Promise<boolean> {
    return true;
  }
  async realPath(path: string): Promise<string> {
    return path;
  }
  async readTextFile(): Promise<string> {
    return skillMarkdown;
  }
}

class StubRunner implements CommandRunner {
  async run(): Promise<CommandResult> {
    return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
  }
}

function services(): JstServices {
  return new JstServices(new StubRunner(), new SkillProject(), process.cwd());
}

describe.skipIf(!hasContract)("skill contract coupling", () => {
  const contract = hasContract
    ? (JSON.parse(readFileSync(contractPath, "utf8")) as SkillContract)
    : { sections: [], recipes: [] };

  it("resolves every contract section through the skill selection path", async () => {
    const parsed = parseSections(skillMarkdown, 2);
    const names = parsed.map((section) => section.name);
    const missing = contract.sections.filter((section) => !names.includes(section));
    expect(missing, `contract sections absent from the skill: ${missing.join(", ")}`).toEqual([]);
    expect(names).toEqual(contract.sections);
  });

  it("returns every contract section through jst_get_section", async () => {
    for (const section of contract.sections) {
      const result = await services().getSection(".", section);
      expect(result.section).toBe(section);
      expect(result.body.length).toBeGreaterThan(0);
    }
  });

  it("resolves every contract recipe through the recipe selection path", async () => {
    const parsed = parseSections(skillMarkdown, 2);
    const recipesSection = parsed.find((section) => section.name === "Recipes");
    expect(recipesSection).toBeDefined();
    const recipeNames = parseSections(recipesSection!.body, 3).map((section) => section.name);
    const missing = contract.recipes.filter((recipe) => !recipeNames.includes(recipe));
    expect(missing, `contract recipes absent from the skill: ${missing.join(", ")}`).toEqual([]);
    for (const recipe of contract.recipes) {
      const result = await services().getRecipe(".", recipe as RecipeName);
      expect(result.recipe).toBe(recipe);
      expect(result.body.length).toBeGreaterThan(0);
    }
  });
});
