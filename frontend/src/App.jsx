import { useEffect, useMemo, useRef, useState } from "react";
import "../../styles.css";
import "./App.css";

const categories = [
  ["all", "For you"],
  ["interiors", "Interiors"],
  ["design", "Design"],
  ["travel", "Travel"],
  ["fashion", "Style"],
  ["food", "Food"],
];
const mediaTypes = [["all", "All"], ["image", "Images"], ["gif", "GIFs"], ["video", "Videos"]];

async function api(url, options = {}) {
  const headers = { ...options.headers };
  if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  const response = await fetch(url, { credentials: "same-origin", ...options, headers });
  const text = await response.text();
  let result = {};
  if (text) {
    try { result = JSON.parse(text); } catch { result = {}; }
  }
  if (!response.ok) throw new Error(result.error || `Muse could not complete that request (HTTP ${response.status}).`);
  return result;
}

function imageUrl(source, width = 720) {
  return source.startsWith("/") ? source : `https://images.unsplash.com/${source}?auto=format&fit=crop&w=${width}&q=82`;
}

function Modal({ open, onClose, className = "", children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className={`idea-dialog ${className}`} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <button className="dialog-close" type="button" aria-label="Close" onClick={onClose}>×</button>
      {children}
    </dialog>
  );
}

function CommentSection({ idea, user, askSignIn, notify }) {
  const [comments, setComments] = useState([]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api(`/api/uploads/${idea.uploadId}/comments`)
      .then((result) => { if (active) setComments(result.comments); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [idea.uploadId]);

  async function addComment(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api(`/api/uploads/${idea.uploadId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      setComments((current) => [...current, result.comment]);
      setBody("");
    } catch (requestError) {
      notify(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteComment(comment) {
    if (!window.confirm("Delete your comment?")) return;
    try {
      await api(`/api/comments/${comment.id}`, { method: "DELETE" });
      setComments((current) => current.filter((item) => item.id !== comment.id));
    } catch (requestError) {
      notify(requestError.message);
    }
  }

  return (
    <section className="comment-section" aria-label="Comments">
      <div className="comment-heading"><h4>Comments</h4><span>({comments.length})</span></div>
      <div className="comment-list" aria-live="polite">
        {error ? <p className="comments-empty">{error}</p> : comments.length ? comments.map((comment) => (
          <article className="comment-item" key={comment.id}>
            <div className="comment-meta"><strong>{comment.username}</strong><time dateTime={comment.createdAt}>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(comment.createdAt))}</time></div>
            <p>{comment.body}</p>
            {comment.isOwner && <button className="comment-delete" type="button" onClick={() => deleteComment(comment)}>Delete</button>}
          </article>
        )) : <p className="comments-empty">No comments yet.</p>}
      </div>
      {user ? (
        <form className="comment-form" onSubmit={addComment}>
          <label className="visually-hidden" htmlFor="comment-input">Write a comment</label>
          <textarea id="comment-input" maxLength={1000} placeholder="Write a comment…" value={body} onChange={(event) => setBody(event.target.value)} required />
          <button type="submit" disabled={busy || !body.trim()}>{busy ? "Posting…" : "Comment"}</button>
        </form>
      ) : <button className="comment-sign-in" type="button" onClick={askSignIn}>Sign in to comment</button>}
    </section>
  );
}

export default function App() {
  const [ideas, setIdeas] = useState([]);
  const [user, setUser] = useState(null);
  const [saved, setSaved] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem("muse-saved") || "[]").map(String)); }
    catch { return new Set(); }
  });
  const [boards, setBoards] = useState([]);
  const [activeBoardId, setActiveBoardId] = useState(null);
  const [view, setView] = useState("discover");
  const [category, setCategory] = useState("all");
  const [media, setMedia] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedIdea, setSelectedIdea] = useState(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState("welcome");
  const [authMessage, setAuthMessage] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [verificationUrl, setVerificationUrl] = useState("");
  const [boardForm, setBoardForm] = useState(null);
  const [boardPickerIdea, setBoardPickerIdea] = useState(null);
  const [uploadDraft, setUploadDraft] = useState(null);
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);
  const fileInput = useRef(null);
  const toastTimer = useRef(null);

  const activeBoard = boards.find((board) => board.id === activeBoardId) || null;

  function notify(message) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 3000);
  }

  async function refreshBoards() {
    const result = await api("/api/boards");
    setBoards(result.boards);
    return result.boards;
  }

  async function acceptAuthentication(result) {
    setUser(result.user);
    const accountSaved = new Set((result.savedIdeas || []).map(String));
    let clearGuestSaved = true;
    try {
      const guestSaved = new Set(JSON.parse(localStorage.getItem("muse-saved") || "[]").map(String));
      if (guestSaved.size) {
        const merged = await api("/api/saved", {
          method: "POST",
          body: JSON.stringify({ ideaIds: [...guestSaved] }),
        });
        merged.savedIdeas.forEach((ideaId) => accountSaved.add(String(ideaId)));
      }
    } catch (error) {
      clearGuestSaved = false;
      notify(error.message);
    }
    setSaved(accountSaved);
    if (clearGuestSaved) localStorage.removeItem("muse-saved");
    try { setBoards((await api("/api/boards")).boards); }
    catch (error) { notify(error.message); }
    setActiveBoardId(null);
    setView("discover");
    setAuthOpen(false);
  }

  useEffect(() => {
    let active = true;
    Promise.all([api("/api/ideas"), api("/api/auth/me")])
      .then(async ([feed, account]) => {
        if (!active) return;
        setIdeas(feed);
        if (account.user) {
          setUser(account.user);
          setSaved(new Set(account.savedIdeas.map(String)));
          try { setBoards((await api("/api/boards")).boards); }
          catch (error) { notify(error.message); }
        } else {
          setBoards([]);
          setSaved((current) => {
            try { return new Set(JSON.parse(localStorage.getItem("muse-saved") || JSON.stringify([...current])).map(String)); }
            catch { return new Set(); }
          });
        }
      })
      .catch((error) => notify(error.message))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const match = window.location.hash.match(/^#verify-(.+)$/);
    if (!match) return;
    api("/api/auth/verify", { method: "POST", body: JSON.stringify({ token: match[1] }) })
      .then((result) => {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        acceptAuthentication(result);
        notify("Your email is verified. Welcome to Muse!");
      })
      .catch((error) => { setAuthMessage(error.message); setAuthMode("pending"); setAuthOpen(true); });
  }, []);

  const visibleIdeas = useMemo(() => ideas.filter((idea) => {
    const matchesCategory = category === "all" || idea.category === category;
    const matchesMedia = media === "all" || idea.type === media;
    const terms = `${idea.title} ${idea.creator} ${idea.category} ${idea.type} ${idea.tags.join(" ")}`.toLowerCase();
    const matchesQuery = !query || terms.includes(query.toLowerCase());
    const matchesView = view !== "saved" || saved.has(String(idea.id));
    const matchesFollowing = view !== "following" || ["Sofia Chen", "Alex Morgan", "Nina Park"].includes(idea.creator);
    const matchesBoard = view !== "board" || activeBoard?.ideaIds.includes(String(idea.id));
    return matchesCategory && matchesMedia && matchesQuery && matchesView && matchesFollowing && matchesBoard;
  }), [ideas, category, media, query, view, saved, activeBoard]);

  function chooseView(nextView) {
    setView(nextView);
    setActiveBoardId(null);
    setCategory("all");
    setMedia("all");
  }

  async function openBoard(boardId) {
    try {
      const result = await api(`/api/boards/${boardId}/ideas`);
      setBoards((current) => current.map((board) => board.id === result.board.id ? result.board : board));
      setActiveBoardId(result.board.id);
      setView("board");
      setCategory("all");
      setMedia("all");
    } catch (error) { notify(error.message); }
  }

  function openAuth(mode = "welcome") {
    setAuthMode(mode);
    setAuthMessage("");
    setAuthOpen(true);
  }

  async function submitAuth(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = form.elements.email.value.trim().toLowerCase();
    const password = form.elements.password.value;
    const signingUp = authMode === "signup";
    try {
      const result = await api(signingUp ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (signingUp) {
        setPendingEmail(result.email || email);
        setVerificationUrl(result.verificationUrl || "");
        setAuthMode("pending");
        setAuthMessage(result.message);
      } else {
        await acceptAuthentication(result);
        notify(`Welcome back to Muse, ${result.user.email}`);
      }
    } catch (error) {
      if (error.status === 403 && error.result?.email) setPendingEmail(error.result.email);
      setAuthMessage(error.message);
    }
  }

  async function verifyEmail() {
    const token = new URL(verificationUrl || window.location.href).hash.match(/^#verify-(.+)$/)?.[1];
    if (!token) {
      setAuthMessage("Open the verification link to finish creating your account.");
      return;
    }
    try {
      const result = await api("/api/auth/verify", { method: "POST", body: JSON.stringify({ token }) });
      await acceptAuthentication(result);
      notify("Your email is verified. Welcome to Muse!");
    } catch (error) { setAuthMessage(error.message); }
  }

  async function resendVerification() {
    try {
      const result = await api("/api/auth/resend", { method: "POST", body: JSON.stringify({ email: pendingEmail }) });
      setAuthMessage(result.message);
    } catch (error) { setAuthMessage(error.message); }
  }

  async function signOut() {
    try {
      await api("/api/auth/logout", { method: "POST" });
      setUser(null);
      setBoards([]);
      setActiveBoardId(null);
      setSaved(new Set());
      localStorage.removeItem("muse-saved");
      setView("discover");
      setAuthOpen(false);
      notify("You’re signed out. You can keep browsing as a guest.");
    } catch (error) { notify(error.message); }
  }

  async function toggleSaved(idea) {
    const id = String(idea.id);
    const wasSaved = saved.has(id);
    const next = new Set(saved);
    if (wasSaved) next.delete(id); else next.add(id);
    setSaved(next);
    if (!user) {
      localStorage.setItem("muse-saved", JSON.stringify([...next]));
      notify(wasSaved ? "Removed from your saved ideas" : "Saved to your ideas");
      return;
    }
    try {
      const result = wasSaved
        ? await api(`/api/saved/${encodeURIComponent(id)}`, { method: "DELETE" })
        : await api("/api/saved", { method: "POST", body: JSON.stringify({ ideaIds: [id] }) });
      setSaved(new Set(result.savedIdeas.map(String)));
    } catch (error) {
      setSaved(saved);
      notify(error.message);
    }
  }

  async function shareIdea(idea) {
    const url = new URL(window.location.pathname, window.location.origin);
    url.hash = `idea-${idea.id}`;
    try {
      if (navigator.share) await navigator.share({ title: idea.title, text: `${idea.title} — found on muse`, url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        notify("Link copied — send it to a friend!");
      }
    } catch (error) {
      if (error.name !== "AbortError") notify("Couldn’t share the link. Try again.");
    }
  }

  async function saveBoardSelections(idea, selectedIds) {
    try {
      const nextBoards = [...boards];
      for (const board of nextBoards) {
        const existing = board.ideaIds.includes(String(idea.id));
        const selected = selectedIds.has(board.id);
        if (existing === selected) continue;
        const result = selected
          ? await api(`/api/boards/${board.id}/ideas`, { method: "POST", body: JSON.stringify({ ideaId: idea.id }) })
          : await api(`/api/boards/${board.id}/ideas/${encodeURIComponent(String(idea.id))}`, { method: "DELETE" });
        board.ideaIds = result.ideaIds;
      }
      setBoards(nextBoards);
      setBoardPickerIdea(null);
      if (view === "board" && activeBoard) await openBoard(activeBoard.id);
      notify("Board selections updated.");
    } catch (error) { notify(error.message); }
  }

  async function submitBoard(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const currentBoard = boardForm.board;
    const payload = { name: form.elements.name.value.trim(), description: form.elements.description.value.trim() };
    try {
      const result = await api(currentBoard ? `/api/boards/${currentBoard.id}` : "/api/boards", {
        method: currentBoard ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      let board = result.board;
      if (boardForm.idea) {
        const added = await api(`/api/boards/${board.id}/ideas`, { method: "POST", body: JSON.stringify({ ideaId: boardForm.idea.id }) });
        board.ideaIds = added.ideaIds;
      }
      setBoards((current) => currentBoard
        ? current.map((item) => item.id === board.id ? board : item)
        : [...current, board]);
      setBoardForm(null);
      if (!currentBoard && !boardForm.idea) await openBoard(board.id);
      else if (activeBoardId === board.id) await openBoard(board.id);
      notify(currentBoard ? "Board updated." : boardForm.idea ? "Post saved to your new board." : "Board created.");
    } catch (error) { notify(error.message); }
  }

  async function removeFromBoard(idea) {
    if (!activeBoard) return;
    try {
      const result = await api(`/api/boards/${activeBoard.id}/ideas/${encodeURIComponent(String(idea.id))}`, { method: "DELETE" });
      const board = { ...activeBoard, ideaIds: result.ideaIds };
      setBoards((current) => current.map((item) => item.id === board.id ? board : item));
      setSelectedIdea(null);
    } catch (error) { notify(error.message); }
  }

  async function deleteBoard() {
    if (!activeBoard || !window.confirm(`Delete the board “${activeBoard.name}”?`)) return;
    try {
      await api(`/api/boards/${activeBoard.id}`, { method: "DELETE" });
      setBoards((current) => current.filter((board) => board.id !== activeBoard.id));
      setActiveBoardId(null);
      setView("discover");
      notify("Board deleted.");
    } catch (error) { notify(error.message); }
  }

  function handleFiles(event) {
    const files = [...event.target.files];
    event.target.value = "";
    if (!files.length) return;
    if (!user) { openAuth("welcome"); notify("Sign in to create a post."); return; }
    setUploadDraft({ files, titles: files.map((file) => file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ")) });
  }

  async function submitUpload(event) {
    event.preventDefault();
    const data = new FormData();
    uploadDraft.files.forEach((file, index) => {
      data.append("files", file);
      data.append("titles", uploadDraft.titles[index].trim());
    });
    try {
      const result = await api("/api/uploads", { method: "POST", body: data });
      setIdeas((current) => [...result.ideas, ...current]);
      setUploadDraft(null);
      chooseView("discover");
      notify(`${result.ideas.length} ${result.ideas.length === 1 ? "post" : "posts"} published`);
    } catch (error) { notify(error.message); }
  }

  async function editPost(idea) {
    const title = window.prompt("Edit post title", idea.title);
    if (title === null) return;
    try {
      const result = await api(`/api/uploads/${idea.uploadId}`, { method: "PATCH", body: JSON.stringify({ title }) });
      setIdeas((current) => current.map((item) => item.id === idea.id ? { ...item, title: result.title } : item));
      setSelectedIdea((current) => current?.id === idea.id ? { ...current, title: result.title } : current);
      notify(result.message);
    } catch (error) { notify(error.message); }
  }

  async function deletePost(idea) {
    if (!window.confirm("Delete this post? This cannot be undone.")) return;
    try {
      await api(`/api/uploads/${idea.uploadId}`, { method: "DELETE" });
      setIdeas((current) => current.filter((item) => item.id !== idea.id));
      setSaved((current) => new Set([...current].filter((id) => id !== String(idea.id))));
      setBoards((current) => current.map((board) => ({ ...board, ideaIds: board.ideaIds.filter((id) => id !== String(idea.id)) })));
      setSelectedIdea(null);
      notify("Post deleted.");
    } catch (error) { notify(error.message); }
  }

  const title = view === "saved" ? "Your saved ideas"
    : view === "following" ? "From your people"
      : view === "board" ? activeBoard?.name || "Your board"
        : "Made for your mood";
  const subtitle = view === "saved" ? "Your saved ideas"
    : view === "following" ? "Fresh from people you follow"
      : view === "board" ? activeBoard?.description || "Posts saved to this board"
        : "YOUR DAILY DOSE OF INSPIRATION";

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <a className="brand" href="#" aria-label="muse home"><span className="brand-mark">m</span><span>muse<span className="brand-period">.</span></span></a>
        <div className="sidebar-section">
          <p className="sidebar-label">YOUR SPACE</p>
          <nav className="main-nav">
            {[ ["discover", "⌕", "Discover"], ["saved", "♧", "Saved ideas"], ["following", "◎", "Following"] ].map(([key, icon, label]) => (
              <button className={`nav-link ${view === key ? "active" : ""}`} type="button" key={key} onClick={() => chooseView(key)}>
                <span className={`nav-icon ${key === "saved" ? "bookmark-icon" : ""}`} aria-hidden="true">{icon}</span><span>{label}</span>
                {key === "saved" && <span className={`saved-count ${saved.size ? "visible" : ""}`}>{saved.size}</span>}
              </button>
            ))}
          </nav>
        </div>
        <div className="sidebar-section collections-section">
          <div className="section-heading"><p className="sidebar-label">YOUR BOARDS</p><button className="icon-button small-icon" type="button" aria-label="Create a board" title="New board" onClick={() => user ? setBoardForm({ board: null, idea: null }) : openAuth("welcome")}>＋</button></div>
          <div className="collection-list">
            {!user ? <p className="board-empty">Sign in to create boards</p> : !boards.length ? <p className="board-empty">No boards yet</p> : boards.map((board, index) => (
              <button className={`collection-link ${activeBoardId === board.id ? "active" : ""}`} type="button" key={board.id} title={board.description || board.name} onClick={() => openBoard(board.id)}>
                <span className={`collection-dot board-dot-${index % 4}`} /><span className="collection-name">{board.name}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="sidebar-bottom">
          <div className="invite-card"><span className="invite-sparkle" aria-hidden="true">✳</span><p className="invite-title">Good ideas are better together.</p><p className="invite-copy">Invite a friend into your world of inspiration.</p><button className="invite-button" type="button" onClick={() => navigator.clipboard?.writeText(window.location.href).then(() => notify("Link copied."))}>Invite a friend <span aria-hidden="true">↗</span></button></div>
          <button className="profile-button account-button" type="button" onClick={() => user ? openAuth("account") : openAuth("welcome")}>
            <span className="avatar avatar-user">{user ? user.email[0].toUpperCase() : "J"}</span><span className="profile-copy"><strong>{user ? user.email.split("@")[0] : "Welcome to Muse"}</strong><small>{user ? user.email : "Browsing as a guest"}</small></span><span className="profile-menu" aria-hidden="true">···</span>
          </button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="mobile-brand"><a className="brand" href="#"><span className="brand-mark">m</span><span>muse<span className="brand-period">.</span></span></a></div>
          <label className="search-box"><span className="search-symbol" aria-hidden="true">⌕</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search anything..." autoComplete="off" /><kbd>⌘ K</kbd></label>
          <div className="topbar-actions"><button className="upload-button" type="button" onClick={() => user ? fileInput.current?.click() : openAuth("welcome")}><span aria-hidden="true">＋</span> Create</button><button className="account-shortcut" type="button" onClick={() => user ? openAuth("account") : openAuth("welcome")}>{user ? "Account" : "Sign in"}</button><button className="notification-button" type="button" aria-label="Notifications" onClick={() => notify("You’re all caught up!")}><span aria-hidden="true">♧</span><i /></button></div>
          <input ref={fileInput} className="file-input" type="file" accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.mov,.webm" multiple onChange={handleFiles} />
        </header>
        <div className="content-wrap">
          {view === "discover" && <>
            <section className="welcome-section" aria-labelledby="welcome-title"><div className="welcome-copy"><p className="eyebrow"><span className="eyebrow-line" /> TUESDAY, NOVEMBER 10</p><h1 id="welcome-title">Find your next<br /><span>big thing.</span><span className="title-sparkle" aria-hidden="true">✳</span></h1><p className="welcome-subtitle">A little corner of the internet for everything that sparks an idea.</p></div><div className="welcome-art" aria-hidden="true"><div className="art-sun" /><div className="art-image art-image-back" /><div className="art-image art-image-front" /><span className="art-star">✳</span><span className="art-caption">COLLECT<br />WHAT MOVES YOU</span></div></section>
            <section className="trending-section" aria-label="Trending searches"><div className="trending-label"><span className="trending-flame">↗</span><span>Trending</span></div><div className="trending-list">{["slow living", "colorful spaces", "film photography", "weekend projects"].map((term) => <button className="trend-chip" key={term} type="button" onClick={() => setQuery(term)}># {term}</button>)}</div></section>
          </>}
          <section className="feed-section" aria-labelledby="feed-title">
            <div className="feed-heading"><div><p className="eyebrow feed-eyebrow">{subtitle}</p><h2 id="feed-title">{title}{view === "discover" && <span aria-hidden="true"> ✳</span>}</h2></div><div className="feed-actions">{view === "board" ? <div className="board-actions"><button type="button" onClick={() => setBoardForm({ board: activeBoard, idea: null })}>Rename</button><button type="button" onClick={deleteBoard}>Delete</button></div> : <button className="sort-button" type="button" onClick={() => notify("You’re seeing a mix picked just for you.")}><span aria-hidden="true">☷</span> For you <span className="sort-caret">⌄</span></button>}</div></div>
            <div className="filter-row"><div className="category-filters" role="group" aria-label="Filter by category">{categories.map(([key, label]) => <button key={key} type="button" className={`filter-chip ${category === key ? "selected" : ""}`} onClick={() => setCategory(key)}>{label}</button>)}</div><div className="media-filters" role="group" aria-label="Filter by media type">{mediaTypes.map(([key, label]) => <button key={key} type="button" className={`media-chip ${media === key ? "selected" : ""}`} onClick={() => setMedia(key)}>{label}</button>)}</div></div>
            <div className="feed-status" aria-live="polite">{view !== "discover" ? subtitle : ""}</div>
            {loading ? <div className="empty-state"><p>Loading Muse…</p></div> : visibleIdeas.length ? <div className="masonry-grid">{visibleIdeas.map((idea, index) => <article className="idea-card" key={idea.id}>
              <div className="card-media" role="button" tabIndex={0} aria-label={`View ${idea.title}`} onClick={() => setSelectedIdea(idea)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setSelectedIdea(idea); }}>
                {idea.type === "video" && idea.mediaUrl ? <video className="card-image" src={idea.mediaUrl} style={{ height: idea.height }} muted autoPlay loop playsInline preload="metadata" /> : <img className="card-image" src={imageUrl(idea.type === "gif" && idea.mediaUrl ? idea.mediaUrl : idea.image)} alt={idea.title} style={{ height: idea.height }} loading="lazy" />}
                <div className="card-top-actions"><span className="media-label">{idea.type.toUpperCase()}</span><div className="card-actions"><button type="button" className={`card-action save-action ${saved.has(String(idea.id)) ? "is-saved" : ""}`} aria-label={saved.has(String(idea.id)) ? "Remove from saved ideas" : "Save idea"} title="Save idea" onClick={(event) => { event.stopPropagation(); toggleSaved(idea); }}>{saved.has(String(idea.id)) ? "♥" : "♡"}</button><button type="button" className="card-action share-action" aria-label="Send this idea to someone" title="Share this idea" onClick={(event) => { event.stopPropagation(); shareIdea(idea); }}>↗</button></div></div>
                {idea.type === "video" && <span className="play-indicator" aria-hidden="true">▶</span>}
              </div><div className="card-caption"><div className="card-title-row"><h3 className="card-title">{idea.title}</h3><button className="card-ellipsis" type="button" aria-label="More options" onClick={() => setSelectedIdea(idea)}>···</button></div><div className="card-meta"><span className={`avatar-mini tone-${index % 4}`}>{idea.initial}</span><span>{idea.creator}</span><span className="meta-dot">·</span><span>{idea.type === "gif" ? "GIF" : idea.type === "video" ? "Video" : "Idea"}</span></div></div>
            </article>)}</div> : <div className="empty-state"><span aria-hidden="true">✳</span><h3>{view === "board" ? "This board is empty" : view === "saved" && !query ? "Your collection starts here" : "No ideas found just yet"}</h3><p>{view === "board" ? "Open a post and save it to this board." : view === "saved" && !query ? "Save the things you love and they’ll find a home here." : "Try another search or explore a different filter."}</p></div>}
            <button className="load-more" type="button" onClick={() => notify("You’re all caught up for now.")}>You’re all caught up <span aria-hidden="true">✳</span></button>
          </section>
          <footer className="footer"><span>Made for curious minds.</span><span>© 2025 muse <span className="footer-heart">♥</span></span></footer>
        </div>
      </main>

      <Modal open={Boolean(selectedIdea)} onClose={() => setSelectedIdea(null)}>
        {selectedIdea && <>
          <div className="dialog-layout"><div className="dialog-visual">{selectedIdea.type === "video" ? <video controls playsInline poster={imageUrl(selectedIdea.image, 900)}><source src={selectedIdea.mediaUrl || "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4"} /></video> : <img src={imageUrl(selectedIdea.type === "gif" && selectedIdea.mediaUrl ? selectedIdea.mediaUrl : selectedIdea.image, 900)} alt={selectedIdea.title} />}</div><div className="dialog-details"><p className="dialog-type">{selectedIdea.type} · {selectedIdea.category}</p><h3>{selectedIdea.title}</h3><p>{selectedIdea.description}</p><div className="dialog-creator"><span className="avatar-mini">{selectedIdea.initial}</span>Shared by <strong>{selectedIdea.creator}</strong></div><div className="dialog-buttons"><button type="button" onClick={() => toggleSaved(selectedIdea)}>{saved.has(String(selectedIdea.id)) ? "♥ Saved" : "♡ Save idea"}</button><button type="button" onClick={() => user ? setBoardPickerIdea(selectedIdea) : openAuth("welcome")}>▦ Add to board</button><button type="button" onClick={() => shareIdea(selectedIdea)}>↗ Send to a friend</button></div>{selectedIdea.isOwner && <div className="dialog-owner-actions"><button type="button" onClick={() => editPost(selectedIdea)}>Edit post</button><button type="button" onClick={() => deletePost(selectedIdea)}>Delete post</button></div>}{view === "board" && activeBoard && <div className="dialog-owner-actions"><button type="button" onClick={() => removeFromBoard(selectedIdea)}>Remove from this board</button></div>}</div></div>
          {selectedIdea.uploadId && <CommentSection key={selectedIdea.uploadId} idea={selectedIdea} user={user} askSignIn={() => openAuth("welcome")} notify={notify} />}
        </>}
      </Modal>

      <Modal open={Boolean(boardForm)} className="is-composing" onClose={() => setBoardForm(null)}>
        {boardForm && <form className="board-form" onSubmit={submitBoard}><header className="compose-heading"><h3>{boardForm.board ? "Edit board" : "New board"}</h3></header><label className="board-field">Board name<input name="name" maxLength={60} defaultValue={boardForm.board?.name || ""} required autoFocus /></label><label className="board-field">Description<textarea name="description" maxLength={280} rows={3} defaultValue={boardForm.board?.description || ""} /></label><div className="compose-actions"><button type="button" onClick={() => setBoardForm(null)}>Cancel</button><button className="compose-publish" type="submit">{boardForm.board ? "Save changes" : "Create board"}</button></div></form>}
      </Modal>

      <Modal open={Boolean(boardPickerIdea)} className="is-composing" onClose={() => setBoardPickerIdea(null)}>
        {boardPickerIdea && <form className="board-picker" onSubmit={(event) => { event.preventDefault(); const selected = new Set([...event.currentTarget.querySelectorAll("input[name='boardIds']:checked")].map((input) => Number(input.value))); saveBoardSelections(boardPickerIdea, selected); }}><header className="compose-heading"><h3>Save to boards</h3></header>{boards.length ? <div className="board-picker-list">{boards.map((board) => <label className="board-choice" key={board.id}><input type="checkbox" name="boardIds" value={board.id} defaultChecked={board.ideaIds.includes(String(boardPickerIdea.id))} /><span><strong>{board.name}</strong><small>{board.description || ""}</small></span></label>)}</div> : <p className="comments-empty">Create a board to start organizing posts.</p>}<div className="board-picker-footer"><button type="button" onClick={() => { const idea = boardPickerIdea; setBoardPickerIdea(null); setBoardForm({ board: null, idea }); }}>＋ New board</button><div className="compose-actions"><button type="button" onClick={() => setBoardPickerIdea(null)}>Cancel</button><button className="compose-publish" type="submit">Save</button></div></div></form>}
      </Modal>

      <Modal open={Boolean(uploadDraft)} className="is-composing" onClose={() => setUploadDraft(null)}>
        {uploadDraft && <form className="upload-composer" onSubmit={submitUpload}><header className="compose-heading"><h3>Prepare your post</h3><p>Posting as <strong>{user?.email.split("@")[0]}</strong></p></header><div className="compose-file-list">{uploadDraft.files.map((file, index) => <label className="compose-file" key={`${file.name}-${index}`}><span className="compose-filename">{file.name}</span><span className="compose-field-label">Post title</span><input type="text" maxLength={120} required value={uploadDraft.titles[index]} onChange={(event) => setUploadDraft((current) => ({ ...current, titles: current.titles.map((title, titleIndex) => titleIndex === index ? event.target.value : title) }))} /></label>)}</div><div className="compose-actions"><button type="button" onClick={() => setUploadDraft(null)}>Cancel</button><button className="compose-publish" type="submit">Publish{uploadDraft.files.length > 1 ? ` ${uploadDraft.files.length} posts` : " post"}</button></div></form>}
      </Modal>

      <Modal open={authOpen} className="auth-dialog" onClose={() => setAuthOpen(false)}>
        <div className="auth-card"><a className="brand auth-brand" href="#"><span className="brand-mark">m</span><span>muse<span className="brand-period">.</span></span></a>
          {authMode === "welcome" && <><p className="eyebrow auth-eyebrow">A LITTLE SPACE FOR BIG IDEAS</p><h1>Find your next<br /><span>big thing.</span></h1><p className="auth-copy">Save the things that move you. Share a little inspiration.</p><div className="auth-actions"><button className="auth-primary" type="button" onClick={() => { setAuthMode("signup"); setAuthMessage(""); }}>Create an account</button><button className="auth-secondary" type="button" onClick={() => { setAuthMode("login"); setAuthMessage(""); }}>I already have an account</button><button className="auth-guest" type="button" onClick={() => setAuthOpen(false)}>Browse first</button></div></>}
          {(authMode === "login" || authMode === "signup") && <form className="auth-form" onSubmit={submitAuth}><h2>{authMode === "signup" ? "Create your account" : "Welcome back."}</h2><p className="auth-copy">{authMode === "signup" ? "Your email keeps your saved ideas close, wherever you sign in." : "Sign in to pick up where your ideas left off."}</p><label className="auth-label" htmlFor="auth-email">Email address</label><input className="auth-input" id="auth-email" name="email" type="email" autoComplete="email" required maxLength={254} /><label className="auth-label" htmlFor="auth-password">Password</label><input className="auth-input" id="auth-password" name="password" type="password" autoComplete={authMode === "signup" ? "new-password" : "current-password"} required minLength={authMode === "signup" ? 10 : 1} /><button className="auth-primary" type="submit">{authMode === "signup" ? "Create account" : "Sign in"}</button><button className="auth-guest" type="button" onClick={() => { setAuthMode("welcome"); setAuthMessage(""); }}>Back</button></form>}
          {authMode === "pending" && <div className="auth-pending"><h2>Check your inbox.</h2><p className="auth-copy">{authMessage || `We sent a verification link to ${pendingEmail}.`}</p>{verificationUrl && <a className="auth-secondary verification-link" href={verificationUrl}>Open local verification link</a>}<button className="auth-secondary" type="button" onClick={resendVerification}>Resend verification email</button><button className="auth-guest" type="button" onClick={() => setAuthMode("login")}>Back to sign in</button></div>}
          {authMode === "account" && user && <div className="auth-account"><h2>Your Muse account</h2><p className="auth-copy">Signed in as {user.email}</p><button className="auth-primary" type="button" onClick={signOut}>Sign out</button><button className="auth-guest" type="button" onClick={() => setAuthOpen(false)}>Back to Muse</button></div>}
          {authMode === "verify" && <div className="auth-confirm"><h2>One last thing.</h2><p className="auth-copy">Confirm your email address to finish creating your Muse account.</p><button className="auth-primary" type="button" onClick={verifyEmail}>Verify email address</button></div>}
          {authMessage && authMode !== "pending" && <p className="auth-message" role="status">{authMessage}</p>}
        </div>
      </Modal>

      {toast && <div className="toast-region"><div className="toast" role="status">{toast}</div></div>}
    </div>
  );
}
