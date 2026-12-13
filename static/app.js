const API_BASE = "";
const FRONTEND_TIMEOUT_MS = 300000;
let currentController = null;
let lastRun = null;
let trendCache = []; // last /analytics/trend payload, feeds the micro-charts
let flowTimers = [];
let authRequired = false;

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
  document.getElementById("panel-ask").focus({ preventScroll: true });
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
  try {
    const config = await requestJSON("/api/config");
    authRequired = Boolean(config.auth_required);
    const input = document.getElementById("query-input");
    input.maxLength = Number(config.max_query_length) || 2000;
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

initializeWorkspace();

/* ── Theme toggle ── */
function initTheme() {
  try {
    if (localStorage.getItem("veritas-theme") === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    }
  } catch (_) { /* Private browsing can disable storage; the default theme still works. */ }
}

document.getElementById("theme-toggle").addEventListener("click", () => {
  const html = document.documentElement;
  const isDark = html.getAttribute("data-theme") === "dark";
  if (isDark) {
    html.removeAttribute("data-theme");
    try { localStorage.setItem("veritas-theme", "light"); } catch (_) { /* Theme remains active for this page. */ }
  } else {
    html.setAttribute("data-theme", "dark");
    try { localStorage.setItem("veritas-theme", "dark"); } catch (_) { /* Theme remains active for this page. */ }
  }
  renderTrendChart(trendCache);
  renderMicroCharts(trendCache);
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

function startStatusTheatre() {
  setStatusLine("Waking the agent…");
}

function stopStatusTheatre() {
  setStatusLine("");
}

async function submitQuery() {
  const input = document.getElementById("query-input");
  const query = input.value.trim();
  if (!query || currentController) return;
  // Cancel the previous browser request. Keep each controller local so its
  // timeout/finally handlers cannot abort or reset a newer submission.
  if (currentController) currentController.abort();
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
    const data = await requestJSON("/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      signal: controller.signal,
    });
    lastRun = { query, ...data };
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
}

/* ── Example query chips ── */
document.querySelectorAll(".example-chip").forEach(chip => {
  chip.addEventListener("click", () => {
    document.getElementById("query-input").value = chip.dataset.query;
    submitQuery();
  });
});

/* ── How this works toggle ── */
document.getElementById("how-toggle").addEventListener("click", () => {
  const body = document.getElementById("how-body");
  const toggle = document.getElementById("how-toggle");
  const open = body.classList.toggle("hidden");
  toggle.querySelector(".how-chevron").textContent = open ? "⌄" : "⌃";
  toggle.setAttribute("aria-expanded", String(!open));
});

async function loadKnowledgeStatus() {
  const indicator = document.getElementById("kb-indicator");
  const label = document.getElementById("kb-status-text");
  const dot = indicator.querySelector(".kb-dot");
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
        const prev = document.querySelector(`.flow-node[data-node="${prevName}"]`);
        if (prev) { prev.classList.remove("active"); prev.classList.add("done"); }
        setStatusFor(prevName, "done");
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
  if (d.grounded) {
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
    const data = await requestJSON("/analytics");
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
    const gauge = document.getElementById("a-rate-gauge");
    if (gauge) {
      const CIRC = 2 * Math.PI * 52; // matches r=52 in the SVG
      gauge.style.strokeDashoffset = String(CIRC * (1 - Math.min(rate, 100) / 100));
    }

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
    const data = await requestJSON("/analytics/trend");
    trendCache = Array.isArray(data) ? data : [];
    renderTrendChart(trendCache);
    renderMicroCharts(trendCache);
  } catch (err) {
    trendCache = [];
    renderTrendChart([]);
    console.error("Failed to load analytics trend:", err.message);
  }
}

function renderMicroCharts(data) {
  const rows = gatherTrendData();
  renderCostSparks(rows);
  renderGroundingStrip(rows);
}

/* ── Micro-charts: pure-SVG sparks under the metric cards ── */
function gatherTrendData() {
  // The endpoint returns chronological order. Dedupe by timestamp and retain
  // the most recent 30 rows for the compact per-run strips.
  const seen = new Set();
  const rows = (trendCache || []).filter(d => {
    const key = d.created_at ?? JSON.stringify(d);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return rows.slice(-30);
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function renderCostSparks(data) {
  const costSpark = document.getElementById("spark-cost");
  const cumulativeSpark = document.getElementById("spark-cum");
  if (!data.length) {
    costSpark.replaceChildren();
    cumulativeSpark.replaceChildren();
    return;
  }
  const costs = data.map(d => Number(d.estimated_cost_usd) || 0);
  const max = Math.max(...costs, 1e-9);
  const W = 120, H = 30, n = Math.max(costs.length, 2);

  const pts = costs.map((c, i) => `${(i / (n - 1)) * W},${H - 3 - (c / max) * (H - 8)}`);
  const line = pts.join(" ");
  const area = `0,${H} ${line} ${W},${H}`;
  const accent = cssVar("--accent") || "#1F6B4A";

  const svg = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <polygon points="${area}" fill="${accent}" opacity="0.10"/>
      <polyline points="${line}" fill="none" stroke="${accent}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${W}" cy="${H - 3 - (costs[costs.length - 1] / max) * (H - 8)}" r="2.4" fill="${accent}"/>
    </svg>`;
  costSpark.innerHTML = svg;

  let run = 0;
  const cum = costs.map(c => (run += c));
  const cMax = Math.max(...cum, 1e-9);
  const cPts = cum.map((c, i) => `${(i / (n - 1)) * W},${H - 3 - (c / cMax) * (H - 8)}`);
  const cyan = cssVar("--river") || "#35607A";
  const cSvg = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <polygon points="0,${H} ${cPts.join(" ")} ${W},${H}" fill="${cyan}" opacity="0.10"/>
      <polyline points="${cPts.join(" ")}" fill="none" stroke="${cyan}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
    </svg>`;
  cumulativeSpark.innerHTML = cSvg;
}

function renderGroundingStrip(data) {
  const strip = document.getElementById("a-ground-strip");
  if (!strip) return;
  strip.setAttribute("role", "img");
  strip.setAttribute("aria-label", "Grounding outcome of the last runs, oldest to newest");
  if (!data.length) {
    strip.replaceChildren();
    return;
  }
  strip.innerHTML = data.map(d =>
    `<span class="spark-dot${d.grounded ? "" : " miss"}" title="$${Number(d.estimated_cost_usd).toFixed(6)} · ${d.grounded ? "Grounded" : "Not grounded"}"></span>`
  ).join("");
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
  const width = 720, height = 236, left = 56, right = 16, top = 14, bottom = 34;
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
