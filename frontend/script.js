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
        ? (scored.detector === "MULE" ? "Model assessment · Synthetic AMLSim holdout" : "Model assessment")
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

function addEventToTable(data) {
    eventNumber++;
    document.getElementById("emptyRow")?.remove();

    const event = data.event || {};
    const routingLine = data.feature_routing?.routing_summary ? `[${data.feature_routing.routing_summary}]\n` : "";
    const results = routingLine + detectionsFor(data)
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
        event.event_id || `SIM-${String(eventNumber).padStart(3, "0")}`,
        event.event_time || new Date().toISOString(),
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
    row.cells[4].title = results;
    eventCount.textContent = `${eventNumber} event${eventNumber === 1 ? "" : "s"} this session`;
}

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
