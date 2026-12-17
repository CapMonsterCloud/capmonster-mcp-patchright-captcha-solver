// Regression test for the `args_file` parameter of browser_evaluate and
// browser_run_code_unsafe.
//
// The point: a large value (a solved-captcha token) goes from a JSON file on
// disk into the page as the variable `args`, without passing through the
// model's output. The test proves the value arrives byte for byte in both
// worlds, and that bad input is rejected without leaking the file's content.
import { rm, writeFile } from "node:fs/promises";
import { BrowserManager } from "../dist/browser/manager.js";
import { handleTool } from "../dist/tools/handlers.js";

const readText = (res) => res?.content?.[0]?.text;

const results = [];
const check = (name, cond) => {
  results.push([name, cond]);
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}`);
};

// A call either throws or returns an error result; report the message in both cases.
async function errorOf(fn) {
  try {
    const res = await fn();
    return res?.isError ? String(readText(res)) : null;
  } catch (e) {
    return String(e?.message ?? e);
  }
}

const FILE = "./test-args-file.json";
const BAD = "./test-args-file-bad.json";
const BIG = "./test-args-file-big.json";

// ~10 KB deterministic token-like string with characters that are easy to corrupt.
const token = Array.from({ length: 10_000 }, (_, i) => "AaBbCc0123_-/+=\\\"'`"[(i * 7) % 20]).join("");
const SECRET = "SECRET-LEAK-CHECK-9f3a";

const mgr = new BrowserManager();
try {
  await writeFile(FILE, JSON.stringify({ solution: { token }, n: 2 }));
  await writeFile(BAD, `not json ${SECRET}`);
  await writeFile(BIG, `"${"x".repeat(1_100_000)}"`);

  await handleTool(mgr, "browser_start", { headless: true });
  await handleTool(mgr, "browser_navigate", { url: "about:blank" });

  // run_code_unsafe, isolated world: value arrives intact.
  const r1 = readText(await handleTool(mgr, "browser_run_code_unsafe", {
    script: "return args.solution.token === " + JSON.stringify(token) + " && args.n === 2",
    args_file: FILE,
  }));
  check("run_code_unsafe: token arrives byte for byte (isolated)", r1 === "true");

  // run_code_unsafe, main world: the code can call a page-defined callback with the token.
  await handleTool(mgr, "browser_evaluate", {
    expression: "(window.cbGot = null, window.cb = t => { window.cbGot = t; return t.length; }, true)",
    world: "main",
  });
  const r2 = readText(await handleTool(mgr, "browser_run_code_unsafe", {
    script: "return window.cb(args.solution.token)",
    args_file: FILE,
    world: "main",
  }));
  check("run_code_unsafe: main-world callback gets the token", r2 === String(token.length));
  const got = readText(await handleTool(mgr, "browser_evaluate", { expression: "window.cbGot === " + JSON.stringify(token), world: "main" }));
  check("callback received exactly the token", got === "true");

  // evaluate with args_file: expression and function/script forms.
  const r3 = readText(await handleTool(mgr, "browser_evaluate", {
    expression: "args.solution.token.length",
    args_file: FILE,
  }));
  check("evaluate: expression sees args from file", r3 === String(token.length));
  const r4 = readText(await handleTool(mgr, "browser_evaluate", {
    script: "args.n + 1",
    args_file: FILE,
  }));
  check("evaluate: script sees args from file", r4 === "3");

  // evaluate with inline args.
  const r5 = readText(await handleTool(mgr, "browser_evaluate", { expression: "args.a * 2", args: { a: 21 } }));
  check("evaluate: inline args work", r5 === "42");

  // Old calls without args still work.
  const r6 = readText(await handleTool(mgr, "browser_evaluate", { expression: "1 + 1" }));
  check("evaluate without args unchanged", r6 === "2");
  const r7 = readText(await handleTool(mgr, "browser_run_code_unsafe", { script: "return args[0] + args[1]", args: [1, 2] }));
  check("run_code_unsafe with inline args unchanged", r7 === "3");

  // Rejections: both params, missing file, not JSON, too big. None may leak file content.
  const eBoth = await errorOf(() => handleTool(mgr, "browser_run_code_unsafe", { script: "return 1", args: [1], args_file: FILE }));
  check("args and args_file together are rejected", !!eBoth && /not both/.test(eBoth));
  const eBothEval = await errorOf(() => handleTool(mgr, "browser_evaluate", { expression: "1", args: 1, args_file: FILE }));
  check("evaluate: args and args_file together are rejected", !!eBothEval && /not both/.test(eBothEval));
  const eMissing = await errorOf(() => handleTool(mgr, "browser_run_code_unsafe", { script: "return 1", args_file: "./no-such-file.json" }));
  check("missing file is rejected", !!eMissing && /cannot read/.test(eMissing));
  const eBad = await errorOf(() => handleTool(mgr, "browser_run_code_unsafe", { script: "return 1", args_file: BAD }));
  check("non-JSON file is rejected", !!eBad && /not valid JSON/.test(eBad));
  check("error for non-JSON file does not contain the file content", !!eBad && !eBad.includes(SECRET));
  const eBig = await errorOf(() => handleTool(mgr, "browser_run_code_unsafe", { script: "return 1", args_file: BIG }));
  check("file over 1 MB is rejected", !!eBig && /limit/.test(eBig));
} finally {
  await handleTool(mgr, "browser_close", {}).catch(() => {});
  await rm(FILE, { force: true });
  await rm(BAD, { force: true });
  await rm(BIG, { force: true });
}

const failed = results.filter(([, ok]) => !ok);
if (failed.length) {
  console.error(`\nargs-file test FAILED (${failed.length}/${results.length})`);
  process.exit(1);
}
console.log(`\nAll args-file checks passed (${results.length})`);
