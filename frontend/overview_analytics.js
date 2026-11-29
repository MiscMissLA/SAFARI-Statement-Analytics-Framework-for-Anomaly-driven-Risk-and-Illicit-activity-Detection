/**
 * SAFARI Overview Command Center — Per-Stream-Session Analytics Dashboard
 * Adapted from the executive dark command-center layout:
 *   - Top Session Selector & Domain Filter (switch between any previous stream session or All Sessions)
 *   - 5 KPI Cards with Mini Sparklines
 *   - Risk Level Donut Chart, Alerts & Volume Over Time Area Chart, FL Model & Bank Breakdown
 *   - Recent Flagged Alerts, Risk Score Trend, Alerts per Session Comparison, and Previous Sessions Table
 */
(function () {
    "use strict";

    const API_BASE = window.location.origin;

    const ovState = {
        selectedSession: "latest",
        domain: "ALL",
        data: null,
        loading: false,
        runningBatch: false,
        error: null,
    };

    function esc(v) {
        return String(v ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    function fmtTime(iso) {
        if (!iso) return "—";
        return String(iso).replace("T", " ").slice(0, 19) + " UTC";
    }

    function riskTone(lvl) {
        const u = String(lvl || "LOW").toUpperCase();
        if (u === "CRITICAL" || u === "HIGH") return "red";
        if (u === "MEDIUM") return "amber";
        return "green";
    }

    async function loadOverviewAnalytics(sessionId, domain) {
        if (sessionId !== undefined) ovState.selectedSession = sessionId;
        if (domain !== undefined) ovState.domain = domain;
        ovState.loading = true;
        ovState.error = null;
        renderOverview();
        try {
            const url = `${API_BASE}/api/v1/stream/sessions/${encodeURIComponent(ovState.selectedSession)}/analytics?domain=${encodeURIComponent(ovState.domain)}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Session analytics API returned ${res.status}`);
            ovState.data = await res.json();
            if (ovState.selectedSession === "latest" && ovState.data.selected_session_id) {
                ovState.selectedSession = ovState.data.selected_session_id;
            }
        } catch (err) {
            ovState.error = err.message || "Failed to load stream session analytics.";
        } finally {
            ovState.loading = false;
            renderOverview();
        }
    }

    async function runSampleFlSession() {
        ovState.runningBatch = true;
        ovState.error = null;
        renderOverview();
        try {
            const res = await fetch(`${API_BASE}/api/v1/stream/sessions/run-local-batch?count=45&detector=ALL`, {
                method: "POST",
            });
            if (!res.ok) throw new Error(`Session batch returned ${res.status}`);
            const created = await res.json();
            ovState.selectedSession = created.session_id || "latest";
            await loadOverviewAnalytics(ovState.selectedSession, ovState.domain);
        } catch (err) {
            ovState.error = err.message || "Failed to execute local stream session.";
        } finally {
            ovState.runningBatch = false;
            renderOverview();
        }
    }

    function renderOverview() {
        const root = document.getElementById("overviewRoot");
        if (!root) return;

        if (ovState.loading && !ovState.data) {
            root.innerHTML = `<div class="fl-banner fl-banner-info">Loading real-time FL stream session analytics...</div>`;
            return;
        }
        if (ovState.error && !ovState.data) {
            root.innerHTML = `<div class="fl-banner fl-banner-danger">${esc(ovState.error)}</div>`;
            return;
        }
        const d = ovState.data;
        if (!d) return;

        const sessions = d.sessions || [];
        const kpis = d.kpis || {};
        const timeline = d.timeline || [];
        const riskDist = d.risk_distribution || [];
        const models = d.model_breakdown || [];
        const banks = d.bank_breakdown || [];
        const recentAlerts = d.recent_alerts || [];
        const recentEvents = d.recent_events || [];

        const riskColors = { CRITICAL: "#f87171", HIGH: "#fb923c", MEDIUM: "#f0c66c", LOW: "#42d392" };
        const donutSegments = riskDist.map((r) => ({
            label: r.level,
            count: r.count,
            share_pct: r.share_pct,
            color: riskColors[r.level] || "#8c96a3",
        }));

        const sparkEvents = window.SafariCharts.buildSparklineSvg(timeline.map((t) => t.events), "#38bdf8");
        const sparkAlerts = window.SafariCharts.buildSparklineSvg(timeline.map((t) => t.alerts), "#f0c66c");
        const sparkHigh = window.SafariCharts.buildSparklineSvg(timeline.map((t) => t.high_critical), "#f87171");
        const sparkRisk = window.SafariCharts.buildSparklineSvg(timeline.map((t) => t.avg_risk_score), "#a78bfa");
        const sparkLat = window.SafariCharts.buildSparklineSvg(timeline.map((t) => t.avg_latency_ms), "#42d392");

        const donutSvg = window.SafariCharts.buildDonutChartSvg(
            donutSegments,
            String(kpis.monitored_events ?? 0),
            "Scored Events"
        );

        const volumeAreaSvg = window.SafariCharts.buildAreaTrendSvg({
            data: timeline,
            xKey: "bucket",
            height: 205,
            yTickFormatter: (v) => `${Math.round(v)}`,
            ariaLabel: "Events and Flagged Alerts Over Time",
            series: [
                { key: "events", name: "Monitored Events", color: "#38bdf8" },
                { key: "alerts", name: "Flagged Alerts", color: "#42d392" },
                { key: "high_critical", name: "High/Critical", color: "#f87171" },
            ],
        });

        const riskTrendSvg = window.SafariCharts.buildAreaTrendSvg({
            data: timeline,
            xKey: "bucket",
            height: 190,
            yMax: 100,
            yTickFormatter: (v) => `${Math.round(v)}%`,
            ariaLabel: "Average Risk Score Trend",
            series: [
                {
                    key: "avg_risk_score",
                    name: "Avg Risk Score (%)",
                    color: "#38bdf8",
                    format: (v) => `${v.toFixed(1)}%`,
                },
            ],
        });

        const sessionCompareBars = window.SafariCharts.buildSimpleBarChartSvg({
            data: sessions
                .slice(0, 8)
                .reverse()
                .map((s, idx) => ({
                    short: s.label.match(/#\d+/) ? s.label.match(/#\d+/)[0] : `S${idx + 1}`,
                    alerts: s.flagged_alerts,
                    active: s.session_id === d.selected_session_id,
                })),
            xKey: "short",
            yKey: "alerts",
            unit: "alerts",
            color: "#38bdf8",
            height: 190,
            ariaLabel: "Flagged Alerts Across Previous Stream Sessions",
        });

        root.innerHTML = `
            <div class="fl-stack">
                <!-- COMMAND CENTER SESSION CONTROLS -->
                <div class="ov-control-bar">
                    <div class="ov-control-left">
                        <label class="ov-filter-label" for="ovSessionSelect">STREAM SESSION</label>
                        <select id="ovSessionSelect" class="fl-select" aria-label="Select Stream Session">
                            <option value="all" ${d.selected_session_id === "all" ? "selected" : ""}>All Recorded Sessions (${sessions.length})</option>
                            ${sessions
                                .map(
                                    (s) =>
                                        `<option value="${esc(s.session_id)}" ${d.selected_session_id === s.session_id ? "selected" : ""}>${esc(s.label)} · ${s.total_events} events · ${s.flagged_alerts} alerts (${esc(fmtTime(s.started_at))})</option>`
                                )
                                .join("")}
                        </select>

                        <select id="ovDomainSelect" class="fl-select" aria-label="Filter Model Domain">
                            <option value="ALL" ${ovState.domain === "ALL" ? "selected" : ""}>Models: APP + NPA + MULE</option>
                            <option value="APP" ${ovState.domain === "APP" ? "selected" : ""}>APP_FL_HYBRID_R5_v1 (39f)</option>
                            <option value="NPA" ${ovState.domain === "NPA" ? "selected" : ""}>NPA_REF_LGBM_50_R5 (35f)</option>
                            <option value="MULE" ${ovState.domain === "MULE" ? "selected" : ""}>SAFARI_MULE_RF_v1 (29f)</option>
                        </select>
                    </div>
                    <div class="fl-pills">
                        <button type="button" id="ovRunSampleBtn" class="fl-btn fl-btn-primary" ${ovState.runningBatch ? "disabled" : ""}>
                            ${ovState.runningBatch ? "Running Stream Batch..." : "Run Sample Session (45 Events)"}
                        </button>
                        <button type="button" id="ovGoLiveBtn" class="fl-btn">Open Live Simulation →</button>
                        <button type="button" id="ovRefreshBtn" class="fl-btn">Refresh</button>
                    </div>
                </div>

                ${ovState.error ? `<div class="fl-banner fl-banner-danger">${esc(ovState.error)}</div>` : ""}

                ${
                    sessions.length === 0
                        ? `<div class="fl-banner fl-banner-info">
                            <strong>No Stream Sessions Recorded Yet:</strong> Start a live Kafka stream in <strong>Live Simulation</strong>
                            or click <strong>"Run Sample Session (45 Events)"</strong> above to stream real preprocessed APP + NPA + MULE records
                            through <code class="fl-mono">APP_FL_HYBRID_R5_v1</code>, <code class="fl-mono">NPA_REF_LGBM_50_R5</code>,
                            and <code class="fl-mono">SAFARI_MULE_RF_v1</code> with exact feature-signature matching.
                           </div>`
                        : ""
                }

                <!-- TOP 5 KPI CARDS WITH SPARKLINES (COMMAND CENTER STRIP) -->
                <div class="ov-kpi-strip">
                    <div class="ov-kpi-card">
                        <div class="ov-kpi-top">
                            <div>
                                <span class="fl-kpi-label">Monitored Events</span>
                                <strong class="ov-kpi-num fl-mono">${(kpis.monitored_events ?? 0).toLocaleString()}</strong>
                            </div>
                            ${sparkEvents}
                        </div>
                        <span class="fl-kpi-sub">Unified APP (39f) + NPA (35f) + MULE (29f) stream</span>
                    </div>

                    <div class="ov-kpi-card">
                        <div class="ov-kpi-top">
                            <div>
                                <span class="fl-kpi-label">Flagged Alerts</span>
                                <strong class="ov-kpi-num fl-mono fl-amber">${(kpis.flagged_alerts ?? 0).toLocaleString()}</strong>
                            </div>
                            ${sparkAlerts}
                        </div>
                        <span class="fl-kpi-sub">${Number(kpis.flag_rate_pct || 0).toFixed(1)}% crossed operating threshold</span>
                    </div>

                    <div class="ov-kpi-card">
                        <div class="ov-kpi-top">
                            <div>
                                <span class="fl-kpi-label">High / Critical Risk</span>
                                <strong class="ov-kpi-num fl-mono fl-red">${(kpis.high_critical_alerts ?? 0).toLocaleString()}</strong>
                            </div>
                            ${sparkHigh}
                        </div>
                        <span class="fl-kpi-sub">Priority analyst review queue</span>
                    </div>

                    <div class="ov-kpi-card">
                        <div class="ov-kpi-top">
                            <div>
                                <span class="fl-kpi-label">Avg Risk Score</span>
                                <strong class="ov-kpi-num fl-mono">${Number(kpis.avg_risk_score || 0).toFixed(1)}%</strong>
                            </div>
                            ${sparkRisk}
                        </div>
                        <span class="fl-kpi-sub">Mean predicted probability in session</span>
                    </div>

                    <div class="ov-kpi-card">
                        <div class="ov-kpi-top">
                            <div>
                                <span class="fl-kpi-label">Avg Scoring Latency</span>
                                <strong class="ov-kpi-num fl-mono fl-green">${Number(kpis.avg_latency_ms || 0).toFixed(1)} ms</strong>
                            </div>
                            ${sparkLat}
                        </div>
                        <span class="fl-kpi-sub">FL LightGBM + Mule RF + SHAP</span>
                    </div>
                </div>

                <!-- MIDDLE ROW: RISK DONUT + VOLUME/ALERTS TIMELINE + FL MODEL BREAKDOWN -->
                <div class="ov-mid-grid">
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Alerts by Risk Level</h3>
                                <p class="fl-sub">Risk tier distribution for selected session</p>
                            </div>
                        </div>
                        ${donutSvg}
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Events &amp; Alerts Over Time</h3>
                                <p class="fl-sub">Chronological FL detections across session buckets</p>
                            </div>
                            <span class="fl-pill fl-pill-green">FEATURE-MATCHED FL</span>
                        </div>
                        ${volumeAreaSvg}
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Model &amp; Bank Breakdown</h3>
                                <p class="fl-sub">Exact feature-matched routing across APP, NPA &amp; MULE</p>
                            </div>
                        </div>
                        <div class="ov-bars-list">
                            ${models
                                .map(
                                    (m) => `
                                <div class="ov-prog-item">
                                    <div class="ov-prog-head">
                                        <strong class="fl-mono">${esc(m.detector)} · ${esc(m.model_version)}</strong>
                                        <span class="fl-mono fl-xs">${m.events} ev · ${m.flagged_alerts} alerts (${m.flag_rate_pct}%)</span>
                                    </div>
                                    <div class="ov-prog-track">
                                        <div class="ov-prog-fill" style="width:${Math.max(4, m.share_pct)}%; background:${m.detector === "APP" ? "#38bdf8" : m.detector === "NPA" ? "#42d392" : "#a78bfa"}"></div>
                                    </div>
                                    <div class="fl-xs fl-muted fl-mono">${m.feature_count} trained features · th=${m.operating_threshold} · avg ${m.avg_latency_ms} ms</div>
                                </div>
                            `
                                )
                                .join("")}
                            ${
                                banks.length
                                    ? `<div class="ov-bank-strip">
                                        ${banks
                                            .map(
                                                (b) =>
                                                    `<div class="ov-bank-chip"><span class="fl-mono">${esc(b.bank_id)}</span><strong class="fl-mono">${b.events} ev / ${b.alerts} alt</strong></div>`
                                            )
                                            .join("")}
                                       </div>`
                                    : ""
                            }
                        </div>
                    </section>
                </div>

                <!-- LOWER ANALYTICS ROW: RECENT FLAGGED ALERTS + RISK SCORE TREND + ALERTS PER SESSION -->
                <div class="ov-mid-grid">
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Recent Flagged Alerts</h3>
                                <p class="fl-sub">Events exceeding calibrated APP / NPA / MULE thresholds</p>
                            </div>
                            <span class="fl-pill fl-pill-red">${recentAlerts.length} SHOWN</span>
                        </div>
                        <div class="table-container fl-table-scroll">
                            <table>
                                <thead><tr><th>Entity</th><th>Model</th><th>Risk</th><th>Score</th></tr></thead>
                                <tbody>
                                    ${
                                        recentAlerts.length
                                            ? recentAlerts
                                                  .slice(0, 7)
                                                  .map(
                                                      (a) => `
                                                <tr>
                                                    <td class="fl-mono fl-xs">${esc(a.entity_id)}</td>
                                                    <td><span class="fl-pill fl-pill-neutral">${esc(a.detector)}</span></td>
                                                    <td><span class="fl-pill fl-pill-${riskTone(a.risk_level)}">${esc(a.risk_level)}</span></td>
                                                    <td class="fl-mono">${a.risk_score_pct.toFixed(1)}%</td>
                                                </tr>
                                            `
                                                  )
                                                  .join("")
                                            : `<tr><td colspan="4" class="fl-muted" style="text-align:center;">No flagged alerts in this session slice.</td></tr>`
                                    }
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Risk Score Trend</h3>
                                <p class="fl-sub">Mean FL risk probability (%) over selected session</p>
                            </div>
                        </div>
                        ${riskTrendSvg}
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Flagged Alerts per Stream Session</h3>
                                <p class="fl-sub">Comparison across previous sessions (green = selected)</p>
                            </div>
                        </div>
                        ${sessionCompareBars}
                    </section>
                </div>

                <!-- PREVIOUS STREAM SESSIONS HISTORY TABLE (CLICK TO INSPECT ANY SESSION) -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <div>
                            <h3>Previous Stream Sessions (${sessions.length})</h3>
                            <p class="fl-sub">Click any session row to inspect its charts, alerts, and FL model breakdown above</p>
                        </div>
                        <span class="fl-pill fl-pill-neutral">SQLITE SESSION HISTORY</span>
                    </div>
                    <div class="table-container fl-table-scroll">
                        <table>
                            <thead>
                                <tr>
                                    <th>Session</th>
                                    <th>Status</th>
                                    <th>Started (UTC)</th>
                                    <th>Mode</th>
                                    <th>Events (APP / NPA / MULE)</th>
                                    <th>Flagged Alerts</th>
                                    <th>High/Crit</th>
                                    <th>Avg Risk</th>
                                    <th>Avg Latency</th>
                                    <th>Active Models</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${
                                    sessions.length
                                        ? sessions
                                              .map(
                                                  (s) => `
                                            <tr class="ov-session-row ${s.session_id === d.selected_session_id ? "fl-row-highlight" : ""}" data-pick-session="${esc(s.session_id)}">
                                                <td class="fl-mono"><strong>${esc(s.label)}</strong><div class="fl-xs fl-muted">${esc(s.session_id)}</div></td>
                                                <td><span class="fl-pill fl-pill-${s.status === "running" ? "green" : "neutral"}">${esc(s.status.toUpperCase())}</span></td>
                                                <td class="fl-mono fl-xs">${esc(fmtTime(s.started_at))}</td>
                                                <td class="fl-mono fl-xs">${esc(s.source_mode)}</td>
                                                <td class="fl-mono">${s.total_events} (${s.app_events} / ${s.npa_events} / ${s.mule_events ?? 0})</td>
                                                <td class="fl-mono fl-amber">${s.flagged_alerts}</td>
                                                <td class="fl-mono fl-red">${s.high_critical_alerts}</td>
                                                <td class="fl-mono">${s.avg_risk_score.toFixed(1)}%</td>
                                                <td class="fl-mono">${s.avg_latency_ms.toFixed(1)} ms</td>
                                                <td class="fl-mono fl-xs">${esc(s.app_model_version)} · ${esc(s.npa_model_version)} · ${esc(s.mule_model_version || "SAFARI_MULE_RF_v1")}</td>
                                            </tr>
                                        `
                                              )
                                              .join("")
                                        : `<tr><td colspan="10" class="fl-muted" style="text-align:center;">No stream sessions yet.</td></tr>`
                                }
                            </tbody>
                        </table>
                    </div>
                </section>

                <!-- LATEST SCORED EVENTS IN SELECTED SESSION -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <div>
                            <h3>Session Event Monitoring Feed</h3>
                            <p class="fl-sub">Latest ${recentEvents.length} scored entries from selected stream session</p>
                        </div>
                    </div>
                    <div class="table-container fl-table-scroll">
                        <table>
                            <thead><tr><th>Event ID</th><th>Time</th><th>Type</th><th>Entity</th><th>Routed Model</th><th>Probability</th><th>Risk</th><th>Latency</th></tr></thead>
                            <tbody>
                                ${
                                    recentEvents.length
                                        ? recentEvents
                                              .map(
                                                  (ev) => `
                                            <tr>
                                                <td class="fl-mono fl-xs">${esc(ev.event_id.slice(0, 13))}…</td>
                                                <td class="fl-mono fl-xs">${esc(fmtTime(ev.received_at))}</td>
                                                <td class="fl-mono fl-xs">${esc(ev.event_type)}</td>
                                                <td class="fl-mono fl-xs">${esc(ev.entity_id)}</td>
                                                <td class="fl-mono fl-xs">${esc(ev.detector)} · ${esc(ev.model_version)}</td>
                                                <td class="fl-mono">${ev.risk_score_pct.toFixed(2)}%</td>
                                                <td><span class="fl-pill fl-pill-${riskTone(ev.risk_level)}">${esc(ev.risk_level)}</span></td>
                                                <td class="fl-mono">${ev.latency_ms.toFixed(1)} ms</td>
                                            </tr>
                                        `
                                              )
                                              .join("")
                                        : `<tr><td colspan="8" class="fl-muted" style="text-align:center;">No events recorded in this session.</td></tr>`
                                }
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>
        `;

        document.getElementById("ovSessionSelect")?.addEventListener("change", (e) => {
            void loadOverviewAnalytics(e.target.value, ovState.domain);
        });
        document.getElementById("ovDomainSelect")?.addEventListener("change", (e) => {
            void loadOverviewAnalytics(ovState.selectedSession, e.target.value);
        });
        document.getElementById("ovRunSampleBtn")?.addEventListener("click", () => void runSampleFlSession());
        document.getElementById("ovRefreshBtn")?.addEventListener("click", () => void loadOverviewAnalytics());
        document.getElementById("ovGoLiveBtn")?.addEventListener("click", () => {
            window.location.hash = "#live-simulation";
            window.SafariFLPages?.switchView("live");
        });
        root.querySelectorAll("[data-pick-session]").forEach((row) => {
            row.addEventListener("click", () => {
                const sid = row.getAttribute("data-pick-session");
                if (sid) void loadOverviewAnalytics(sid, ovState.domain);
            });
        });
    }

    window.SafariOverview = {
        loadOverviewAnalytics,
        renderOverview,
    };
})();
