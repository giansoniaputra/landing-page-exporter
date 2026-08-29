const $ = (s) => document.querySelector(s);
const goBtn = $("#go");

chrome.runtime.onMessage.addListener((m) => {
  if (m && m.type === "lp-progress") {
    $("#status").hidden = false;
    const pct = m.total ? Math.round((m.done / m.total) * 100) : 0;
    $("#barFill").style.width = pct + "%";
    $("#statusText").textContent = m.label || "";
  }
});

goBtn.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https?:/i.test(tab.url || "")) {
    showResult("Halaman ini tidak bisa diekspor (hanya http/https).", true);
    return;
  }

  const options = {
    mode: document.querySelector('input[name="mode"]:checked').value,
    includeJs: $("#includeJs").checked,
    inlineJs: $("#inlineJs").checked,
    absolutizeLinks: $("#absolutizeLinks").checked,
    maxAssetBytes: Math.max(0, parseFloat($("#maxMb").value) || 0) * 1024 * 1024,
  };

  goBtn.disabled = true;
  $("#result").hidden = true;
  $("#status").hidden = false;
  $("#barFill").style.width = "0%";
  $("#statusText").textContent = "Menyiapkan…";

  try {
    let res = await send(tab.id, options);
    if (res === "no-receiver") {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["lib/zip.js", "content.js"],
      });
      res = await send(tab.id, options);
    }
    if (!res || res === "no-receiver")
      throw new Error("Tidak dapat terhubung ke halaman. Muat ulang tab lalu coba lagi.");
    if (!res.ok) throw new Error(res.error || "Gagal mengekspor.");

    const r = res.report;
    showResult(
      "Selesai — " + r.filename + "\n" +
        "Aset: " + r.ok + " tersimpan, " + r.failed + " gagal, " + r.skipped + " dilewati\n" +
        "Ukuran unduhan: " + fmtBytes(r.outputBytes)
    );
    $("#barFill").style.width = "100%";
    $("#statusText").textContent = "Selesai";
  } catch (e) {
    showResult(String((e && e.message) || e), true);
    $("#status").hidden = true;
  } finally {
    goBtn.disabled = false;
  }
});

function send(tabId, options) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: "lp-run", options }, (resp) => {
      if (chrome.runtime.lastError) resolve("no-receiver");
      else resolve(resp);
    });
  });
}

function showResult(text, isError) {
  const el = $("#result");
  el.hidden = false;
  el.textContent = text;
  el.classList.toggle("error", !!isError);
}

function fmtBytes(n) {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return n.toFixed(i ? 1 : 0) + " " + u[i];
}
