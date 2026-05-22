// Service worker — 負責協調 tabCapture 和 offscreen document

let offscreenCreated = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "START_CAPTURE") {
    startCapture(msg.tabId).then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true; // async
  }
  if (msg.type === "STOP_CAPTURE") {
    stopCapture().then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }
});

async function startCapture(tabId) {
  // getMediaStreamId 必須在 background 呼叫，才能跨 document 傳遞
  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });

  await ensureOffscreen();

  await chrome.runtime.sendMessage({ type: "OFFSCREEN_START", streamId });
  return { ok: true };
}

async function stopCapture() {
  if (offscreenCreated) {
    await chrome.runtime.sendMessage({ type: "OFFSCREEN_STOP" });
  }
  return { ok: true };
}

async function ensureOffscreen() {
  const existing = await chrome.offscreen.hasDocument?.();
  if (existing || offscreenCreated) return;

  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["USER_MEDIA"],
    justification: "Capture tab audio and apply vocal removal via Web Audio API",
  });
  offscreenCreated = true;
}
