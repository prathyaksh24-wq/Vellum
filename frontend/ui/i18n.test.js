import { beforeEach, describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const locales = readFileSync(resolve("../design/Velllum/uploads/i18n/locales.js"), "utf8");
const runtime = readFileSync(resolve("../design/Velllum/uploads/i18n/runtime.js"), "utf8");

function loadRuntime() {
  delete window.VellumI18n;
  delete window.VellumLocales;
  delete window.VellumGT;
  window.VellumGT = {
    initializeGT() {},
    setLocale: async () => {},
    isMsg: () => false,
  };
  window.GTProvider = function GTProvider({ children }) { return children; };
  window.fetch = async (url) => {
    const code = String(url).match(/translations\/([a-z]+)\.json/)?.[1];
    const catalog = JSON.parse(readFileSync(resolve(`../design/Velllum/uploads/i18n/translations/${code}.json`), "utf8"));
    return { ok: true, json: async () => catalog };
  };
  Function(locales)();
  Function(runtime)();
  return window.VellumI18n;
}

describe("Vellum UI language catalogs", () => {
  beforeEach(() => {
    delete window.VellumI18n;
    delete window.VellumLocales;
    delete window.VellumGeneral;
  });

  test("hash catalogs follow T3 Code and keep Settings in Spanish", () => {
    const english = JSON.parse(readFileSync(resolve("../design/Velllum/uploads/i18n/translations/en.json"), "utf8"));
    const spanish = JSON.parse(readFileSync(resolve("../design/Velllum/uploads/i18n/translations/es.json"), "utf8"));
    const settings = Object.keys(english).filter((hash) => english[hash] === "Settings");
    expect(settings.length).toBeGreaterThan(0);
    for (const hash of settings) expect(spanish[hash]).toBe("Ajustes");
    expect(Object.keys(english).every((hash) => /^[0-9a-f]{16}$/.test(hash))).toBe(true);
  });

  test("Spanish lookup translates interface strings and leaves unknown text alone", async () => {
    const i18n = loadRuntime();
    await i18n.setLanguage("es");
    expect(i18n.t("Settings")).toBe("Ajustes");
    expect(i18n.t("Language")).toBe("Idioma");
    expect(i18n.t("Only when a thread needs you")).toBe("Solo cuando un hilo te necesita");
    expect(i18n.t("Device settings updated.")).toBe("Ajustes del dispositivo actualizados.");
    expect(i18n.t("Chat width")).toBe("Ancho del chat");
    expect(i18n.t("Light")).toBe("Claro");
    expect(i18n.t("Dark")).toBe("Oscuro");
    expect(i18n.t("user typed Settings")).toBe("user typed Settings");
    expect(document.documentElement.lang).toBe("es");
  });

  test("every General language choice translates the interface", async () => {
    const expected = {
      es: ["Ajustes", "Idioma"],
      fr: ["Réglages", "Langue"],
      de: ["Einstellungen", "Sprache"],
      hi: ["सेटिंग्स", "भाषा"],
      ja: ["設定", "言語"],
    };
    for (const [lang, [settings, language]] of Object.entries(expected)) {
      const i18n = loadRuntime();
      await i18n.setLanguage(lang);
      expect(i18n.t("Settings")).toBe(settings);
      expect(i18n.t("Language")).toBe(language);
      expect(document.documentElement.lang).toBe(lang);
    }
  });

  test("switching back to English restores the source wording", async () => {
    const i18n = loadRuntime();
    await i18n.setLanguage("es");
    await i18n.setLanguage("en");
    expect(i18n.t("Settings")).toBe("Settings");
    expect(document.documentElement.lang).toBe("en");
  });

  test("language catalogs keep the Vellum name", () => {
    const english = JSON.parse(readFileSync(resolve("../design/Velllum/uploads/i18n/translations/en.json"), "utf8"));
    for (const lang of ["es", "fr", "de", "hi", "ja"]) {
      const catalog = JSON.parse(readFileSync(resolve(`../design/Velllum/uploads/i18n/translations/${lang}.json`), "utf8"));
      const lost = Object.entries(english).filter(([hash, source]) => String(source).includes("Vellum") && !String(catalog[hash] || "").includes("Vellum"));
      expect(lost).toEqual([]);
    }
  });
});
