(function () {
  if (window.__ktvLoaded) return;
  window.__ktvLoaded = true;

  let audioCtx      = null;
  let mediaSource   = null;
  let capturedEl    = null; // 被我們 muted 的元素，deactivate 時要還原
  let micStream     = null;
  let micSource     = null;
  let musicGain     = null;
  let micGain       = null;
  let dryGain       = null;
  let wetGain       = null;
  let convolver     = null;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    (async () => {
      try {
        if      (msg.type === "START")         { await activate();           sendResponse({ ok: true }); }
        else if (msg.type === "STOP")          { deactivate();               sendResponse({ ok: true }); }
        else if (msg.type === "MIC_START")     { await startMic(!!msg.aec); sendResponse({ ok: true }); }
        else if (msg.type === "MIC_STOP")      { stopMic();                  sendResponse({ ok: true }); }
        else if (msg.type === "UPDATE_PARAMS") { applyParams(msg.params);    sendResponse({ ok: true }); }
        else if (msg.type === "GET_STATE")     {
          sendResponse({ active: !!audioCtx, micActive: !!micStream });
        }
      } catch (e) {
        console.error("[KTV]", e);
        sendResponse({ error: e.message });
      }
    })();
    return true;
  });

  async function activate() {
    deactivate();

    const mediaEl = document.querySelector("video") || document.querySelector("audio");
    if (!mediaEl) throw new Error("找不到影片 / 音訊元素，請確認頁面已開始播放");

    audioCtx = new AudioContext();
    await audioCtx.resume();

    // YouTube 已有自己的 AudioContext，createMediaElementSource 會拋 InvalidStateError。
    // 改用 captureStream()：取得輸出的複本，原元素靜音，由我們的 AudioContext 重新輸出。
    try {
      mediaSource = audioCtx.createMediaElementSource(mediaEl);
    } catch {
      const stream = mediaEl.captureStream?.() ?? mediaEl.mozCaptureStream?.();
      if (!stream) throw new Error("瀏覽器不支援 captureStream，無法捕捉影片音訊");
      mediaEl.muted = true;
      capturedEl    = mediaEl;
      mediaSource   = audioCtx.createMediaStreamSource(stream);
    }

    const masterOut = audioCtx.createGain();
    masterOut.connect(audioCtx.destination);

    musicGain = audioCtx.createGain();
    buildVocalRemover(audioCtx, mediaSource).connect(musicGain).connect(masterOut);

    convolver      = audioCtx.createConvolver();
    convolver.buffer = createReverbImpulse(audioCtx, 2.0, 2.5);
    dryGain  = audioCtx.createGain(); dryGain.gain.value  = 1.0;
    wetGain  = audioCtx.createGain(); wetGain.gain.value  = 0.2;
    micGain  = audioCtx.createGain(); micGain.gain.value  = 1.0;
    micGain.connect(dryGain).connect(masterOut);
    micGain.connect(convolver).connect(wetGain).connect(masterOut);
  }

  function deactivate() {
    stopMic();
    if (capturedEl)  { capturedEl.muted = false; capturedEl = null; }
    if (mediaSource) { try { mediaSource.disconnect(); } catch {} mediaSource = null; }
    if (audioCtx)    { try { audioCtx.close();          } catch {} audioCtx    = null; }
    musicGain = micGain = dryGain = wetGain = convolver = null;
  }

  async function startMic(aec) {
    if (!audioCtx) throw new Error("請先按「開始消除人聲」");
    stopMic();
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: { ideal: aec },
        noiseSuppression: { ideal: aec },
        autoGainControl:  { ideal: aec },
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

  function buildVocalRemover(ctx, source) {
    const splitter = ctx.createChannelSplitter(2);
    const merger   = ctx.createChannelMerger(2);
    const invertR  = ctx.createGain();
    invertR.gain.value = -1;
    source.connect(splitter);
    splitter.connect(invertR, 1);
    splitter.connect(merger, 0, 0); invertR.connect(merger, 0, 0);
    splitter.connect(merger, 0, 1); invertR.connect(merger, 0, 1);
    return merger;
  }

  function createReverbImpulse(ctx, durationSec, decay) {
    const rate    = ctx.sampleRate;
    const length  = Math.floor(rate * durationSec);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++)
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
    return impulse;
  }
})();
