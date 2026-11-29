// Keep API, WebSocket, and dashboard on the same host and port. This lets
// SAFARI run on a non-default port (for example 8010) without stale requests.
const API_URL = window.location.origin;
const WS_URL = `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}`;

const simulateBtn = document.getElementById("simulateBtn");
const streamBtn = document.getElementById("streamBtn");
const buttonText = document.getElementById("buttonText");
const buttonLoader = document.getElementById("buttonLoader");
const modelName = document.getElementById("modelName");
const probability = document.getElementById("probability");
const probabilityHint = document.getElementById("probabilityHint");
const probabilityBar = document.getElementById("probabilityBar");
const prediction = document.getElementById("prediction");
const riskLevel = document.getElementById("riskLevel");
const riskDescription = document.getElementById("riskDescription");
const eventBadge = document.getElementById("eventBadge");
const featureMatchBadge = document.getElementById("featureMatchBadge");
const modelMatchDetail = document.getElementById("modelMatchDetail");
const thresholdNote = document.getElementById("thresholdNote");
const riskCard = document.getElementById("riskCard");
const eventTable = document.getElementById("eventTable");
const eventCount = document.getElementById("eventCount");
const streamMetrics = document.getElementById("streamMetrics");
const explanationStatus = document.getElementById("explanationStatus");
const explanationContent = document.getElementById("explanationContent");

const liveApiStatus = document.getElementById("liveApiStatus");
const liveModelRoutes = document.getElementById("liveModelRoutes");
const liveStreamTransport = document.getElementById("liveStreamTransport");
const headerStatusText = document.getElementById("headerStatusText");

let eventNumber = 0;
let streamRunning = false;
let streamSocket;
const seenEventIds = new Set();

function detectionsFor(data) {
    if (data.detections) return data.detections;
    if (!data.model) return [];
    return [{
        detector: data.model,
        status: "success",
        probability: data.probability,
        predicted_class: data.prediction,
        risk_level: data.risk_level,
        model_version: data.model_version || "one-off simulation"
    }];
}

function receiveStreamEvent(data) {
    const eventId = data.event?.event_id;
    if (eventId && seenEventIds.has(eventId)) return;
    if (eventId) seenEventIds.add(eventId);
    updateDashboard(data);
    addEventToTable(data);
}

async function syncStreamResults() {
    try {
        const response = await fetch(`${API_URL}/stream/results?limit=30`);
        if (!response.ok) return;
        const results = await response.json();
        results.slice().reverse().forEach(receiveStreamEvent);
    } catch (_) {
        // WebSocket updates are preferred; polling keeps streams visible if it is blocked.
    }
}

function connectStream() {
    streamSocket?.close();
    streamSocket = new WebSocket(`${WS_URL}/ws/events`);
    streamSocket.onmessage = ({ data }) => receiveStreamEvent(JSON.parse(data));
    streamSocket.onclose = () => {
        if (streamRunning) window.setTimeout(connectStream, 1500);
    };
}

function setStreamButtonState(running) {
    streamRunning = running;
    streamBtn.textContent = running ? "Stop Event Stream" : "Start Event Stream";
    streamBtn.classList.toggle("is-running", running);
    if (liveStreamTransport) {
        liveStreamTransport.textContent = running ? "Kafka · Live" : "Kafka";
        liveStreamTransport.classList.toggle("fl-green", running);
    }
}

streamBtn.addEventListener("click", async () => {
    streamBtn.disabled = true;
    try {
        if (!streamRunning) {
            const consumer = await fetch(`${API_URL}/stream/consumer/start`, { method: "POST" });
            if (!consumer.ok) throw new Error(`Consumer returned ${consumer.status}`);

            const producer = await fetch(
                `${API_URL}/stream/producer/start?events_per_second=1&detector=ALL`,
                { method: "POST" }
            );
            if (!producer.ok) throw new Error(`Producer returned ${producer.status}`);

            setStreamButtonState(true);
            connectStream();
            await syncStreamResults();
        } else {
            await fetch(`${API_URL}/stream/producer/stop`, { method: "POST" });
            setStreamButtonState(false);
            streamSocket?.close();
            // Refresh Overview so the newly completed Kafka stream session is immediately selectable
            window.SafariOverview?.loadOverviewAnalytics("latest");
        }
    } catch (error) {
        console.error(error);
        alert(`Could not change the event stream. ${error.message}`);
    } finally {
        streamBtn.disabled = false;
    }
});

simulateBtn.addEventListener("click", async () => {
    setLoading(true);
    try {
        const response = await fetch(`${API_URL}/simulate`);
        if (!response.ok) throw new Error(`API returned ${response.status}`);
        const data = await response.json();
        updateDashboard(data);
        addEventToTable(data);
    } catch (error) {
        console.error(error);
        alert("Could not connect to the SAFARI backend. Make sure FastAPI is running.");
    } finally {
        setLoading(false);
    }
});

async function refreshTelemetry() {
    try {
        const [modelsRes, statusRes] = await Promise.all([
            fetch(`${API_URL}/api/v1/stream/models`),
            fetch(`${API_URL}/stream/status`),
        ]);
        if (modelsRes.ok) {
            const mData = await modelsRes.json();
            const count = Object.keys(mData.models || {}).length;
            if (liveModelRoutes) {
                liveModelRoutes.textContent = String(count).padStart(2, "0");
            }
        }
        if (statusRes.ok) {
            const st = await statusRes.json();
            if (liveApiStatus) {
                liveApiStatus.textContent = "Online";
                liveApiStatus.className = "live-telemetry-value fl-green";
            }
            if (headerStatusText) {
                headerStatusText.textContent = st.producer_alive ? "Streaming live" : "System operational";
            }
            if (st.producer_alive && !streamRunning) {
                setStreamButtonState(true);
                connectStream();
            } else if (!st.producer_alive && liveStreamTransport) {
                liveStreamTransport.textContent = "Kafka";
                liveStreamTransport.classList.remove("fl-green");
            }
        }
    } catch (_) {
        if (liveApiStatus) {
            liveApiStatus.textContent = "Offline";
            liveApiStatus.className = "live-telemetry-value fl-red";
        }
        if (headerStatusText) {
            headerStatusText.textContent = "API Offline";
        }
    }
}

async function refreshStreamMetrics() {
    try {
        const response = await fetch(`${API_URL}/stream/metrics`);
        if (!response.ok) return;
        const metrics = await response.json();
        streamMetrics.textContent =
            `${metrics.events_per_minute}/min | ${metrics.detector_success} scored | ` +
            `${metrics.detector_failed} failed | ${metrics.detector_insufficient_features} insufficient | ` +
            `${metrics.dead_letter_count} dead letters`;
    } catch (_) {
        streamMetrics.textContent = "Waiting for stream metrics";
    }
}

function updateDashboard(data) {
    const detections = detectionsFor(data);
    const scored = detections.find((item) => item.status === "success");
    const primary = scored || detections.find((item) => item.status !== "skipped") || detections[0];
    const percentage = scored ? (Number(scored.probability) * 100).toFixed(2) : null;
    const risk = (scored?.risk_level || "neutral").toLowerCase();

    // 1. Risk Probability
    probability.textContent = percentage === null ? "—" : `${percentage}%`;
    probabilityBar.style.width = percentage === null ? "0%" : `${Math.min(100, Number(percentage))}%`;
    probabilityBar.style.background = "#e8eaed";
    if (probabilityHint) {
        if (!scored) {
            probabilityHint.textContent = "No model probability produced";
            probabilityHint.className = "metric-description";
        } else if (risk === "low") {
            probabilityHint.textContent = "Low probability";
            probabilityHint.className = "metric-description live-prob-low";
        } else if (risk === "medium") {
            probabilityHint.textContent = "Elevated probability";
            probabilityHint.className = "metric-description live-prob-medium";
        } else {
            probabilityHint.textContent = "Threshold exceeded";
            probabilityHint.className = "metric-description live-prob-high";
        }
    }

    // 2. Predicted Class
    if (scored) {
        const isAlert = scored.predicted_class === 1;
        prediction.textContent = isAlert ? "ALERT" : "NORMAL";
        if (thresholdNote) {
            const thText = scored.threshold != null ? ` · th=${Number(scored.threshold).toFixed(4)}` : "";
            thresholdNote.textContent = `Class ${scored.predicted_class}${thText}`;
        }
    } else {
        prediction.textContent = "—";
        if (thresholdNote) thresholdNote.textContent = "Class output against operating threshold";
    }

    // 3. Model Routed
    if (scored) {
        modelName.textContent = scored.detector;
        const fm = scored.feature_match;
        if (modelMatchDetail) {
            modelMatchDetail.textContent = fm
                ? `${fm.matched_count}/${fm.expected_count} features matched · ${scored.model_version}`
                : scored.model_version;
        }
    } else {
        modelName.textContent = data.event ? data.event.event_type : (data.model || "—");
        if (modelMatchDetail) {
            modelMatchDetail.textContent = data.feature_routing?.routing_summary || "No matching model signature";
        }
    }

    // 4. Risk Level
    riskLevel.textContent = scored
        ? scored.risk_level
        : (primary?.status || "—").replaceAll("_", " ").toUpperCase();
    riskLevel.className = `metric-value ${
        risk === "low" ? "fl-green" : risk === "medium" ? "fl-amber" : (risk === "high" || risk === "critical") ? "fl-red" : ""
    }`;
    riskCard.className = `metric-card risk-card ${risk}`;
    riskDescription.textContent = scored
        ? (
            scored.detector === "MULE"
                ? "Model assessment · Synthetic AMLSim holdout"
                : scored.detector === "ATO"
                ? "Model assessment · Chronological X_test holdout"
                : "Model assessment"
        )
        : (primary?.explanation || "No model score was produced");

    // Badges
    if (featureMatchBadge) {
        const routingSummary = data.feature_routing?.routing_summary;
        featureMatchBadge.textContent = routingSummary || (scored ? `${scored.detector} matched` : "Abstained");
        featureMatchBadge.className = `badge ${scored ? "neutral" : "neutral"}`;
    }
    eventBadge.textContent = scored
        ? "Completed"
        : (primary?.status || "No Result").replaceAll("_", " ");
    eventBadge.className = `badge ${scored ? (risk === "high" || risk === "critical" ? risk : "low") : "neutral"}`;

    renderExplanation(scored?.explainability, scored?.detector);
}

function renderExplanation(explainability, detector) {
    explanationContent.replaceChildren();
    if (!explainability) {
        explanationStatus.textContent = "Unavailable";
        explanationStatus.className = "badge neutral";
        explanationContent.textContent = "No explanation was generated for this result.";
        return;
    }

    const ok = explainability.status === "success";
    explanationStatus.textContent = ok ? "Available" : explainability.status.replaceAll("_", " ");
    explanationStatus.className = `badge ${ok ? "low" : "neutral"}`;

    const note = document.createElement("p");
    note.className = "explanation-note";
    note.textContent = `${detector || "Model"}: ${explainability.message || "Explanation unavailable."}`;
    explanationContent.append(note);

    if (!ok) return;

    const summary = document.createElement("div");
    summary.className = "explanation-summary";
    const spaceLabel = explainability.model_output_space === "probability" ? "prob space" : "log-odds";
    summary.textContent = `Base value (${spaceLabel}): ${explainability.base_value.toFixed(4)} | Explained output: ${explainability.explained_output.toFixed(4)} | Explained probability: ${(explainability.explained_probability * 100).toFixed(2)}% | SHAP latency: ${explainability.latency_ms} ms`;
    explanationContent.append(summary);

    const lists = document.createElement("div");
    lists.className = "explanation-lists";
    lists.append(
        buildFeatureList("Increasing risk", explainability.top_increasing || [], "increase"),
        buildFeatureList("Decreasing risk", explainability.top_decreasing || [], "decrease")
    );
    explanationContent.append(lists);
}

function buildFeatureList(title, features, className) {
    const card = document.createElement("div");
    card.className = `feature-list ${className}`;
    const heading = document.createElement("h4");
    heading.textContent = title;
    card.append(heading);
    if (!features.length) {
        const empty = document.createElement("div");
        empty.className = "feature-row";
        empty.textContent = "No contributing features in this direction.";
        card.append(empty);
        return card;
    }
    features.forEach((feature) => {
        const row = document.createElement("div");
        row.className = "feature-row";
        const label = document.createElement("span");
        label.textContent = `${feature.name}: ${feature.value}`;
        const value = document.createElement("strong");
        value.textContent = `${feature.contribution >= 0 ? "+" : ""}${feature.contribution.toFixed(4)}`;
        row.append(label, value);
        card.append(row);
    });
    return card;
}

const recentEventStore = new Map();
let activeInvestigationKey = null;

function escHtml(str) {
    return String(str ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

function formatReadableTime(isoStr) {
    if (!isoStr) return "—";
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return String(isoStr);
    return dt.toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
    });
}

function formatUtcTime(isoStr) {
    if (!isoStr) return "—";
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return String(isoStr);
    return dt.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function formatNumericAmount(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "—";
    return num.toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

function extractAmountInfo(data) {
    const feats = data?.event?.payload?.model_features || {};
    if (feats.amount !== undefined && feats.amount !== null && (feats.geo_anomaly_score !== undefined || feats.velocity_score !== undefined)) {
        const subParts = [];
        if (feats.velocity_score !== undefined) {
            subParts.push(`Velocity: ${Number(feats.velocity_score).toFixed(1)}`);
        }
        if (feats.geo_anomaly_score !== undefined) {
            subParts.push(`Geo Anomaly: ${Number(feats.geo_anomaly_score).toFixed(3)}`);
        }
        if (feats.sender_prev_avg_amount !== undefined) {
            subParts.push(`Prev Avg: ${formatNumericAmount(feats.sender_prev_avg_amount)}`);
        }
        return {
            label: "Session Amount (ATO)",
            value: formatNumericAmount(feats.amount),
            sub: subParts.join(" · ") || "ATO behavioral session amount",
            raw: {
                amount: Number(feats.amount),
                velocity_score: feats.velocity_score ?? null,
                geo_anomaly_score: feats.geo_anomaly_score ?? null,
            },
        };
    }
    if (feats.amount !== undefined && feats.amount !== null) {
        const subParts = [];
        if (feats.type) subParts.push(`Type: ${feats.type}`);
        if (feats.customer_avg_transaction !== undefined) {
            subParts.push(`Cust Avg: ${formatNumericAmount(feats.customer_avg_transaction)}`);
        }
        return {
            label: "Amount Involved",
            value: formatNumericAmount(feats.amount),
            sub: subParts.join(" · ") || "Payment transaction amount",
            raw: { amount: Number(feats.amount), type: feats.type || null },
        };
    }
    if (feats.AMT_CREDIT !== undefined && feats.AMT_CREDIT !== null) {
        const subParts = [];
        if (feats.AMT_INCOME_TOTAL !== undefined) {
            subParts.push(`Income: ${formatNumericAmount(feats.AMT_INCOME_TOTAL)}`);
        }
        if (feats.AMT_ANNUITY !== undefined) {
            subParts.push(`Annuity: ${formatNumericAmount(feats.AMT_ANNUITY)}`);
        }
        return {
            label: "Amount Involved (Credit)",
            value: formatNumericAmount(feats.AMT_CREDIT),
            sub: subParts.join(" · ") || "Loan credit amount",
            raw: {
                credit_amount: Number(feats.AMT_CREDIT),
                income_total: feats.AMT_INCOME_TOTAL ?? null,
                annuity: feats.AMT_ANNUITY ?? null,
            },
        };
    }
    if (feats.total_out_amount !== undefined || feats.total_in_amount !== undefined) {
        const outAmt = Number(feats.total_out_amount || 0);
        const inAmt = Number(feats.total_in_amount || 0);
        const totalFlow = outAmt + inAmt;
        const subParts = [
            `In: ${formatNumericAmount(inAmt)}`,
            `Out: ${formatNumericAmount(outAmt)}`,
        ];
        if (feats.total_tx_count !== undefined) {
            subParts.push(`Txns: ${Math.round(Number(feats.total_tx_count))}`);
        }
        return {
            label: "Account Flow Volume (Mule)",
            value: formatNumericAmount(totalFlow),
            sub: subParts.join(" · "),
            raw: { total_in_amount: inAmt, total_out_amount: outAmt, total_tx_count: feats.total_tx_count ?? null },
        };
    }
    return {
        label: "Amount Involved",
        value: "—",
        sub: "Amount field not present in event payload",
        raw: null,
    };
}

function addEventToTable(data) {
    eventNumber++;
    document.getElementById("emptyRow")?.remove();

    const event = data.event || {};
    const eventId = event.event_id || `SIM-${String(eventNumber).padStart(3, "0")}`;
    const rawTime = event.event_time || data.processed_at || new Date().toISOString();
    const formattedTime = formatReadableTime(rawTime);

    recentEventStore.set(eventId, { data, eventId, rawTime, formattedTime });
    if (recentEventStore.size > 500) {
        const oldestKey = recentEventStore.keys().next().value;
        recentEventStore.delete(oldestKey);
    }

    const detections = detectionsFor(data);
    const scored = detections.find((item) => item.status === "success");
    const isFlagged = Boolean(scored && (scored.predicted_class === 1 || ["HIGH", "CRITICAL"].includes(String(scored.risk_level).toUpperCase())));

    const routingLine = data.feature_routing?.routing_summary ? `[${data.feature_routing.routing_summary}]\n` : "";
    const results = routingLine + detections
        .map((item) => {
            const score = item.risk_level
                ? ` (${item.risk_level}, ${(Number(item.probability) * 100).toFixed(1)}%)`
                : "";
            const missing = item.missing_features?.length
                ? ` Missing: ${item.missing_features.length} feature(s)`
                : "";
            return `${item.detector}: ${item.status}${score}${missing}`;
        })
        .join("\n");

    const cells = [
        eventId,
        formattedTime,
        event.event_type || data.event_type || "one-off simulation",
        event.entity_id || "—",
        results,
        `${data.processing_latency_ms ?? "—"} ms`,
        event.source || (event.simulated_data ? "simulated" : "one-off test")
    ];

    const row = eventTable.insertRow(0);
    cells.forEach((value) => {
        const cell = row.insertCell();
        cell.textContent = String(value);
    });
    row.cells[1].className = "tx-time-cell";
    row.cells[1].title = rawTime;
    row.cells[4].title = results;

    const actionCell = row.insertCell();
    actionCell.className = "tx-action-cell";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `investigate-btn${isFlagged ? " is-flagged" : ""}`;
    btn.textContent = "Investigate";
    btn.setAttribute("data-event-id", eventId);
    actionCell.append(btn);

    eventCount.textContent = `${eventNumber} event${eventNumber === 1 ? "" : "s"} this session`;
}

function ensureInvestigateModal() {
    let modal = document.getElementById("investigateModal");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = "investigateModal";
    modal.className = "inv-modal-backdrop hidden";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.innerHTML = `
        <div class="inv-modal-dialog">
            <div class="inv-modal-header">
                <div>
                    <div class="inv-modal-eyebrow">TRANSACTION SHAP INVESTIGATION REPORT</div>
                    <div class="inv-title-row">
                        <h3 id="invModalTitle">Transaction Report</h3>
                        <span id="invRiskBadge" class="badge neutral">—</span>
                        <span id="invVerdictBadge" class="badge neutral">—</span>
                    </div>
                </div>
                <div class="inv-modal-actions">
                    <button type="button" id="invDownloadHtmlBtn" class="inv-btn inv-btn-primary">Download Report</button>
                    <button type="button" id="invDownloadJsonBtn" class="inv-btn">Export JSON</button>
                    <button type="button" class="inv-btn inv-close-btn" data-inv-close="true" aria-label="Close report">✕</button>
                </div>
            </div>
            <div id="invModalBody" class="inv-modal-body"></div>
        </div>
    `;
    document.body.appendChild(modal);

    modal.addEventListener("click", (ev) => {
        if (ev.target === modal || ev.target.closest("[data-inv-close='true']")) {
            closeInvestigateModal();
        }
    });

    document.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" && !modal.classList.contains("hidden")) {
            closeInvestigateModal();
        }
    });

    modal.querySelector("#invDownloadHtmlBtn").addEventListener("click", () => downloadInvestigationReport("html"));
    modal.querySelector("#invDownloadJsonBtn").addEventListener("click", () => downloadInvestigationReport("json"));
    return modal;
}

function closeInvestigateModal() {
    const modal = document.getElementById("investigateModal");
    if (!modal || modal.classList.contains("hidden")) return;
    modal.classList.add("hidden");
    document.body.classList.remove("chart-modal-open");
}

function buildInvestigationNarrative(scored, primary, exp) {
    if (!scored) {
        return primary?.explanation || "No FL model produced a score for this event because the incoming feature contract did not match.";
    }
    const probPct = (Number(scored.probability) * 100).toFixed(2);
    const thPct = scored.threshold != null ? (Number(scored.threshold) * 100).toFixed(2) : "—";
    const isFlagged = scored.predicted_class === 1;
    const topPos = (exp?.top_increasing || []).slice(0, 3);
    const topNeg = (exp?.top_decreasing || []).slice(0, 2);

    const lead = isFlagged
        ? `This transaction was <strong>FLAGGED</strong> as <strong>${escHtml(scored.risk_level)}</strong> risk by <code class="fl-mono">${escHtml(scored.detector)} · ${escHtml(scored.model_version)}</code> with a predicted probability of <strong>${probPct}%</strong> (exceeding the calibrated threshold of <strong>${thPct}%</strong>).`
        : `This transaction was <strong>CLEARED</strong> as <strong>${escHtml(scored.risk_level)}</strong> risk by <code class="fl-mono">${escHtml(scored.detector)} · ${escHtml(scored.model_version)}</code> with a predicted probability of <strong>${probPct}%</strong> (below the calibrated threshold of <strong>${thPct}%</strong>).`;

    const drivers = [];
    if (topPos.length) {
        const list = topPos
            .map((f) => `<code class="fl-mono">${escHtml(f.name)}</code> (${escHtml(f.value)}, <span class="inv-pos">+${Number(f.contribution).toFixed(4)}</span>)`)
            .join(", ");
        drivers.push(`Top risk-increasing drivers: ${list}.`);
    }
    if (topNeg.length) {
        const list = topNeg
            .map((f) => `<code class="fl-mono">${escHtml(f.name)}</code> (${escHtml(f.value)}, <span class="inv-neg">${Number(f.contribution).toFixed(4)}</span>)`)
            .join(", ");
        drivers.push(`Offsetting risk-decreasing signals: ${list}.`);
    }
    return `${lead} ${drivers.join(" ")}`;
}

function renderShapBarColumn(title, items, variant, maxAbs) {
    const rows = (items || []).length
        ? items.map((f) => {
            const contrib = Number(f.contribution || 0);
            const pctWidth = maxAbs > 0 ? Math.max(6, Math.min(100, (Math.abs(contrib) / maxAbs) * 100)) : 10;
            const signed = `${contrib >= 0 ? "+" : ""}${contrib.toFixed(4)}`;
            return `
                <div class="inv-shap-item">
                    <div class="inv-shap-row-top">
                        <span class="inv-shap-name fl-mono">${escHtml(f.name)} <span class="inv-shap-fval">= ${escHtml(f.value)}</span></span>
                        <strong class="inv-shap-delta fl-mono ${variant === "increase" ? "inv-pos" : "inv-neg"}">${signed}</strong>
                    </div>
                    <div class="inv-shap-track">
                        <div class="inv-shap-fill ${variant}" style="width: ${pctWidth.toFixed(1)}%"></div>
                    </div>
                </div>
            `;
        }).join("")
        : `<div class="fl-muted fl-xs">No ${variant === "increase" ? "risk-increasing" : "risk-decreasing"} contributions recorded.</div>`;

    return `
        <div class="inv-shap-col ${variant}">
            <div class="inv-shap-col-head">
                <h4>${escHtml(title)}</h4>
                <span class="fl-xs fl-muted">SHAP log-odds impact</span>
            </div>
            <div class="inv-shap-list">${rows}</div>
        </div>
    `;
}

function openInvestigateModal(eventId) {
    const entry = recentEventStore.get(eventId);
    if (!entry) return;
    activeInvestigationKey = eventId;

    const modal = ensureInvestigateModal();
    const { data, rawTime, formattedTime } = entry;
    const event = data.event || {};
    const detections = detectionsFor(data);
    const scored = detections.find((d) => d.status === "success");
    const primary = scored || detections.find((d) => d.status !== "skipped") || detections[0];
    const exp = scored?.explainability;
    const amountInfo = extractAmountInfo(data);
    const bankId = event.payload?.bank_id;

    const titleEl = modal.querySelector("#invModalTitle");
    const riskBadge = modal.querySelector("#invRiskBadge");
    const verdictBadge = modal.querySelector("#invVerdictBadge");
    const bodyEl = modal.querySelector("#invModalBody");

    titleEl.textContent = `Transaction Investigation · ${event.entity_id || eventId}`;

    const riskText = scored ? String(scored.risk_level || "—").toUpperCase() : "NO SCORE";
    const riskClass = scored ? String(scored.risk_level || "neutral").toLowerCase() : "neutral";
    riskBadge.textContent = `${riskText} RISK`;
    riskBadge.className = `badge ${riskClass === "critical" ? "high" : riskClass}`;

    const isFlagged = scored?.predicted_class === 1;
    verdictBadge.textContent = scored ? (isFlagged ? "FLAGGED" : "NORMAL") : "UNSCORED";
    verdictBadge.className = `badge ${scored ? (isFlagged ? "high" : "low") : "neutral"}`;

    const probPct = scored ? `${(Number(scored.probability) * 100).toFixed(2)}%` : "—";
    const thPct = scored?.threshold != null ? `${(Number(scored.threshold) * 100).toFixed(2)}%` : "—";

    const allContribs = [
        ...(exp?.top_increasing || []),
        ...(exp?.top_decreasing || []),
    ].map((f) => Math.abs(Number(f.contribution || 0)));
    const maxAbs = allContribs.length ? Math.max(...allContribs) : 1;

    const shapSection = exp && exp.status === "success"
        ? `
            <div class="inv-shap-meta fl-mono">
                <span>Model: ${escHtml(scored.detector)} · ${escHtml(scored.model_version)}</span>
                <span>Base value: ${Number(exp.base_value).toFixed(4)}</span>
                <span>Explained margin: ${Number(exp.explained_output).toFixed(4)}</span>
                <span>Explained prob: ${(Number(exp.explained_probability) * 100).toFixed(2)}%</span>
                <span>SHAP latency: ${escHtml(exp.latency_ms)} ms</span>
            </div>
            <div class="inv-shap-grid">
                ${renderShapBarColumn("Why Risk Increased (Top Positive SHAP)", exp.top_increasing, "increase", maxAbs)}
                ${renderShapBarColumn("Why Risk Decreased (Top Negative SHAP)", exp.top_decreasing, "decrease", maxAbs)}
            </div>
        `
        : `<div class="explanation-empty">${escHtml(exp?.message || primary?.explanation || "SHAP breakdown is unavailable for this event.")}</div>`;

    const verdictClass = scored ? (isFlagged ? "is-flagged" : "is-normal") : "";

    bodyEl.innerHTML = `
        <div class="inv-summary-grid">
            <div class="inv-summary-card">
                <span class="inv-kv-label">TRANSACTION / EVENT ID</span>
                <strong class="inv-kv-val fl-mono">${escHtml(eventId)}</strong>
                <span class="inv-kv-sub">Entity: ${escHtml(event.entity_id || "—")}${bankId ? ` · Bank: ${escHtml(bankId)}` : ""}</span>
            </div>

            <div class="inv-summary-card">
                <span class="inv-kv-label">${escHtml(amountInfo.label.toUpperCase())}</span>
                <strong class="inv-kv-val fl-mono inv-amount">${escHtml(amountInfo.value)}</strong>
                <span class="inv-kv-sub">${escHtml(amountInfo.sub)}</span>
            </div>

            <div class="inv-summary-card">
                <span class="inv-kv-label">TIMESTAMP</span>
                <strong class="inv-kv-val fl-mono">${escHtml(formattedTime)}</strong>
                <span class="inv-kv-sub fl-mono">${escHtml(formatUtcTime(rawTime))}</span>
            </div>

            <div class="inv-summary-card">
                <span class="inv-kv-label">MODEL SCORE VS THRESHOLD</span>
                <strong class="inv-kv-val fl-mono">${escHtml(probPct)}</strong>
                <span class="inv-kv-sub">Threshold: ${escHtml(thPct)} · ${escHtml(event.event_type || "—")}</span>
            </div>
        </div>

        <div class="inv-verdict-banner ${verdictClass}">
            <div class="inv-verdict-label">INVESTIGATION SUMMARY</div>
            <p>${buildInvestigationNarrative(scored, primary, exp)}</p>
        </div>

        <div class="inv-shap-section">
            <div class="inv-section-head">
                <h4>SHAP Feature Attribution</h4>
                <span class="fl-xs fl-muted">${escHtml(data.feature_routing?.routing_summary || "Feature-matched routing")}</span>
            </div>
            ${shapSection}
        </div>
    `;

    modal.classList.remove("hidden");
    document.body.classList.add("chart-modal-open");
}

function downloadInvestigationReport(format) {
    if (!activeInvestigationKey) return;
    const entry = recentEventStore.get(activeInvestigationKey);
    if (!entry) return;

    const { data, rawTime, formattedTime, eventId } = entry;
    const event = data.event || {};
    const detections = detectionsFor(data);
    const scored = detections.find((d) => d.status === "success");
    const primary = scored || detections[0];
    const exp = scored?.explainability;
    const amountInfo = extractAmountInfo(data);
    const safeId = String(eventId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "event";

    if (format === "json") {
        const payload = {
            generated_at: new Date().toISOString(),
            transaction_id: eventId,
            entity_id: event.entity_id || null,
            business_event: event.event_type || null,
            timestamp_local: formattedTime,
            timestamp_utc: formatUtcTime(rawTime),
            timestamp_iso: rawTime,
            amount_involved: amountInfo.raw || amountInfo.value,
            verdict: scored ? (scored.predicted_class === 1 ? "FLAGGED" : "NORMAL") : "UNSCORED",
            risk_level: scored?.risk_level || null,
            detector: scored?.detector || null,
            model_version: scored?.model_version || null,
            risk_probability: scored?.probability ?? null,
            operating_threshold: scored?.threshold ?? null,
            feature_routing: data.feature_routing || null,
            shap_explainability: exp || null,
        };
        triggerFileDownload(
            `safari-shap-report-${safeId}.json`,
            JSON.stringify(payload, null, 2),
            "application/json;charset=utf-8"
        );
        return;
    }

    const probPct = scored ? `${(Number(scored.probability) * 100).toFixed(2)}%` : "—";
    const thPct = scored?.threshold != null ? `${(Number(scored.threshold) * 100).toFixed(2)}%` : "—";
    const verdictText = scored ? (scored.predicted_class === 1 ? "FLAGGED" : "NORMAL") : "UNSCORED";
    const narrative = buildInvestigationNarrative(scored, primary, exp);

    const renderPrintRows = (items, color) => (items || []).length
        ? items.map((f) => {
            const c = Number(f.contribution || 0);
            return `<tr><td style="font-family:monospace">${escHtml(f.name)}</td><td style="font-family:monospace">${escHtml(f.value)}</td><td style="font-family:monospace;text-align:right;color:${color};font-weight:700">${c >= 0 ? "+" : ""}${c.toFixed(4)}</td></tr>`;
        }).join("")
        : `<tr><td colspan="3" style="color:#8c96a3">None recorded</td></tr>`;

    const htmlDoc = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>SAFARI SHAP Report - ${escHtml(eventId)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0b0e12; color: #e8eaed; margin: 0; padding: 32px; }
  .wrap { max-width: 900px; margin: 0 auto; background: #11161d; border: 1px solid #252b34; border-radius: 12px; padding: 28px; }
  .eyebrow { font-size: 11px; letter-spacing: 1.4px; color: #38bdf8; font-weight: 700; text-transform: uppercase; }
  h1 { margin: 6px 0 18px; font-size: 22px; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin-bottom: 18px; }
  .card { background: #151a22; border: 1px solid #252b34; border-radius: 8px; padding: 12px 14px; }
  .lbl { font-size: 10px; color: #7c8796; letter-spacing: 1px; text-transform: uppercase; display: block; margin-bottom: 4px; }
  .val { font-size: 15px; font-weight: 700; font-family: ui-monospace, Consolas, monospace; word-break: break-all; }
  .sub { font-size: 11px; color: #8c96a3; margin-top: 4px; display: block; }
  .banner { background: #151d27; border: 1px solid #2b384a; border-radius: 8px; padding: 14px 16px; margin-bottom: 20px; font-size: 13px; line-height: 1.55; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  table { width: 100%; border-collapse: collapse; background: #151a22; border: 1px solid #252b34; border-radius: 8px; overflow: hidden; font-size: 12px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #202630; text-align: left; }
  th { background: #181f29; color: #8c96a3; font-size: 10px; text-transform: uppercase; letter-spacing: 0.8px; }
  .inv-pos { color: #f87171; font-weight: 700; }
  .inv-neg { color: #42d392; font-weight: 700; }
  .foot { margin-top: 18px; font-size: 11px; color: #7c8796; }
  @media print { body { background: #fff; color: #111; } .wrap { border-color: #ccc; background: #fff; } .card, .banner, table { background: #f8fafc; border-color: #cbd5e1; color: #111; } th { background: #e2e8f0; color: #334155; } }
</style>
</head>
<body>
  <div class="wrap">
    <div class="eyebrow">SAFARI · Transaction SHAP Investigation Report</div>
    <h1>${escHtml(event.entity_id || eventId)} — ${escHtml(verdictText)} (${escHtml(scored?.risk_level || "UNSCORED")})</h1>
    <div class="grid">
      <div class="card"><span class="lbl">Transaction / Event ID</span><span class="val">${escHtml(eventId)}</span><span class="sub">Entity: ${escHtml(event.entity_id || "—")} · ${escHtml(event.event_type || "—")}</span></div>
      <div class="card"><span class="lbl">${escHtml(amountInfo.label)}</span><span class="val">${escHtml(amountInfo.value)}</span><span class="sub">${escHtml(amountInfo.sub)}</span></div>
      <div class="card"><span class="lbl">Timestamp</span><span class="val">${escHtml(formattedTime)}</span><span class="sub">${escHtml(formatUtcTime(rawTime))}</span></div>
      <div class="card"><span class="lbl">Model &amp; Risk Score</span><span class="val">${escHtml(probPct)} (Threshold: ${escHtml(thPct)})</span><span class="sub">${escHtml(scored ? `${scored.detector} · ${scored.model_version}` : "No detector score")}</span></div>
    </div>
    <div class="banner">${narrative}</div>
    <div class="cols">
      <div>
        <h3>Increasing Risk (Top Positive SHAP)</h3>
        <table><thead><tr><th>Feature</th><th>Value</th><th style="text-align:right">SHAP</th></tr></thead><tbody>${renderPrintRows(exp?.top_increasing, "#f87171")}</tbody></table>
      </div>
      <div>
        <h3>Decreasing Risk (Top Negative SHAP)</h3>
        <table><thead><tr><th>Feature</th><th>Value</th><th style="text-align:right">SHAP</th></tr></thead><tbody>${renderPrintRows(exp?.top_decreasing, "#42d392")}</tbody></table>
      </div>
    </div>
    <div class="foot">Generated on ${escHtml(formatReadableTime(new Date().toISOString()))} · Base value: ${exp?.base_value != null ? Number(exp.base_value).toFixed(4) : "—"} · Explained output: ${exp?.explained_output != null ? Number(exp.explained_output).toFixed(4) : "—"} · Routing: ${escHtml(data.feature_routing?.routing_summary || "—")}</div>
  </div>
</body>
</html>`;

    triggerFileDownload(
        `safari-shap-report-${safeId}.html`,
        htmlDoc,
        "text/html;charset=utf-8"
    );
}

function triggerFileDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

eventTable.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".investigate-btn");
    if (!btn) return;
    const eventId = btn.getAttribute("data-event-id");
    if (eventId) openInvestigateModal(eventId);
});

function setLoading(isLoading) {
    simulateBtn.disabled = isLoading;
    buttonText.textContent = isLoading ? "Processing..." : "Simulate Event";
    buttonLoader.classList.toggle("hidden", !isLoading);
}

refreshTelemetry();
refreshStreamMetrics();
setInterval(refreshTelemetry, 5000);
setInterval(refreshStreamMetrics, 3000);
setInterval(() => {
    if (streamRunning) syncStreamResults();
}, 2000);
