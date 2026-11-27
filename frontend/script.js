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
        model_version: "one-off simulation"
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

            streamRunning = true;
            streamBtn.textContent = "STOP EVENT STREAM";
            connectStream();
            await syncStreamResults();
        } else {
            await fetch(`${API_URL}/stream/producer/stop`, { method: "POST" });
            streamRunning = false;
            streamSocket?.close();
            streamBtn.textContent = "START EVENT STREAM";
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

    modelName.textContent = scored
        ? `${scored.detector} · ${scored.model_version}`
        : (data.event
            ? `${data.event.event_type} | ${detections.map((item) => item.detector).join(", ") || "No detector"}`
            : (data.model || "No detector result"));
    if (featureMatchBadge) {
        const routingSummary = data.feature_routing?.routing_summary;
        featureMatchBadge.textContent = routingSummary
            ? `FEATURE MATCH: ${routingSummary}`
            : (scored ? `FEATURE MATCH: ${scored.detector} VERIFIED` : "FEATURE MATCH: ABSTAINED");
        featureMatchBadge.className = `badge ${scored ? "low" : "neutral"}`;
    }
    if (modelMatchDetail) {
        modelMatchDetail.textContent = data.feature_routing?.routing_summary
            || "Routed strictly by trained feature-signature match";
    }
    if (thresholdNote && scored?.threshold != null) {
        thresholdNote.textContent = `Calibrated FL threshold: ${Number(scored.threshold).toFixed(6)} · ${scored.predicted_class === 1 ? "FLAGGED" : "NORMAL"}`;
    }
    probability.textContent = percentage === null ? "—" : `${percentage}%`;
    probabilityBar.style.width = percentage === null ? "0%" : `${percentage}%`;
    prediction.textContent = scored ? (scored.predicted_class === 1 ? "1 (FLAGGED)" : "0 (NORMAL)") : "—";
    riskLevel.textContent = scored
        ? scored.risk_level
        : (primary?.status || "—").replaceAll("_", " ").toUpperCase();

    const risk = (scored?.risk_level || "neutral").toLowerCase();
    eventBadge.textContent = scored
        ? `${scored.risk_level} MODEL SCORE`
        : (primary?.status || "NO RESULT").replaceAll("_", " ").toUpperCase();
    eventBadge.className = `badge ${risk}`;
    riskCard.className = `metric-card risk-card ${risk}`;
    riskDescription.textContent = scored
        ? "Model output only; not a confirmed fraud finding"
        : (primary?.explanation || "No model score was produced");
    renderExplanation(scored?.explainability, scored?.detector);
}

function renderExplanation(explainability, detector) {
    explanationContent.replaceChildren();
    if (!explainability) {
        explanationStatus.textContent = "NOT AVAILABLE";
        explanationStatus.className = "badge neutral";
        explanationContent.textContent = "No explanation was generated for this result.";
        return;
    }

    explanationStatus.textContent = explainability.status.replaceAll("_", " ").toUpperCase();
    explanationStatus.className = `badge ${explainability.status === "success" ? "low" : "neutral"}`;

    const note = document.createElement("p");
    note.className = "explanation-note";
    note.textContent = `${detector || "Model"}: ${explainability.message || "Explanation unavailable."}`;
    explanationContent.append(note);

    if (explainability.status !== "success") return;

    const summary = document.createElement("div");
    summary.className = "explanation-summary";
    summary.textContent = `Base value: ${explainability.base_value.toFixed(4)} | Explained output: ${explainability.explained_output.toFixed(4)} | Explained probability: ${(explainability.explained_probability * 100).toFixed(2)}% | SHAP latency: ${explainability.latency_ms} ms`;
    explanationContent.append(summary);

    const lists = document.createElement("div");
    lists.className = "explanation-lists";
    lists.append(
        buildFeatureList("Increasing risk", explainability.top_increasing, "increase"),
        buildFeatureList("Decreasing risk", explainability.top_decreasing, "decrease")
    );
    explanationContent.append(lists);
}

function buildFeatureList(title, features, className) {
    const card = document.createElement("div");
    card.className = `feature-list ${className}`;
    const heading = document.createElement("h4");
    heading.textContent = title;
    card.append(heading);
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
    buttonText.textContent = isLoading ? "PROCESSING" : "SIMULATE EVENT";
    buttonLoader.classList.toggle("hidden", !isLoading);
}

refreshStreamMetrics();
setInterval(refreshStreamMetrics, 3000);
setInterval(() => {
    if (streamRunning) syncStreamResults();
}, 2000);

