// Lists every Arabic key used with t()/tr() in src (the English dictionary must have each one).
// Usage: node scripts/i18n-keys.cjs [out.json]
const fs = require("fs"), path = require("path");
const root = path.resolve(__dirname, "..");

function walk(d, out = []) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(f.name)) out.push(p);
  }
  return out;
}

/** Map of key → first file:line that uses it. */
function keys() {
  const found = new Map();
  for (const f of walk(path.join(root, "src"))) {
    if (/[\\/]i18n[\\/]/.test(f) || /[\\/]i18n\.ts$/.test(f)) continue;
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/(?<![\w.])(?:t|tr)\(\s*("(?:[^"\\\n]|\\.)*")/g)) {
      const k = JSON.parse(m[1]);
      if (!/[؀-ۿ]/.test(k) || found.has(k)) continue;
      const line = s.slice(0, m.index).split("\n").length;
      found.set(k, `${path.relative(root, f).replace(/\\/g, "/")}:${line}`);
    }
  }
  return found;
}
module.exports = { keys };

if (require.main === module) {
  const k = [...keys().keys()];
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(k));
  console.log(k.length);
}
