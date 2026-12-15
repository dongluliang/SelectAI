let answerPanel;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.defaultModel) {
    const select = answerPanel?.list.querySelector("select");
    if (select) markDefault(select, changes.defaultModel.newValue ?? "xing");
  }
  if (area === "local" && changes.panelTransparency && answerPanel) {
    answerPanel.section.style.opacity = 1 - (changes.panelTransparency.newValue ?? 0) / 100;
  }
});
const activeAnswers = new Set();
let questionVersion = 0;

function recordIssue(message) {
  if (chrome.runtime.id) {
    chrome.storage.local.set({ lastPanelIssue: { time: Date.now(), message } });
  }
}

function closeAnswers() {
  questionVersion++;
  clearTimeout(selectionTimer);
  lastSelection = "";
  if (!answerPanel) return;
  for (const cancel of activeAnswers) cancel();
  answerPanel.observer.disconnect();
  window.removeEventListener("resize", answerPanel.layout);
  answerPanel.host.remove();
  answerPanel = null;
}

window.addEventListener("keydown", event => {
  if (event.key === "Escape" && !event.isComposing) closeAnswers();
}, true);

function createPanel({ panelBounds = {}, panelDark = false }) {
  const host = document.createElement("div");
  host.id = "ai-query-panel";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      :host { all:initial; position:fixed; z-index:2147483647; font:14px/1.6 "Segoe UI","Microsoft YaHei",sans-serif; }
      section { --bg:#fff; --ink:#193638; --muted:#546e70; --accent:#006e60; --card:#ecf8f4; --line:#dce9e7;
        background:var(--bg); color:var(--ink); box-shadow:0 12px 42px #103d4030,0 0 0 1px #103d4014;
        border-radius:16px; overflow:hidden; display:flex; flex-direction:column; }
      section.dark { --bg:#162326; --ink:#effaf7; --muted:#afc6c7; --accent:#8ce6cb; --card:#213b3b; --line:#365052; color-scheme:dark; }
      header, .meta { display:flex; align-items:center; gap:8px; }
      header { flex:none; padding:9px 12px 9px 16px; color:white; background:#103d40; font-weight:600;
        cursor:grab; touch-action:none; user-select:none; }
      header:active { cursor:grabbing; }
      header::before { content:"⠿"; color:#99d5c9; font-size:18px; }
      header span, b { flex:1; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
      button { background:transparent; border:0; padding:5px 8px; border-radius:7px; cursor:pointer; font:inherit; color:inherit; }
      button:hover { background:#849f9e33; }
      header button { font:13px/20px "Microsoft YaHei",sans-serif; }
      #close { font:22px/20px Arial; }
      .list { overflow:auto; overscroll-behavior:contain; padding-bottom:8px; }
      main { padding:14px 16px; }
      p { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; }
      .question { max-height:18vh; overflow:auto; color:var(--muted); margin-bottom:10px; }
      article { background:var(--card); border-radius:11px; padding:10px 13px 13px; }
      .meta { font-size:12px; color:var(--accent); margin-bottom:5px; }
      time { color:var(--muted); font-variant-numeric:tabular-nums; }
      .copy { background:var(--bg); font-weight:600; }
      button:disabled { opacity:.5; cursor:default; }
      .tools, .actions { display:flex; align-items:center; flex-wrap:wrap; gap:6px; font-size:12px; color:var(--accent); }
      .tools { margin:8px 0; }
      select { flex:1; min-width:96px; font:inherit; padding:6px; color:var(--ink); background:var(--bg); border:1px solid var(--line); border-radius:7px; }
      .compare { background:var(--accent); color:var(--bg); font-weight:600; }
      .actions { margin:8px 0 -5px -7px; }
      .analysis { border-top:1px solid var(--line); margin-top:10px; padding-top:8px; font-size:13px; }
      .summary:not(:empty) { color:var(--accent); font-size:13px; margin:8px 0; }
      .summary.different, .error { color:#a74521; }
      .dark .summary.different, .dark .error { color:#ffb88e; }
      article + article { margin-top:8px; }
      .answer { font-size:15px; user-select:text; }
      .error { font-size:13px; }
      .grip { position:absolute; bottom:2px; right:2px; width:20px; height:20px; cursor:nwse-resize; touch-action:none; }
      .grip.left { left:2px; right:auto; transform:scaleX(-1); cursor:nesw-resize; }
      .grip::after { content:""; position:absolute; right:5px; bottom:5px; width:10px; height:10px;
        background:linear-gradient(135deg,transparent 40%,var(--muted) 41% 50%,transparent 51% 65%,var(--muted) 66% 75%,transparent 76%); }
    </style>
    <section aria-label="AI 答题">
      <header title="拖动标题栏移动窗口"><span>AI 答题</span><button id="theme"></button><button id="close" aria-label="关闭" title="关闭 (Esc)">×</button></header>
      <div class="list"></div>
      <div class="grip left" title="拖动调整大小"></div>
      <div class="grip" title="拖动调整大小"></div>
    </section>`;
  const section = root.querySelector("section");
  const list = root.querySelector(".list");
  const theme = root.querySelector("#theme");
  function setTheme(dark) {
    section.classList.toggle("dark", dark);
    theme.textContent = dark ? "浅色" : "深色";
    theme.title = "切换至" + theme.textContent + "模式";
  }
  setTheme(panelDark);
  theme.onclick = () => {
    const dark = !section.classList.contains("dark");
    setTheme(dark);
    chrome.storage.local.set({ panelDark: dark });
  };
  root.querySelector("#close").onclick = closeAnswers;
  document.documentElement.append(host);

  const bounds = panelBounds;
  function layout() {
    const w = Math.min(bounds.width ?? 374, innerWidth - 16);
    const h = Math.min(bounds.height ?? 200, innerHeight - 16);
    const x = Math.max(8, Math.min(bounds.x ?? innerWidth - w - 14, innerWidth - w - 8));
    const y = Math.max(8, Math.min(bounds.y ?? 14, innerHeight - h - 8));
    Object.assign(host.style, { left: x + "px", top: y + "px", width: w + "px" });
    section.style.height = bounds.height ? h + "px" : "auto";
    section.style.maxHeight = innerHeight - y - 8 + "px";
  }
  layout();
  window.addEventListener("resize", layout);
  function bindDrag(handle, edge) {
    handle.onpointerdown = event => {
      if (event.button !== 0 || event.target.closest("button")) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      const rect = section.getBoundingClientRect();
      handle.onpointermove = move => {
        const dx = move.clientX - event.clientX;
        const dy = move.clientY - event.clientY;
        if (edge) {
          const left = edge === "left";
          const maxWidth = left ? rect.right - 8 : innerWidth - rect.left - 8;
          bounds.width = Math.min(maxWidth, Math.max(280, rect.width + (left ? -dx : dx)));
          bounds.height = Math.min(innerHeight - rect.top - 8, Math.max(160, rect.height + dy));
          bounds.x = left ? rect.right - bounds.width : rect.x;
          bounds.y = rect.y;
        } else {
          bounds.x = Math.max(8, Math.min(rect.x + dx, innerWidth - rect.width - 8));
          bounds.y = Math.max(8, Math.min(rect.y + dy, innerHeight - rect.height - 8));
        }
        layout();
      };
      handle.onlostpointercapture = () => {
        handle.onpointermove = null;
        chrome.storage.local.set({ panelBounds: bounds });
      };
    };
  }
  bindDrag(root.querySelector("header"));
  bindDrag(root.querySelector(".grip.left"), "left");
  bindDrag(root.querySelector(".grip:not(.left)"), "right");
  // 复用原节点，不重复请求。限制连续重绘，防止与页面形成无限循环。
  let recentRemovals = [];
  const observer = new MutationObserver(() => {
    if (host.isConnected || answerPanel?.host !== host) return;
    const now = performance.now();
    recentRemovals = recentRemovals.filter(time => now - time < 1000);
    if (recentRemovals.length >= 3) {
      recordIssue("页面反复移除答题窗，已暂停恢复，请重新选题");
      closeAnswers();
      return;
    }
    recentRemovals.push(now);
    document.documentElement.append(host);
    if (recentRemovals.length === 1) recordIssue("页面更新时答题窗被移除，已恢复");
  });
  return { host, list, section, layout, observer };
}

async function copyAnswer(button, text) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "已复制";
  } catch {
    // 普通 HTTP 页面可能没有 navigator.clipboard，保留原网页的选区。
    let copied = false;
    function onCopy(event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      event.clipboardData.setData("text/plain", text);
      copied = true;
    }
    window.addEventListener("copy", onCopy, true);
    try {
      document.execCommand("copy");
    } finally {
      window.removeEventListener("copy", onCopy, true);
      button.textContent = copied ? "已复制" : "请手动复制";
    }
  }
  setTimeout(() => { button.textContent = "复制"; }, 1600);
}

const modelLabels = { xing: "星辰 Xing4.1", deepseek: "DeepSeek V4 Pro", custom: "自定义模型" };

// 只规范可明确识别的答案格式，自由文本保留原意。
function answerKey(text) {
  return text.trim().split(/\r?\n/).map(line => {
    const value = line.trim().replace(/^答案[：:]\s*/, "");
    const match = value.match(/^(?:(\d+)[.、．)]\s*)?([A-H](?:[、,，\s]*[A-H])*)[。.]?$/);
    if (!match) return value;
    const letters = match[2].match(/[A-H]/g);
    if (new Set(letters).size !== letters.length) return value;
    return (match[1] || "") + ":" + letters.sort().join("");
  }).join("\n");
}

function requestStream(params, onData, onEnd) {
  let port;
  let timer;
  function resetTimer() {
    clearTimeout(timer);
    timer = setTimeout(() => finish("后台响应超时，请重试。"), 35000);
  }
  function cancel() {
    clearTimeout(timer);
    activeAnswers.delete(cancel);
    if (port && chrome.runtime.id) port.disconnect();
  }
  function finish(error) {
    if (!activeAnswers.has(cancel)) return;
    cancel();
    if (error) recordIssue(error);
    onEnd(error);
  }
  activeAnswers.add(cancel);
  try {
    port = chrome.runtime.connect({ name: "ai-stream" });
    port.onDisconnect.addListener(() => {
      if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
      port = null;
      finish("后台连接已断开，请重新生成。");
    });
    port.onMessage.addListener(message => {
      if (!activeAnswers.has(cancel)) return;
      if (message.done || message.error) return finish(message.error);
      resetTimer();
      onData(message);
    });
    resetTimer();
    port.postMessage(params);
  } catch {
    finish("无法连接插件，请刷新网页后重试。");
  }
}

function markDefault(select, id) {
  select.title = id === "off" ? "自动答题已关闭，仅切换本题模型" : "选择后自动保存为默认答题模型";
  select.setAttribute("aria-label", select.title);
  select.dataset.defaultModel = id;
  for (const option of select.options) {
    option.text = modelLabels[option.value] + (option.value === id ? "（默认）" : "");
  }
}

function setupQuestion(entry, text, apiType, list, defaultModel) {
  entry.innerHTML = `
    <p class="question"></p>
    <div class="tools">
      <select></select>
      <button class="compare" title="将本题发送给其他已配置模型">多模型对比</button>
    </div>
    <p class="summary" role="status"></p>
    <div class="results"></div>`;
  entry.querySelector(".question").textContent = text;
  const select = entry.querySelector("select");
  const compare = entry.querySelector(".compare");
  const summary = entry.querySelector(".summary");
  const results = entry.querySelector(".results");
  const cards = new Map();
  let comparing = false;
  for (const [id, label] of Object.entries(modelLabels)) select.add(new Option(label, id));
  markDefault(select, defaultModel);
  select.value = apiType;

  function summarize() {
    if (!comparing) return;
    const visible = [...cards.values()].filter(card => !card.node.hidden);
    const answers = visible.filter(card => card.success);
    const pending = visible.filter(card => card.busy).length;
    const different = new Set(answers.map(card => answerKey(card.result))).size > 1;
    summary.classList.toggle("different", different);
    if (pending) summary.textContent = `正在对比，已完成 ${visible.length - pending}/${visible.length}`;
    else if (answers.length < 2) summary.textContent = "有效回答不足两个，暂时无法比较。";
    else {
      const missing = visible.length - answers.length;
      summary.textContent = (different ? "答案有差异，请核对" : "答案一致") +
        `（${answers.length} 个模型）` + (missing ? `，另有 ${missing} 个未成功` : "");
    }
  }

  function generate(id) {
    const card = cards.get(id);
    if (card.busy) return;
    const node = card.node;
    const answer = node.querySelector(".answer");
    const copy = node.querySelector(".copy");
    const retry = node.querySelector(".retry");
    const explain = node.querySelector(".explain");
    const analysis = node.querySelector(".analysis");
    const time = node.querySelector("time");
    card.busy = true;
    card.success = false;
    card.result = "";
    copy.disabled = retry.disabled = explain.disabled = true;
    explain.textContent = "展开解析";
    analysis.hidden = true;
    delete analysis.dataset.failed;
    analysis.textContent = "";
    node.querySelector(".error").textContent = "";
    answer.textContent = "正在生成答案…";
    summarize();
    const started = performance.now();
    const tick = () => { time.textContent = ((performance.now() - started) / 1000).toFixed(1) + " 秒"; };
    tick();
    const timer = setInterval(tick, 100);
    activeAnswers.add(stopTimer);
    function stopTimer() {
      clearInterval(timer);
      activeAnswers.delete(stopTimer);
    }
    requestStream({ apiType: id, text }, ({ model, chunk }) => {
      if (model) node.querySelector("b").textContent = model;
      if (!chunk) return;
      const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
      if (!card.result) answer.textContent = "";
      card.result += chunk;
      answer.append(chunk);
      copy.disabled = false;
      if (follow) list.scrollTop = list.scrollHeight;
    }, error => {
      stopTimer();
      tick();
      card.busy = retry.disabled = false;
      card.success = !error && !!card.result.trim();
      if (!card.result) answer.textContent = "";
      explain.disabled = !card.success;
      node.querySelector(".error").textContent = error || (card.success ? "" : "未收到有效答案，请重试。");
      summarize();
    });
  }

  function showCard(id) {
    if (cards.has(id)) {
      cards.get(id).node.hidden = false;
      return;
    }
    const node = document.createElement("article");
    node.innerHTML = `
      <div class="meta"><b></b><time></time><button class="copy">复制</button></div>
      <p class="answer"></p><p class="error" role="status"></p>
      <div class="actions"><button class="retry">重新生成</button><button class="explain">展开解析</button></div>
      <p class="analysis" hidden></p>`;
    results.append(node);
    const card = { node };
    cards.set(id, card);
    node.querySelector("b").textContent = modelLabels[id];
    const copy = node.querySelector(".copy");
    copy.onclick = () => copyAnswer(copy, card.result);
    const retry = node.querySelector(".retry");
    retry.onclick = event => {
      if (event.isTrusted) generate(id);
    };
    const explain = node.querySelector(".explain");
    const analysis = node.querySelector(".analysis");
    explain.onclick = event => {
      if (!event.isTrusted) return;
      if (analysis.dataset.failed) {
        delete analysis.dataset.failed;
        analysis.textContent = "";
        analysis.hidden = true;
      }
      analysis.hidden = !analysis.hidden;
      explain.textContent = analysis.hidden ? "展开解析" : "收起解析";
      if (analysis.hidden || analysis.textContent) return;
      retry.disabled = true;
      analysis.textContent = "正在生成解析…";
      let content = "";
      requestStream({ apiType: id, text: `题目：${text}\n已有答案：${card.result}`, explain: true }, ({ chunk }) => {
        if (chunk) {
          content += chunk;
          analysis.textContent = content;
        }
      }, error => {
        retry.disabled = false;
        if (error || !content) {
          analysis.textContent = error || "未收到解析。";
          explain.textContent = "重试解析";
          analysis.hidden = false;
          analysis.dataset.failed = "true";
        }
      });
    };
    generate(id);
  }

  function showSingle() {
    comparing = false;
    compare.textContent = "多模型对比";
    summary.textContent = "";
    for (const card of cards.values()) card.node.hidden = true;
    showCard(select.value);
  }
  select.onchange = async event => {
    if (!event.isTrusted) return;
    const id = select.value;
    showSingle();
    if (select.dataset.defaultModel === "off") return;
    try {
      await chromeCall(cb => chrome.storage.local.set({ defaultModel: id }, cb));
    } catch {
      summary.textContent = "本题已切换模型，但默认模型保存失败，请重试。";
    }
  };
  compare.onclick = async event => {
    if (!event.isTrusted) return;
    if (comparing) return showSingle();
    compare.disabled = true;
    select.disabled = true;
    try {
      const ids = await chromeCall(cb => chrome.runtime.sendMessage("available-models", cb));
      if (!entry.isConnected) return;
      if (ids.length < 2) {
        summary.textContent = "请先配置至少两个模型。";
        return;
      }
      comparing = true;
      compare.textContent = "结束对比";
      for (const [id, card] of cards) card.node.hidden = !ids.includes(id);
      for (const id of ids) showCard(id);
      summarize();
    } catch {
      summary.textContent = "无法读取模型配置，请刷新页面后重试。";
    } finally {
      compare.disabled = false;
      select.disabled = false;
    }
  };
  showCard(apiType);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "ai-answer") return;
  reply(true);
  clearTimeout(selectionTimer);
  showQuestion(message.apiType, message.text).catch(reportPanelError);
});

function reportPanelError(error) {
  lastSelection = "";
  recordIssue("答题窗初始化失败，请刷新网页后重试");
  console.warn("答题窗初始化失败", error);
}

// 在本地筛选题目，避免普通复制操作也触发模型请求。
function looksLikeQuestion(text) {
  if (/[【\[]\s*(?:单选|多选|判断|填空|简答)(?:题)?\s*[】\]]/.test(text)) return true;
  if (/(?:^|\s)A\s+\S[\s\S]*?\sB\s+\S/.test(text)) return true;
  return /[?？]|(?:单选|多选|单项选择|多项选择|判断|填空|简答|选择)题|下列|以下哪|哪一|是否正确|是什么|为什么|如何|请(?:问|选|判断|计算|简述|说明|分析)|[（(]\s*[）)]|[_＿]{3,}/.test(text)
    || /(?:^|\s)A[.．、:：)）][\s\S]*?B[.．、:：)）]/i.test(text)
    || /\d\s*[+\-×÷*/]\s*\d.*[=＝]\s*$/.test(text);
}

const ignoredSelection = "input,textarea,select,[contenteditable],[role=textbox],#ai-query-panel";
let selectionTimer;
let selecting = false;
let lastSelection = "";

function readQuestion() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return "";
  const range = selection.getRangeAt(0);
  for (const node of [range.startContainer, range.endContainer]) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element || element.closest(ignoredSelection) || element.getRootNode() !== document) return "";
  }
  return selection.toString().trim();
}

function scheduleQuestion() {
  clearTimeout(selectionTimer);
  const text = readQuestion();
  if (!text || (text === lastSelection && answerPanel?.host.isConnected) || !looksLikeQuestion(text)) return;
  const version = ++questionVersion;
  selectionTimer = setTimeout(() => {
    if (!chrome.runtime.id || document.hidden || readQuestion() !== text) return;
    showQuestion(null, text, version).catch(reportPanelError);
  }, 350);
}

window.addEventListener("pointerdown", event => {
  if (!event.isTrusted) return;
  questionVersion++;
  clearTimeout(selectionTimer);
  selecting = event.button === 0 && !event.target.closest(ignoredSelection);
}, true);

window.addEventListener("pointerup", event => {
  if (!event.isTrusted || !selecting) return;
  selecting = false;
  scheduleQuestion();
}, true);

window.addEventListener("pointercancel", () => { selecting = false; }, true);
document.addEventListener("selectionchange", () => {
  if (window.getSelection()?.isCollapsed) lastSelection = "";
});
window.addEventListener("keyup", event => {
  if (event.isTrusted && (event.key === "Shift" || event.shiftKey) && !event.target.closest(ignoredSelection)) {
    scheduleQuestion();
  }
}, true);


async function showQuestion(apiType, text, version = ++questionVersion) {
  const prefs = await chromeCall(cb => chrome.storage.local.get(["defaultModel", "panelTransparency", "panelBounds", "panelDark"], cb));
  if (version !== questionVersion) return;
  if (!apiType) {
    apiType = prefs.defaultModel ?? "xing";
    if (document.hidden || readQuestion() !== text) return;
  }
  if (!Object.prototype.hasOwnProperty.call(modelLabels, apiType)) return;
  for (const cancel of activeAnswers) cancel();
  if (!answerPanel) {
    const stale = document.getElementById("ai-query-panel");
    if (stale?.shadowRoot?.querySelector("section[aria-label='AI 答题']")) stale.remove();
    answerPanel = createPanel(prefs);
  }
  const { section, list } = answerPanel;
  if (!answerPanel.host.isConnected) document.documentElement.append(answerPanel.host);
  answerPanel.observer.observe(document.documentElement, { childList: true });
  lastSelection = text;
  section.style.opacity = 1 - (prefs.panelTransparency ?? 0) / 100;
  const entry = document.createElement("main");
  list.replaceChildren(entry);
  if (text) setupQuestion(entry, text, apiType, list, prefs.defaultModel ?? "xing");
  else {
    entry.className = "hint";
    entry.textContent = "请先选中题目，再按答题快捷键。";
  }
  list.scrollTop = 0;
}
