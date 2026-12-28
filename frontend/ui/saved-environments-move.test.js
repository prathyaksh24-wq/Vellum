import {describe, expect, test} from "vitest";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";

const page = readFileSync(resolve(__dirname, "../../design/Velllum/uploads/Vellum Default Re-designed.html"), "utf8");
const body = (() => { const start = page.indexOf("const ccMoveSavedEnvironments"), end = page.slice(start).search(/\r?\n};\r?\n/); return page.slice(start, start + end) + "\n};"; })();

function load(saved, fail = {}) {
  const prefs = {"saved-environments": saved}, calls = [];
  const ccPref = (key, fallback) => key in prefs ? prefs[key] : fallback;
  const ccSavePref = (key, value) => { prefs[key] = value; };
  const ccChange = async (id, args) => { calls.push([id, args]); if (fail[args.path]) throw new Error(fail[args.path]); return {}; };
  const move = new Function("ccPref", "ccSavePref", "ccChange", body + "\nreturn ccMoveSavedEnvironments;")(ccPref, ccSavePref, ccChange);
  return {move, prefs, calls};
}

describe("saved environments move onto the one folder list (ADR 0012)", () => {
  test("each saved folder is added after the others, then nothing is left saved", async () => {
    const {move, prefs, calls} = load([{id: "a", name: "Site", folder: "C:\\work\\site", environment: "local"}, {id: "b", name: "Api", folder: "C:\\work\\api", environment: "machine:m1"}]);
    await move();
    expect(calls).toEqual([["sidebar.folder.add", {path: "C:\\work\\site", append: true}], ["sidebar.folder.add", {path: "C:\\work\\api", append: true}]]);
    expect(prefs["saved-environments"]).toEqual([]);
  });

  test("a folder gone from disk is dropped; one the list could not take stays for next time", async () => {
    const gone = {id: "a", folder: "C:\\gone"}, full = {id: "b", folder: "C:\\full"};
    const {move, prefs} = load([gone, full], {"C:\\gone": "That folder does not exist on this computer.", "C:\\full": "You have the most folders Vellum keeps; remove one first."});
    await move();
    expect(prefs["saved-environments"]).toEqual([full]);
  });

  test("nothing saved: nothing is added", async () => {
    const {move, calls} = load([]);
    await move();
    expect(calls).toEqual([]);
  });

  test("the app no longer saves environments or lists them", () => {
    expect(page).not.toContain("Save as environment");
    expect(page).not.toContain("Remove a saved environment");
    expect(page).not.toContain("ccEnvStore");
  });
});
