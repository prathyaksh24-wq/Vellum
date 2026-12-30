var React=window.React;var ReactDOM=window.ReactDOM;
(() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // node_modules/generaltranslation/dist/logging/diagnostics.mjs
  function ensureSentence(text) {
    const trimmed = text.trim();
    if (!trimmed) return "";
    return /[.!?)]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  }
  function stripSentence(text) {
    const trimmed = text.trim();
    let end = trimmed.length;
    while (end > 0) {
      const char = trimmed[end - 1];
      if (char !== "." && char !== "!" && char !== "?") break;
      end -= 1;
    }
    return trimmed.slice(0, end);
  }
  function formatDetails(details) {
    if (!details) return "";
    const detailText = Array.isArray(details) ? details.join(", ") : details;
    if (!detailText.trim()) return "";
    return ensureSentence(`Details: ${detailText}`);
  }
  function formatDiagnosticErrorDetails(error) {
    if (error == null) return void 0;
    return String(error);
  }
  function createDiagnosticMessage({ source, severity, whatHappened, reassurance, why, fix, wayOut, details, docsUrl }) {
    const prefix = source ? severity ? `${source} ${severity}:` : `${source}:` : severity ? `${severity}:` : "";
    const whatAndWhy = why ? `${stripSentence(whatHappened)} because ${stripSentence(why)}` : whatHappened;
    const shouldCombineWayOut = !!fix && !!wayOut && /^[a-z]/.test(stripSentence(wayOut));
    const messageParts = [
      whatAndWhy,
      reassurance,
      shouldCombineWayOut ? `${stripSentence(fix)}, or ${stripSentence(wayOut)}` : fix,
      shouldCombineWayOut ? void 0 : wayOut,
      formatDetails(details)
    ].filter((part2) => !!part2).map(ensureSentence);
    if (docsUrl) messageParts.push(`Learn more: ${docsUrl}`);
    const message = messageParts.join(" ");
    return prefix ? `${prefix} ${message}` : message;
  }
  var init_diagnostics = __esm({
    "node_modules/generaltranslation/dist/logging/diagnostics.mjs"() {
    }
  });

  // node_modules/generaltranslation/dist/settings/settingsUrls.mjs
  var defaultCacheUrl, defaultRuntimeApiUrl;
  var init_settingsUrls = __esm({
    "node_modules/generaltranslation/dist/settings/settingsUrls.mjs"() {
      defaultCacheUrl = "https://cdn.gtx.dev";
      defaultRuntimeApiUrl = "https://api.gtx.dev";
    }
  });

  // node_modules/@generaltranslation/icu/dist/errors/treeErrors.mjs
  var createInvalidVariableNameError, createInvalidBranchKeyError, createPluralCountOutsidePluralError, createReservedVariablePrefixError, createInvalidFormatOptionError, createConflictingFormatsError;
  var init_treeErrors = __esm({
    "node_modules/@generaltranslation/icu/dist/errors/treeErrors.mjs"() {
      createInvalidVariableNameError = (name) => `Message variable "${name}" is not a valid ICU argument name: it is empty or contains whitespace or ICU syntax characters.`;
      createInvalidBranchKeyError = (key) => `Branch key "${key}" is not a valid ICU selector: a key must be non-empty with no whitespace or ICU syntax characters such as - or ., and only plural keys can be =N with an integer N.`;
      createPluralCountOutsidePluralError = () => "The plural count is used outside a cardinal or ordinal plural branch.";
      createReservedVariablePrefixError = (name, reservedPrefix) => `Message variable "${name}" uses the reserved "${reservedPrefix}" prefix.`;
      createInvalidFormatOptionError = (name, kind, reason) => `The ${kind} options of message variable "${name}" are invalid: ${reason}.`;
      createConflictingFormatsError = (name) => `Message variable "${name}" is formatted with different formatting context in one message; give each its own variable name.`;
    }
  });

  // node_modules/@generaltranslation/icu/dist/settings/syntax.mjs
  function isArgumentName(name) {
    return name.length > 0 && !IDENTIFIER_BOUNDARY.test(name);
  }
  function isAsciiLetter(character) {
    return ASCII_LETTER.test(character ?? "");
  }
  function isTagNameCharacter(character) {
    return TAG_NAME_CHARACTER.test(character);
  }
  function isTagName(name) {
    if (!isAsciiLetter(name[0])) return false;
    for (const character of name.slice(1)) if (!isTagNameCharacter(character)) return false;
    return true;
  }
  function isExactKey(key) {
    const number = Number(key.slice(1));
    return key === `=${number}` && Number.isSafeInteger(number);
  }
  function isPluralCategoryKey(key) {
    return key !== "other" && key[0] !== "=";
  }
  var IDENTIFIER_BOUNDARY, ASCII_LETTER, TAG_NAME_CHARACTER, DECIMAL_NUMBER, FALLBACK_BRANCH_KEY, PLURAL_CATEGORY_NAMES, PLURAL_CATEGORIES;
  var init_syntax = __esm({
    "node_modules/@generaltranslation/icu/dist/settings/syntax.mjs"() {
      IDENTIFIER_BOUNDARY = /[\t-\r \x85\xA0\u1680\u2000-\u200A\u200E\u200F\u2028\u2029\u202F\u205F\u3000\x21-\x2F\x3A-\x40\x5B-\x5E\x60\x7B-\x7E\xA1-\xA7\xA9\xAB\xAC\xAE\xB0\xB1\xB6\xBB\xBF\xD7\xF7\u2010-\u2027\u2030-\u203E\u2041-\u2053\u2055-\u205E\u2190-\u245F\u2500-\u2775\u2794-\u2BFF\u2E00-\u2E7F\u3001-\u3003\u3008-\u3020\u3030\uFD3E-\uFD3F\uFE45-\uFE46]/u;
      ASCII_LETTER = /^[A-Za-z]$/u;
      TAG_NAME_CHARACTER = /^[-.0-9_A-Za-z\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}]$/u;
      DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
      FALLBACK_BRANCH_KEY = "other";
      PLURAL_CATEGORY_NAMES = [
        "zero",
        "one",
        "two",
        "few",
        "many",
        "other"
      ];
      PLURAL_CATEGORIES = new Set(PLURAL_CATEGORY_NAMES);
    }
  });

  // node_modules/@generaltranslation/icu/dist/tree/walk.mjs
  function isPlaceholderNode(node) {
    return typeof node !== "string" && node !== 0;
  }
  function isBranchingNode(node) {
    return node[1] === "select" || node[1] === "plural" || node[1] === "selectordinal";
  }
  function isTagNode(node) {
    return node[1] === "tag";
  }
  function messageTreeNodes(tree) {
    if (typeof tree !== "string") return tree;
    return tree ? [tree] : [];
  }
  function forEachPlaceholder(tree, visit) {
    for (const node of messageTreeNodes(tree)) {
      if (!isPlaceholderNode(node)) continue;
      visit(node);
      if (isBranchingNode(node)) for (const branch of Object.values(node[2])) forEachPlaceholder(branch, visit);
      else if (isTagNode(node)) forEachPlaceholder(node[2], visit);
    }
  }
  var init_walk = __esm({
    "node_modules/@generaltranslation/icu/dist/tree/walk.mjs"() {
    }
  });

  // node_modules/@generaltranslation/icu/dist/tree/canonical.mjs
  function compareKeys(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  function sortRecord(record) {
    return Object.fromEntries(Object.entries(record).sort(([a], [b]) => compareKeys(a, b)));
  }
  function appendText(out, text) {
    if (!text) return;
    const last = out.length - 1;
    if (typeof out[last] === "string") out[last] += text;
    else out.push(text);
  }
  function toMessageTree(nodes) {
    if (nodes.length === 0) return "";
    return nodes.length === 1 && typeof nodes[0] === "string" ? nodes[0] : nodes;
  }
  function canonicalStyle(fields) {
    return Object.keys(fields).length ? sortRecord(fields) : void 0;
  }
  var init_canonical = __esm({
    "node_modules/@generaltranslation/icu/dist/tree/canonical.mjs"() {
    }
  });

  // node_modules/@generaltranslation/icu/dist/settings/formatOptions.mjs
  var NUMBER_MESSAGE_OPTIONS, NUMBER_CONTEXT_OPTIONS, TIME_FIELD_OPTIONS, DATE_FIELD_OPTIONS, DATE_TIME_FIELD_SYMBOLS, DATE_MESSAGE_OPTIONS, TIME_MESSAGE_OPTIONS, DATE_TIME_CONTEXT_OPTIONS, DATE_TIME_STYLE_NAMES, NUMBER_STYLE_NAMES, NAMED_NUMBER_STYLES;
  var init_formatOptions = __esm({
    "node_modules/@generaltranslation/icu/dist/settings/formatOptions.mjs"() {
      NUMBER_MESSAGE_OPTIONS = ["style", "unit"];
      NUMBER_CONTEXT_OPTIONS = [
        "currency",
        "currencyDisplay",
        "currencySign",
        "unitDisplay",
        "notation",
        "compactDisplay",
        "minimumIntegerDigits",
        "minimumFractionDigits",
        "maximumFractionDigits",
        "minimumSignificantDigits",
        "maximumSignificantDigits",
        "roundingMode",
        "roundingPriority",
        "roundingIncrement",
        "trailingZeroDisplay",
        "signDisplay",
        "useGrouping",
        "numberingSystem",
        "localeMatcher"
      ];
      TIME_FIELD_OPTIONS = [
        "hour",
        "minute",
        "second",
        "fractionalSecondDigits",
        "dayPeriod",
        "timeZoneName"
      ];
      DATE_FIELD_OPTIONS = [
        "era",
        "year",
        "month",
        "day",
        "weekday",
        ...TIME_FIELD_OPTIONS
      ];
      DATE_TIME_FIELD_SYMBOLS = {
        era: {
          short: "G",
          long: "GGGG",
          narrow: "GGGGG"
        },
        year: {
          numeric: "y",
          "2-digit": "yy"
        },
        month: {
          numeric: "M",
          "2-digit": "MM",
          short: "MMM",
          long: "MMMM",
          narrow: "MMMMM"
        },
        day: {
          numeric: "d",
          "2-digit": "dd"
        },
        weekday: {
          short: "E",
          long: "EEEE",
          narrow: "EEEEE"
        },
        hour: {
          numeric: "j",
          "2-digit": "jj"
        },
        dayPeriod: {
          short: "B",
          long: "BBBB",
          narrow: "BBBBB"
        },
        minute: {
          numeric: "m",
          "2-digit": "mm"
        },
        second: {
          numeric: "s",
          "2-digit": "ss"
        },
        fractionalSecondDigits: {
          1: "S",
          2: "SS",
          3: "SSS"
        },
        timeZoneName: {
          short: "z",
          long: "zzzz",
          shortOffset: "O",
          longOffset: "OOOO",
          shortGeneric: "v",
          longGeneric: "vvvv"
        }
      };
      DATE_MESSAGE_OPTIONS = ["style", ...DATE_FIELD_OPTIONS];
      TIME_MESSAGE_OPTIONS = ["style", ...TIME_FIELD_OPTIONS];
      DATE_TIME_CONTEXT_OPTIONS = [
        "timeZone",
        "calendar",
        "numberingSystem",
        "hour12",
        "hourCycle",
        "formatMatcher",
        "localeMatcher"
      ];
      DATE_TIME_STYLE_NAMES = [
        "full",
        "long",
        "medium",
        "short"
      ];
      NUMBER_STYLE_NAMES = ["currency", "percent"];
      NAMED_NUMBER_STYLES = {
        integer: { maximumFractionDigits: 0 },
        currency: { style: "currency" },
        percent: { style: "percent" }
      };
    }
  });

  // node_modules/@generaltranslation/icu/dist/tree/validateMessageTree.mjs
  function isMessageTree(value, options) {
    return checkTree(value, options) === void 0;
  }
  function checkTree(value, { maxDepth = 64, maxNodes = 1e4 } = {}) {
    return treeError(value, [], 0, {
      maxDepth,
      maxNodes,
      nodes: 0
    }, false);
  }
  function treeError(value, path, depth, state, inPlural) {
    if (depth > state.maxDepth) return [
      path,
      "depth",
      state.maxDepth
    ];
    if (typeof value === "string") return void 0;
    if (!Array.isArray(value)) return [path, "tree"];
    let hasPlaceholder = false;
    for (let index = 0; index < value.length; index++) {
      if (++state.nodes > state.maxNodes) return [
        [...path, index],
        "budget",
        state.maxNodes
      ];
      const node = value[index];
      if (typeof node === "string") {
        if (node === "") return [[...path, index], "emptyText"];
        if (typeof value[index - 1] === "string") return [[...path, index], "adjacentText"];
      } else {
        hasPlaceholder = true;
        const error = nodeError(node, [...path, index], depth, state, inPlural);
        if (error) return error;
      }
    }
    return hasPlaceholder ? void 0 : [path, "text"];
  }
  function nodeError(node, path, depth, state, inPlural) {
    if (node === 0) return inPlural ? void 0 : [path, "count"];
    if (!Array.isArray(node)) return [path, "node"];
    if (typeof node[0] !== "string") return [[...path, 0], "name"];
    if (node[1] === "tag" ? !isTagName(node[0]) : !isArgumentName(node[0])) return [[...path, 0], node[1] === "tag" ? "tagName" : "variableName"];
    if (node.length === 1) return void 0;
    const error = kindError(node, path, depth, state, inPlural);
    if (error) return error;
    const entries = node[1] === "plural" || node[1] === "selectordinal" ? 4 : 3;
    return node.length > entries ? [[...path, entries], "entries"] : void 0;
  }
  function kindError(node, path, depth, state, inPlural) {
    switch (node[1]) {
      case "number":
      case "date":
      case "time": {
        const problem = styleProblem(node[1], node[2]);
        if (!problem) return void 0;
        const stylePath = [...path, 2];
        if (problem.key !== void 0) stylePath.push(problem.key);
        return [
          stylePath,
          "style",
          problem.message
        ];
      }
      case "select":
        return branchesError(node[2], [...path, 2], depth, state, false);
      case "plural":
      case "selectordinal": {
        const offset = node[3];
        if (offset !== void 0 && !Number.isSafeInteger(offset)) return [[...path, 3], "offset"];
        if (offset === 0) return [[...path, 3], "zeroOffset"];
        return branchesError(node[2], [...path, 2], depth, state, true);
      }
      case "tag":
        return treeError(node[2], [...path, 2], depth + 1, state, inPlural);
      default:
        return [[...path, 1], "kind"];
    }
  }
  function formattedNode(name, kind, style, fail) {
    const problem = styleProblem(kind, style);
    if (problem) throw fail(problem.message);
    return style === void 0 ? [name, kind] : [
      name,
      kind,
      style
    ];
  }
  function styleProblem(kind, style) {
    if (style === void 0) return void 0;
    if (typeof style === "string") {
      const names = kind === "number" ? NUMBER_STYLE_NAMES : DATE_TIME_STYLE_NAMES;
      return names.includes(style) ? void 0 : { message: `expected a style name: ${names.join(", ")}` };
    }
    const keys = objectKeys(style);
    if (!keys) return { message: "expected a style name or Intl options" };
    if (!keys.length) return { message: "expected options; leave out an empty style" };
    const contextOptions = kind === "number" ? NUMBER_CONTEXT_OPTIONS : DATE_TIME_CONTEXT_OPTIONS;
    const fields = kind === "number" ? NUMBER_MESSAGE_OPTIONS : kind === "date" ? DATE_FIELD_OPTIONS : TIME_FIELD_OPTIONS;
    for (const key of keys) {
      if (fields.includes(key)) continue;
      return {
        key,
        message: contextOptions.includes(key) ? `"${key}" is formatting context, which a message tree does not hold` : key === "style" ? `"${key}" is written as a style name, like "medium"` : `a ${kind} has no "${key}" option`
      };
    }
    if (kind === "number") {
      if (own(style, "style") !== "unit") return {
        key: "style",
        message: 'expected "unit"'
      };
      const unit = own(style, "unit");
      return typeof unit === "string" && UNIT_IDENTIFIER.test(unit) ? void 0 : {
        key: "unit",
        message: 'expected a unit such as "kilometer"'
      };
    }
    for (const key of keys) {
      const symbols = DATE_TIME_FIELD_SYMBOLS[key];
      const value = own(style, key);
      if (typeof value !== (key === "fractionalSecondDigits" ? "number" : "string") || !own(symbols, String(value))) return {
        key,
        message: `expected one of: ${Object.keys(symbols).join(", ")}`
      };
    }
  }
  function branchesError(branches, path, depth, state, isPlural) {
    const keys = objectKeys(branches);
    if (!keys) return [path, "branches"];
    if (isPlural) {
      for (const key of keys) if (key[0] === "=" && !isExactKey(key)) return [[...path, key], "exactKey"];
    }
    const remaining = state.maxNodes - state.nodes;
    const overBudgetKey = keys[Math.floor(remaining)];
    if (overBudgetKey !== void 0) return [
      [...path, overBudgetKey],
      "budget",
      state.maxNodes
    ];
    state.nodes += keys.length;
    for (const key of keys) {
      if (key[0] === "=" ? !isPlural : !isArgumentName(key)) return [[...path, key], "branchKey"];
      const error = treeError(own(branches, key), [...path, key], depth + 1, state, isPlural);
      if (error) return error;
    }
    return keys.includes("other") ? void 0 : [path, "other"];
  }
  function objectKeys(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.keys(value) : void 0;
  }
  function own(record, key) {
    return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : void 0;
  }
  var UNIT_IDENTIFIER;
  var init_validateMessageTree = __esm({
    "node_modules/@generaltranslation/icu/dist/tree/validateMessageTree.mjs"() {
      init_formatOptions();
      init_syntax();
      UNIT_IDENTIFIER = /^[a-z]+(?:-[a-z]+)*$/;
    }
  });

  // node_modules/@generaltranslation/icu/dist/tree/splitOptions.mjs
  function splitOptions(name, kind, options, fail) {
    const messageKeys = kind === "number" ? NUMBER_MESSAGE_OPTIONS : kind === "date" ? DATE_MESSAGE_OPTIONS : TIME_MESSAGE_OPTIONS;
    const contextKeys = kind === "number" ? NUMBER_CONTEXT_OPTIONS : DATE_TIME_CONTEXT_OPTIONS;
    const messageOptions = {};
    const context = {};
    for (const [key, value] of Object.entries(options)) {
      if (value === void 0) continue;
      if (messageKeys.includes(key)) messageOptions[key] = value;
      else if (contextKeys.includes(key)) context[key] = value;
      else throw fail(`a ${kind} has no "${key}" option`);
    }
    let style;
    if (kind === "number") {
      if (messageOptions.unit !== void 0 && messageOptions.style !== "unit") throw fail(`"unit" needs style: 'unit'`);
      style = messageOptions.style === "unit" ? {
        style: "unit",
        unit: messageOptions.unit
      } : messageOptions.style === "decimal" ? void 0 : messageOptions.style;
    } else {
      const { style: styleName, ...fields } = messageOptions;
      if (styleName !== void 0 && Object.keys(fields).length) throw fail(`a style name cannot be combined with fields`);
      style = styleName ?? canonicalStyle(fields);
    }
    return [formattedNode(name, kind, style, fail), sortRecord(context)];
  }
  function addContext(contexts, name, context) {
    const existing = contexts.get(name);
    if (existing && JSON.stringify(existing) !== JSON.stringify(context)) throw new Error(createConflictingFormatsError(name));
    contexts.set(name, context);
  }
  function toFormats(contexts) {
    return Object.fromEntries([...contexts].filter(([, context]) => Object.keys(context).length));
  }
  var init_splitOptions = __esm({
    "node_modules/@generaltranslation/icu/dist/tree/splitOptions.mjs"() {
      init_treeErrors();
      init_formatOptions();
      init_canonical();
      init_validateMessageTree();
    }
  });

  // node_modules/@generaltranslation/icu/dist/tree/templateToMessage.mjs
  function templateToMessage(strings, holes) {
    if (strings.length === 1 && holes.length === 0) return {
      tree: strings[0] || "",
      values: [],
      formats: {}
    };
    const state = {
      values: [],
      contexts: /* @__PURE__ */ new Map()
    };
    return {
      tree: toMessageTree(build(strings, holes, state, false)),
      values: state.values,
      formats: toFormats(state.contexts)
    };
  }
  function validateName(name) {
    if (name.startsWith("_gt_")) throw new Error(createReservedVariablePrefixError(name, RESERVED_NAME_PREFIX));
    if (!isArgumentName(name)) throw new Error(createInvalidVariableNameError(name));
  }
  function addAnonymousValue(state, value) {
    const name = `${RESERVED_NAME_PREFIX}${state.values.length + 1}`;
    state.values.push([name, value]);
    return name;
  }
  function build(strings, holes, state, inPlural) {
    const out = [];
    strings.forEach((text, i) => {
      appendText(out, text);
      if (i < holes.length) buildHole(out, holes[i], state, inPlural);
    });
    return out;
  }
  function buildHole(out, hole, state, inPlural) {
    if ("name" in hole && hole.name !== void 0) validateName(hole.name);
    switch (hole.kind) {
      case "argument":
        out.push([hole.name]);
        return;
      case "anonymous":
        out.push([addAnonymousValue(state, hole.value)]);
        return;
      case "fragment":
        for (const node of build(hole.strings, hole.holes, state, inPlural)) if (typeof node === "string") appendText(out, node);
        else out.push(node);
        return;
      case "pound":
        if (!inPlural) throw new Error(createPluralCountOutsidePluralError());
        out.push(0);
        return;
      case "number":
      case "date":
      case "time": {
        const name = hole.name ?? addAnonymousValue(state, hole.value);
        const [node, context] = splitOptions(name, hole.kind, hole.options ?? {}, (reason) => new Error(createInvalidFormatOptionError(name, hole.kind, reason)));
        addContext(state.contexts, name, context);
        out.push(node);
        return;
      }
      case "plural":
      case "selectordinal":
      case "select": {
        const name = hole.name ?? addAnonymousValue(state, hole.value);
        const isSelect = hole.kind === "select";
        const branchInPlural = !isSelect;
        const keys = Object.keys(hole.branches).filter((key) => hole.branches[key] != null);
        if (!keys.includes("other")) keys.push(FALLBACK_BRANCH_KEY);
        const branches = /* @__PURE__ */ Object.create(null);
        for (const key of keys.sort(compareKeys)) {
          if (!isArgumentName(key) && (isSelect || !isExactKey(key))) throw new Error(createInvalidBranchKeyError(key));
          const branch = hole.branches[key];
          branches[key] = toMessageTree(branch == null ? [] : typeof branch === "string" ? build([branch], [], state, branchInPlural) : build(branch.strings, branch.holes, state, branchInPlural));
        }
        Object.setPrototypeOf(branches, Object.prototype);
        out.push([
          name,
          hole.kind,
          branches
        ]);
      }
    }
  }
  var RESERVED_NAME_PREFIX;
  var init_templateToMessage = __esm({
    "node_modules/@generaltranslation/icu/dist/tree/templateToMessage.mjs"() {
      init_treeErrors();
      init_syntax();
      init_canonical();
      init_splitOptions();
      RESERVED_NAME_PREFIX = "_gt_";
    }
  });

  // node_modules/@generaltranslation/icu/dist/cache/IntlCache.mjs
  function localesKey(locales) {
    if (typeof locales === "string") return `:${locales}`;
    return JSON.stringify(Array.isArray(locales) ? locales.map(String) : String(locales));
  }
  var MAX_INSTANCES, IntlCache, intlCache;
  var init_IntlCache = __esm({
    "node_modules/@generaltranslation/icu/dist/cache/IntlCache.mjs"() {
      MAX_INSTANCES = 256;
      IntlCache = class IntlCache2 {
        constructor(constructors, instances = /* @__PURE__ */ new WeakMap()) {
          this.constructors = constructors;
          this.instances = instances;
        }
        /**
        * The instance for these arguments: the same one until the cache is full.
        * The locales are always passed in: the cache has no default of its own.
        */
        get(constructor, locales, ...rest) {
          const given = { ...rest[0] };
          const names = Object.keys(given);
          const options = names.length > 1 ? Object.fromEntries(names.sort().map((name) => [name, given[name]])) : given;
          const key = `${localesKey(locales)}|${JSON.stringify(options)}`;
          const Constructor = this.constructors[constructor];
          let instances = this.instances.get(Constructor);
          if (!instances) this.instances.set(Constructor, instances = /* @__PURE__ */ new Map());
          let instance = instances.get(key);
          if (!instance) {
            instance = new Constructor(locales, options);
            if (instances.size >= MAX_INSTANCES) instances.clear();
            instances.set(key, instance);
          }
          return instance;
        }
        /**
        * A cache of these constructors too, for a package's own formats. It shares
        * this cache's instances, so each one is still built once.
        */
        extend(more) {
          return new IntlCache2(Object.assign(Object.create(this.constructors), more), this.instances);
        }
      };
      intlCache = new IntlCache(Intl);
    }
  });

  // node_modules/@generaltranslation/icu/dist/formatter/formatMessageTree.mjs
  function formatMessageTree(tree, locales, values, options) {
    return formatParsedTree(tree, "", locales, values, options);
  }
  function formatParsedTree(tree, icu, locales, values, { formats, timeZone: timeZone2 }) {
    if (typeof tree === "string") return tree;
    const context = {
      icu,
      locales,
      values,
      formats,
      timeZone: timeZone2
    };
    const parts = formatNodes(visitedNodes(tree, context), context);
    if (parts.length === 1) return parts[0];
    return parts.length ? parts : "";
  }
  function formatNodes(nodes, context, currentPluralValue) {
    const result = [];
    const append = (value) => {
      const previous = result[result.length - 1];
      if (typeof previous === "string" && typeof value === "string") result[result.length - 1] = previous + value;
      else result.push(value);
    };
    for (const node of nodes) {
      if (typeof node === "string") {
        append(node);
        continue;
      }
      if (node === 0) {
        if (currentPluralValue === void 0) throw new TypeError("The plural count is outside a plural or selectordinal branch.");
        append(intlCache.get("NumberFormat", context.locales).format(currentPluralValue));
        continue;
      }
      const name = node[0];
      switch (node[1]) {
        case void 0: {
          const value = requireValue(context.values, name);
          append(isDateValue(value) ? intlCache.get("DateTimeFormat", context.locales, {
            dateStyle: "short",
            timeStyle: "short",
            timeZone: context.timeZone
          }).format(value) : plainValueText(value));
          break;
        }
        case "number": {
          const value = numberValue(name, requireValue(context.values, name));
          const style = node[2];
          const { scale, ...intlOptions } = {
            ...typeof style === "string" ? ownOption(NAMED_NUMBER_STYLES, style) ?? unknownStyle(name, style) : style,
            ...formatsOf(context, name)
          };
          if (intlOptions.style === "currency" && !intlOptions.currency) throw new TypeError(`The variable "${name}" is formatted as currency, but no currency was given.`);
          const scaledValue = applyScale(value, scale);
          if (typeof scaledValue !== "bigint" && !Number.isFinite(Number(scaledValue)) && (typeof value !== "number" || Number.isFinite(value))) throw new RangeError(`The variable "${name}" is too large for Intl to format.`);
          const formatter = intlCache.get("NumberFormat", context.locales, intlOptions);
          const { numberingSystem } = intlOptions;
          if (numberingSystem && formatter.resolvedOptions().numberingSystem !== numberingSystem) throw new RangeError(`The variable "${name}" has the numbering system "${numberingSystem}", which Intl does not have.`);
          append(formatter.format(scaledValue));
          break;
        }
        case "date":
        case "time": {
          const value = requireValue(context.values, name);
          if (typeof value !== "number" && !isDateValue(value)) throw new TypeError(`The variable "${name}" must be a Date or a number.`);
          const isDate = node[1] === "date";
          const named = node[2] ?? "medium";
          const styleOptions = typeof named === "string" ? DATE_TIME_STYLES.has(named) ? { [isDate ? "dateStyle" : "timeStyle"]: named } : unknownStyle(name, named) : named;
          const options = {
            ...styleOptions,
            ...formatsOf(context, name)
          };
          const formatter = intlCache.get("DateTimeFormat", context.locales, {
            ...withLocaleHourPadding(options),
            timeZone: options.timeZone ?? context.timeZone
          });
          const fields = Object.keys(styleOptions);
          const alone = fields.every((field) => field === "era" || field === "timeZoneName");
          if (alone && fields.length > 1) throw new RangeError(`The variable "${name}" needs a date or time field beside its era and time zone name.`);
          append(alone && fields.length ? formatter.formatToParts(value).filter((part2) => part2.type === fields[0]).map((part2) => part2.value).join("") : formatter.format(value));
          break;
        }
        case "select": {
          const branches = node[2];
          const value = requireValue(context.values, name);
          if (typeof value !== "string") throw new TypeError(`The variable "${name}" must be a string.`);
          const branch = ownBranch(branches, value, context) ?? ownBranch(branches, "other", context);
          if (!branch) throw invalidSelection(name, value, branches);
          formatNodes(branch, context).forEach(append);
          break;
        }
        case "plural":
        case "selectordinal": {
          const [, kind, branches, offset = 0] = node;
          const rawValue = numberValue(name, requireValue(context.values, name));
          const value = typeof rawValue === "bigint" ? rawValue : Number(rawValue);
          let branch = ownBranch(branches, `=${value}`, context);
          const adjustedValue = typeof value === "bigint" ? value - BigInt(offset) : value - offset;
          if (!branch && hasPluralCategoryOption(branches)) branch = ownBranch(branches, selectCategory(getPluralRules(context, kind === "plural" ? "cardinal" : "ordinal"), toPluralRulesNumber(adjustedValue)), context);
          branch ?? (branch = ownBranch(branches, FALLBACK_BRANCH_KEY, context));
          if (!branch) throw invalidSelection(name, rawValue, branches);
          formatNodes(branch, context, adjustedValue).forEach(append);
          break;
        }
        case "tag": {
          const formatter = requireValue(context.values, name);
          if (typeof formatter !== "function") throw new TypeError(`The tag variable "${name}" must be a function.`);
          const formatted = formatter(formatNodes(visitedNodes(node[2], context), context, currentPluralValue));
          if (Array.isArray(formatted)) formatted.forEach(append);
          else append(formatted);
          break;
        }
        default:
          throw new TypeError(`The variable "${name}" has the kind "${String(node[1])}", which is not a kind of message tree node.`);
      }
    }
    return result;
  }
  function withLocaleHourPadding(options) {
    if (options.hour !== "numeric") return options;
    return {
      ...options,
      ...options.minute && { minute: "numeric" },
      ...options.second && { second: "numeric" }
    };
  }
  function formatsOf(context, name) {
    return ownOption(context.formats, name);
  }
  function ownBranch(branches, key, context) {
    const branch = ownOption(branches, key);
    return branch === void 0 ? void 0 : visitedNodes(branch, context);
  }
  function visitedNodes(tree, { icu }) {
    if (!icu && typeof tree !== "string" && !tree.some((node) => typeof node !== "string")) throw new TypeError("An array without a placeholder is not a message tree. Text without placeholders is a string.");
    return messageTreeNodes(tree);
  }
  function plainValueText(value) {
    if (value == null) return "";
    return typeof value === "string" || typeof value === "number" || typeof value === "bigint" || typeof value === "boolean" ? String(value) : value;
  }
  function isDateValue(value) {
    return Object.prototype.toString.call(value) === "[object Date]";
  }
  function requireValue(values, name) {
    if (!Object.prototype.hasOwnProperty.call(values, name)) throw new Error(`No value was provided for the variable "${name}".`);
    return values[name];
  }
  function numberValue(name, value) {
    if (typeof value === "number" || typeof value === "bigint" || typeof value === "string" && DECIMAL_NUMBER.test(value.trim())) return value;
    throw new TypeError(`The variable "${name}" must be a number, a bigint or a numeric string.`);
  }
  function applyScale(value, scale) {
    if (scale === void 0) return value;
    const exponent = Math.round(Math.log10(scale));
    const isNumber = typeof value === "number" && Number.isFinite(value);
    const isDecimalString = typeof value === "string" && DECIMAL_NUMBER.test(value.trim());
    if (Number(`1e${exponent}`) === scale && (isNumber && value !== 0 || typeof value === "bigint" || isDecimalString)) {
      const [digits, ownExponent = 0] = (isNumber ? value.toExponential() : String(value).trim()).split(/e/i);
      return `${digits}e${Number(ownExponent) + exponent}`;
    }
    if (typeof value === "bigint") {
      if (!Number.isInteger(scale)) throw new RangeError(`Cannot apply fractional scale ${scale} to a bigint value.`);
      return value * BigInt(scale);
    }
    return Number(value) * scale;
  }
  function getPluralRules(context, type) {
    if (typeof Intl.PluralRules !== "function") {
      const error = /* @__PURE__ */ new Error('Intl.PluralRules is not available in this environment.\nTry polyfilling it using "@formatjs/intl-pluralrules"\n');
      error.code = "MISSING_INTL_API";
      error.originalMessage = context.icu;
      throw error;
    }
    return intlCache.get("PluralRules", context.locales, { type });
  }
  function selectCategory(rules, value) {
    let known = categories.get(rules);
    if (!known) categories.set(rules, known = /* @__PURE__ */ new Map());
    let category = known.get(value);
    if (category === void 0) {
      category = rules.select(value);
      if (known.size >= MAX_CATEGORIES) known.clear();
      known.set(value, category);
    }
    return category;
  }
  function toPluralRulesNumber(value) {
    const numberValue2 = Number(value);
    if (typeof value === "bigint" && Math.abs(numberValue2) > 9007199254740991) throw new RangeError(`Cannot select a plural category for bigint ${value} outside the safe integer range.`);
    return numberValue2;
  }
  function hasPluralCategoryOption(options) {
    return Object.keys(options).some(isPluralCategoryKey);
  }
  function ownOption(options, key) {
    return Object.prototype.hasOwnProperty.call(options, key) ? options[key] : void 0;
  }
  function unknownStyle(name, style) {
    throw new RangeError(`The variable "${name}" has the style "${style}", which is not an ICU style name. ICU patterns are not supported; write a skeleton, like ::.00 or ::yMMMd.`);
  }
  function invalidSelection(name, value, options) {
    return /* @__PURE__ */ new RangeError(`The variable "${name}" value ${JSON.stringify(String(value))} did not match any of: ${Object.keys(options).join(", ")}.`);
  }
  var DATE_TIME_STYLES, DEFAULT_DATE_TIME_STYLE, categories, MAX_CATEGORIES;
  var init_formatMessageTree = __esm({
    "node_modules/@generaltranslation/icu/dist/formatter/formatMessageTree.mjs"() {
      init_IntlCache();
      init_syntax();
      init_walk();
      init_formatOptions();
      DATE_TIME_STYLES = new Set(DATE_TIME_STYLE_NAMES);
      DEFAULT_DATE_TIME_STYLE = "medium";
      categories = /* @__PURE__ */ new WeakMap();
      MAX_CATEGORIES = 256;
    }
  });

  // node_modules/@generaltranslation/icu/dist/internal.mjs
  var init_internal = __esm({
    "node_modules/@generaltranslation/icu/dist/internal.mjs"() {
      init_templateToMessage();
      init_syntax();
      init_formatOptions();
      init_formatMessageTree();
      init_walk();
      init_IntlCache();
    }
  });

  // node_modules/@generaltranslation/format/dist/errors/formattingErrors.mjs
  var createInvalidCutoffStyleError;
  var init_formattingErrors = __esm({
    "node_modules/@generaltranslation/format/dist/errors/formattingErrors.mjs"() {
      createInvalidCutoffStyleError = (style) => `generaltranslation Formatting Error: Invalid cutoff style: ${style}.`;
    }
  });

  // node_modules/@generaltranslation/format/dist/formatting/custom-formats/CutoffFormat/constants.mjs
  var DEFAULT_TERMINATOR_KEY, TERMINATOR_MAP;
  var init_constants = __esm({
    "node_modules/@generaltranslation/format/dist/formatting/custom-formats/CutoffFormat/constants.mjs"() {
      DEFAULT_TERMINATOR_KEY = "DEFAULT_TERMINATOR_KEY";
      TERMINATOR_MAP = {
        ellipsis: {
          fr: {
            terminator: "\u2026",
            separator: "\u202F"
          },
          zh: {
            terminator: "\u2026\u2026",
            separator: void 0
          },
          ja: {
            terminator: "\u2026\u2026",
            separator: void 0
          },
          [DEFAULT_TERMINATOR_KEY]: {
            terminator: "\u2026",
            separator: void 0
          }
        },
        none: { [DEFAULT_TERMINATOR_KEY]: {
          terminator: void 0,
          separator: void 0
        } }
      };
    }
  });

  // node_modules/@generaltranslation/format/dist/formatting/custom-formats/CutoffFormat/CutoffFormat.mjs
  var NO_LANGUAGE, CutoffFormatConstructor;
  var init_CutoffFormat = __esm({
    "node_modules/@generaltranslation/format/dist/formatting/custom-formats/CutoffFormat/CutoffFormat.mjs"() {
      init_internal();
      init_formattingErrors();
      init_constants();
      NO_LANGUAGE = "und";
      CutoffFormatConstructor = class CutoffFormatConstructor2 {
        static resolveLocale(locales) {
          try {
            const localesList = !locales ? [NO_LANGUAGE] : Array.isArray(locales) ? locales.map(String) : [String(locales)];
            const [canonicalLocale] = Intl.getCanonicalLocales(localesList);
            return canonicalLocale ?? NO_LANGUAGE;
          } catch {
            return NO_LANGUAGE;
          }
        }
        /**
        * Constructor
        * @param {Intl.LocalesArgument} locales - The locales to use for formatting.
        * @param {CutoffFormatOptions} options - The options for formatting.
        * @param {number} [options.maxChars] - The maximum number of characters to display.
        * - Undefined values are treated as no cutoff.
        * - Negative values follow .slice() behavior and terminator will be added before the value.
        * - 0 will result in an empty string.
        * - If cutoff results in an empty string, no terminator is added.
        * @param {CutoffFormatStyle} [options.style='ellipsis'] - The style of the terminator.
        * @param {string} [options.terminator] - Optional override the terminator to use.
        * @param {string} [options.separator] - Optional override the separator to use between the terminator and the value.
        * - If no terminator is provided, then separator is ignored.
        *
        * @example
        * const format = new CutoffFormat('en', { maxChars: 5 });
        * format.format('Hello, world!'); // 'Hello...'
        *
        * const format = new CutoffFormat('en', { maxChars: -3 });
        * format.format('Hello, world!'); // '...ld!'
        */
        constructor(locales, options = {}) {
          this.locale = CutoffFormatConstructor2.resolveLocale(locales);
          const style = options.style ?? "ellipsis";
          if (!TERMINATOR_MAP[style]) throw new Error(createInvalidCutoffStyleError(style));
          const presetTerminatorOptions = options.maxChars === void 0 ? void 0 : TERMINATOR_MAP[style][intlCache.get("Locale", this.locale).language] || TERMINATOR_MAP[style]["DEFAULT_TERMINATOR_KEY"];
          let terminator = options.terminator ?? presetTerminatorOptions?.terminator;
          let separator = terminator != null ? options.separator ?? presetTerminatorOptions?.separator : void 0;
          this.additionLength = (terminator?.length ?? 0) + (separator?.length ?? 0);
          if (options.maxChars !== void 0 && Math.abs(options.maxChars) < this.additionLength) {
            terminator = void 0;
            separator = void 0;
          }
          this.options = {
            maxChars: options.maxChars,
            style: options.maxChars === void 0 ? void 0 : style,
            terminator,
            separator
          };
        }
        /**
        * Format a value according to the cutoff options, returning a formatted string.
        *
        * @param {string} value - The string value to format with cutoff behavior.
        * @returns {string} The formatted string with terminator applied if cutoff occurs.
        *
        * @example
        * const formatter = new CutoffFormatConstructor('en', { maxChars: 8, style: 'ellipsis' });
        * formatter.format('Hello, world!'); // Returns 'Hello, w...'
        */
        format(value) {
          return this.formatToParts(value).join("");
        }
        /**
        * Format a value to parts according to the cutoff options, returning an array of string parts.
        * This method breaks down the formatted result into individual components for more granular control.
        *
        * @param {string} value - The string value to format with cutoff behavior.
        * @returns {CutoffParts} An array of string parts representing the formatted result.
        *   - For positive maxChars: [cutoffValue, separator?, terminator?]
        *   - For negative maxChars: [terminator?, separator?, cutoffValue]
        *   - For no cutoff: [originalValue]
        *
        * @example
        * const formatter = new CutoffFormatConstructor('en', { maxChars: 5, style: 'ellipsis' });
        * formatter.formatToParts('Hello, world!'); // Returns ['Hello', '...']
        */
        formatToParts(value) {
          const { maxChars, terminator, separator } = this.options;
          const adjustedChars = maxChars === void 0 || Math.abs(maxChars) >= value.length ? maxChars : maxChars >= 0 ? Math.max(0, maxChars - this.additionLength) : Math.min(0, maxChars + this.additionLength);
          const slicedValue = adjustedChars !== void 0 && adjustedChars > -1 ? value.slice(0, adjustedChars) : value.slice(adjustedChars);
          if (maxChars == null || adjustedChars == null || adjustedChars === 0 || terminator == null || value.length <= Math.abs(maxChars)) return [slicedValue];
          if (adjustedChars > 0) return separator != null ? [
            slicedValue,
            separator,
            terminator
          ] : [slicedValue, terminator];
          return separator != null ? [
            terminator,
            separator,
            slicedValue
          ] : [terminator, slicedValue];
        }
        /**
        * Get the resolved options
        * @returns {ResolvedCutoffFormatOptions} The resolved options.
        */
        resolvedOptions() {
          return this.options;
        }
      };
    }
  });

  // node_modules/@generaltranslation/format/dist/cache/IntlCache.mjs
  var intlCache2;
  var init_IntlCache2 = __esm({
    "node_modules/@generaltranslation/format/dist/cache/IntlCache.mjs"() {
      init_internal();
      init_CutoffFormat();
      intlCache2 = intlCache.extend({ CutoffFormat: CutoffFormatConstructor });
    }
  });

  // node_modules/@generaltranslation/format/dist/formatting/format.mjs
  function _formatNum({ value, locales, options }) {
    return intlCache2.get("NumberFormat", locales, {
      numberingSystem: "latn",
      ...options
    }).format(value);
  }
  function _formatDateTime({ value, locales, options }) {
    return intlCache2.get("DateTimeFormat", locales, {
      calendar: "gregory",
      numberingSystem: "latn",
      ...options
    }).format(value);
  }
  function _formatCurrency({ value, locales, currency, options }) {
    return intlCache2.get("NumberFormat", locales, {
      numberingSystem: "latn",
      ...options,
      style: "currency",
      currency
    }).format(value);
  }
  function _formatList({ value, locales, options }) {
    return intlCache2.get("ListFormat", locales, {
      type: "conjunction",
      style: "long",
      ...options
    }).format(value.map(String));
  }
  function _formatListToParts({ value, locales, options }) {
    const formatListParts = intlCache2.get("ListFormat", locales, {
      type: "conjunction",
      style: "long",
      ...options
    }).formatToParts(value.map((item) => (typeof item === "string" || typeof item === "number" ? String(item) : "") || "1"));
    let partIndex = 0;
    return formatListParts.map((part2) => {
      if (part2.type === "element") return value[partIndex++];
      return part2.value;
    });
  }
  function _selectRelativeTimeUnit(date2, baseDate) {
    const now = baseDate.getTime();
    const diffMs = date2.getTime() - now;
    const absDiffMs = Math.abs(diffMs);
    const sign = diffMs < 0 ? -1 : 1;
    const seconds = Math.floor(absDiffMs / 1e3);
    const minutes = Math.floor(absDiffMs / 6e4);
    const hours = Math.floor(absDiffMs / 36e5);
    const days = Math.floor(absDiffMs / 864e5);
    const weeks = Math.floor(absDiffMs / 6048e5);
    const months = Math.floor(absDiffMs / 2592e6);
    const years = Math.floor(absDiffMs / 31536e6);
    if (seconds < 60) return {
      value: sign * seconds,
      unit: "second"
    };
    if (minutes < 60) return {
      value: sign * minutes,
      unit: "minute"
    };
    if (hours < 24) return {
      value: sign * hours,
      unit: "hour"
    };
    if (days < 7) return {
      value: sign * days,
      unit: "day"
    };
    if (days < 28) return {
      value: sign * weeks,
      unit: "week"
    };
    if (months < 1) return {
      value: sign * weeks,
      unit: "week"
    };
    if (months < 12) return {
      value: sign * months,
      unit: "month"
    };
    if (years < 1) return {
      value: sign * months,
      unit: "month"
    };
    return {
      value: sign * years,
      unit: "year"
    };
  }
  function _formatRelativeTime({ value, unit, locales, options }) {
    return intlCache2.get("RelativeTimeFormat", locales, {
      style: "long",
      numeric: "auto",
      ...options
    }).format(value, unit);
  }
  var init_format = __esm({
    "node_modules/@generaltranslation/format/dist/formatting/format.mjs"() {
      init_IntlCache2();
    }
  });

  // node_modules/@generaltranslation/icu/dist/index.mjs
  var init_dist = __esm({
    "node_modules/@generaltranslation/icu/dist/index.mjs"() {
      init_formatMessageTree();
      init_validateMessageTree();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/isSameLanguage.mjs
  function _getLocaleLanguage(locale2) {
    try {
      return intlCache2.get("Locale", locale2).language;
    } catch {
      return;
    }
  }
  function _isSameLanguage(...locales) {
    try {
      const languages = locales.flat().map((locale2) => intlCache2.get("Locale", locale2).language);
      return languages.every((language) => language === languages[0]);
    } catch (error) {
      console.error(error);
      return false;
    }
  }
  var init_isSameLanguage = __esm({
    "node_modules/@generaltranslation/format/dist/locales/isSameLanguage.mjs"() {
      init_IntlCache2();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/customLocaleMapping.mjs
  function isCustomLocaleObject(value) {
    return typeof value === "object" && value !== null;
  }
  var getCustomProperty, getCustomLocaleCode;
  var init_customLocaleMapping = __esm({
    "node_modules/@generaltranslation/format/dist/locales/customLocaleMapping.mjs"() {
      getCustomProperty = (customMapping, locale2, property) => {
        const value = customMapping[locale2];
        if (!value) return void 0;
        if (typeof value === "string") return property === "name" ? value : void 0;
        return value[property];
      };
      getCustomLocaleCode = (customMapping, locale2) => {
        const value = customMapping?.[locale2];
        return isCustomLocaleObject(value) && typeof value.code === "string" ? value.code : void 0;
      };
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/displayNames.mjs
  function languageDisplayName(names, code) {
    const name = names.of(code);
    if (name && name !== code) return name;
    if (code === "grc") return "Ancient Greek";
    if (code === "zgh") return "Standard Moroccan Tamazight";
    return code;
  }
  function displayNamesIn(locales, type) {
    const key = JSON.stringify(locales);
    let supported = supportedLocales.get(key);
    if (!supported) {
      supported = Intl.DisplayNames.supportedLocalesOf(locales.filter((locale2) => Boolean(locale2)));
      if (supportedLocales.size >= maxSupportedLocales) supportedLocales.delete(supportedLocales.keys().next().value);
      supportedLocales.set(key, supported);
    }
    return supported.length ? intlCache2.get("DisplayNames", supported, { type }) : NO_NAMES;
  }
  var NO_NAMES, maxSupportedLocales, supportedLocales;
  var init_displayNames = __esm({
    "node_modules/@generaltranslation/format/dist/locales/displayNames.mjs"() {
      init_IntlCache2();
      NO_NAMES = { of: (code) => code };
      maxSupportedLocales = 1e3;
      supportedLocales = /* @__PURE__ */ new Map();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/isValidLocale.mjs
  var scriptExceptions, isCustomLanguage, maxValidityCacheSize, validityCache, _isValidLocale, SUBTAG_NAMES_LOCALE, validateLocaleCode, _standardizeLocale;
  var init_isValidLocale = __esm({
    "node_modules/@generaltranslation/format/dist/locales/isValidLocale.mjs"() {
      init_IntlCache2();
      init_customLocaleMapping();
      init_displayNames();
      scriptExceptions = /* @__PURE__ */ new Set([
        "Cham",
        "Jamo",
        "Kawi",
        "Lisu",
        "Toto",
        "Thai"
      ]);
      isCustomLanguage = (language) => {
        return language >= "qaa" && language <= "qtz";
      };
      maxValidityCacheSize = 1e3;
      validityCache = /* @__PURE__ */ new Map();
      _isValidLocale = (locale2, customMapping) => {
        locale2 = getCustomLocaleCode(customMapping, locale2) || locale2;
        let isValid = validityCache.get(locale2);
        if (isValid === void 0) {
          isValid = validateLocaleCode(locale2);
          if (validityCache.size >= maxValidityCacheSize) validityCache.delete(validityCache.keys().next().value);
          validityCache.set(locale2, isValid);
        }
        return isValid;
      };
      SUBTAG_NAMES_LOCALE = "en";
      validateLocaleCode = (locale2) => {
        try {
          const localeObject = intlCache2.get("Locale", locale2);
          const { language, region, script } = localeObject;
          if (!language || language === "und") return false;
          const partCount = 1 + Number(Boolean(region)) + Number(Boolean(script));
          if (locale2.split("-").length !== partCount && localeObject.toString().split("-").length !== partCount) return false;
          const displayLanguageNames = intlCache2.get("DisplayNames", [SUBTAG_NAMES_LOCALE], { type: "language" });
          if (languageDisplayName(displayLanguageNames, language) === language && !isCustomLanguage(language)) return false;
          if (region) {
            if (intlCache2.get("DisplayNames", [SUBTAG_NAMES_LOCALE], { type: "region" }).of(region) === region) return false;
          }
          if (script) {
            if (intlCache2.get("DisplayNames", [SUBTAG_NAMES_LOCALE], { type: "script" }).of(script) === script && !scriptExceptions.has(script)) return false;
          }
          return true;
        } catch {
          return false;
        }
      };
      _standardizeLocale = (locale2) => {
        try {
          return Intl.getCanonicalLocales(locale2)[0];
        } catch {
          return locale2;
        }
      };
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/approvedLocales.mjs
  function _prepareApprovedLocales(approvedLocales, customMapping) {
    let allValid = true;
    const languages = /* @__PURE__ */ new Set();
    const byLanguage = /* @__PURE__ */ new Map();
    for (const approvedLocale of approvedLocales) {
      if (!_isValidLocale(approvedLocale, customMapping)) {
        allValid = false;
        continue;
      }
      const language = _getLocaleLanguage(approvedLocale);
      if (language === void 0) continue;
      languages.add(language);
      let bucket = byLanguage.get(language);
      if (bucket === void 0) {
        bucket = /* @__PURE__ */ new Set();
        byLanguage.set(language, bucket);
      }
      bucket.add(_standardizeLocale(approvedLocale));
    }
    return {
      allValid,
      languages,
      byLanguage
    };
  }
  var init_approvedLocales = __esm({
    "node_modules/@generaltranslation/format/dist/locales/approvedLocales.mjs"() {
      init_isSameLanguage();
      init_isValidLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/isSameDialect.mjs
  function _isSameDialect(...locales) {
    try {
      const localeObjects = locales.flat().map((locale2) => intlCache2.get("Locale", _standardizeLocale(locale2)));
      const languages = new Set(localeObjects.map(({ language }) => language));
      const regions = new Set(localeObjects.map(({ region }) => region).filter(Boolean));
      const scripts = new Set(localeObjects.map(({ script }) => script).filter(Boolean));
      return languages.size <= 1 && regions.size <= 1 && scripts.size <= 1;
    } catch (error) {
      console.error(error);
      return false;
    }
  }
  var init_isSameDialect = __esm({
    "node_modules/@generaltranslation/format/dist/locales/isSameDialect.mjs"() {
      init_IntlCache2();
      init_isValidLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/requiresTranslation.mjs
  function _requiresTranslationWithScope(sourceLocale, targetLocale, approvedScope, customMapping) {
    if (approvedScope && !approvedScope.allValid || !_isValidLocale(sourceLocale, customMapping) || !_isValidLocale(targetLocale, customMapping)) return false;
    if (_isSameDialect(sourceLocale, targetLocale)) return false;
    if (!approvedScope) return true;
    const targetLanguage = _getLocaleLanguage(targetLocale);
    return targetLanguage !== void 0 && approvedScope.languages.has(targetLanguage);
  }
  var init_requiresTranslation = __esm({
    "node_modules/@generaltranslation/format/dist/locales/requiresTranslation.mjs"() {
      init_isSameDialect();
      init_isSameLanguage();
      init_isValidLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/determineLocale.mjs
  function truncateTag(tag) {
    const subtags = tag.split("-");
    subtags.pop();
    if (subtags.length > 1 && subtags[subtags.length - 1].length === 1) subtags.pop();
    return subtags.length ? subtags.join("-") : void 0;
  }
  function lookupLocale(requested, available, sameScript) {
    for (const requestedLocale of requested) for (let range = requestedLocale.tag; range; range = truncateTag(range)) {
      const match = available.find((locale2) => locale2.tag === range && (!sameScript || locale2.script === requestedLocale.script));
      if (match) return {
        requested: requestedLocale,
        available: match
      };
    }
  }
  function _determineLocale(requested, available, localeMatcher) {
    if (localeMatcher === "lookup") return lookupLocale(requested, available, false);
    const languages = Array.from(new Set(requested.map(({ language }) => language)));
    for (const language of languages) {
      const requestedLanguage = requested.filter((locale2) => locale2.language === language);
      const availableLanguage = available.filter((locale2) => locale2.language === language);
      const scripts = Array.from(new Set(requestedLanguage.map(({ script }) => script)));
      for (const script of scripts) {
        const requestedScript = requestedLanguage.filter((locale2) => locale2.script === script);
        const match = lookupLocale(requestedScript, availableLanguage, true);
        if (match) return match;
        const scriptMatch = availableLanguage.find((locale2) => locale2.script === script);
        if (scriptMatch) return {
          requested: requestedScript[0],
          available: scriptMatch
        };
      }
      const truncated = lookupLocale(requestedLanguage, availableLanguage, false);
      if (truncated) return truncated;
    }
  }
  var init_determineLocale = __esm({
    "node_modules/@generaltranslation/format/dist/locales/determineLocale.mjs"() {
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/resolveCanonicalLocale.mjs
  function _resolveCanonicalLocale(locale2, customMapping) {
    const customLocaleCode = getCustomLocaleCode(customMapping, locale2);
    return customLocaleCode && _isValidLocale(customLocaleCode) ? customLocaleCode : locale2;
  }
  var init_resolveCanonicalLocale = __esm({
    "node_modules/@generaltranslation/format/dist/locales/resolveCanonicalLocale.mjs"() {
      init_customLocaleMapping();
      init_isValidLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/getLocaleEmoji.mjs
  function _getLocaleEmoji(locale2, customMapping) {
    const aliasedLocale = locale2;
    locale2 = _resolveCanonicalLocale(locale2, customMapping);
    try {
      const standardizedLocale = _standardizeLocale(locale2);
      const localeObject = intlCache2.get("Locale", standardizedLocale);
      const { language, region } = localeObject;
      if (customMapping) for (const l of [
        aliasedLocale,
        locale2,
        standardizedLocale,
        language
      ]) {
        const customEmoji = getCustomProperty(customMapping, l, "emoji");
        if (customEmoji) return customEmoji;
      }
      const regionEmoji = region && getSupportedRegionEmoji(region);
      if (regionEmoji) return regionEmoji;
      const extrapolated = localeObject.maximize();
      return exceptions[extrapolated.language] || getRegionEmoji(extrapolated.region || "");
    } catch {
      return defaultEmoji;
    }
  }
  function getRegionEmoji(region) {
    return getSupportedRegionEmoji(region) || "\u{1F30D}";
  }
  function getSupportedRegionEmoji(region) {
    const normalizedRegion = region.toUpperCase();
    const specialEmoji = specialRegionEmojis[normalizedRegion];
    if (specialEmoji) return specialEmoji;
    if (!flagRegions.has(normalizedRegion)) return void 0;
    return String.fromCodePoint(normalizedRegion.charCodeAt(0) + regionalIndicatorOffset, normalizedRegion.charCodeAt(1) + regionalIndicatorOffset);
  }
  var europeAfricaGlobe, asiaAustraliaGlobe, defaultEmoji, exceptions, specialRegionEmojis, flagRegions, regionalIndicatorOffset;
  var init_getLocaleEmoji = __esm({
    "node_modules/@generaltranslation/format/dist/locales/getLocaleEmoji.mjs"() {
      init_IntlCache2();
      init_customLocaleMapping();
      init_isValidLocale();
      init_resolveCanonicalLocale();
      europeAfricaGlobe = "\u{1F30D}";
      asiaAustraliaGlobe = "\u{1F30F}";
      defaultEmoji = europeAfricaGlobe;
      exceptions = {
        ca: europeAfricaGlobe,
        eu: europeAfricaGlobe,
        ku: europeAfricaGlobe,
        bo: asiaAustraliaGlobe,
        ug: asiaAustraliaGlobe,
        gd: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}",
        cy: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}",
        gv: "\u{1F1EE}\u{1F1F2}",
        grc: "\u{1F3FA}"
      };
      specialRegionEmojis = {
        EU: "\u{1F1EA}\u{1F1FA}",
        "419": "\u{1F30E}"
      };
      flagRegions = /* @__PURE__ */ new Set([
        "AF",
        "AX",
        "AL",
        "DZ",
        "AS",
        "AD",
        "AO",
        "AI",
        "AQ",
        "AG",
        "AR",
        "AM",
        "AW",
        "AU",
        "AT",
        "AZ",
        "BS",
        "BH",
        "BD",
        "BB",
        "BY",
        "BE",
        "BZ",
        "BJ",
        "BM",
        "BT",
        "BO",
        "BQ",
        "BA",
        "BW",
        "BV",
        "BR",
        "IO",
        "BN",
        "BG",
        "BF",
        "BI",
        "CV",
        "KH",
        "CM",
        "CA",
        "KY",
        "CF",
        "TD",
        "CL",
        "CN",
        "CX",
        "CC",
        "CO",
        "KM",
        "CD",
        "CG",
        "CK",
        "CR",
        "CI",
        "HR",
        "CU",
        "CW",
        "CY",
        "CZ",
        "DK",
        "DJ",
        "DM",
        "DO",
        "EC",
        "EG",
        "SV",
        "GQ",
        "ER",
        "EE",
        "SZ",
        "ET",
        "FK",
        "FO",
        "FJ",
        "FI",
        "FR",
        "GF",
        "PF",
        "TF",
        "GA",
        "GM",
        "GE",
        "DE",
        "GH",
        "GI",
        "GR",
        "GL",
        "GD",
        "GP",
        "GU",
        "GT",
        "GG",
        "GN",
        "GW",
        "GY",
        "HT",
        "HM",
        "VA",
        "HN",
        "HK",
        "HU",
        "IS",
        "IN",
        "ID",
        "IR",
        "IQ",
        "IE",
        "IM",
        "IL",
        "IT",
        "JM",
        "JP",
        "JE",
        "JO",
        "KZ",
        "KE",
        "KI",
        "KP",
        "KR",
        "KW",
        "KG",
        "LA",
        "LV",
        "LB",
        "LS",
        "LR",
        "LY",
        "LI",
        "LT",
        "LU",
        "MO",
        "MG",
        "MW",
        "MY",
        "MV",
        "ML",
        "MT",
        "MH",
        "MQ",
        "MR",
        "MU",
        "YT",
        "MX",
        "FM",
        "MD",
        "MC",
        "MN",
        "ME",
        "MS",
        "MA",
        "MZ",
        "MM",
        "NA",
        "NR",
        "NP",
        "NL",
        "NC",
        "NZ",
        "NI",
        "NE",
        "NG",
        "NU",
        "NF",
        "MK",
        "MP",
        "NO",
        "OM",
        "PK",
        "PW",
        "PS",
        "PA",
        "PG",
        "PY",
        "PE",
        "PH",
        "PN",
        "PL",
        "PT",
        "PR",
        "QA",
        "RE",
        "RO",
        "RU",
        "RW",
        "BL",
        "SH",
        "KN",
        "LC",
        "MF",
        "PM",
        "VC",
        "WS",
        "SM",
        "ST",
        "SA",
        "SN",
        "RS",
        "SC",
        "SL",
        "SG",
        "SX",
        "SK",
        "SI",
        "SB",
        "SO",
        "ZA",
        "GS",
        "SS",
        "ES",
        "LK",
        "SD",
        "SR",
        "SJ",
        "SE",
        "CH",
        "SY",
        "TW",
        "TJ",
        "TZ",
        "TH",
        "TL",
        "TG",
        "TK",
        "TO",
        "TT",
        "TN",
        "TR",
        "TM",
        "TC",
        "TV",
        "UG",
        "UA",
        "AE",
        "GB",
        "US",
        "UM",
        "UY",
        "UZ",
        "VU",
        "VE",
        "VN",
        "VG",
        "VI",
        "WF",
        "EH",
        "YE",
        "ZM",
        "ZW"
      ]);
      regionalIndicatorOffset = 127462 - "A".charCodeAt(0);
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/getLocaleProperties.mjs
  function createCustomLocaleProperties(lArray, customMapping) {
    if (!customMapping) return void 0;
    let merged = {};
    for (const l of lArray) {
      const value = customMapping[l];
      if (value) {
        if (typeof value === "string") merged.name || (merged.name = value);
        else merged = {
          ...value,
          ...merged
        };
      }
    }
    return merged;
  }
  function _getLocaleProperties(locale2, defaultLocale, customMapping) {
    const aliasedLocale = locale2;
    locale2 = _resolveCanonicalLocale(locale2, customMapping);
    try {
      const standardizedLocale = _standardizeLocale(locale2);
      const localeObject = intlCache2.get("Locale", locale2);
      const languageCode = localeObject.language;
      const customLocaleProperties = createCustomLocaleProperties([
        aliasedLocale,
        locale2,
        standardizedLocale,
        languageCode
      ], customMapping);
      const baseRegion = localeObject.region;
      const maximizedLocale = localeObject.maximize();
      const maximizedCode = maximizedLocale.toString();
      const regionCode = localeObject.region || customLocaleProperties?.regionCode || maximizedLocale.region || "";
      const scriptCode = localeObject.script || customLocaleProperties?.scriptCode || maximizedLocale.script || "";
      const minimizedCode = localeObject.minimize().toString();
      const defaultLanguageOrder = [defaultLocale, locale2];
      const nativeLanguageOrder = [locale2, defaultLocale];
      const languageNames = displayNamesIn(defaultLanguageOrder, "language");
      const nativeLanguageNames = displayNamesIn(nativeLanguageOrder, "language");
      const customName = customLocaleProperties?.name;
      const customNativeName = customLocaleProperties?.nativeName || customLocaleProperties?.name;
      const name = customName || languageDisplayName(languageNames, standardizedLocale);
      const nativeName = customNativeName || languageDisplayName(nativeLanguageNames, standardizedLocale);
      const maximizedName = customLocaleProperties?.maximizedName || customName || languageDisplayName(languageNames, maximizedCode);
      const nativeMaximizedName = customLocaleProperties?.nativeMaximizedName || customNativeName || languageDisplayName(nativeLanguageNames, maximizedCode);
      const minimizedName = customLocaleProperties?.minimizedName || customName || languageDisplayName(languageNames, minimizedCode);
      const nativeMinimizedName = customLocaleProperties?.nativeMinimizedName || customNativeName || languageDisplayName(nativeLanguageNames, minimizedCode);
      const languageName = customLocaleProperties?.languageName || customName || languageDisplayName(languageNames, languageCode);
      const nativeLanguageName = customLocaleProperties?.nativeLanguageName || customNativeName || languageDisplayName(nativeLanguageNames, languageCode);
      const nameWithRegionCode = customLocaleProperties?.nameWithRegionCode || (baseRegion ? `${languageName} (${baseRegion})` : name);
      const nativeNameWithRegionCode = customLocaleProperties?.nativeNameWithRegionCode || (baseRegion ? `${nativeLanguageName} (${baseRegion})` : nativeName) || nameWithRegionCode;
      const regionNames = displayNamesIn(defaultLanguageOrder, "region");
      const nativeRegionNames = displayNamesIn(nativeLanguageOrder, "region");
      const regionName = customLocaleProperties?.regionName || (regionCode ? regionNames.of(regionCode) : "") || "";
      const nativeRegionName = customLocaleProperties?.nativeRegionName || (regionCode ? nativeRegionNames.of(regionCode) : "") || "";
      const scriptNames = displayNamesIn(defaultLanguageOrder, "script");
      const nativeScriptNames = displayNamesIn(nativeLanguageOrder, "script");
      return {
        code: standardizedLocale,
        name,
        nativeName,
        maximizedCode,
        maximizedName,
        nativeMaximizedName,
        minimizedCode,
        minimizedName,
        nativeMinimizedName,
        languageCode,
        languageName,
        nativeLanguageName,
        nameWithRegionCode,
        nativeNameWithRegionCode,
        regionCode,
        regionName,
        nativeRegionName,
        scriptCode,
        scriptName: customLocaleProperties?.scriptName || (scriptCode ? scriptNames.of(scriptCode) : "") || "",
        nativeScriptName: customLocaleProperties?.nativeScriptName || (scriptCode ? nativeScriptNames.of(scriptCode) : "") || "",
        emoji: customLocaleProperties?.emoji || _getLocaleEmoji(standardizedLocale, customMapping)
      };
    } catch {
      let code = _isValidLocale(locale2) ? _standardizeLocale(locale2) : locale2;
      const codeParts = code.split("-");
      let languageCode = codeParts[0] || code;
      let regionCode = codeParts.length > 2 ? codeParts[2] : codeParts[1] || "";
      let scriptCode = codeParts[3] || "";
      const customLocaleProperties = createCustomLocaleProperties([code, languageCode], customMapping);
      code = customLocaleProperties?.code || code;
      const name = customLocaleProperties?.name || code;
      const nativeName = customLocaleProperties?.nativeName || name;
      const maximizedCode = customLocaleProperties?.maximizedCode || code;
      const maximizedName = customLocaleProperties?.maximizedName || name;
      const nativeMaximizedName = customLocaleProperties?.nativeMaximizedName || nativeName;
      const minimizedCode = customLocaleProperties?.minimizedCode || code;
      const minimizedName = customLocaleProperties?.minimizedName || name;
      const nativeMinimizedName = customLocaleProperties?.nativeMinimizedName || nativeName;
      languageCode = customLocaleProperties?.languageCode || languageCode;
      const languageName = customLocaleProperties?.languageName || name;
      const nativeLanguageName = customLocaleProperties?.nativeLanguageName || nativeName;
      regionCode = customLocaleProperties?.regionCode || regionCode;
      const regionName = customLocaleProperties?.regionName || "";
      const nativeRegionName = customLocaleProperties?.nativeRegionName || "";
      scriptCode = customLocaleProperties?.scriptCode || scriptCode;
      const scriptName = customLocaleProperties?.scriptName || "";
      const nativeScriptName = customLocaleProperties?.nativeScriptName || "";
      const nameWithRegionCode = customLocaleProperties?.nameWithRegionCode || (regionName ? `${languageName} (${regionName})` : name);
      const nativeNameWithRegionCode = customLocaleProperties?.nativeNameWithRegionCode || (nativeRegionName ? `${nativeLanguageName} (${nativeRegionName})` : nativeName);
      const emoji = customLocaleProperties?.emoji || "\u{1F30D}";
      return {
        code,
        name,
        nativeName,
        maximizedCode,
        maximizedName,
        nativeMaximizedName,
        minimizedCode,
        minimizedName,
        nativeMinimizedName,
        languageCode,
        languageName,
        nativeLanguageName,
        nameWithRegionCode,
        nativeNameWithRegionCode,
        regionCode,
        regionName,
        nativeRegionName,
        scriptCode,
        scriptName,
        nativeScriptName,
        emoji
      };
    }
  }
  var init_getLocaleProperties = __esm({
    "node_modules/@generaltranslation/format/dist/locales/getLocaleProperties.mjs"() {
      init_getLocaleEmoji();
      init_isValidLocale();
      init_IntlCache2();
      init_displayNames();
      init_resolveCanonicalLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/getLocaleName.mjs
  function _getLocaleName(locale2, defaultLocale, customMapping) {
    const aliasedLocale = locale2;
    locale2 = _resolveCanonicalLocale(locale2, customMapping);
    try {
      const standardizedLocale = _standardizeLocale(locale2);
      if (customMapping) for (const l of [
        aliasedLocale,
        locale2,
        standardizedLocale,
        intlCache2.get("Locale", standardizedLocale).language
      ]) {
        const customName = getCustomProperty(customMapping, l, "name");
        if (customName) return customName;
      }
      return languageDisplayName(displayNamesIn([defaultLocale, standardizedLocale], "language"), standardizedLocale);
    } catch {
      return "";
    }
  }
  var init_getLocaleName = __esm({
    "node_modules/@generaltranslation/format/dist/locales/getLocaleName.mjs"() {
      init_IntlCache2();
      init_displayNames();
      init_customLocaleMapping();
      init_isValidLocale();
      init_resolveCanonicalLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/getLocaleDirection.mjs
  function _getLocaleDirection(code) {
    try {
      const textInfoDirection = extractDirectionWithTextInfo(intlCache2.get("Locale", code));
      if (textInfoDirection) return textInfoDirection;
    } catch {
    }
    const { scriptCode, languageCode } = _getLocaleProperties(code, void 0);
    if (scriptCode) return RTL_SCRIPTS.has(scriptCode.toLowerCase()) ? "rtl" : "ltr";
    if (languageCode) return RTL_LANGUAGES.has(languageCode.toLowerCase()) ? "rtl" : "ltr";
    return "ltr";
  }
  function extractDirectionWithTextInfo(locale2) {
    const direction = "textInfo" in locale2 && typeof locale2.textInfo === "object" && locale2.textInfo !== null && "direction" in locale2.textInfo ? locale2.textInfo.direction : void 0;
    return direction === "rtl" || direction === "ltr" ? direction : void 0;
  }
  var RTL_SCRIPTS, RTL_LANGUAGES;
  var init_getLocaleDirection = __esm({
    "node_modules/@generaltranslation/format/dist/locales/getLocaleDirection.mjs"() {
      init_IntlCache2();
      init_getLocaleProperties();
      RTL_SCRIPTS = /* @__PURE__ */ new Set([
        "arab",
        "adlm",
        "hebr",
        "nkoo",
        "rohg",
        "samr",
        "syrc",
        "thaa",
        "yezi"
      ]);
      RTL_LANGUAGES = /* @__PURE__ */ new Set([
        "ar",
        "arc",
        "ckb",
        "dv",
        "fa",
        "he",
        "iw",
        "ku",
        "lrc",
        "nqo",
        "ps",
        "pnb",
        "sd",
        "syr",
        "ug",
        "ur",
        "yi"
      ]);
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/isSupersetLocale.mjs
  function _isSupersetLocale(superLocale, subLocale) {
    try {
      const { language: languageSuper, region: regionSuper, script: scriptSuper } = intlCache2.get("Locale", _standardizeLocale(superLocale));
      const { language: languageSub, region: regionSub, script: scriptSub } = intlCache2.get("Locale", _standardizeLocale(subLocale));
      if (languageSuper !== languageSub) return false;
      if (regionSuper && regionSuper !== regionSub) return false;
      if (scriptSuper && scriptSuper !== scriptSub) return false;
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }
  var init_isSupersetLocale = __esm({
    "node_modules/@generaltranslation/format/dist/locales/isSupersetLocale.mjs"() {
      init_IntlCache2();
      init_isValidLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/settings/settings.mjs
  var defaultLocaleMatcher;
  var init_settings = __esm({
    "node_modules/@generaltranslation/format/dist/settings/settings.mjs"() {
      defaultLocaleMatcher = "best fit";
    }
  });

  // node_modules/@generaltranslation/format/dist/intl/localeConfig.mjs
  function snapshotLocaleConfig({ defaultLocale, locales, customMapping, timeZone: timeZone2, localeMatcher }) {
    return Object.freeze({
      defaultLocale,
      timeZone: timeZone2,
      localeMatcher,
      locales: locales && Object.freeze([...locales]),
      customMapping: customMapping && Object.freeze(Object.fromEntries(Object.entries(customMapping).map(([alias, value]) => [alias, typeof value === "object" ? Object.freeze({ ...value }) : value])))
    });
  }
  var init_localeConfig = __esm({
    "node_modules/@generaltranslation/format/dist/intl/localeConfig.mjs"() {
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/getRegionProperties.mjs
  function getRegionProperties(region, defaultLocale, customMapping) {
    let name = region;
    let emoji = defaultEmoji;
    try {
      name = displayNamesIn([defaultLocale], "region").of(region) || region;
      emoji = getRegionEmoji(region);
    } catch {
    }
    const override = customMapping && Object.hasOwn(customMapping, region) ? customMapping[region] : void 0;
    return {
      code: region,
      name: override?.name ?? name,
      emoji: override?.emoji ?? emoji,
      ...override?.locale !== void 0 && { locale: override.locale }
    };
  }
  var init_getRegionProperties = __esm({
    "node_modules/@generaltranslation/format/dist/locales/getRegionProperties.mjs"() {
      init_displayNames();
      init_getLocaleEmoji();
    }
  });

  // node_modules/@generaltranslation/format/dist/locales/resolveAliasLocale.mjs
  function _resolveAliasLocale(locale2, customMapping) {
    if (!customMapping) return locale2;
    return Object.keys(customMapping).find((alias) => getCustomLocaleCode(customMapping, alias) === locale2) ?? locale2;
  }
  var init_resolveAliasLocale = __esm({
    "node_modules/@generaltranslation/format/dist/locales/resolveAliasLocale.mjs"() {
      init_customLocaleMapping();
    }
  });

  // node_modules/@generaltranslation/format/dist/intl/GTIntl.mjs
  function getCustomRegionMapping(customMapping) {
    const customRegionMapping = {};
    for (const [locale2, lp] of Object.entries(customMapping)) if (typeof lp === "object" && lp.regionCode && !customRegionMapping[lp.regionCode]) {
      const { regionName: name, emoji } = lp;
      customRegionMapping[lp.regionCode] = {
        locale: locale2,
        ...name && { name },
        ...emoji && { emoji }
      };
    }
    return customRegionMapping;
  }
  function getMatchLocale(tag) {
    const locale2 = intlCache2.get("Locale", tag);
    return {
      tag,
      language: locale2.language,
      script: locale2.maximize().script ?? ""
    };
  }
  var GTIntl;
  var init_GTIntl = __esm({
    "node_modules/@generaltranslation/format/dist/intl/GTIntl.mjs"() {
      init_format();
      init_dist();
      init_IntlCache2();
      init_approvedLocales();
      init_requiresTranslation();
      init_determineLocale();
      init_isSameLanguage();
      init_getLocaleProperties();
      init_getLocaleEmoji();
      init_isValidLocale();
      init_getLocaleName();
      init_getLocaleDirection();
      init_isSameDialect();
      init_isSupersetLocale();
      init_localeConfig();
      init_getRegionProperties();
      init_resolveAliasLocale();
      init_resolveCanonicalLocale();
      GTIntl = class {
        getCustomRegionMapping() {
          if (!this.customMapping) return void 0;
          if (this.customRegionMapping) return this.customRegionMapping;
          const customRegionMapping = getCustomRegionMapping(this.customMapping);
          Object.defineProperty(this, "customRegionMapping", {
            configurable: true,
            value: customRegionMapping,
            writable: true
          });
          return customRegionMapping;
        }
        getResolutionScope() {
          if (this.resolutionScope) return this.resolutionScope;
          const resolutionScope = this.buildResolutionScope();
          Object.defineProperty(this, "resolutionScope", {
            configurable: true,
            value: resolutionScope,
            writable: true
          });
          return resolutionScope;
        }
        buildResolutionScope() {
          const approvedLocalePairs = this.locales.map((locale2) => {
            const canonicalLocale = this.resolveCanonicalLocale(locale2);
            return {
              locale: locale2,
              canonicalLocale,
              standardizedLocale: _standardizeLocale(canonicalLocale)
            };
          });
          const approved = _prepareApprovedLocales(approvedLocalePairs.map(({ canonicalLocale }) => canonicalLocale), this.customMapping);
          const validCodes = new Set(Array.from(approved.byLanguage.values()).flatMap((codes) => Array.from(codes)));
          return {
            configuredLocales: approvedLocalePairs.filter(({ standardizedLocale }) => validCodes.has(standardizedLocale)).map(({ locale: locale2, canonicalLocale, standardizedLocale }) => ({
              locale: locale2,
              canonicalLocale,
              ...getMatchLocale(standardizedLocale)
            })),
            approved,
            translationRequired: /* @__PURE__ */ new Map()
          };
        }
        constructor(localeConfig, { locale: locale2 } = {}) {
          const { locales, customMapping } = snapshotLocaleConfig(localeConfig);
          this.defaultLocale = localeConfig.defaultLocale;
          this.locales = locales ?? Object.freeze([]);
          this.approvedLocales = locales;
          this.customMapping = customMapping;
          this.timeZone = localeConfig.timeZone;
          this.localeMatcher = localeConfig.localeMatcher;
          this.locale = locale2;
        }
        getTargetLocale(options) {
          return options.locale || this.locale || this.defaultLocale;
        }
        /**
        * What a format call gives `Intl`: the call's `locales` as they are, or
        * its one target locale. Only a custom alias is resolved, to its code.
        * `Intl` picks from a list, and formats a locale it has no data for in the
        * host's locale.
        */
        getFormattingLocales(locale2, locales) {
          if (locales === void 0) return this.resolveCanonicalLocale(this.getTargetLocale({ locale: locale2 }));
          return typeof locales === "string" ? this.resolveCanonicalLocale(locales) : locales.map((code) => this.resolveCanonicalLocale(code));
        }
        /**
        * The plural rules of the target locale, which pick a plural or, with
        * `type: 'ordinal'`, an ordinal branch.
        */
        getPluralRules(options = {}) {
          const { locale: locale2, locales, ...intlOptions } = options;
          return intlCache2.get("PluralRules", this.getFormattingLocales(locale2, locales), intlOptions);
        }
        formatNum(value, options = {}) {
          const { locale: locale2, locales, ...intlOptions } = options;
          return _formatNum({
            value,
            locales: this.getFormattingLocales(locale2, locales),
            options: intlOptions
          });
        }
        formatDateTime(value, options = {}) {
          const { locale: locale2, locales, ...intlOptions } = options;
          return _formatDateTime({
            value,
            locales: this.getFormattingLocales(locale2, locales),
            options: {
              ...intlOptions,
              timeZone: intlOptions.timeZone ?? this.timeZone
            }
          });
        }
        formatCurrency(value, currency, options = {}) {
          const { locale: locale2, locales, ...intlOptions } = options;
          return _formatCurrency({
            value,
            currency,
            locales: this.getFormattingLocales(locale2, locales),
            options: intlOptions
          });
        }
        formatRelativeTime(value, unit, options = {}) {
          const { locale: locale2, locales, ...intlOptions } = options;
          return _formatRelativeTime({
            value,
            unit,
            locales: this.getFormattingLocales(locale2, locales),
            options: intlOptions
          });
        }
        formatRelativeTimeFromDate(date2, options) {
          const { locale: locale2, locales, baseDate, ...intlOptions } = options;
          const { value, unit } = _selectRelativeTimeUnit(date2, baseDate);
          return _formatRelativeTime({
            value,
            unit,
            locales: this.getFormattingLocales(locale2, locales),
            options: intlOptions
          });
        }
        formatCutoff(value, options = {}) {
          const { locale: locale2, locales, ...formatOptions } = options;
          return intlCache2.get("CutoffFormat", this.getFormattingLocales(locale2, locales), formatOptions).format(value);
        }
        formatMessageTree(tree, options) {
          const { locale: locale2, locales, values, formats, timeZone: timeZone2 = this.timeZone } = options;
          return formatMessageTree(tree, this.getFormattingLocales(locale2, locales), values, {
            formats,
            timeZone: timeZone2
          });
        }
        formatList(array, options = {}) {
          const { locale: locale2, locales, ...intlOptions } = options;
          return _formatList({
            value: array,
            locales: this.getFormattingLocales(locale2, locales),
            options: intlOptions
          });
        }
        formatListToParts(array, options = {}) {
          const { locale: locale2, locales, ...intlOptions } = options;
          return _formatListToParts({
            value: array,
            locales: this.getFormattingLocales(locale2, locales),
            options: intlOptions
          });
        }
        /** The name of `locale` (default: the target locale), in the target locale. */
        getLocaleName(locale2, options = {}) {
          const targetLocale = this.getTargetLocale(options);
          return _getLocaleName(locale2 || targetLocale, this.resolveCanonicalLocale(targetLocale) || targetLocale, this.customMapping);
        }
        /** The emoji of `locale` (default: the target locale). */
        getLocaleEmoji(locale2, options = {}) {
          return _getLocaleEmoji(locale2 || this.getTargetLocale(options), this.customMapping);
        }
        /**
        * The properties of `locale` (default: the target locale), with names in
        * the target locale.
        */
        getLocaleProperties(locale2, options = {}) {
          const targetLocale = this.getTargetLocale(options);
          return _getLocaleProperties(locale2 || targetLocale, this.resolveCanonicalLocale(targetLocale) || targetLocale, this.customMapping);
        }
        /**
        * Region code, name and emoji, with the name in the target locale. Names and
        * emojis from the `regionCode` entries of `customMapping` (the first locale
        * per region) take precedence.
        */
        getRegionProperties(region, options = {}) {
          return getRegionProperties(region, this.resolveCanonicalLocale(this.getTargetLocale(options)), this.getCustomRegionMapping());
        }
        /**
        * Whether content in `sourceLocale` (default: the default locale) needs
        * translating for the target locale, within the configured locales. Omitted
        * locales mean no restriction; an empty list approves no locale.
        */
        requiresTranslation(options = {}) {
          const { sourceLocale = this.defaultLocale } = options;
          const targetLocale = this.getTargetLocale(options);
          const { approved, translationRequired } = this.getResolutionScope();
          const fromDefault = sourceLocale === this.defaultLocale;
          let required = fromDefault ? translationRequired.get(targetLocale) : void 0;
          if (required === void 0) {
            required = _requiresTranslationWithScope(this.resolveCanonicalLocale(sourceLocale), this.resolveCanonicalLocale(targetLocale), this.approvedLocales && approved, this.customMapping);
            if (fromDefault && (targetLocale === this.defaultLocale || this.locales.includes(targetLocale))) translationRequired.set(targetLocale, required);
          }
          return required;
        }
        /**
        * The best match for `locales` (in preference order) among the configured
        * locales, under its configured spelling, using the configured
        * `localeMatcher`.
        *
        * @param locales - Single BCP 47 locale tag or preference-ordered array. Matches against `this.locales` using `this.localeMatcher` and `this.customMapping`.
        */
        determineLocale(locales) {
          const { configuredLocales } = this.getResolutionScope();
          const requestedLocales = (Array.isArray(locales) ? locales : [locales]).map((locale2) => ({
            locale: locale2,
            canonicalLocale: this.resolveCanonicalLocale(locale2)
          })).filter(({ canonicalLocale }) => {
            try {
              const { language, script, region } = intlCache2.get("Locale", canonicalLocale);
              return _isValidLocale([
                language,
                script,
                region
              ].filter(Boolean).join("-"), this.customMapping);
            } catch {
              return false;
            }
          }).map(({ locale: locale2, canonicalLocale }) => ({
            locale: locale2,
            ...getMatchLocale(_standardizeLocale(canonicalLocale))
          }));
          const match = _determineLocale(requestedLocales, configuredLocales, this.localeMatcher);
          if (!match) return void 0;
          const { requested, available } = match;
          if (requested.tag !== available.tag) return available.locale;
          return (configuredLocales.find(({ locale: locale2 }) => locale2 === requested.locale) ?? configuredLocales.find(({ canonicalLocale }) => canonicalLocale === available.tag) ?? available).locale;
        }
        /** The text direction of `locale` (default: the target locale). */
        getLocaleDirection(locale2, options = {}) {
          return _getLocaleDirection(this.resolveCanonicalLocale(locale2 || this.getTargetLocale(options)));
        }
        /**
        * Validates a BCP 47 locale tag or configured alias against `this.customMapping`.
        *
        * @param locale - Candidate BCP 47 locale tag or configured alias to validate against `this.customMapping`.
        */
        isValidLocale(locale2) {
          return _isValidLocale(locale2, this.customMapping);
        }
        /**
        * Resolves a custom locale alias to its canonical BCP 47 tag using `this.customMapping`.
        *
        * @param locale - Custom alias or BCP 47 locale tag to resolve against `this.customMapping`.
        */
        resolveCanonicalLocale(locale2) {
          return _resolveCanonicalLocale(locale2, this.customMapping);
        }
        /**
        * Maps a canonical BCP 47 locale tag back to its configured alias in `this.customMapping`.
        *
        * @param locale - Canonical BCP 47 locale tag to map back to an alias in `this.customMapping`.
        */
        resolveAliasLocale(locale2) {
          return _resolveAliasLocale(locale2, this.customMapping);
        }
        /**
        * Normalizes the spelling of `locale`; it does not resolve `customMapping` aliases.
        *
        * @param locale - BCP 47 locale tag to normalize.
        */
        standardizeLocale(locale2) {
          return _standardizeLocale(locale2);
        }
        /**
        * Checks whether all provided locales represent compatible dialects after alias resolution.
        *
        * @param locales - Locale codes or configured aliases (individual strings or string arrays) to compare.
        */
        isSameDialect(...locales) {
          return _isSameDialect(...locales.map((locale2) => Array.isArray(locale2) ? locale2.map((code) => this.resolveCanonicalLocale(code)) : this.resolveCanonicalLocale(locale2)));
        }
        /**
        * Checks whether all provided locales share the same base language after alias resolution.
        *
        * @param locales - Locale codes or configured aliases (individual strings or string arrays) to compare.
        */
        isSameLanguage(...locales) {
          return _isSameLanguage(...locales.map((locale2) => Array.isArray(locale2) ? locale2.map((code) => this.resolveCanonicalLocale(code)) : this.resolveCanonicalLocale(locale2)));
        }
        /**
        * Checks whether `superLocale` is equal to or broader than `subLocale` after alias resolution.
        *
        * @param superLocale - Candidate broader (or identical) BCP 47 locale tag or configured alias.
        * @param subLocale - Candidate more specific (or identical) BCP 47 locale tag or configured alias.
        */
        isSupersetLocale(superLocale, subLocale) {
          return _isSupersetLocale(this.resolveCanonicalLocale(superLocale), this.resolveCanonicalLocale(subLocale));
        }
      };
    }
  });

  // node_modules/@generaltranslation/format/dist/formatting/core.mjs
  function isValidLocale(locale2, customMapping) {
    return _isValidLocale(locale2, customMapping);
  }
  function resolveCanonicalLocale(locale2, customMapping) {
    return _resolveCanonicalLocale(locale2, customMapping);
  }
  function standardizeLocale(locale2) {
    return _standardizeLocale(locale2);
  }
  var init_core = __esm({
    "node_modules/@generaltranslation/format/dist/formatting/core.mjs"() {
      init_isValidLocale();
      init_resolveCanonicalLocale();
    }
  });

  // node_modules/@generaltranslation/format/dist/types-dir/jsx/content.mjs
  var HTML_CONTENT_PROPS, BRANCH_TRANSFORMATIONS;
  var init_content = __esm({
    "node_modules/@generaltranslation/format/dist/types-dir/jsx/content.mjs"() {
      HTML_CONTENT_PROPS = {
        pl: "placeholder",
        ti: "title",
        alt: "alt",
        arl: "aria-label",
        arb: "aria-labelledby",
        ard: "aria-describedby"
      };
      BRANCH_TRANSFORMATIONS = {
        Select: "s",
        Plural: "p",
        Ordinal: "o"
      };
    }
  });

  // node_modules/@generaltranslation/format/dist/index.mjs
  var init_dist2 = __esm({
    "node_modules/@generaltranslation/format/dist/index.mjs"() {
      init_GTIntl();
      init_core();
      init_content();
    }
  });

  // node_modules/@generaltranslation/format/dist/internal.mjs
  var init_internal2 = __esm({
    "node_modules/@generaltranslation/format/dist/internal.mjs"() {
      init_content();
      init_localeConfig();
      init_settings();
    }
  });

  // node_modules/generaltranslation/dist/utils/stableStringify.mjs
  function _stringify(node) {
    if (node === void 0) return void 0;
    if (node === null) return "null";
    if (typeof node === "number") return isFinite(node) ? "" + node : "null";
    if (typeof node !== "object") return JSON.stringify(node);
    if (Array.isArray(node)) {
      let out2 = "[";
      for (let i = 0; i < node.length; i++) {
        if (i) out2 += ",";
        out2 += _stringify(node[i]) || "null";
      }
      return out2 + "]";
    }
    const keys = Object.keys(node).sort();
    let out = "";
    for (const key of keys) {
      const value = _stringify(node[key]);
      if (!value) continue;
      if (out) out += ",";
      out += JSON.stringify(key) + ":" + value;
    }
    return "{" + out + "}";
  }
  function stableStringify(data) {
    return _stringify(data) ?? "";
  }
  var init_stableStringify = __esm({
    "node_modules/generaltranslation/dist/utils/stableStringify.mjs"() {
    }
  });

  // node_modules/@noble/hashes/_u64.js
  function setU64FromNum(view, byteOffset, n2, isLE) {
    const h = fromNumH(n2);
    const l = fromNumL(n2);
    view.setUint32(byteOffset, isLE ? l : h, isLE);
    view.setUint32(byteOffset + 4, isLE ? h : l, isLE);
  }
  var fromNumH, fromNumL;
  var init_u64 = __esm({
    "node_modules/@noble/hashes/_u64.js"() {
      fromNumH = (n2) => n2 / 2 ** 32 | 0;
      fromNumL = (n2) => n2 >>> 0;
    }
  });

  // node_modules/@noble/hashes/utils.js
  function isBytes(a) {
    return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array" && "BYTES_PER_ELEMENT" in a && a.BYTES_PER_ELEMENT === 1;
  }
  function anumber(n2, title = "") {
    if (typeof n2 !== "number")
      throw new TypeError(atitle(title) + "expected number, got " + typeof n2);
    if (!Number.isSafeInteger(n2) || n2 < 0)
      throw new RangeError(atitle(title) + "expected integer >= 0, got " + n2);
    return n2;
  }
  function abool(value, title = "") {
    if (typeof value !== "boolean")
      throw new TypeError(atitle(title) + "expected boolean, got type=" + typeof value);
    return value;
  }
  function abytes(value, length, title = "") {
    if (isBytes(value) && (length === void 0 || value.length === length))
      return value;
    if (length !== void 0)
      anumber(length, "length");
    const bytes = isBytes(value);
    const ofLen = length !== void 0 ? ` of length ${length}` : "";
    const got = bytes ? `length=${value.length}` : `type=${typeof value}`;
    const message = atitle(title) + "expected Uint8Array" + ofLen + ", got " + got;
    if (!bytes)
      throw new TypeError(message);
    throw new RangeError(message);
  }
  function aexists(instance, checkFinished = true) {
    if (checkFinished !== true && checkFinished !== false)
      throw new TypeError('"checkFinished" expected boolean, got type=' + typeof checkFinished);
    if (instance.destroyed)
      throw new Error("hash was destroyed");
    if (checkFinished && instance.finished)
      throw new Error("digest() was already called");
  }
  function aoutput(out, instance) {
    abytes(out, void 0, "output");
    const min = instance.outputLen;
    if (!(out.length >= min)) {
      throw new RangeError('"output" expected length >= ' + min);
    }
  }
  function clean(...arrays) {
    for (let i = 0; i < arrays.length; i++) {
      arrays[i].fill(0);
    }
  }
  function createView(arr) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  }
  function bytesToHex(bytes) {
    abytes(bytes);
    if (hasHexBuiltin)
      return bytes.toHex();
    const batch = [];
    let hex = "";
    for (const byte of bytes) {
      batch.push(hexes[byte]);
      if (batch.length === 4096) {
        hex += batch.join("");
        batch.length = 0;
      }
    }
    return hex + batch.join("");
  }
  function utf8ToBytes(str) {
    if (typeof str !== "string")
      throw new TypeError("string expected");
    const encoded = new TextEncoder().encode(str);
    try {
      return new Uint8Array(encoded);
    } finally {
      clean(encoded);
    }
  }
  function _wrapShortHash(stateful, maxLen, direct, onlyDefaultOpts = false) {
    const U8_PROTOTYPE = Uint8Array.prototype;
    const GET_PROTOTYPE = Object.getPrototypeOf;
    const IS_VIEW = ArrayBuffer.isView;
    const HAS_OWN = Object.prototype.hasOwnProperty;
    const GET_TAG = Object.getOwnPropertyDescriptor(GET_PROTOTYPE(U8_PROTOTYPE), Symbol.toStringTag).get;
    const oneShot = (msg2, opts) => (
      // These intrinsic checks cannot invoke input-controlled code: Proxies fail isView before
      // getPrototypeOf, while subclasses, Buffer, cross-realm views, and forged metadata stay on the
      // stateful path. Passing all checks guarantees a plain Uint8Array, so abytes(msg) is skipped.
      onlyDefaultOpts && opts !== void 0 || !IS_VIEW(msg2) || GET_PROTOTYPE(msg2) !== U8_PROTOTYPE || GET_TAG.call(msg2) !== "Uint8Array" || HAS_OWN.call(msg2, "length") || HAS_OWN.call(msg2, "buffer") || HAS_OWN.call(msg2, "byteOffset") || HAS_OWN.call(msg2, "byteLength") || msg2.length > maxLen ? stateful(msg2, opts) : direct(msg2, msg2.length)
    );
    return Object.freeze(Object.assign(oneShot, stateful));
  }
  function _initHasher(hashC, hashCons, info) {
    const tmp = hashCons(void 0);
    hashC.outputLen = tmp.outputLen;
    hashC.blockLen = tmp.blockLen;
    hashC.canXOF = tmp.canXOF;
    hashC.create = (opts) => hashCons(opts);
    if (info)
      Object.assign(hashC, info);
    return Object.freeze(hashC);
  }
  function _createHasher(hashCons, info) {
    const hashC = (msg2, opts) => {
      const h = hashCons(opts);
      try {
        return h.update(msg2).digest();
      } catch (error) {
        h.destroy();
        throw error;
      }
    };
    return _initHasher(hashC, hashCons, info);
  }
  var atitle, hasHexBuiltin, hexes, oidNist;
  var init_utils = __esm({
    "node_modules/@noble/hashes/utils.js"() {
      atitle = (title) => title ? `"${title}" ` : "";
      hasHexBuiltin = /* @__PURE__ */ (() => (
        // @ts-ignore
        typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function"
      ))();
      hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
      oidNist = (suffix) => ({
        // Current NIST hashAlgs suffixes used here fit in one DER subidentifier octet.
        // Larger suffix values would need base-128 OID encoding and a different length byte.
        oid: Uint8Array.from([6, 9, 96, 134, 72, 1, 101, 3, 4, 2, suffix])
      });
    }
  });

  // node_modules/@noble/hashes/_md.js
  function _primeRoots(out, fn, check) {
    let h = 0;
    for (let p = 2, i = 0; i < out.length; p++) {
      let d = 2;
      while (p % d)
        d++;
      if (d === p) {
        const w = fn(p) % 1 * 2 ** 32 | 0;
        out[i++] = w;
        h = (h << 5) - h + w | 0;
      }
    }
    if (h !== check)
      throw new Error("invalid SHA2 constants");
    return out;
  }
  var HashMD, SHA256_IV;
  var init_md = __esm({
    "node_modules/@noble/hashes/_md.js"() {
      init_u64();
      init_utils();
      HashMD = class {
        constructor(blockLen, outputLen, padOffset, isLE) {
          __publicField(this, "blockLen");
          __publicField(this, "outputLen");
          __publicField(this, "canXOF", false);
          __publicField(this, "padOffset");
          __publicField(this, "isLE");
          // For partial updates less than block size
          __publicField(this, "buffer");
          __publicField(this, "view");
          __publicField(this, "finished", false);
          __publicField(this, "length", 0);
          __publicField(this, "pos", 0);
          __publicField(this, "destroyed", false);
          anumber(blockLen, "blockLen");
          anumber(outputLen, "outputLen");
          anumber(padOffset, "padOffset");
          abool(isLE, "isLE");
          this.blockLen = blockLen;
          this.outputLen = outputLen;
          this.padOffset = padOffset;
          this.isLE = isLE;
          this.buffer = new Uint8Array(blockLen);
          this.view = createView(this.buffer);
        }
        update(data) {
          aexists(this);
          abytes(data);
          const { view, buffer, blockLen } = this;
          const len = data.length;
          let processed = false;
          for (let pos = 0; pos < len; ) {
            const take = Math.min(blockLen - this.pos, len - pos);
            if (take === blockLen) {
              if (len - pos < 2 * blockLen && data.byteLength - pos >= blockLen) {
                buffer.set(len === blockLen ? data : data.subarray(pos, pos + blockLen));
                this.process(view, 0);
                buffer.fill(0);
                pos += blockLen;
                processed = true;
                continue;
              }
              const dataView = createView(data);
              for (; blockLen <= len - pos; pos += blockLen)
                this.process(dataView, pos);
              processed = true;
              continue;
            }
            buffer.set(pos === 0 && take === len ? data : data.subarray(pos, pos + take), this.pos);
            this.pos += take;
            pos += take;
            if (this.pos === blockLen) {
              this.process(view, 0);
              this.pos = 0;
              processed = true;
            }
          }
          this.length += data.length;
          if (processed)
            this.roundClean();
          return this;
        }
        digestInto(out) {
          aexists(this);
          aoutput(out, this);
          this.finished = true;
          const { buffer, view, blockLen, isLE } = this;
          let { pos } = this;
          buffer[pos++] = 128;
          buffer.fill(0, pos);
          if (this.padOffset > blockLen - pos) {
            this.process(view, 0);
            buffer.fill(0);
          }
          setU64FromNum(view, blockLen - 8, this.length * 8, isLE);
          this.process(view, 0);
          this.roundClean();
          const len = this.outputLen;
          const outLen = len / 4;
          const state = this.get();
          if (len % 4 || outLen > state.length)
            throw new Error("invalid outputLen");
          for (let i = 0, p = 0; i < outLen; i++, p += 4) {
            const w = state[i];
            if (isLE) {
              out[p] = w;
              out[p + 1] = w >>> 8;
              out[p + 2] = w >>> 16;
              out[p + 3] = w >>> 24;
            } else {
              out[p] = w >>> 24;
              out[p + 1] = w >>> 16;
              out[p + 2] = w >>> 8;
              out[p + 3] = w;
            }
          }
        }
        digest() {
          const { buffer, outputLen } = this;
          this.digestInto(buffer);
          const res = buffer.slice(0, outputLen);
          this.destroy();
          return res;
        }
        _cloneIntoMeta(to) {
          const { buffer, length, finished, destroyed, pos } = this;
          to.destroyed = destroyed;
          to.finished = finished;
          to.length = length;
          to.pos = pos;
          if (pos)
            to.buffer.set(buffer);
          return to;
        }
        clone() {
          return this._cloneInto();
        }
      };
      SHA256_IV = /* @__PURE__ */ _primeRoots(
        /* @__PURE__ */ new Uint32Array(8),
        Math.sqrt,
        -1516613119
      );
    }
  });

  // node_modules/@noble/hashes/sha2.js
  function setBig32(out, pos, word) {
    out[pos] = word >>> 24;
    out[pos + 1] = word >>> 16;
    out[pos + 2] = word >>> 8;
    out[pos + 3] = word;
  }
  function sha256Compress(S, W) {
    let A = S[0], B = S[1], C = S[2], D = S[3], E = S[4], F = S[5], G = S[6], H = S[7];
    let T1 = 0, T2 = 0;
    for (let i = 0; i < 64; i += 2) {
      const j = i & 15;
      let w0 = W[j];
      if (i >= 16) {
        const W15 = W[j + 1 & 15], W2 = W[j + 14 & 15];
        w0 = (w0 + ((W15 >>> 7 | W15 << 25) ^ (W15 >>> 18 | W15 << 14) ^ W15 >>> 3) | 0) + (W[j + 9 & 15] + ((W2 >>> 17 | W2 << 15) ^ (W2 >>> 19 | W2 << 13) ^ W2 >>> 10) | 0) | 0;
        W[j] = w0;
      }
      T1 = ((H + SHA256_K[i] | 0) + w0 | 0) + (G ^ E & (F ^ G)) | 0;
      T1 = T1 + ((E >>> 6 | E << 26) ^ (E >>> 11 | E << 21) ^ (E >>> 25 | E << 7)) | 0;
      T2 = ((A >>> 2 | A << 30) ^ (A >>> 13 | A << 19) ^ (A >>> 22 | A << 10)) + (A & B ^ C & (A ^ B)) | 0;
      H = G;
      G = F;
      F = E;
      E = D + T1 | 0;
      D = C;
      C = B;
      B = A;
      A = T1 + T2 | 0;
      const j1 = i + 1 & 15;
      let w1 = W[j1];
      if (i >= 16) {
        const W15 = W[j1 + 1 & 15], W2 = W[j1 + 14 & 15];
        w1 = (w1 + ((W15 >>> 7 | W15 << 25) ^ (W15 >>> 18 | W15 << 14) ^ W15 >>> 3) | 0) + (W[j1 + 9 & 15] + ((W2 >>> 17 | W2 << 15) ^ (W2 >>> 19 | W2 << 13) ^ W2 >>> 10) | 0) | 0;
        W[j1] = w1;
      }
      T1 = ((H + SHA256_K[i + 1] | 0) + w1 | 0) + (G ^ E & (F ^ G)) | 0;
      T1 = T1 + ((E >>> 6 | E << 26) ^ (E >>> 11 | E << 21) ^ (E >>> 25 | E << 7)) | 0;
      T2 = ((A >>> 2 | A << 30) ^ (A >>> 13 | A << 19) ^ (A >>> 22 | A << 10)) + (A & B ^ C & (A ^ B)) | 0;
      H = G;
      G = F;
      F = E;
      E = D + T1 | 0;
      D = C;
      C = B;
      B = A;
      A = T1 + T2 | 0;
    }
    S[0] = A + S[0] | 0;
    S[1] = B + S[1] | 0;
    S[2] = C + S[2] | 0;
    S[3] = D + S[3] | 0;
    S[4] = E + S[4] | 0;
    S[5] = F + S[5] | 0;
    S[6] = G + S[6] | 0;
    S[7] = H + S[7] | 0;
  }
  function sha256OneShotCore(input, len, IV, outputLen, W, S) {
    S.set(IV);
    for (let start = 0; ; start += 64) {
      const blockLen = Math.min(64, Math.max(0, len - start));
      let pos = 0;
      for (; pos + 4 <= blockLen; pos += 4) {
        const offset = start + pos;
        W[pos >>> 2] = input[offset] << 24 | input[offset + 1] << 16 | input[offset + 2] << 8 | input[offset + 3];
      }
      for (let i = pos >>> 2; i < 16; i++)
        W[i] = 0;
      let word = 0;
      let shift = 24;
      for (; pos < blockLen; pos++, shift -= 8)
        word |= input[start + pos] << shift;
      if (len >= start && blockLen < 64)
        W[pos >>> 2] = word | 128 << shift;
      const last = len - start < 56;
      if (last)
        W[15] = len * 8;
      sha256Compress(S, W);
      if (last)
        break;
    }
    const out = new Uint8Array(outputLen);
    for (let pos = 0; pos < outputLen; pos += 4)
      setBig32(out, pos, S[pos >>> 2]);
    return out;
  }
  function sha256HashOneShot(input, len, IV, outputLen) {
    const shared = !sha256OneShotBusy;
    const W = shared ? SHA256_W : new Int32Array(16);
    const S = shared ? SHA256_S : new Int32Array(8);
    if (shared)
      sha256OneShotBusy = true;
    try {
      return sha256OneShotCore(input, len, IV, outputLen, W, S);
    } finally {
      for (let i = 0; i < 16; i++)
        W[i] = 0;
      for (let i = 0; i < 8; i++)
        S[i] = 0;
      if (shared)
        sha256OneShotBusy = false;
    }
  }
  function sha256Wrap(stateful, IV) {
    const outputLen = stateful.outputLen;
    return _wrapShortHash(stateful, 119, (input, len) => sha256HashOneShot(input, len, IV, outputLen));
  }
  var SHA256_K, SHA256_W, sha256OneShotBusy, SHA256_S, SHA2_32B, _SHA256, sha256;
  var init_sha2 = __esm({
    "node_modules/@noble/hashes/sha2.js"() {
      init_md();
      init_utils();
      SHA256_K = /* @__PURE__ */ _primeRoots(
        /* @__PURE__ */ new Int32Array(64),
        Math.cbrt,
        -366505483
      );
      SHA256_W = /* @__PURE__ */ new Int32Array(/* @__PURE__ */ new ArrayBuffer(64));
      sha256OneShotBusy = false;
      SHA256_S = /* @__PURE__ */ new Int32Array(8);
      SHA2_32B = class extends HashMD {
        constructor(outputLen, IV) {
          super(64, outputLen, 8, false);
          // Chaining value in one Int32Array(8), updated in place by the shared sha256Compress().
          __publicField(this, "S");
          const S = new Int32Array(8);
          S.set(IV);
          this.S = S;
        }
        get() {
          return this.S;
        }
        _cloneInto(to) {
          (to || (to = new this.constructor())).S.set(this.S);
          return this._cloneIntoMeta(to);
        }
        process(view, offset) {
          for (let i = 0; i < 16; i++, offset += 4)
            SHA256_W[i] = view.getInt32(offset, false);
          sha256Compress(this.S, SHA256_W);
        }
        roundClean() {
          for (let i = 0; i < 16; i++)
            SHA256_W[i] = 0;
        }
        destroy() {
          this.destroyed = true;
          this.buffer.fill(0);
          for (let i = 0; i < 8; i++)
            this.S[i] = 0;
        }
      };
      _SHA256 = class extends SHA2_32B {
        constructor() {
          super(32, SHA256_IV);
        }
      };
      sha256 = /* @__PURE__ */ sha256Wrap(
        /* @__PURE__ */ _createHasher(() => new _SHA256(), /* @__PURE__ */ oidNist(1)),
        SHA256_IV
      );
    }
  });

  // node_modules/generaltranslation/dist/utils/isVariable.mjs
  function isVariable(obj) {
    return !!obj && typeof obj === "object" && typeof obj.v === "string";
  }
  var init_isVariable = __esm({
    "node_modules/generaltranslation/dist/utils/isVariable.mjs"() {
    }
  });

  // node_modules/generaltranslation/dist/id/hashSource.mjs
  function hashString(string) {
    return bytesToHex(sha256(utf8ToBytes(string))).slice(0, 16);
  }
  function hashSource({ source, context, maxChars, requiresReview, dataFormat, fileFormat }, hashFunction = hashString) {
    let sanitizedSource;
    if (dataFormat === "JSX") sanitizedSource = sanitizeJsxChildren(source);
    else sanitizedSource = source;
    const sanitizedData = {
      source: sanitizedSource,
      ...context && { context },
      ...maxChars != null && { maxChars: Math.abs(maxChars) },
      ...requiresReview === true && { requiresReview: true },
      ...dataFormat && { dataFormat },
      ...fileFormat && { fileFormat }
    };
    return hashFunction(stableStringify(sanitizedData));
  }
  function sanitizeJsxChildren(childrenAsObjects) {
    return Array.isArray(childrenAsObjects) ? childrenAsObjects.map(sanitizeChild) : sanitizeChild(childrenAsObjects);
  }
  var sanitizeChild;
  var init_hashSource = __esm({
    "node_modules/generaltranslation/dist/id/hashSource.mjs"() {
      init_stableStringify();
      init_sha2();
      init_utils();
      init_isVariable();
      sanitizeChild = (child) => {
        if (child && typeof child === "object") {
          const newChild = {};
          if ("c" in child && child.c) newChild.c = sanitizeJsxChildren(child.c);
          if ("d" in child) {
            const generaltranslation = child.d;
            if (generaltranslation?.b) newChild.b = Object.fromEntries(Object.entries(generaltranslation.b).map(([key, value]) => [key, sanitizeJsxChildren(value)]));
            if (generaltranslation?.t) newChild.t = generaltranslation.t;
          }
          if (isVariable(child)) return {
            ...child.k && { k: child.k },
            v: child.v
          };
          return newChild;
        }
        return child;
      };
    }
  });

  // node_modules/@generaltranslation/api/dist/translateContent.gen-DTxxHcq0.mjs
  function jsonByteLength(value) {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  }
  function createBatches(items, batchSize, maxBytes, byteLength = jsonByteLength) {
    const batches = [];
    let bytes = 2;
    for (const item of items) {
      const itemBytes = maxBytes === void 0 ? 0 : byteLength(item) + 1;
      const batch = batches[batches.length - 1];
      if (batch && batch.length < batchSize && (maxBytes === void 0 || bytes + itemBytes <= maxBytes)) {
        batch.push(item);
        bytes += itemBytes;
      } else {
        batches.push([item]);
        bytes = 2 + itemBytes;
      }
    }
    return batches;
  }
  function callerSignal(input, init) {
    return init?.signal ?? (input instanceof Request ? input.signal : void 0);
  }
  function createTimeoutFetch({ fetch: fetchImplementation, timeoutMs }) {
    return async (input, init) => {
      const request = new Request(input, init);
      const signal = callerSignal(input, init);
      const controller = new AbortController();
      const forwardAbort = () => controller.abort(signal?.reason);
      if (signal?.aborted) forwardAbort();
      else signal?.addEventListener("abort", forwardAbort, { once: true });
      const timeoutError = /* @__PURE__ */ new Error(`Request timed out after ${timeoutMs}ms`);
      const timeoutId = setTimeout(() => controller.abort(timeoutError), Math.min(timeoutMs, MAX_TIMER_DELAY_MS));
      try {
        return await fetchImplementation(new Request(request, { signal: controller.signal }), { signal: controller.signal });
      } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener("abort", forwardAbort);
      }
    };
  }
  function parseDelayMs(value) {
    if (!value) return void 0;
    const [delay = ""] = value.split(/[,;]/);
    const seconds = Number(delay.trim());
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1e3 : void 0;
  }
  function parseRetryAfter(value) {
    const delayMs = parseDelayMs(value);
    if (delayMs !== void 0) return delayMs;
    if (!value) return void 0;
    const retryDate = Date.parse(value);
    return Number.isNaN(retryDate) ? void 0 : Math.max(retryDate - Date.now(), 0);
  }
  function rateLimitDelayMs(response) {
    return parseRetryAfter(response.headers.get("Retry-After")) ?? parseDelayMs(response.headers.get("RateLimit-Reset")) ?? RATE_LIMIT_RETRY_DELAY_MS;
  }
  function createCompressingFetch(fetchImplementation) {
    return async (input, init) => {
      const request = new Request(input, init);
      const signal = callerSignal(input, init) ?? request.signal;
      if (request.body === null || request.headers.has("Content-Encoding") || typeof globalThis.CompressionStream !== "function") return fetchImplementation(request, { signal });
      signal.throwIfAborted();
      const bytes = await request.clone().arrayBuffer();
      if (bytes.byteLength < COMPRESSION_THRESHOLD_BYTES) return fetchImplementation(request, { signal });
      const body = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"), { signal })).arrayBuffer();
      const headers = new Headers(request.headers);
      headers.set("Content-Encoding", "gzip");
      headers.delete("Content-Length");
      const response = await fetchImplementation(new Request(request, {
        method: request.method,
        body,
        headers
      }), { signal });
      if (response.status !== 415 && response.status !== 400) return response;
      if (response.status === 400) {
        if ((await response.clone().json().catch(() => void 0))?.code !== "invalid_content_encoding") return response;
      }
      await response.body?.cancel();
      return fetchImplementation(request, { signal });
    };
  }
  function messageOf(body, response) {
    if (typeof body === "string") {
      const contentType = response.headers.get("content-type") ?? "";
      return /^text\/html/i.test(contentType) ? void 0 : body;
    }
    if (typeof body === "object" && body !== null && "error" in body) return typeof body.error === "string" ? body.error : void 0;
  }
  function codeOf(body) {
    if (typeof body === "object" && body !== null && "code" in body) return typeof body.code === "string" ? body.code : void 0;
  }
  function createUserTokenFetch(fetchImplementation, provider) {
    return async (input, init) => {
      const request = new Request(input, init);
      const signal = callerSignal(input, init) ?? request.signal;
      if (request.headers.has("Authorization")) return fetchImplementation(request, { signal });
      request.headers.set("Authorization", `Bearer ${await provider.getAccessToken()}`);
      const response = await fetchImplementation(request.clone(), { signal });
      if (response.status !== 401) return response;
      const refreshedAccessToken = await provider.refreshAccessToken();
      if (!refreshedAccessToken) return response;
      await response.body?.cancel();
      request.headers.set("Authorization", `Bearer ${refreshedAccessToken}`);
      return fetchImplementation(request, { signal });
    };
  }
  function buildUrl(baseUrl, { path = {}, query = {}, url }) {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (value === void 0 || value === null) continue;
      for (const item of Array.isArray(value) ? value : [value]) search.append(name, String(item));
    }
    const pathname = url.replace(/\{(\w+)\}/g, (placeholder, name) => path[name] === void 0 ? placeholder : encodeURIComponent(String(path[name])));
    const queryString = search.toString();
    return (baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl) + (pathname.startsWith("/") ? "" : "/") + pathname + (queryString && `?${queryString}`);
  }
  function buildHeaders(clientHeaders, requestHeaders = {}) {
    const headers = new Headers(clientHeaders);
    const entries = requestHeaders instanceof Headers || Array.isArray(requestHeaders) ? new Headers(requestHeaders) : Object.entries(requestHeaders);
    for (const [name, value] of entries) if (value === null) headers.delete(name);
    else if (value !== void 0) headers.set(name, String(value));
    return headers;
  }
  async function readBody(response) {
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (error) {
      if (!response.ok) return text;
      throw error;
    }
  }
  function createSdkClient(config) {
    const buildRequest = (options) => {
      const headers = buildHeaders(config.headers, options.headers);
      if (options.body === void 0) headers.delete("Content-Type");
      else if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      return new Request(buildUrl(config.baseUrl, options), {
        method: options.method,
        headers,
        body: options.body === void 0 || isRawBody(options.body) ? options.body : toJson(options.body),
        signal: options.signal
      });
    };
    const request = (async (options) => {
      let sent;
      let response;
      let error;
      try {
        sent = buildRequest(options);
        response = await config.fetch(sent);
        const body = await readBody(response);
        if (response.ok) return {
          data: body,
          request: sent,
          response
        };
        error = body || {};
      } catch (thrown) {
        if (options.throwOnError && !response) throw thrown;
        error = thrown;
      }
      if (options.throwOnError && response) throw ApiError.fromResponse(error, response);
      return {
        error,
        request: sent,
        response
      };
    });
    const method = (name) => (options) => request({
      ...options,
      method: name
    });
    return {
      delete: method("DELETE"),
      get: method("GET"),
      patch: method("PATCH"),
      post: method("POST"),
      put: method("PUT"),
      request,
      send: async (options) => config.fetch(buildRequest(options))
    };
  }
  function createClientOverFetch(config, transportFetch) {
    const headers = new Headers({ "gt-api-version": API_VERSION });
    if (config.apiKey) headers.set("Authorization", `Bearer ${config.apiKey}`);
    const authFetch = config.apiKey || !config.userTokenProvider ? transportFetch : createUserTokenFetch(transportFetch, config.userTokenProvider);
    return createSdkClient({
      baseUrl: config.baseUrl,
      fetch: config.compression === false ? authFetch : createCompressingFetch(authFetch),
      headers
    });
  }
  function createDirectApiClient({ fetch: fetchImplementation = globalThis.fetch, timeoutMs, ...config }) {
    return createClientOverFetch(config, createTimeoutFetch({
      fetch: fetchImplementation,
      timeoutMs
    }));
  }
  var MAX_REQUEST_BODY_BYTES, API_VERSION, RATE_LIMIT_RETRY_DELAY_MS, COMPRESSION_THRESHOLD_BYTES, DEFAULT_TIMEOUT_MS, MAX_TIMER_DELAY_MS, ApiError, isRawBody, toJson, translateContent;
  var init_translateContent_gen_DTxxHcq0 = __esm({
    "node_modules/@generaltranslation/api/dist/translateContent.gen-DTxxHcq0.mjs"() {
      MAX_REQUEST_BODY_BYTES = 4e6;
      API_VERSION = "2026-10-08.v1";
      RATE_LIMIT_RETRY_DELAY_MS = 6e4;
      COMPRESSION_THRESHOLD_BYTES = 32768;
      DEFAULT_TIMEOUT_MS = 6e4;
      MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
      ApiError = class ApiError2 extends Error {
        constructor(message, status, code) {
          super(message);
          __publicField(this, "status");
          /**
          * The API's machine-readable cause. Absent when the body has none, such as a
          * gateway error page. New codes may appear: fall back to `status` for codes
          * you do not recognize.
          */
          __publicField(this, "code");
          /** For a 429, how long the API asked the client to wait before trying again. */
          __publicField(this, "retryAfterMs");
          this.name = "ApiError";
          this.status = status;
          this.code = code;
        }
        /** Builds the error for a failed response from its decoded body. */
        static fromResponse(body, response) {
          const message = messageOf(body, response) || response.statusText || `HTTP ${response.status}`;
          const error = new ApiError2(message, response.status, codeOf(body));
          if (response.status === 429) error.retryAfterMs = rateLimitDelayMs(response);
          return error;
        }
      };
      isRawBody = (body) => typeof body === "string" || body instanceof ArrayBuffer || ArrayBuffer.isView(body);
      toJson = (body) => JSON.stringify(body, (_key, value) => typeof value === "bigint" ? value.toString() : value);
      translateContent = (options) => options.client.post({
        url: "/v2/projects/{projectId}/translate",
        ...options,
        headers: {
          "Content-Type": "application/json",
          ...options.headers
        }
      });
    }
  });

  // node_modules/@generaltranslation/api/dist/internal-runtime.mjs
  var init_internal_runtime = __esm({
    "node_modules/@generaltranslation/api/dist/internal-runtime.mjs"() {
      init_translateContent_gen_DTxxHcq0();
    }
  });

  // node_modules/generaltranslation/dist/client/resolveServiceLocale.mjs
  function resolveServiceLocale(locale2, customMapping) {
    return standardizeLocale(resolveCanonicalLocale(locale2, customMapping));
  }
  var init_resolveServiceLocale = __esm({
    "node_modules/generaltranslation/dist/client/resolveServiceLocale.mjs"() {
      init_dist2();
    }
  });

  // node_modules/generaltranslation/dist/logging/errors.mjs
  var GT_SOURCE, noTargetLocaleProvidedError, noSourceLocaleProvidedError, noScopeIdProvidedError, projectKeyWithoutProjectIdError;
  var init_errors = __esm({
    "node_modules/generaltranslation/dist/logging/errors.mjs"() {
      init_diagnostics();
      GT_SOURCE = "GT";
      noTargetLocaleProvidedError = createDiagnosticMessage({
        source: GT_SOURCE,
        severity: "Error",
        whatHappened: "Cannot translate without a target locale",
        fix: "Pass the target locale to `translate()` or `translateMany()`"
      });
      noSourceLocaleProvidedError = createDiagnosticMessage({
        source: GT_SOURCE,
        severity: "Error",
        whatHappened: "Cannot translate without a source locale",
        why: "no language is assumed for the text",
        fix: "Set `localeConfig.defaultLocale` when you create the instance, or pass `sourceLocale` to `translate()` or `translateMany()`"
      });
      noScopeIdProvidedError = (scope) => createDiagnosticMessage({
        source: GT_SOURCE,
        severity: "Error",
        whatHappened: `The ${scope === "org" ? "organization" : "project"} ID must be a non-empty string`,
        fix: `Pass the ${scope === "org" ? "organization" : "project"} ID`
      });
      projectKeyWithoutProjectIdError = createDiagnosticMessage({
        source: GT_SOURCE,
        severity: "Error",
        whatHappened: "A project API key needs a project ID",
        fix: "Pass `projectId` to `new GeneralTranslation()` with this key, or use an organization key or user token for account operations"
      });
    }
  });

  // node_modules/generaltranslation/dist/translate/runtimeTranslate.mjs
  function toTranslationResult(result) {
    const { status, ...rest } = result;
    return {
      ...rest,
      success: status === "succeeded"
    };
  }
  async function translateEntries(call, requests) {
    const isArray = Array.isArray(requests);
    const hashOrder = isArray ? [] : void 0;
    const requestsObject = {};
    const entries = isArray ? requests.map((r) => [void 0, r]) : Object.entries(requests);
    for (const [key, request] of entries) {
      const { source, metadata } = typeof request === "string" ? { source: request } : request;
      const hash = key ?? metadata?.hash ?? hashSource({
        source,
        ...metadata?.context && { context: metadata.context },
        ...metadata?.maxChars != null && { maxChars: metadata.maxChars },
        ...metadata?.fileFormat && { fileFormat: metadata.fileFormat },
        dataFormat: metadata?.dataFormat ?? "STRING"
      });
      hashOrder?.push(hash);
      requestsObject[hash] = {
        source,
        metadata
      };
    }
    const client = createDirectApiClient({
      apiKey: call.apiKey,
      userTokenProvider: call.userTokenProvider,
      baseUrl: call.baseUrl,
      timeoutMs: call.timeoutMs
    });
    const envelope = {
      targetLocale: call.targetLocale,
      sourceLocale: call.sourceLocale,
      metadata: { modelProvider: call.modelProvider }
    };
    const groups = createBatches(Object.entries(requestsObject), Infinity, MAX_REQUEST_BODY_BYTES - jsonByteLength({
      ...envelope,
      requests: []
    }), ([, request]) => jsonByteLength(request));
    const responses = await Promise.all((groups.length > 0 ? groups : [[]]).map(async (group) => {
      const { data: { results } } = await translateContent({
        body: {
          ...envelope,
          requests: group.map(([, request]) => request)
        },
        client,
        headers: { "gt-api-version": API_VERSION },
        path: { projectId: call.projectId },
        throwOnError: true
      });
      return group.flatMap(([hash], index) => {
        const result = results[index];
        return result ? [[hash, toTranslationResult(result)]] : [];
      });
    }));
    const response = Object.fromEntries(responses.flat());
    if (hashOrder) return hashOrder.map((hash) => response[hash] ?? {
      success: false,
      error: "No translation returned",
      code: "internal_error"
    });
    return response;
  }
  var init_runtimeTranslate = __esm({
    "node_modules/generaltranslation/dist/translate/runtimeTranslate.mjs"() {
      init_internal_runtime();
      init_hashSource();
    }
  });

  // node_modules/generaltranslation/dist/runtime.mjs
  var runtime_exports = {};
  __export(runtime_exports, {
    GTRuntime: () => GTRuntime
  });
  var GTRuntime;
  var init_runtime = __esm({
    "node_modules/generaltranslation/dist/runtime.mjs"() {
      init_internal2();
      init_internal_runtime();
      init_resolveServiceLocale();
      init_errors();
      init_runtimeTranslate();
      GTRuntime = class GTRuntime2 {
        /**
        * @param params - Credentials, the project, and optionally the locale configuration and base URL.
        * @throws {Error} If `projectId` is empty or blank.
        */
        constructor(params) {
          const { projectId, apiKey, userTokenProvider } = params;
          if (!projectId.trim()) throw new Error(noScopeIdProvidedError("project"));
          this.projectId = projectId;
          this.baseUrl = params.baseUrl;
          this.localeConfig = snapshotLocaleConfig(params.localeConfig ?? {});
          this.credentials = Object.freeze(apiKey === void 0 ? { userTokenProvider } : { apiKey });
          if (new.target === GTRuntime2) Object.freeze(this);
        }
        /**
        * Translates one entry into the target locale.
        *
        * @param source - Plain string or an object with source content and optional metadata.
        * @param options - Target locale string or an object with targetLocale and optional sourceLocale and modelProvider.
        * @param timeout - Request timeout in milliseconds. A value of 0 is passed literally.
        * @returns The translation or an entry-level error.
        *
        * @example
        * const result = await runtime.translate('Hello, world!', 'es');
        *
        * @example
        * const result = await runtime.translate(
        *   {
        *     source: 'Hello, world!',
        *     metadata: { dataFormat: 'ICU', context: 'A formal greeting' },
        *   },
        *   'es'
        * );
        */
        async translate(source, options, timeout) {
          const [result] = await translateEntries(this.resolveTranslateCall(options, timeout), [source]);
          return result;
        }
        async translateMany(sources, options, timeout) {
          return translateEntries(this.resolveTranslateCall(options, timeout), sources);
        }
        /** Resolves a call's options against this runtime's configuration. */
        resolveTranslateCall(options, timeout) {
          const callOptions = typeof options === "string" ? { targetLocale: options } : options;
          if (!callOptions.targetLocale) throw new Error(noTargetLocaleProvidedError);
          const { customMapping, defaultLocale } = this.localeConfig;
          const sourceLocale = callOptions.sourceLocale || defaultLocale;
          if (!sourceLocale) throw new Error(noSourceLocaleProvidedError);
          return {
            ...this.credentials,
            projectId: this.projectId,
            baseUrl: this.baseUrl || "https://api.gtx.dev",
            targetLocale: resolveServiceLocale(callOptions.targetLocale, customMapping),
            sourceLocale: resolveServiceLocale(sourceLocale, customMapping),
            modelProvider: callOptions.modelProvider,
            timeoutMs: timeout ?? DEFAULT_TIMEOUT_MS
          };
        }
      };
    }
  });

  // node_modules/generaltranslation/dist/diagnostics.mjs
  init_diagnostics();

  // node_modules/gt-i18n/dist/globals/createGlobalSingleton.mjs
  function getNamespace(namespace) {
    var _a;
    const globalObj = globalThis;
    globalObj.__generaltranslation ?? (globalObj.__generaltranslation = {});
    (_a = globalObj.__generaltranslation)[namespace] ?? (_a[namespace] = {});
    return globalObj.__generaltranslation[namespace];
  }
  function createGlobalSingleton({ namespace, key, notInitialized }) {
    function get() {
      const value = getNamespace(namespace)[key];
      if (value === void 0 || value === null) {
        const error = notInitialized();
        throw typeof error === "string" ? new Error(error) : error;
      }
      return value;
    }
    function set(next) {
      getNamespace(namespace)[key] = next;
    }
    function isInitialized() {
      const value = getNamespace(namespace)[key];
      return value !== void 0 && value !== null;
    }
    return {
      get,
      set,
      isInitialized
    };
  }

  // node_modules/generaltranslation/dist/internal.mjs
  init_settingsUrls();

  // node_modules/generaltranslation/dist/intl/GTIntl.mjs
  init_dist2();
  init_internal2();
  init_diagnostics();

  // node_modules/generaltranslation/dist/locales/getPluralForm.mjs
  init_internal();

  // node_modules/generaltranslation/dist/utils/hostLocale.mjs
  var locale;
  function hostLocale() {
    return locale ?? (locale = new Intl.DateTimeFormat().resolvedOptions().locale);
  }

  // node_modules/generaltranslation/dist/locales/getPluralForm.mjs
  function selectPluralForm(n2, forms, getRules) {
    const exact = `=${n2}`;
    if (forms.includes(exact)) return exact;
    const categories2 = forms.filter((form) => form !== "other" && form[0] !== "=");
    if (categories2.length) {
      const category = getRules().select(toPluralRulesNumber(n2));
      if (categories2.includes(category)) return category;
    }
    return forms.includes("other") ? "other" : "";
  }

  // node_modules/generaltranslation/dist/utils/hostTimeZone.mjs
  var timeZone;
  function hostTimeZone() {
    return timeZone ?? (timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone);
  }

  // node_modules/generaltranslation/dist/intl/GTIntl.mjs
  var knownTimeZones = /* @__PURE__ */ new Set();
  function checkTimeZone(timeZone2) {
    if (knownTimeZones.has(timeZone2)) return timeZone2;
    try {
      new Intl.DateTimeFormat(void 0, { timeZone: timeZone2 });
    } catch (error) {
      throw new Error(createDiagnosticMessage({
        source: "generaltranslation",
        severity: "Error",
        whatHappened: `Invalid time zone ${JSON.stringify(timeZone2)}`,
        fix: "Use an IANA time zone, like 'America/New_York' or 'UTC'",
        details: formatDiagnosticErrorDetails(error)
      }));
    }
    knownTimeZones.add(timeZone2);
    return timeZone2;
  }
  var GTIntl2 = class extends GTIntl {
    constructor(localeConfig = {}, options) {
      super({
        ...localeConfig,
        defaultLocale: localeConfig.defaultLocale ?? hostLocale(),
        localeMatcher: localeConfig.localeMatcher ?? defaultLocaleMatcher,
        timeZone: localeConfig.timeZone === void 0 ? hostTimeZone() : checkTimeZone(localeConfig.timeZone)
      }, options);
    }
    /**
    * Picks a plural branch as ICU does, by the rules of the target locale:
    * the exact key `=n`, then its plural category for `n`, then `other`.
    * `type: 'ordinal'` picks among the categories of 1st, 2nd, 3rd.
    */
    getPluralForm(n2, forms, options) {
      return selectPluralForm(n2, forms, () => this.getPluralRules(options));
    }
    /** Compares the date with now when no `baseDate` is given. */
    formatRelativeTimeFromDate(date2, options) {
      return super.formatRelativeTimeFromDate(date2, {
        ...options,
        baseDate: options?.baseDate ?? /* @__PURE__ */ new Date()
      });
    }
  };

  // node_modules/generaltranslation/dist/formatting/formatting.mjs
  init_internal();
  var DATE_STYLE_AND_FIELD_OPTIONS = [
    "dateStyle",
    "timeStyle",
    ...DATE_FIELD_OPTIONS
  ];
  function withDefaultDateStyle(options = {}) {
    return DATE_STYLE_AND_FIELD_OPTIONS.some((key) => options[key] !== void 0) ? options : {
      ...options,
      dateStyle: DEFAULT_DATE_TIME_STYLE
    };
  }

  // node_modules/generaltranslation/dist/config/credentials.mjs
  var credentialEnvNames = {
    projectId: "GT_PROJECT_ID",
    apiKey: "GT_API_KEY"
  };
  function resolveCredentials(config, env) {
    return {
      projectId: config.projectId || env[credentialEnvNames.projectId] || void 0,
      apiKey: config.apiKey || env[credentialEnvNames.apiKey] || void 0
    };
  }

  // node_modules/generaltranslation/dist/settings/plurals.mjs
  init_internal();
  var EXACT_PLURAL_PROP = /^_(0|[1-9]\d*)$/;
  function isAcceptedPluralForm(form) {
    return form !== "other" && PLURAL_CATEGORIES.has(form) || EXACT_PLURAL_PROP.test(form);
  }
  function getPluralBranchKey(prop) {
    return EXACT_PLURAL_PROP.test(prop) ? `=${prop.slice(1)}` : prop;
  }

  // node_modules/generaltranslation/dist/internal.mjs
  init_isVariable();

  // node_modules/gt-i18n/dist/i18n-cache/utils/getLoadTranslationsType.mjs
  function getLoadTranslationsType(config) {
    if (config.loadTranslations) return "custom";
    else if ((config.cacheUrl === void 0 || config.cacheUrl === defaultCacheUrl) && config.projectId) return "gt-remote";
    else if (config.cacheUrl) return "remote";
    else return "disabled";
  }

  // node_modules/gt-i18n/dist/i18n-cache/utils/getTranslationApiType.mjs
  function getTranslationApiType(params) {
    const usesDefaultRuntimeUrl = params.runtimeUrl === void 0 || params.runtimeUrl === defaultRuntimeApiUrl;
    if (usesDefaultRuntimeUrl && params.projectId && params.apiKey) return "gt";
    else if (params.runtimeUrl && !usesDefaultRuntimeUrl) return "custom";
    else return "disabled";
  }

  // node_modules/gt-i18n/dist/i18n-config/validation.mjs
  init_dist2();
  function validateI18nConfigParams(params, gtServicesEnabled) {
    if (!gtServicesEnabled) return;
    const invalidLocaleConfig = [...getInvalidLocales(params), ...getInvalidCustomMappingLocales(params)];
    if (invalidLocaleConfig.length > 0) throw new Error(createDiagnosticMessage({
      source: "gt-i18n",
      severity: "Error",
      whatHappened: "Invalid I18nConfig locale configuration",
      details: invalidLocaleConfig.map((locale2) => `Invalid locale: ${locale2}`),
      fix: "Use valid BCP 47 locale codes or add custom mappings."
    }));
  }
  function getInvalidLocales({ defaultLocale, locales, customMapping }) {
    const localesToValidate = /* @__PURE__ */ new Set([...defaultLocale ? [defaultLocale] : [], ...locales || []]);
    return Array.from(localesToValidate).filter((locale2) => !isValidLocale(locale2, customMapping));
  }
  function getInvalidCustomMappingLocales({ customMapping }) {
    return Object.values(customMapping || {}).flatMap((value) => {
      const locale2 = typeof value === "string" ? value : value?.code;
      return locale2 && !isValidLocale(locale2) ? [locale2] : [];
    });
  }

  // node_modules/gt-i18n/dist/i18n-config/I18nConfig.mjs
  var I18nConfig = class extends GTIntl2 {
    constructor(params) {
      const gtServicesEnabled = resolveGTServicesEnabled(params);
      super(getLocaleConfigParams(params, gtServicesEnabled));
      this.runtimeConfig = {
        projectId: params.projectId,
        apiKey: params.apiKey,
        runtimeUrl: params.runtimeUrl,
        _disableDevHotReload: params._disableDevHotReload,
        _tagIds: params._tagIds,
        _versionId: params._versionId
      };
      this.gtServicesEnabled = gtServicesEnabled;
    }
    getDefaultLocale() {
      return this.defaultLocale;
    }
    getLocales() {
      return [...this.locales];
    }
    getCustomMapping() {
      return this.customMapping || {};
    }
    getProjectId() {
      return this.runtimeConfig.projectId;
    }
    getVersionId() {
      return this.runtimeConfig._versionId;
    }
    /** The credentials and endpoint that createGTRuntime() reads. */
    getRuntimeConfig() {
      return this.runtimeConfig;
    }
    determineLocale(locales) {
      if (locales == null || Array.isArray(locales) && locales.length === 0) return;
      return super.determineLocale(locales);
    }
    resolveSupportedLocale(candidates) {
      return this.determineLocale(candidates) || this.getDefaultLocale();
    }
    resolveLocale(locale2) {
      const resolvedLocale = this.determineLocale(locale2);
      if (!this.isValidLocale(locale2) || !resolvedLocale) throw new Error(createInvalidLocaleError(locale2));
      return resolvedLocale;
    }
    isGTServicesEnabled() {
      return this.gtServicesEnabled;
    }
  };
  function getLocaleConfigParams(params, gtServicesEnabled) {
    const { defaultLocale, locales = [], customMapping, localeMatcher } = params;
    if (!defaultLocale) throw new Error(missingDefaultLocaleError);
    validateI18nConfigParams({
      ...params,
      defaultLocale,
      locales,
      customMapping
    }, gtServicesEnabled);
    return {
      defaultLocale,
      locales: Array.from(/* @__PURE__ */ new Set([defaultLocale, ...locales])),
      customMapping: customMapping || {},
      timeZone: params.timeZone,
      localeMatcher
    };
  }
  function resolveGTServicesEnabled(config) {
    return getLoadTranslationsType(config) === "gt-remote" || getTranslationApiType(config) === "gt";
  }
  var missingDefaultLocaleError = createDiagnosticMessage({
    source: "gt-i18n",
    severity: "Error",
    whatHappened: "The config has no defaultLocale",
    why: "GT assumes no language for your source text",
    fix: "Add defaultLocale, the locale your source text is written in, to gt.config.json or to the config you pass to initializeGT()"
  });
  var createInvalidLocaleError = (locale2) => createDiagnosticMessage({
    source: "gt-i18n",
    severity: "Error",
    whatHappened: `Locale "${locale2}" is not valid`,
    fix: "Use a valid BCP 47 locale code or add a custom mapping"
  });

  // node_modules/gt-i18n/dist/i18n-config/singleton-operations.mjs
  var i18nConfigSingleton = createGlobalSingleton({
    namespace: "i18n",
    key: "i18nConfig",
    notInitialized: () => createDiagnosticMessage({
      source: "gt-i18n",
      severity: "Error",
      whatHappened: "Cannot read I18nConfig before it has been initialized",
      why: "the internal I18nConfig singleton is unavailable",
      fix: "Initialize GT before reading locale config (call initializeGT() from your GT framework package)."
    })
  });
  var getI18nConfig = i18nConfigSingleton.get;
  var setI18nConfig = i18nConfigSingleton.set;
  var isI18nConfigInitialized = i18nConfigSingleton.isInitialized;

  // node_modules/gt-i18n/dist/translation-functions/buildMessage.mjs
  init_internal();

  // node_modules/gt-i18n/dist/logs/diagnostics.mjs
  function createGtI18nDiagnostic(input) {
    return createDiagnosticMessage({
      source: "gt-i18n",
      ...input
    });
  }

  // node_modules/gt-i18n/dist/translation-functions/placeholders.mjs
  var PLACEHOLDER = /* @__PURE__ */ Symbol.for("gt-i18n.placeholder");
  var n = /* @__PURE__ */ Symbol.for("gt-i18n.plural-count");
  function resolveDerivableText(text) {
    return isPlaceholder(text) ? text.value : text;
  }
  function isPlaceholder(value) {
    return typeof value === "object" && value !== null && PLACEHOLDER in value;
  }
  function isAnonymousValue(value) {
    return typeof value !== "object" || value === null || value instanceof Date;
  }
  function createInvalidPlaceholderError(hole, keys) {
    return createGtI18nDiagnostic({
      severity: "Error",
      whatHappened: "A t template placeholder is not a value, a named variable, or a helper",
      fix: "Write named variables as ${{ name }} with exactly one key",
      details: typeof hole === "object" && hole !== null ? `Object keys: ${keys.join(", ") || "none"}` : `Received a ${typeof hole}`
    });
  }
  function getVariable(hole) {
    const keys = typeof hole === "object" && hole !== null ? Object.keys(hole) : [];
    if (keys.length !== 1) throw new Error(createInvalidPlaceholderError(hole, keys));
    return [keys[0], hole[keys[0]]];
  }

  // node_modules/gt-i18n/dist/translation-functions/renderMessage.mjs
  init_dist();

  // node_modules/generaltranslation/dist/id.mjs
  init_hashSource();

  // node_modules/gt-i18n/dist/logs/logger.mjs
  var logger = {
    warn(message) {
      console.warn(message);
    },
    error(message) {
      console.error(message);
    },
    info(message) {
      console.info(message);
    },
    debug(message) {
      console.debug(message);
    }
  };

  // node_modules/gt-i18n/dist/utils/boundedHashCache.mjs
  var MAX_HASH_CACHE_SIZE = 5e3;
  function createBoundedHashCache(compute, maxLength) {
    const cache = /* @__PURE__ */ new Map();
    return (key) => {
      let hash = cache.get(key);
      if (hash === void 0) {
        hash = compute(key);
        if (key.length > maxLength) return hash;
        if (cache.size >= MAX_HASH_CACHE_SIZE) cache.clear();
        cache.set(key.split("").join(""), hash);
      }
      return hash;
    };
  }

  // node_modules/gt-i18n/dist/translation-functions/renderMessage.mjs
  var hashText = /* @__PURE__ */ createBoundedHashCache((text) => hashSource({
    source: text,
    dataFormat: "MESSAGE_TREE"
  }), 256);
  function hashMessageTree(tree, { context, maxChars, requiresReview, $_hash }) {
    if ($_hash != null) return $_hash;
    if (typeof tree === "string" && context === void 0 && maxChars == null && requiresReview !== true) return hashText(tree);
    return hashSource({
      source: tree,
      dataFormat: "MESSAGE_TREE",
      context,
      maxChars,
      requiresReview
    });
  }
  function renderMessage(tree, values, formats, locale2, metadata, lookupTranslation2) {
    const sourceLocale = lookupTranslation2 ? getI18nConfig().getDefaultLocale() : locale2;
    let hash = "";
    let translation;
    if (lookupTranslation2) {
      const options = createMessageTreeLookupOptions(tree, locale2, metadata);
      hash = options.$_hash;
      translation = lookupTreeTranslation(lookupTranslation2(tree, options), locale2, hash);
    }
    return formatTranslationOrSource(tree, translation, values, formats, locale2, sourceLocale, hash, metadata.maxChars);
  }
  var NO_VALUES = {};
  var NO_FORMATS = {};
  function isPrecomputedMessage(value) {
    return value.$_tree !== void 0;
  }
  function renderPrecomputedMessage(site, values = NO_VALUES, formats = site.$_formats ?? NO_FORMATS, locale2, lookupTranslation2) {
    const tree = site.$_tree;
    const hash = site.$_hash;
    let translation;
    if (lookupTranslation2) {
      const entry = lookupTranslation2(tree, createMessageTreeLookupOptions(tree, locale2, site));
      translation = entry === tree ? tree : lookupTreeTranslation(entry, locale2, hash);
    }
    return formatTranslationOrSource(tree, translation, values, formats, locale2, lookupTranslation2 ? getI18nConfig().getDefaultLocale() : locale2, hash, site.maxChars);
  }
  function formatTranslationOrSource(tree, translation, values, formats, locale2, defaultLocale, hash, maxChars) {
    let outputLocale = defaultLocale;
    let output;
    if (translation !== void 0) try {
      output = formatTree(translation, locale2, values, formats);
      outputLocale = locale2;
    } catch (error) {
      warnOnce(`format:${locale2}:${hash}`, createTranslationFormatWarning(locale2, hash, error));
    }
    output ?? (output = formatTree(tree, defaultLocale, values, formats));
    return maxChars == null ? output : getI18nConfig().formatCutoff(output, {
      locale: outputLocale,
      maxChars
    });
  }
  function createMessageTreeLookupOptions(tree, locale2, metadata) {
    const { context, maxChars, requiresReview } = metadata;
    return {
      $format: "MESSAGE_TREE",
      $locale: locale2,
      $context: context,
      $maxChars: maxChars,
      $requiresReview: requiresReview,
      $_hash: hashMessageTree(tree, metadata)
    };
  }
  function createTranslationFormatWarning(locale2, hash, error) {
    return createGtI18nDiagnostic({
      severity: "Warning",
      whatHappened: `Formatting the "${locale2}" translation of message ${hash} failed`,
      reassurance: "The source message was rendered instead",
      details: formatDiagnosticErrorDetails(error)
    });
  }
  function createInvalidTreeTranslationWarning(locale2, hash) {
    return createGtI18nDiagnostic({
      severity: "Warning",
      whatHappened: `The "${locale2}" translation of message ${hash} is not a message tree`,
      reassurance: "The source message was rendered instead",
      fix: "Regenerate the translations for this locale"
    });
  }
  var validTrees = /* @__PURE__ */ new WeakSet();
  function lookupTreeTranslation(value, locale2, hash) {
    if (value == null) return void 0;
    if (typeof value === "string") return value;
    if (true) {
      if (typeof value === "object" && validTrees.has(value)) return value;
      if (isMessageTree(value)) {
        validTrees.add(value);
        return value;
      }
      warnOnce(`invalid:${locale2}:${hash}`, createInvalidTreeTranslationWarning(locale2, hash));
      return;
    }
    return value;
  }
  function formatTree(tree, locale2, values, formats) {
    if (typeof tree === "string") return tree;
    const formatted = getI18nConfig().formatMessageTree(tree, {
      locale: locale2,
      values,
      formats
    });
    return Array.isArray(formatted) ? formatted.join("") : String(formatted);
  }
  var warned = /* @__PURE__ */ new Set();
  var MAX_WARNED_KEYS = 1e3;
  function warnOnce(key, message) {
    if (warned.has(key)) return;
    if (warned.size >= MAX_WARNED_KEYS) warned.clear();
    warned.add(key);
    logger.warn(message);
  }

  // node_modules/gt-i18n/dist/translation-functions/buildMessage.mjs
  function buildMessage(strings, holes) {
    const values = /* @__PURE__ */ Object.create(null);
    const built = templateToMessage(strings, holes.map((hole) => toTreeHole(hole, values)));
    for (const [name, value] of built.values) bindValue(values, name, value);
    return {
      tree: built.tree,
      values,
      formats: built.formats
    };
  }
  var sites = /* @__PURE__ */ new WeakMap();
  var NO_VALUES2 = Object.freeze(/* @__PURE__ */ Object.create(null));
  function buildSiteMessage(strings, holes) {
    let site = sites.get(strings);
    if (site && !holes.length) return {
      tree: site.tree,
      values: NO_VALUES2,
      formats: site.formats,
      site
    };
    const values = /* @__PURE__ */ Object.create(null);
    const shape = [];
    const unnamed = [];
    const kept = holes.every((hole) => scan(hole, shape, values, unnamed));
    if (kept && site && shape.length === site.shape.length && shape.every((part2, i) => part2 === site.shape[i])) {
      site.anonymous.forEach((name, i) => bindValue(values, name, unnamed[i]));
      return {
        tree: site.tree,
        values,
        formats: site.formats,
        site
      };
    }
    const built = buildMessage(strings, holes);
    if (!kept) return built;
    site = {
      tree: built.tree,
      formats: built.formats,
      shape,
      anonymous: Object.keys(built.values).filter((name) => !(name in values))
    };
    sites.set(strings, site);
    return {
      ...built,
      site
    };
  }
  function scan(hole, shape, values, unnamed) {
    if (hole === n || isAnonymousValue(hole)) {
      if (hole !== n && !unnamed?.push(hole)) return false;
      shape.push(hole === n ? n : void 0);
      return true;
    }
    if (!isPlaceholder(hole)) {
      const [name, value] = getVariable(hole);
      bindValue(values, name, value);
      shape.push(name);
      return true;
    }
    const kind = hole[PLACEHOLDER];
    shape.push(PLACEHOLDER, kind);
    const part2 = (fragment) => {
      shape.push(fragment.strings);
      return fragment.holes.every((inner) => scan(inner, shape, values));
    };
    if (kind === "fragment") return part2(hole);
    if (kind === "dyn" || kind === "derive") return shape.push(hole.value) > 0;
    if (hole.name === void 0) return false;
    bindValue(values, hole.name, hole.value);
    const entries = Object.entries(("branches" in hole ? hole.branches : hole.options) ?? {});
    shape.push(hole.name, entries.length);
    return entries.every(([key, entry]) => {
      shape.push(key);
      return isPlaceholder(entry) ? part2(entry) : shape.push(entry) > 0;
    });
  }
  function withSiteHash(site, metadata) {
    if (metadata.$_hash !== void 0) return metadata;
    const { context, maxChars, requiresReview } = metadata;
    const { hashed } = site;
    if (hashed && hashed.context === context && hashed.maxChars === maxChars && hashed.requiresReview === requiresReview) return hashed;
    return site.hashed = {
      context,
      maxChars,
      requiresReview,
      $_hash: hashMessageTree(site.tree, metadata)
    };
  }
  function toTreeHole(hole, values) {
    if (hole === n) return { kind: "pound" };
    if (isAnonymousValue(hole)) return {
      kind: "anonymous",
      value: hole
    };
    if (!isPlaceholder(hole)) {
      const [name, value] = getVariable(hole);
      bindValue(values, name, value);
      return {
        kind: "argument",
        name
      };
    }
    switch (hole[PLACEHOLDER]) {
      case "fragment":
        return {
          kind: "fragment",
          strings: hole.strings,
          holes: hole.holes.map((nested) => toTreeHole(nested, values))
        };
      case "dyn":
      case "derive":
        return {
          kind: "fragment",
          strings: [hole.value],
          holes: []
        };
      case "number":
        return {
          kind: "number",
          ...toHoleVariable(hole, values),
          options: hole.options
        };
      case "date":
      case "time":
        return {
          kind: hole[PLACEHOLDER],
          ...toHoleVariable(hole, values),
          options: hole.options
        };
      default: {
        const variable = toHoleVariable(hole, values);
        const branches = /* @__PURE__ */ Object.create(null);
        for (const [key, branch] of Object.entries(hole.branches)) branches[key] = toTreeBranch(branch, values);
        return {
          kind: hole[PLACEHOLDER],
          ...variable,
          branches
        };
      }
    }
  }
  function toHoleVariable(hole, values) {
    if (hole.name === void 0) return { value: hole.value };
    bindValue(values, hole.name, hole.value);
    return { name: hole.name };
  }
  function toTreeBranch(branch, values) {
    if (branch == null || typeof branch === "string") return branch;
    return {
      strings: branch.strings,
      holes: branch.holes.map((hole) => toTreeHole(hole, values))
    };
  }
  function createConflictingPlaceholderError(name) {
    return createGtI18nDiagnostic({
      severity: "Error",
      whatHappened: `The t template placeholder "${name}" is bound to different values`,
      fix: "Give each distinct value its own placeholder name"
    });
  }
  function bindValue(values, name, value) {
    if (name in values && !Object.is(values[name], value)) throw new Error(createConflictingPlaceholderError(name));
    values[name] = value;
  }

  // node_modules/gt-i18n/dist/translation-functions/gt.mjs
  function createRenderTree({ getLocale: getLocale2, lookupTranslation: lookupTranslation2 }) {
    return (tree, values, formats, options, site) => {
      const locale2 = getLocale2();
      const lookup = lookupFor(lookupTranslation2, locale2);
      return renderMessage(tree, values, formats, locale2, site && lookup ? withSiteHash(site, options) : options, lookup);
    };
  }
  var lookupSource = (tree) => tree;
  function lookupFor(lookupTranslation2, locale2) {
    if (lookupTranslation2 === lookupSource) return void 0;
    return lookupTranslation2["_gtCacheInitialized"]?.() && locale2 === getI18nConfig().getDefaultLocale() ? void 0 : lookupTranslation2;
  }
  function createGT(params) {
    const renderTree = createRenderTree(params);
    const { getLocale: getLocale2, lookupTranslation: lookupTranslation2 } = params;
    const render = (options, strings, holes) => {
      const { tree, values, formats, site } = buildSiteMessage(strings, holes);
      return renderTree(tree, values, formats, options, site);
    };
    const gt = (first, ...holes) => {
      if (isPrecomputedMessage(first)) {
        const locale2 = getLocale2();
        return renderPrecomputedMessage(first, holes[0], holes[1], locale2, lookupFor(lookupTranslation2, locale2));
      }
      return isTemplateStringsArray(first) ? render({}, first, holes) : (strings, ...nested) => render(first, strings, nested);
    };
    return gt;
  }
  function isTemplateStringsArray(value) {
    return Array.isArray(value) && "raw" in value;
  }

  // node_modules/gt-i18n/dist/condition-store/createConditionStoreSingleton.mjs
  function createConditionStoreSingleton(notInitializedMessage) {
    const singleton = createGlobalSingleton({
      namespace: "i18n",
      key: "conditionStore",
      notInitialized: () => notInitializedMessage
    });
    return {
      getConditionStore: singleton.get,
      setConditionStore: singleton.set,
      isConditionStoreInitialized: singleton.isInitialized
    };
  }

  // node_modules/gt-i18n/dist/condition-store/singleton-operations.mjs
  var { getConditionStore, setConditionStore, isConditionStoreInitialized } = createConditionStoreSingleton(createDiagnosticMessage({
    source: "gt-i18n",
    severity: "Error",
    whatHappened: "Cannot read the locale before GT has been initialized",
    why: "the internal ConditionStore singleton is unavailable",
    fix: "Initialize GT before calling translation functions (e.g. call initializeGT() from your GT framework package)."
  }));

  // node_modules/gt-i18n/dist/i18n-cache/singleton-operations.mjs
  var i18nCacheSingleton = /* @__PURE__ */ createGlobalSingleton({
    namespace: "i18n",
    key: "i18nCache",
    notInitialized: () => createDiagnosticMessage({
      source: "gt-i18n",
      severity: "Error",
      whatHappened: "Cannot read I18nCache before it has been initialized",
      why: "the internal I18nCache singleton is unavailable",
      fix: "Initialize GT before accessing I18nCache (call initializeGT() from your GT framework package)."
    })
  });
  function getI18nCache() {
    return i18nCacheSingleton.get();
  }
  function setI18nCache(i18nCacheInstance) {
    i18nCacheSingleton.set(i18nCacheInstance);
  }
  function isI18nCacheInitialized() {
    return i18nCacheSingleton.isInitialized();
  }

  // node_modules/gt-i18n/dist/utils/getRuntimeEnvironment.mjs
  var import_meta = {};
  function getRuntimeEnvironment() {
    try {
      if (true) return "development";
    } catch {
    }
    const importMetaMode = readImportMetaEnv(() => import_meta.env?.MODE);
    if (importMetaMode) return importMetaMode === "development" ? "development" : "production";
    if (readImportMetaEnv(() => import_meta.env?.DEV) === true) return "development";
    return "production";
  }
  function readImportMetaEnv(readValue) {
    try {
      return readValue();
    } catch {
      return;
    }
  }

  // node_modules/gt-i18n/dist/i18n-config/isDevHotReloadEnabled.mjs
  function isDevHotReloadEnabled(config = getI18nConfig()) {
    const { _disableDevHotReload, apiKey, projectId, runtimeUrl } = config.getRuntimeConfig();
    return !_disableDevHotReload && !!apiKey && !!projectId && runtimeUrl !== null && runtimeUrl !== "" && getRuntimeEnvironment() === "development";
  }

  // node_modules/gt-i18n/dist/translation-functions/cachedGT.mjs
  async function loadCreateGTParams({ locale: locale2 }) {
    const getLocale2 = () => locale2;
    if (locale2 === getI18nConfig().getDefaultLocale()) return {
      getLocale: getLocale2,
      lookupTranslation: lookupSource
    };
    const lookupTranslation2 = await getI18nCache().getLookupTranslation(locale2);
    return {
      getLocale: getLocale2,
      lookupTranslation: withDevHotReload(lookupTranslation2, (tree, options) => lookupTranslation2.prefetchEntries ? lookupTranslation2.prefetchEntries([{
        content: tree,
        options
      }]) : translateMiss(tree, options))
    };
  }
  function translateMiss(tree, options) {
    return getI18nCache().lookupTranslationWithFallback(options.$locale, tree, options);
  }
  function withDevHotReload(lookupTranslation2, translate = translateMiss) {
    return (tree, options) => {
      const translation = lookupTranslation2(tree, options);
      if (translation == null && isDevHotReloadEnabled()) translate(tree, options).catch(() => {
      });
      return translation;
    };
  }

  // node_modules/gt-i18n/dist/translation-functions/messages.mjs
  init_internal();

  // node_modules/gt-i18n/dist/translation-functions/msg.mjs
  init_dist();
  init_internal();

  // node_modules/gt-i18n/dist/utils/copyJson.mjs
  function copyJson(value) {
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map(copyJson);
    const copy = {};
    for (const key of Object.keys(value)) {
      const entry = copyJson(value[key]);
      if (key === "__proto__") Object.defineProperty(copy, key, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true
      });
      else copy[key] = entry;
    }
    return copy;
  }

  // node_modules/gt-i18n/dist/translation-functions/msg.mjs
  function msg(first, ...holes) {
    if (typeof first === "string") return first;
    if (isTemplateStringsArray(first)) return fromTemplate(first, holes, {});
    return ((strings, ...nested) => fromTemplate(strings, nested, first));
  }
  function fromTemplate(strings, holes, { context, maxChars, requiresReview, $_hash }) {
    if (holes.length === 0 && context === void 0 && maxChars == null && requiresReview !== true) return strings[0];
    const { tree, values, formats, site } = buildSiteMessage(strings, holes);
    const metadata = {
      context,
      maxChars,
      requiresReview
    };
    const keyed = {
      ...metadata,
      $_hash
    };
    return {
      tree: site ? copyJson(tree) : tree,
      values: { ...values },
      formats: site ? copyJson(formats) : formats,
      $_hash: (site && withSiteHash(site, keyed).$_hash) ?? hashMessageTree(tree, keyed),
      ...metadata
    };
  }
  function isMsg(value) {
    if (typeof value !== "object" || value === null) return false;
    const { tree, values, formats, $_hash, context, maxChars, requiresReview } = value;
    return isMessageTree(tree) && isRecord(values) && isRecord(formats) && Object.values(formats).every(isFormattingContext) && typeof $_hash === "string" && (context === void 0 || typeof context === "string") && (requiresReview === void 0 || typeof requiresReview === "boolean") && (maxChars === void 0 || Number.isFinite(maxChars));
  }
  var CONTEXT_OPTIONS = /* @__PURE__ */ new Set([
    ...NUMBER_CONTEXT_OPTIONS,
    ...DATE_TIME_CONTEXT_OPTIONS,
    "scale"
  ]);
  var NUMBER_VALUED_CONTEXT_OPTIONS = /* @__PURE__ */ new Set([
    "minimumIntegerDigits",
    "minimumFractionDigits",
    "maximumFractionDigits",
    "minimumSignificantDigits",
    "maximumSignificantDigits",
    "roundingIncrement",
    "scale"
  ]);
  function isFormattingContext(value) {
    return isRecord(value) && Object.entries(value).every(([key, option]) => CONTEXT_OPTIONS.has(key) && (option === void 0 || typeof option === contextOptionType(key) || key === "useGrouping" && typeof option === "string"));
  }
  function contextOptionType(key) {
    if (NUMBER_VALUED_CONTEXT_OPTIONS.has(key)) return "number";
    return key === "hour12" || key === "useGrouping" ? "boolean" : "string";
  }
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  // node_modules/gt-i18n/dist/translation-functions/messages.mjs
  function toRenderable(message, overrides) {
    if (typeof message === "string") return {
      tree: message,
      values: {},
      formats: {},
      metadata: {}
    };
    if (!isMsg(message)) throw new Error(invalidMsgError);
    const { tree, values, formats, context, maxChars, requiresReview, $_hash } = message;
    const merged = /* @__PURE__ */ Object.create(null);
    forEachPlaceholder(tree, ([name]) => {
      merged[name] = void 0;
    });
    return {
      tree,
      values: Object.assign(merged, values, overrides),
      formats,
      metadata: {
        context,
        maxChars,
        requiresReview,
        $_hash
      }
    };
  }
  var invalidMsgError = createGtI18nDiagnostic({
    severity: "Error",
    whatHappened: "m() received an object that is not a message from msg()",
    fix: "Pass a string, or the object msg() returned with its fields unchanged"
  });
  function createMessages(params) {
    const renderTree = createRenderTree(params);
    return ((message, values) => {
      if (message == null) return message;
      const { tree, values: merged, formats, metadata } = toRenderable(message, values);
      return renderTree(tree, merged, formats, metadata);
    });
  }

  // node_modules/gt-i18n/dist/helpers/locale.mjs
  function getLocale() {
    return getConditionStore().getLocale();
  }

  // node_modules/gt-i18n/dist/i18n-config/createGTRuntime.mjs
  function getTranslationRuntimeParams(config = getI18nConfig()) {
    const { projectId, apiKey, runtimeUrl } = config.getRuntimeConfig();
    if (!projectId) throw new Error(createMissingRuntimeProjectIdError());
    if (!apiKey) throw new Error(createMissingRuntimeApiKeyError());
    return {
      apiKey,
      projectId,
      baseUrl: runtimeUrl || void 0,
      localeConfig: config
    };
  }
  async function createGTRuntime(config) {
    const params = getTranslationRuntimeParams(config);
    const { GTRuntime: GTRuntime3 } = await Promise.resolve().then(() => (init_runtime(), runtime_exports));
    return new GTRuntime3(params);
  }
  var createMissingRuntimeProjectIdError = () => createDiagnosticMessage({
    source: "gt-i18n",
    severity: "Error",
    whatHappened: "Runtime translation needs a projectId",
    fix: "Set `projectId` in your framework's GT configuration, or disable runtime translation"
  });
  var createMissingRuntimeApiKeyError = () => createDiagnosticMessage({
    source: "gt-i18n",
    severity: "Error",
    whatHappened: "Runtime translation needs an API key",
    fix: "Set `apiKey` in your framework's GT configuration or the GT_API_KEY environment variable, or disable runtime translation"
  });

  // node_modules/gt-i18n/dist/i18n-cache/translations-manager/utils/createTranslateMany.mjs
  function createTranslateManyFactory(getRuntime, timeout, metadata) {
    return (locale2) => async (sources) => (await getRuntime()).translateMany(sources, {
      ...metadata,
      targetLocale: locale2
    }, timeout);
  }

  // node_modules/gt-i18n/dist/i18n-cache/translations-manager/translations-loaders/createRemoteTranslationLoader.mjs
  init_dist2();
  function createRemoteTranslationLoader(params) {
    const unlocalizedUrl = generateUrl(params);
    const loader = async (locale2) => {
      locale2 = standardizeLocale(resolveCanonicalLocale(locale2, params.customMapping));
      const url = unlocalizedUrl.replace("[locale]", locale2);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Failed to load translations from ${url}`);
      return await response.json();
    };
    return loader;
  }
  function generateUrl(params) {
    const { cacheUrl = defaultCacheUrl, projectId, _versionId, _branchId } = params;
    const versionIdSegment = _versionId ? `/${_versionId}` : "";
    const branchIdQuery = _branchId ? `?branchId=${_branchId}` : "";
    return `${cacheUrl}/${projectId}/[locale]` + versionIdSegment + branchIdQuery;
  }

  // node_modules/gt-i18n/dist/i18n-cache/translations-manager/translations-loaders/routeCreateTranslationLoader.mjs
  function routeCreateTranslationLoader({ type, remoteTranslationLoaderParams, loadTranslations: loadTranslations2 }) {
    const { cacheUrl, projectId, _versionId, _branchId } = remoteTranslationLoaderParams;
    switch (type) {
      case "remote":
      case "gt-remote":
        if (!projectId) return createWarnOnceTranslationLoader(noRemoteStoreProjectIdWarning);
        return createRemoteTranslationLoader({
          cacheUrl,
          projectId,
          _versionId,
          _branchId,
          customMapping: getI18nConfig().getCustomMapping()
        });
      case "custom":
        return loadTranslations2;
      case "disabled":
        if (cacheUrl === null) return async () => ({});
        return createWarnOnceTranslationLoader(noTranslationLoaderWarning);
    }
  }
  function createWarnOnceTranslationLoader(warning) {
    let warned2 = false;
    return async (_locale) => {
      if (!warned2) {
        warned2 = true;
        logger.warn(warning);
      }
      return {};
    };
  }
  var noRemoteStoreProjectIdWarning = createDiagnosticMessage({
    source: "gt-i18n",
    severity: "Warning",
    whatHappened: "Loading translations from a remote store needs a projectId, so no translations will be loaded",
    fix: "Add projectId to your GT config, or set cacheUrl to null to disable translation loading."
  });
  var noTranslationLoaderWarning = createDiagnosticMessage({
    source: "gt-i18n",
    severity: "Warning",
    whatHappened: "No translation loader was found, so no translations will be loaded",
    fix: "Add projectId to your GT config (to load from the GT remote store), provide a loadTranslations function, or set cacheUrl to null to disable translation loading."
  });

  // node_modules/gt-i18n/dist/i18n-cache/translations-manager/utils/dedupePending.mjs
  async function dedupePending(pending, key, create) {
    let promise = pending.get(key);
    if (!promise) {
      promise = create();
      pending.set(key, promise);
    }
    try {
      return await promise;
    } finally {
      pending.delete(key);
    }
  }

  // node_modules/gt-i18n/dist/i18n-cache/translations-manager/ResourceCache.mjs
  var ResourceCache = class {
    constructor({ load, onReplace, onLoad, ttl }) {
      this.cache = /* @__PURE__ */ new Map();
      this.pendingLoads = /* @__PURE__ */ new Map();
      this.loadedKeys = /* @__PURE__ */ new Set();
      this.loadResource = load;
      this.onReplace = onReplace;
      this.onLoad = onLoad;
      this.ttl = ttl === null ? -1 : ttl;
    }
    get(key) {
      const entry = this.cache.get(key);
      if (!entry || this.isExpired(entry)) return;
      return entry.value;
    }
    set(key, value, { expiresAt = this.getExpiresAt() } = {}) {
      this.loadedKeys.delete(key);
      this.cache.set(key, {
        expiresAt,
        value
      });
    }
    delete(key) {
      this.loadedKeys.delete(key);
      this.cache.delete(key);
    }
    async getOrLoad(key) {
      return this.get(key) ?? await this.load(key);
    }
    /** Like getOrLoad(), but a value that was only set() is loaded and replaced: it may be part of what the loader returns. */
    async getLoaded(key) {
      return this.peekLoaded(key) ?? await this.load(key);
    }
    /** The value the loader loaded, while it has not expired: a value that was only set() may be part of it. */
    peekLoaded(key) {
      return this.loadedKeys.has(key) ? this.get(key) : void 0;
    }
    load(key) {
      return dedupePending(this.pendingLoads, key, () => this.loadResource(key).then((loaded) => {
        const replaced = this.get(key);
        const value = replaced !== void 0 && this.onReplace ? this.onReplace(replaced, loaded) : loaded;
        this.set(key, value);
        this.loadedKeys.add(key);
        this.onLoad?.(key);
        return value;
      }));
    }
    getExpiresAt() {
      return this.ttl <= 0 ? this.ttl : Date.now() + this.ttl;
    }
    isExpired(entry) {
      if (entry.expiresAt === 0) return true;
      return entry.expiresAt > 0 && entry.expiresAt < Date.now();
    }
  };

  // node_modules/gt-i18n/dist/i18n-cache/translations-manager/utils/constants.mjs
  var DEFAULT_CACHE_EXPIRY_TIME = 6e4;

  // node_modules/gt-i18n/dist/utils/hashContent.mjs
  var cachedHashString = /* @__PURE__ */ createBoundedHashCache(hashString, 2048);
  function hashContent(content, options) {
    const metadataOptions = options;
    if (metadataOptions.$_hash != null) return metadataOptions.$_hash;
    return hashSource({
      source: content,
      context: metadataOptions.$context,
      maxChars: metadataOptions.$maxChars,
      requiresReview: metadataOptions.$requiresReview,
      dataFormat: options.$format
    }, cachedHashString);
  }

  // node_modules/gt-i18n/dist/i18n-cache/translations-manager/TranslationsCache.mjs
  var DEFAULT_BATCH_CONFIG = {
    maxConcurrentRequests: 100,
    maxBatchSize: 25,
    batchInterval: 50
  };
  function getPositiveValue(value, defaultValue, integer = false) {
    if (value === void 0 || !Number.isFinite(value)) return defaultValue;
    const resolved = integer ? Math.trunc(value) : value;
    return resolved > 0 ? resolved : defaultValue;
  }
  function normalizeBatchConfig(batchConfig) {
    return {
      maxConcurrentRequests: getPositiveValue(batchConfig?.maxConcurrentRequests, DEFAULT_BATCH_CONFIG.maxConcurrentRequests, true),
      maxBatchSize: getPositiveValue(batchConfig?.maxBatchSize, DEFAULT_BATCH_CONFIG.maxBatchSize, true),
      batchInterval: getPositiveValue(batchConfig?.batchInterval, DEFAULT_BATCH_CONFIG.batchInterval)
    };
  }
  var TranslationsCache = class {
    /**
    * Constructor
    * @param {Object} params - The parameters for the cache
    * @param {Record<Hash, TranslationValue>} params.base - The initial translations, which the cache reads and never changes
    * @param {Function} params.fallback - Get the fallback value for a cache miss
    */
    constructor({ base, translateMany, onMiss, batchConfig }) {
      this.cache = {};
      this.pendingTranslations = /* @__PURE__ */ new Map();
      this.queue = [];
      this.batchTimer = null;
      this.activeRequests = 0;
      this.base = base;
      this.translateMany = translateMany;
      this.batchConfig = normalizeBatchConfig(batchConfig);
      this.onMiss = onMiss;
    }
    /**
    * Get the translation value for a given key
    * @param key - The translation key
    * @returns The translation value
    */
    get(key) {
      return this.getByHash(this.getCacheKey(key));
    }
    getByHash(hash) {
      return (owns(this.cache, hash) ? this.cache : this.base)[hash];
    }
    /**
    * Miss the cache
    * @param key - The translation key
    * @returns The translation value
    */
    async miss(key) {
      const cacheKey = this.getCacheKey(key);
      return await dedupePending(this.pendingTranslations, cacheKey, async () => {
        const translation = await this.translate(key);
        if (translation != null) this.onMiss?.(cacheKey, translation);
        return translation;
      });
    }
    hasAdditions() {
      return this.pendingTranslations.size > 0 || Object.keys(this.cache).length > 0;
    }
    getInternalCache() {
      return Object.assign(copyJson(this.base), copyJson(this.cache));
    }
    getCacheKey(key) {
      return hashContent(key.content, key.options);
    }
    translate(key) {
      const translationPromise = this.enqueueTranslation(key);
      if (this.queue.length >= this.batchConfig.maxBatchSize) this.flushNow();
      else this.scheduleBatch();
      return translationPromise;
    }
    /** Bound translators and pending runtime requests keep using this cache after the loader resolves. */
    mergeLoaded(loaded) {
      const snapshot = this.replaceBase(loaded.base);
      if (Object.keys(snapshot).some((hash) => !owns(this.base, hash))) this.base = {
        ...snapshot,
        ...this.base
      };
      this.update(loaded.cache);
      return this;
    }
    /** Keep the live cache for bound translators, but let published entries supersede runtime additions. */
    replaceBase(base) {
      const previous = this.base;
      this.base = base;
      for (const hash of Object.keys(this.cache)) if (owns(base, hash)) delete this.cache[hash];
      return previous;
    }
    update(translations) {
      this.cache = Object.assign(this.cache, translations);
    }
    flushNow() {
      if (this.batchTimer) {
        clearTimeout(this.batchTimer);
        this.batchTimer = null;
      }
      this.drainQueue();
    }
    scheduleBatch() {
      if (this.batchTimer) return;
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        this.drainQueue();
      }, this.batchConfig.batchInterval);
    }
    drainQueue() {
      while (this.queue.length > 0 && this.activeRequests < this.batchConfig.maxConcurrentRequests) {
        const batch = this.queue.splice(0, this.batchConfig.maxBatchSize);
        this.sendBatchRequest(batch);
      }
      if (this.queue.length > 0) this.scheduleBatch();
    }
    enqueueTranslation(key) {
      const hash = this.getCacheKey(key);
      const options = key.options;
      const metadataOptions = options;
      return new Promise((resolve, reject) => {
        this.queue.push({
          key: hash,
          source: key.content,
          metadata: {
            hash,
            ...metadataOptions.$context && { context: metadataOptions.$context },
            ...metadataOptions.$id && { id: metadataOptions.$id },
            ...metadataOptions.$maxChars != null && { maxChars: Math.abs(metadataOptions.$maxChars) },
            ...metadataOptions.$requiresReview === true && { requiresReview: true },
            dataFormat: options.$format
          },
          resolve: (value) => resolve(value),
          reject
        });
      });
    }
    async sendBatchRequest(batch) {
      this.activeRequests++;
      const requests = convertBatchToTranslateManyParams(batch);
      const response = await this.sendBatchRequestWithErrorHandling(batch, requests);
      if (response) this.handleTranslationResponse(batch, response);
      this.activeRequests--;
    }
    async sendBatchRequestWithErrorHandling(batch, requests) {
      try {
        return await this.translateMany(requests);
      } catch (error) {
        for (const entry of batch) entry.reject(error);
        return;
      }
    }
    handleTranslationResponse(batch, response) {
      for (const entry of batch) {
        const { key } = entry;
        const published = this.getByHash(key);
        if (published != null) {
          entry.resolve(published);
          continue;
        }
        const result = response[key];
        if (result && result.success) {
          const translation = result.translation;
          this.cache[key] = translation;
          entry.resolve(translation);
        } else entry.reject(result?.error);
      }
    }
  };
  function owns(table, hash) {
    return Object.prototype.hasOwnProperty.call(table, hash);
  }
  function convertBatchToTranslateManyParams(batch) {
    return batch.reduce((acc, entry) => {
      acc[entry.key] = {
        source: entry.source,
        metadata: entry.metadata
      };
      return acc;
    }, {});
  }

  // node_modules/gt-i18n/dist/i18n-cache/utils/handleCacheError.mjs
  function handleCacheError(prefix, error, environment) {
    switch (environment) {
      case "development":
        throw error;
      default:
        logger.error(`${prefix}: ${error}`);
    }
  }
  function guard(handleError, fallback, fn) {
    try {
      return fn();
    } catch (error) {
      handleError(error);
      return fallback;
    }
  }
  async function guardAsync(handleError, fallback, fn) {
    try {
      return await fn();
    } catch (error) {
      handleError(error);
      return fallback;
    }
  }

  // node_modules/gt-i18n/dist/setup/localeChanges.mjs
  var localeChanges = createGlobalSingleton({
    namespace: "i18n",
    key: "localeChanges",
    notInitialized: () => "No locale change has been made"
  });
  function getLocaleChanges() {
    if (!localeChanges.isInitialized()) localeChanges.set({
      listeners: /* @__PURE__ */ new Set(),
      latest: 0,
      startedInSource: /* @__PURE__ */ new WeakSet()
    });
    return localeChanges.get();
  }
  function tellListeners(locale2) {
    const report2 = (error) => logger.error(createListenerError(locale2, error));
    for (const listener of Array.from(getLocaleChanges().listeners)) try {
      Promise.resolve(listener(locale2)).catch(report2);
    } catch (error) {
      report2(error);
    }
  }
  function markStartedInSource(conditionStore) {
    getLocaleChanges().startedInSource.add(conditionStore);
  }
  function onLocaleChange(listener) {
    const { listeners } = getLocaleChanges();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }
  function createListenerError(locale2, error) {
    return createGtI18nDiagnostic({
      severity: "Error",
      whatHappened: "A locale change listener threw an error",
      reassurance: `The change was made, and the locale is "${locale2}"`,
      details: formatDiagnosticErrorDetails(error)
    });
  }
  function tellOfLoadedLocale(locale2) {
    if (!isConditionStoreInitialized()) return;
    const conditionStore = getConditionStore();
    const { startedInSource } = getLocaleChanges();
    if (startedInSource.has(conditionStore) && conditionStore.getLocale() === locale2) {
      startedInSource.delete(conditionStore);
      tellListeners(locale2);
    }
  }

  // node_modules/gt-i18n/dist/i18n-cache/I18nCache.mjs
  var DEFAULT_TRANSLATION_TIMEOUT = 12e3;
  var I18nCache = class {
    /**
    * Creates an instance of I18nCache.
    * TODO: resolve gtConfig from just file path
    * @param params - The parameters for the I18nCache constructor
    * @param params.config - The configuration for the I18nCache
    */
    constructor(params) {
      this.lastLoaded = /* @__PURE__ */ new Map();
      this.environment = getRuntimeEnvironment();
      this.handleError = (error) => {
        handleCacheError("I18nCache", error, this.environment);
      };
      validateCacheParams(params);
      this.config = {
        modelProvider: params.modelProvider,
        cacheExpiryTime: params.cacheExpiryTime === void 0 ? DEFAULT_CACHE_EXPIRY_TIME : params.cacheExpiryTime,
        batchConfig: params.batchConfig,
        runtimeTranslation: params.runtimeTranslation
      };
      const loadTranslationsType = getLoadTranslationsType(params);
      this.remembersLoadedTables = loadTranslationsType === "custom" && this.config.cacheExpiryTime !== null;
      const loadTranslations2 = routeCreateTranslationLoader({
        loadTranslations: params.loadTranslations,
        type: loadTranslationsType,
        remoteTranslationLoaderParams: {
          cacheUrl: params.cacheUrl,
          projectId: params.projectId,
          _versionId: params._versionId,
          _branchId: params._branchId
        }
      });
      const i18nConfig = getI18nConfig();
      this.createTranslateMany = createTranslateManyFactory(() => createGTRuntime(i18nConfig), this.config.runtimeTranslation?.timeout ?? DEFAULT_TRANSLATION_TIMEOUT, {
        ...this.config.modelProvider && { modelProvider: this.config.modelProvider },
        ...this.config.runtimeTranslation?.metadata
      });
      this.translations = new ResourceCache({
        ttl: this.config.cacheExpiryTime,
        load: async (locale2) => this.createTranslationsCache(locale2, this.copyLoadedTable(locale2, await loadTranslations2(locale2))),
        onReplace: (replaced, loaded) => replaced.mergeLoaded(loaded),
        onLoad: (locale2) => {
          if (isI18nCacheInitialized() && Object.is(getI18nCache(), this)) tellOfLoadedLocale(locale2);
        }
      });
    }
    copyLoadedTable(locale2, loaded) {
      const last = this.lastLoaded.get(locale2);
      if (loaded && last?.table === loaded) return last.base;
      const base = copyJson(loaded ?? {});
      if (this.remembersLoadedTables && loaded && typeof loaded === "object") this.lastLoaded.set(locale2, {
        table: loaded,
        base
      });
      else this.lastLoaded.delete(locale2);
      return base;
    }
    createTranslationsCache(locale2, base) {
      return new TranslationsCache({
        base,
        translateMany: this.createTranslateMany(locale2),
        batchConfig: this.config.batchConfig,
        onMiss: (hash, translation) => this.onTranslationsCacheMiss?.({
          locale: locale2,
          hash,
          translation
        })
      });
    }
    /** The translation TTL in milliseconds: `null` never expires. */
    getCacheExpiryTime() {
      return this.config.cacheExpiryTime;
    }
    /**
    * Stays the same object while the locale's translations stay cached, and
    * changes when they are loaded again or replaced: `undefined` while none are.
    */
    getCachedTranslationsVersion(locale2) {
      return this.translations.get(locale2);
    }
    /** Replace a full locale snapshot and return a way to restore the displaced catalog. */
    replaceTranslations(locale2, translations) {
      const existing = this.translations.get(locale2);
      const base = copyJson(translations);
      const cache = existing ?? this.createTranslationsCache(locale2, base);
      const previous = existing?.replaceBase(base);
      const loaded = this.translations.peekLoaded(locale2) !== void 0;
      if (!existing) this.translations.set(locale2, cache);
      return () => {
        if (this.translations.get(locale2) !== cache) return;
        cache.replaceBase(previous ?? {});
        if (!existing && !cache.hasAdditions()) this.translations.delete(locale2);
        else if (!loaded) this.translations.set(locale2, cache);
      };
    }
    updateTranslations(translationsSnapshot) {
      for (const locale2 in translationsSnapshot) {
        const translations = translationsSnapshot[locale2];
        const txCache = this.translations.get(locale2);
        if (txCache) txCache.update(translations);
        else this.translations.set(locale2, this.createTranslationsCache(locale2, copyJson(translations)));
      }
    }
    /**
    * Loads in translations for a given locale
    * Edge case usage: access the translations object directly
    */
    async loadTranslations(locale2) {
      return guardAsync(this.handleError, {}, async () => {
        if (locale2 === getI18nConfig().getDefaultLocale()) return {};
        return (await this.translations.getOrLoad(locale2)).getInternalCache();
      });
    }
    /**
    * Loads a locale's translations into the cache, and rejects when the load
    * fails, whatever the environment: for a caller that must not change to a
    * locale it could not load. A failed load is not kept, so a later call
    * loads again. A locale that updateTranslations() put in the cache is
    * loaded too, since a provider's snapshot can hold part of a locale; the
    * loader's translations then replace the snapshot's, and the rest is kept.
    */
    async ensureTranslations(locale2) {
      if (locale2 === getI18nConfig().getDefaultLocale()) return;
      await this.translations.getLoaded(locale2);
    }
    /** Like ensureTranslations(), but returns the same load's snapshot even when the TTL is zero. */
    async loadTranslationsOrThrow(locale2) {
      if (locale2 === getI18nConfig().getDefaultLocale()) return {};
      return (await this.translations.getLoaded(locale2)).getInternalCache();
    }
    /**
    * A copy of a locale's translations, without loading: `{}` for the default
    * locale, and `undefined` unless the loader has loaded the locale and it has
    * not expired, since updateTranslations() can hold part of a locale.
    */
    getLoadedTranslations(locale2) {
      if (locale2 === getI18nConfig().getDefaultLocale()) return {};
      return this.translations.peekLoaded(locale2)?.getInternalCache();
    }
    /**
    * Just lookup a translation
    */
    lookupTranslation(locale2, content, options) {
      return guard(this.handleError, void 0, () => {
        if (locale2 === getI18nConfig().getDefaultLocale()) return content;
        return this.translations.get(locale2)?.get({
          content,
          options
        });
      });
    }
    /**
    * Look up a translation
    * If it's not found, use the fallback (runtime translate)
    */
    async lookupTranslationWithFallback(locale2, content, options) {
      return guardAsync(this.handleError, void 0, () => this.lookupTranslationWithFallbackResolved(locale2, content, options));
    }
    /**
    * Saves a current lookup translation function immune to expiry
    * Useful for operations involving lookup callbacks like useGT()
    * @param locale - The locale to get the lookup translation for
    * @returns A lookup translation function
    *
    * @important prefetchEntries must all be the same locale
    */
    async getLookupTranslation(locale2) {
      return guardAsync(this.handleError, () => void 0, async () => {
        const defaultLocale = getI18nConfig().getDefaultLocale();
        if (locale2 === defaultLocale) return (content) => content;
        const asyncBoundaryTxCache = await guardAsync(this.handleError, void 0, () => this.translations.getOrLoad(locale2));
        const prefetchEntries = async (prefetchEntries2 = []) => {
          if (isDevHotReloadEnabled()) {
            const resolvedPrefetchEntries = prefetchEntries2.filter(({ options }) => options.$locale == null || options.$locale === locale2);
            if (resolvedPrefetchEntries.length !== prefetchEntries2.length) logger.warn(`I18nCache: getLookupTranslation(): prefetchEntries must all be the same locale, ignoring all entries that are not for ${locale2}`);
            if (!asyncBoundaryTxCache) return;
            await Promise.allSettled(resolvedPrefetchEntries.filter((entry) => asyncBoundaryTxCache.get(entry) == null).map((entry) => asyncBoundaryTxCache.miss(entry)));
          }
        };
        const lookupTranslation2 = (content, lookupOptions = {}) => guard(this.handleError, void 0, () => {
          const translationLocale = lookupOptions.$locale ?? locale2;
          if (translationLocale === defaultLocale) return content;
          return (translationLocale === locale2 ? asyncBoundaryTxCache : this.translations.get(translationLocale))?.get({
            content,
            options: lookupOptions
          });
        });
        Object.assign(lookupTranslation2, { prefetchEntries });
        return lookupTranslation2;
      });
    }
    async lookupTranslationWithFallbackResolved(locale2, content, options) {
      if (locale2 === getI18nConfig().getDefaultLocale()) return content;
      const txCache = await this.translations.getOrLoad(locale2);
      let translation = txCache.get({
        content,
        options
      });
      if (translation == null) translation = await txCache.miss({
        content,
        options
      });
      return translation;
    }
  };
  function validateCacheParams(params) {
    if (params.runtimeUrl && params.runtimeUrl !== defaultRuntimeApiUrl) {
      if (!params.projectId) logger.warn("I18nCache: " + createDiagnosticMessage({
        whatHappened: "Runtime translation needs a projectId",
        fix: "Add projectId to the I18nCache config or disable runtime translation"
      }));
      if (!params.apiKey) logger.warn("I18nCache: " + createDiagnosticMessage({
        whatHappened: "Runtime translation needs an apiKey",
        fix: "Add credentials to the I18nCache config or disable runtime translation"
      }));
    }
  }

  // node_modules/gt-i18n/dist/condition-store/ConditionStore.mjs
  var ConditionStore = class {
    constructor({ locale: locale2 }) {
      this.getLocale = () => {
        return this.locale;
      };
      this.setLocale = (locale3) => {
        this.locale = locale3;
      };
      this.locale = locale2;
    }
  };

  // node_modules/gt-i18n/dist/utils/listenerKeys.mjs
  function getTranslateListenerKey(lookup) {
    const hash = "hash" in lookup ? lookup.hash : hashContent(lookup.content, lookup.options);
    return `${lookup.locale}:${hash}`;
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/utils/getFormatLocales.mjs
  function getFormatLocales(locale2) {
    const config = getI18nConfig();
    if (!config.requiresTranslation({ locale: locale2 })) return [config.getDefaultLocale()];
    return [locale2];
  }

  // node_modules/@generaltranslation/react-core/dist/i18n-cache/singleton-operations.mjs
  function getReactI18nCache() {
    return getI18nCache();
  }
  function setReactI18nCache(i18nCache) {
    setI18nCache(i18nCache);
  }

  // node_modules/@generaltranslation/react-core/dist/translations-snapshot/singleton-operations.mjs
  var translationsSnapshotSingleton = /* @__PURE__ */ createGlobalSingleton({
    namespace: "reactCore",
    key: "translationsSnapshot",
    notInitialized: () => createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Error",
      whatHappened: "Cannot access TranslationsSnapshot before it is initialized",
      fix: "Initialize GT before reading translations snapshot."
    })
  });
  function getGlobalTranslationsSnapshot() {
    return translationsSnapshotSingleton.get();
  }
  function isGlobalTranslationsSnapshotInitialized() {
    return translationsSnapshotSingleton.isInitialized();
  }

  // node_modules/@generaltranslation/react-core/dist/condition-store/singleton-operations.mjs
  var conditionStoreNotInitializedError = createDiagnosticMessage({
    source: "@generaltranslation/react-core",
    severity: "Error",
    whatHappened: "Cannot read GT runtime context before it has been initialized",
    why: "the internal ConditionStore is unavailable",
    fix: "Call initializeGT() during setup (gt-next runs this automatically) and add a <GTProvider> at the root of your component tree."
  });
  var { getConditionStore: getConditionStore2, setConditionStore: setConditionStore2, isConditionStoreInitialized: isConditionStoreInitialized2 } = createConditionStoreSingleton(conditionStoreNotInitializedError);

  // node_modules/@generaltranslation/web/dist/utils/cookieNames.mjs
  var defaultLocaleCookieName = "generaltranslation.locale";
  var defaultResetLocaleCookieName = "generaltranslation.locale-reset";

  // node_modules/@generaltranslation/web/dist/utils/getCookieValue.mjs
  function getCookieValue(cookieHeader, cookieName) {
    const prefix = `${cookieName}=`;
    const cookie = cookieHeader?.split(";").map((value2) => value2.trim()).find((value2) => value2.startsWith(prefix));
    if (!cookie) return void 0;
    const value = cookie.slice(prefix.length);
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  // node_modules/@generaltranslation/react-core/dist/setup/i18nConfig.mjs
  var defaultRenderStrategy = "server-render";
  var reactI18nConfigBrand = /* @__PURE__ */ Symbol.for("generaltranslation.react-core.ReactI18nConfig");
  var ReactI18nConfig = class extends I18nConfig {
    constructor(params, renderStrategy = defaultRenderStrategy) {
      super(params);
      __publicField(this, "renderStrategy");
      __publicField(this, "localeCookieName");
      validateRenderStrategy(renderStrategy);
      Object.defineProperty(this, reactI18nConfigBrand, { value: true });
      this.renderStrategy = renderStrategy;
      this.localeCookieName = params.localeCookieName ?? defaultLocaleCookieName;
    }
    getRenderStrategy() {
      return this.renderStrategy;
    }
    getLocaleCookieName() {
      return this.localeCookieName;
    }
    /**
    * Opt-in (`_tagIds`): whether `<T>` output should carry its translation hash as
    * a `data-_gt-hash` attribute for tooling. Requires the literal `true`.
    */
    isIdTaggingEnabled() {
      return this.runtimeConfig._tagIds === true;
    }
  };
  function getI18nConfig2() {
    const i18nConfig = getI18nConfig();
    if (isReactI18nConfig(i18nConfig)) return i18nConfig;
    throw new Error(createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Error",
      whatHappened: "Cannot read ReactI18nConfig after base I18nConfig setup.",
      why: "the internal I18nConfig singleton was initialized without react-core render strategy support",
      fix: "Initialize GT through gt-react or @generaltranslation/react-core/pure."
    }));
  }
  function setI18nConfig2(nextI18nConfig) {
    setI18nConfig(nextI18nConfig);
  }
  function initializeI18nConfig2(params, renderStrategy = defaultRenderStrategy) {
    const nextI18nConfig = new ReactI18nConfig(params, renderStrategy);
    setI18nConfig2(nextI18nConfig);
    return nextI18nConfig;
  }
  function validateRenderStrategy(renderStrategy) {
    if (renderStrategy === "SPA" || renderStrategy === "server-render") return;
    throw new Error(createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Error",
      whatHappened: "Invalid React render strategy.",
      why: `the render strategy must be "SPA" or "server-render", but received "${String(renderStrategy)}"`,
      fix: "Initialize GT through gt-react or pass a valid render strategy."
    }));
  }
  function isReactI18nConfig(i18nConfig) {
    const maybeReactI18nConfig = i18nConfig;
    return maybeReactI18nConfig[reactI18nConfigBrand] === true && typeof maybeReactI18nConfig.getRenderStrategy === "function" && typeof maybeReactI18nConfig.getLocaleCookieName === "function";
  }

  // node_modules/@generaltranslation/react-core/dist/i18n-store/utils/translations.mjs
  function lookupTranslation(translationsSnapshot, lookup) {
    const localeTranslations = translationsSnapshot?.[lookup.locale];
    if (!localeTranslations) return void 0;
    return localeTranslations[lookup.options.$_hash ?? hashContent(lookup.content, lookup.options)];
  }
  var hasEntries = /* @__PURE__ */ new WeakSet();
  function holdsEntries(translationsSnapshot, locale2) {
    const translations = translationsSnapshot[locale2];
    if (!translations) return false;
    if (hasEntries.has(translations)) return true;
    if (Object.keys(translations).length === 0) return false;
    hasEntries.add(translations);
    return true;
  }
  function lookupUnderProvider(locale2, translationsSnapshot, lookupTranslation2) {
    return translationsSnapshot === null || locale2 === getI18nConfig().getDefaultLocale() && !holdsEntries(translationsSnapshot, locale2) ? lookupSource : lookupTranslation2;
  }

  // node_modules/@generaltranslation/react-core/dist/functions/translation/getters.mjs
  var createNoConditionStoreError = (name) => createDiagnosticMessage({
    source: "@generaltranslation/react-core",
    severity: "Error",
    whatHappened: `${name}() has no locale to read`,
    why: "no condition store is set up: initializeGT() creates one in the browser and in a native app, and a request has one on a server",
    fix: `Call initializeGT() first. Where a server gives the provider its locale, only components know it: use ${name === "getGT" ? "useGT()" : "useMessages()"} in a component, and pass what it returns to code outside components`
  });
  async function loadParams(name) {
    if (!isConditionStoreInitialized2()) throw new Error(createNoConditionStoreError(name));
    const locale2 = getConditionStore2().getLocale();
    if (false) {
      const getLocale2 = () => locale2;
      if (locale2 === getI18nConfig2().getDefaultLocale()) return {
        getLocale: getLocale2,
        lookupTranslation: lookupSource
      };
      await loadGlobalTranslationsSnapshot(locale2);
      return {
        getLocale: getLocale2,
        lookupTranslation: lookupGlobalSnapshotTranslation
      };
    }
    return loadCreateGTParams({ locale: locale2 });
  }
  async function getGT2() {
    return createGT(await loadParams("getGT"));
  }
  async function getMessages() {
    return createMessages(await loadParams("getMessages"));
  }

  // scripts/react-jsx-runtime-global.js
  var React = window.React;
  var Fragment = React.Fragment;
  function jsx(type, props, key) {
    return React.createElement(type, key === void 0 ? props : { ...props, key });
  }
  var jsxs = jsx;

  // node_modules/@generaltranslation/react-core/dist/utils/rendering/createRenderVariable.mjs
  function createRenderVariable({ Currency: GtExternalCurrency, GtInternalCurrency: GtInternalCurrency2, DateTime: GtExternalDateTime, GtInternalDateTime: GtInternalDateTime2, Num: GtExternalNum, GtInternalNum: GtInternalNum2, RelativeTime: GtExternalRelativeTime, GtInternalRelativeTime, Var: GtExternalVar, GtInternalVar: GtInternalVar2 }) {
    return function renderVariable2({ variableType, variableValue, variableOptions, locales, injectionType }) {
      const [locale2] = locales;
      const internalProps = { _locale: locale2 };
      if (variableType === "n" || variableType === "#") {
        const Num2 = injectionType === "automatic" ? GtExternalNum : GtInternalNum2;
        const numOptions = variableOptions;
        return /* @__PURE__ */ jsx(Num2, {
          ...internalProps,
          options: numOptions,
          children: variableValue
        });
      }
      if (variableType === "d") return /* @__PURE__ */ jsx(injectionType === "automatic" ? GtExternalDateTime : GtInternalDateTime2, {
        ...internalProps,
        options: variableOptions,
        children: variableValue
      });
      if (variableType === "c") {
        const Currency2 = injectionType === "automatic" ? GtExternalCurrency : GtInternalCurrency2;
        const currencyOptions = variableOptions;
        return /* @__PURE__ */ jsx(Currency2, {
          ...internalProps,
          currency: currencyOptions?.currency,
          options: currencyOptions,
          children: variableValue
        });
      }
      if (variableType === "rt") {
        const RelativeTime2 = injectionType === "automatic" ? GtExternalRelativeTime : GtInternalRelativeTime;
        const relativeTimeOptions = variableOptions;
        if (typeof variableValue === "number" && relativeTimeOptions?.unit) return /* @__PURE__ */ jsx(RelativeTime2, {
          ...internalProps,
          value: variableValue,
          unit: relativeTimeOptions.unit,
          baseDate: relativeTimeOptions.baseDate,
          options: relativeTimeOptions
        });
        const dateValue = variableValue instanceof Date ? variableValue : typeof variableValue === "string" || typeof variableValue === "number" ? new Date(variableValue) : void 0;
        return /* @__PURE__ */ jsx(RelativeTime2, {
          ...internalProps,
          baseDate: relativeTimeOptions?.baseDate,
          options: relativeTimeOptions,
          children: dateValue && !isNaN(dateValue.getTime()) ? dateValue : void 0
        });
      }
      const renderedValue = variableValue;
      return /* @__PURE__ */ jsx(injectionType === "automatic" ? GtInternalVar2 : GtExternalVar, {
        ...internalProps,
        children: renderedValue
      });
    };
  }

  // scripts/react-global.js
  var React2 = window.React;
  var react_global_default = React2;
  var {
    Children,
    Component,
    Fragment: Fragment2,
    Profiler,
    PureComponent,
    StrictMode,
    Suspense,
    cloneElement,
    createContext,
    createElement,
    createFactory,
    createRef,
    forwardRef,
    isValidElement,
    lazy,
    memo,
    startTransition,
    useCallback,
    useContext,
    useDebugValue,
    useDeferredValue,
    useEffect,
    useId,
    useImperativeHandle,
    useInsertionEffect,
    useLayoutEffect,
    useMemo,
    useReducer,
    useRef,
    useState,
    useSyncExternalStore,
    useTransition,
    version
  } = React2;

  // node_modules/@generaltranslation/react-core/dist/utils/variables/_getVariableProps.mjs
  function isVariableElementProps(props) {
    return typeof props === "object" && !!props && "data-_gt" in props && typeof props["data-_gt"] === "object" && !!props["data-_gt"] && "transformation" in props["data-_gt"] && props["data-_gt"].transformation === "variable";
  }
  function getVariableProps(props) {
    return {
      variableId: props["data-_gt"].id,
      variableType: props["data-_gt"].variableType,
      injectionType: props["data-_gt"].injectionType,
      variableValue: (() => {
        if (typeof props.value !== "undefined") return props.value;
        if (typeof props["data-_gt-unformatted-value"] !== "undefined") return props["data-_gt-unformatted-value"];
        if (typeof props.children !== "undefined") return props.children;
        if (typeof props._count !== "undefined") return props._count;
      })(),
      variableOptions: (() => {
        const variableOptions = {
          ...typeof props.unit !== "undefined" && { unit: props.unit },
          ...typeof props.baseDate !== "undefined" && { baseDate: props.baseDate },
          ...typeof props.options !== "undefined" && props.options,
          ...typeof props.currency !== "undefined" && { currency: props.currency }
        };
        if (Object.keys(variableOptions).length) return variableOptions;
        if (typeof props["data-_gt-variable-options"] === "string") return JSON.parse(props["data-_gt-variable-options"]);
        return props["data-_gt-variable-options"] || void 0;
      })()
    };
  }

  // node_modules/@generaltranslation/react-core/dist/utils/rendering/getGTTag.mjs
  function getGTTag(child) {
    return child.props["data-_gt"] ?? null;
  }

  // node_modules/@generaltranslation/react-core/dist/utils/plurals/getPluralBranch.mjs
  function pick(branches, key) {
    return Object.hasOwn(branches, key) ? branches[key] : void 0;
  }
  var isCount = (n2) => typeof n2 === "number" || typeof n2 === "bigint";
  function selectPluralKey(n2, locales, branches, ordinal2) {
    if (!isCount(n2)) return "other";
    const keys = Object.keys(branches).filter((key) => branches[key] !== void 0);
    return getI18nConfig().getPluralForm(n2, keys, {
      locales,
      type: ordinal2 ? "ordinal" : "cardinal"
    });
  }
  function selectBranchKey(value, branches) {
    return value != null && pick(branches, String(value)) !== void 0 ? String(value) : "other";
  }
  function pickOrOther(branches, key) {
    const selected = pick(branches, key);
    return selected !== void 0 ? selected : pick(branches, "other");
  }
  function getPluralBranch(n2, locales, branches, ordinal2, key = selectPluralKey(n2, locales, branches, ordinal2)) {
    const selected = pickOrOther(branches, key);
    const component = ordinal2 ? "<Ordinal>" : "<Plural>";
    if (!isCount(n2)) report({
      whatHappened: `${component} needs a number or a bigint for n`,
      fix: "Convert the value before passing it, like n={Number(count)}",
      rendered: selected === void 0 ? "Nothing was rendered" : "The children were rendered",
      details: `n: ${String(n2)} (${typeof n2})`
    });
    else if (selected === void 0) report({
      whatHappened: `${component} has no branch for n`,
      fix: "Give it children to render as the fallback",
      rendered: "Nothing was rendered",
      details: `n: ${n2}`
    });
    return selected;
  }
  function getBranch(value, branches, key = selectBranchKey(value, branches)) {
    const selected = pickOrOther(branches, key);
    if (selected === void 0) report({
      whatHappened: "<Select> has no branch for its value",
      fix: "Give it children to render as the fallback",
      rendered: "Nothing was rendered",
      details: `value: ${String(value)}`
    });
    return selected;
  }
  function reportMissingCount() {
    report({
      whatHappened: "<N> has no count to show",
      fix: "Put it in the children or a branch of a <Plural> whose n is a number. A <Plural> cannot see an <N> that another component renders",
      rendered: "Nothing was rendered"
    });
  }
  function report({ whatHappened, fix, rendered, details }) {
    const development = getRuntimeEnvironment() === "development";
    const diagnostic = createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Error",
      whatHappened,
      fix,
      reassurance: development ? void 0 : rendered,
      details
    });
    if (development) throw new Error(diagnostic);
    console.error(diagnostic);
  }

  // node_modules/@generaltranslation/react-core/dist/utils/rendering/renderDefaultChildren.shared.mjs
  function createRenderDefaultChildren({ renderVariable: renderVariable2 }) {
    return function renderDefaultChildren2({ children, defaultLocale }) {
      const handleSingleChildElement3 = (child) => {
        const generaltranslation = getGTTag(child);
        if (isVariableElementProps(child.props)) {
          const { variableType, variableValue, variableOptions, injectionType } = getVariableProps(child.props);
          return renderVariable2({
            variableType,
            variableValue,
            variableOptions,
            locales: [defaultLocale],
            injectionType
          });
        }
        if (generaltranslation?.transformation === "plural" || generaltranslation?.transformation === "ordinal") return handleChildren2(getPluralBranch(child.props.n, [defaultLocale], generaltranslation.branches || {}, generaltranslation.transformation === "ordinal"));
        if (generaltranslation?.transformation === "select") return handleChildren2(getBranch(child.props.value, generaltranslation.branches || {}));
        if (generaltranslation?.transformation === "fragment") return react_global_default.createElement(react_global_default.Fragment, {
          key: child.props.key,
          children: handleChildren2(child.props.children)
        });
        if (child.props.children) return react_global_default.cloneElement(child, {
          ...child.props,
          "data-_gt": void 0,
          children: handleChildren2(child.props.children)
        });
        return react_global_default.cloneElement(child, {
          ...child.props,
          "data-_gt": void 0
        });
      };
      const handleSingleChild3 = (child) => {
        if (react_global_default.isValidElement(child)) return handleSingleChildElement3(child);
        return child;
      };
      const handleChildren2 = (children2) => {
        return Array.isArray(children2) ? react_global_default.Children.map(children2, handleSingleChild3) : handleSingleChild3(children2);
      };
      return handleChildren2(children);
    };
  }

  // node_modules/@generaltranslation/react-core/dist/utils/rendering/renderTranslatedChildren.shared.mjs
  init_dist2();
  var isCountVariable = (child) => isVariable(child) && child.v === "#";
  function createRenderTranslatedChildren({ renderVariable: renderVariable2 }) {
    const renderDefaultChildren2 = createRenderDefaultChildren({ renderVariable: renderVariable2 });
    function renderTranslatedElement({ sourceElement, targetElement, locales, count }) {
      const { props: sourceProps } = sourceElement;
      const sourceGT = sourceProps["data-_gt"];
      const unprocessedTargetGT = targetElement.d;
      const translatedProps = {};
      if (unprocessedTargetGT) Object.entries(HTML_CONTENT_PROPS).forEach(([minifiedName, fullName]) => {
        if (unprocessedTargetGT[minifiedName]) translatedProps[fullName] = unprocessedTargetGT[minifiedName];
      });
      if (sourceGT?.transformation === "plural" || sourceGT?.transformation === "ordinal") {
        const n2 = sourceElement.props.n;
        const ordinal2 = sourceGT.transformation === "ordinal";
        const targetBranches = targetElement.d?.b || {};
        const key = selectPluralKey(n2, locales, targetBranches, ordinal2);
        const target = targetBranches[key];
        return renderTranslatedChildren2({
          source: getPluralBranch(n2, locales, sourceGT.branches || {}, ordinal2, target === void 0 ? void 0 : key),
          target,
          locales,
          count: isCount(n2) ? n2 : void 0
        });
      }
      if (sourceGT?.transformation === "select") {
        const { value } = sourceProps;
        const targetBranches = targetElement.d?.b || {};
        const key = selectBranchKey(value, targetBranches);
        const target = targetBranches[key];
        return renderTranslatedChildren2({
          source: getBranch(value, sourceGT.branches || {}, target === void 0 ? void 0 : key),
          target,
          locales,
          count
        });
      }
      if (sourceGT?.transformation === "fragment" && targetElement.c) return react_global_default.createElement(react_global_default.Fragment, {
        key: sourceElement.props.key,
        children: renderTranslatedChildren2({
          source: sourceProps.children,
          target: targetElement.c,
          locales,
          count
        })
      });
      if (sourceProps.children && targetElement.c) return react_global_default.cloneElement(sourceElement, {
        ...sourceProps,
        ...translatedProps,
        "data-_gt": void 0,
        children: renderTranslatedChildren2({
          source: sourceProps.children,
          target: targetElement.c,
          locales,
          count
        })
      });
      return renderDefaultChildren2({
        children: sourceElement,
        defaultLocale: locales[0]
      });
    }
    function renderTranslatedChildren2({ source, target, locales, count }) {
      const renderCount = (value) => renderVariable2({
        variableType: "n",
        variableValue: value,
        variableOptions: {},
        locales,
        injectionType: "manual"
      });
      if ((target === null || typeof target === "undefined") && source) return renderDefaultChildren2({
        children: source,
        defaultLocale: locales[0]
      });
      if (typeof target === "string") return target;
      if (isCountVariable(target) && count !== void 0) return renderCount(count);
      if (Array.isArray(target) && !Array.isArray(source) && source) source = [source];
      if (Array.isArray(source) && Array.isArray(target)) {
        const valuesById = {};
        const variablesOptions = {};
        const variableInjectionTypes = {};
        const sourceElements = source.filter((sourceChild) => {
          if (react_global_default.isValidElement(sourceChild)) {
            if (isVariableElementProps(sourceChild.props)) {
              const { variableId, variableValue, variableOptions, injectionType } = getVariableProps(sourceChild.props);
              valuesById[variableId] = variableValue;
              variablesOptions[variableId] = variableOptions;
              variableInjectionTypes[variableId] = injectionType;
            } else return true;
          }
          return false;
        });
        const findMatchingSourceElement = (targetElement) => {
          return sourceElements.find((sourceChild) => {
            const generaltranslation = getGTTag(sourceChild);
            if (typeof generaltranslation?.id !== "undefined") return generaltranslation.id === targetElement.i;
            return false;
          }) || sourceElements.shift();
        };
        return target.map((targetChild, index) => {
          if (typeof targetChild === "string") return /* @__PURE__ */ jsx(react_global_default.Fragment, { children: targetChild }, `string_${index}`);
          if (isCountVariable(targetChild) && count !== void 0) return /* @__PURE__ */ jsx(react_global_default.Fragment, { children: renderCount(count) }, `var_${index}`);
          if (isVariable(targetChild)) return /* @__PURE__ */ jsx(react_global_default.Fragment, { children: renderVariable2({
            variableType: targetChild.v,
            variableValue: valuesById[targetChild.i],
            variableOptions: variablesOptions[targetChild.i],
            locales,
            injectionType: variableInjectionTypes[targetChild.i] || "manual"
          }) }, `var_${index}`);
          const matchingSourceElement = findMatchingSourceElement(targetChild);
          if (!matchingSourceElement) return null;
          return /* @__PURE__ */ jsx(react_global_default.Fragment, { children: renderTranslatedElement({
            sourceElement: matchingSourceElement,
            targetElement: targetChild,
            locales,
            count
          }) }, `element_${index}`);
        });
      }
      if (target && typeof target === "object" && !Array.isArray(target)) {
        const targetType = isVariable(target) ? "variable" : "element";
        if (react_global_default.isValidElement(source)) {
          if (targetType === "element") return renderTranslatedElement({
            sourceElement: source,
            targetElement: target,
            locales,
            count
          });
          if (isVariableElementProps(source.props)) {
            const { variableValue, variableOptions, variableType, injectionType } = getVariableProps(source.props);
            return renderVariable2({
              variableType,
              variableValue,
              variableOptions,
              locales,
              injectionType
            });
          }
        }
      }
      return renderDefaultChildren2({
        children: source,
        defaultLocale: locales[0]
      });
    }
    return renderTranslatedChildren2;
  }

  // node_modules/@generaltranslation/react-core/dist/utils/translation/resolveTagHash.mjs
  function idTaggingEnabled() {
    const config = getI18nConfig();
    return typeof config.isIdTaggingEnabled === "function" && config.isIdTaggingEnabled();
  }
  function resolveTagHash(...args) {
    if (!idTaggingEnabled()) return;
    const hash = hashContent(...args);
    args[1].$_hash = hash;
    return hash;
  }

  // node_modules/@generaltranslation/react-core/dist/utils/rendering/renderPreparedT.shared.mjs
  var TAG_STYLE = { display: "contents" };
  var IS_REACT_NATIVE = globalThis.navigator?.product === "ReactNative";
  function rendersNothing(node) {
    if (node == null || typeof node === "boolean" || node === "") return true;
    if (Array.isArray(node)) return !node.some((n2) => !rendersNothing(n2));
    if (isValidElement(node) && node.type === Fragment2) {
      const children = node.props.children;
      return children == null || rendersNothing(children);
    }
    return false;
  }
  function applyIdTag(rendered, hash) {
    if (IS_REACT_NATIVE || !idTaggingEnabled()) return rendered;
    if (isValidElement(rendered) && typeof rendered.type === "string") return cloneElement(rendered, { "data-_gt-hash": hash });
    if (rendersNothing(rendered)) return rendered;
    return createElement("span", {
      "data-_gt-hash": hash,
      style: TAG_STYLE
    }, rendered);
  }
  function createRenderPreparedT({ renderDefaultChildren: renderDefaultChildren2, renderTranslatedChildren: renderTranslatedChildren2 }) {
    function renderPreparedT2({ taggedSourceChildren, targetJsxChildren, locale: locale2, defaultLocale, shouldTranslate, hash }) {
      const rendered = !shouldTranslate || targetJsxChildren == null ? renderSource({
        taggedSourceChildren,
        defaultLocale
      }) : renderTarget({
        taggedSourceChildren,
        targetJsxChildren,
        locales: [locale2]
      });
      return hash ? applyIdTag(rendered, hash) : rendered;
    }
    function renderSource({ taggedSourceChildren, defaultLocale }) {
      return renderDefaultChildren2({
        children: taggedSourceChildren,
        defaultLocale
      });
    }
    function renderTarget({ taggedSourceChildren, targetJsxChildren, locales }) {
      return renderTranslatedChildren2({
        source: taggedSourceChildren,
        target: targetJsxChildren,
        locales
      });
    }
    return renderPreparedT2;
  }

  // node_modules/@generaltranslation/react-core/dist/utils/rendering/createRenderPipeline.mjs
  function createRenderPipeline(components) {
    const renderVariable2 = createRenderVariable(components);
    const renderDefaultChildren2 = createRenderDefaultChildren({ renderVariable: renderVariable2 });
    const renderTranslatedChildren2 = createRenderTranslatedChildren({ renderVariable: renderVariable2 });
    return {
      renderVariable: renderVariable2,
      renderDefaultChildren: renderDefaultChildren2,
      renderTranslatedChildren: renderTranslatedChildren2,
      renderPreparedT: createRenderPreparedT({
        renderDefaultChildren: renderDefaultChildren2,
        renderTranslatedChildren: renderTranslatedChildren2
      })
    };
  }

  // node_modules/@generaltranslation/react-core/dist/i18n-cache/ReactI18nCache.mjs
  var ReactI18nCache = class extends I18nCache {
  };

  // node_modules/@generaltranslation/react-core/dist/i18n-cache/initializeReactI18nCache.mjs
  function initializeReactI18nCache(params) {
    setReactI18nCache(new ReactI18nCache(params));
  }

  // node_modules/@generaltranslation/react-core/dist/setup/initializeGTSRA.mjs
  function internalInitializeGTSRA(config) {
    initializeI18nConfig2(config, "server-render");
    initializeReactI18nCache(config);
  }

  // node_modules/@generaltranslation/react-core/dist/i18n-store/utils/subscriptions.mjs
  var subscribeToNothing = () => () => void 0;
  function subscribeToSet(listenerSet, listener) {
    listenerSet.add(listener);
    return () => {
      listenerSet.delete(listener);
    };
  }

  // node_modules/@generaltranslation/react-core/dist/i18n-store/utils/runtimeTranslationErrors.mjs
  var MAX_LOGGED_RUNTIME_TRANSLATION_ERRORS = 100;
  function getRuntimeTranslationErrorDedupeKey(error) {
    if (error instanceof Error) return `${error.name}|${error.message}`;
    if (error !== null && typeof error === "object") try {
      return `object|${JSON.stringify(error)}`;
    } catch {
      return `object|${String(error)}`;
    }
    return `${typeof error}|${String(error)}`;
  }
  function createRuntimeTranslationErrorLogger() {
    const loggedRuntimeTranslationErrors = /* @__PURE__ */ new Set();
    return (error) => {
      const details = formatDiagnosticErrorDetails(error);
      const dedupeKey = getRuntimeTranslationErrorDedupeKey(error);
      if (loggedRuntimeTranslationErrors.has(dedupeKey)) return;
      loggedRuntimeTranslationErrors.add(dedupeKey);
      if (loggedRuntimeTranslationErrors.size > MAX_LOGGED_RUNTIME_TRANSLATION_ERRORS) {
        const oldest = loggedRuntimeTranslationErrors.values().next().value;
        if (oldest !== void 0) loggedRuntimeTranslationErrors.delete(oldest);
      }
      console.error(createDiagnosticMessage({
        source: "@generaltranslation/react-core",
        severity: "Error",
        whatHappened: "A runtime translation request failed.",
        wayOut: "Rendering falls back to untranslated content.",
        details
      }));
    };
  }

  // node_modules/@generaltranslation/react-core/dist/i18n-store/I18nStore.mjs
  var I18nStore = class {
    /**
    * I18nCache must be already initialized
    */
    constructor() {
      __publicField(this, "translateListeners", /* @__PURE__ */ new Set());
      __publicField(this, "logRuntimeTranslationError", createRuntimeTranslationErrorLogger());
      __publicField(this, "updateTranslations", (translations) => {
        getReactI18nCache().updateTranslations(translations);
      });
      __publicField(this, "translate", async (lookup) => {
        return getReactI18nCache().lookupTranslationWithFallback(lookup.locale, lookup.content, lookup.options).then(() => {
          this.emitTranslateEvent(lookup);
        }).catch((error) => this.logRuntimeTranslationError(error));
      });
      __publicField(this, "subscribeToTranslate", (lookup, listener) => {
        const lookupKey = getTranslateListenerKey(lookup);
        const wrappedListener = (lookup2) => {
          if (getTranslateListenerKey(lookup2) === lookupKey) listener();
        };
        return subscribeToSet(this.translateListeners, wrappedListener);
      });
      __publicField(this, "subscribeToTranslationEvents", (listener) => {
        return subscribeToSet(this.translateListeners, listener);
      });
      __publicField(this, "getTranslateSnapshot", (lookup, translationsSnapshot = {}) => {
        return lookupTranslation(translationsSnapshot, lookup) ?? getReactI18nCache().lookupTranslation(lookup.locale, lookup.content, lookup.options);
      });
    }
    emitTranslateEvent(event) {
      this.translateListeners.forEach((listener) => listener(event));
    }
  };
  var LoadedI18nStore = class extends I18nStore {
    constructor() {
      super(...arguments);
      __publicField(this, "updateTranslations", () => void 0);
    }
  };

  // node_modules/@generaltranslation/react-core/dist/i18n-store/singleton-operations.mjs
  var i18nStoreSingleton = /* @__PURE__ */ createGlobalSingleton({
    namespace: "reactCore",
    key: "i18nStore",
    notInitialized: () => createI18nStoreNotInitializedError()
  });
  function getI18nStore() {
    return i18nStoreSingleton.get();
  }
  function createI18nStoreNotInitializedError() {
    const renderStrategy = getI18nConfig2().getRenderStrategy();
    const errorMessage = createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Error",
      whatHappened: "Cannot access I18nStore before it is initialized.",
      fix: renderStrategy === "SPA" ? "Initialize GT before reading GT runtime context." : "Add a <GTProvider> at the root of your component tree."
    });
    return new Error(errorMessage);
  }

  // node_modules/@generaltranslation/react-core/dist/setup/initializeBrowserI18n.mjs
  function initializeBrowserI18n(config) {
    if (false) {
      initializeI18nConfig2(config, "server-render");
      setTranslationsSnapshotLoader(config);
    } else internalInitializeGTSRA(config);
  }

  // node_modules/@generaltranslation/react-core/dist/context/context.mjs
  var gtContextSingleton = createGlobalSingleton({
    namespace: "reactCore",
    key: "gtContext",
    notInitialized: () => createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Error",
      whatHappened: "Cannot read GTContext before it has been initialized",
      why: "the internal GTContext singleton is unavailable",
      fix: "Add a <GTProvider> at the root of your component tree."
    })
  });
  function getGTContext() {
    if (!gtContextSingleton.isInitialized()) gtContextSingleton.set(createContext(void 0));
    return gtContextSingleton.get();
  }
  function useGTContext() {
    const context = useContext(getGTContext());
    if (context || getI18nConfig2().getRenderStrategy() === "SPA") return context;
    throw new Error(createMissingGTProviderError());
  }
  function createMissingGTProviderError() {
    return createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Error",
      whatHappened: "GT runtime context could not be read",
      why: "GTContext was accessed outside of a <GTProvider>",
      fix: "Add a <GTProvider> at the root of your component tree."
    });
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/condition-store.mjs
  function useLocale() {
    const context = useGTContext();
    return context ? context.locale : getConditionStore2().getLocale();
  }

  // node_modules/@generaltranslation/react-core/dist/utils/marker.mjs
  function getMarker(type) {
    try {
      return typeof type === "function" ? type._gtt : void 0;
    } catch {
      return;
    }
  }

  // node_modules/@generaltranslation/react-core/dist/utils/plurals/fillCount.mjs
  function fillCount(branch, n2) {
    const fill = (node) => {
      if (Array.isArray(node)) {
        const filled2 = node.map(fill);
        return filled2.every((child, index) => Object.is(child, node[index])) ? node : Children.toArray(filled2);
      }
      if (!isValidElement(node)) return node;
      const marker = getMarker(node.type);
      if (marker?.kind === "variable" && marker.variableType === "#") return cloneElement(node, { _count: n2 });
      if (marker?.kind === "plural" || marker?.kind === "ordinal") return node;
      const filled = (marker?.kind === "select" ? Object.keys(node.props) : ["children"]).map((name) => [name, fill(node.props[name])]).filter(([name, value]) => !Object.is(value, node.props[name]));
      return filled.length ? cloneElement(node, Object.fromEntries(filled)) : node;
    };
    return fill(branch);
  }

  // node_modules/@generaltranslation/react-core/dist/components/branches/Plural.shared.mjs
  function renderPlural({ _locale, n: n2, children, ...props }, ordinal2) {
    const locales = getFormatLocales(_locale);
    const branches = Object.fromEntries([...Object.entries(props).filter(([prop]) => isAcceptedPluralForm(prop)).map(([prop, branch2]) => [getPluralBranchKey(prop), branch2]), ["other", children]]);
    const branch = getPluralBranch(n2, locales, branches, ordinal2);
    return isCount(n2) ? fillCount(branch, n2) : branch;
  }

  // node_modules/@generaltranslation/react-core/dist/components/branches/Plural.mjs
  function GtInternalPlural(props) {
    return renderPlural({
      ...props,
      _locale: useLocale()
    });
  }
  function Plural(props) {
    return /* @__PURE__ */ jsx(GtInternalPlural, { ...props });
  }
  Plural._gtt = { kind: "plural" };
  GtInternalPlural._gtt = {
    kind: "plural",
    automatic: true
  };

  // node_modules/@generaltranslation/react-core/dist/components/variables/Currency.shared.mjs
  function computeCurrency({ _locale, children, currency, options = {} }) {
    const locales = getFormatLocales(_locale);
    const i18nConfig = getI18nConfig();
    if (children == null) return null;
    return i18nConfig.formatCurrency(children, currency, {
      locales,
      ...options
    });
  }

  // node_modules/@generaltranslation/react-core/dist/components/variables/Currency.rsc.mjs
  function RscGtInternalCurrency(props) {
    return computeCurrency(props);
  }
  function RscCurrency(props) {
    return /* @__PURE__ */ jsx(RscGtInternalCurrency, { ...props });
  }
  RscCurrency._gtt = {
    kind: "variable",
    variableType: "c"
  };
  RscGtInternalCurrency._gtt = {
    kind: "variable",
    variableType: "c",
    automatic: true
  };

  // node_modules/@generaltranslation/react-core/dist/components/variables/DateTime.shared.mjs
  function computeDateTime({ _locale, children, options }) {
    const locales = getFormatLocales(_locale);
    const i18nConfig = getI18nConfig();
    if (children == null) return null;
    return i18nConfig.formatDateTime(children, {
      locales,
      ...withDefaultDateStyle(options)
    });
  }

  // node_modules/@generaltranslation/react-core/dist/components/variables/DateTime.rsc.mjs
  function RscGtInternalDateTime(props) {
    return computeDateTime(props);
  }
  function RscDateTime(props) {
    return /* @__PURE__ */ jsx(RscGtInternalDateTime, { ...props });
  }
  RscDateTime._gtt = {
    kind: "variable",
    variableType: "d"
  };
  RscGtInternalDateTime._gtt = {
    kind: "variable",
    variableType: "d",
    automatic: true
  };

  // node_modules/@generaltranslation/react-core/dist/components/variables/Num.shared.mjs
  function computeNum({ _locale, children, options = {} }) {
    const locales = getFormatLocales(_locale);
    const i18nConfig = getI18nConfig();
    if (children == null) return null;
    return i18nConfig.formatNum(children, {
      locales,
      ...options
    });
  }

  // node_modules/@generaltranslation/react-core/dist/components/variables/Num.rsc.mjs
  function RscGtInternalNum(props) {
    return computeNum(props);
  }
  function RscNum(props) {
    return /* @__PURE__ */ jsx(RscGtInternalNum, { ...props });
  }
  RscNum._gtt = {
    kind: "variable",
    variableType: "n"
  };
  RscGtInternalNum._gtt = {
    kind: "variable",
    variableType: "n",
    automatic: true
  };

  // node_modules/@generaltranslation/react-core/dist/components/variables/RelativeTime.shared.mjs
  function computeRelativeTime({ _locale, children, value, unit, baseDate, options = {} }) {
    const locales = getFormatLocales(_locale);
    const i18nConfig = getI18nConfig();
    if (value !== void 0 && !unit) console.warn("<RelativeTime>: `value` was provided without `unit`. The `value` prop will be ignored.");
    if (value !== void 0 && unit) return i18nConfig.formatRelativeTime(value, unit, {
      locales,
      numeric: options.numeric,
      style: options.style,
      localeMatcher: options.localeMatcher
    });
    if (children != null) return i18nConfig.formatRelativeTimeFromDate(children, {
      locales,
      baseDate,
      numeric: options.numeric,
      style: options.style,
      localeMatcher: options.localeMatcher
    });
    return null;
  }

  // node_modules/@generaltranslation/react-core/dist/components/variables/RelativeTime.rsc.mjs
  function RscGtInternalRelativeTime(props) {
    return computeRelativeTime(props);
  }
  function RscRelativeTime(props) {
    return /* @__PURE__ */ jsx(RscGtInternalRelativeTime, { ...props });
  }
  RscRelativeTime._gtt = {
    kind: "variable",
    variableType: "rt"
  };
  RscGtInternalRelativeTime._gtt = {
    kind: "variable",
    variableType: "rt",
    automatic: true
  };

  // node_modules/@generaltranslation/react-core/dist/components/variables/Var.mjs
  function computeVar({ children }) {
    return children;
  }
  function Var({ children }) {
    return computeVar({ children });
  }
  function GtInternalVar({ children }) {
    return computeVar({ children });
  }
  Var._gtt = {
    kind: "variable",
    variableType: "v"
  };
  GtInternalVar._gtt = {
    kind: "variable",
    variableType: "v",
    automatic: true
  };

  // node_modules/@generaltranslation/react-core/dist/utils/rendering/renderPipeline.rsc.mjs
  var { renderVariable, renderDefaultChildren, renderTranslatedChildren, renderPreparedT } = createRenderPipeline({
    Currency: RscCurrency,
    GtInternalCurrency: RscGtInternalCurrency,
    DateTime: RscDateTime,
    GtInternalDateTime: RscGtInternalDateTime,
    Num: RscNum,
    GtInternalNum: RscGtInternalNum,
    RelativeTime: RscRelativeTime,
    GtInternalRelativeTime: RscGtInternalRelativeTime,
    Var,
    GtInternalVar
  });

  // node_modules/@generaltranslation/react-core/dist/hooks/i18n-config.mjs
  function useDefaultLocale() {
    return useMemo(() => getI18nConfig().getDefaultLocale(), []);
  }

  // node_modules/@generaltranslation/react-core/dist/utils/internal/addGTIdentifier.mjs
  function addGTIdentifier(children, startingIndex = 0) {
    let index = startingIndex;
    const addFallbackBranch = (branches, children2) => {
      if (children2 !== void 0) branches.other = addGTIdentifier(children2, index);
    };
    const createGTTag = (child) => {
      const { type, props } = child;
      index += 1;
      const marker = getMarker(type);
      const tag = {
        id: index,
        injectionType: marker?.automatic ? "automatic" : "manual"
      };
      if (!marker) return type === react_global_default.Fragment ? {
        ...tag,
        transformation: "fragment"
      } : tag;
      switch (marker.kind) {
        case "translate":
          return {
            ...tag,
            transformation: "fragment"
          };
        case "derive":
          return {
            ...tag,
            transformation: "derive"
          };
        case "variable":
          if (marker.variableType === "#" && props._count === void 0) reportMissingCount();
          return {
            ...tag,
            transformation: "variable",
            variableType: marker.variableType
          };
        case "plural":
        case "ordinal": {
          const { n: n2 } = props;
          const fill = (branch) => isCount(n2) ? fillCount(branch, n2) : branch;
          const pluralBranches = Object.entries(props).reduce((acc, [branchName, branch]) => {
            if (isAcceptedPluralForm(branchName)) acc[getPluralBranchKey(branchName)] = addGTIdentifier(fill(branch), index);
            return acc;
          }, {});
          addFallbackBranch(pluralBranches, fill(props.children));
          return {
            ...tag,
            transformation: marker.kind,
            ...Object.keys(pluralBranches).length > 0 && { branches: pluralBranches }
          };
        }
        case "select": {
          const { children: children2, value: _value, other: _other, ...branches } = props;
          const filteredBranches = Object.fromEntries(Object.entries(branches).filter(([key]) => !key.startsWith("data-")));
          const resultBranches = Object.entries(filteredBranches).reduce((acc, [branchName, branch]) => {
            acc[branchName] = addGTIdentifier(branch, index);
            return acc;
          }, {});
          addFallbackBranch(resultBranches, children2);
          return {
            ...tag,
            transformation: "select",
            ...Object.keys(resultBranches).length > 0 && { branches: resultBranches }
          };
        }
      }
    };
    function handleSingleChildElement3(child) {
      const { props } = child;
      const generaltranslation = createGTTag(child);
      const newProps = {
        ...props,
        "data-_gt": generaltranslation
      };
      if (generaltranslation.transformation === "plural" || generaltranslation.transformation === "ordinal" || generaltranslation.transformation === "select") newProps.children = void 0;
      else if (props.children && generaltranslation.transformation !== "variable") newProps.children = handleChildren2(props.children);
      return react_global_default.cloneElement(child, newProps);
    }
    function handleSingleChild3(child) {
      if (isValidElement(child)) return handleSingleChildElement3(child);
      return child;
    }
    function handleChildren2(children2) {
      if (Array.isArray(children2)) return react_global_default.Children.map(children2, handleSingleChild3);
      else return handleSingleChild3(children2);
    }
    return handleChildren2(children);
  }

  // node_modules/@generaltranslation/react-core/dist/utils/internal/removeInjectedT.mjs
  function removeInjectedT(children) {
    return handleChildren(children, 0);
  }
  function handleSingleChildElement(child, derivationDepth) {
    const { type: elementType, props: elementProps } = child;
    const marker = getMarker(elementType);
    if (marker) {
      const { kind, automatic } = marker;
      switch (kind) {
        case "variable":
          return child;
        case "select": {
          const newProps = Object.entries(elementProps).reduce((acc, [branchName, branch]) => {
            if (branchName !== "value" && !branchName.startsWith("data-")) acc[branchName] = handleChildren(branch, derivationDepth);
            else acc[branchName] = branch;
            return acc;
          }, {});
          return cloneElement(child, { ...newProps });
        }
        case "plural":
        case "ordinal": {
          const newProps = Object.entries(elementProps).reduce((acc, [branchName, branch]) => {
            if (isAcceptedPluralForm(branchName) || branchName === "children") acc[branchName] = handleChildren(branch, derivationDepth);
            else acc[branchName] = branch;
            return acc;
          }, {});
          return cloneElement(child, { ...newProps });
        }
        case "derive":
          return cloneElement(child, {
            ...elementProps,
            ..."children" in elementProps && { children: handleChildren(elementProps.children, derivationDepth + 1) }
          });
        case "translate":
          if (automatic && derivationDepth > 0) return "children" in elementProps ? handleChildren(elementProps.children, derivationDepth) : void 0;
          if (automatic) console.warn(warnNestedInternalTComponent);
      }
    }
    return cloneElement(child, {
      ...elementProps,
      ..."children" in elementProps && { children: handleChildren(elementProps.children, derivationDepth) }
    });
  }
  function handleSingleChild(child, derivationDepth) {
    if (isValidElement(child)) return handleSingleChildElement(child, derivationDepth);
    return child;
  }
  function handleChildren(children, derivationDepth) {
    if (Array.isArray(children)) return Children.map(children, (child) => handleSingleChild(child, derivationDepth));
    return handleSingleChild(children, derivationDepth);
  }
  var warnNestedInternalTComponent = `'@generaltranslation/react-core Warning: A <_T> component was found injected outside of a <Derive> boundary. This may affect translation resolution for this component.`;

  // node_modules/@generaltranslation/react-core/dist/utils/utils.mjs
  function isValidTaggedElement(target) {
    return react_global_default.isValidElement(target);
  }

  // node_modules/@generaltranslation/react-core/dist/utils/internal/writeChildrenAsObjects.mjs
  init_dist2();
  init_internal2();
  var getTagName = (child) => {
    const { type, props } = child;
    if (typeof type === "function") {
      if ("displayName" in type && typeof type.displayName === "string" && type.displayName) return type.displayName;
      if ("name" in type && typeof type.name === "string" && type.name) return type.name;
    }
    if (type && typeof type === "string") return type;
    if (props.href) return "a";
    if (props["data-_gt"]?.id) return `C${props["data-_gt"].id}`;
    return "function";
  };
  var TRANSFORMATION_CODES = {
    select: BRANCH_TRANSFORMATIONS.Select,
    plural: BRANCH_TRANSFORMATIONS.Plural,
    ordinal: BRANCH_TRANSFORMATIONS.Ordinal
  };
  var createGTProp = (tag, props) => {
    let newGTProp = Object.entries(HTML_CONTENT_PROPS).reduce((acc, [minifiedName, fullName]) => {
      const value = props[fullName];
      if (typeof value === "string") acc[minifiedName] = value;
      return acc;
    }, {});
    if ("branches" in tag && tag.branches) {
      const newBranches = {};
      Object.entries(tag.branches).forEach(([key, value]) => {
        if (key === "other" && (value == null || value === false || value === "")) return;
        newBranches[key] = writeChildrenAsObjects(value);
      });
      if (Object.keys(newBranches).length) newGTProp = {
        ...newGTProp,
        b: newBranches,
        t: TRANSFORMATION_CODES[tag.transformation]
      };
    }
    return Object.keys(newGTProp).length ? newGTProp : void 0;
  };
  var handleSingleChildElement2 = (child) => {
    const { props } = child;
    const minifiedElement = { t: getTagName(child) };
    if (props["data-_gt"]) {
      const generaltranslation = props["data-_gt"];
      if (generaltranslation.transformation === "variable") return {
        i: generaltranslation.id,
        ...typeof props.name === "string" && props.name !== "" && { k: props.name },
        v: generaltranslation.variableType
      };
      minifiedElement.i = generaltranslation.id;
      minifiedElement.d = createGTProp(generaltranslation, props);
    }
    if (props.children) minifiedElement.c = writeChildrenAsObjects(props.children);
    return minifiedElement;
  };
  var handleSingleChild2 = (child) => {
    if (isValidTaggedElement(child)) return handleSingleChildElement2(child);
    if (typeof child === "number") return child.toString();
    return child;
  };
  function writeChildrenAsObjects(children) {
    return Array.isArray(children) ? children.map(handleSingleChild2) : handleSingleChild2(children);
  }

  // node_modules/@generaltranslation/react-core/dist/utils/translation/prepareT.shared.mjs
  function prepareT({ sourceChildren, params, locale: locale2, shouldTranslate = true }) {
    const taggedSourceChildren = prepareTaggedSourceChildren(sourceChildren);
    if (!shouldTranslate) {
      let hash;
      if (idTaggingEnabled()) hash = params._hash ?? hashContent(prepareSourceJsxChildren(taggedSourceChildren), prepareTargetOptions({
        options: normalizeParameters(params),
        locale: locale2
      }));
      return {
        taggedSourceChildren,
        lookup: void 0,
        hash
      };
    }
    const sourceJsxChildren = prepareSourceJsxChildren(taggedSourceChildren);
    const targetOptions = prepareTargetOptions({
      options: normalizeParameters(params),
      locale: locale2
    });
    resolveTagHash(sourceJsxChildren, targetOptions);
    return {
      taggedSourceChildren,
      sourceJsxChildren,
      targetOptions,
      lookup: {
        locale: locale2,
        content: sourceJsxChildren,
        options: targetOptions
      },
      hash: targetOptions.$_hash
    };
  }
  function prepareTaggedSourceChildren(sourceChildren) {
    if (typeof sourceChildren === "string") return sourceChildren;
    return addGTIdentifier(removeInjectedT(sourceChildren));
  }
  function prepareSourceJsxChildren(taggedSourceChildren) {
    if (typeof taggedSourceChildren === "string") return taggedSourceChildren;
    return writeChildrenAsObjects(taggedSourceChildren);
  }
  function prepareTargetOptions({ options, locale: locale2 }) {
    return {
      ...options,
      $locale: locale2
    };
  }
  function normalizeParameters(parameters) {
    return {
      ...parameters,
      $format: "JSX",
      $context: resolveDerivableText(parameters.context),
      $id: parameters.id,
      $_hash: parameters._hash,
      $maxChars: parameters.maxChars,
      $requiresReview: parameters.requiresReview
    };
  }

  // node_modules/@generaltranslation/react-core/dist/utils/translation/usePrepareT.mjs
  function usePrepareT({ sourceChildren, params }) {
    const locale2 = useLocale();
    const defaultLocale = useDefaultLocale();
    const shouldTranslate = getI18nConfig().requiresTranslation({ locale: locale2 });
    const { id, _hash, format, maxChars, requiresReview } = params;
    const context = resolveDerivableText(params.context);
    return {
      defaultLocale,
      locale: locale2,
      shouldTranslate,
      ...useMemo(() => prepareT({
        sourceChildren,
        params: {
          context,
          id,
          _hash,
          format,
          maxChars,
          requiresReview
        },
        locale: locale2,
        shouldTranslate
      }), [
        shouldTranslate,
        locale2,
        sourceChildren,
        context,
        id,
        _hash,
        format,
        maxChars,
        requiresReview
      ])
    };
  }

  // node_modules/@generaltranslation/react-core/dist/i18n-store/useI18nStore.mjs
  var NO_TRANSLATIONS = Object.freeze({});
  function useI18nStore() {
    const context = useGTContext();
    if (context?.translationsSnapshot === null) return void 0;
    return context?.i18nStore ?? getI18nStore();
  }
  function useTranslationsSnapshot() {
    const context = useGTContext();
    if (context) return context.translationsSnapshot;
    return isGlobalTranslationsSnapshotInitialized() ? getGlobalTranslationsSnapshot() : NO_TRANSLATIONS;
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/utils.mjs
  function useShouldTranslate() {
    const locale2 = useLocale();
    return getI18nConfig().requiresTranslation({ locale: locale2 });
  }
  function useTranslationConditions(snapshot) {
    const locale2 = useLocale();
    const config = getI18nConfig();
    if (snapshot === null) return {
      locale: config.getDefaultLocale(),
      shouldTranslate: false
    };
    return {
      locale: locale2,
      shouldTranslate: config.requiresTranslation({ locale: locale2 })
    };
  }
  function useLocaleDirection(locale2) {
    const currentLocale = useLocale();
    const resolvedLocale = locale2 ?? currentLocale;
    return useMemo(() => getI18nConfig().getLocaleDirection(resolvedLocale), [resolvedLocale]);
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/utils/missing-translation.mjs
  function useHandleMissingTranslationDev() {
    return useHandleMissingTranslationWithConditionsDev(useShouldTranslate());
  }
  function useHandleMissingTranslationWithConditionsDev(shouldTranslate) {
    const customHandleMissing = useGTContext()?.onMissingTranslation;
    const i18nStore = useI18nStore();
    const pureHandleMissing = useDevHotReloadQueue(shouldTranslate, (lookup) => i18nStore?.translate(lookup));
    return useCallback((lookup) => {
      if (customHandleMissing) customHandleMissing(lookup);
      else pureHandleMissing(getTranslateListenerKey(lookup), lookup);
    }, [customHandleMissing, pureHandleMissing]);
  }
  var useHandleMissingTranslation = false ? useHandleMissingTranslationProd : useHandleMissingTranslationDev;
  var useHandleMissingTranslationWithConditions = false ? useHandleMissingTranslationProd : useHandleMissingTranslationWithConditionsDev;
  function useDevHotReloadQueue(shouldTranslate, flush) {
    const devHotReloadEnabled = isDevHotReloadEnabled();
    const pendingLookupsRef = useRef(null);
    if (pendingLookupsRef.current == null) pendingLookupsRef.current = /* @__PURE__ */ new Map();
    useEffect(() => {
      const pendingLookups = pendingLookupsRef.current;
      if (pendingLookups.size === 0) return;
      const lookups = Array.from(pendingLookups.values());
      pendingLookups.clear();
      if (!devHotReloadEnabled || !shouldTranslate) return;
      lookups.forEach(flush);
    });
    return useCallback((key, lookup) => {
      pendingLookupsRef.current.set(key, lookup);
    }, []);
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/external-store/useSubscribeToTrackedLookups.mjs
  function useSubscribeToTrackedLookupsDev(trackedKeysRef, subscribeToEvents, getListenerKey) {
    const versionRef = useRef(0);
    const subscribe = useCallback((listener) => {
      return subscribeToEvents((lookup) => {
        if (!trackedKeysRef.current.has(getListenerKey(lookup))) return;
        versionRef.current++;
        listener();
      });
    }, [
      subscribeToEvents,
      getListenerKey,
      trackedKeysRef
    ]);
    const getSnapshot = useCallback(() => versionRef.current, []);
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  }
  var useSubscribeToTrackedLookups = false ? useSubscribeToTrackedLookupsProd : useSubscribeToTrackedLookupsDev;

  // node_modules/@generaltranslation/react-core/dist/hooks/external-store/useTrackedTranslationResolver.mjs
  function useTrackedTranslationResolver(shouldTranslate) {
    const translationsSnapshot = useTranslationsSnapshot();
    const i18nStore = useI18nStore();
    const devHotReloadEnabled = isDevHotReloadEnabled();
    const onMissingTranslation = useHandleMissingTranslationWithConditions(shouldTranslate);
    const trackedKeysRef = useRef(null);
    if (trackedKeysRef.current == null) trackedKeysRef.current = /* @__PURE__ */ new Set();
    const trackedLookupsVersion = useSubscribeToTrackedLookups(trackedKeysRef, i18nStore?.subscribeToTranslationEvents ?? subscribeToNothing, getTranslateListenerKey);
    return useCallback((lookup) => {
      if (!i18nStore || translationsSnapshot === null) return void 0;
      if (devHotReloadEnabled) trackedKeysRef.current.add(getTranslateListenerKey(lookup));
      const translation = i18nStore.getTranslateSnapshot(lookup, translationsSnapshot);
      if (translation == null && devHotReloadEnabled) onMissingTranslation(lookup);
      return translation;
    }, [
      i18nStore,
      translationsSnapshot,
      onMissingTranslation,
      devHotReloadEnabled,
      trackedLookupsVersion
    ]);
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/lookup.mjs
  var useTranslationResolver = false ? useSnapshotTranslationResolver : useTrackedTranslationResolver;

  // node_modules/@generaltranslation/react-core/dist/hooks/external-store.mjs
  var noopUnsubscribe = () => {
  };
  function useTranslate(lookup) {
    const i18nStore = useI18nStore();
    const translationsSnapshot = useTranslationsSnapshot();
    const onMissingTranslation = useHandleMissingTranslation();
    const hasLookup = lookup != null && i18nStore !== void 0 && translationsSnapshot !== null;
    const locale2 = lookup?.locale;
    const content = lookup?.content;
    const options = lookup?.options;
    const subscribe = useCallback((listener) => hasLookup ? i18nStore.subscribeToTranslate({
      locale: locale2,
      content,
      options
    }, listener) : noopUnsubscribe, [
      i18nStore,
      hasLookup,
      locale2,
      content,
      options
    ]);
    const getSnapshot = useCallback(() => hasLookup ? i18nStore.getTranslateSnapshot({
      locale: locale2,
      content,
      options
    }, translationsSnapshot) : void 0, [
      i18nStore,
      hasLookup,
      locale2,
      content,
      options,
      translationsSnapshot
    ]);
    const storeTranslation = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    if (hasLookup && storeTranslation == null && isDevHotReloadEnabled()) onMissingTranslation(lookup);
    return storeTranslation;
  }

  // node_modules/@generaltranslation/react-core/dist/components/translation/T.dev.mjs
  function T_Dev(props) {
    return useComputeT(props);
  }
  function useComputeT({ children: sourceChildren, ...params }) {
    const prepared = usePrepareT({
      sourceChildren,
      params
    });
    const targetJsxChildren = useTranslate(prepared.lookup);
    const context = useGTContext();
    const prev = useRef(null);
    if (context?.translationsSnapshot !== null && isDevHotReloadEnabled() && targetJsxChildren == null && prev.current != null && prepared.shouldTranslate) return prev.current;
    const result = renderPreparedT({
      ...prepared,
      targetJsxChildren
    });
    prev.current = context?.translationsSnapshot === null ? null : result;
    return result;
  }

  // node_modules/@generaltranslation/react-core/dist/components/helpers/withGtt.mjs
  function withGtt(fn, gtt) {
    return Object.assign(fn, { _gtt: gtt });
  }

  // node_modules/@generaltranslation/react-core/dist/components/translation/T.mjs
  var T = true ? /* @__PURE__ */ withGtt(T_Dev, { kind: "translate" }) : /* @__PURE__ */ withGtt(T_Prod, { kind: "translate" });

  // node_modules/@generaltranslation/react-core/dist/components/variables/Currency.mjs
  function GtInternalCurrency(props) {
    return computeCurrency({
      ...props,
      _locale: useLocale()
    });
  }
  function Currency(props) {
    return /* @__PURE__ */ jsx(GtInternalCurrency, { ...props });
  }
  GtInternalCurrency._gtt = {
    kind: "variable",
    variableType: "c",
    automatic: true
  };
  Currency._gtt = {
    kind: "variable",
    variableType: "c"
  };

  // node_modules/@generaltranslation/react-core/dist/components/variables/DateTime.mjs
  function GtInternalDateTime(props) {
    return computeDateTime({
      ...props,
      _locale: useLocale()
    });
  }
  function DateTime(props) {
    return /* @__PURE__ */ jsx(GtInternalDateTime, { ...props });
  }
  GtInternalDateTime._gtt = {
    kind: "variable",
    variableType: "d",
    automatic: true
  };
  DateTime._gtt = {
    kind: "variable",
    variableType: "d"
  };

  // node_modules/@generaltranslation/react-core/dist/components/variables/Num.mjs
  function GtInternalNum(props) {
    return computeNum({
      ...props,
      _locale: useLocale()
    });
  }
  function Num(props) {
    return /* @__PURE__ */ jsx(GtInternalNum, { ...props });
  }
  GtInternalNum._gtt = {
    kind: "variable",
    variableType: "n",
    automatic: true
  };
  Num._gtt = {
    kind: "variable",
    variableType: "n"
  };

  // node_modules/@generaltranslation/react-core/dist/context/InternalGTProvider.mjs
  var GTContext = getGTContext();
  var useEffectBeforeChildren = typeof window === "undefined" ? useEffect : useLayoutEffect;
  function InternalGTProvider({ children, translations, locale: locale2, setLocale: setLocale2, ...devOnly }) {
    const devContext = useDevContext(devOnly, translations);
    const value = useMemo(() => ({
      translationsSnapshot: translations,
      locale: locale2,
      setLocale: setLocale2,
      ...devContext
    }), [
      translations,
      locale2,
      setLocale2,
      devContext
    ]);
    return /* @__PURE__ */ jsx(GTContext.Provider, {
      value,
      children
    });
  }
  function useDevContextDev({ i18nStore, onMissingTranslation }, translations) {
    useEffectBeforeChildren(() => {
      if (translations !== null) i18nStore?.updateTranslations(translations);
    }, [translations, i18nStore]);
    return useMemo(() => ({
      i18nStore,
      onMissingTranslation
    }), [i18nStore, onMissingTranslation]);
  }
  var useDevContext = false ? () => noDevContext : useDevContextDev;

  // node_modules/@generaltranslation/react-core/dist/context/useProvidedConditionStore.mjs
  var providedStores = /* @__PURE__ */ new WeakSet();
  var heard;
  function tellOfChange() {
    const conditionStore = getConditionStore2();
    const locale2 = conditionStore.getLocale();
    if (heard !== void 0 && heard !== locale2) tellListeners(locale2);
    heard = providedStores.has(conditionStore) ? locale2 : void 0;
  }
  function useProvidedConditionStore(provided, enabled) {
    const nested = useContext(getGTContext()) !== void 0;
    const registers = enabled && !nested;
    const latest = useRef(provided);
    const [conditionStore] = useState(() => ({
      changesExternally: true,
      getLocale: () => latest.current.locale,
      setLocale: (locale2) => latest.current.setLocale(locale2)
    }));
    useEffectBeforeChildren(() => {
      latest.current = provided;
    });
    useEffectBeforeChildren(() => {
      if (!registers) return;
      const before = isConditionStoreInitialized2() ? getConditionStore2() : void 0;
      heard = before && (heard ?? before.getLocale());
      providedStores.add(conditionStore);
      setConditionStore2(conditionStore);
      return () => {
        providedStores.delete(conditionStore);
        if (before && getConditionStore2() === conditionStore) setConditionStore2(before);
      };
    }, [registers, conditionStore]);
    useEffect(() => {
      if (!registers) return;
      tellOfChange();
      return () => queueMicrotask(tellOfChange);
    });
  }

  // node_modules/gt-i18n/dist/setup/setLocale.mjs
  async function setLocale(locale2) {
    const i18nConfig = getI18nConfig();
    const nextLocale = i18nConfig.resolveSupportedLocale(locale2);
    const conditionStore = getConditionStore();
    if (conditionStore.changesExternally) {
      if (i18nConfig.resolveSupportedLocale(conditionStore.getLocale()) !== nextLocale) conditionStore.setLocale(nextLocale);
      return;
    }
    const changes = getLocaleChanges();
    const change = ++changes.latest;
    if (conditionStore.ensureTranslations) await conditionStore.ensureTranslations(nextLocale);
    else await getI18nCache().ensureTranslations(nextLocale);
    if (conditionStore !== getConditionStore()) return;
    if (conditionStore.getLocale() === nextLocale) return;
    if (change !== changes.latest) return;
    conditionStore.setLocale(nextLocale);
    if (conditionStore.getLocale() !== nextLocale) return;
    changes.startedInSource.delete(conditionStore);
    tellListeners(nextLocale);
  }

  // node_modules/@generaltranslation/react-core/dist/context/SelfLoadingGTProvider.mjs
  var readNothing = () => void 0;
  var readStore = () => isConditionStoreInitialized2() ? getConditionStore2() : void 0;
  var readLocale = () => readStore()?.getLocale();
  var NO_TRANSLATIONS2 = {};
  function getLoadedTranslations(locale2) {
    return false ? getLoadedSnapshotTranslations(locale2) : getReactI18nCache().getLoadedTranslations(locale2);
  }
  async function loadTranslations(locale2) {
    if (false) {
      await ensureGlobalTranslationsSnapshot(locale2);
      return getLoadedSnapshotTranslations(locale2);
    }
    return getReactI18nCache().loadTranslationsOrThrow(locale2);
  }
  function SelfLoadingGTProvider({ locale: locale2, fallback, onLocaleRequest, whenOutermost, children }) {
    const i18nConfig = getI18nConfig2();
    const nested = useContext(getGTContext()) !== void 0;
    const hydrated = useSyncExternalStore(subscribeToNothing, () => true, () => false);
    const storeLocale = useSyncExternalStore(onLocaleChange, readLocale, readNothing);
    const candidates = locale2 ?? storeLocale;
    const targetLocale = useMemo(() => i18nConfig.resolveSupportedLocale(typeof candidates === "object" ? [...candidates] : candidates), [i18nConfig, candidates]);
    const [catalogs, setCatalogs] = useState(() => /* @__PURE__ */ new Map());
    const [shownLocale, setShownLocale] = useState();
    const [attempt, loadAgain] = useReducer((count) => count + 1, 0);
    const request = `${attempt} ${targetLocale}`;
    const [asked, setAsked] = useState();
    let catalog = catalogs.get(targetLocale);
    if (hydrated) {
      if (asked !== request) {
        setAsked(request);
        const translations = !catalog && getLoadedTranslations(targetLocale);
        if (translations) {
          catalog = { [targetLocale]: translations };
          setCatalogs(new Map(catalogs).set(targetLocale, catalog));
        }
      }
      if (catalog && shownLocale !== targetLocale) setShownLocale(targetLocale);
    }
    const held = catalog !== void 0;
    const latestRender = useRef({
      locale: locale2,
      onLocaleRequest,
      targetLocale
    });
    useInsertionEffect(() => {
      latestRender.current = {
        locale: locale2,
        onLocaleRequest,
        targetLocale
      };
    });
    const dropLoad = useRef(void 0);
    useEffect(() => {
      if (!hydrated || held) return;
      let latest = true;
      dropLoad.current = () => {
        latest = false;
      };
      loadTranslations(targetLocale).then((translations) => {
        if (!latest || !translations) return;
        setCatalogs((previous) => new Map(previous).set(targetLocale, { [targetLocale]: translations }));
      }, (error) => {
        if (!latest) return;
        console.warn(createLoadWarning(targetLocale, error));
        setShownLocale((previous) => previous ?? targetLocale);
      });
      return () => {
        latest = false;
      };
    }, [
      hydrated,
      held,
      targetLocale,
      attempt
    ]);
    useEffect(() => held ? void 0 : onLocaleChange(loadAgain), [held]);
    const setLocale$1 = useCallback((nextLocale) => {
      const resolvedLocale = i18nConfig.resolveSupportedLocale(nextLocale);
      const latest = latestRender.current;
      if (resolvedLocale === latest.targetLocale) {
        dropLoad.current?.();
        loadAgain();
      }
      if (latest.locale === void 0 && readStore()) setLocale(resolvedLocale).catch((error) => console.warn(createLoadWarning(resolvedLocale, error)));
      latest.onLocaleRequest?.(resolvedLocale);
    }, [i18nConfig]);
    const i18nStoreRef = useRef(void 0);
    const loaded = shownLocale !== void 0;
    if (loaded) i18nStoreRef.current ?? (i18nStoreRef.current = new LoadedI18nStore());
    return /* @__PURE__ */ jsxs(InternalGTProvider, {
      locale: shownLocale ?? targetLocale,
      translations: loaded ? catalogs.get(shownLocale) ?? NO_TRANSLATIONS2 : null,
      setLocale: setLocale$1,
      i18nStore: i18nStoreRef.current,
      children: [!nested && whenOutermost, loaded ? children : fallback]
    });
  }
  function createLoadWarning(locale2, error) {
    return createDiagnosticMessage({
      source: "@generaltranslation/react-core",
      severity: "Warning",
      whatHappened: `Could not load translations for locale "${locale2}"`,
      wayOut: "The locale on screen stays as it was. Choosing the locale again loads it again",
      details: formatDiagnosticErrorDetails(error)
    });
  }

  // node_modules/@generaltranslation/react-core/dist/condition-store/StoredConditionStore.mjs
  var StoredConditionStore = class extends ConditionStore {
    constructor() {
      const i18nConfig = getI18nConfig2();
      super({ locale: i18nConfig.getDefaultLocale() });
      __publicField(this, "setLocale", (locale2) => {
        this.write(getI18nConfig2().getLocaleCookieName(), locale2);
        this.locale = locale2;
      });
      this.locale = i18nConfig.resolveSupportedLocale(this.readLocale(i18nConfig.getLocaleCookieName()));
      if (this.locale !== i18nConfig.getDefaultLocale()) markStartedInSource(this);
    }
  };

  // node_modules/@generaltranslation/web/dist/utils/browserCookies.mjs
  function getBrowserCookieValue(cookieName) {
    if (typeof document === "undefined") return void 0;
    let cookies;
    try {
      cookies = document.cookie;
    } catch {
      return;
    }
    return getCookieValue(cookies, cookieName);
  }
  function setBrowserCookieValue(cookieName, value) {
    if (typeof document === "undefined") return;
    try {
      document.cookie = `${cookieName}=${value};path=/`;
    } catch {
    }
  }

  // node_modules/@generaltranslation/web/dist/setup/runtimeCredentials.mjs
  var import_meta2 = {};
  function addRuntimeCredentials(config, source) {
    const credentials = resolveCredentials(config, readCredentialsEnv());
    if (credentials.apiKey && typeof window !== "undefined" && getRuntimeEnvironment() === "production") {
      console.warn(createApiKeyInProductionBrowserWarning(source));
      credentials.apiKey = void 0;
    }
    return {
      ...config,
      ...credentials
    };
  }
  var createApiKeyInProductionBrowserWarning = (source) => createDiagnosticMessage({
    source,
    severity: "Warning",
    whatHappened: `An API key reached production browser code, so ${source} ignored it`,
    why: "anyone can read a key shipped in a browser bundle",
    fix: "Remove apiKey from client code and translate at runtime on your server instead"
  });
  function readCredentialsEnv() {
    return {
      [credentialEnvNames.projectId]: readEnvValue(() => import_meta2.env.GT_PROJECT_ID) || readEnvValue(() => process.env.GT_PROJECT_ID),
      [credentialEnvNames.apiKey]: readEnvValue(() => import_meta2.env.GT_API_KEY) || (typeof window === "undefined" ? readEnvValue(() => process.env.GT_API_KEY) : void 0)
    };
  }
  function readEnvValue(readValue) {
    try {
      return readValue() || void 0;
    } catch {
      return;
    }
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/useGT.mjs
  function useGT() {
    const translationsSnapshot = useTranslationsSnapshot();
    const { locale: locale2, shouldTranslate } = useTranslationConditions(translationsSnapshot);
    const resolveTranslation = useTranslationResolver(shouldTranslate);
    return useMemo(() => createGT({
      getLocale: () => locale2,
      lookupTranslation: lookupUnderProvider(locale2, translationsSnapshot, (tree, options) => resolveTranslation({
        locale: options.$locale,
        content: tree,
        options
      }))
    }), [
      locale2,
      resolveTranslation,
      translationsSnapshot
    ]);
  }

  // node_modules/@generaltranslation/react-core/dist/hooks/useMessages.mjs
  function useMessages() {
    const translationsSnapshot = useTranslationsSnapshot();
    const { locale: locale2, shouldTranslate } = useTranslationConditions(translationsSnapshot);
    const resolveTranslation = useTranslationResolver(shouldTranslate);
    return useMemo(() => createMessages({
      getLocale: () => locale2,
      lookupTranslation: lookupUnderProvider(locale2, translationsSnapshot, (tree, options) => resolveTranslation({
        locale: options.$locale,
        content: tree,
        options
      }))
    }), [
      locale2,
      resolveTranslation,
      translationsSnapshot
    ]);
  }

  // node_modules/gt-react/dist/index.client.mjs
  function oncePerTask(read) {
    let value;
    const clear = () => {
      value = void 0;
    };
    return {
      get() {
        if (!value) {
          value = { current: read() };
          Promise.resolve().then(clear);
        }
        return value.current;
      },
      clear
    };
  }
  var cookieValues = /* @__PURE__ */ oncePerTask(() => /* @__PURE__ */ new Map());
  function getCookieValue2({ cookieName }) {
    if (typeof document === "undefined") return void 0;
    const values = cookieValues.get();
    if (!values.has(cookieName)) values.set(cookieName, getBrowserCookieValue(cookieName));
    return values.get(cookieName);
  }
  function setCookieValue({ cookieName, value }) {
    if (typeof document === "undefined") return;
    setBrowserCookieValue(cookieName, value);
    cookieValues.clear();
  }
  var navigatorLocales = /* @__PURE__ */ oncePerTask(() => globalThis.navigator?.languages ?? []);
  function getTaskNavigatorLocales() {
    return navigatorLocales.get();
  }
  function readBrowserLocale(localeCookieName) {
    const candidates = [];
    const cookieLocale = getCookieValue2({ cookieName: localeCookieName });
    if (cookieLocale) candidates.push(cookieLocale);
    candidates.push(...getTaskNavigatorLocales());
    return candidates;
  }
  var CookieConditionStore = class extends StoredConditionStore {
    constructor(..._args) {
      super(..._args);
      this.ensureTranslations = false ? ensureGlobalTranslationsSnapshot : void 0;
    }
    readLocale(cookieName) {
      return readBrowserLocale(cookieName);
    }
    write(cookieName, value) {
      setCookieValue({
        cookieName,
        value
      });
    }
  };
  function initializeGTSRAClient(config) {
    initializeBrowserI18n(addRuntimeCredentials({
      ...config,
      cacheExpiryTime: null
    }, "gt-react"));
    setConditionStore2(new CookieConditionStore());
  }
  function BrowserGTProvider(props) {
    const i18nConfig = getI18nConfig2();
    const { locale: locale2 } = props;
    const syncConditions = props._syncConditions ?? true;
    const reload = useCallback((next) => {
      if (props._reload) props._reload(next);
      else if (typeof window !== "undefined") window.location.reload();
    }, [props._reload]);
    const writeLocale = useCallback((resolvedLocale) => {
      setCookieValue({
        cookieName: i18nConfig.getLocaleCookieName(),
        value: resolvedLocale
      });
      setCookieValue({
        cookieName: defaultResetLocaleCookieName,
        value: "true"
      });
      reload({ locale: resolvedLocale });
    }, [i18nConfig, reload]);
    const setLocale2 = useCallback((nextLocale) => writeLocale(i18nConfig.resolveSupportedLocale(nextLocale)), [i18nConfig, writeLocale]);
    useProvidedConditionStore({
      locale: locale2,
      setLocale: writeLocale
    }, syncConditions);
    useEffect(() => {
      if (!syncConditions) return;
      setCookieValue({
        cookieName: i18nConfig.getLocaleCookieName(),
        value: locale2
      });
    }, [
      i18nConfig,
      locale2,
      props.translations,
      syncConditions
    ]);
    useLayoutEffect(() => {
      if (false) updateGlobalTranslationsSnapshot(props.translations);
    }, [props.translations, syncConditions]);
    const i18nStoreRef = useRef(void 0);
    if (!i18nStoreRef.current) i18nStoreRef.current = new I18nStore();
    const i18nStore = i18nStoreRef.current;
    return /* @__PURE__ */ jsx(InternalGTProvider, {
      ...props,
      locale: locale2,
      setLocale: setLocale2,
      i18nStore
    });
  }
  function GTProvider(props) {
    if (props.translations !== void 0) return /* @__PURE__ */ jsx(BrowserGTProvider, { ...props });
    const { children, translations: _translations, ...selfLoadingProps } = props;
    return /* @__PURE__ */ jsx(SelfLoadingGTProvider, {
      ...selfLoadingProps,
      whenOutermost: /* @__PURE__ */ jsx(HtmlLocale, {}),
      children
    });
  }
  function HtmlLocale() {
    const locale2 = useLocale();
    const direction = useLocaleDirection(locale2);
    useLayoutEffect(() => {
      document.documentElement.lang = getI18nConfig2().resolveCanonicalLocale(locale2);
      document.documentElement.dir = direction;
    }, [locale2, direction]);
    return null;
  }

  // ../design/Velllum/uploads/i18n/gt-entry.js
  var api = {
    Currency,
    DateTime,
    GTProvider,
    Num,
    Plural,
    T,
    Var,
    getGT: getGT2,
    getLocale,
    getMessages,
    initializeGT: initializeGTSRAClient,
    isMsg,
    msg,
    onLocaleChange,
    setLocale,
    useGT,
    useLocale,
    useMessages
  };
  window.VellumGT = api;
  window.T = T;
  window.Var = Var;
  window.Plural = Plural;
  window.msg = msg;
  window.getGT = getGT2;
  window.useGT = useGT;
  window.useMessages = useMessages;
  window.GTProvider = GTProvider;
})();
