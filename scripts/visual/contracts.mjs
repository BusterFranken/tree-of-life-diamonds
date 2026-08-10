import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const typescript = require("typescript");

// The production visual contracts are TypeScript modules. Registering this
// narrowly-scoped loader lets the standalone Node capture scripts consume the
// same source of truth without duplicating the manifest or mask registry.
if (!require.extensions[".ts"]) {
  require.extensions[".ts"] = (module, filename) => {
    const source = readFileSync(filename, "utf8");
    const output = typescript.transpileModule(source, {
      compilerOptions: {
        module: typescript.ModuleKind.CommonJS,
        target: typescript.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: filename,
    }).outputText;
    module._compile(output, filename);
  };
}

export const { buildVisualManifest } = require("../../src/visual/manifest.ts");
export const { maskForCase } = require("../../src/visual/exceptions.ts");
export const { comparePngBuffers } = require("../../src/visual/diff.ts");
