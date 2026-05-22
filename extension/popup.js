const btn = document.getElementById("btn");
const status = document.getElementById("status");
let running = false;

btn.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;

  if (!running) {
    status.textContent = "連接中…";
    const res = await chrome.runtime.sendMessage({ type: "START_CAPTURE", tabId: tab.id });
    if (res?.error) {
      status.textContent = "錯誤：" + res.error;
      return;
    }
    running = true;
    btn.textContent = "停止消除人聲";
    btn.classList.add("active");
    status.textContent = "消除中 🎵";
  } else {
    await chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
    running = false;
    btn.textContent = "開始消除人聲";
    btn.classList.remove("active");
    status.textContent = "已停止";
  }
});
