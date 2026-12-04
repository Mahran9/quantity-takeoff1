// One-off codemod (kept for re-running on files that change upstream): wraps Arabic UI text in t("…").
// Usage: node scripts/i18n-wrap.cjs [--dry] file...   → rewrites files, prints a report of skipped literals.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const AR = /[؀-ۿ]/;
const MATCH_METHODS = new Set(["includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "test", "match", "matchAll", "split", "replace", "replaceAll", "has", "get", "delete", "search", "set", "localeCompare", "exec"]);
const IDENTITY_PROPS = new Set(["category", "unit", "discipline", "dim", "kind", "status", "type", "trade", "className", "key", "id", "role", "sourceKind", "group"]);
const SKIP_ATTRS = new Set(["className", "key", "id", "style", "lang", "dir", "accept", "pattern", "name", "type", "role"]);

const root = path.resolve(__dirname, "..");
// Values that are data keys (stored, compared, grouped): kept Arabic, translated where displayed with td().
const IDENTITY = new Set();
{
  const types = fs.readFileSync(path.join(root, "src/types.ts"), "utf8");
  for (const m of types.matchAll(/\|\s*"([^"]+)"/g)) if (AR.test(m[1])) IDENTITY.add(m[1]);
  // union-typed literals anywhere in src ("a" | "b") are data keys too
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []);
  for (const f of walk(path.join(root, "src"))) {
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/"([^"\n]+)"\s*\|\s*"([^"\n]+)"/g)) for (const v of [m[1], m[2]]) if (AR.test(v)) IDENTITY.add(v);
    for (const m of s.matchAll(/\|\s*"([^"\n]+)"/g)) if (AR.test(m[1]) && /:\s*[^=]*\|/.test(s.slice(Math.max(0, m.index - 200), m.index + 1))) IDENTITY.add(m[1]);
  }
  for (const u of ["م³", "م²", "م.ط", "م", "عدد", "طن", "كجم", "كغ", "نقطة", "لتر", "مقطوعية", "مجموعة", "طقم", "م ط", "مم", "سم", "كم"]) IDENTITY.add(u);
}

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const files = args.filter((a) => !a.startsWith("--"));
const report = { skipped: [], wrapped: [] };

function isArabic(s) { return AR.test(s); }

function calleeName(call) {
  const e = call.expression;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isIdentifier(e)) return e.text;
  return "";
}

function skipReason(node) {
  // `// i18n-keep` on the line (or the line above) marks Arabic that must stay Arabic: data keys, compared text, language names.
  const sf = node.getSourceFile();
  const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const lines = sf.text.split("\n");
  if (/i18n-keep/.test(lines[line] || "") || /i18n-keep/.test(lines[line - 1] || "")) return "keep";
  let p = node.parent;
  // climb through parentheses / as-const / satisfies
  let child = node;
  while (p && (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression?.(p) || ts.isTypeAssertionExpression(p))) { child = p; p = p.parent; }
  if (!p) return "root";
  if (ts.isLiteralTypeNode(p) || ts.isTypeNode(p)) return "type";
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p)) return "import";
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isEnumMember(p)) && p.name === child) return "propname";
  if (ts.isElementAccessExpression(p) && p.argumentExpression === child) return "index";
  if (ts.isComputedPropertyName(p)) return "propname";
  if (ts.isBinaryExpression(p)) {
    const k = p.operatorToken.kind;
    if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword].includes(k)) return "compare";
  }
  if (ts.isCaseClause(p)) return "case";
  if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
    const name = calleeName(p);
    if (name === "t" || name === "tr" || name === "td") return "already";
    if (p.expression && ts.isPropertyAccessExpression(p.expression) && ts.isIdentifier(p.expression.expression) && p.expression.expression.text === "console") return "console";
    if (ts.isNewExpression(p) && ["RegExp", "Set", "Map"].includes(name)) return "new-" + name;
    if (MATCH_METHODS.has(name)) {
      if ((name === "replace" || name === "replaceAll" || name === "set" || name === "localeCompare") && p.arguments && p.arguments[0] !== child) {
        if (name === "set") return "map-set-value";
      } else return "match:" + name;
    }
    if (name === "getElementById" || name === "querySelector" || name === "getItem" || name === "setItem" || name === "removeItem") return "dom";
  }
  if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && IDENTITY_PROPS.has(p.name.text)) return "identity-prop:" + p.name.text;
  if (ts.isJsxAttribute(p) && SKIP_ATTRS.has(p.name.getText())) return "attr";
  if (ts.isArrayLiteralExpression(p)) {
    // keyword lists used for matching: short words, often inside `new Set([...])`, `.some(...)` etc.
    let q = p.parent; while (q && (ts.isAsExpression(q) || ts.isParenthesizedExpression(q))) q = q.parent;
    if (q && (ts.isNewExpression(q))) return "array-in-new";
    if (q && ts.isVariableDeclaration(q) && /WORDS|KEYWORDS|PATTERNS|_RE\b|TOKENS|HINTS|NAMES|ALIASES|MATCH/i.test(q.name.getText())) return "keyword-array";
    if (q && ts.isCallExpression(q) && MATCH_METHODS.has(calleeName(q))) return "array-match-arg";
    // arrays whose elements are all short single words look like keyword lists
    const els = p.elements.filter((e) => ts.isStringLiteral(e));
    if (els.length >= 2 && els.length === p.elements.length && els.every((e) => !/\s/.test(e.text.trim()))) {
      // allow arrays that are written into a display field (checks: [...], options lists in JSX)
      if (!(q && ts.isPropertyAssignment(q) && ["checks", "notes", "options", "labels", "steps", "warnings"].includes(q.name.getText()))) return "short-word-array";
    }
  }
  if (ts.isVariableDeclaration(p) && /_RE$|REGEX|PATTERN|KEYWORD|WORDS/i.test(p.name.getText())) return "keyword-var";
  if (ts.isArrowFunction(p) && p.body === child) {
    // `(x) => "نص"` used as a callback returning data: fine to wrap
  }
  return null;
}

function processFile(file) {
  const abs = path.resolve(file);
  const src = fs.readFileSync(abs, "utf8");
  if (src.includes("i18n-keep-file")) return 0; // the file holds both languages itself (quotation labels)
  const kind = abs.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true, kind);
  const edits = []; // {start, end, render(renderRange) => string}

  // detect local `t` bindings → use alias `tr`
  let tLocal = false;
  (function scan(n) {
    if ((ts.isParameter(n) || ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isBindingElement(n)) && n.name && ts.isIdentifier(n.name) && n.name.text === "t") tLocal = true;
    if (ts.isImportSpecifier(n) && n.name.text === "t" && !/i18n"$/.test(n.parent.parent.parent.moduleSpecifier.getText(sf))) tLocal = true;
    ts.forEachChild(n, scan);
  })(sf);
  // A file already converted keeps the name it imported t under.
  const existing = /import \{([^}]*)\} from "[./]*i18n";/.exec(src);
  const hasT = existing && /\bt\b/.test(existing[1]);
  const T = existing && /\bt as tr\b/.test(existing[1]) ? "tr" : hasT ? "t" : tLocal ? "tr" : "t";

  const keyOf = (s) => JSON.stringify(s);

  function addTemplate(node) {
    // `head ${e0} mid ${e1} tail` → t("head {0} mid {1} tail", [e0, e1])
    let text = node.head.text;
    const exprs = [];
    node.templateSpans.forEach((sp, i) => { text += `{${i}}` + sp.literal.text; exprs.push(sp.expression); });
    if (!isArabic(text)) return false;
    edits.push({ start: node.getStart(sf), end: node.getEnd(), exprs, render: (r) => `${T}(${keyOf(text)}, [${exprs.map((e) => r(e.getStart(sf), e.getEnd())).join(", ")}])`, key: text });
    return true;
  }

  function visit(node) {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      // group runs of JsxText + simple JsxExpressions between elements
      const kids = node.children;
      let run = [];
      const flush = () => {
        const hasAr = run.some((k) => ts.isJsxText(k) && isArabic(k.text));
        if (hasAr) {
          const texts = run;
          // trim leading/trailing whitespace-only text
          let first = 0, last = texts.length - 1;
          while (first <= last && ts.isJsxText(texts[first]) && !texts[first].text.trim()) first++;
          while (last >= first && ts.isJsxText(texts[last]) && !texts[last].text.trim()) last--;
          const seg = texts.slice(first, last + 1);
          let key = ""; const exprs = [];
          seg.forEach((k, i) => {
            if (ts.isJsxText(k)) {
              let s = k.text.replace(/\s*\n\s*/g, " ");
              if (i === 0) s = s.replace(/^\s+/, "");
              if (i === seg.length - 1) s = s.replace(/\s+$/, "");
              key += s;
            } else { key += `{${exprs.length}}`; exprs.push(k.expression); }
          });
          const start = seg[0].getStart(sf, false);
          const s0 = ts.isJsxText(seg[0]) ? seg[0].pos + (seg[0].text.length - seg[0].text.replace(/^\s+/, "").length) : seg[0].getStart(sf);
          const endNode = seg[seg.length - 1];
          const e0 = ts.isJsxText(endNode) ? endNode.end - (endNode.text.length - endNode.text.replace(/\s+$/, "").length) : endNode.getEnd();
          void start;
          edits.push({ start: s0, end: e0, render: (r) => `{${T}(${keyOf(key)}${exprs.length ? `, [${exprs.map((e) => r(e.getStart(sf), e.getEnd())).join(", ")}]` : ""})}`, key });
          report.wrapped.push(key);
        }
        run = [];
      };
      for (const k of kids) {
        if (ts.isJsxText(k)) run.push(k);
        else if (ts.isJsxExpression(k) && k.expression && !containsJsx(k.expression) && isSimpleExpr(k.expression)) run.push(k);
        else flush();
        if (!ts.isJsxText(k) && !(ts.isJsxExpression(k) && k.expression && !containsJsx(k.expression) && isSimpleExpr(k.expression))) {
          // visit non-run children separately
        }
      }
      flush();
      // visit all children (expressions inside runs are visited as well; edits nest)
      ts.forEachChild(node, visit);
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (isArabic(node.text)) {
        const why = IDENTITY.has(node.text) ? "identity-value" : skipReason(node);
        if (why) { report.skipped.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, why, text: node.text }); }
        else {
          const isAttr = ts.isJsxAttribute(node.parent);
          edits.push({ start: node.getStart(sf), end: node.getEnd(), render: () => (isAttr ? `{${T}(${keyOf(node.text)})}` : `${T}(${keyOf(node.text)})`), key: node.text });
          report.wrapped.push(node.text);
        }
      }
      return;
    }
    if (ts.isTemplateExpression(node)) {
      let text = node.head.text; node.templateSpans.forEach((sp, i) => { text += `{${i}}` + sp.literal.text; });
      if (isArabic(text)) {
        const why = skipReason(node);
        if (why) report.skipped.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, why, text });
        else { addTemplate(node); report.wrapped.push(text); }
      }
      ts.forEachChild(node, visit);
      return;
    }
    if (ts.isRegularExpressionLiteral(node)) return;
    ts.forEachChild(node, visit);
  }
  visit(sf);
  if (!edits.length) return 0;

  // nested rendering
  edits.sort((a, b) => a.start - b.start || b.end - a.end);
  function renderRange(start, end) {
    let out = ""; let pos = start;
    for (let i = 0; i < edits.length; i++) {
      const e = edits[i];
      if (e.start < pos || e.end > end || e.start < start) continue;
      // skip edits nested inside another top-level edit in this range: handled by that edit's render
      out += src.slice(pos, e.start) + e.render(renderRange);
      pos = e.end;
    }
    return out + src.slice(pos, end);
  }
  let out = renderRange(0, src.length);
  // import
  const rel = path.relative(path.dirname(abs), path.join(root, "src/i18n")).replace(/\\/g, "/");
  const spec = rel.startsWith(".") ? rel : "./" + rel;
  const imp = `import { t${T === "tr" ? " as tr" : ""} } from "${spec}";`;
  if (existing && !hasT) {
    // the file imports other helpers (td, dir…) from i18n: add t to that import
    out = out.replace(existing[0], existing[0].replace("{", `{ t${T === "tr" ? " as tr" : ""},`).replace("{ t, ", "{ t, ").replace(/\{ t( as tr)?, +/, (m) => m.replace(/, +/, ", ")));
  } else if (!existing) {
    const imports = sf.statements.filter((s) => ts.isImportDeclaration(s));
    if (imports.length) {
      const lastImp = imports[imports.length - 1];
      // position after last import in the *new* text: imports precede all edits normally
      const endPos = lastImp.getEnd();
      if (edits.every((e) => e.start >= endPos)) out = out.slice(0, endPos) + "\n" + imp + out.slice(endPos);
      else out = imp + "\n" + out;
    } else {
      // after leading comments
      const first = sf.statements[0];
      const at = first ? first.getStart(sf) : 0;
      out = out.slice(0, at) + imp + "\n" + out.slice(at);
    }
  }
  if (!dry) fs.writeFileSync(abs, out);
  return edits.length;
}

function containsJsx(n) {
  let found = false;
  (function f(x) { if (found) return; if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x) || ts.isJsxFragment(x)) { found = true; return; } ts.forEachChild(x, f); })(n);
  return found;
}
function isSimpleExpr(n) {
  // values that read as a word in a sentence: identifiers, property chains, calls, arithmetic, template strings, conditionals of strings
  return !ts.isArrowFunction(n) && !ts.isFunctionExpression(n) && !ts.isObjectLiteralExpression(n) && !ts.isArrayLiteralExpression(n);
}

let total = 0;
for (const f of files) {
  const n = processFile(f);
  total += n;
  console.error(`${n}\t${f}`);
}
fs.writeFileSync(path.join(process.env.I18N_REPORT_DIR || ".", "i18n-report.json"), JSON.stringify(report, null, 1));
console.error("edits", total, "skipped", report.skipped.length);
