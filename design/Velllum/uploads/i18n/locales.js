// Locale matching for Settings › General, following T3 Code's catalog selection.
(function () {
  var DEFAULT_LOCALE = "en";
  var SUPPORTED = ["en", "de", "es", "fr", "hi", "ja"];

  function matchSupported(tag) {
    var normalized = String(tag || "").trim().toLowerCase().replace(/_/g, "-");
    if (!normalized) return "";
    if (SUPPORTED.indexOf(normalized) >= 0) return normalized;
    var language = normalized.split("-")[0];
    return SUPPORTED.indexOf(language) >= 0 ? language : "";
  }

  function resolveLocale(language, systemLocales) {
    if (SUPPORTED.indexOf(language) >= 0) return language;
    var list = systemLocales && systemLocales.length ? systemLocales : [];
    for (var i = 0; i < list.length; i++) {
      var match = matchSupported(list[i]);
      if (match) return match;
    }
    return DEFAULT_LOCALE;
  }

  window.VellumLocales = {
    DEFAULT_LOCALE: DEFAULT_LOCALE,
    SUPPORTED: SUPPORTED.slice(),
    resolveLocale: resolveLocale,
  };
})();
