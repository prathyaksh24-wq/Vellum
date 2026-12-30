import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Fills newly generated hash keys in the locale catalogs without discarding
// existing translations. Run after generate-i18n.mjs adds new source strings.
const here = dirname(fileURLToPath(import.meta.url));
const uploads = resolve(here, "../../design/Velllum/uploads");
const translations = resolve(uploads, "i18n/translations");
const locales = ["de", "es", "fr", "hi", "ja"];
const overrides = {
  es: {
    Settings: "Ajustes",
    General: "General",
    Language: "Idioma",
    Local: "Local",
    Light: "Claro",
    Dark: "Oscuro",
    System: "Sistema",
    Manual: "Manual",
    Bars: "Barras",
    Wide: "Ancho",
    "Two lines": "Dos líneas",
    Nothing: "Nada",
    "Diffs & pull requests": "Diffs y pull requests",
    "Source control & issues": "Control de código e incidencias",
    Preferences: "Preferencias",
    "Only when a thread needs you": "Solo cuando un hilo te necesita",
    "Device settings updated.": "Ajustes del dispositivo actualizados.",
    "Chat width": "Ancho del chat",
  },
  fr: {
    Settings: "Réglages",
    General: "Général",
    Language: "Langue",
    Local: "Local",
    Light: "Clair",
    Dark: "Sombre",
    System: "Système",
    Español: "Espagnol",
  },
  de: {
    Settings: "Einstellungen",
    General: "Allgemein",
    Language: "Sprache",
    Local: "Lokal",
    Light: "Hell",
    Dark: "Dunkel",
    System: "System",
    Manual: "Manuell",
  },
  hi: {
    Settings: "सेटिंग्स",
    General: "सामान्य",
    Language: "भाषा",
    Local: "स्थानीय",
    Light: "हल्का",
    Dark: "गहरा",
    System: "सिस्टम",
    Español: "स्पेनिश",
  },
  ja: {
    Settings: "設定",
    General: "一般",
    Language: "言語",
    Local: "ローカル",
    Light: "ライト",
    Dark: "ダーク",
    System: "システム",
    Manual: "手動",
    Français: "フランス語",
    Preferences: "環境設定",
  },
};

function loadJson(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

const english = loadJson(resolve(translations, "en.json"));
for (const locale of locales) {
  const catalogPath = resolve(translations, `${locale}.json`);
  const existing = loadJson(catalogPath);
  const catalog = {};
  let kept = 0;
  let filled = 0;
  for (const [hash, source] of Object.entries(english)) {
    const current = existing[hash];
    const translated = typeof current === "string" && current.trim() ? current : source;
    catalog[hash] = overrides[locale][source] ?? translated;
    if (typeof current === "string" && current.trim()) kept += 1;
    else filled += 1;
  }
  writeFileSync(catalogPath, JSON.stringify(catalog));
  console.log(locale, "kept", kept, "filled", filled, "of", Object.keys(english).length);
}
