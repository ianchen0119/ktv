// Offscreen document — Web Audio API：人聲消除 + 麥克風混音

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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "OFFSCREEN_START") { await startProcessing(msg.streamId); sendResponse({ ok: true }); }
      else if (msg.type === "OFFSCREEN_STOP") { stopProcessing(); sendResponse({ ok: true }); }
      else if (msg.type === "OFFSCREEN_MIC_START") { await startMic(!!msg.aec); sendResponse({ ok: true }); }
      else if (msg.type === "OFFSCREEN_MIC_STOP") { stopMic(); sendResponse({ ok: true }); }
      else if (msg.type === "OFFSCREEN_PARAMS") { applyParams(msg.params); sendResponse({ ok: true }); }
    } catch (e) {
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
  masterOut.gain.value = 1.0;
  masterOut.connect(audioCtx.destination);

  // 音樂鏈：tabSource → vocalRemover → musicGain → masterOut
  tabSource = audioCtx.createMediaStreamSource(tabStream);
  const vocalRemoved = buildVocalRemover(audioCtx, tabSource);
  musicGain = audioCtx.createGain();
  musicGain.gain.value = 1.0;
  vocalRemoved.connect(musicGain).connect(masterOut);

  // 麥克風鏈（先建好，micSource 隨後動態接入）：
  //   micSource → micGain ┬→ dryGain → masterOut
  //                       └→ convolver → wetGain → masterOut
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
  if (!audioCtx) throw new Error("請先啟動人聲消除");
  stopMic();

  // 麥克風效應（feedback）控制：
  //   aec=true  → 開啟瀏覽器迴音消除/降噪/AGC，防止喇叭聲被收回造成嘯叫，
  //               但歌聲會被當噪音壓抑，建議「沒有耳機時」開。
  //   aec=false → 原音，KTV 音質較佳，請務必戴耳機。
  // offscreen document 若尚未授權麥克風，getUserMedia 會永遠 hang（無法彈對話框）
  // → 加 8 秒 timeout，逾時丟明確錯誤，讓使用者知道要先按「授權麥克風」
  micStream = await Promise.race([
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: { ideal: aec },
        noiseSuppression: { ideal: aec },
        autoGainControl:  { ideal: aec },
      },
      video: false,
    }),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("麥克風授權逾時（warm-up 後仍失敗），請重新載入擴充功能")), 3000)
    ),
  ]);

  micSource = audioCtx.createMediaStreamSource(micStream);
  micSource.connect(micGain);
}

function stopMic() {
  if (micSource) { try { micSource.disconnect(); } catch {} micSource = null; }
  if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
}

function applyParams(p) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  const r = 0.05;
  if (musicGain && p.musicVol != null) musicGain.gain.linearRampToValueAtTime(p.musicVol, t + r);
  if (micGain   && p.micVol   != null) micGain.gain.linearRampToValueAtTime(p.micVol, t + r);
  if (wetGain   && p.reverb   != null) wetGain.gain.linearRampToValueAtTime(p.reverb, t + r);
}

function createReverbImpulse(ctx, durationSec = 2.0, decay = 2.5) {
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

/**
 * 中央聲道消除（Karaoke effect）：
 *   output = L - R  (兩聲道都輸出相同的 L-R)
 *
 * 人聲通常 pan=center，所以 L≈R → L-R ≈ 0，人聲消失。
 * 偏左/右的樂器因 L≠R 而保留。
 *
 * Graph:
 *   source → splitter[0] (L) ──────────────────┐
 *                                               ▼
 *                              gainMinus(-1) → adder(splitter[1] + gainMinus)
 *                                               ▼
 *                              merger[ch0] & merger[ch1]
 *                                               ▼
 *                                          return merger
 */
function buildVocalRemover(ctx, source) {
  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);

  // R 聲道套上 -1 gain，再與 L 相加 → 相當於 L - R
  const invertR = ctx.createGain();
  invertR.gain.value = -1;

  source.connect(splitter);

  splitter.connect(invertR, 1);   // R → invert

  // L + (-R) 接到 merger 兩個輸出聲道
  splitter.connect(merger, 0, 0); // L → ch0
  invertR.connect(merger, 0, 0);  // -R → ch0  (加法在 merger 自動疊加)
  splitter.connect(merger, 0, 1); // L → ch1
  invertR.connect(merger, 0, 1);  // -R → ch1

  return merger;
}
