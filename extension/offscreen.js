// Offscreen document — 唯一能使用 Web Audio API 的地方

let audioCtx = null;
let sourceNode = null;
let stream = null;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "OFFSCREEN_START") startProcessing(msg.streamId);
  if (msg.type === "OFFSCREEN_STOP") stopProcessing();
});

async function startProcessing(streamId) {
  stopProcessing(); // 先清理舊的

  // 用 streamId 取得實際 MediaStream
  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioCtx = new AudioContext();
  sourceNode = audioCtx.createMediaStreamSource(stream);

  const vocalRemoved = buildVocalRemover(audioCtx, sourceNode);
  vocalRemoved.connect(audioCtx.destination);
}

function stopProcessing() {
  if (sourceNode) { sourceNode.disconnect(); sourceNode = null; }
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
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
