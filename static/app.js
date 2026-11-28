const pageTransition = async (url, options = {}, push = true) => {
  const shell = document.querySelector(".app-shell");
  if (!shell) {
    window.location.assign(url);
    return;
  }

  try {
    const cachedPage = (!options.method || options.method === "GET") && prefetchedPages.get(new URL(url, window.location.href).href);
    const page = cachedPage
      ? await cachedPage
      : await fetch(url, {
          ...options,
          headers: { "X-Requested-With": "fetch", ...(options.headers || {}) },
          credentials: "same-origin",
        }).then(async response => {
          if (!response.ok || !response.url.startsWith(window.location.origin)) throw new Error("Page request failed");
          return { html: await response.text(), url: response.url };
        });
    if (!page) throw new Error("Page request failed");
    const html = page.html;
    const nextDocument = new DOMParser().parseFromString(html, "text/html");
    const nextShell = nextDocument.querySelector(".app-shell");
    if (!nextShell) {
      window.location.assign(page.url);
      return;
    }

    shell.replaceWith(nextShell);
    document.querySelectorAll("#editModal, #deleteModal").forEach(element => element.remove());
    nextDocument.querySelectorAll("#editModal, #deleteModal").forEach(element => document.body.append(element));
    document.title = nextDocument.title;
    if (push && page.url !== window.location.href) history.pushState({}, "", page.url);
    initializeDashboard();
  } catch {
    window.location.assign(url);
  }
};

// Keep the shared app shell in place while navigating between app pages. This
// avoids a full document reload and makes page changes feel immediate.
const prefetchedPages = new Map();
const prefetchPage = url => {
  const target = new URL(url, window.location.href);
  if (target.origin !== window.location.origin || target.href === window.location.href || prefetchedPages.has(target.href)) return;
  const request = fetch(target.href, {
    headers: { "X-Requested-With": "fetch" },
    credentials: "same-origin",
  }).then(response => {
    if (!response.ok || !response.url.startsWith(window.location.origin)) throw new Error("Prefetch failed");
    return response.text().then(html => ({ html, url: response.url }));
  }).catch(() => null);
  prefetchedPages.set(target.href, request);
};

document.addEventListener("pointerover", event => {
  const link = event.target.closest(".app-shell a[href]");
  if (link && !link.target && !link.hasAttribute("download") && !link.classList.contains("sidebar-logout")) prefetchPage(link.href);
});

document.addEventListener("click", event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest(".app-shell a[href]");
  if (!link || link.target || link.hasAttribute("download")) return;
  const target = new URL(link.href, window.location.href);
  if (target.origin !== window.location.origin || target.href === window.location.href) return;
  event.preventDefault();
  pageTransition(target.href);
});

window.addEventListener("popstate", () => pageTransition(window.location.href, {}, false));

let dhakaClockInterval = null;
function initializeDashboard() {
  initializeAppLock();
  const datePicker = document.getElementById("datePicker");
  if (datePicker) {
    datePicker.addEventListener("change", () => {
      if (datePicker.value) {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set("date", datePicker.value);
        window.location.assign(nextUrl.toString());
      }
    });
  }

  document.querySelectorAll(".toggle-form").forEach(form => {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector(".check-btn");
      const row = form.closest(".task-row");
      if (!button || !row || button.disabled) return;

      const wasChecked = button.classList.contains("checked");
      const setChecked = checked => {
        button.classList.toggle("checked", checked);
        row.classList.toggle("is-complete", checked);
        button.innerHTML = checked ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>' : "";
        button.setAttribute("aria-label", checked ? "Mark task incomplete" : "Mark task complete");
      };

      setChecked(!wasChecked);
      button.disabled = true;
      try {
        const response = await fetch(form.action, {
          method: "POST",
          body: new FormData(form),
          headers: { "X-Requested-With": "fetch" },
          credentials: "same-origin",
        });
        if (!response.ok || !response.url.startsWith(window.location.origin)) throw new Error("Task update failed");
        const html = await response.text();
        const updatedDocument = new DOMParser().parseFromString(html, "text/html");
        const updatedStats = updatedDocument.querySelector(".stats-grid");
        const currentStats = document.querySelector(".stats-grid");
        if (updatedStats && currentStats) currentStats.replaceWith(updatedStats);
      } catch {
        setChecked(wasChecked);
      } finally {
        button.disabled = false;
      }
    });
  });

  document.querySelectorAll('.app-shell form[method="POST"]').forEach(form => {
    if (form.classList.contains("delete-form") || form.classList.contains("toggle-form") || form.classList.contains("app-confirm-form")) return;
    form.addEventListener("submit", event => {
      event.preventDefault();
      const submitter = event.submitter;
      if (submitter) submitter.disabled = true;
      pageTransition(form.action, { method: "POST", body: new FormData(form, submitter) });
    });
  });

  const appConfirmModal = document.getElementById("appConfirmModal");
  if (appConfirmModal) {
    let pendingAction = null;
    const confirmTitle = document.getElementById("appConfirmTitle");
    const confirmMessage = document.getElementById("appConfirmMessage");
    const confirmAction = document.getElementById("confirmAppAction");
    const closeAppConfirm = () => {
      appConfirmModal.classList.remove("show");
      pendingAction = null;
    };

    document.querySelectorAll(".app-confirm-form").forEach(form => {
      form.addEventListener("submit", event => {
        event.preventDefault();
        pendingAction = form;
        confirmTitle.textContent = form.dataset.confirmTitle || "Confirm this action?";
        confirmMessage.textContent = form.dataset.confirmMessage || "Are you sure you want to continue?";
        confirmAction.textContent = form.dataset.confirmAction || "Confirm";
        confirmAction.classList.toggle("danger-btn", form.dataset.confirmAction === "Delete");
        appConfirmModal.classList.add("show");
        confirmAction.focus();
      });
    });

    document.getElementById("cancelAppConfirm").addEventListener("click", closeAppConfirm);
    confirmAction.addEventListener("click", () => {
      if (!pendingAction) return;
      const form = pendingAction;
      const actionUrl = form.action;
      pendingAction = null;
      appConfirmModal.classList.remove("show");
      pageTransition(actionUrl, { method: "POST", body: new FormData(form) });
    });
    appConfirmModal.addEventListener("click", event => {
      if (event.target === appConfirmModal) closeAppConfirm();
    });
    appConfirmModal.addEventListener("keydown", event => {
      if (event.key === "Escape") closeAppConfirm();
    });
  }

  const modal = document.getElementById("editModal");
  const editForm = document.getElementById("editForm");
  const editTitle = document.getElementById("editTitle");
  const editTime = document.getElementById("editTime");
  const closeModal = document.getElementById("closeModal");

  document.querySelectorAll(".edit-btn").forEach(button => {
    button.addEventListener("click", () => {
      editTitle.value = button.dataset.title || "";
      if (editTime) editTime.value = button.dataset.time || "";
      editForm.action = `/tasks/edit/${button.dataset.id}`;
      modal.classList.add("show");
      editTitle.focus();
    });
  });

  const syllabusEditModal = document.getElementById("syllabusEditModal");
  const syllabusEditForm = document.getElementById("syllabusEditForm");
  document.querySelectorAll(".syllabus-edit-btn").forEach(button => {
    button.addEventListener("click", () => {
      document.getElementById("editSyllabusSubject").value = button.dataset.subject || "";
      document.getElementById("editSyllabusTopic").value = button.dataset.topic || "";
      document.getElementById("editSyllabusNote").value = button.dataset.note || "";
      syllabusEditForm.action = `/syllabus/edit/${button.dataset.id}`;
      syllabusEditModal.classList.add("show");
      document.getElementById("editSyllabusTopic").focus();
    });
  });
  const closeSyllabusEdit = document.getElementById("closeSyllabusEdit");
  if (closeSyllabusEdit) closeSyllabusEdit.addEventListener("click", () => syllabusEditModal.classList.remove("show"));
  if (syllabusEditModal) {
    syllabusEditModal.addEventListener("click", event => {
      if (event.target === syllabusEditModal) syllabusEditModal.classList.remove("show");
    });
  }

  if (closeModal) closeModal.addEventListener("click", () => modal.classList.remove("show"));
  if (modal) {
    modal.addEventListener("click", event => {
      if (event.target === modal) modal.classList.remove("show");
    });
  }

  const deleteModal = document.getElementById("deleteModal");
  const cancelDelete = document.getElementById("cancelDelete");
  const confirmDelete = document.getElementById("confirmDelete");
  let pendingDeleteForm = null;

  document.querySelectorAll(".delete-form").forEach(form => {
    form.addEventListener("submit", event => {
      event.preventDefault();
      pendingDeleteForm = form;
      deleteModal.classList.add("show");
      confirmDelete.focus();
    });
  });

  const closeDeleteModal = () => {
    deleteModal.classList.remove("show");
    pendingDeleteForm = null;
  };

  if (cancelDelete) cancelDelete.addEventListener("click", closeDeleteModal);
  if (deleteModal) {
    deleteModal.addEventListener("click", event => {
      if (event.target === deleteModal) closeDeleteModal();
    });
  }
  if (confirmDelete) {
    confirmDelete.addEventListener("click", () => {
      if (!pendingDeleteForm) return;
      pendingDeleteForm.submit();
      pendingDeleteForm = null;
      deleteModal.classList.remove("show");
    });
  }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && deleteModal?.classList.contains("show")) {
      closeDeleteModal();
    }
  });

  const drivePhotoInput = document.getElementById("drivePhotoUrl");
  const profileAvatar = document.getElementById("profileAvatar");
  const profileNameInput = document.getElementById("profileName");
  const profilePreviewName = document.getElementById("profilePreviewName");
  const profileAvatarInitial = document.getElementById("profileAvatarInitial");

  if (drivePhotoInput && profileAvatar) {
    const findDriveFileId = value => {
      try {
        const url = new URL(value);
        if (url.hostname !== 'drive.google.com') return null;
        const pathMatch = url.pathname.match(/\/d\/([A-Za-z0-9_-]+)/);
        const id = pathMatch ? pathMatch[1] : url.searchParams.get('id');
        return id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
      } catch {
        return null;
      }
    };

    drivePhotoInput.addEventListener("input", () => {
      const fileId = findDriveFileId(drivePhotoInput.value.trim());
      let image = profileAvatar.querySelector("img");
      if (!fileId) {
        if (image) image.remove();
        return;
      }
      if (!image) {
        image = document.createElement("img");
        image.alt = "";
        image.referrerPolicy = "no-referrer";
        image.onerror = () => image.remove();
        profileAvatar.appendChild(image);
      }
      image.src = `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w256`;
    });
  }

  if (profileNameInput && profilePreviewName && profileAvatarInitial) {
    profileNameInput.addEventListener("input", () => {
      const name = profileNameInput.value.trim();
      profilePreviewName.textContent = name || "Your name";
      profileAvatarInitial.textContent = name ? name[0].toUpperCase() : "?";
    });
  }

  const dhakaClock = document.getElementById("dhakaClock");
  if (dhakaClockInterval) window.clearInterval(dhakaClockInterval);
  if (dhakaClock) {
    const updateDhakaClock = () => {
      dhakaClock.textContent = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Dhaka",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(new Date());
    };
    updateDhakaClock();
    dhakaClockInterval = window.setInterval(updateDhakaClock, 1000);
  }
}

function initializeAppLock() {
  const button = document.querySelector(".app-lock-toggle");
  const bridge = window.DaymarkAndroid;
  if (!button || !bridge) return;
  const modal = document.getElementById("unlockModal");
  const form = document.getElementById("unlockForm");
  const codeInput = document.getElementById("unlockCode");
  const message = document.getElementById("unlockMessage");
  const error = document.getElementById("unlockError");
  const verifyButton = document.getElementById("verifyUnlock");
  const resendButton = document.getElementById("resendUnlockCode");
  const modeModal = document.getElementById("lockModeModal");
  const timerFields = document.getElementById("lockTimerFields");
  const timerError = document.getElementById("lockTimerError");
  const modeStatus = document.getElementById("lockModeStatus");
  const lockCountdown = document.getElementById("lockCountdown");
  const emergencyUnlockButton = document.getElementById("emergencyUnlock");
  const timerHours = document.getElementById("lockTimerHours");
  const timerMinutes = document.getElementById("lockTimerMinutes");
  let resendTimer = null;
  let lockStatusTimer = null;
  button.hidden = false;
  const sync = () => {
    const locked = bridge.isLocked();
    const mode = locked ? bridge.getLockMode() : "free";
    button.setAttribute("aria-pressed", String(locked));
    button.setAttribute("aria-label", locked ? `${mode} lock active` : "Choose app lock mode");
    button.title = locked ? `${mode} lock active` : "Choose app lock mode";
    button.innerHTML = locked
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v1m-4 7v2"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg>';
  };
  const setError = text => {
    error.textContent = text || "";
    error.hidden = !text;
  };
  const startResendTimer = seconds => {
    if (resendTimer) window.clearInterval(resendTimer);
    let remaining = seconds;
    resendButton.disabled = remaining > 0;
    const update = () => {
      resendButton.textContent = remaining > 0 ? `Resend code in ${remaining}s` : "Resend code";
      resendButton.disabled = remaining > 0;
      if (remaining <= 0 && resendTimer) {
        window.clearInterval(resendTimer);
        resendTimer = null;
      }
      remaining -= 1;
    };
    update();
    if (seconds > 0) resendTimer = window.setInterval(update, 1000);
  };
  const sendCode = async () => {
    setError("");
    resendButton.disabled = true;
    message.textContent = "Sending a verification code…";
    try {
      const response = await fetch(modal.dataset.sendUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "fetch" },
        credentials: "same-origin",
        body: "{}",
      });
      const result = await response.json();
      if (response.status === 429 && result.already_sent) {
        message.textContent = `A code is already active for ${result.email_hint}. Enter it below.`;
        startResendTimer(result.retry_after || 60);
        codeInput.focus();
        return;
      }
      if (!response.ok) throw new Error(result.error || "Could not send the code.");
      message.textContent = `We sent a six-digit code to ${result.email_hint}. It expires in 5 minutes.`;
      startResendTimer(result.retry_after || 60);
      codeInput.focus();
    } catch (sendError) {
      message.textContent = "The code could not be sent.";
      setError(sendError.message || "Check your connection and try again.");
      resendButton.textContent = "Try sending again";
      resendButton.disabled = false;
    }
  };
  const openUnlock = () => {
    modal.classList.add("show");
    codeInput.value = "";
    sendCode();
  };
  const closeUnlock = () => {
    modal.classList.remove("show");
    setError("");
  };
  const closeModePicker = () => {
    modeModal.classList.remove("show");
    if (lockStatusTimer) window.clearInterval(lockStatusTimer);
    lockStatusTimer = null;
  };
  const showModePicker = () => {
    timerFields.hidden = true;
    timerError.hidden = true;
    modeStatus.hidden = true;
    modeModal.querySelectorAll("[data-lock-mode]").forEach(option => { option.hidden = false; });
    modeModal.querySelector("#lockModeTitle").textContent = "Choose a lock mode";
    modeModal.classList.add("show");
  };
  const lockWithMode = mode => {
    bridge.lock(mode, 0);
    closeModePicker();
    window.setTimeout(sync, 120);
  };

  document.getElementById("closeUnlockModal").onclick = closeUnlock;
  modal.onclick = event => {
    if (event.target === modal) closeUnlock();
  };
  resendButton.onclick = sendCode;
  form.onsubmit = async event => {
    event.preventDefault();
    setError("");
    verifyButton.disabled = true;
    verifyButton.textContent = "Verifying…";
    try {
      const response = await fetch(modal.dataset.verifyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "fetch" },
        credentials: "same-origin",
        body: JSON.stringify({ code: codeInput.value.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Code verification failed.");
      bridge.unlock();
      closeUnlock();
      window.setTimeout(sync, 120);
    } catch (verifyError) {
      setError(verifyError.message || "Code verification failed.");
      codeInput.select();
    } finally {
      verifyButton.disabled = false;
      verifyButton.textContent = "Verify and unlock";
    }
  };
  document.getElementById("closeLockModeModal").onclick = closeModePicker;
  modeModal.onclick = event => { if (event.target === modeModal) closeModePicker(); };
  modeModal.querySelectorAll("[data-lock-mode]").forEach(option => {
    option.onclick = () => {
      const mode = option.dataset.lockMode;
      if (mode === "timer") {
        timerFields.hidden = false;
        timerError.hidden = true;
        timerHours.focus();
      } else {
        lockWithMode(mode);
      }
    };
  });
  document.getElementById("startTimerLock").onclick = () => {
    const hours = Math.max(0, Math.min(168, Number.parseInt(timerHours.value, 10) || 0));
    const minutes = Math.max(0, Math.min(59, Number.parseInt(timerMinutes.value, 10) || 0));
    const seconds = Math.min(604800, hours * 3600 + minutes * 60);
    if (seconds < 60) { timerError.hidden = false; return; }
    bridge.lock("timer", seconds);
    closeModePicker();
    window.setTimeout(sync, 120);
  };
  window.addEventListener("daymark-lock-state-changed", sync);
  sync();
  button.onclick = () => {
    if (!bridge.isLocked()) { showModePicker(); return; }
    const mode = bridge.getLockMode();
    if (mode === "free") { bridge.unlock(); window.setTimeout(sync, 120); return; }
    showModePicker();
    modeModal.querySelectorAll("[data-lock-mode]").forEach(option => { option.hidden = true; });
    timerFields.hidden = true;
    modeStatus.hidden = false;
    modeModal.querySelector("#lockModeTitle").textContent = mode === "otp" ? "Unlock with email code" : "Timer lock is active";
    if (mode === "otp") {
      closeModePicker();
      openUnlock();
      return;
    }
    const updateTimerStatus = () => {
      const remainingMs = Math.max(0, bridge.getUnlockAt() - Date.now());
      if (!bridge.isLocked() || remainingMs <= 0) { closeModePicker(); sync(); return; }
      const totalSeconds = Math.ceil(remainingMs / 1000);
      const days = Math.floor(totalSeconds / 86400);
      const hours = Math.floor((totalSeconds % 86400) / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      const clock = [hours, minutes, seconds].map(value => String(value).padStart(2, "0")).join(":");
      lockCountdown.textContent = days ? `${days}d ${clock}` : clock;
      lockCountdown.setAttribute("aria-label", `${days ? `${days} days, ` : ""}${hours} hours, ${minutes} minutes, ${seconds} seconds remaining`);
    };
    updateTimerStatus();
    lockStatusTimer = window.setInterval(updateTimerStatus, 1000);
  };
  emergencyUnlockButton.onclick = () => {
    bridge.unlock();
    closeModePicker();
    window.setTimeout(sync, 120);
  };
}

document.addEventListener("DOMContentLoaded", initializeDashboard);

