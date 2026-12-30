(() => {
  "use strict";

  const SAVED_KEY = "playstore_app_saved_v1";
  const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // 326.73

  let appData = null;
  let currentLightboxIndex = 0;
  let downloadTimer = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    if (!url) return "#";
    const trimmed = String(url).trim();
    if (/^(https?:|mailto:|tel:|data:image\/|\.\/|\.\.\/|\/)/i.test(trimmed)) {
      return trimmed;
    }
    return "#";
  }

  function starSvg(filled = true, size = 14) {
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${filled ? "currentColor" : "#dadce0"}" aria-hidden="true"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>`;
  }

  function safetyIconSvg(type) {
    const icons = {
      share: `<svg class="safety-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>`,
      lock: `<svg class="safety-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`,
      shield: `<svg class="safety-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>`,
      cloud: `<svg class="safety-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"></path></svg>`,
    };
    return icons[type] || icons.shield;
  }

  function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add("hidden"), 2800);
  }

  /* ------------------------------------------------------------
     Fetch Public App Metadata from Backend (No Drive URL exposed)
     ------------------------------------------------------------ */
  async function loadAppFromBackend() {
    try {
      const res = await fetch("/api/app", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load app info");
      appData = await res.json();
      renderApp();
    } catch {
      $("appName").textContent = "Unable to load app";
      $("installBtn").disabled = true;
      showToast("Please refresh the page");
    }
  }

  function formatVersionBadge(ver) {
    const clean = String(ver || "1.0.0").trim().replace(/^ver(?:sion)?\.?\s*/i, "").replace(/^v/i, "");
    return `v${clean || "1.0.0"}`;
  }

  function renderApp() {
    if (!appData) return;

    document.title = `${appData.appName} — ${appData.storeName || "App Store"}`;
    $("storeName").textContent = appData.storeName || "App Store";
    $("appName").textContent = appData.appName;

    const devLink = $("developerName");
    devLink.textContent = appData.developerName || "";
    devLink.href = safeUrl(appData.developerWebsite);

    const icon = $("appIcon");
    icon.src = safeUrl(appData.iconUrl || "./assets/icon.svg");
    icon.alt = `${appData.appName} icon`;

    $("statRating").textContent = appData.rating || "4.8";
    $("statReviews").textContent = appData.reviewCount || "Reviews";
    $("statSize").textContent = appData.fileSize || "APK";
    $("statAge").textContent = appData.ageRating || "3+";
    $("statAgeLabel").textContent = appData.ageLabel || "Everyone";
    $("statDownloads").textContent = appData.downloads || "10K+";

    $("deviceCompatText").innerHTML = `Available for Android devices • <strong>${escapeHtml(formatVersionBadge(appData.version))}</strong> • ${escapeHtml(appData.fileSize || "APK")} • APK Package`;
    $("footerBrandText").textContent = `© ${new Date().getFullYear()} ${appData.developerName || appData.appName}`;

    // Disable button gracefully if backend hasn't set the link yet
    const installBtn = $("installBtn");
    const installLabel = $("installBtnLabel");
    if (appData.downloadReady === false) {
      installLabel.textContent = "Coming Soon";
    } else {
      installLabel.textContent = "Install";
    }
    installBtn.disabled = false;

    renderScreenshots();

    $("aboutShort").textContent = appData.aboutShort || appData.tagline || "";
    $("updatedOn").textContent = appData.updatedOn || "—";
    $("appVersionMeta").textContent = appData.version || "1.0.0";
    $("requiresAndroid").textContent = appData.requiresAndroid || "Android 8.0+";

    const tags = Array.isArray(appData.tags) ? appData.tags : [];
    $("tagsRow").innerHTML = tags
      .map((tag) => `<span class="tag-chip">${escapeHtml(tag)}</span>`)
      .join("");

    const safetyItems = Array.isArray(appData.dataSafety) ? appData.dataSafety : [];
    $("dataSafetyBox").innerHTML = safetyItems
      .map(
        (item) => `
        <div class="safety-item">
          ${safetyIconSvg(item.icon)}
          <div>
            <strong>${escapeHtml(item.title)}</strong>
            <p>${escapeHtml(item.detail)}</p>
          </div>
        </div>`
      )
      .join("");

    renderRatingsAndReviews();

    const whatsNew = Array.isArray(appData.whatsNew) ? appData.whatsNew : [];
    $("whatsNewList").innerHTML = whatsNew.length
      ? whatsNew.map((line) => `<li>${escapeHtml(line)}</li>`).join("")
      : "<li>Initial release.</li>";

    const infoRows = [
      ["Version", appData.version || "1.0.0"],
      ["Updated on", appData.updatedOn || "—"],
      ["Requires", appData.requiresAndroid || "Android 8.0+"],
      ["Download size", appData.fileSize || "—"],
      ["Downloads", appData.downloads || "—"],
      ["Category", appData.category || "App"],
      ["Package", appData.packageName || "—"],
    ];
    if (appData.sha256) {
      infoRows.push(["SHA-256", `${appData.sha256.slice(0, 14)}…`]);
    }
    $("apkInfoList").innerHTML = infoRows
      .map(([label, val]) => `<div class="info-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(val)}</dd></div>`)
      .join("");

    const supportHtml = [];
    if (appData.developerWebsite && appData.developerWebsite !== "https://example.com") {
      supportHtml.push(`
        <a class="support-item" href="${safeUrl(appData.developerWebsite)}" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
          <span>Website</span>
        </a>`);
    }
    if (appData.developerEmail) {
      supportHtml.push(`
        <a class="support-item" href="mailto:${escapeHtml(appData.developerEmail)}">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
          <span>${escapeHtml(appData.developerEmail)}</span>
        </a>`);
    }
    supportHtml.push(`
      <button class="support-item" type="button" id="sidebarGuideBtn" style="border:none;background:transparent;width:100%;text-align:left;">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        <span>How to install APK</span>
      </button>`);
    $("supportLinks").innerHTML = supportHtml.join("");
    const sidebarGuideBtn = $("sidebarGuideBtn");
    if (sidebarGuideBtn) {
      sidebarGuideBtn.addEventListener("click", openInstallGuideModal);
    }

    try {
      updateWishlistButton(localStorage.getItem(SAVED_KEY) === "1");
    } catch {
      updateWishlistButton(false);
    }
  }

  function renderScreenshots() {
    const track = $("screenshotsTrack");
    const shots = Array.isArray(appData.screenshots) && appData.screenshots.length
      ? appData.screenshots
      : ["./assets/screenshot-1.svg"];

    track.innerHTML = shots
      .map(
        (src, i) => `
        <button type="button" class="screenshot-card" data-index="${i}" aria-label="Open screenshot ${i + 1}">
          <img src="${safeUrl(src)}" alt="${escapeHtml(appData.appName)} screenshot ${i + 1}" loading="lazy" />
        </button>`
      )
      .join("");

    track.querySelectorAll(".screenshot-card").forEach((btn) => {
      btn.addEventListener("click", () => openLightbox(Number(btn.dataset.index)));
    });
  }

  function renderRatingsAndReviews() {
    const parsedRating = parseFloat(appData.rating);
    const hasNumericRating = !Number.isNaN(parsedRating);
    const ratingVal = hasNumericRating ? Math.max(0, Math.min(5, parsedRating)) : 0;
    $("ratingBig").textContent = hasNumericRating ? ratingVal.toFixed(1) : (appData.rating || "New");
    $("ratingTotalBig").textContent = hasNumericRating ? (appData.reviewCount || "") : "New release";

    const fullStars = hasNumericRating ? Math.round(ratingVal) : 0;
    $("ratingStarsBig").innerHTML = Array.from({ length: 5 }, (_, i) => starSvg(i < fullStars, 16)).join("");

    const dist = appData.ratingDistribution || { 5: 80, 4: 12, 3: 4, 2: 2, 1: 2 };
    $("ratingBars").innerHTML = [5, 4, 3, 2, 1]
      .map((star) => {
        const pct = Math.max(0, Math.min(100, Number(dist[star] || 0)));
        return `
          <div class="rating-bar-row">
            <span>${star}</span>
            <div class="rating-bar-track">
              <div class="rating-bar-fill" style="width: ${pct}%"></div>
            </div>
          </div>`;
      })
      .join("");

    const reviews = Array.isArray(appData.reviews) ? appData.reviews : [];
    const list = $("reviewsList");
    if (!reviews.length) {
      list.innerHTML = `<p style="color:var(--text-secondary);margin:0;">No reviews yet.</p>`;
      return;
    }

    list.innerHTML = reviews
      .map((rev, idx) => {
        const stars = Array.from({ length: 5 }, (_, i) => starSvg(i < (rev.rating || 5), 13)).join("");
        const initials = escapeHtml((rev.initials || rev.name || "U").slice(0, 1).toUpperCase());
        return `
          <article class="review-card">
            <div class="review-author">
              <div class="review-avatar" style="background:${escapeHtml(rev.color || "#01875f")}">${initials}</div>
              <div>
                <div class="review-name">${escapeHtml(rev.name)}</div>
                <div class="review-meta">
                  <span class="review-stars">${stars}</span>
                  <span>${escapeHtml(rev.date)}</span>
                </div>
              </div>
            </div>
            <p class="review-text">${escapeHtml(rev.text)}</p>
            <div class="review-helpful">
              <span id="helpfulText-${idx}">${Number(rev.helpfulCount || 0)} people found this helpful</span>
              <button type="button" class="helpful-btn" data-idx="${idx}" data-count="${Number(rev.helpfulCount || 0)}">Yes</button>
            </div>
          </article>`;
      })
      .join("");

    list.querySelectorAll(".helpful-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const active = btn.classList.toggle("active");
        const base = Number(btn.dataset.count || 0);
        const textEl = $(`helpfulText-${btn.dataset.idx}`);
        if (textEl) {
          textEl.textContent = `${base + (active ? 1 : 0)} people found this helpful`;
        }
      });
    });
  }

  /* ------------------------------------------------------------
     Download Flow (strictly hits backend /api/download)
     ------------------------------------------------------------ */
  function setProgress(pct) {
    const clamped = Math.max(0, Math.min(100, pct));
    const offset = RING_CIRCUMFERENCE * (1 - clamped / 100);
    $("progressRingBar").style.strokeDashoffset = String(offset);
    $("linearProgressBar").style.width = `${clamped}%`;
  }

  function resetDownloadUI() {
    clearInterval(downloadTimer);
    downloadTimer = null;
    $("iconWrapper").classList.remove("downloading");
    $("installBtn").disabled = false;
    $("installBtnLabel").textContent = appData?.downloadReady === false ? "Coming Soon" : "Install";
    setProgress(0);
  }

  function handleInstallClick() {
    if (!appData) return;

    if (appData.downloadReady === false) {
      showToast("APK download will be available soon.");
      return;
    }

    if (downloadTimer) return;

    const endpoint = appData.downloadEndpoint || "/api/download";
    const statusBox = $("downloadStatus");
    const fallbackBox = $("downloadFallback");
    const btn = $("installBtn");
    const btnLabel = $("installBtnLabel");

    statusBox.classList.remove("hidden");
    fallbackBox.classList.add("hidden");
    $("iconWrapper").classList.add("downloading");
    btn.disabled = true;
    btnLabel.textContent = "Pending...";
    $("statusTitle").textContent = "Preparing download...";
    $("statusSubtitle").textContent = `${appData.appName} ${formatVersionBadge(appData.version)} • ${appData.fileSize || "APK"}`;
    $("directDownloadLink").href = endpoint;

    let pct = 10;
    setProgress(pct);

    downloadTimer = setInterval(() => {
      pct += pct < 50 ? 18 : pct < 85 ? 14 : 10;
      if (pct >= 100) {
        pct = 100;
        setProgress(100);
        clearInterval(downloadTimer);
        downloadTimer = null;

        $("statusTitle").textContent = "Downloading APK...";
        $("statusSubtitle").textContent = `Check your browser downloads for ${appData.apkFileName || `${appData.appName}.apk`}`;
        fallbackBox.classList.remove("hidden");

        // Trigger backend redirect download (Drive URL stays hidden on backend)
        const link = document.createElement("a");
        link.href = endpoint;
        link.rel = "noopener noreferrer";
        document.body.appendChild(link);
        link.click();
        link.remove();

        showToast("Download started");

        setTimeout(() => {
          $("iconWrapper").classList.remove("downloading");
          btn.disabled = false;
          btnLabel.textContent = "Download again";
        }, 700);
      } else {
        setProgress(pct);
        btnLabel.textContent = `Downloading ${Math.round(pct)}%`;
        $("statusTitle").textContent = `Preparing APK (${Math.round(pct)}%)...`;
      }
    }, 170);
  }

  /* ------------------------------------------------------------
     Modals (About, App Info, Install Guide, Lightbox)
     ------------------------------------------------------------ */
  function openModal(id) {
    $(id).classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeModal(id) {
    $(id).classList.add("hidden");
    const anyOpen = Array.from(document.querySelectorAll(".modal-overlay")).some(
      (el) => !el.classList.contains("hidden")
    );
    if (!anyOpen) document.body.style.overflow = "";
  }

  function openAboutModal() {
    if (!appData) return;
    $("infoModalTitle").textContent = `About ${appData.appName}`;
    const paras = Array.isArray(appData.aboutFull) ? appData.aboutFull : [appData.aboutShort];
    $("infoModalBody").innerHTML = `
      ${paras.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
      <h4>App info</h4>
      <dl class="info-list">
        <div class="info-row"><dt>Version</dt><dd>${escapeHtml(appData.version || "1.0.0")}</dd></div>
        <div class="info-row"><dt>Updated on</dt><dd>${escapeHtml(appData.updatedOn || "—")}</dd></div>
        <div class="info-row"><dt>Requires Android</dt><dd>${escapeHtml(appData.requiresAndroid || "Android 8.0+")}</dd></div>
        <div class="info-row"><dt>Package name</dt><dd>${escapeHtml(appData.packageName || "—")}</dd></div>
        <div class="info-row"><dt>Download size</dt><dd>${escapeHtml(appData.fileSize || "—")}</dd></div>
        ${appData.sha256 ? `<div class="info-row"><dt>SHA-256</dt><dd style="font-family:monospace;font-size:12px;">${escapeHtml(appData.sha256)}</dd></div>` : ""}
      </dl>
    `;
    openModal("infoModal");
  }

  function openInstallGuideModal() {
    if (!appData) return;
    $("infoModalTitle").textContent = "How to install this APK";
    $("infoModalBody").innerHTML = `
      <ol class="install-steps">
        <li>Tap <strong>Install</strong> to download <code>${escapeHtml(appData.apkFileName || `${appData.appName}.apk`)}</code>.</li>
        <li>Once the download completes, tap the file from your notification bar or browser Downloads.</li>
        <li>If prompted by Android, enable <strong>Allow from this source</strong> for your browser.</li>
        <li>Tap <strong>Install</strong> and wait a few seconds for setup to finish.</li>
      </ol>
      ${
        appData.sha256
          ? `<h4>Integrity checksum (SHA-256)</h4><p style="font-family:monospace;font-size:12px;word-break:break-all;background:#f1f3f4;padding:10px;border-radius:8px;">${escapeHtml(appData.sha256)}</p>`
          : ""
      }
    `;
    openModal("infoModal");
  }

  function openSafetyModal() {
    if (!appData) return;
    $("infoModalTitle").textContent = "App safety & details";
    $("infoModalBody").innerHTML = `
      <p>Download the latest official release directly from this page.</p>
      <dl class="info-list">
        <div class="info-row"><dt>Developer</dt><dd>${escapeHtml(appData.developerName || "—")}</dd></div>
        <div class="info-row"><dt>Package name</dt><dd>${escapeHtml(appData.packageName || "—")}</dd></div>
        <div class="info-row"><dt>Version</dt><dd>${escapeHtml(appData.version || "1.0.0")}</dd></div>
        <div class="info-row"><dt>File size</dt><dd>${escapeHtml(appData.fileSize || "—")}</dd></div>
        <div class="info-row"><dt>Requires</dt><dd>${escapeHtml(appData.requiresAndroid || "Android 8.0+")}</dd></div>
      </dl>
    `;
    openModal("infoModal");
  }

  function openLightbox(index) {
    const shots = appData?.screenshots || [];
    if (!shots.length) return;
    currentLightboxIndex = (index + shots.length) % shots.length;
    $("lightboxImg").src = safeUrl(shots[currentLightboxIndex]);
    $("lightboxCounter").textContent = `${currentLightboxIndex + 1} / ${shots.length}`;
    openModal("lightboxModal");
  }

  function updateWishlistButton(saved) {
    const btn = $("wishlistBtn");
    const label = $("wishlistLabel");
    const icon = $("wishlistIcon");
    btn.setAttribute("aria-pressed", saved ? "true" : "false");
    label.textContent = saved ? "Saved" : "Save";
    icon.setAttribute("fill", saved ? "currentColor" : "none");
  }

  function toggleWishlist() {
    const next = $("wishlistBtn").getAttribute("aria-pressed") !== "true";
    updateWishlistButton(next);
    try {
      localStorage.setItem(SAVED_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
    showToast(next ? `${appData?.appName || "App"} saved` : "Removed from saved");
  }

  async function shareApp() {
    const shareData = {
      title: appData?.appName || "App Download",
      text: `Download ${appData?.appName || "this app"} (${formatVersionBadge(appData?.version)})`,
      url: window.location.href,
    };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Page link copied to clipboard");
    } catch {
      showToast("Copy the link from your browser address bar");
    }
  }

  function bindEvents() {
    $("installBtn").addEventListener("click", handleInstallClick);
    $("cancelDownloadBtn").addEventListener("click", () => {
      resetDownloadUI();
      $("downloadStatus").classList.add("hidden");
      showToast("Download cancelled");
    });

    $("shareBtn").addEventListener("click", shareApp);
    $("headerShareBtn").addEventListener("click", shareApp);
    $("wishlistBtn").addEventListener("click", toggleWishlist);

    $("openAboutModalBtn").addEventListener("click", openAboutModal);
    $("headerInfoBtn").addEventListener("click", openSafetyModal);
    $("openSafetyModalBtn").addEventListener("click", openSafetyModal);
    $("howToInstallBtn").addEventListener("click", openInstallGuideModal);
    $("footerInstallGuideBtn").addEventListener("click", openInstallGuideModal);

    $("carouselPrev").addEventListener("click", () => {
      $("screenshotsTrack").scrollBy({ left: -320, behavior: "smooth" });
    });
    $("carouselNext").addEventListener("click", () => {
      $("screenshotsTrack").scrollBy({ left: 320, behavior: "smooth" });
    });

    $("infoModalClose").addEventListener("click", () => closeModal("infoModal"));
    $("lightboxClose").addEventListener("click", () => closeModal("lightboxModal"));

    ["infoModal", "lightboxModal"].forEach((id) => {
      $(id).addEventListener("click", (e) => {
        if (e.target === $(id)) closeModal(id);
      });
    });

    $("lightboxPrev").addEventListener("click", (e) => {
      e.stopPropagation();
      openLightbox(currentLightboxIndex - 1);
    });
    $("lightboxNext").addEventListener("click", (e) => {
      e.stopPropagation();
      openLightbox(currentLightboxIndex + 1);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal("lightboxModal");
        closeModal("infoModal");
      } else if (!$("lightboxModal").classList.contains("hidden")) {
        if (e.key === "ArrowLeft") openLightbox(currentLightboxIndex - 1);
        if (e.key === "ArrowRight") openLightbox(currentLightboxIndex + 1);
      }
    });
  }

  bindEvents();
  loadAppFromBackend();
})();
