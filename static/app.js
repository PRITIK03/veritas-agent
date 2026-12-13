const API_BASE = "";
const FRONTEND_TIMEOUT_MS = 300000;
const DEMO_PREVIEW = new URLSearchParams(window.location.search).get("preview") === "1";
let currentController = null;
let lastRun = null;
let trendCache = []; // last /analytics/trend payload, feeds the analytics chart
let flowTimers = [];
let authRequired = false;
let evidenceScene = null;
let demoQueryCount = 12;
let demoSessionCount = 0;
let demoGroundedCount = 10;
let demoTotalCost = 0.0036;
let demoTotalLatency = 1180 * demoQueryCount;
const demoRouteCounts = { rag: 7, web_search: 5 };

const DEMO_TREND = [
  { created_at: "2026-12-01T10:00:00Z", estimated_cost_usd: 0.00020, grounded: true },
  { created_at: "2026-12-02T10:00:00Z", estimated_cost_usd: 0.00030, grounded: true },
  { created_at: "2026-12-03T10:00:00Z", estimated_cost_usd: 0.00040, grounded: false },
  { created_at: "2026-12-04T10:00:00Z", estimated_cost_usd: 0.00025, grounded: true },
  { created_at: "2026-12-05T10:00:00Z", estimated_cost_usd: 0.00035, grounded: true },
  { created_at: "2026-12-06T10:00:00Z", estimated_cost_usd: 0.00030, grounded: true },
  { created_at: "2026-12-07T10:00:00Z", estimated_cost_usd: 0.00045, grounded: false },
  { created_at: "2026-12-08T10:00:00Z", estimated_cost_usd: 0.00025, grounded: true },
  { created_at: "2026-12-09T10:00:00Z", estimated_cost_usd: 0.00035, grounded: true },
  { created_at: "2026-12-10T10:00:00Z", estimated_cost_usd: 0.00020, grounded: true },
  { created_at: "2026-12-11T10:00:00Z", estimated_cost_usd: 0.00025, grounded: true },
  { created_at: "2026-12-12T10:00:00Z", estimated_cost_usd: 0.00030, grounded: true },
];

const DEMO_HISTORY = [
  { query: "What belongs in an incident handoff?", route: "rag", estimated_cost_usd: 0.00021, latency_ms: 824, created_at: "2026-12-12T14:20:00Z", grounded: true },
  { query: "Summarize the sample travel policy.", route: "web_search", estimated_cost_usd: 0.00034, latency_ms: 1420, created_at: "2026-12-12T13:42:00Z", grounded: false, failure_reason: "Synthetic preview record; no live verification occurred." },
];

const tabs = document.querySelectorAll(".tab");
const panels = document.querySelectorAll(".tab-panel");

/* ── Tab switching ── */
tabs.forEach(btn => {
  btn.addEventListener("click", () => {
    tabs.forEach(b => { b.classList.remove("active"); b.setAttribute("aria-selected", "false"); });
    panels.forEach(p => {
      const active = p.dataset.tab === btn.dataset.tab;
      p.classList.toggle("active", active);
      p.setAttribute("aria-hidden", String(!active));
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    const tab = btn.dataset.tab;
    const panel = document.querySelector(`.tab-panel[data-tab="${tab}"]`);
    if (!panel) return;
    panel.classList.add("active");
    panel.setAttribute("aria-hidden", "false");
    if (tab === "analytics") loadAnalytics();
    if (tab === "history") loadHistory();
  });
  btn.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = Array.from(tabs).indexOf(btn);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
    tabs[next].focus();
    tabs[next].click();
  });
});

async function requestJSON(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "same-origin",
    ...options,
  });
  const contentType = response.headers.get("content-type") || "";
  let data = {};
  if (contentType.includes("application/json")) {
    try { data = await response.json(); } catch (_) { data = {}; }
  }
  if (response.status === 401 && authRequired) lockWorkspace();
  if (!response.ok) {
    throw new Error(data.detail || `Request failed (${response.status})`);
  }
  return data;
}

function lockWorkspace(message = "") {
  if (currentController) currentController.abort();
  currentController = null;
  setLoading(false);
  document.body.classList.add("auth-locked");
  const workspace = document.getElementById("workspace");
  workspace.inert = true;
  workspace.setAttribute("aria-hidden", "true");
  document.getElementById("auth-screen").classList.remove("hidden");
  document.getElementById("session-lock").classList.add("hidden");
  const error = document.getElementById("auth-error");
  error.textContent = message;
  error.classList.toggle("hidden", !message);
  document.getElementById("auth-key").focus();
}

function unlockWorkspace() {
  document.body.classList.remove("auth-locked");
  document.getElementById("auth-screen").classList.add("hidden");
  const workspace = document.getElementById("workspace");
  workspace.inert = false;
  workspace.removeAttribute("aria-hidden");
  document.getElementById("session-lock").classList.toggle("hidden", !authRequired);
  document.getElementById("query-input").focus({ preventScroll: true });
}

const authForm = document.getElementById("auth-form");
authForm.addEventListener("keydown", event => {
  if (event.key !== "Tab") return;
  const focusable = Array.from(authForm.querySelectorAll("input:not([disabled]), button:not([disabled])"));
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

authForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = document.getElementById("auth-submit");
  button.disabled = true;
  try {
    await requestJSON("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: document.getElementById("auth-key").value }),
    });
    document.getElementById("auth-key").value = "";
    unlockWorkspace();
  } catch (error) {
    const message = document.getElementById("auth-error");
    message.textContent = error.message || "Unable to open the workspace.";
    message.classList.remove("hidden");
  } finally {
    button.disabled = false;
  }
});

document.getElementById("session-lock").addEventListener("click", async () => {
  try { await requestJSON("/api/session", { method: "DELETE" }); } catch (_) { /* Lock locally even if the network is down. */ }
  lockWorkspace();
});

async function initializeWorkspace() {
  if (DEMO_PREVIEW) {
    authRequired = false;
    const input = document.getElementById("query-input");
    input.maxLength = 2000;
    updateQueryCount();
    document.body.classList.add("preview-mode");
    document.getElementById("preview-mode-banner").classList.remove("hidden");
    unlockWorkspace();
    const label = document.getElementById("kb-status-text");
    label.textContent = "Sample workspace · synthetic preview";
    document.getElementById("kb-indicator").classList.add("is-preview");
    updateEvidenceScene("idle", "preview", 0);
    return;
  }
  try {
    const config = await requestJSON("/api/config");
    authRequired = Boolean(config.auth_required);
    const input = document.getElementById("query-input");
    input.maxLength = Number(config.max_query_length) || 2000;
    updateQueryCount();
    if (!authRequired) {
      unlockWorkspace();
    } else {
      try {
        await requestJSON("/api/session");
        unlockWorkspace();
      } catch (_) {
        lockWorkspace();
      }
    }
    loadKnowledgeStatus();
  } catch (error) {
    lockWorkspace("Veritas could not confirm workspace access. Refresh and try again.");
  }
}

/* ── Theme toggle ── */
function initTheme() {
  try {
    const savedTheme = localStorage.getItem("veritas-theme");
    document.documentElement.setAttribute("data-theme", savedTheme === "light" ? "light" : "dark");
  } catch (_) { /* Private browsing can disable storage; the default theme still works. */ }
  syncThemeControl();
}

function syncThemeControl() {
  const isDark = document.documentElement.getAttribute("data-theme") !== "light";
  const toggle = document.getElementById("theme-toggle");
  const label = isDark ? "Use light theme" : "Use dark theme";
  toggle.setAttribute("aria-pressed", String(isDark));
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
}

document.getElementById("theme-toggle").addEventListener("click", () => {
  const html = document.documentElement;
  const isDark = html.getAttribute("data-theme") !== "light";
  if (isDark) {
    html.setAttribute("data-theme", "light");
    try { localStorage.setItem("veritas-theme", "light"); } catch (_) { /* Theme remains active for this page. */ }
  } else {
    html.setAttribute("data-theme", "dark");
    try { localStorage.setItem("veritas-theme", "dark"); } catch (_) { /* Theme remains active for this page. */ }
  }
  syncThemeControl();
  renderTrendChart(trendCache);
});

initTheme();

/* ── Query submission ── */
document.getElementById("submit-btn").addEventListener("click", submitQuery);
document.getElementById("query-input").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitQuery(); }
});

/* ── Toast notifications ── */
function showToast(message, type = "info") {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    document.body.appendChild(container);
  }
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.setAttribute("role", "alert");
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add("show"));
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

function setLoading(on) {
  document.getElementById("submit-btn").disabled = on;
  document.getElementById("query-input").disabled = on;
  document.querySelectorAll(".example-chip").forEach(chip => { chip.disabled = on; });
  document.getElementById("loading").classList.toggle("hidden", !on);
  document.getElementById("skeleton").classList.toggle("hidden", !on);
  document.querySelector(".ask-container").setAttribute("aria-busy", String(on));
  if (!on) stopStatusTheatre();
}

/* ── Loading theatre: status line mirrors the live pipeline trace ── */
const STATUS_FLOW = {
  router:    { start: "Routing your question…",              done: "Route chosen" },
  specialist:{ start: "Retrieving sources…",                done: "Draft ready" },
  grounding: { start: "Fact-checking the draft…",           done: "Verification complete" },
  answer:    { start: "Composing the answer…",              done: "Done" },
  retry:     { start: "Grounding failed — broadening search…", done: "Retry finished" },
};

function setStatusLine(text) {
  const el = document.getElementById("loading-status");
  if (el) el.textContent = text;
}

function updateEvidenceScene(state, route = "", sourceCount = 0) {
  const sceneState = document.getElementById("scene-state");
  const sceneCount = document.getElementById("scene-count");
  const sceneCaption = document.getElementById("scene-caption");
  const count = Math.max(0, Number(sourceCount) || 0);
  const routeLabel = route === "web_search" ? "Live web" : route === "rag" ? "Knowledge base" : "";
  const labels = {
    idle: [DEMO_PREVIEW ? "PREVIEW" : "STANDBY", "No sources yet", DEMO_PREVIEW ? "Sample data only · no live services" : "Ask to bring evidence into orbit."],
    working: ["IN FLIGHT", "Following the signal", "Routing · retrieving · checking"],
    verified: ["GROUNDED", `${count} ${count === 1 ? "source" : "sources"} in orbit`, `${routeLabel || "Evidence"} checked by the verifier.`],
    "needs-review": ["NEEDS REVIEW", `${count} ${count === 1 ? "source" : "sources"} found`, "The evidence did not support a grounded answer."],
  };
  const [stateText, countText, caption] = labels[state] || labels.idle;
  if (sceneState) sceneState.textContent = stateText;
  if (sceneCount) sceneCount.textContent = countText;
  if (sceneCaption) sceneCaption.textContent = caption;
  evidenceScene?.setState({ state, route, sourceCount: count });
}

function startStatusTheatre() {
  setStatusLine("Waking the agent…");
  updateEvidenceScene("working", "selecting", 0);
}

function stopStatusTheatre() {
  setStatusLine("");
}

async function submitQuery() {
  const input = document.getElementById("query-input");
  const query = input.value.trim();
  const queryError = document.getElementById("query-error");
  if (!query) {
    queryError.textContent = "Write a question before running verification.";
    queryError.classList.remove("hidden");
    input.focus();
    return;
  }
  queryError.classList.add("hidden");
  // Ignore duplicate submissions while a request is in flight.
  if (currentController) return;
  const controller = new AbortController();
  currentController = controller;
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FRONTEND_TIMEOUT_MS);
  setLoading(true);
  hideAnswer();
  startStatusTheatre();
  try {
    let data;
    if (DEMO_PREVIEW) {
      setStatusLine("Simulating a route through sample evidence…");
      await new Promise(resolve => setTimeout(resolve, 620));
      data = createDemoResponse(query);
    } else {
      data = await requestJSON("/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
        signal: controller.signal,
      });
    }
    lastRun = { query, ...data };
    if (DEMO_PREVIEW) {
      demoQueryCount += 1;
      demoSessionCount += 1;
      demoTotalCost += Number(data.estimated_cost_usd) || 0;
      demoTotalLatency += Number(data.latency_ms) || 0;
      demoRouteCounts[data.route] = (demoRouteCounts[data.route] || 0) + 1;
      DEMO_HISTORY.unshift({ query, route: data.route, estimated_cost_usd: data.estimated_cost_usd, latency_ms: data.latency_ms, created_at: new Date().toISOString(), grounded: false, failure_reason: data.failure_reason });
      if (DEMO_HISTORY.length > 20) DEMO_HISTORY.pop();
      DEMO_TREND.push({ created_at: new Date().toISOString(), estimated_cost_usd: data.estimated_cost_usd, grounded: false });
      if (DEMO_TREND.length > 30) DEMO_TREND.shift();
    }
    renderAnswer(data);
    animateFlow(data);
    document.getElementById("answer-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    if (currentController !== controller) return;
    if (err.name === "AbortError") {
      const message = timedOut
        ? "This request took longer than expected. The server may still be finishing it; wait before retrying."
        : "The request was cancelled.";
      showRequestError(message, !timedOut);
    } else {
      showRequestError(err.message || "An error occurred.");
    }
  } finally {
    clearTimeout(timeoutId);
    if (currentController === controller) {
      currentController = null;
      setLoading(false);
    }
  }
}

function showRequestError(message, notify = true) {
  const panel = document.getElementById("answer-panel");
  const banner = document.getElementById("error-banner");
  banner.textContent = message;
  banner.classList.remove("hidden");
  panel.classList.remove("hidden");
  updateEvidenceScene("needs-review", "error", 0);
  if (notify) showToast(message, "error");
}

function hideAnswer() {
  ["answer-panel", "error-banner", "flow-panel", "skeleton"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  });
  document.getElementById("error-banner").textContent = "";
  lastRun = null;
  resetFlow();
  updateEvidenceScene("idle", DEMO_PREVIEW ? "preview" : "", 0);
}

function createDemoResponse(query) {
  const route = /web|online|public|internet/i.test(query) ? "web_search" : "rag";
  return {
    previewOnly: true,
    answer: `This is an illustrative response for “${query}”. In your local workspace, Veritas would retrieve real passages, draft an answer, then leave the final verdict to its source verifier.`,
    route,
    grounded: false,
    failure_reason: "Synthetic preview only. No private documents, live search, or model verification were used.",
    sources: [
      { title: "Illustrative policy excerpt · synthetic", file: "sample-policy.txt", chunk_id: 0 },
      { title: "Illustrative handbook excerpt · synthetic", file: "sample-handbook.txt", chunk_id: 1 },
    ],
    latency_ms: 680,
    input_tokens: 84,
    output_tokens: 43,
    estimated_cost_usd: 0.0002,
    retry_count: 0,
  };
}

/* ── Example query chips ── */
document.querySelectorAll(".example-chip").forEach(chip => {
  chip.addEventListener("click", () => {
    const input = document.getElementById("query-input");
    input.value = chip.dataset.query;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    updateQueryCount();
    document.getElementById("query-error").classList.add("hidden");
  });
});

function updateQueryCount() {
  const input = document.getElementById("query-input");
  const count = document.getElementById("query-count");
  const maximum = input.maxLength > 0 ? input.maxLength : 2000;
  count.textContent = `${input.value.length} / ${maximum}`;
}

document.getElementById("query-input").addEventListener("input", () => {
  updateQueryCount();
  if (document.getElementById("query-input").value.trim()) {
    document.getElementById("query-error").classList.add("hidden");
  }
});

/* ── How this works toggle ── */
document.getElementById("how-toggle").addEventListener("click", () => {
  const body = document.getElementById("how-body");
  const toggle = document.getElementById("how-toggle");
  const open = body.classList.toggle("hidden");
  toggle.setAttribute("aria-expanded", String(!open));
});

async function loadKnowledgeStatus() {
  const indicator = document.getElementById("kb-indicator");
  const label = document.getElementById("kb-status-text");
  const dot = indicator.querySelector(".kb-dot");
  if (DEMO_PREVIEW) {
    label.textContent = "Sample workspace · synthetic preview";
    indicator.classList.add("is-preview");
    return;
  }
  try {
    const status = await requestJSON("/api/status");
    if (!status.index_ready) {
      label.textContent = "Knowledge base unavailable · answers may rely on live web search";
      indicator.classList.add("is-warning");
      dot.classList.add("is-warning");
      return;
    }
    const docs = Number(status.document_count) || 0;
    const chunks = Number(status.chunk_count) || 0;
    label.textContent = `${docs} ${docs === 1 ? "document" : "documents"} indexed · ${chunks} passages ready`;
  } catch (_) {
    label.textContent = "Knowledge base status unavailable";
    indicator.classList.add("is-warning");
    dot.classList.add("is-warning");
  }
}

/* ── Copy full run as Markdown ── */
document.getElementById("copy-run").addEventListener("click", () => {
  if (!lastRun) { showToast("No run to copy yet — ask a question first.", "warning"); return; }
  const d = lastRun;
  const sources = (d.sources || []).map(s => `- ${sourceLabel(s)}`).join("\n") || "_(none)_";
  const md = [
    `## Veritas run — ${d.query}`,
    ``,
    `**Answer:** ${d.answer || "—"}`,
    ``,
    `- Route: \`${d.route || "—"}\``,
    `- Grounded: ${d.grounded ? "yes" : "no"}${d.failure_reason ? ` (${d.failure_reason})` : ""}`,
    `- Retries: ${d.retry_count ?? 0}`,
    `- Latency: ${d.latency_ms ?? "—"} ms · Input: ${d.input_tokens ?? "—"} · Output: ${d.output_tokens ?? "—"} · Cost: $${d.estimated_cost_usd ?? "0.00"}`,
    ``,
    `**Sources**`,
    sources,
  ].join("\n");
  copyToClipboard(md, document.getElementById("copy-run"));
});

/* ── Execution flow diagram ── */
const FLOW_STEPS = ["router", "specialist", "grounding", "answer"];

function resetFlow() {
  flowTimers.forEach(clearTimeout);
  flowTimers = [];
  document.querySelectorAll(".flow-node").forEach(n => n.classList.remove("active", "done", "failed"));
  document.querySelectorAll(".flow-edge").forEach(e => e.classList.remove("active"));
  document.getElementById("retry-edge").classList.add("hidden");
  document.querySelector(".flow-node[data-node='retry']").classList.add("hidden");
}

function scheduleFlow(callback, delay) {
  flowTimers.push(setTimeout(callback, delay));
}

function animateFlow(data) {
  resetFlow();
  const flowPanel = document.getElementById("flow-panel");
  flowPanel.classList.remove("hidden");

  const route = data.route || "rag";
  const retryCount = data.retry_count ?? 0;
  const hasRetry = retryCount > 0;
  const specialist = document.querySelector(".flow-node[data-node='specialist']");
  specialist.dataset.label = route === "web_search" ? "Web search" : "RAG search";

  document.getElementById("flow-route").textContent = `Route: ${route}`;
  document.getElementById("flow-retry").textContent = `Retry: ${retryCount}`;

  const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420;

  function setStatusFor(name, phase) {
    const entry = STATUS_FLOW[name];
    if (entry) setStatusLine(phase === "done" ? entry.done : entry.start);
  }

  function activateNode(name, index, incomingEdge = index - 1, previousName = FLOW_STEPS[index - 1]) {
    scheduleFlow(() => {
      const node = document.querySelector(`.flow-node[data-node="${name}"]`);
      if (node) node.classList.add("active");
      const edges = document.querySelectorAll(".flow-edge");
      if (incomingEdge >= 0 && edges[incomingEdge]) edges[incomingEdge].classList.add("active");
      setStatusFor(name, "start");
      // Previous step has finished — mark it done (green) so the trace reads
      // as a moving frontier, not just a spreading highlight.
      if (previousName) {
        const prev = document.querySelector(`.flow-node[data-node="${previousName}"]`);
        if (prev) { prev.classList.remove("active"); prev.classList.add("done"); }
        setStatusFor(previousName, "done");
      }
    }, index * delay);
  }

  activateNode("router", 0);
  activateNode("specialist", 1);
  activateNode("grounding", 2);

  if (hasRetry) {
    scheduleFlow(() => {
      document.querySelector(".flow-node[data-node='grounding']").classList.add("failed");
      document.getElementById("retry-edge").classList.remove("hidden");
      document.querySelector(".flow-node[data-node='retry']").classList.remove("hidden");
      document.querySelector(".flow-node[data-node='retry']").classList.add("active");
    }, 3 * delay);
    scheduleFlow(() => {
      const searchNode = document.querySelector(".flow-node[data-node='specialist']");
      searchNode.classList.remove("done");
      searchNode.classList.add("active");
      document.getElementById("retry-edge").classList.add("active");
      setStatusFor("specialist", "start");
    }, 4 * delay);
    scheduleFlow(() => {
      const verifyNode = document.querySelector(".flow-node[data-node='grounding']");
      verifyNode.classList.remove("failed");
      verifyNode.classList.add("active");
      setStatusFor("grounding", "start");
    }, 5 * delay);
    activateNode("answer", 6, 3, "grounding");
  } else {
    activateNode("answer", 3);
  }
  if (!data.grounded) {
    scheduleFlow(() => document.querySelector(".flow-node[data-node='answer']")?.classList.add("failed"), (hasRetry ? 7 : 4) * delay);
  }
}

/* ── Answer rendering ── */
function renderAnswer(d) {
  stopStatusTheatre();
  const panel = document.getElementById("answer-panel");
  panel.classList.remove("hidden");
  panel.style.animation = "none";
  panel.offsetHeight; // reflow
  panel.style.animation = "";

  const badge = document.getElementById("verdict-badge");
  badge.className = "badge";
  if (d.previewOnly) {
    badge.classList.add("preview");
    badge.textContent = "SIMULATED";
  } else if (d.grounded) {
    badge.classList.add("grounded");
    badge.textContent = "GROUNDED";
  } else {
    badge.classList.add("unverified");
    badge.textContent = "NEEDS REVIEW";
  }
  const note = document.getElementById("error-banner");
  note.textContent = d.failure_reason || "";
  note.classList.toggle("hidden", !d.failure_reason);
  note.classList.toggle("unverified-note", Boolean(d.failure_reason));

  document.getElementById("route-label").textContent = d.route || "—";
  document.getElementById("answer-text").textContent = d.answer || "";

  const copyAnswer = document.getElementById("copy-answer");
  copyAnswer.textContent = "Copy";
  copyAnswer.onclick = () => copyToClipboard(d.answer || "", copyAnswer);

  const srcSection = document.getElementById("sources-section");
  const srcList = document.getElementById("sources-list");
  srcList.replaceChildren();
  if (Array.isArray(d.sources) && d.sources.length > 0) {
    srcSection.classList.remove("hidden");
    d.sources.forEach(source => {
      const item = document.createElement("li");
      const text = sourceLabel(source);
      const url = safeSourceURL(source.url);
      if (url) {
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = text;
        item.appendChild(link);
      } else {
        const label = document.createElement("span");
        label.textContent = text;
        item.appendChild(label);
      }
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "source-copy";
      copy.textContent = "Copy";
      copy.setAttribute("aria-label", `Copy source ${text}`);
      copy.addEventListener("click", () => copyToClipboard(text, copy));
      item.appendChild(copy);
      srcList.appendChild(item);
    });
  } else {
    srcSection.classList.add("hidden");
  }

  const stats = document.getElementById("run-stats");
  stats.classList.remove("hidden");
  document.getElementById("stat-latency").textContent = (d.latency_ms ?? "—") + " ms";
  document.getElementById("stat-input-tokens").textContent = d.input_tokens ?? "—";
  document.getElementById("stat-output-tokens").textContent = d.output_tokens ?? "—";
  document.getElementById("stat-cost").textContent = "$" + (Number(d.estimated_cost_usd) || 0).toFixed(6);
  updateEvidenceScene(d.previewOnly ? "needs-review" : (d.grounded ? "verified" : "needs-review"), d.route, (d.sources || []).length);
}

function sourceLabel(source) {
  if (source.title) return source.title;
  if (source.file) return `${source.file}${source.chunk_id == null ? "" : ` · passage ${source.chunk_id + 1}`}`;
  return source.url || "Source";
}

function safeSourceURL(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch (_) {
    return "";
  }
}

async function copyToClipboard(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    const old = btn.textContent;
    btn.textContent = "Copied!";
    setTimeout(() => btn.textContent = old, 1500);
  } catch (e) {
    btn.textContent = "Copy failed";
    setTimeout(() => btn.textContent = "Copy", 1500);
  }
}

/* ── History ── */
async function loadHistory() {
  const loading = document.getElementById("history-loading");
  const empty = document.getElementById("history-empty");
  const body = document.getElementById("history-body");
  loading.classList.remove("hidden");
  empty.classList.add("hidden");
  body.classList.add("hidden");

  if (DEMO_PREVIEW) {
    loading.classList.add("hidden");
    body.classList.remove("hidden");
    renderHistory(DEMO_HISTORY);
    return;
  }

  try {
    const data = await requestJSON("/analytics/recent");
    loading.classList.add("hidden");
    if (!Array.isArray(data) || !data.length) {
      empty.classList.remove("hidden");
      return;
    }
    body.classList.remove("hidden");
    renderHistory(data);
  } catch (err) {
    loading.classList.add("hidden");
    empty.classList.remove("hidden");
    empty.querySelector(".empty-msg").textContent = err.message || "Failed to load history.";
    showToast(err.message || "Failed to load history.", "warning");
  }
}

function renderHistory(rows) {
  const container = document.getElementById("history-table");
  container.replaceChildren();
  rows.forEach((entry, index) => {
    const row = document.createElement("article");
    row.className = "history-row";
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-expanded", "false");
    row.style.animationDelay = `${Math.min(index * 45, 360)}ms`;
    row.classList.add("row-in");

    const main = document.createElement("div");
    main.className = "history-main";
    const query = document.createElement("div");
    query.className = "history-query";
    query.title = entry.query || "";
    query.textContent = entry.query || "(empty question)";
    const route = document.createElement("div");
    route.className = "history-route";
    route.textContent = entry.route || "—";
    const cost = document.createElement("div");
    cost.className = "history-cost";
    cost.textContent = `$${(Number(entry.estimated_cost_usd) || 0).toFixed(6)}`;
    const latency = document.createElement("div");
    latency.className = "history-latency";
    latency.textContent = `${Number(entry.latency_ms) || 0} ms`;
    main.append(query, route, cost, latency);

    const detail = document.createElement("div");
    detail.className = "history-detail";
    const time = document.createElement("time");
    const date = new Date(entry.created_at);
    if (!Number.isNaN(date.getTime())) time.dateTime = date.toISOString();
    time.textContent = Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
    const badge = document.createElement("span");
    badge.className = `badge ${entry.grounded ? "grounded" : "unverified"}`;
    badge.textContent = entry.grounded ? "Grounded" : "Needs review";
    detail.append(time, badge);
    if (entry.failure_reason) {
      const reason = document.createElement("p");
      reason.className = "fail-reason";
      reason.textContent = entry.failure_reason;
      detail.appendChild(reason);
    }
    row.append(main, detail);

    const toggle = () => {
      const expanded = row.classList.toggle("expanded");
      row.setAttribute("aria-expanded", String(expanded));
    };
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        toggle();
      }
    });
    container.appendChild(row);
  });
}

/* ── Analytics ── */
async function loadAnalytics() {
  const loading = document.getElementById("analytics-loading");
  const empty = document.getElementById("analytics-empty");
  const body = document.getElementById("analytics-body");
  loading.classList.remove("hidden");
  empty.classList.add("hidden");
  body.classList.add("hidden");

  try {
    const data = DEMO_PREVIEW ? {
      total_queries: demoQueryCount,
      grounding_success_rate_pct: demoQueryCount ? (demoGroundedCount / demoQueryCount) * 100 : 0,
      avg_latency_ms: demoQueryCount ? demoTotalLatency / demoQueryCount : 0,
      avg_estimated_cost_usd: demoQueryCount ? demoTotalCost / demoQueryCount : 0,
      total_estimated_cost_usd: demoTotalCost,
      route_counts: demoRouteCounts,
      queries_this_session: demoSessionCount,
    } : await requestJSON("/analytics");
    loading.classList.add("hidden");
    if (!(Number(data.total_queries) > 0)) {
      empty.classList.remove("hidden");
      await loadTrendChart();
      return;
    }
    body.classList.remove("hidden");

    animateValue("a-total", data.total_queries ?? 0, 0, 800, v => Math.round(v));
    animateValue("a-session", data.queries_this_session ?? 0, 0, 800, v => Math.round(v));
    animateValue("a-latency", data.avg_latency_ms ?? 0, 0, 800, v => Math.round(v) + "ms");
    animateValue("a-cost", data.avg_estimated_cost_usd ?? 0, 0, 800, v => "$" + v.toFixed(4));
    animateValue("a-total-cost", data.total_estimated_cost_usd ?? 0, 0, 800, v => "$" + v.toFixed(4));

    const rate = Math.max(0, Math.min(100, Number(data.grounding_success_rate_pct) || 0));
    document.getElementById("a-rate-pct").textContent = rate.toFixed(0) + "%";

    const ragCount = Math.max(0, Number(data.route_counts?.rag) || 0);
    const webCount = Math.max(0, Number(data.route_counts?.web_search) || 0);
    const total = ragCount + webCount || 1;
    const ragPct = (ragCount / total) * 100;
    const webPct = (webCount / total) * 100;
    document.getElementById("a-rag-bar").style.width = ragPct + "%";
    document.getElementById("a-rag-val").textContent = ragCount;
    document.getElementById("a-web-bar").style.width = webPct + "%";
    document.getElementById("a-web-val").textContent = webCount;

    loadTrendChart();
  } catch (err) {
    loading.classList.add("hidden");
    empty.classList.remove("hidden");
    empty.querySelector(".empty-msg").textContent = err.message || "Failed to load analytics.";
    showToast(err.message || "Failed to load analytics.", "warning");
  }
}

function animateValue(id, end, start, duration, formatter) {
  const el = document.getElementById(id);
  end = Number.isFinite(Number(end)) ? Number(end) : 0;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.textContent = formatter(end);
    return;
  }
  const startTime = performance.now();
  function step(now) {
    const t = Math.min((now - startTime) / duration, 1);
    const val = start + (end - start) * easeOutQuad(t);
    el.textContent = formatter(val);
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function easeOutQuad(t) { return t * (2 - t); }

/* ── Trend chart ── */
async function loadTrendChart() {
  try {
    const data = DEMO_PREVIEW ? DEMO_TREND : await requestJSON("/analytics/trend");
    trendCache = Array.isArray(data) ? data : [];
    renderTrendChart(trendCache);
  } catch (err) {
    trendCache = [];
    renderTrendChart([]);
    console.error("Failed to load analytics trend:", err.message);
  }
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function renderTrendChart(data) {
  const host = document.getElementById("trend-chart");
  host.replaceChildren();
  const rows = (Array.isArray(data) ? data : []).slice(-30);
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "chart-empty";
    empty.textContent = "A trend appears after the first query.";
    host.appendChild(empty);
    return;
  }

  const ns = "http://www.w3.org/2000/svg";
  const make = (name, attributes = {}) => {
    const node = document.createElementNS(ns, name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  };
  const width = Math.max(host.clientWidth || 720, 320);
  const height = 236;
  const left = width < 520 ? 70 : 56;
  const right = 16, top = 14, bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const costs = rows.map(row => {
    const value = Number(row.estimated_cost_usd);
    return Number.isFinite(value) && value > 0 ? value : 0;
  });
  const maxCost = Math.max(...costs, 0.000001);
  const points = costs.map((cost, index) => ({
    x: rows.length === 1 ? left + plotWidth / 2 : left + (index / (rows.length - 1)) * plotWidth,
    y: top + plotHeight - (cost / maxCost) * plotHeight,
    cost,
  }));
  const accent = cssVar("--accent") || "#1F6B4A";
  const brass = cssVar("--brass") || "#8A5A1D";
  const border = cssVar("--border") || "#E3E0D4";
  const muted = cssVar("--text-muted") || "#837E6E";
  const svg = make("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Estimated cost across the last ${rows.length} queries; circles are verified and diamonds need review` });
  const title = make("title");
  title.textContent = "Recent query cost and verification";
  svg.appendChild(title);

  for (let tick = 0; tick <= 2; tick += 1) {
    const y = top + (plotHeight / 2) * tick;
    const amount = maxCost * (1 - tick / 2);
    svg.appendChild(make("line", { x1: left, y1: y, x2: width - right, y2: y, stroke: border, "stroke-width": 1 }));
    const label = make("text", { x: left - 9, y: y + 4, fill: muted, "font-size": 10, "text-anchor": "end", class: "chart-axis-label" });
    label.textContent = `$${amount.toFixed(5)}`;
    svg.appendChild(label);
  }

  const linePath = points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(2)},${(top + plotHeight).toFixed(2)} L${points[0].x.toFixed(2)},${(top + plotHeight).toFixed(2)} Z`;
  svg.appendChild(make("path", { d: areaPath, fill: accent, opacity: 0.09 }));
  svg.appendChild(make("path", { d: linePath, fill: "none", stroke: accent, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));

  points.forEach((point, index) => {
    const row = rows[index];
    const color = row.grounded ? accent : brass;
    const marker = row.grounded
      ? make("circle", { cx: point.x, cy: point.y, r: 4, fill: color, stroke: cssVar("--surface") || "#FBF9F4", "stroke-width": 2 })
      : make("rect", { x: point.x - 3.5, y: point.y - 3.5, width: 7, height: 7, transform: `rotate(45 ${point.x} ${point.y})`, fill: color, stroke: cssVar("--surface") || "#FBF9F4", "stroke-width": 1.5 });
    const when = row.created_at ? new Date(row.created_at).toLocaleString() : `Query ${index + 1}`;
    const pointTitle = make("title");
    pointTitle.textContent = `${when} · $${point.cost.toFixed(6)} · ${row.grounded ? "Verified" : "Needs review"}`;
    marker.appendChild(pointTitle);
    svg.appendChild(marker);
  });

  const first = make("text", { x: left, y: height - 9, fill: muted, "font-size": 10, class: "chart-axis-label" });
  first.textContent = "Oldest";
  const last = make("text", { x: width - right, y: height - 9, fill: muted, "font-size": 10, "text-anchor": "end", class: "chart-axis-label" });
  last.textContent = "Latest";
  svg.append(first, last);
  host.appendChild(svg);
}

if ("ResizeObserver" in window) {
  const trendChart = document.getElementById("trend-chart");
  let observedWidth = 0;
  new ResizeObserver(entries => {
    const width = Math.round(entries[0]?.contentRect.width || 0);
    if (width > 0 && width !== observedWidth && trendCache.length) {
      observedWidth = width;
      renderTrendChart(trendCache);
    }
  }).observe(trendChart);
}

/* ── Evidence Orbit: small, native WebGL scene with a safe CSS fallback ── */
function createEvidenceScene() {
  const canvas = document.getElementById("evidence-world");
  const stage = document.getElementById("scene-stage");
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, depth: true, powerPreference: "low-power" });
  if (!gl) {
    stage.classList.add("scene-fallback");
    return null;
  }

  const vertexSource = `
    attribute vec3 aPosition;
    attribute vec3 aNormal;
    uniform mat4 uProjection;
    uniform mat4 uView;
    uniform mat4 uModel;
    varying vec3 vNormal;
    varying vec3 vPosition;
    void main() {
      vec4 viewPosition = uView * uModel * vec4(aPosition, 1.0);
      vPosition = viewPosition.xyz;
      vNormal = normalize(mat3(uView * uModel) * aNormal);
      gl_Position = uProjection * viewPosition;
    }
  `;
  const fragmentSource = `
    precision mediump float;
    varying vec3 vNormal;
    varying vec3 vPosition;
    uniform vec3 uColor;
    uniform float uGlow;
    uniform float uGrid;
    uniform float uOpacity;
    void main() {
      vec3 n = normalize(vNormal);
      vec3 lightDir = normalize(vec3(-0.55, 0.82, 0.92));
      vec3 viewDir = normalize(-vPosition);
      float diffuse = max(dot(n, lightDir), 0.0);
      float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 2.15);
      float specular = pow(max(dot(reflect(-lightDir, n), viewDir), 0.0), 34.0);
      float longitude = abs(sin(atan(n.z, n.x) * 9.0));
      float latitude = abs(sin(acos(clamp(n.y, -1.0, 1.0)) * 13.0));
      float gridLine = 1.0 - smoothstep(0.012, 0.06, min(longitude, latitude));
      vec3 ink = uColor * (0.20 + diffuse * 0.72);
      ink += uColor * fresnel * 0.78;
      ink += vec3(0.72, 0.93, 1.0) * specular * 0.65;
      ink += uColor * gridLine * uGrid * 0.42;
      gl_FragColor = vec4(ink * uGlow, uOpacity);
    }
  `;

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      throw new Error("WebGL shader compilation failed.");
    }
    return shader;
  }

  let program;
  try {
    const vertexShader = compileShader(gl.VERTEX_SHADER, vertexSource);
    const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    program = gl.createProgram();
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("WebGL program link failed.");
  } catch (_) {
    stage.classList.add("scene-fallback");
    return null;
  }

  function sphereGeometry(latitudeBands = 24, longitudeBands = 36) {
    const positions = [];
    const normals = [];
    const indices = [];
    for (let lat = 0; lat <= latitudeBands; lat += 1) {
      const theta = lat * Math.PI / latitudeBands;
      const sinTheta = Math.sin(theta);
      const cosTheta = Math.cos(theta);
      for (let lon = 0; lon <= longitudeBands; lon += 1) {
        const phi = lon * 2 * Math.PI / longitudeBands;
        const x = Math.cos(phi) * sinTheta;
        const y = cosTheta;
        const z = Math.sin(phi) * sinTheta;
        positions.push(x, y, z);
        normals.push(x, y, z);
      }
    }
    for (let lat = 0; lat < latitudeBands; lat += 1) {
      for (let lon = 0; lon < longitudeBands; lon += 1) {
        const first = lat * (longitudeBands + 1) + lon;
        const second = first + longitudeBands + 1;
        indices.push(first, second, first + 1, second, second + 1, first + 1);
      }
    }
    return { positions, normals, indices };
  }

  function torusGeometry(majorSegments = 56, minorSegments = 10) {
    const positions = [];
    const normals = [];
    const indices = [];
    const radius = 0.92;
    const tube = 0.012;
    for (let major = 0; major <= majorSegments; major += 1) {
      const u = major * 2 * Math.PI / majorSegments;
      for (let minor = 0; minor <= minorSegments; minor += 1) {
        const v = minor * 2 * Math.PI / minorSegments;
        const nx = Math.cos(u) * Math.cos(v);
        const ny = Math.sin(u) * Math.cos(v);
        const nz = Math.sin(v);
        positions.push((radius + tube * Math.cos(v)) * Math.cos(u), (radius + tube * Math.cos(v)) * Math.sin(u), tube * Math.sin(v));
        normals.push(nx, ny, nz);
      }
    }
    for (let major = 0; major < majorSegments; major += 1) {
      for (let minor = 0; minor < minorSegments; minor += 1) {
        const a = major * (minorSegments + 1) + minor;
        const b = a + minorSegments + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    return { positions, normals, indices };
  }

  function uploadGeometry(geometry) {
    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(geometry.positions), gl.STATIC_DRAW);
    const normalBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(geometry.normals), gl.STATIC_DRAW);
    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(geometry.indices), gl.STATIC_DRAW);
    return { positionBuffer, normalBuffer, indexBuffer, indexCount: geometry.indices.length };
  }

  function identity() {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }
  function multiply(a, b) {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col += 1) {
      for (let row = 0; row < 4; row += 1) {
        out[col * 4 + row] = a[row] * b[col * 4] + a[4 + row] * b[col * 4 + 1] + a[8 + row] * b[col * 4 + 2] + a[12 + row] * b[col * 4 + 3];
      }
    }
    return out;
  }
  function translation(x, y, z) {
    const out = identity();
    out[12] = x; out[13] = y; out[14] = z;
    return out;
  }
  function scaling(x, y = x, z = x) {
    const out = identity();
    out[0] = x; out[5] = y; out[10] = z;
    return out;
  }
  function rotationX(angle) {
    const out = identity(); const c = Math.cos(angle); const s = Math.sin(angle);
    out[5] = c; out[6] = s; out[9] = -s; out[10] = c;
    return out;
  }
  function rotationY(angle) {
    const out = identity(); const c = Math.cos(angle); const s = Math.sin(angle);
    out[0] = c; out[2] = -s; out[8] = s; out[10] = c;
    return out;
  }
  function rotationZ(angle) {
    const out = identity(); const c = Math.cos(angle); const s = Math.sin(angle);
    out[0] = c; out[1] = s; out[4] = -s; out[5] = c;
    return out;
  }
  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ]);
  }
  function transformPoint(matrix, point) {
    return [
      matrix[0] * point[0] + matrix[4] * point[1] + matrix[8] * point[2] + matrix[12],
      matrix[1] * point[0] + matrix[5] * point[1] + matrix[9] * point[2] + matrix[13],
      matrix[2] * point[0] + matrix[6] * point[1] + matrix[10] * point[2] + matrix[14],
    ];
  }
  function hexColor(value) {
    const hex = value.replace("#", "");
    return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  }

  const sphere = uploadGeometry(sphereGeometry());
  const torus = uploadGeometry(torusGeometry());
  const attributes = {
    position: gl.getAttribLocation(program, "aPosition"),
    normal: gl.getAttribLocation(program, "aNormal"),
  };
  const uniforms = {
    projection: gl.getUniformLocation(program, "uProjection"),
    view: gl.getUniformLocation(program, "uView"),
    model: gl.getUniformLocation(program, "uModel"),
    color: gl.getUniformLocation(program, "uColor"),
    glow: gl.getUniformLocation(program, "uGlow"),
    grid: gl.getUniformLocation(program, "uGrid"),
    opacity: gl.getUniformLocation(program, "uOpacity"),
  };
  const view = translation(0, 0, -3.15);
  const ringAngles = [
    multiply(rotationZ(0.1), rotationX(1.05)),
    multiply(rotationZ(0.38), rotationY(1.05)),
    multiply(rotationZ(-0.52), multiply(rotationY(0.7), rotationX(1.25))),
  ];
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const stateColors = {
    idle: ["#77F5D2", "#8A79FF", "#FFC16D"],
    working: ["#7CF4FF", "#8A79FF", "#7CF4FF"],
    verified: ["#78FFD7", "#5FE0C4", "#88C7FF"],
    "needs-review": ["#FFBD73", "#FF7997", "#B490FF"],
  };
  const state = { mode: "idle", route: "", sourceCount: 0, pointerX: 0, pointerY: 0, visible: true, frame: 0, lastFrame: 0, startTime: performance.now() };

  function resize() {
    const bounds = stage.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, window.innerWidth < 600 ? 1.15 : 1.35);
    const width = Math.max(1, Math.round(bounds.width * pixelRatio));
    const height = Math.max(1, Math.round(bounds.height * pixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      draw(performance.now());
    }
  }

  function drawMesh(mesh, model, color, glow = 1, grid = 0, opacity = 1) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.positionBuffer);
    gl.enableVertexAttribArray(attributes.position);
    gl.vertexAttribPointer(attributes.position, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normalBuffer);
    gl.enableVertexAttribArray(attributes.normal);
    gl.vertexAttribPointer(attributes.normal, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
    gl.uniformMatrix4fv(uniforms.model, false, model);
    gl.uniform3fv(uniforms.color, hexColor(color));
    gl.uniform1f(uniforms.glow, glow);
    gl.uniform1f(uniforms.grid, grid);
    gl.uniform1f(uniforms.opacity, opacity);
    gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
  }

  function draw(now) {
    if (!canvas.width || !canvas.height) return;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(uniforms.projection, false, perspective(Math.PI / 3.15, canvas.width / canvas.height, 0.1, 40));
    gl.uniformMatrix4fv(uniforms.view, false, view);

    const motion = reduceMotion.matches ? 0 : (now - state.startTime) / 1000;
    const base = multiply(rotationY(motion * 0.13 + state.pointerX * 0.22), rotationX(state.pointerY * 0.16));
    const colors = stateColors[state.mode] || stateColors.idle;
    const ringColors = state.route === "web_search" ? ["#FFC16D", colors[1], colors[0]] : colors;
    ringAngles.forEach((angle, index) => {
      drawMesh(torus, multiply(base, angle), ringColors[index], state.mode === "working" ? 1.45 : 1.05, 0, 0.82);
    });
    const sphereRotation = multiply(base, rotationY(motion * 0.23));
    drawMesh(sphere, multiply(sphereRotation, scaling(0.64)), state.mode === "working" ? "#537CFF" : "#4F68CC", 1.12, 1, 0.93);
    drawMesh(sphere, multiply(multiply(sphereRotation, translation(0, 0, 0.64)), scaling(0.12)), colors[0], 1.55, 0, 0.95);

    const displayCount = state.sourceCount > 0 ? Math.min(state.sourceCount, 8) : state.mode === "idle" ? 4 : 0;
    for (let index = 0; index < displayCount; index += 1) {
      const angle = motion * (state.mode === "working" ? 0.65 : 0.25) + index * Math.PI * 2 / displayCount;
      const orbitIndex = index % ringAngles.length;
      const local = [Math.cos(angle) * 0.92, Math.sin(angle) * 0.92, 0];
      const orbitPosition = transformPoint(multiply(base, ringAngles[orbitIndex]), local);
      const nodeSize = index === 0 ? 0.053 : 0.034;
      const nodeModel = multiply(translation(...orbitPosition), scaling(nodeSize));
      const nodeColor = state.mode === "needs-review" && index === 0 ? "#FF8199" : colors[index % colors.length];
      drawMesh(sphere, nodeModel, nodeColor, 1.65, 0, 0.98);
    }
  }

  function animate(now) {
    if (document.hidden || !state.visible) {
      state.frame = 0;
      return;
    }
    if (reduceMotion.matches) {
      draw(now);
      state.frame = 0;
      return;
    }
    if (now - state.lastFrame >= 1000 / 30) {
      draw(now);
      state.lastFrame = now;
    }
    state.frame = requestAnimationFrame(animate);
  }
  function start() {
    if (!state.frame && !reduceMotion.matches && !document.hidden && state.visible) state.frame = requestAnimationFrame(animate);
    else if (reduceMotion.matches) draw(performance.now());
  }

  stage.addEventListener("pointermove", event => {
    if (reduceMotion.matches) return;
    const bounds = stage.getBoundingClientRect();
    state.pointerX = Math.max(-1, Math.min(1, ((event.clientX - bounds.left) / bounds.width) * 2 - 1));
    state.pointerY = Math.max(-1, Math.min(1, ((event.clientY - bounds.top) / bounds.height) * 2 - 1));
  }, { passive: true });
  stage.addEventListener("pointerleave", () => { state.pointerX = 0; state.pointerY = 0; }, { passive: true });
  document.addEventListener("visibilitychange", start);
  reduceMotion.addEventListener?.("change", start);
  if ("ResizeObserver" in window) new ResizeObserver(resize).observe(stage);
  else window.addEventListener("resize", resize, { passive: true });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(entries => {
      state.visible = Boolean(entries[0]?.isIntersecting);
      if (state.visible) start(); else if (state.frame) cancelAnimationFrame(state.frame);
      if (!state.visible) state.frame = 0;
    }, { threshold: 0.05 }).observe(stage);
  }
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    if (state.frame) cancelAnimationFrame(state.frame);
    state.frame = 0;
    stage.classList.add("scene-fallback");
  });
  stage.classList.add("scene-live");
  resize();
  start();

  return {
    setState(next) {
      state.mode = next.state === "verified" ? "verified" : next.state === "needs-review" ? "needs-review" : next.state === "working" ? "working" : "idle";
      state.route = next.route || "";
      state.sourceCount = Math.max(0, Number(next.sourceCount) || 0);
      if (reduceMotion.matches) draw(performance.now());
    },
  };
}

evidenceScene = createEvidenceScene();
updateEvidenceScene("idle", DEMO_PREVIEW ? "preview" : "", 0);
initializeWorkspace();
