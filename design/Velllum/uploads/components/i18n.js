// Live UI language for Vellum. Settings › General saves the choice; this
// runtime translates the visible interface and leaves chat text alone.
(function () {
  var SUPPORTED = ["en", "es", "fr", "de", "hi", "ja"];
  var catalogs = { en: null };
  var reverses = {};
  var loading = {};
  var language = "en";
  var languageSeq = 0;
  var applying = false;
  var observer = null;
  var originals = new WeakMap();
  var ATTRS = ["placeholder", "aria-label", "title", "data-tip", "alt"];
  var SKIP = "script,style,code,pre,textarea,noscript,.bubble,.agent-response-content,.xterm,[contenteditable='true'],[data-i18n-skip]";

  function baseLanguage(value) {
    var raw = String(value || "").trim();
    if (!raw || raw === "system") {
      var list = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || "en"];
      for (var i = 0; i < list.length; i++) {
        var code = String(list[i] || "").slice(0, 2).toLowerCase();
        if (SUPPORTED.indexOf(code) >= 0) return code;
      }
      return "en";
    }
    var short = raw.slice(0, 2).toLowerCase();
    return SUPPORTED.indexOf(short) >= 0 ? short : "en";
  }

  function catalogUrl(code) {
    return "components/i18n/" + code + ".json";
  }

  function loadCatalog(code) {
    if (code === "en" || catalogs[code]) return Promise.resolve(catalogs[code] || null);
    if (loading[code]) return loading[code];
    loading[code] = fetch(catalogUrl(code)).then(function (response) {
      if (!response.ok) throw new Error("missing catalog");
      return response.json();
    }).then(function (data) {
      catalogs[code] = data && typeof data === "object" ? data : {};
      var reverse = {};
      Object.keys(catalogs[code]).forEach(function (key) {
        var value = catalogs[code][key];
        if (value && !reverse[value]) reverse[value] = key;
      });
      reverses[code] = reverse;
      return catalogs[code];
    }).catch(function () {
      catalogs[code] = {};
      return catalogs[code];
    });
    return loading[code];
  }

  function pattern(text, code) {
    var catalog = catalogs[code] || {};
    var match = /^(\d+) of (\d+) on$/.exec(text);
    if (match) {
      var ofOn = catalog["{n} of {m} on"] || (code === "es" ? "{n} de {m} activas" : code === "fr" ? "{n} sur {m} activées" : code === "de" ? "{n} von {m} an" : code === "hi" ? "{m} में से {n} चालू" : code === "ja" ? "{m} 件中 {n} 件オン" : null);
      if (ofOn) return ofOn.replace("{n}", match[1]).replace("{m}", match[2]);
    }
    match = /^(\d+)% used$/.exec(text);
    if (match) {
      var used = catalog["{n}% used"] || (code === "es" ? "{n}% usado" : code === "fr" ? "{n} % utilisé" : code === "de" ? "{n} % verbraucht" : code === "hi" ? "{n}% उपयोग" : code === "ja" ? "{n}% 使用" : null);
      if (used) return used.replace("{n}", match[1]);
    }
    match = /^(\d+)% left$/.exec(text);
    if (match) {
      var left = catalog["{n}% left"] || (code === "es" ? "{n}% restante" : code === "fr" ? "{n} % restant" : code === "de" ? "{n} % übrig" : code === "hi" ? "{n}% शेष" : code === "ja" ? "残り {n}%" : null);
      if (left) return left.replace("{n}", match[1]);
    }
    match = /^(\d+)m ago$/.exec(text);
    if (match && code !== "en") {
      return code === "es" ? "hace " + match[1] + " min" : code === "fr" ? "il y a " + match[1] + " min" : code === "de" ? "vor " + match[1] + " Min." : code === "hi" ? match[1] + " मि० पहले" : match[1] + "分前";
    }
    match = /^(\d+)h ago$/.exec(text);
    if (match && code !== "en") {
      return code === "es" ? "hace " + match[1] + " h" : code === "fr" ? "il y a " + match[1] + " h" : code === "de" ? "vor " + match[1] + " Std." : code === "hi" ? match[1] + " घं० पहले" : match[1] + "時間前";
    }
    if (text === "just now" && code !== "en") {
      return code === "es" ? "ahora mismo" : code === "fr" ? "à l'instant" : code === "de" ? "gerade eben" : code === "hi" ? "अभी" : "たった今";
    }
    match = /^Checked (\d+)m ago$/.exec(text);
    if (match && code !== "en") {
      return code === "es" ? "Comprobado hace " + match[1] + " min" : code === "fr" ? "Vérifié il y a " + match[1] + " min" : code === "de" ? "Vor " + match[1] + " Min. geprüft" : code === "hi" ? match[1] + " मि० पहले जाँचा गया" : match[1] + "分前に確認";
    }
    match = /^(\d+) telemetry events? kept on this device\. Nothing is sent off this device\.$/.exec(text);
    if (match) {
      var one = match[1] === "1";
      var key = one ? "{n} telemetry event kept on this device. Nothing is sent off this device." : "{n} telemetry events kept on this device. Nothing is sent off this device.";
      var fallback = code === "es" ? (one ? "{n} evento de telemetría guardado en este dispositivo. No se envía nada fuera de este dispositivo." : "{n} eventos de telemetría guardados en este dispositivo. No se envía nada fuera de este dispositivo.") : code === "fr" ? (one ? "{n} événement de télémétrie conservé sur cet appareil. Rien n'est envoyé hors de cet appareil." : "{n} événements de télémétrie conservés sur cet appareil. Rien n'est envoyé hors de cet appareil.") : code === "de" ? (one ? "{n} Telemetrieereignis auf diesem Gerät gespeichert. Nichts wird von diesem Gerät gesendet." : "{n} Telemetrieereignisse auf diesem Gerät gespeichert. Nichts wird von diesem Gerät gesendet.") : code === "hi" ? (one ? "इस डिवाइस पर {n} टेलीमेट्री इवेंट रखा गया। इस डिवाइस से कुछ नहीं भेजा जाता।" : "इस डिवाइस पर {n} टेलीमेट्री इवेंट रखे गए। इस डिवाइस से कुछ नहीं भेजा जाता।") : code === "ja" ? "この端末にテレメトリイベントが {n} 件保存されています。この端末の外には送信されません。" : null;
      var template = catalog[key] || fallback;
      if (template) return template.replace("{n}", match[1]);
    }
    return null;
  }

  function translate(text, code) {
    if (!text || code === "en") return text;
    var catalog = catalogs[code] || {};
    if (catalog[text]) return catalog[text];
    var patterned = pattern(text, code);
    return patterned || text;
  }

  function skipped(node) {
    var element = node.nodeType === 1 ? node : node.parentElement;
    return !!(element && element.closest && element.closest(SKIP));
  }

  function translateTextNode(node) {
    if (!node || node.nodeType !== 3 || skipped(node)) return;
    var current = node.nodeValue;
    if (!current || !/\S/.test(current)) return;
    var record = originals.get(node);
    var english = record && (current === record.shown || current === record.english) ? record.english : current;
    var lead = english.match(/^\s*/)[0];
    var tail = english.match(/\s*$/)[0];
    var trimmed = english.replace(/^\s+|\s+$/g, "");
    if (!trimmed) return;
    if (!(catalogs[language] && catalogs[language][trimmed])) {
      ["es", "fr", "de", "hi", "ja"].forEach(function (code) {
        if (reverses[code] && reverses[code][trimmed]) trimmed = reverses[code][trimmed];
      });
    }
    english = lead + trimmed + tail;
    var next = language === "en" ? english : lead + translate(trimmed, language) + tail;
    originals.set(node, { english: english, shown: next });
    if (current !== next) node.nodeValue = next;
  }

  function translateAttribute(element, name) {
    if (!element.hasAttribute(name) || skipped(element)) return;
    var current = element.getAttribute(name);
    if (!current) return;
    var key = "attr:" + name;
    var record = originals.get(element);
    var bag = record && record.attrs ? record.attrs : {};
    var english = bag[name] && (current === bag[name].shown || current === bag[name].english) ? bag[name].english : current;
    if (!(catalogs[language] && catalogs[language][english])) {
      ["es", "fr", "de", "hi", "ja"].forEach(function (code) {
        if (reverses[code] && reverses[code][english]) english = reverses[code][english];
      });
    }
    var next = language === "en" ? english : translate(english, language);
    bag[name] = { english: english, shown: next };
    originals.set(element, { attrs: bag });
    if (current !== next) element.setAttribute(name, next);
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      translateTextNode(root);
      return;
    }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      ATTRS.forEach(function (name) { translateAttribute(root, name); });
    }
    var tree = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    var node = tree.currentNode;
    while (node) {
      if (node.nodeType === 3) translateTextNode(node);
      else if (node.nodeType === 1) ATTRS.forEach(function (name) { translateAttribute(node, name); });
      node = tree.nextNode();
    }
  }

  function apply(root) {
    applying = true;
    try { walk(root || document.documentElement); }
    finally { applying = false; }
  }

  function watch() {
    if (observer || typeof MutationObserver === "undefined") return;
    if (window.__vellumI18nObserver) window.__vellumI18nObserver.disconnect();
    observer = new MutationObserver(function (mutations) {
      if (typeof window === "undefined" || applying || language === "en" || window.VellumI18n !== api) return;
      applying = true;
      try {
        mutations.forEach(function (mutation) {
          if (mutation.type === "characterData") translateTextNode(mutation.target);
          else if (mutation.type === "attributes" && mutation.target) translateAttribute(mutation.target, mutation.attributeName);
          else mutation.addedNodes.forEach(function (node) { walk(node); });
        });
      } finally { applying = false; }
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    window.__vellumI18nObserver = observer;
  }

  function setLanguage(value) {
    var next = baseLanguage(value);
    var seq = ++languageSeq;
    return loadCatalog(next).then(function () {
      if (seq !== languageSeq) return language;
      language = next;
      document.documentElement.lang = next;
      apply(document.documentElement);
      if (next !== "en") watch();
      window.dispatchEvent(new CustomEvent("vellum:language", { detail: { language: next } }));
      return next;
    });
  }

  function t(text) {
    return translate(String(text || ""), language);
  }

  var api = {
    supported: SUPPORTED.slice(),
    language: function () { return language; },
    setLanguage: setLanguage,
    apply: apply,
    t: t,
    translate: translate,
  };
  window.VellumI18n = api;

  var start = function () {
    var saved = window.VellumGeneral && window.VellumGeneral.current ? window.VellumGeneral.current().language : "en";
    setLanguage(saved);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
