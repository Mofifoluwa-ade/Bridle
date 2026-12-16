// The SDK carries its own copy of the rule logic that the MCP server also uses. If one is edited
// and the other is not, an agent could be told different things by each. This keeps them identical.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sdk = path.join(here, "..", "..", "src");
const mcp = path.join(here, "..", "..", "..", "mcp", "src");

for (const f of ["policy.ts", "units.ts", "types.ts", "stellar.ts", "stellarRpc.ts", "links.ts"]) {
  test(`${f} matches the MCP server's copy`, (t) => {
    if (!fs.existsSync(path.join(mcp, f))) return t.skip("mcp sources not present (installed package)");
    assert.equal(fs.readFileSync(path.join(sdk, f), "utf8"), fs.readFileSync(path.join(mcp, f), "utf8"));
  });
}
