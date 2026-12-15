let restoreMenu = true;
const optionSelectors = ['label', '[role="radio"]', '[role="checkbox"]', '[role="option"]', '[class*="option" i]', '[class*="choice" i]', '.answer-item'];
if (CSS.supports("selector(li:has(input))")) {
  optionSelectors.push('li:has(input[type="radio"], input[type="checkbox"])');
}
const optionSelector = optionSelectors.join(", ");
const selectionStyle = document.createElement("style");
selectionStyle.textContent = `
  ${optionSelectors.map(selector => `html body ${selector}, html body ${selector} *`).join(", ")} {
    user-select: text !important;
  }
`;

document.documentElement.append(selectionStyle);

function allowSelection(event) {
  if (event.button > 0) return;
  const target = event.target;
  if (!(target instanceof Element) || target.closest("input, textarea, select, button, a, [contenteditable]")) return;
  if (target.closest(optionSelector)) event.stopImmediatePropagation();
}
window.addEventListener("selectstart", allowSelection, true);
window.addEventListener("mousedown", allowSelection, true);
chrome.storage.local.get("restoreMenu", settings => {
  restoreMenu = settings.restoreMenu ?? true;
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.restoreMenu) restoreMenu = changes.restoreMenu.newValue ?? true;
});
window.addEventListener("contextmenu", event => {
  if (restoreMenu) event.stopImmediatePropagation();
}, true);
