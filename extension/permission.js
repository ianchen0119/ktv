const btn = document.getElementById("grant");
const statusEl = document.getElementById("status");

btn.addEventListener("click", async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // 立即釋放，授權狀態會被記住
    stream.getTracks().forEach(t => t.stop());
    statusEl.textContent = "✅ 已授權，可關閉此頁並回到擴充功能。";
  } catch (e) {
    statusEl.textContent = "❌ 授權失敗：" + e.message;
  }
});
