const form = document.querySelector("form");
const defaultModel = document.getElementById("defaultModel");
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.defaultModel) {
    defaultModel.value = changes.defaultModel.newValue ?? "xing";
  }
});
const key = document.getElementById("key");
const deepseek = document.getElementById("deepseek");
const endpoint = document.getElementById("url");
const model = document.getElementById("model");
const localModel = document.getElementById("localModel");
const localSettings = document.getElementById("localSettings");
const mode = document.getElementById("mode");
function updateMode() {
  const local = mode.value === "ollama";
  const apiFields = document.getElementById("apiFields");
  const localFields = document.getElementById("localFields");
  apiFields.hidden = apiFields.disabled = local;
  localFields.hidden = localFields.disabled = !local;
  document.getElementById("modeLabel").textContent = mode.selectedOptions[0].text;
  if (local && localSettings.open) loadLocalModels();
}
mode.onchange = localSettings.ontoggle = updateMode;

async function loadLocalModels() {
  const list = document.getElementById("installedModels");
  list.replaceChildren();
  localModel.placeholder = "正在读取 Ollama 模型…";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch("http://localhost:11434/api/tags", { signal: controller.signal });
    if (!response.ok) throw new Error(response.status);
    const { models } = await response.json();
    for (const { name } of models) list.append(new Option(name, name));
    localModel.placeholder = models.length ? "选择或输入已安装的模型名称" : "未找到模型，可手动输入";
  } catch {
    localModel.placeholder = "无法连接 Ollama，可手动输入";
  } finally {
    clearTimeout(timer);
  }
}
const customKey = document.getElementById("customKey");
const menu = document.getElementById("menu");
const statusText = document.querySelector("output");
const transparency = document.getElementById("transparency");
const percent = document.getElementById("percent");
const sample = document.getElementById("sample");
const opacityStatus = document.getElementById("opacityStatus");
chrome.storage.local.get("lastPanelIssue", ({ lastPanelIssue }) => {
  if (!lastPanelIssue) return;
  const issue = document.getElementById("lastIssue");
  issue.hidden = false;
  issue.textContent = `最近异常 · ${new Date(lastPanelIssue.time).toLocaleString()} · ${lastPanelIssue.message}`;
});

function previewTransparency() {
  percent.textContent = transparency.value + "%";
  sample.style.opacity = 1 - transparency.valueAsNumber / 100;
}

transparency.oninput = async () => {
  previewTransparency();
  const value = transparency.valueAsNumber;
  try {
    await chromeCall(cb => chrome.storage.local.set({ panelTransparency: value }, cb));
    if (value === transparency.valueAsNumber) opacityStatus.textContent = "透明度已自动保存";
  } catch {
    opacityStatus.textContent = "透明度未保存，请重新拖动滑块";
  }
};

chrome.storage.local.get(["defaultModel", "xingKey", "deepseekKey", "custom", "useOllama", "localModel", "restoreMenu", "panelTransparency"], settings => {
  defaultModel.value = settings.defaultModel ?? "xing";
  transparency.value = settings.panelTransparency ?? 0;
  previewTransparency();
  mode.value = settings.useOllama ? "ollama" : "api";
  updateMode();
  localModel.value = settings.localModel || "";
  key.value = settings.xingKey || "";
  deepseek.value = settings.deepseekKey || "";
  endpoint.value = settings.custom?.url || "";
  model.value = settings.custom?.model || "";
  customKey.value = settings.custom?.key || "";
  menu.checked = settings.restoreMenu ?? true;
});

form.oninput = () => { statusText.textContent = ""; };
form.onsubmit = async event => {
  event.preventDefault();
  statusText.classList.remove("success");
  const custom = { url: endpoint.value.trim(), model: model.value.trim(), key: customKey.value.trim() };
  const useOllama = mode.value === "ollama";
  if (useOllama && !localModel.value.trim()) {
    statusText.textContent = "请选择或输入本地模型名称。";
    return;
  }
  if (!useOllama && (custom.url || custom.model || custom.key) && (!custom.url || !custom.model)) {
    statusText.textContent = "请同时填写接口地址和模型名称。";
    return;
  }
  try {
    if (!useOllama && custom.url) {
      const url = new URL(custom.url);
      if (!["https:", "http:"].includes(url.protocol) || !url.hostname || url.username || url.password) {
        statusText.textContent = "请输入有效的 HTTP 或 HTTPS 接口地址。";
        return;
      }
      if (/^\/$|\/v1\/?$/.test(url.pathname)) {
        url.pathname = url.pathname.replace(/\/$/, "") + "/chat/completions";
      }
      custom.url = url.href;
      const allowed = await chromeCall(cb => chrome.permissions.request({ origins: [url.protocol + "//" + url.hostname + "/*"] }, cb));
      if (!allowed) {
        statusText.textContent = "未保存，请允许访问自定义接口所在的网站。";
        return;
      }
    }
    await chromeCall(cb => chrome.storage.local.set({
      defaultModel: defaultModel.value,
      useOllama,
      ...(useOllama ? { localModel: localModel.value.trim() } : { custom }),
      xingKey: key.value.trim(), deepseekKey: deepseek.value.trim(), restoreMenu: menu.checked,
    }, cb));
    endpoint.value = custom.url;
    statusText.classList.add("success");
    statusText.textContent = "已保存";
  } catch (error) {
    statusText.textContent = "保存失败：" + error.message;
  }
};
