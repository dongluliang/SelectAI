// 旧版 Chrome 的扩展接口只通过回调返回结果。
function chromeCall(invoke) {
  return new Promise((resolve, reject) => {
    invoke(result => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result);
    });
  });
}
