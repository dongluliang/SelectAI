// 需要 Playwright。默认测试 Edge；传入 Chrome for Testing 路径可测试指定版本。
// node tests/stability.cjs [chrome | Chrome for Testing 的可执行文件路径]
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("连续答题、异常恢复和取消", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-stability-"));
  const calls = [];
  const server = http.createServer((req, res) => {
    if (req.method !== "POST") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end('<p id="q" style="font:18px/3 Arial">Test</p>');
    }
    let body = "";
    req.on("data", part => { body += part; });
    req.on("end", () => {
      const n = parseInt(JSON.parse(body).messages[1].content, 10);
      calls.push(n);
      if (n === 13) return res.writeHead(429).end();
      if (n === 16) return res.writeHead(200, { "Content-Type": "application/json" }).end("{");
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = content => res.write("data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\r\n\r\n");
      send("答案");
      if (n === 15) return res.end();
      if (n === 19) return; // 测试中主动停止后台
      setTimeout(() => {
        send(String(n));
        res.end("data: [DONE]\n\n");
      }, n === 22 ? 900 : 50);
    });
  });
  let ctx;
  t.after(async () => {
    await ctx?.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const file of ["manifest.json", "compat.js", "background.js", "content.js", "panel.js", "options.js", "options.html", "icons"]) {
    fs.cpSync(path.join(__dirname, "..", file), path.join(dir, file), { recursive: true });
  }
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://localhost:" + server.address().port;
  const browser = process.argv[2] || "msedge";
  const installedChrome = browser === "chrome";
  ctx = await chromium.launchPersistentContext("", {
    ...(installedChrome || browser === "msedge" ? { channel: browser } : { executablePath: browser }),
    headless: true, viewport: { width: 960, height: 600 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: installedChrome ? ["--enable-unsafe-extension-debugging"] :
      ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  if (installedChrome) {
    const session = await ctx.browser().newBrowserCDPSession();
    await session.send("Extensions.loadUnpacked", { path: dir });
  }
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", { timeout: 8000 });
  await worker.evaluate(url => chrome.storage.local.set({
    defaultModel: "custom", custom: { url: url + "/v1/chat/completions", model: "mock" },
    panelTransparency: 35,
  }), url);
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  await page.goto(url);
  t.diagnostic(await page.evaluate(() => navigator.userAgent));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("ServiceWorker.enable");
  const panel = page.locator("#ai-query-panel");
  const errors = { 13: "请求受限", 15: "连接提前结束", 16: "格式异常", 19: "连接已断开" };
  async function select(n) {
    const text = n === 17 ? "【判断】太阳是恒星。" : n === 18 ? "选项 A 正确 B 错误" : "选择正确答案？";
    await page.evaluate(q => { document.querySelector("#q").textContent = q; }, n + ". " + text);
    await page.mouse.move(9, 40);
    await page.mouse.down();
    await page.mouse.move(500, 40, { steps: 3 });
    await page.mouse.up();
  }
  for (let n = 1; n <= 25; n++) {
    await select(n);
    await panel.locator(".question").filter({ hasText: new RegExp("^" + n + "[.]") }).waitFor();
    if (n === 19) {
      await panel.locator(".answer").filter({ hasText: "答案" }).waitFor();
      await cdp.send("ServiceWorker.stopAllWorkers");
    }
    if (n === 22) continue; // 下一题必须取消仍在进行的请求
    await panel.locator(errors[n] ? ".error" : ".answer").filter({ hasText: errors[n] || "答案" + n }).waitFor();
    if (n === 11) {
      for (let i = 0; i < 2; i++) {
        await panel.evaluate(el => el.remove());
        await panel.waitFor({ timeout: 1500 });
      }
    }
    assert.equal(await panel.locator("main").count(), 1);
    assert.equal(await panel.locator("section").evaluate(el => getComputedStyle(el).opacity), "0.65");
    if (n === 20) await page.reload();
    if (n === 21) {
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "detached" });
    }
  }
  await select(26);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(550);
  assert.equal(await panel.count(), 0);
  assert.deepEqual(calls, Array.from({ length: 25 }, (_, i) => i + 1));
});
