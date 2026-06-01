// panel.js — 音訊處理核心（可見視窗，getUserMedia 行為與一般網頁相同）

let audioCtx = null;
let tabStream = null;
let micStream = null;
let tabSource = null;
let micSource = null;
let musicGain = null;
let micGain = null;
let dryGain = null;
let wetGain = null;
let convolver = null;
let masterOut = null;

const statusEl = document.getElementById("status");
const setStatus = (t) => { if (statusEl) statusEl.textContent = t; };

// 啟動：從 session storage 讀取 streamId 並建立音訊圖
(async () => {
  try {
    const { ktvStreamId } = await chrome.storage.session.get("ktvStreamId");
    if (!ktvStreamId) { setStatus("錯誤：找不到 stream ID，請重新啟動"); return; }
    await startProcessing(ktvStreamId);
    setStatus("人聲消除中 🎵");
  } catch (e) {
    setStatus("啟動錯誤：" + e.message);
    console.error("[panel] startup error:", e);
  }
})();

// 接收來自 background 的控制訊息
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "PANEL_MIC_START") {
        await startMic(!!msg.aec);
        setStatus("演唱中 🎤🎵");
        sendResponse({ ok: true });
      } else if (msg.type === "PANEL_MIC_STOP") {
        stopMic();
        setStatus("人聲消除中 🎵");
        sendResponse({ ok: true });
      } else if (msg.type === "PANEL_PARAMS") {
        applyParams(msg.params);
        sendResponse({ ok: true });
      }
    } catch (e) {
      console.error("[panel] message error:", e);
      sendResponse({ error: e.message });
    }
  })();
  return true;
});

async function startProcessing(streamId) {
  stopProcessing();

  tabStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioCtx = new AudioContext();

  masterOut = audioCtx.createGain();
  masterOut.connect(audioCtx.destination);

  // 音樂鏈：tab 音源 → 人聲消除 → musicGain → 輸出
  tabSource = audioCtx.createMediaStreamSource(tabStream);
  musicGain = audioCtx.createGain();
  buildVocalRemover(audioCtx, tabSource).connect(musicGain).connect(masterOut);

  // 麥克風鏈（先建好節點，等 startMic 接入 micSource）
  convolver = audioCtx.createConvolver();
  convolver.buffer = createReverbImpulse(audioCtx, 2.0, 2.5);
  dryGain = audioCtx.createGain(); dryGain.gain.value = 1.0;
  wetGain = audioCtx.createGain(); wetGain.gain.value = 0.2;
  micGain = audioCtx.createGain(); micGain.gain.value = 1.0;
  micGain.connect(dryGain).connect(masterOut);
  micGain.connect(convolver).connect(wetGain).connect(masterOut);
}

function stopProcessing() {
  stopMic();
  if (tabSource) { try { tabSource.disconnect(); } catch {} tabSource = null; }
  if (tabStream) { tabStream.getTracks().forEach(t => t.stop()); tabStream = null; }
  if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; }
  musicGain = micGain = dryGain = wetGain = convolver = masterOut = null;
}

async function startMic(aec) {
  if (!audioCtx) throw new Error("AudioContext 尚未初始化，請先啟動人聲消除");
  stopMic();

  // panel.html 是可見視窗，Chrome 可以正常顯示授權對話框與麥克風指示燈
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: { ideal: aec },
      noiseSuppression: { ideal: aec },
      autoGainControl: { ideal: aec },
    },
    video: false,
  });

  micSource = audioCtx.createMediaStreamSource(micStream);
  micSource.connect(micGain);
}

function stopMic() {
  if (micSource) { try { micSource.disconnect(); } catch {} micSource = null; }
  if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
}

function applyParams(p) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime + 0.05;
  if (musicGain && p.musicVol != null) musicGain.gain.linearRampToValueAtTime(p.musicVol, t);
  if (micGain   && p.micVol   != null) micGain.gain.linearRampToValueAtTime(p.micVol, t);
  if (wetGain   && p.reverb   != null) wetGain.gain.linearRampToValueAtTime(p.reverb, t);
}

function createReverbImpulse(ctx, durationSec, decay) {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * durationSec);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

// 中央聲道消除：output = L - R（人聲通常 pan=center，L≈R → 相消）
function buildVocalRemover(ctx, source) {
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);
  const invertR = ctx.createGain();
  invertR.gain.value = -1;

  source.connect(splitter);
  splitter.connect(invertR, 1);       // R → invert

  splitter.connect(merger, 0, 0);     // L → ch0
  invertR.connect(merger, 0, 0);      // -R → ch0  (L-R)
  splitter.connect(merger, 0, 1);     // L → ch1
  invertR.connect(merger, 0, 1);      // -R → ch1  (L-R)

  return merger;
}
