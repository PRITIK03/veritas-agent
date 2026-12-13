const API_BASE = "";
const FRONTEND_TIMEOUT_MS = 300000;
const scope = document.getElementById("scope");
const DEMO_PREVIEW = document.documentElement.hasAttribute("data-demo") || location.protocol === "file:" || new URLSearchParams(window.location.search).get("preview") === "1";
let currentController = null;
let lastRun = null;
let trendCache = []; // last /analytics/trend payload, feeds the analytics chart
let flowTimers = [];
let authRequired = false;
let evidenceScene = null;
let demoQueryCount = 12;
let demoSessionCount = 0;
const demoGroundedCount = 10;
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

document.querySelector(".brand").addEventListener("click", () => document.getElementById("tab-ask").click());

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
    window.scrollTo({top: 0, behavior: "instant"});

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
  if (DEMO_PREVIEW) throw new Error("Live services are disabled in this preview.");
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
  document.getElementById("auth-screen").append(document.getElementById("scene-stage"));
  document.getElementById("session-lock").classList.add("hidden");
  const error = document.getElementById("auth-error");
  error.textContent = message;
  error.classList.toggle("hidden", !message);
  document.getElementById("auth-key").focus();
}

function unlockWorkspace() {
  document.body.classList.remove("auth-locked");
  document.querySelector(".work").before(document.getElementById("scene-stage"));
  document.getElementById("auth-screen").classList.add("hidden");
  const workspace = document.getElementById("workspace");
  workspace.inert = false;
  workspace.removeAttribute("aria-hidden");
  document.getElementById("session-lock").classList.toggle("hidden", !authRequired);
  if (!DEMO_PREVIEW && authRequired) document.getElementById("query-input").focus({ preventScroll: true });
}

const authForm = document.getElementById("auth-form");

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
    document.getElementById("intro-text").textContent = "Try a sample question to explore how Veritas traces answers back to their sources.";
    document.querySelector(".privacy-note span").textContent = "This demo keeps your questions in memory until you reload the page.";
    document.getElementById("how-body").textContent = "In the full workspace, Veritas checks each answer against retrieved passages and retries once if needed. This preview uses fictional examples. It does not contact a model, search provider or document index.";
    loadKnowledgeStatus();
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
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitQuery(); }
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
  scope.disabled = on;
  const submit = document.getElementById("submit-btn");
  submit.disabled = on;
  submit.firstChild.textContent = on ? "Searching…" : "Ask ";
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
  const count = Number(sourceCount) || 0;
  const verdict = DEMO_PREVIEW ? "Sample" : state === "verified" ? "Grounded" : "Needs review";
  document.getElementById("scene-state").textContent = state === "idle" ? "Drag to rotate"
    : state === "working" ? (DEMO_PREVIEW ? "Loading sample…" : "Searching…")
    : route === "error" ? "Search interrupted" : `${verdict} · ${count} source${count === 1 ? "" : "s"}`;
  evidenceScene?.setState({ state, route, sourceCount: count });
}

function startStatusTheatre() {
  setStatusLine(scope.value === "auto" ? "Choosing a source…" : "Searching the selected source…");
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
  hideAnswer();
  setLoading(true);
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
        body: JSON.stringify({ query, scope: scope.value }),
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
    if (document.getElementById("panel-ask").classList.contains("active")) {
      document.getElementById("answer-panel").scrollIntoView({ block: "start" });
    }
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
  document.getElementById("query-error").textContent = message;
  document.getElementById("query-error").classList.remove("hidden");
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
  const route = scope.value === "auto" ? (/web|online|public|internet/i.test(query) ? "web_search" : "rag") : scope.value;
  const examples = [
    [/remote|core hours/i, "In this sample handbook, remote teams share four hours of overlap, from 11 am to 3 pm in the team’s time zone. The rest of the workday is flexible.", "Team handbook", "Working hours"],
    [/expense|reimburse/i, "The example policy gives you 30 days from the purchase date to file a claim. Attach an itemized receipt and select your project before submitting.", "Expense policy", "Receipt checklist"],
    [/storage|paid plan/i, "The sample Plus plan includes 100 GB per workspace. The Pro plan includes 1 TB. Both plans share storage across all members.", "Plan comparison", "Storage limits"],
  ];
  const sample = examples.find(([pattern]) => pattern.test(query));
  const sourceType = route === "web_search" ? "Sample web page" : "Sample document";
  return {
    previewOnly: true,
    answer: sample?.[1] || "This preview has examples about remote work, expenses and storage. Choose one of those questions to see its sample answer and sources.",
    route,
    grounded: false,
    failure_reason: "Illustrative data only. No live search or verification was run.",
    sources: sample ? sample.slice(2).map(title => ({ title: sourceType + " · " + title })) : [],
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
  const retry = document.getElementById("retry-status");
  if (DEMO_PREVIEW) {
    label.textContent = "Preview with sample sources only";
    indicator.classList.add("is-preview");
    return;
  }
  retry.disabled = true;
  retry.textContent = "Checking…";
  try {
    const status = await requestJSON("/api/status", { cache: "no-store", signal: AbortSignal.timeout(10000) });
    const docs = Number(status.document_count) || 0;
    label.textContent = status.index_ready
      ? `${docs} ${docs === 1 ? "document" : "documents"} indexed · ${Number(status.chunk_count) || 0} passages ready`
      : "Knowledge base unavailable. Select Web to search online.";
    indicator.classList.toggle("is-warning", !status.index_ready);
  } catch {
    label.textContent = "Couldn’t check the knowledge base. Try again.";
    indicator.classList.add("is-warning");
  } finally {
    retry.classList.toggle("hidden", !indicator.classList.contains("is-warning"));
    retry.disabled = false;
    retry.textContent = "Retry";
  }
}

document.getElementById("retry-status").addEventListener("click", loadKnowledgeStatus);
scope.addEventListener("change", () => evidenceScene?.setScope(scope.value));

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
  const source = route === "web_search" ? "Web search" : "Documents";
  specialist.dataset.label = source;
  document.querySelector('[data-node="router"]').dataset.label = scope.value === "auto" ? "Auto" : "Your choice";
  document.getElementById("flow-title").textContent = data.previewOnly ? "Sample search" : "Search details";

  document.getElementById("flow-route").textContent = `Source: ${source}`;
  document.getElementById("flow-retry").textContent = `Retries: ${retryCount}`;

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
    activateNode("answer", 3, 3);
  }
  scheduleFlow(() => {
    flowPanel.querySelectorAll(".flow-node.active").forEach(node => {
      node.classList.remove("active");
      node.classList.add("done");
    });
    if (!data.grounded) {
      for (const name of ["grounding", "answer"]) {
        const node = flowPanel.querySelector(`[data-node="${name}"]`);
        node.classList.remove("done");
        node.classList.add("failed");
      }
    }
    stopStatusTheatre();
  }, (hasRetry ? 7 : 4) * delay);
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

  document.getElementById("route-label").textContent = d.route === "web_search" ? "Web" : "Documents";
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
    const old = [...btn.childNodes];
    btn.textContent = "Copied!";
    setTimeout(() => btn.replaceChildren(...old), 1500);
  } catch (e) {
    showToast("Could not copy. Select the text to copy it manually.", "warning");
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
    route.textContent = entry.route === "web_search" ? "Web" : "Documents";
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
    animateValue("a-total-cost", data.total_estimated_cost_usd ?? 0, 0, 800, v => "$" + v.toFixed(5));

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
  const accent = cssVar("--ok") || "#1F6B4A";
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


initializeWorkspace();
try {
  evidenceScene = createEvidenceScene();
} catch {
  document.getElementById("scene-stage").classList.add("unavailable");
}
