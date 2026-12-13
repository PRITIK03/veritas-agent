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
// Seed the preview from one chronological series, shared by History and Analytics.
const demoQuestions = [
  "Can a project owner transfer a workspace?",
  "Which browsers support passkeys?",
  "When did the travel allowance change?",
  "How do I request a replacement laptop?",
  "What are the core hours for remote work?",
  "Where can I find public holiday calendars?",
  "Which plans include priority support?",
  "How do I export a calendar?",
  "When do I need to submit expenses?",
  "What is the difference between UTC and GMT?",
  "How much storage is included in paid plans?",
  "What belongs in an incident handoff?",
];
const DEMO_TREND = demoQuestions.map((query, i) => ({
  query,
  route: [1,2,5,7,9].includes(i) ? "web_search" : "rag",
  created_at: new Date(Date.now() - ((demoQuestions.length-1-i)*3 + 1)*3600000).toISOString(),
  latency_ms: [822,1402,1115,1248,957,1630,921,1500,902,1670,850,824][i],
  estimated_cost_usd: [20,30,40,25,35,30,45,25,35,20,25,30][i]/100000,
  grounded: i !== 2 && i !== 6,
  failure_reason: i === 2 || i === 6 ? "In this example the sources did not confirm the answer." : null,
}));
const DEMO_HISTORY = [...DEMO_TREND].reverse();
let demoQueryCount = DEMO_TREND.length;
let demoSessionCount = 0;
const demoGroundedCount = DEMO_TREND.filter(entry => entry.grounded).length;
let demoTotalCost = DEMO_TREND.reduce((sum,entry) => sum+entry.estimated_cost_usd,0);
let demoTotalLatency = DEMO_TREND.reduce((sum,entry) => sum+entry.latency_ms,0);
const demoRouteCounts = {rag:0,web_search:0};
DEMO_TREND.forEach(entry => demoRouteCounts[entry.route]++);

const stage = document.getElementById("scene-stage");
const gallery = document.getElementById("gallery");

function positionArt() {
  const tab = document.querySelector(".tab.active").dataset.tab;
  const locked = document.body.classList.contains("auth-locked");
  if (locked && gallery.open) gallery.close();
  document.documentElement.dataset.page = locked ? "ask" : tab;
  if (locked) document.getElementById("auth-screen").append(stage);
  else if (tab === "ask") document.querySelector(".work").before(stage);
  else document.querySelector(`#panel-${tab} .page-heading`).append(stage);
  evidenceScene?.setPage(locked ? "ask" : tab);
}

document.getElementById("expand-art").addEventListener("click", () => {
  gallery.append(stage);
  gallery.showModal();
  evidenceScene?.setPage("ask");
});
document.getElementById("close-art").onclick = () => gallery.close();
gallery.onclose = () => {
  positionArt();
  document.getElementById("expand-art").focus({preventScroll:true});
};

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
    positionArt();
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
  positionArt();
  document.getElementById("session-lock").classList.add("hidden");
  const error = document.getElementById("auth-error");
  error.textContent = message;
  error.classList.toggle("hidden", !message);
  document.getElementById("auth-key").focus();
}

function unlockWorkspace() {
  document.body.classList.remove("auth-locked");
  positionArt();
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
  document.querySelectorAll(".reuse").forEach(button => button.disabled = on);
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
  if (query.length > input.maxLength) {
    queryError.textContent = `Shorten this question to ${input.maxLength} characters.`;
    queryError.classList.remove("hidden");
    input.focus();
    return;
  }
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
    if (DEMO_PREVIEW && document.getElementById("tab-history").classList.contains("active")) loadHistory();
    if (DEMO_PREVIEW && document.getElementById("tab-analytics").classList.contains("active")) loadAnalytics();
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
    [/transfer a workspace/i, "In the sample workspace, an owner can transfer ownership to an existing administrator. The new owner must accept the invitation.", "Workspace roles", "Ownership transfers"],
    [/support passkeys/i, "The sample sign-in guide lists Chrome, Edge, Firefox and Safari. Availability also depends on the device and operating system.", "Sign-in guide", "Device compatibility"],
    [/travel allowance/i, "The sample travel policy lists the allowance but leaves out its effective date. The change date cannot be confirmed from this source.", "Travel policy"],
    [/replacement laptop/i, "In this sample handbook, open an equipment request, include the asset number and describe the problem. IT will arrange the exchange.", "Equipment requests", "Device returns"],
    [/holiday calendars/i, "In the sample directory, choose your region under Time off and open Public holidays. You can subscribe to the calendar from there.", "Time off directory", "Regional calendars"],
    [/priority support/i, "The sample pricing page mentions priority support without specifying which plans qualify. Check with the account team before relying on it.", "Plan comparison"],
    [/export a calendar/i, "In the sample calendar app, open Settings, choose a calendar and select Export to download an .ics file.", "Calendar guide", "Export options"],
    [/UTC and GMT/i, "UTC is a time standard. GMT is a time zone with a UTC offset of zero. Their clocks show the same time.", "Time zone glossary"],
    [/incident handoff/i, "The sample checklist calls for a short impact summary, the current owner, recent actions and the next update time. Include a link to the incident log.", "Incident checklist", "Shift handoff guide"],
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
  document.getElementById("history-summary").textContent = "Revisit a question or refine it in Ask.";
  const empty = document.getElementById("history-empty");
  const body = document.getElementById("history-body");
  loading.classList.remove("hidden");
  empty.classList.add("hidden");
  body.classList.add("hidden");

  if (DEMO_PREVIEW) {
    loading.classList.add("hidden");
    body.classList.remove("hidden");
    recent = DEMO_HISTORY;
    filterHistory();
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
    recent = data;
    filterHistory();
  } catch (err) {
    loading.classList.add("hidden");
    empty.classList.remove("hidden");
    empty.querySelector(".empty-msg").textContent = err.message || "Failed to load history.";
    showToast(err.message || "Failed to load history.", "warning");
  }
}

let recent = [];
let verdict = "all";
const search = document.getElementById("history-search");
const verdictButtons = document.querySelectorAll("[data-verdict]");

function filterHistory() {
  const term = search.value.trim().toLocaleLowerCase();
  const matches = recent.filter(entry =>
    (verdict === "all" || entry.grounded === (verdict === "grounded")) &&
    (entry.query || "").toLocaleLowerCase().includes(term)
  );
  verdictButtons.forEach(button => button.setAttribute("aria-pressed",String(button.dataset.verdict === verdict)));
  document.getElementById("no-match").classList.toggle("hidden",matches.length !== 0);
  document.getElementById("history-summary").textContent = matches.length === recent.length
    ? `${recent.length} recent ${recent.length === 1 ? "question" : "questions"} · Select one to see details.`
    : `${matches.length} of ${recent.length} recent questions`;
  renderHistory(matches);
}
search.addEventListener("input", filterHistory);
verdictButtons.forEach(button => button.onclick = () => {
  verdict = button.dataset.verdict;
  evidenceScene?.pulse();
  filterHistory();
});
document.getElementById("clear-filter").onclick = () => {
  search.value = "";
  verdict = "all";
  filterHistory();
  search.focus();
};

function renderHistory(rows) {
  const container = document.getElementById("history-table");
  container.replaceChildren();
  function part(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  rows.forEach((entry, index) => {
    const row = part("article","history-row");
    row.style.setProperty("--row-delay", `${Math.min(index * 44, 260)}ms`);
    const main = part("button","history-main");
    main.type = "button";
    main.setAttribute("aria-expanded","false");
    main.setAttribute("aria-controls",`details-${index}`);
    const web = entry.route === "web_search";
    const route = part("span",web ? "history-route web" : "history-route docs",web ? "Web" : "Documents");
    const query = part("span","history-query",entry.query || "(empty question)");
    const badge = part("span",entry.grounded ? "badge grounded" : "badge unverified",entry.grounded ? "Grounded" : "Needs review");
    const date = new Date(entry.created_at);
    const dateOK = Number.isFinite(date.getTime());
    const time = part("time","history-time",dateOK ? date.toLocaleDateString(undefined,{month:"short",day:"numeric"}) : "—");
    if (dateOK) time.dateTime = date.toISOString();
    const icon = part("span","history-toggle");
    icon.setAttribute("aria-hidden","true");
    main.append(query,route,badge,time,icon);

    const detail = part("div","history-detail");
    detail.id = `details-${index}`;
    detail.hidden = true;
    const when = dateOK ? date.toLocaleString() : "Date unavailable";
    const cost = (Number(entry.estimated_cost_usd) || 0).toFixed(6);
    const latency = Number(entry.latency_ms) || 0;
    detail.append(part("p","history-info",`${when} · ${latency} ms · Estimated cost $${cost}`));
    if (entry.failure_reason) detail.append(part("p","fail-reason",entry.failure_reason));
    const reuse = part("button","reuse","Open in Ask");
    reuse.type = "button";
    reuse.disabled = Boolean(currentController);
    reuse.onclick = () => {
      if (currentController) return;
      document.getElementById("tab-ask").click();
      hideAnswer();
      const input = document.getElementById("query-input");
      input.value = entry.query;
      scope.value = web ? "web_search" : "rag";
      evidenceScene?.setScope(scope.value);
      input.dispatchEvent(new Event("input"));
      input.focus();
    };
    detail.append(reuse);
    main.onclick = () => {
      detail.hidden = !detail.hidden;
      main.setAttribute("aria-expanded",String(!detail.hidden));
      evidenceScene?.pulse();
    };
    row.append(main,detail);
    container.append(row);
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
    selectedPoint = null;
    trendCache = Array.isArray(data) ? data : [];
    renderTrendChart(trendCache);
  } catch (err) {
    trendCache = [];
    renderTrendChart([]);
    console.error("Failed to load analytics trend:", err.message);
  }
}

let range = 30;
let selectedPoint = null;
let selectPoint;
const previous = document.getElementById("prev-point");
const next = document.getElementById("next-point");
const detail = document.getElementById("point-detail");
previous.onclick = () => selectPoint?.(selectedPoint-1);
next.onclick = () => selectPoint?.(selectedPoint+1);
document.querySelectorAll("[data-range]").forEach(button => {
  button.onclick = () => {
    range = Number(button.dataset.range);
    document.querySelectorAll("[data-range]").forEach(item => item.setAttribute("aria-pressed",String(button === item)));
    selectedPoint = null;
    renderTrendChart(trendCache);
    evidenceScene?.pulse();
  };
});

function renderTrendChart(data) {
  const host = document.getElementById("trend-chart");
  host.replaceChildren();
  const rows = data.slice(-range);
  previous.disabled = next.disabled = true;
  selectPoint = null;
  detail.textContent = "";
  if (!rows.length) {
    host.textContent = "No trend data available.";
    return;
  }
  const node = (name, attrs = {}) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg",name);
    Object.entries(attrs).forEach(([key,value]) => el.setAttribute(key,String(value)));
    return el;
  };
  const width = Math.max(290,host.clientWidth);
  const height = width < 450 ? 215 : 268;
  const left = 82, right = 14, top = 18, base = height-32;
  const svg = node("svg",{viewBox:`0 0 ${width} ${height}`,role:"img","aria-label":`Estimated cost of ${rows.length} recent questions. Circles are grounded, diamonds need review. Use the buttons below to inspect each question.`});
  const defs = node("defs");
  const gradient = node("linearGradient",{id:"area",x2:"0%",y2:"100%"});
  gradient.append(node("stop",{offset:"0%","stop-color":"var(--accent)","stop-opacity":.38}),node("stop",{offset:"100%","stop-color":"var(--accent)","stop-opacity":.015}));
  defs.append(gradient);
  svg.append(defs);
  const costs = rows.map(row => Math.max(0,Number(row.estimated_cost_usd)||0));
  const peak = Math.max(...costs,0.000003);
  const points = costs.map((cost,i) => ({
    x:left+(width-left-right)*(rows.length === 1 ? .5 : i/(rows.length-1)),
    y:base-(base-top)*cost/peak
  }));
  function label(text,x,y,anchor) {
    const el = node("text",{x,y,"text-anchor":anchor,fill:"var(--text-muted)","font-size":12});
    el.textContent = text;
    svg.append(el);
  }
  for(let i=0;i<=3;i++) {
    const y = top+(base-top)*i/3;
    svg.append(node("line",{x1:left,x2:width-right,y1:y,y2:y,stroke:"var(--border)","stroke-dasharray":"3 4"}));
    label("$"+(peak*(1-i/3)).toFixed(peak<.0001 ? 6 : 5),left-10,y+4,"end");
  }
  label("Oldest",left,height-6,"start");
  label("Latest",width-right,height-6,"end");
  const path = points.map(({x,y},i) => `${i?"L":"M"}${x} ${y}`).join(" ");
  svg.append(node("path",{d:`${path} L${points.at(-1).x} ${base} L${points[0].x} ${base} Z`,fill:"url(#area)"}),
    node("path",{d:path,stroke:"var(--accent)","stroke-width":2.5,fill:"none","stroke-linejoin":"round"}));
  const guide = node("line",{y1:top,y2:base,stroke:"var(--text-secondary)","stroke-dasharray":"4 4"});
  const ring = node("circle",{r:10,fill:"var(--surface)",stroke:"var(--text-secondary)"});
  svg.append(guide,ring);
  points.forEach(({x,y},i) => {
    svg.append(rows[i].grounded ? node("circle",{cx:x,cy:y,r:4,fill:"var(--accent)"}) :
      node("rect",{x:x-4,y:y-4,width:8,height:8,fill:"var(--brass)",transform:`rotate(45 ${x} ${y})`}));
  });
  selectPoint = index => {
    selectedPoint = Math.max(0,Math.min(index,rows.length-1));
    const row = rows[selectedPoint];
    const point = points[selectedPoint];
    guide.setAttribute("x1",point.x);
    guide.setAttribute("x2",point.x);
    ring.setAttribute("cx",point.x);
    ring.setAttribute("cy",point.y);
    const when = new Date(row.created_at).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
    detail.textContent = `${when} · $${costs[selectedPoint].toFixed(6)} · ${row.grounded ? "Grounded" : "Needs review"}`;
    previous.disabled = selectedPoint === 0;
    next.disabled = selectedPoint === rows.length-1;
  };
  const inspect = event => {
    const rect = svg.getBoundingClientRect();
    const ratio = ((event.clientX-rect.left)*width/rect.width-left)/(width-right-left);
    const index = Math.round(ratio*(rows.length-1));
    if (index !== selectedPoint) selectPoint(index);
  };
  svg.onpointermove = inspect;
  svg.onpointerdown = inspect;
  host.append(svg);
  selectPoint(selectedPoint ?? rows.length-1);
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
  positionArt();
} catch {
  document.getElementById("scene-stage").classList.add("unavailable");
}
