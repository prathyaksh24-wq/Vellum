// Device-local General settings, matching T3 Code's General page.
// The owner is settings.device.update / vellum-device-settings-v1. This helper
// reads the current values so notifications, the sidebar, confirmations and
// display can follow them without each surface keeping its own copy.
(function () {
  var DEFAULTS = {
    notification_mode: "off",
    notifications_only_when_needed: false,
    in_app_notifications: false,
    connect_join_notifications: true,
    nav_entries: ["pulls", "issues", "usage", "projects", "yourlibrary", "search"],
    project_grouping: true,
    project_order: "updated_at",
    working_section: true,
    confirm_unpin: false,
    confirm_archive: false,
    confirm_delete: true,
    confirm_terminal_close: true,
    quit_shortcut: "hold",
    usage_limits_show_used: false,
    language: "en",
    time_format: "locale",
    telemetry_level: "off",
  };
  var NAV_ENTRIES = DEFAULTS.nav_entries.slice();
  var published = null;
  var listeners = [];

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function storedGeneral() {
    try {
      var raw = JSON.parse(localStorage.getItem("vellum-device-settings-v1") || "null");
      if (raw && raw.values && raw.values.general && typeof raw.values.general === "object") {
        return raw.values.general;
      }
    } catch (_) {}
    return null;
  }

  function normalize(value) {
    var source = value && typeof value === "object" ? value : {};
    var next = {};
    Object.keys(DEFAULTS).forEach(function (key) {
      next[key] = source[key] !== undefined ? source[key] : DEFAULTS[key];
    });
    next.nav_entries = NAV_ENTRIES.filter(function (entry) {
      return Array.isArray(source.nav_entries) ? source.nav_entries.indexOf(entry) >= 0 : true;
    });
    if (["off", "notifications", "sound", "notifications-and-sound"].indexOf(next.notification_mode) < 0) {
      next.notification_mode = next.notification_mode === "system" ? "notifications-and-sound" : DEFAULTS.notification_mode;
    }
    if (["updated_at", "created_at", "manual"].indexOf(next.project_order) < 0) next.project_order = DEFAULTS.project_order;
    if (["hold", "double-click", "direct"].indexOf(next.quit_shortcut) < 0) {
      next.quit_shortcut = next.quit_shortcut === "twice" ? "double-click" : next.quit_shortcut === "immediate" ? "direct" : DEFAULTS.quit_shortcut;
    }
    if (["off", "minimal", "full"].indexOf(next.telemetry_level) < 0) next.telemetry_level = DEFAULTS.telemetry_level;
    if (["locale", "12-hour", "24-hour"].indexOf(next.time_format) < 0) {
      next.time_format = next.time_format === "system" ? "locale" : next.time_format === "12h" ? "12-hour" : next.time_format === "24h" ? "24-hour" : DEFAULTS.time_format;
    }
    return next;
  }

  function current() {
    return normalize(published || storedGeneral() || DEFAULTS);
  }

  function publish(value) {
    published = normalize(value || storedGeneral() || DEFAULTS);
    applyDisplay(published);
    listeners.slice().forEach(function (listener) { listener(published); });
    return published;
  }

  function subscribe(listener) {
    listeners.push(listener);
    return function () { listeners = listeners.filter(function (item) { return item !== listener; }); };
  }

  function hour12(settings) {
    if (settings.time_format === "12-hour") return true;
    if (settings.time_format === "24-hour") return false;
    return undefined;
  }

  function locale(settings) {
    if (!settings.language || settings.language === "system") return undefined;
    return settings.language;
  }

  function formatTime(date, options) {
    var settings = current();
    var value = date instanceof Date ? date : new Date(date);
    var opts = Object.assign({ hour: "numeric", minute: "2-digit" }, options || {});
    var hour = hour12(settings);
    if (hour !== undefined) opts.hour12 = hour;
    return value.toLocaleTimeString(locale(settings), opts);
  }

  function formatDate(date, options) {
    var settings = current();
    var value = date instanceof Date ? date : new Date(date);
    return value.toLocaleDateString(locale(settings), options || {});
  }

  function applyDisplay(settings) {
    settings = settings || current();
    var lang = settings.language || "en";
    document.documentElement.dataset.timeFormat = settings.time_format;
    if (window.VellumI18n && window.VellumI18n.setLanguage) window.VellumI18n.setLanguage(lang);
    else document.documentElement.lang = lang === "system" ? (navigator.language || "en") : lang;
  }

  function hasDesktopNotifications(mode) {
    return mode === "notifications" || mode === "notifications-and-sound";
  }

  function hasSound(mode) {
    return mode === "sound" || mode === "notifications-and-sound";
  }

  function allowNotice(note) {
    var settings = current();
    var kind = note && note.kind;
    if (kind === "join") return settings.connect_join_notifications !== false;
    if (kind !== "done" && kind !== "failed" && kind !== "attention") return true;
    if (settings.notification_mode === "off" && !settings.in_app_notifications) return false;
    if (settings.notifications_only_when_needed && kind === "done") return false;
    return true;
  }

  function showNative(note) {
    var settings = current();
    if (note && note.kind === "join") return settings.connect_join_notifications !== false && hasDesktopNotifications(settings.notification_mode === "off" ? "notifications" : settings.notification_mode);
    return hasDesktopNotifications(settings.notification_mode);
  }

  function playSound() {
    return hasSound(current().notification_mode);
  }

  function showInApp() {
    return current().in_app_notifications === true;
  }

  function navVisible(id) {
    return current().nav_entries.indexOf(id) >= 0;
  }

  function usageFill(usedPercent) {
    var used = Math.max(0, Math.min(100, Number(usedPercent) || 0));
    return current().usage_limits_show_used ? used : 100 - used;
  }

  function usageLabel(usedPercent) {
    var used = Math.round(Math.max(0, Math.min(100, Number(usedPercent) || 0)));
    return current().usage_limits_show_used ? used + "% used" : (100 - used) + "% left";
  }

  function migrateLegacyPrefs(storage) {
    storage = storage || window.localStorage;
    var prefs = null;
    try { prefs = JSON.parse(storage.getItem("vellum-settings-prefs") || "null"); } catch (_) {}
    if (!prefs || typeof prefs !== "object") return null;
    var patch = {};
    if (prefs.threadNotifications === "system") patch.notification_mode = "notifications-and-sound";
    else if (prefs.threadNotifications === "sound") patch.notification_mode = "sound";
    else if (prefs.threadNotifications === "off") patch.notification_mode = "off";
    else if (["notifications", "notifications-and-sound"].indexOf(prefs.threadNotifications) >= 0) patch.notification_mode = prefs.threadNotifications;
    if (typeof prefs.inAppNotifications === "boolean") patch.in_app_notifications = prefs.inAppNotifications;
    if (typeof prefs.notificationsOnlyWhenNeeded === "boolean") patch.notifications_only_when_needed = prefs.notificationsOnlyWhenNeeded;
    if (typeof prefs.connectJoinNotifications === "boolean") patch.connect_join_notifications = prefs.connectJoinNotifications;
    if (Array.isArray(prefs.navEntries)) {
      var mapped = prefs.navEntries.map(function (entry) {
        return entry === "library" ? "yourlibrary" : entry;
      }).filter(function (entry) { return NAV_ENTRIES.indexOf(entry) >= 0; });
      if (mapped.length) patch.nav_entries = mapped;
    }
    if (prefs.projectGrouping === "none") patch.project_grouping = false;
    else if (prefs.projectGrouping) patch.project_grouping = true;
    if (prefs.projectOrder === "recent") patch.project_order = "updated_at";
    else if (prefs.projectOrder === "created") patch.project_order = "created_at";
    else if (prefs.projectOrder === "manual") patch.project_order = "manual";
    if (typeof prefs.workingSection === "boolean") patch.working_section = prefs.workingSection;
    if (typeof prefs.confirmUnpin === "boolean") patch.confirm_unpin = prefs.confirmUnpin;
    if (typeof prefs.confirmArchive === "boolean") patch.confirm_archive = prefs.confirmArchive;
    if (typeof prefs.confirmDelete === "boolean") patch.confirm_delete = prefs.confirmDelete;
    if (typeof prefs.confirmTerminalClose === "boolean") patch.confirm_terminal_close = prefs.confirmTerminalClose;
    if (prefs.quitShortcut === "twice") patch.quit_shortcut = "double-click";
    else if (prefs.quitShortcut === "immediate") patch.quit_shortcut = "direct";
    else if (prefs.quitShortcut) patch.quit_shortcut = prefs.quitShortcut;
    if (typeof prefs.usageLimitsShowUsed === "boolean") patch.usage_limits_show_used = prefs.usageLimitsShowUsed;
    if (prefs.language) patch.language = prefs.language;
    if (prefs.timeFormat === "system") patch.time_format = "locale";
    else if (prefs.timeFormat === "12h") patch.time_format = "12-hour";
    else if (prefs.timeFormat === "24h") patch.time_format = "24-hour";
    else if (prefs.timeFormat) patch.time_format = prefs.timeFormat;
    return Object.keys(patch).length ? patch : null;
  }

  window.VellumGeneral = {
    DEFAULTS: clone(DEFAULTS),
    NAV_ENTRIES: NAV_ENTRIES.slice(),
    current: current,
    publish: publish,
    subscribe: subscribe,
    formatTime: formatTime,
    formatDate: formatDate,
    applyDisplay: applyDisplay,
    allowNotice: allowNotice,
    showNative: showNative,
    playSound: playSound,
    showInApp: showInApp,
    navVisible: navVisible,
    usageFill: usageFill,
    usageLabel: usageLabel,
    migrateLegacyPrefs: migrateLegacyPrefs,
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { applyDisplay(); });
  else applyDisplay();
})();
