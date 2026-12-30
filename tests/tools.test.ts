import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { JstServices } from "../src/application/services.js";
import { createMcpServer } from "../src/composition/mcp.js";
import type { CommandResult, CommandRunner, ProjectAccess } from "../src/application/ports.js";

const snapshotPath = resolve(process.cwd(), "..", "js-template", "docs", "reference", "mcp-tools.json");
const hasSnapshot = existsSync(snapshotPath);

class FakeProject implements ProjectAccess {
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
    return "# Frontend architecture\n";
  }
}

class StubRunner implements CommandRunner {
  async run(): Promise<CommandResult> {
    return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
  }
}

async function registeredToolNames(): Promise<string[]> {
  const server = createMcpServer(new JstServices(new StubRunner(), new FakeProject(), process.cwd()));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tools-test", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const listed = await client.listTools();
    return listed.tools.map((tool) => tool.name).sort();
  } finally {
    await client.close();
    await server.close();
  }
}

describe.skipIf(!hasSnapshot)("documented tool registry", () => {
  it("documents every tool the server registers", async () => {
    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
      tools: { name: string }[];
    };
    const documented = snapshot.tools.map((tool) => tool.name).sort();
    const registered = await registeredToolNames();
    const missing = registered.filter((name) => !documented.includes(name));
    expect(missing, `tools missing from ${snapshotPath}: ${missing.join(", ")}`).toEqual([]);
  });

  it("registers every tool the snapshot documents", async () => {
    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
      tools: { name: string }[];
    };
    const documented = snapshot.tools.map((tool) => tool.name).sort();
    const registered = await registeredToolNames();
    const stale = documented.filter((name) => !registered.includes(name));
    expect(stale, `snapshot tools the server does not register: ${stale.join(", ")}`).toEqual([]);
  });
});
