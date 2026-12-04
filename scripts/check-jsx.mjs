#!/usr/bin/env node
// Static checks for ExtendScript (ES3) host files: syntax + forbidden ES5+/browser APIs.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const dirs = [path.join(root, "app/jsx"), path.join(root, "shell")];
const rules = [
  [/\b(let|const)\s+[A-Za-z_$]/, "let/const are not ES3"],
  [/=>/, "arrow functions are not ES3"],
  [/`/, "template literals are not ES3"],
  [/\bclass\s+[A-Z]/, "classes are not ES3"],
  [/\.(forEach|map|filter|reduce|some|every|find|includes)\s*\(/, "Array ES5+ methods are unavailable in ExtendScript"],
  [/\bJSON\./, "JSON is unavailable in ExtendScript; use LumoHost.json"],
  [/\.trim\s*\(/, "String.trim is unavailable; use LumoHost.util.trim"],
  [/\bObject\.(keys|assign|create|defineProperty)\b/, "Object ES5 helpers are unavailable"],
  [/[\[{,]\s*\n?\s*[\]}]/, null]
];

let problems = 0;
for (const dir of dirs) {
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".jsx"))) {
    const file = path.join(dir, f);
    const src = fs.readFileSync(file, "utf8");
    if (/[^\x00-\x7f]/.test(src)) { problems++; console.error(`${f}: contains non-ASCII characters (run scripts/asciify-jsx.py)`); }
    try { new vm.Script(src, { filename: file }); }
    catch (e) { problems++; console.error(`${f}: syntax error: ${e.message}`); continue; }
    const code = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");
    code.split("\n").forEach((line, i) => {
      for (const [re, msg] of rules) {
        if (!msg) continue;
        if (re.test(line)) {
          // allow .indexOf on strings is fine; array indexOf is caught by review (no rule)
          problems++;
          console.error(`${f}:${i + 1}: ${msg}\n    ${line.trim()}`);
        }
      }
    });
    // trailing commas in object/array literals break ExtendScript
    const trailing = /,\s*[\]}]/g;
    let m;
    while ((m = trailing.exec(code))) {
      const ln = code.slice(0, m.index).split("\n").length;
      problems++;
      console.error(`${f}:${ln}: trailing comma`);
    }
  }
}
if (problems) { console.error(`\n${problems} problem(s)`); process.exit(1); }
console.log("ExtendScript check passed");
