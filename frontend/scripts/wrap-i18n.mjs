import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const parser = createRequire(require.resolve("@vitejs/plugin-react"))("@babel/parser");
const traverse = createRequire(require.resolve("@vitejs/plugin-react"))("@babel/traverse").default;

const here = dirname(fileURLToPath(import.meta.url));
const uploads = resolve(here, "../../design/Velllum/uploads");
const ATTRS = new Set(["title", "placeholder", "aria-label", "ariaLabel", "alt", "label", "note", "reset"]);
const SKIP_TAGS = new Set(["script", "style", "code", "pre", "textarea"]);
const jsMessages = new Set();

function meaningful(text) {
  const trimmed = String(text || "").replace(/\s+/g, " ").trim();
  if (!trimmed) return false;
  if (!/[A-Za-z]/.test(trimmed)) return false;
  if (/^[,+.:;]/.test(trimmed)) return false;
  if (/Math\.|toFixed|toLocaleString|videoWidth|lv\./.test(trimmed)) return false;
  if (/^#[0-9A-Fa-f]{3,8}$/.test(trimmed)) return false;
  if (/^https?:\/\//.test(trimmed)) return false;
  return true;
}

function insideT(path) {
  return !!path.findParent((parent) => parent.isJSXElement() && parent.node.openingElement.name?.name === "T");
}

function jsxName(node) {
  if (!node) return "";
  if (node.type === "JSXIdentifier") return node.name;
  if (node.type === "JSXMemberExpression") return jsxName(node.property);
  return "";
}

function translateCall(text) {
  jsMessages.add(text);
  return `window.VellumI18n.t(${JSON.stringify(text)})`;
}

function applyEdits(source, edits) {
  return edits
    .sort((a, b) => b.start - a.start)
    .reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source);
}

function transformSource(source) {
  let ast;
  try {
    ast = parser.parse(source, { sourceType: "script", plugins: ["jsx"] });
  } catch (error) {
    ast = parser.parse(source, { sourceType: "module", plugins: ["jsx"] });
  }
  const edits = [];
  traverse(ast, {
    JSXText(path) {
      if (insideT(path)) return;
      const raw = path.node.value;
      if (!meaningful(raw)) return;
      const parentName = jsxName(path.parent?.openingElement?.name);
      if (SKIP_TAGS.has(parentName)) return;
      const lead = raw.match(/^\s*/)?.[0] || "";
      const tail = raw.match(/\s*$/)?.[0] || "";
      const text = raw.slice(lead.length, raw.length - tail.length);
      edits.push({
        start: path.node.start,
        end: path.node.end,
        text: `${lead}<T>${text}</T>${tail}`,
      });
    },
    JSXAttribute(path) {
      const name = path.node.name?.name;
      if (!ATTRS.has(name) || insideT(path)) return;
      const value = path.node.value;
      if (!value) return;
      if (value.type === "StringLiteral" && meaningful(value.value)) {
        edits.push({
          start: value.start,
          end: value.end,
          text: `{${translateCall(value.value)}}`,
        });
        return;
      }
      if (value.type === "JSXExpressionContainer" && value.expression.type === "StringLiteral" && meaningful(value.expression.value)) {
        edits.push({
          start: value.expression.start,
          end: value.expression.end,
          text: translateCall(value.expression.value),
        });
      }
    },
    JSXExpressionContainer(path) {
      if (insideT(path) || path.parent?.type === "JSXAttribute") return;
      const expression = path.node.expression;
      if (expression?.type === "StringLiteral" && meaningful(expression.value)) {
        edits.push({
          start: expression.start,
          end: expression.end,
          text: translateCall(expression.value),
        });
      }
    },
  });
  return applyEdits(source, edits);
}

function transformHtml(html) {
  return html.replace(/<script([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs, body, offset) => {
    if (!/type\s*=\s*["']text\/babel["']/i.test(attrs) || /\ssrc\s*=/.test(attrs) || !body.trim()) return full;
    try {
      return `<script${attrs}>${transformSource(body)}</script>`;
    } catch (error) {
      throw new Error(`Could not wrap inline UI script: ${error.message}`);
    }
  });
}

function walk(directory, files = []) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (name === "vendor" || name === "i18n" || name === "node_modules") continue;
      walk(path, files);
    } else files.push(path);
  }
  return files;
}

const targets = [
  resolve(uploads, "Vellum Default Re-designed.html"),
  ...walk(resolve(uploads, "components")).filter((path) => [".js", ".jsx"].includes(extname(path)) && !path.endsWith("gt-react.js")),
];

let changed = 0;
for (const path of targets) {
  const source = readFileSync(path, "utf8");
  let next;
  try {
    next = path.endsWith(".html") ? transformHtml(source) : (path.endsWith(".jsx") || source.includes("<") ? transformSource(source) : source);
  } catch (error) {
    console.error(path, error.message);
    process.exitCode = 1;
    continue;
  }
  if (next !== source) {
    writeFileSync(path, next);
    changed += 1;
  }
}

function collectMessages(source) {
  for (const match of source.matchAll(/VellumI18n\.t\(("(?:\\.|[^"\\])*")\)/g)) {
    jsMessages.add(JSON.parse(match[1]));
  }
  for (const match of source.matchAll(/<T>([^<]+)<\/T>/g)) {
    if (meaningful(match[1])) jsMessages.add(match[1]);
  }
  for (const match of source.matchAll(/\['[^']*','([^']+)'\]/g)) {
    if (meaningful(match[1])) jsMessages.add(match[1]);
  }
  for (const match of source.matchAll(/\blabel:\s*'([^']+)'/g)) {
    if (meaningful(match[1])) jsMessages.add(match[1]);
  }
  for (const match of source.matchAll(/SECTION_LABELS = \{([^}]+)\}/g)) {
    for (const label of match[1].matchAll(/'([^']+)'/g)) {
      if (meaningful(label[1])) jsMessages.add(label[1]);
    }
  }
  for (const match of source.matchAll(/SETTINGS_GROUPS = \[([\s\S]*?)\];/g)) {
    for (const label of match[1].matchAll(/'([^']+)'/g)) {
      if (meaningful(label[1])) jsMessages.add(label[1]);
    }
  }
  for (const match of source.matchAll(/data-tip=(?:"([^"]+)"|'([^']+)')/g)) {
    const text = match[1] || match[2];
    if (meaningful(text)) jsMessages.add(text);
  }
  for (const match of source.matchAll(/VellumI18n\.t\(([^)]*)\)/g)) {
    for (const quoted of match[1].matchAll(/'([^']+)'|"([^"]+)"/g)) {
      const text = quoted[1] || quoted[2];
      if (meaningful(text)) jsMessages.add(text);
    }
  }
  for (const match of source.matchAll(/(?:HOSTS|TRACKERS) = \[([\s\S]*?)\];/g)) {
    for (const note of match[1].matchAll(/note:\s*'([^']+)'/g)) {
      if (meaningful(note[1])) jsMessages.add(note[1]);
    }
    for (const badge of match[1].matchAll(/badge:\s*'([^']+)'/g)) {
      if (meaningful(badge[1])) jsMessages.add(badge[1]);
    }
  }
  for (const match of source.matchAll(/(?:TYPING_LINES|LANDING_PLACEHOLDERS) = \[([^\]]+)\]/g)) {
    for (const label of match[1].matchAll(/"([^"]+)"|'([^']+)'/g)) {
      const text = label[1] || label[2];
      if (meaningful(text)) jsMessages.add(text);
    }
  }
  for (const match of source.matchAll(/COMPOSER_PLACEHOLDER = ['"]([^'"]+)['"]/g)) {
    if (meaningful(match[1])) jsMessages.add(match[1]);
  }
  for (const match of source.matchAll(/pushToast\(\s*['"]([^'"]+)['"]/g)) {
    if (meaningful(match[1])) jsMessages.add(match[1]);
  }
  for (const match of source.matchAll(/\b(?:choose|toggle|segment)\(\s*'[^']+'\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g)) {
    if (meaningful(match[1])) {
      jsMessages.add(match[1]);
      jsMessages.add("Reset " + match[1].toLowerCase() + " to default");
    }
    if (meaningful(match[2])) jsMessages.add(match[2]);
  }
  for (const match of source.matchAll(/\['[^']+','([^']+)'\]/g)) {
    if (meaningful(match[1])) jsMessages.add(match[1]);
  }
}

for (const path of targets) collectMessages(readFileSync(path, "utf8"));
const settingsRuntime = resolve(uploads, "../../../backend/agent/app_actions/settings_runtime.py");
const settingsSource = readFileSync(settingsRuntime, "utf8");
for (const match of settingsSource.matchAll(/"_message":\s*"([^"]+)"/g)) {
  if (meaningful(match[1])) jsMessages.add(match[1]);
}
for (const match of settingsSource.matchAll(/"([A-Z][^"]{8,})"/g)) {
  if (meaningful(match[1]) && /[.!?]$/.test(match[1])) jsMessages.add(match[1]);
}
const sidecar = ["// Generated message registrations for gt generate. Runtime lookup uses the catalogs."];
for (const message of [...jsMessages].sort()) sidecar.push(`msg(${JSON.stringify(message)});`);
writeFileSync(resolve(uploads, "i18n/js-messages.js"), sidecar.join("\n") + "\n");
console.log(`wrapped ${changed} files, registered ${jsMessages.size} attribute and expression messages`);
