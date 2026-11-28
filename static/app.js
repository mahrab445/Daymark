const pageTransition = async (url, options = {}, push = true) => {
  const shell = document.querySelector(".app-shell");
  if (!shell) {
    window.location.assign(url);
    return;
  }

  shell.classList.add("is-transitioning");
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

    nextShell.classList.add("is-transitioning");
    shell.replaceWith(nextShell);
    document.querySelectorAll("#editModal, #deleteModal").forEach(element => element.remove());
    nextDocument.querySelectorAll("#editModal, #deleteModal").forEach(element => document.body.append(element));
    document.title = nextDocument.title;
    if (push && response.url !== window.location.href) history.pushState({}, "", response.url);
    initializeDashboard();
    requestAnimationFrame(() => nextShell.classList.remove("is-transitioning"));
  } catch {
    window.location.assign(url);
  }
};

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

  document.querySelectorAll(".category-tab, .dashboard-brand").forEach(link => {
    link.addEventListener("click", event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      pageTransition(link.href);
    });
  });

  document.querySelectorAll('.app-shell form[method="POST"]').forEach(form => {
    if (form.classList.contains("delete-form")) return;
    form.addEventListener("submit", event => {
      event.preventDefault();
      const submitter = event.submitter;
      if (submitter) submitter.disabled = true;
      pageTransition(form.action, { method: "POST", body: new FormData(form, submitter) });
    });
  });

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
    window.setInterval(updateDhakaClock, 1000);
  }
}

document.addEventListener("DOMContentLoaded", initializeDashboard);
window.addEventListener("popstate", () => pageTransition(window.location.href, {}, false));

