// node --test tests/stream.test.cjs （Node.js 18+）
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const event = { addListener() {} };
const context = vm.createContext({
  importScripts() {},
  chrome: {
    runtime: { onInstalled: event, onConnect: event, onMessage: event },
    contextMenus: { onClicked: event },
  },
  TextDecoderStream,
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "../background.js"), "utf8"), context);

async function read(body, type = "text/event-stream", ollama = false) {
  context.fetch = async () => new Response(body, { headers: { "Content-Type": type } });
  let result = "";
  await context.streamAnswer({ ollama }, "test", null, chunk => { result += chunk; }, "test");
  return result;
}

test("逐字节分片、中文和无末尾换行的 SSE", async () => {
  const input = ': keepalive\r\ndata: {"choices":[{"delta":{"content":"正确"}}]}\r\n\r\ndata: [DONE]';
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(input)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  assert.equal(await read(stream), "正确");
});

test("普通 JSON 和本地 Ollama", async () => {
  assert.equal(await read('{"choices":[{"message":{"content":"B"}}]}', "application/json"), "B");
  assert.equal(await read('{"response":"甲"}\n{"response":"乙","done":true}', "application/x-ndjson", true), "甲乙");
});

test("拒绝断流和被截断的答案", async () => {
  await assert.rejects(read('data: {"choices":[{"delta":{"content":"A"}}]}'), /提前结束/);
  await assert.rejects(read('data: {"choices":[{"finish_reason":"length"}]}'), /长度/);
});

test("拒绝空答案、无效结构和没有正文的响应", async () => {
  for (const body of ['{"choices":[]}', '{"choices":[{"message":{"content":{"text":"A"}}}]}', 'null', null]) {
    await assert.rejects(read(body, "application/json"), /有效答案|格式异常/);
  }
});
