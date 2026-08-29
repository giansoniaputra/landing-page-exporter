// Service worker: proxy fetch untuk aset lintas-origin (memakai host_permissions).
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "lp-fetch") return;
  fetchAsset(msg.url).then(sendResponse);
  return true; // respons async
});

async function fetchAsset(url) {
  try {
    const res = await fetch(url, { credentials: "include", redirect: "follow" });
    if (!res.ok) return { ok: false, error: "HTTP " + res.status };
    const buf = await res.arrayBuffer();
    const mime = (res.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    return {
      ok: true,
      base64: bytesToBase64(new Uint8Array(buf)),
      mime,
      bytes: buf.byteLength,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
