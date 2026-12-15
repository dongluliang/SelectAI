importScripts("compat.js");

// 注册右键菜单
chrome.runtime.onInstalled.addListener(() => {
  // 一级菜单：AI问答
  chrome.contextMenus.create({
    id: "ai-query",
    title: "AI问答",
    contexts: ["selection"],
  });

  for (const [id, title] of [
    ["xing", "星辰 Xing4.1"],
    ["deepseek", "DeepSeek V4 Pro"],
    ["custom", "自定义模型"],
  ]) {
    chrome.contextMenus.create({ id, title, parentId: "ai-query", contexts: ["selection"] });
  }
  importXingKey().catch(() => console.warn("无法导入星辰密钥，请检查本地配置。"));
});

// 只导入一次，避免重新加载时覆盖用户后来修改或清空的密钥。
async function importXingKey() {
  const saved = await chromeCall(cb => chrome.storage.local.get(["xingKeyImported", "xingKey"], cb));
  if (saved.xingKeyImported || saved.xingKey !== undefined) return;
  const response = await fetch(chrome.runtime.getURL("xing.local.json")).catch(() => null);
  if (!response?.ok) return;
  const { xingKey } = await response.json();
  if (typeof xingKey === "string" && xingKey.trim()) {
    await chromeCall(cb => chrome.storage.local.set({ xingKey: xingKey.trim(), xingKeyImported: true }, cb));
  }
}

// 监听右键菜单点击事件
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!info.selectionText) return;
  const apiType = info.menuItemId;
  if (apiType === "ai-query") return;

  askQuestion(tab, apiType, info.selectionText).catch(error => console.warn("无法显示答题窗", error));
});

function readModelSettings() {
  return chromeCall(cb => chrome.storage.local.get(["xingKey", "deepseekKey", "custom", "useOllama", "localModel"], cb));
}

function isConfigured(model, settings) {
  if (model === "xing") return !!settings.xingKey?.trim();
  if (model === "deepseek") return !!settings.deepseekKey?.trim();
  if (model !== "custom") return false;
  if (settings.useOllama) return !!settings.localModel?.trim();
  return !!(settings.custom?.url?.trim() && settings.custom?.model?.trim());
}

async function askQuestion({ id: tabId }, apiType, text) {
  const send = () => chromeCall(cb => chrome.tabs.sendMessage(tabId,
    { type: "ai-answer", apiType, text }, { frameId: 0 }, cb));
  try {
    await send();
  } catch (error) {
    // 扩展更新前打开的标签页可能尚未加载答题窗。
    if (!error.message.includes("Receiving end does not exist")) throw error;
    await chromeCall(cb => chrome.scripting.executeScript({
      target: { tabId, allFrames: true }, files: ["compat.js", "panel.js"],
    }, cb));
    await send();
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message !== "available-models") return;
  readModelSettings().then(settings => {
    reply(Object.keys(getProviders(settings)).filter(id => isConfigured(id, settings)));
  }).catch(() => reply(null));
  return true;
});

function getProviders(settings) {
  return {
    xing: {
      url: "https://api-maas.teleai.com.cn/v1/chat/completions",
      model: "Xing4.1-Preview", key: settings.xingKey,
      extra: { chat_template_kwargs: { enable_thinking: false } },
    },
    deepseek: {
      url: "https://api.deepseek.com/chat/completions",
      model: "deepseek-v4-pro", key: settings.deepseekKey,
      extra: { thinking: { type: "disabled" } },
    },
    custom: settings.useOllama
      ? { url: "http://localhost:11434/api/generate", model: settings.localModel, ollama: true }
      : settings.custom,
  };
}

// 每个回答或解析独立传输，密钥仅由后台读取。
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "ai-stream") return;
  const controller = new AbortController();
  let disconnected = false;
  port.onDisconnect.addListener(() => {
    disconnected = true;
    controller.abort();
  });
  port.onMessage.addListener(async function start({ apiType, text, explain }) {
    port.onMessage.removeListener(start);
    let timeout;
    let timedOut = false;
    function resetTimeout() {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 28000);
    }
    resetTimeout();
    try {
      const settings = await readModelSettings();
      if (disconnected) return;
      if (timedOut) throw new Error("请求超时");
      if (!isConfigured(apiType, settings)) {
        port.postMessage({ error: "该模型未配置，请在插件设置中填写后重试。" });
        return;
      }
      const provider = getProviders(settings)[apiType];
      port.postMessage({ model: provider.model });
      const instruction = explain
        ? "请根据题目和已有答案逐题给出简短解析，说明关键依据。如发现答案有误，请明确指出并纠正。"
        : answerInstruction;
      await streamAnswer(provider, text, controller.signal, chunk => {
        resetTimeout();
        port.postMessage({ chunk });
      }, instruction);
      if (!disconnected) port.postMessage({ done: true });
    } catch (error) {
      if (disconnected) return;
      if (timedOut) port.postMessage({ error: "请求超时，请重试。" });
      else if (!controller.signal.aborted) {
        const message = error instanceof TypeError ? "无法连接模型，请检查网络或本地服务。" :
          error instanceof SyntaxError ? "模型返回格式异常，请检查接口。" : error.message;
        port.postMessage({ error: message });
      }
    } finally {
      clearTimeout(timeout);
    }
  });
});

const answerInstruction = "请直接给出答案，无需解释。若有多道题，按原顺序逐题作答，每题一行，保留原题号，无题号则从 1 开始编号。不要漏题，无法确定的题目标注不确定。";

async function streamAnswer({ url, model, key, extra, ollama }, text, signal, emit, instruction) {
  const headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const payload = ollama
    ? { prompt: `${instruction}\n\n${text}`, options: { temperature: 0.7, top_p: 0.9, num_predict: 1024 } }
    : { messages: [{ role: "system", content: instruction }, { role: "user", content: text }], ...extra };
  const response = await fetch(url, {
    method: "POST", headers, signal,
    body: JSON.stringify({ model, stream: true, ...payload }),
  });
  if ([401, 403].includes(response.status)) throw new Error("鉴权失败，请检查 API Key 和模型权限。");
  if (response.status === 402) throw new Error("账户余额不足，请检查 API 账户。");
  if (response.status === 429) throw new Error("请求受限，请稍后重试。");
  if (!response.ok) throw new Error(`请求失败（HTTP ${response.status}）。`);
  if (!response.body) throw new Error("未收到有效答案，请重试。");

  let hasAnswer = false;
  function consume(data) {
    if (!data || typeof data !== "object") throw new Error("模型返回格式异常，请检查接口。");
    if (data.error) throw new Error("模型返回错误，请检查配置。");
    const choice = data.choices?.[0];
    const chunk = ollama ? data.response : choice?.delta?.content ?? choice?.message?.content;
    if (chunk != null && typeof chunk !== "string") throw new Error("模型返回格式异常，请检查接口。");
    if (chunk) {
      if (chunk.trim()) hasAnswer = true;
      emit(chunk);
    }
    if (choice?.finish_reason === "length" || data.done_reason === "length") {
      throw new Error("达到输出长度限制，回答可能不完整。");
    }
    return data.done || choice?.finish_reason || choice?.message;
  }

  function complete() {
    if (!hasAnswer) throw new Error("未收到有效答案，请重试。");
  }

  if (!ollama && response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    consume(await response.json());
    return complete();
  }

  // SSE 和 Ollama 的逐行 JSON 都可能跨网络分片，包括中文字符。
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += value ?? "";
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop();
      for (const line of lines) {
        const raw = line.trim().replace(/^data:\s*/, "");
        if (raw === "[DONE]") return complete();
        if (!raw.startsWith("{")) continue;
        if (consume(JSON.parse(raw))) return complete();
      }
      if (done) break;
    }
    throw new Error("连接提前结束，回答可能不完整。");
  } finally {
    await reader.cancel().catch(() => {});
  }
}
