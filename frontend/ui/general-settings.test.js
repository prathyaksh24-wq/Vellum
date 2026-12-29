import { beforeEach, describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve("../design/Velllum/uploads/components/general-settings.js"), "utf8");

function loadGeneral() {
  window.localStorage.clear();
  delete window.VellumGeneral;
  Function(source)();
  return window.VellumGeneral;
}

describe("General settings helper", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete window.VellumGeneral;
  });

  test("usage bars drain remaining allowance until Show usage consumed is on", () => {
    const general = loadGeneral();
    expect(general.usageFill(25)).toBe(75);
    expect(general.usageLabel(25)).toBe("75% left");
    general.publish({ ...general.DEFAULTS, usage_limits_show_used: true });
    expect(general.usageFill(25)).toBe(25);
    expect(general.usageLabel(25)).toBe("25% used");
  });

  test("only-when-needed keeps finished turns quiet and still allows failures", () => {
    const general = loadGeneral();
    general.publish({
      ...general.DEFAULTS,
      notification_mode: "notifications",
      notifications_only_when_needed: true,
    });
    expect(general.allowNotice({ kind: "done" })).toBe(false);
    expect(general.allowNotice({ kind: "failed" })).toBe(true);
    expect(general.allowNotice({ kind: "attention" })).toBe(true);
  });

  test("24-hour time format drops the AM/PM clock", () => {
    const general = loadGeneral();
    const noon = new Date("2026-12-28T15:04:00");
    general.publish({ ...general.DEFAULTS, time_format: "24-hour", language: "en" });
    expect(general.formatTime(noon)).toMatch(/15:04/);
    general.publish({ ...general.DEFAULTS, time_format: "12-hour", language: "en" });
    expect(general.formatTime(noon)).toMatch(/3:04/);
  });

  test("legacy General prefs migrate onto the device settings keys", () => {
    const general = loadGeneral();
    const patch = general.migrateLegacyPrefs({
      getItem: () => JSON.stringify({
        threadNotifications: "system",
        inAppNotifications: true,
        usageLimitsShowUsed: true,
        timeFormat: "24h",
        quitShortcut: "twice",
      }),
    });
    expect(patch).toMatchObject({
      notification_mode: "notifications-and-sound",
      in_app_notifications: true,
      usage_limits_show_used: true,
      time_format: "24-hour",
      quit_shortcut: "double-click",
    });
  });
});
