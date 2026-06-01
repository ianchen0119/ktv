const btn     = document.getElementById("btn");
const micBtn  = document.getElementById("micBtn");
const statusEl = document.getElementById("status");

const musicVol  = document.getElementById("musicVol");
const micVol    = document.getElementById("micVol");
const reverb    = document.getElementById("reverb");
const aec       = document.getElementById("aec");
const musicVal  = document.getElementById("musicVal");
const micVal    = document.getElementById("micVal");
const reverbVal = document.getElementById("reverbVal");

let running = false;
let micOn   = false;
let tabId   = null;

// popup 向 content script 傳送訊息
async function send(msg) {
  if (!tabId) return null;
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (e) {
    return { error: e.message };
  }
}

// 初始化：取得目前分頁 ID，從 content script 同步狀態，載入儲存設定
(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  tabId = tab.id;

  chrome.storage.local.get(["musicVol", "micVol", "reverb", "aec"], (s) => {
    if (chrome.runtime.lastError) return;
    if (s.musicVol != null) musicVol.value = s.musicVol;
    if (s.micVol   != null) micVol.value   = s.micVol;
    if (s.reverb   != null) reverb.value   = s.reverb;
    if (s.aec      != null) aec.checked    = s.aec;
    updateLabels();
  });

  const state = await send({ type: "GET_STATE" });
  if (state && !state.error) {
    running = !!state.active;
    micOn   = !!state.micActive;
    if (running) {
      btn.textContent = "停止消除人聲";
      btn.classList.add("active");
      micBtn.disabled = false;
      statusEl.textContent = micOn ? "演唱中 🎤🎵" : "消除中 🎵";
    }
    if (micOn) {
      micBtn.textContent = "🎙️ 關閉麥克風";
      micBtn.classList.add("active");
    }
  }
})();

function updateLabels() {
  musicVal.textContent  = musicVol.value;
  micVal.textContent    = micVol.value;
  reverbVal.textContent = reverb.value;
}

function pushParams() {
  const params = {
    musicVol: +musicVol.value / 100,
    micVol:   +micVol.value   / 100,
    reverb:   +reverb.value   / 100,
  };
  chrome.storage.local.set({
    musicVol: musicVol.value,
    micVol:   micVol.value,
    reverb:   reverb.value,
    aec:      aec.checked,
  });
  send({ type: "UPDATE_PARAMS", params });
}

[musicVol, micVol, reverb].forEach(el =>
  el.addEventListener("input", () => { updateLabels(); pushParams(); })
);
aec.addEventListener("change", pushParams);

btn.addEventListener("click", async () => {
  if (!running) {
    statusEl.textContent = "連接中…";

    // 按鈕點擊時才注入 content script，不需要重新整理頁面
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    } catch (e) {
      // 若已注入（window.__ktvLoaded guard 擋住），executeScript 本身不會丟錯；
      // 其他錯誤（chrome:// 頁面、extension 頁面等）才會到這裡
      statusEl.textContent = "無法注入：" + e.message;
      return;
    }

    const res = await send({ type: "START" });
    if (!res || res.error) {
      statusEl.textContent = "錯誤：" + (res?.error ?? "content script 未回應（請重新整理頁面）");
      return;
    }
    running = true;
    btn.textContent = "停止消除人聲";
    btn.classList.add("active");
    micBtn.disabled = false;
    statusEl.textContent = "消除中 🎵";
    pushParams();
  } else {
    if (micOn) await toggleMic();
    await send({ type: "STOP" });
    running = false;
    btn.textContent = "開始消除人聲";
    btn.classList.remove("active");
    micBtn.disabled = true;
    statusEl.textContent = "已停止";
  }
});

async function toggleMic() {
  if (!micOn) {
    statusEl.textContent = "啟動麥克風…";
    const res = await send({ type: "MIC_START", aec: aec.checked });
    if (!res || res.error) {
      statusEl.textContent = "麥克風錯誤：" + (res?.error ?? "無回應");
      return;
    }
    micOn = true;
    micBtn.textContent = "🎙️ 關閉麥克風";
    micBtn.classList.add("active");
    statusEl.textContent = "演唱中 🎤🎵";
  } else {
    await send({ type: "MIC_STOP" });
    micOn = false;
    micBtn.textContent = "🎙️ 開啟麥克風";
    micBtn.classList.remove("active");
    statusEl.textContent = "消除中 🎵";
  }
}

micBtn.addEventListener("click", toggleMic);

// permBtn 已不需要（授權對話框直接出現在播放分頁）
const permBtn = document.getElementById("permBtn");
if (permBtn) permBtn.style.display = "none";
