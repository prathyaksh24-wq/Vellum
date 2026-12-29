import { beforeEach, describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve("../design/Velllum/uploads/components/i18n.js"), "utf8");

function loadI18n(catalog) {
  document.documentElement.innerHTML = "<head></head><body></body>";
  document.body.innerHTML = '<button>Settings</button><div class="bubble">Settings</div><input placeholder="Search settings" />';
  delete window.VellumI18n;
  window.fetch = async () => ({ ok: true, json: async () => catalog });
  Function(source)();
  return window.VellumI18n;
}

describe("Vellum UI language", () => {
  beforeEach(() => {
    delete window.VellumI18n;
    delete window.VellumGeneral;
  });

  test("Spanish translates interface text and leaves chat bubbles alone", async () => {
    const i18n = loadI18n({ Settings: "Ajustes", "Search settings": "Buscar ajustes" });
    await i18n.setLanguage("es");
    expect(document.querySelector("button").textContent).toBe("Ajustes");
    expect(document.querySelector(".bubble").textContent).toBe("Settings");
    expect(document.querySelector("input").getAttribute("placeholder")).toBe("Buscar ajustes");
    expect(document.documentElement.lang).toBe("es");
  });

  test("switching back to English restores the original wording", async () => {
    const i18n = loadI18n({ Settings: "Ajustes", "Search settings": "Buscar ajustes" });
    await i18n.setLanguage("es");
    await i18n.setLanguage("en");
    expect(document.querySelector("button").textContent).toBe("Settings");
    expect(document.querySelector("input").getAttribute("placeholder")).toBe("Search settings");
  });

  test("Spanish catalog covers General wording and navigation counts", async () => {
    const catalog = JSON.parse(readFileSync(resolve("../design/Velllum/uploads/components/i18n/es.json"), "utf8"));
    expect(catalog.Language).toBe("Idioma");
    expect(catalog["Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you."]).toMatch(/Trabajo/);
    expect(catalog["Device settings updated."]).toBe("Ajustes del dispositivo actualizados.");
    const i18n = loadI18n(catalog);
    document.body.innerHTML = "<span>5 of 6 on</span>";
    await i18n.setLanguage("es");
    expect(document.querySelector("span").textContent).toBe("5 de 6 activas");
  });

  test("language catalogs keep the Vellum name and telemetry wording", async () => {
    for (const lang of ["es", "fr", "de", "hi"]) {
      const catalog = JSON.parse(readFileSync(resolve(`../design/Velllum/uploads/components/i18n/${lang}.json`), "utf8"));
      const lost = Object.entries(catalog).filter(([key, value]) => key.includes("Vellum") && !String(value).includes("Vellum"));
      expect(lost).toEqual([]);
      expect(catalog.Telemetry).toBeTruthy();
      expect(catalog["No telemetry events are recorded while telemetry is Off."]).toBeTruthy();
      expect(catalog["Telemetry status is unavailable."]).toBeTruthy();
    }
    const catalog = JSON.parse(readFileSync(resolve("../design/Velllum/uploads/components/i18n/es.json"), "utf8"));
    const i18n = loadI18n(catalog);
    document.body.innerHTML = "<p>2 telemetry events kept on this device. Nothing is sent off this device.</p>";
    await i18n.setLanguage("es");
    expect(document.querySelector("p").textContent).toContain("eventos de telemetría");
  });
});
