const imageUrl = (source, width = 720) =>
  source.startsWith("/") ? source : `https://images.unsplash.com/${source}?auto=format&fit=crop&w=${width}&q=82`;

let ideas = [];

function loadLocalSavedIdeas() {
  try {
    const saved = JSON.parse(localStorage.getItem("muse-saved") || "[]");
    return Array.isArray(saved) ? saved.map(String) : [];
  } catch {
    return [];
  }
}

const state = {
  category: "all",
  media: "all",
  view: "discover",
  query: "",
  saved: new Set(loadLocalSavedIdeas()),
  user: null,
  boards: [],
  activeBoard: null,
  selectedIdea: null
};

const grid = document.querySelector("#masonry-grid");
const searchInput = document.querySelector("#search-input");
const statusMessage = document.querySelector("#feed-status");
const dialog = document.querySelector("#idea-dialog");
const dialogContent = document.querySelector("#dialog-content");
const toastRegion = document.querySelector("#toast-region");
const authGate = document.querySelector("#auth-gate");
const authForm = document.querySelector("#auth-form");
const authMessage = document.querySelector("#auth-message");
let authMode = "welcome";
let pendingEmail = sessionStorage.getItem("muse-pending-email") || "";
let verificationToken = "";
const avatarTone = (index) => `tone-${index % 4}`;
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
})[character]);

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  toastRegion.append(toast);
  window.setTimeout(() => toast.remove(), 2800);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  const responseText = await response.text();
  let result = null;
  if (responseText) {
    try {
      result = JSON.parse(responseText);
    } catch {
      result = null;
    }
  }
  if (!response.ok) {
    const message = result?.error || (
      response.status === 403
        ? "Muse could not process that request. Refresh the page and check that the local app server is running."
        : `Muse could not complete that request (HTTP ${response.status}). Please try again.`
    );
    const error = new Error(message);
    error.status = response.status;
    error.result = result;
    throw error;
  }
  if (!result || typeof result !== "object") {
    throw new Error("Muse received an unreadable response from the app server. Please refresh and try again.");
  }
  return result;
}

function showAuthGate(view = "welcome") {
  authMode = view;
  const options = document.querySelector("#auth-options");
  const pending = document.querySelector("#auth-pending");
  const confirm = document.querySelector("#auth-confirm");
  const account = document.querySelector("#auth-account");
  document.querySelector("#local-verification-link").hidden = true;
  options.hidden = view !== "welcome";
  authForm.hidden = view !== "signup" && view !== "login";
  pending.hidden = view !== "pending";
  confirm.hidden = view !== "verify";
  account.hidden = view !== "account";
  authMessage.textContent = "";
  authGate.hidden = false;
  if (view === "signup" || view === "login") {
    const signingUp = view === "signup";
    document.querySelector("#auth-form-title").textContent = signingUp ? "Create your account" : "Welcome back.";
    document.querySelector("#auth-form-copy").textContent = signingUp
      ? "Your email keeps your saved ideas close, wherever you sign in."
      : "Sign in to pick up where your ideas left off.";
    document.querySelector("#auth-submit").textContent = signingUp ? "Create account" : "Sign in";
    document.querySelector("#auth-password").autocomplete = signingUp ? "new-password" : "current-password";
    document.querySelector("#auth-password").minLength = signingUp ? 10 : 1;
    if (pendingEmail) document.querySelector("#auth-email").value = pendingEmail;
  } else if (view === "pending") {
    document.querySelector("#auth-pending-copy").textContent = `We sent a verification link to ${pendingEmail}. Open it to finish creating your account.`;
  } else if (view === "account" && state.user) {
    document.querySelector("#auth-account-email").textContent = `Signed in as ${state.user.email}`;
  }
}

function updateProfile() {
  const name = document.querySelector("#profile-name");
  const email = document.querySelector("#profile-email");
  const shortcut = document.querySelector("#account-shortcut");
  document.querySelector(".account-button .avatar").textContent = state.user ? state.user.email[0].toUpperCase() : "J";
  name.textContent = state.user ? state.user.email.split("@")[0] : "Welcome to Muse";
  email.textContent = state.user ? state.user.email : "Browsing as a guest";
  shortcut.textContent = state.user ? "Account" : "Sign in";
}

function renderBoards() {
  const list = document.querySelector("#collection-list");
  list.replaceChildren();

  if (!state.user || !state.boards.length) {
    const empty = document.createElement("p");
    empty.className = "board-empty";
    empty.textContent = state.user ? "No boards yet" : "Sign in to create boards";
    list.append(empty);
    return;
  }

  state.boards.forEach((board, index) => {
    const button = document.createElement("button");
    button.className = `collection-link ${state.activeBoard?.id === board.id ? "active" : ""}`;
    button.type = "button";
    button.title = board.description || board.name;
    button.innerHTML = `<span class="collection-dot board-dot board-dot-${index % 4}"></span><span class="collection-name">${escapeHtml(board.name)}</span>`;
    button.addEventListener("click", () => openBoard(board.id));
    list.append(button);
  });
}

async function applyAuthentication(result, mergeGuestIdeas = true) {
  state.user = result.user;
  const savedIdeas = new Set((result.savedIdeas || []).map(String));
  if (state.user && mergeGuestIdeas && state.saved.size) {
    const merged = await requestJson("/api/saved", {
      method: "POST",
      body: JSON.stringify({ ideaIds: [...state.saved] })
    });
    merged.savedIdeas.forEach((ideaId) => savedIdeas.add(String(ideaId)));
  }
  state.saved = savedIdeas;
  state.boards = state.user
    ? (await requestJson("/api/boards")).boards
    : [];
  state.activeBoard = null;
  if (state.user) localStorage.removeItem("muse-saved");
  localStorage.setItem("muse-welcomed", "1");
  updateProfile();
  renderBoards();
  updateSavedCount();
  renderIdeas();
  authGate.hidden = true;
}

function promptEmailVerification(token) {
  verificationToken = token;
  showAuthGate("verify");
}

async function verifyEmailToken() {
  try {
    const result = await requestJson("/api/auth/verify", {
      method: "POST",
      body: JSON.stringify({ token: verificationToken })
    });
    verificationToken = "";
    pendingEmail = "";
    sessionStorage.removeItem("muse-pending-email");
    await applyAuthentication(result);
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    showToast("Your email is verified. Welcome to Muse!");
  } catch (error) {
    showAuthGate("pending");
    authMessage.textContent = error.message;
  }
}

function getVisibleIdeas() {
  return ideas.filter((idea) => {
    const matchesCategory = state.category === "all" || idea.category === state.category;
    const matchesMedia = state.media === "all" || idea.type === state.media;
    const searchable = `${idea.title} ${idea.creator} ${idea.category} ${idea.type} ${idea.tags.join(" ")}`.toLowerCase();
    const matchesSearch = !state.query || searchable.includes(state.query.toLowerCase());
    const matchesView = state.view !== "saved" || state.saved.has(String(idea.id));
    const matchesFollowing = state.view !== "following" || ["Sofia Chen", "Alex Morgan", "Nina Park"].includes(idea.creator);
    const matchesBoard = state.view !== "board" || state.activeBoard?.ideaIds.includes(String(idea.id));
    return matchesCategory && matchesMedia && matchesSearch && matchesView && matchesFollowing && matchesBoard;
  });
}

function renderIdeas() {
  const visibleIdeas = getVisibleIdeas();
  grid.replaceChildren();
  statusMessage.textContent = state.view === "saved"
    ? "Your saved ideas"
    : state.view === "following"
      ? "Fresh from people you follow"
      : state.view === "board"
        ? state.activeBoard?.description || "Posts saved to this board"
        : "";
  document.querySelector("#sort-button").hidden = state.view === "board";
  document.querySelector("#board-actions").hidden = state.view !== "board";
  document.querySelector("#feed-title").textContent = state.view === "saved"
    ? "Your saved ideas"
    : state.view === "following"
      ? "From your people"
      : state.view === "board"
        ? state.activeBoard?.name || "Your board"
        : "Made for your mood";

  if (!visibleIdeas.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const emptyHeading = state.view === "board"
      ? "This board is empty"
      : state.view === "saved" && !state.query
        ? "Your collection starts here"
        : "No ideas found just yet";
    const emptyCopy = state.view === "board"
      ? "Open a post and save it to this board."
      : state.view === "saved" && !state.query
        ? "Save the things you love and they’ll find a home here."
        : "Try another search or explore a different filter.";
    empty.innerHTML = `<span aria-hidden="true">✳</span><h3>${emptyHeading}</h3><p>${emptyCopy}</p>`;
    grid.append(empty);
    return;
  }

  visibleIdeas.forEach((idea, index) => {
    const card = document.createElement("article");
    card.className = "idea-card";
    const preview = idea.type === "video" && idea.mediaUrl
      ? `<video class="card-image" src="${escapeHtml(idea.mediaUrl)}" style="height:${idea.height}px" muted autoplay loop playsinline preload="metadata"></video>`
      : `<img class="card-image" src="${imageUrl(idea.type === "gif" && idea.mediaUrl ? idea.mediaUrl : idea.image)}" alt="${escapeHtml(idea.title)}" style="height:${idea.height}px" loading="lazy" />`;
    card.innerHTML = `
      <div class="card-media" role="button" tabindex="0" aria-label="View ${escapeHtml(idea.title)}">
        ${preview}
        <div class="card-top-actions">
          <span class="media-label">${idea.type === "gif" ? "GIF" : idea.type.toUpperCase()}</span>
          <div class="card-actions">
            <button class="card-action save-action ${state.saved.has(String(idea.id)) ? "is-saved" : ""}" aria-label="${state.saved.has(String(idea.id)) ? "Remove from saved ideas" : "Save idea"}" title="Save idea">${state.saved.has(String(idea.id)) ? "♥" : "♡"}</button>
            <button class="card-action share-action" aria-label="Send this idea to someone" title="Share this idea">↗</button>
          </div>
        </div>
        ${idea.type === "video" ? '<span class="play-indicator" aria-hidden="true">▶</span>' : ""}
      </div>
      <div class="card-caption">
        <div class="card-title-row"><h3 class="card-title">${escapeHtml(idea.title)}</h3><button class="card-ellipsis" aria-label="More options">···</button></div>
        <div class="card-meta"><span class="avatar-mini ${avatarTone(index)}">${escapeHtml(idea.initial)}</span><span>${escapeHtml(idea.creator)}</span><span class="meta-dot">·</span><span>${idea.type === "gif" ? "GIF" : idea.type === "video" ? "Video" : "Idea"}</span></div>
      </div>`;
    card.querySelector(".card-media").addEventListener("click", (event) => {
      if (!event.target.closest("button")) openIdea(idea);
    });
    card.querySelector(".card-media").addEventListener("keydown", (event) => {
      if ((event.key === "Enter" || event.key === " ") && !event.target.closest("button")) {
        event.preventDefault();
        openIdea(idea);
      }
    });
    card.querySelector(".save-action").addEventListener("click", (event) => {
      event.stopPropagation();
      toggleSaved(idea.id);
    });
    card.querySelector(".share-action").addEventListener("click", (event) => {
      event.stopPropagation();
      shareIdea(idea);
    });
    card.querySelector(".card-ellipsis").addEventListener("click", () => {
      if (idea.isOwner) openIdea(idea);
      else showToast("More ways to organize your ideas are coming soon.");
    });
    grid.append(card);
  });
}

function updateSavedCount() {
  const count = document.querySelector("#saved-count");
  count.textContent = state.saved.size;
  count.classList.toggle("visible", state.saved.size > 0);
}

async function toggleSaved(id) {
  const ideaId = String(id);
  const wasSaved = state.saved.has(ideaId);
  if (wasSaved) {
    state.saved.delete(ideaId);
    showToast("Removed from your saved ideas");
  } else {
    state.saved.add(ideaId);
    showToast("Saved to your ideas");
  }
  if (!state.user) localStorage.setItem("muse-saved", JSON.stringify([...state.saved]));
  updateSavedCount();
  renderIdeas();
  if (state.user) {
    try {
      const result = wasSaved
        ? await requestJson(`/api/saved/${encodeURIComponent(ideaId)}`, { method: "DELETE" })
        : await requestJson("/api/saved", { method: "POST", body: JSON.stringify({ ideaIds: [ideaId] }) });
      state.saved = new Set(result.savedIdeas.map(String));
      updateSavedCount();
      renderIdeas();
    } catch (error) {
      if (wasSaved) state.saved.add(ideaId);
      else state.saved.delete(ideaId);
      showToast(error.message);
      updateSavedCount();
      renderIdeas();
    }
  }
}

async function shareIdea(idea) {
  const url = new URL(location.pathname, location.origin);
  url.hash = `idea-${idea.id}`;
  const shareData = { title: idea.title, text: `${idea.title} — found on muse`, url: url.href };
  try {
    if (navigator.share) {
      await navigator.share(shareData);
      return;
    }
  } catch (error) {
    if (error.name === "AbortError") return;
  }
  await copyLink(url.href);
}

async function copyLink(url) {
  try {
    if (navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url);
        showToast("Link copied — send it to a friend!");
        return;
      } catch {
        // Fall back to the browser's copy command when clipboard permissions are unavailable.
      }
    }
    const input = document.createElement("textarea");
    input.value = url;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.append(input);
    let copied = false;
    try {
      input.select();
      copied = document.execCommand("copy");
    } finally {
      input.remove();
    }
    if (!copied) throw new Error("Clipboard access is unavailable.");
    showToast("Link copied — send it to a friend!");
  } catch {
    showToast("Couldn’t copy the link. Try sharing again.");
  }
}

function openIdea(idea) {
  state.selectedIdea = idea;
  dialog.classList.remove("is-composing");
  const visual = idea.type === "video"
    ? `<div class="dialog-visual"><video controls playsinline poster="${escapeHtml(imageUrl(idea.image, 900))}"><source src="${escapeHtml(idea.mediaUrl || "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4")}" />Your browser does not support video playback.</video></div>`
    : `<div class="dialog-visual"><img src="${escapeHtml(idea.type === "gif" && idea.mediaUrl ? idea.mediaUrl : imageUrl(idea.image, 900))}" alt="${escapeHtml(idea.title)}" /></div>`;
  dialogContent.innerHTML = `
    <div class="dialog-layout">${visual}
      <div class="dialog-details">
        <p class="dialog-type">${escapeHtml(idea.type === "gif" ? "GIF" : idea.type)} · ${escapeHtml(idea.category)}</p>
        <h3>${escapeHtml(idea.title)}</h3><p>${escapeHtml(idea.description)}</p>
        <div class="dialog-creator"><span class="avatar-mini">${escapeHtml(idea.initial)}</span>Shared by <strong>${escapeHtml(idea.creator)}</strong></div>
        <div class="dialog-buttons"><button id="dialog-save">${state.saved.has(String(idea.id)) ? "♥ Saved" : "♡ Save idea"}</button><button id="dialog-board">▦ Add to board</button><button id="dialog-share">↗ Send to a friend</button><button id="dialog-copy">Copy link</button></div>
        ${idea.isOwner ? '<div class="dialog-owner-actions"><button id="dialog-edit">Edit post</button><button id="dialog-delete">Delete post</button></div>' : ""}
        ${state.view === "board" && state.activeBoard ? '<div class="dialog-owner-actions"><button id="dialog-remove-board">Remove from this board</button></div>' : ""}
      </div>
    </div>
    ${idea.uploadId ? `<section class="comment-section" aria-label="Comments">
      <div class="comment-heading"><h4>Comments</h4><span id="comment-count"></span></div>
      <div class="comment-list" id="comment-list" aria-live="polite">Loading comments…</div>
      ${state.user ? `<form class="comment-form" id="comment-form">
        <label class="visually-hidden" for="comment-input">Write a comment</label>
        <textarea id="comment-input" name="body" maxlength="1000" placeholder="Write a comment…" required></textarea>
        <button type="submit">Comment</button>
      </form>` : '<button class="comment-sign-in" id="comment-sign-in" type="button">Sign in to comment</button>'}
    </section>` : ""}`;
  dialog.showModal();
  dialog.querySelector("#dialog-save").addEventListener("click", () => {
    toggleSaved(idea.id);
    if (dialog.open) dialog.querySelector("#dialog-save").textContent = state.saved.has(String(idea.id)) ? "♥ Saved" : "♡ Save idea";
  });
  dialog.querySelector("#dialog-board").addEventListener("click", () => openBoardPicker(idea));
  dialog.querySelector("#dialog-share").addEventListener("click", () => shareIdea(idea));
  dialog.querySelector("#dialog-copy").addEventListener("click", () => {
    const url = new URL(location.pathname, location.origin);
    url.hash = `idea-${idea.id}`;
    copyLink(url.href);
  });
  if (idea.isOwner) {
    dialog.querySelector("#dialog-edit").addEventListener("click", async () => {
      const title = window.prompt("Edit post title", idea.title);
      if (title === null) return;
      try {
        const uploadId = String(idea.id).slice("upload-".length);
        const result = await requestJson(`/api/uploads/${uploadId}`, {
          method: "PATCH",
          body: JSON.stringify({ title })
        });
        idea.title = result.title;
        renderIdeas();
        dialog.close();
        openIdea(idea);
        showToast(result.message);
      } catch (error) {
        showToast(error.message);
      }
    });
    dialog.querySelector("#dialog-delete").addEventListener("click", async () => {
      if (!window.confirm("Delete this post? This cannot be undone.")) return;
      try {
        const uploadId = String(idea.id).slice("upload-".length);
        const result = await requestJson(`/api/uploads/${uploadId}`, { method: "DELETE" });
        ideas = ideas.filter((item) => item.id !== idea.id);
        state.saved.delete(String(idea.id));
        updateSavedCount();
        dialog.close();
        renderIdeas();
        showToast(result.message);
      } catch (error) {
        showToast(error.message);
      }
    });
  }
  if (state.view === "board" && state.activeBoard) {
    dialog.querySelector("#dialog-remove-board").addEventListener("click", async () => {
      try {
        const result = await requestJson(
          `/api/boards/${state.activeBoard.id}/ideas/${encodeURIComponent(String(idea.id))}`,
          { method: "DELETE" }
        );
        state.activeBoard.ideaIds = result.ideaIds;
        state.boards = state.boards.map((board) => board.id === state.activeBoard.id ? state.activeBoard : board);
        renderBoards();
        dialog.close();
        renderIdeas();
        showToast("Removed from this board.");
      } catch (error) {
        showToast(error.message);
      }
    });
  }
  if (idea.uploadId) {
    const commentForm = dialog.querySelector("#comment-form");
    if (commentForm) {
      commentForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = commentForm.querySelector("#comment-input");
        const submit = commentForm.querySelector("button[type='submit']");
        submit.disabled = true;
        try {
          await requestJson(`/api/uploads/${idea.uploadId}/comments`, {
            method: "POST",
            body: JSON.stringify({ body: input.value })
          });
          commentForm.reset();
          await loadComments(idea);
        } catch (error) {
          showToast(error.message);
        } finally {
          submit.disabled = false;
        }
      });
    } else {
      dialog.querySelector("#comment-sign-in").addEventListener("click", () => showAuthGate("welcome"));
    }
    loadComments(idea);
  }
}

function formatCommentDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

async function loadComments(idea) {
  try {
    const result = await requestJson(`/api/uploads/${idea.uploadId}/comments`);
    if (!dialog.open || state.selectedIdea?.id !== idea.id) return;
    const list = dialog.querySelector("#comment-list");
    dialog.querySelector("#comment-count").textContent = `(${result.comments.length})`;
    list.innerHTML = result.comments.length
      ? result.comments.map((comment) => `<article class="comment-item">
          <div class="comment-meta"><strong>${escapeHtml(comment.username)}</strong><time datetime="${escapeHtml(comment.createdAt)}">${escapeHtml(formatCommentDate(comment.createdAt))}</time></div>
          <p>${escapeHtml(comment.body)}</p>
          ${comment.isOwner ? `<button class="comment-delete" type="button" data-comment-id="${comment.id}">Delete</button>` : ""}
        </article>`).join("")
      : '<p class="comments-empty">No comments yet.</p>';
    list.querySelectorAll(".comment-delete").forEach((button) => {
      button.addEventListener("click", async () => {
        if (!window.confirm("Delete your comment?")) return;
        try {
          await requestJson(`/api/comments/${button.dataset.commentId}`, { method: "DELETE" });
          await loadComments(idea);
        } catch (error) {
          showToast(error.message);
        }
      });
    });
  } catch (error) {
    const list = dialog.querySelector("#comment-list");
    if (dialog.open && state.selectedIdea?.id === idea.id && list) {
      list.textContent = error.message;
    }
  }
}

function openUploadComposer(files) {
  if (!state.user) {
    showAuthGate("welcome");
    showToast("Sign in to create a post.");
    return;
  }

  const creator = state.user.email.split("@", 1)[0];
  dialog.classList.add("is-composing");
  dialogContent.innerHTML = `
    <form class="upload-composer" id="upload-composer">
      <header class="compose-heading">
        <h3>Prepare your post</h3>
        <p>Posting as <strong>${escapeHtml(creator)}</strong></p>
      </header>
      <div class="compose-file-list">
        ${files.map((file) => {
          const suggestedTitle = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
          return `<label class="compose-file">
            <span class="compose-filename">${escapeHtml(file.name)}</span>
            <span class="compose-field-label">Post title</span>
            <input name="titles" type="text" maxlength="120" value="${escapeHtml(suggestedTitle)}" required aria-label="Post title for ${escapeHtml(file.name)}" />
          </label>`;
        }).join("")}
      </div>
      <div class="compose-actions">
        <button class="compose-cancel" id="compose-cancel" type="button">Cancel</button>
        <button class="compose-publish" type="submit">Publish${files.length > 1 ? ` ${files.length} posts` : " post"}</button>
      </div>
    </form>`;
  dialog.showModal();

  const form = dialog.querySelector("#upload-composer");
  const publishButton = form.querySelector(".compose-publish");
  dialog.querySelector("#compose-cancel").addEventListener("click", () => dialog.close());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData();
    const titles = [...form.querySelectorAll('[name="titles"]')];
    files.forEach((file, index) => {
      formData.append("files", file);
      formData.append("titles", titles[index].value.trim());
    });
    publishButton.disabled = true;
    publishButton.textContent = "Publishing…";

    try {
      const response = await fetch("/api/uploads", { method: "POST", body: formData });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The post could not be published.");
      ideas.unshift(...result.ideas);
      state.view = "discover";
      state.category = "all";
      state.media = "all";
      document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === "discover"));
      document.querySelectorAll(".filter-chip").forEach((chip) => chip.classList.toggle("selected", chip.dataset.category === "all"));
      document.querySelectorAll(".media-chip").forEach((chip) => chip.classList.toggle("selected", chip.dataset.media === "all"));
      dialog.close();
      renderIdeas();
      showToast(`${result.ideas.length} ${result.ideas.length === 1 ? "post" : "posts"} published`);
    } catch (error) {
      showToast(error.message);
      publishButton.disabled = false;
      publishButton.textContent = files.length > 1 ? `Publish ${files.length} posts` : "Publish post";
    }
  });
}

function openIdeaFromLocation() {
  if (!location.hash.startsWith("#idea-")) return;
  const sharedIdeaId = location.hash.slice("#idea-".length);
  const sharedIdea = ideas.find((idea) => String(idea.id) === sharedIdeaId);
  if (sharedIdea && (!dialog.open || state.selectedIdea?.id !== sharedIdea.id)) openIdea(sharedIdea);
}

function setView(view) {
  state.view = view;
  if (view !== "board") state.activeBoard = null;
  state.category = "all";
  state.media = "all";
  document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === view));
  document.querySelectorAll(".filter-chip").forEach((chip) => chip.classList.toggle("selected", chip.dataset.category === "all"));
  document.querySelectorAll(".media-chip").forEach((chip) => chip.classList.toggle("selected", chip.dataset.media === "all"));
  renderIdeas();
}

async function openBoard(boardId) {
  try {
    const result = await requestJson(`/api/boards/${boardId}/ideas`);
    state.activeBoard = result.board;
    state.boards = state.boards.map((board) => board.id === result.board.id ? result.board : board);
    setView("board");
    renderBoards();
  } catch (error) {
    showToast(error.message);
  }
}

function openBoardForm(board = null, ideaToSave = null) {
  if (!state.user) {
    showAuthGate("welcome");
    return;
  }

  if (dialog.open) dialog.close();
  dialog.classList.add("is-composing");
  dialogContent.innerHTML = `
    <form class="board-form" id="board-form">
      <header class="compose-heading"><h3>${board ? "Edit board" : "New board"}</h3></header>
      <label class="board-field">Board name<input name="name" maxlength="60" value="${escapeHtml(board?.name || "")}" required /></label>
      <label class="board-field">Description<textarea name="description" maxlength="280" rows="3">${escapeHtml(board?.description || "")}</textarea></label>
      <div class="compose-actions">
        <button class="compose-cancel" id="board-cancel" type="button">Cancel</button>
        <button class="compose-publish" type="submit">${board ? "Save changes" : "Create board"}</button>
      </div>
    </form>`;
  dialog.showModal();

  const form = dialog.querySelector("#board-form");
  const submit = form.querySelector("button[type='submit']");
  dialog.querySelector("#board-cancel").addEventListener("click", () => dialog.close());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    const payload = {
      name: form.elements.name.value.trim(),
      description: form.elements.description.value.trim()
    };
    try {
      const result = await requestJson(board ? `/api/boards/${board.id}` : "/api/boards", {
        method: board ? "PATCH" : "POST",
        body: JSON.stringify(payload)
      });
      const savedBoard = result.board;
      if (ideaToSave) {
        const added = await requestJson(`/api/boards/${savedBoard.id}/ideas`, {
          method: "POST",
          body: JSON.stringify({ ideaId: ideaToSave.id })
        });
        savedBoard.ideaIds = added.ideaIds;
      }
      if (board) {
        state.boards = state.boards.map((item) => item.id === savedBoard.id ? savedBoard : item);
      } else {
        state.boards.push(savedBoard);
      }
      if (state.activeBoard?.id === savedBoard.id) state.activeBoard = savedBoard;
      dialog.close();
      renderBoards();
      if (!board && !ideaToSave) await openBoard(savedBoard.id);
      else if (ideaToSave) openIdea(ideaToSave);
      else renderIdeas();
      showToast(board ? "Board updated." : ideaToSave ? "Post saved to your new board." : "Board created.");
    } catch (error) {
      showToast(error.message);
      submit.disabled = false;
    }
  });
}

function openBoardPicker(idea) {
  if (!state.user) {
    showAuthGate("welcome");
    return;
  }
  if (!state.boards.length) {
    openBoardForm(null, idea);
    return;
  }

  if (dialog.open) dialog.close();
  dialog.classList.add("is-composing");
  dialogContent.innerHTML = `
    <form class="board-picker" id="board-picker">
      <header class="compose-heading"><h3>Save to boards</h3></header>
      <div class="board-picker-list">
        ${state.boards.map((board) => `<label class="board-choice">
          <input type="checkbox" name="boardIds" value="${board.id}" ${board.ideaIds.includes(String(idea.id)) ? "checked" : ""} />
          <span><strong>${escapeHtml(board.name)}</strong><small>${escapeHtml(board.description || "")}</small></span>
        </label>`).join("")}
      </div>
      <div class="board-picker-footer">
        <button id="picker-new-board" type="button">＋ New board</button>
        <div class="compose-actions">
          <button id="picker-cancel" type="button">Cancel</button>
          <button class="compose-publish" type="submit">Save</button>
        </div>
      </div>
    </form>`;
  dialog.showModal();

  const form = dialog.querySelector("#board-picker");
  const submit = form.querySelector("button[type='submit']");
  dialog.querySelector("#picker-new-board").addEventListener("click", () => openBoardForm(null, idea));
  dialog.querySelector("#picker-cancel").addEventListener("click", () => {
    dialog.close();
    openIdea(idea);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    const selected = new Set([...form.querySelectorAll("input[name='boardIds']:checked")].map((input) => Number(input.value)));
    try {
      for (const board of state.boards) {
        const hasIdea = board.ideaIds.includes(String(idea.id));
        const wantsIdea = selected.has(board.id);
        if (hasIdea === wantsIdea) continue;
        const result = wantsIdea
          ? await requestJson(`/api/boards/${board.id}/ideas`, {
              method: "POST",
              body: JSON.stringify({ ideaId: idea.id })
            })
          : await requestJson(`/api/boards/${board.id}/ideas/${encodeURIComponent(String(idea.id))}`, { method: "DELETE" });
        board.ideaIds = result.ideaIds;
      }
      dialog.close();
      renderBoards();
      if (state.view === "board" && state.activeBoard) await openBoard(state.activeBoard.id);
      else openIdea(idea);
      showToast("Board selections updated.");
    } catch (error) {
      showToast(error.message);
      submit.disabled = false;
    }
  });
}

document.querySelectorAll(".nav-link").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
document.querySelectorAll(".filter-chip").forEach((button) => button.addEventListener("click", () => {
  state.category = button.dataset.category;
  document.querySelectorAll(".filter-chip").forEach((chip) => chip.classList.toggle("selected", chip === button));
  renderIdeas();
}));
document.querySelectorAll(".media-chip").forEach((button) => button.addEventListener("click", () => {
  state.media = button.dataset.media;
  document.querySelectorAll(".media-chip").forEach((chip) => chip.classList.toggle("selected", chip === button));
  renderIdeas();
}));
searchInput.addEventListener("input", () => {
  state.query = searchInput.value.trim();
  renderIdeas();
});
document.querySelectorAll(".trend-chip").forEach((button) => button.addEventListener("click", () => {
  searchInput.value = button.dataset.search;
  state.query = button.dataset.search;
  setView("discover");
  renderIdeas();
}));
document.querySelector("#new-collection").addEventListener("click", () => openBoardForm());
document.querySelector("#rename-board").addEventListener("click", () => {
  if (state.activeBoard) openBoardForm(state.activeBoard);
});
document.querySelector("#delete-board").addEventListener("click", async () => {
  if (!state.activeBoard || !window.confirm(`Delete the board “${state.activeBoard.name}”?`)) return;
  try {
    await requestJson(`/api/boards/${state.activeBoard.id}`, { method: "DELETE" });
    state.boards = state.boards.filter((board) => board.id !== state.activeBoard.id);
    state.activeBoard = null;
    renderBoards();
    setView("discover");
    showToast("Board deleted.");
  } catch (error) {
    showToast(error.message);
  }
});

document.querySelector("#open-signup").addEventListener("click", () => showAuthGate("signup"));
document.querySelector("#open-login").addEventListener("click", () => showAuthGate("login"));
document.querySelector("#auth-back").addEventListener("click", () => showAuthGate("welcome"));
document.querySelector("#browse-first").addEventListener("click", () => {
  localStorage.setItem("muse-welcomed", "1");
  authGate.hidden = true;
});
document.querySelectorAll(".account-button, #account-shortcut").forEach((button) => {
  button.addEventListener("click", () => showAuthGate(state.user ? "account" : "welcome"));
});
document.querySelector("#account-done").addEventListener("click", () => { authGate.hidden = true; });
document.querySelector("#signout-button").addEventListener("click", async () => {
  try {
    await requestJson("/api/auth/logout", { method: "POST" });
    state.user = null;
    state.saved = new Set();
    state.boards = [];
    state.activeBoard = null;
    state.view = "discover";
    localStorage.removeItem("muse-saved");
    updateProfile();
    renderBoards();
    updateSavedCount();
    renderIdeas();
    authGate.hidden = true;
    showToast("You’re signed out. You can keep browsing as a guest.");
  } catch (error) {
    authMessage.textContent = error.message;
  }
});
document.querySelector("#pending-back").addEventListener("click", () => showAuthGate("login"));
document.querySelector("#resend-verification").addEventListener("click", async () => {
  try {
    const result = await requestJson("/api/auth/resend", {
      method: "POST",
      body: JSON.stringify({ email: pendingEmail })
    });
    authMessage.textContent = result.message;
  } catch (error) {
    authMessage.textContent = error.message;
  }
});
document.querySelector("#confirm-email").addEventListener("click", verifyEmailToken);
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = document.querySelector("#auth-submit");
  const email = document.querySelector("#auth-email").value.trim().toLowerCase();
  const password = document.querySelector("#auth-password").value;
  const signingUp = authMode === "signup";
  submit.disabled = true;
  authMessage.textContent = "";
  try {
    const result = await requestJson(signingUp ? "/api/auth/signup" : "/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    });
    if (signingUp) {
      pendingEmail = result.email || email;
      sessionStorage.setItem("muse-pending-email", pendingEmail);
      showAuthGate("pending");
      if (result.verificationUrl) {
        const verificationLink = document.querySelector("#local-verification-link");
        verificationLink.href = result.verificationUrl;
        verificationLink.hidden = false;
      }
      authMessage.textContent = result.message;
    } else {
      pendingEmail = "";
      sessionStorage.removeItem("muse-pending-email");
      await applyAuthentication(result);
      showToast(`Welcome back to Muse, ${state.user.email}`);
    }
  } catch (error) {
    if (error.result?.email && signingUp) {
      pendingEmail = error.result.email;
      sessionStorage.setItem("muse-pending-email", pendingEmail);
      showAuthGate("pending");
    }
    if (error.status === 403 && error.result?.email) {
      pendingEmail = error.result.email;
      sessionStorage.setItem("muse-pending-email", pendingEmail);
      showAuthGate("pending");
    }
    authMessage.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#upload-button").addEventListener("click", () => {
  if (!state.user) {
    showAuthGate("welcome");
    showToast("Sign in to create a post.");
    return;
  }
  document.querySelector("#file-input").click();
});
document.querySelector("#file-input").addEventListener("change", (event) => {
  const files = [...event.target.files];
  event.target.value = "";
  if (files.length) openUploadComposer(files);
});

document.querySelector("#dialog-close").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});
document.querySelector("#invite-button").addEventListener("click", async () => {
  const url = new URL(location.pathname, location.origin);
  copyLink(url.href);
});
document.querySelector("#notifications-button").addEventListener("click", () => showToast("You’re all caught up!"));
document.querySelector("#sort-button").addEventListener("click", () => showToast("You’re seeing a mix picked just for you."));
document.querySelector("#load-more").addEventListener("click", () => showToast("You’re all caught up for now."));
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
  }
});

window.addEventListener("hashchange", () => {
  const verification = location.hash.match(/^#verify-(.+)$/);
  if (verification) promptEmailVerification(verification[1]);
  else openIdeaFromLocation();
});
updateProfile();
renderBoards();
updateSavedCount();
async function initializeApp() {
  try {
    const response = await fetch("/api/ideas");
    if (!response.ok) throw new Error("Could not load the idea feed.");
    ideas = await response.json();
    renderIdeas();
    openIdeaFromLocation();
  } catch (error) {
    statusMessage.textContent = error.message;
    showToast(error.message);
    return;
  }

  const verification = location.hash.match(/^#verify-(.+)$/);
  if (verification) {
    promptEmailVerification(verification[1]);
    return;
  }

  try {
    const result = await requestJson("/api/auth/me");
    if (result.user) {
      await applyAuthentication(result);
    } else {
      state.saved = new Set(loadLocalSavedIdeas());
      updateSavedCount();
      renderBoards();
      renderIdeas();
      if (localStorage.getItem("muse-welcomed") !== "1") showAuthGate("welcome");
    }
  } catch (error) {
    showToast(error.message);
    if (localStorage.getItem("muse-welcomed") !== "1") showAuthGate("welcome");
  }
}
initializeApp();
