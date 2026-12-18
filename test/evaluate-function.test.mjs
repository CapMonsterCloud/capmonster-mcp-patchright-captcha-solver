// Regression test: browser_evaluate with `function` must CALL the function.
//
// Before, `function: "() => 1"` was only evaluated, so it returned the
// function object itself, which serializes to `undefined`. The deprecated
// `script` and the `expression` forms keep evaluating a plain expression.
import { BrowserManager } from "../dist/browser/manager.js";
import { handleTool } from "../dist/tools/handlers.js";

const readText = (res) => res?.content?.[0]?.text;

const results = [];
const check = (name, cond) => {
  results.push([name, cond]);
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}`);
};

const mgr = new BrowserManager();
try {
  await handleTool(mgr, "browser_start", { headless: true });
  await handleTool(mgr, "browser_navigate", { url: "about:blank" });
  const ev = async (a) => readText(await handleTool(mgr, "browser_evaluate", a));

  check("arrow function is called", (await ev({ function: "() => 1 + 1" })) === "2");
  check("function with a block body is called", (await ev({ function: "() => { return 'x' + 5; }" })) === "x5");
  check("classic function expression is called", (await ev({ function: "function () { return 7; }" })) === "7");
  check("async function is awaited", (await ev({ function: "async () => { await Promise.resolve(); return 'done'; }" })) === "done");
  check("function receives args", (await ev({ function: "(a) => a.n * 2", args: { n: 21 } })) === "42");
  check("function reads the page", (await ev({ function: "() => document.title + '|' + location.href" })) === "|about:blank");
  check("function in the main world", (await ev({ function: "() => (window.__m = 5, window.__m)", world: "main" })) === "5");
  check("a plain value in `function` is still returned", (await ev({ function: "1 + 1" })) === "2");
  check("expression is unchanged", (await ev({ expression: "2 + 3" })) === "5");
  check("deprecated script is only evaluated", (await ev({ script: "4 + 4" })) === "8");
} finally {
  await handleTool(mgr, "browser_close", {}).catch(() => {});
}

const failed = results.filter(([, ok]) => !ok);
if (failed.length) {
  console.error(`\nevaluate-function test FAILED (${failed.length}/${results.length})`);
  process.exit(1);
}
console.log(`\nAll evaluate-function checks passed (${results.length})`);
