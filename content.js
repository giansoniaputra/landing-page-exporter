(() => {
  if (window.__lpExporterInit) return;
  window.__lpExporterInit = true;

  const td = new TextDecoder("utf-8");
  const enc = (s) => new TextEncoder().encode(s);
  const RX_CSS_URL = /url\(\s*(['"]?)([^'")]+?)\1\s*\)/gi;
  const RX_CSS_IMPORT =
    /@import\s+(?:url\(\s*(['"]?)([^'")]+?)\1\s*\)|(['"])([^'"]+?)\3)\s*([^;]*);/gi;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== "lp-run") return;
    runExport(msg.options || {})
      .then((report) => sendResponse({ ok: true, report }))
      .catch((e) => sendResponse({ ok: false, error: String((e && e.stack) || e) }));
    return true;
  });

  const bgFetch = (url) => chrome.runtime.sendMessage({ type: "lp-fetch", url });
  const progress = (done, total, label) => {
    try {
      chrome.runtime.sendMessage({ type: "lp-progress", done, total, label });
    } catch (e) {}
  };

  // ---------- util ----------
  function absUrl(u, base) {
    try {
      return new URL(u, base).href;
    } catch (e) {
      return null;
    }
  }
  function isFetchable(u) {
    return !!u && /^https?:\/\//i.test(u) && !/^data:/i.test(u);
  }
  function guessExt(u) {
    const m = String(u)
      .split(/[?#]/)[0]
      .match(/\.([a-z0-9]{1,6})$/i);
    return m ? m[1].toLowerCase() : "";
  }
  const MIME_EXT = {
    "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/gif": "gif",
    "image/webp": "webp", "image/svg+xml": "svg", "image/avif": "avif",
    "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico",
    "font/woff2": "woff2", "font/woff": "woff", "font/ttf": "ttf", "font/otf": "otf",
    "application/font-woff": "woff", "application/x-font-ttf": "ttf",
    "application/vnd.ms-fontobject": "eot", "text/css": "css",
    "text/javascript": "js", "application/javascript": "js", "application/json": "json",
    "video/mp4": "mp4", "video/webm": "webm", "audio/mpeg": "mp3", "audio/ogg": "ogg",
  };
  const EXT_MIME = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
    webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", ico: "image/x-icon",
    woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf",
    eot: "application/vnd.ms-fontobject", css: "text/css", js: "text/javascript",
    json: "application/json", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg",
    ogg: "audio/ogg",
  };
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function sanitizeName(n) {
    n = (n || "").split(/[?#]/)[0];
    try {
      n = decodeURIComponent(n);
    } catch (e) {}
    n = n.replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
    return n || "file";
  }
  function baseName(u) {
    try {
      const p = new URL(u).pathname;
      return sanitizeName(p.slice(p.lastIndexOf("/") + 1));
    } catch (e) {
      return "file";
    }
  }
  function parseSrcset(v) {
    return String(v)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((e) => {
        const sp = e.split(/\s+/);
        return { url: sp[0], desc: sp.slice(1).join(" ") };
      });
  }
  function relPath(fromFile, toFile) {
    const f = fromFile.split("/");
    f.pop();
    const t = toFile.split("/");
    while (f.length && t.length > 1 && f[0] === t[0]) {
      f.shift();
      t.shift();
    }
    return f.map(() => "..").concat(t).join("/") || toFile;
  }
  function doctypeString(dt) {
    if (!dt) return "<!DOCTYPE html>";
    let s = "<!DOCTYPE " + dt.name;
    if (dt.publicId) s += ' PUBLIC "' + dt.publicId + '"';
    if (dt.systemId) s += (dt.publicId ? "" : " SYSTEM") + ' "' + dt.systemId + '"';
    return s + ">";
  }

  // ---------- asset store ----------
  function createStore() {
    const byUrl = new Map();
    const used = new Set();
    return {
      byUrl,
      add(url, kind) {
        if (!isFetchable(url)) return null;
        let a = byUrl.get(url);
        if (!a) {
          a = { url, kind: kind || "other", status: "pending", base64: null, mime: "", bytes: 0 };
          byUrl.set(url, a);
        } else if (kind && a.kind === "other") {
          a.kind = kind;
        }
        return a;
      },
      async fetchAll(maxBytes) {
        const list = [...byUrl.values()].filter((a) => a.status === "pending");
        let done = 0;
        for (const a of list) {
          progress(done, list.length, "Mengunduh aset " + (done + 1) + "/" + list.length);
          try {
            const r = await bgFetch(a.url);
            if (r && r.ok) {
              if (maxBytes && r.bytes > maxBytes && a.kind !== "css") {
                a.status = "skipped";
                a.reason = Math.round(r.bytes / 1024) + " KB";
              } else {
                a.base64 = r.base64;
                a.mime = r.mime || "";
                a.bytes = r.bytes || 0;
                a.status = "ok";
              }
            } else {
              a.status = "failed";
              a.reason = (r && r.error) || "gagal";
            }
          } catch (e) {
            a.status = "failed";
            a.reason = String(e);
          }
          done++;
        }
        progress(done, list.length || 1, "Aset selesai diunduh");
      },
      mimeOf(a) {
        return a.mime || EXT_MIME[guessExt(a.url)] || "application/octet-stream";
      },
      dataUri(a) {
        return "data:" + this.mimeOf(a) + ";base64," + a.base64;
      },
      name(a) {
        if (a._name) return a._name;
        const folder =
          { css: "css", js: "js", font: "fonts", image: "img", media: "media" }[a.kind] ||
          "other";
        let n = baseName(a.url);
        if (!/\.[a-z0-9]{1,6}$/i.test(n)) {
          const ext =
            MIME_EXT[a.mime] ||
            guessExt(a.url) ||
            (a.kind === "css" ? "css" : a.kind === "js" ? "js" : "");
          if (ext) n += "." + ext;
        }
        const dot = n.lastIndexOf(".");
        const stem = dot > 0 ? n.slice(0, dot) : n;
        const ext = dot > 0 ? n.slice(dot) : "";
        let cand = folder + "/" + n;
        let i = 1;
        while (used.has(cand)) cand = folder + "/" + stem + "_" + i++ + ext;
        used.add(cand);
        a._name = cand;
        return cand;
      },
    };
  }

  // ---------- ekspor utama ----------
  async function runExport(options) {
    const opts = Object.assign(
      {
        mode: "single",
        includeJs: true,
        inlineJs: false,
        maxAssetBytes: 5 * 1024 * 1024,
        absolutizeLinks: true,
      },
      options
    );

    const baseHref = document.baseURI || location.href;
    const store = createStore();
    const root = document.documentElement.cloneNode(true);

    // buang yang bermasalah
    root.querySelectorAll("meta[http-equiv]").forEach((m) => {
      if ((m.getAttribute("http-equiv") || "").toLowerCase() === "content-security-policy")
        m.remove();
    });
    root.querySelectorAll("base").forEach((b) => b.remove());
    if (!opts.includeJs) {
      root.querySelectorAll("script").forEach((s) => {
        const t = (s.getAttribute("type") || "").toLowerCase();
        if (t === "application/json" || t === "application/ld+json") return;
        s.remove();
      });
    }

    // promosikan lazy-load umum
    root.querySelectorAll("img, source").forEach((el) => {
      if (!el.getAttribute("src") && el.getAttribute("data-src"))
        el.setAttribute("src", el.getAttribute("data-src"));
      if (!el.getAttribute("srcset") && el.getAttribute("data-srcset"))
        el.setAttribute("srcset", el.getAttribute("data-srcset"));
    });

    progress(0, 1, "Memindai halaman…");
    collectDomAssets(root, store, baseHref, opts);

    progress(0, 1, "Mengambil stylesheet…");
    const cssTasks = await collectStyles(root, store, baseHref);

    await store.fetchAll(opts.maxAssetBytes);

    // finalisasi CSS
    for (const t of cssTasks) {
      let cssAsset = null;
      let fromName = "index.html";
      if (opts.mode === "zip" && t.type === "link") {
        cssAsset = store.add(t.url, "css");
        cssAsset.status = "ok";
        cssAsset.mime = "text/css";
        fromName = "assets/" + store.name(cssAsset);
      }
      const resolver = (abs) => {
        const a = store.byUrl.get(abs);
        if (!a) return abs;
        if (opts.mode === "single") return a.status === "ok" ? store.dataUri(a) : a.url;
        if (a.status !== "ok") return a.url;
        const toName = "assets/" + store.name(a);
        return t.type === "link" ? relPath(fromName, toName) : toName;
      };
      let outCss = rewriteCssRefs(t.text, t.baseUrl, resolver).replace(RX_CSS_IMPORT, "");
      if (
        opts.mode === "single" &&
        t.type === "link" &&
        t.media &&
        t.media.toLowerCase() !== "all"
      ) {
        outCss = "@media " + t.media + " {\n" + outCss + "\n}";
      }
      if (opts.mode === "single") {
        const styleEl = document.createElement("style");
        styleEl.textContent = outCss;
        if (t.type === "link") t.el.replaceWith(styleEl);
        else t.el.textContent = outCss;
      } else if (t.type === "link") {
        cssAsset._text = outCss;
        t.el.setAttribute("href", "assets/" + store.name(cssAsset));
        t.el.removeAttribute("integrity");
        t.el.removeAttribute("crossorigin");
      } else {
        t.el.textContent = outCss;
      }
    }

    rewriteDomAssets(root, store, baseHref, opts);

    if (opts.absolutizeLinks) {
      root
        .querySelectorAll('a[href], form[action], link[rel="manifest"][href]')
        .forEach((el) => {
          const attr = el.hasAttribute("href") ? "href" : "action";
          const v = el.getAttribute(attr);
          if (!v || /^(#|javascript:|mailto:|tel:|data:)/i.test(v)) return;
          const abs = absUrl(v, baseHref);
          if (abs) el.setAttribute(attr, abs);
        });
    }

    if (!root.querySelector("meta[charset]")) {
      const head = root.querySelector("head");
      if (head) {
        const m = document.createElement("meta");
        m.setAttribute("charset", "utf-8");
        head.insertBefore(m, head.firstChild);
      }
    }

    const banner =
      "<!-- Diekspor oleh Landing Page Exporter | " +
      location.href +
      " | " +
      new Date().toISOString() +
      " -->\n";
    const html = doctypeString(document.doctype) + "\n" + banner + root.outerHTML;

    const host = (location.hostname || "page").replace(/^www\./, "");
    const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
    let filename;
    let blob;

    if (opts.mode === "zip") {
      const files = [{ name: "index.html", data: enc(html) }];
      for (const a of store.byUrl.values()) {
        if (a.kind === "css") {
          if (a._text != null && a._name)
            files.push({ name: "assets/" + a._name, data: enc(a._text) });
          continue;
        }
        if (a.status === "ok" && a._name)
          files.push({ name: "assets/" + a._name, data: b64ToBytes(a.base64) });
      }
      progress(1, 1, "Menyusun arsip ZIP…");
      blob = self.LPZip.build(files);
      filename = "landingpage_" + host + "_" + stamp + ".zip";
    } else {
      blob = new Blob([html], { type: "text/html;charset=utf-8" });
      filename = "landingpage_" + host + "_" + stamp + ".html";
    }

    triggerDownload(blob, filename);

    const vals = [...store.byUrl.values()];
    return {
      mode: opts.mode,
      filename,
      assets: vals.length,
      ok: vals.filter((a) => a.status === "ok").length,
      failed: vals.filter((a) => a.status === "failed").length,
      skipped: vals.filter((a) => a.status === "skipped").length,
      bytes: vals.reduce((n, a) => n + (a.bytes || 0), 0),
      outputBytes: blob.size,
    };
  }

  function collectDomAssets(root, store, baseHref, opts) {
    const reg = (u, kind) => {
      const a = absUrl(u, baseHref);
      if (a) store.add(a, kind);
    };
    root.querySelectorAll("img[src]").forEach((el) => reg(el.getAttribute("src"), "image"));
    root
      .querySelectorAll("[srcset]")
      .forEach((el) =>
        parseSrcset(el.getAttribute("srcset")).forEach((p) => reg(p.url, "image"))
      );
    root.querySelectorAll("video[poster]").forEach((el) => reg(el.getAttribute("poster"), "image"));
    root
      .querySelectorAll("video[src], audio[src], track[src], source[src], embed[src]")
      .forEach((el) => reg(el.getAttribute("src"), "media"));
    root.querySelectorAll("object[data]").forEach((el) => reg(el.getAttribute("data"), "media"));
    root
      .querySelectorAll('input[type="image"][src]')
      .forEach((el) => reg(el.getAttribute("src"), "image"));
    root
      .querySelectorAll(
        'link[rel~="icon"][href], link[rel="apple-touch-icon"][href], link[rel="mask-icon"][href]'
      )
      .forEach((el) => reg(el.getAttribute("href"), "image"));
    root.querySelectorAll('link[rel="preload"][href]').forEach((el) => {
      const as = (el.getAttribute("as") || "").toLowerCase();
      if (as === "font") reg(el.getAttribute("href"), "font");
      else if (as === "image") reg(el.getAttribute("href"), "image");
      else if (as === "script" && opts.includeJs) reg(el.getAttribute("href"), "js");
    });
    if (opts.includeJs)
      root.querySelectorAll("script[src]").forEach((el) => reg(el.getAttribute("src"), "js"));
    root.querySelectorAll("[style]").forEach((el) => {
      const s = el.getAttribute("style");
      if (!s || s.indexOf("url(") < 0) return;
      let m;
      RX_CSS_URL.lastIndex = 0;
      while ((m = RX_CSS_URL.exec(s)))
        reg(m[2], /\.(woff2?|ttf|otf|eot)(\?|#|$)/i.test(m[2]) ? "font" : "image");
    });
  }

  function rewriteDomAssets(root, store, baseHref, opts) {
    const out = (u) => {
      const abs = absUrl(u, baseHref);
      if (!abs) return null;
      const a = store.byUrl.get(abs);
      if (!a) return abs;
      if (opts.mode === "single") return a.status === "ok" ? store.dataUri(a) : a.url;
      return a.status === "ok" && a._name ? "assets/" + store.name(a) : a.url;
    };
    const setAttr = (el, attr) => {
      const v = el.getAttribute(attr);
      if (!v) return;
      const r = out(v);
      if (r) el.setAttribute(attr, r);
    };
    const setSrcset = (el, attr) => {
      const v = el.getAttribute(attr);
      if (!v) return;
      el.setAttribute(
        attr,
        parseSrcset(v)
          .map((p) => (out(p.url) || p.url) + (p.desc ? " " + p.desc : ""))
          .join(", ")
      );
    };

    root.querySelectorAll("img[src]").forEach((el) => setAttr(el, "src"));
    root.querySelectorAll("img[srcset], source[srcset]").forEach((el) => setSrcset(el, "srcset"));
    root.querySelectorAll("video[poster]").forEach((el) => setAttr(el, "poster"));
    root
      .querySelectorAll("video[src], audio[src], track[src], source[src], embed[src]")
      .forEach((el) => setAttr(el, "src"));
    root.querySelectorAll("object[data]").forEach((el) => setAttr(el, "data"));
    root.querySelectorAll('input[type="image"][src]').forEach((el) => setAttr(el, "src"));
    root
      .querySelectorAll(
        'link[rel~="icon"][href], link[rel="apple-touch-icon"][href], link[rel="mask-icon"][href], link[rel="preload"][href]'
      )
      .forEach((el) => setAttr(el, "href"));

    root.querySelectorAll("[style]").forEach((el) => {
      const s = el.getAttribute("style");
      if (!s || s.indexOf("url(") < 0) return;
      el.setAttribute(
        "style",
        rewriteCssRefs(s, baseHref, (abs) => {
          const a = store.byUrl.get(abs);
          if (!a) return abs;
          if (opts.mode === "single") return a.status === "ok" ? store.dataUri(a) : a.url;
          return a.status === "ok" && a._name ? "assets/" + store.name(a) : a.url;
        })
      );
    });

    root.querySelectorAll("script[src]").forEach((el) => {
      el.removeAttribute("integrity");
      el.removeAttribute("crossorigin");
      el.removeAttribute("nonce");
      const abs = absUrl(el.getAttribute("src"), baseHref);
      const a = abs && store.byUrl.get(abs);
      if (!a || a.status !== "ok") {
        if (abs) el.setAttribute("src", abs);
        return;
      }
      if (opts.mode === "zip") {
        el.setAttribute("src", "assets/" + store.name(a));
        return;
      }
      if (opts.inlineJs) {
        const code = td.decode(b64ToBytes(a.base64));
        el.removeAttribute("src");
        el.textContent = code.replace(/<\/(script)/gi, "<\\/$1");
      } else {
        el.setAttribute("src", "data:text/javascript;base64," + a.base64);
      }
    });
  }

  async function collectStyles(root, store, baseHref) {
    const tasks = [];
    for (const el of [...root.querySelectorAll('link[rel~="stylesheet"][href]')]) {
      const abs = absUrl(el.getAttribute("href"), baseHref);
      if (!isFetchable(abs)) continue;
      let text = "";
      try {
        const r = await bgFetch(abs);
        if (r && r.ok) text = td.decode(b64ToBytes(r.base64));
        else continue;
      } catch (e) {
        continue;
      }
      text = await inlineImports(text, abs, new Set(), 0);
      scanCssAssets(text, abs, store);
      tasks.push({
        type: "link",
        el,
        url: abs,
        baseUrl: abs,
        media: el.getAttribute("media") || "",
        text,
      });
    }
    for (const el of [...root.querySelectorAll("style")]) {
      let text = el.textContent || "";
      if (text.indexOf("url(") < 0 && text.indexOf("@import") < 0) continue;
      text = await inlineImports(text, baseHref, new Set(), 0);
      scanCssAssets(text, baseHref, store);
      tasks.push({ type: "inline", el, baseUrl: baseHref, media: el.getAttribute("media") || "", text });
    }
    return tasks;
  }

  async function inlineImports(text, baseUrl, seen, depth) {
    if (depth > 5) return text.replace(RX_CSS_IMPORT, "");
    const imports = [];
    text.replace(RX_CSS_IMPORT, (full, q1, u1, q2, u2, media) => {
      imports.push({ full, raw: u1 || u2, media: (media || "").trim() });
      return full;
    });
    for (const imp of imports) {
      const abs = absUrl(imp.raw, baseUrl);
      let repl = "";
      if (abs && isFetchable(abs) && !seen.has(abs)) {
        seen.add(abs);
        try {
          const r = await bgFetch(abs);
          if (r && r.ok) {
            let it = td.decode(b64ToBytes(r.base64));
            it = await inlineImports(it, abs, seen, depth + 1);
            it = rebaseCssUrls(it, abs);
            repl = imp.media ? "@media " + imp.media + " {\n" + it + "\n}\n" : it + "\n";
          }
        } catch (e) {}
      }
      text = text.split(imp.full).join(repl);
    }
    return text;
  }

  function rebaseCssUrls(text, baseUrl) {
    return text.replace(RX_CSS_URL, (full, q, u) => {
      if (!u || /^(data:|#)/i.test(u) || /^[a-z]+:\/\//i.test(u)) return full;
      const abs = absUrl(u, baseUrl);
      return abs ? 'url("' + abs + '")' : full;
    });
  }

  function scanCssAssets(text, baseUrl, store) {
    let m;
    RX_CSS_URL.lastIndex = 0;
    while ((m = RX_CSS_URL.exec(text))) {
      const u = m[2];
      if (!u || /^(data:|#)/i.test(u)) continue;
      const abs = absUrl(u, baseUrl);
      if (isFetchable(abs))
        store.add(abs, /\.(woff2?|ttf|otf|eot)(\?|#|$)/i.test(abs) ? "font" : "image");
    }
  }

  function rewriteCssRefs(text, baseUrl, resolver) {
    return text.replace(RX_CSS_URL, (full, q, u) => {
      if (!u || /^(data:|#)/i.test(u)) return full;
      const abs = absUrl(u, baseUrl);
      if (!abs) return full;
      const rep = resolver(abs);
      return rep ? 'url("' + rep + '")' : full;
    });
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    (document.body || document.documentElement).appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 60000);
  }
})();
