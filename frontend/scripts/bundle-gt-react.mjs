import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const uploads = resolve(here, "../../design/Velllum/uploads");

await build({
  absWorkingDir: resolve(here, ".."),
  nodePaths: [resolve(here, "../node_modules")],
  entryPoints: [resolve(uploads, "i18n/gt-entry.js")],
  outfile: resolve(uploads, "components/gt-react.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  conditions: ["browser", "import", "module", "default"],
  mainFields: ["browser", "module", "main"],
  jsx: "automatic",
  external: ["react", "react-dom", "react/jsx-runtime"],
  banner: {
    js: "var React=window.React;var ReactDOM=window.ReactDOM;",
  },
  alias: {
    react: resolve(here, "react-global.js"),
    "react-dom": resolve(here, "react-dom-global.js"),
    "react/jsx-runtime": resolve(here, "react-jsx-runtime-global.js"),
  },
  logLevel: "info",
});
