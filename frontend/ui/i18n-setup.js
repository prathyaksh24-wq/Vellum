// Component tests compile the production JSX directly. Provide the same
// globals the page loads from gt-react, with English fallbacks.
import React from "react";

function Translate({ children }) {
  return children == null ? null : children;
}

globalThis.React = globalThis.React || React;
globalThis.T = globalThis.T || Translate;
globalThis.Var = globalThis.Var || function Var({ children }) { return children == null ? null : children; };
if (!globalThis.VellumI18n) {
  globalThis.VellumI18n = {
    t(text) { return text; },
    translate(text) { return text; },
    setLanguage: async () => "en",
    language: () => "en",
  };
}
