import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, "..");
const uploads = resolve(frontend, "../design/Velllum/uploads");
const scanRoot = resolve(uploads, "i18n/.scan");
const header = 'import { T, Var, Plural, msg, useGT, getGT } from "gt-react";\n';

function walk(directory, files = []) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (name === "vendor" || name === "node_modules" || name === "i18n") continue;
      walk(path, files);
    } else if ([".js", ".jsx"].includes(extname(path)) && !path.endsWith("gt-react.js") && !path.endsWith(".test.js")) {
      files.push(path);
    }
  }
  return files;
}

function writeScan(relativePath, source) {
  const target = resolve(scanRoot, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, header + source);
}

rmSync(scanRoot, { recursive: true, force: true });
mkdirSync(scanRoot, { recursive: true });

const html = readFileSync(resolve(uploads, "Vellum Default Re-designed.html"), "utf8");
const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter((match) => /type\s*=\s*["']text\/babel["']/i.test(match[1]) && !/\ssrc\s*=/.test(match[1]) && match[2].trim())
  .map((match) => match[2]);
writeScan("html-inline.jsx", scripts.join("\n;\n"));
writeScan("js-messages.js", readFileSync(resolve(uploads, "i18n/js-messages.js"), "utf8"));

for (const file of [...walk(resolve(uploads, "components")), ...walk(resolve(uploads, "api"))]) {
  writeScan(relative(uploads, file).replaceAll("\\", "/"), readFileSync(file, "utf8"));
}

const marker = resolve(uploads, "package.json");
const createdMarker = !existsSync(marker);
if (createdMarker) {
  writeFileSync(marker, JSON.stringify({ name: "vellum-ui-i18n", private: true, dependencies: { "gt-react": "12.0.0" } }, null, 2));
}
const modules = resolve(uploads, "node_modules");
const createdLink = !existsSync(modules);
if (createdLink) symlinkSync(resolve(frontend, "node_modules"), modules, "junction");

const result = spawnSync(process.execPath, [resolve(frontend, "node_modules/gt/bin/main.js"), "generate", "--ignore-errors"], {
  cwd: uploads,
  stdio: "inherit",
});

if (createdLink) rmSync(modules, { recursive: true, force: true });
if (createdMarker) rmSync(marker, { force: true });
rmSync(scanRoot, { recursive: true, force: true });
process.exit(result.status ?? 1);
