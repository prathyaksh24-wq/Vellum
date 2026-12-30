// T3 Code-style UI catalogs: gt-react loads hash-keyed locale files and
// translates wrapped messages. Settings › General chooses the locale.
(function () {
  var catalogs = { en: null };
  var englishByLocale = { en: null };
  var language = "en";
  var ready = Promise.resolve();
  var started = false;

  function gt() {
    return window.VellumGT;
  }

  function catalogUrl(code) {
    return "i18n/translations/" + code + ".json";
  }

  function loadJson(code) {
    if (catalogs[code]) return Promise.resolve(catalogs[code]);
    return fetch(catalogUrl(code)).then(function (response) {
      if (!response.ok) throw new Error("missing catalog");
      return response.json();
    }).then(function (data) {
      catalogs[code] = data && typeof data === "object" ? data : {};
      return catalogs[code];
    }).catch(function () {
      catalogs[code] = {};
      return catalogs[code];
    });
  }

  function flatten(value) {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(flatten).join("");
    return "";
  }

  function reverseMap(code) {
    if (englishByLocale[code]) return englishByLocale[code];
    var source = catalogs.en || {};
    var target = catalogs[code] || {};
    var map = {};
    Object.keys(source).forEach(function (hash) {
      var english = source[hash];
      var translated = target[hash];
      if (typeof english === "string" && typeof translated === "string" && translated && !map[english]) {
        map[english] = translated;
      } else if (Array.isArray(english) && Array.isArray(translated)) {
        var flatEnglish = flatten(english);
        var flatTranslated = flatten(translated);
        if (flatEnglish && flatTranslated && !map[flatEnglish]) map[flatEnglish] = flatTranslated;
      }
    });
    englishByLocale[code] = map;
    return map;
  }

  async function loadTranslations(locale) {
    if (!locale || locale === "en") return {};
    return loadJson(locale);
  }

  function resolveSelection(setting) {
    var locales = window.VellumLocales;
    var requested = setting || "system";
    var system = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || "en"];
    if (!locales) return requested === "system" ? "en" : requested;
    if (requested === "system") return locales.resolveLocale("system", system);
    return locales.resolveLocale(requested, system);
  }

  function attach() {
    if (!window.React || !window.ReactDOM || !window.GTProvider || window.ReactDOM.__vellumI18n) return;
    var original = window.ReactDOM.createRoot;
    if (typeof original !== "function") return;
    window.ReactDOM.createRoot = function () {
      var root = original.apply(this, arguments);
      var render = root.render.bind(root);
      root.render = function (element) {
        var tree = window.React.createElement(window.GTProvider, null, element);
        if (!started) {
          ready.then(function () { render(tree); });
          return;
        }
        return render(tree);
      };
      return root;
    };
    window.ReactDOM.__vellumI18n = true;
  }

  function translate(text) {
    if (text == null) return text;
    if (window.VellumGT && window.VellumGT.isMsg && window.VellumGT.isMsg(text)) {
      return translate(String(text.message || text.source || ""));
    }
    var value = String(text);
    if (!value || language === "en") return value;
    return reverseMap(language)[value] || value;
  }

  function applyLanguage(setting) {
    var next = resolveSelection(setting);
    var api = gt();
    ready = Promise.all([loadJson("en"), next === "en" ? Promise.resolve({}) : loadJson(next)]).then(function () {
      englishByLocale[next] = null;
      language = next;
      document.documentElement.lang = next;
      if (!api) return next;
      return Promise.resolve(api.setLocale(next)).then(function () { return next; }).catch(function (error) {
        console.warn("Could not load language", next, error);
        if (!started) return api.setLocale("en").then(function () {
          language = "en";
          document.documentElement.lang = "en";
          return "en";
        });
        return language;
      });
    }).then(function (locale) {
      started = true;
      window.dispatchEvent(new CustomEvent("vellum:language", { detail: { language: locale } }));
      return locale;
    });
    return ready;
  }

  function start() {
    attach();
    var api = gt();
    if (api && api.initializeGT) {
      api.initializeGT({
        defaultLocale: "en",
        locales: window.VellumLocales ? window.VellumLocales.SUPPORTED.slice() : ["en", "de", "es", "fr", "hi", "ja"],
        loadTranslations: loadTranslations,
      });
    }
    var saved = window.VellumGeneral && window.VellumGeneral.current ? window.VellumGeneral.current().language : "en";
    applyLanguage(saved);
  }

  var api = {
    supported: function () { return window.VellumLocales ? window.VellumLocales.SUPPORTED.slice() : ["en"]; },
    language: function () { return language; },
    setLanguage: applyLanguage,
    t: translate,
    translate: translate,
    attach: attach,
    whenReady: function () { return ready; },
  };
  window.VellumI18n = api;
  start();
})();
