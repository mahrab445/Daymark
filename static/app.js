const pageTransition = async (url, options = {}, push = true) => {
  const shell = document.querySelector(".app-shell");
  if (!shell) {
    window.location.assign(url);
    return;
  }

  try {
    const response = await fetch(url, {
      ...options,
      headers: { "X-Requested-With": "fetch", ...(options.headers || {}) },
      credentials: "same-origin",
    });
    if (!response.ok || !response.url.startsWith(window.location.origin)) throw new Error("Page request failed");
    const html = await response.text();
    const nextDocument = new DOMParser().parseFromString(html, "text/html");
    const nextShell = nextDocument.querySelector(".app-shell");
    if (!nextShell) {
      window.location.assign(response.url);
      return;
    }

    shell.replaceWith(nextShell);
    document.querySelectorAll("#editModal, #deleteModal").forEach(element => element.remove());
    nextDocument.querySelectorAll("#editModal, #deleteModal").forEach(element => document.body.append(element));
    document.title = nextDocument.title;
    if (push && response.url !== window.location.href) history.pushState({}, "", response.url);
    initializeDashboard();
  } catch {
    window.location.assign(url);
  }
};

let dhakaClockInterval = null;
function initializeDashboard() {
  const datePicker = document.getElementById("datePicker");
  if (datePicker) {
    datePicker.addEventListener("change", () => {
      if (datePicker.value) {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set("date", datePicker.value);
        pageTransition(nextUrl.toString());
      }
    });
  }

  document.querySelectorAll(".category-tab, .dashboard-brand, .app-nav-link, .sidebar-logo").forEach(link => {
    link.addEventListener("click", event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      pageTransition(link.href);
    });
  });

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

document.addEventListener("DOMContentLoaded", initializeDashboard);
window.addEventListener("popstate", () => pageTransition(window.location.href, {}, false));

