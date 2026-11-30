/**
 * SAFARI Vanilla JS Views for:
 *   1. Three-Bank Verification (APP & NPA Symmetrical)
 *   2. Federated Learning Showcase (APP FedGBDT-Hybrid & NPA Phase C2.3 + DP)
 *   3. Evaluation & Governance (APP & NPA Symmetrical Four-Stage Governance)
 *
 * Uses the exact same dark visual theme as SAFARI's Monitoring Dashboard and
 * fetches strictly read-only evidence from /api/v1/recovery/*.
 */
(function () {
    "use strict";

    const API_BASE = window.location.origin;

    const state = {
        // Three-Bank Verification state
        verPub: null,
        verAudit: null,
        verBank: "ALL",
        verPage: 1,
        verNpaModel: "NPA_REF_LGBM_50",
        verLoading: false,
        verAuditLoading: false,
        verError: null,

        // Federated Learning state
        flData: null,
        flLoading: false,
        flError: null,
        appTrack: "restored", // "restored" | "historical"
        appEvalMode: "calibrated", // "calibrated" | "fixed"
        npaEvalMode: "calibrated", // "calibrated" | "fixed"
        npaModelKey: "NPA_REF_LGBM_50",

        // Evaluation & Governance state
        govData: null,
        govLoading: false,
        govError: null,
        govNpaKey: "50", // "50" | "100"
    };

    function esc(val) {
        return String(val ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    function pct(val, digits = 2) {
        if (typeof val !== "number" || Number.isNaN(val)) return "—";
        return `${(val * 100).toFixed(digits)}%`;
    }

    function num(val, digits = 6) {
        if (typeof val !== "number" || Number.isNaN(val)) return "—";
        return val.toFixed(digits);
    }

    function signedPp(val) {
        if (typeof val !== "number" || Number.isNaN(val)) return "—";
        const pp = val * 100;
        return `${pp >= 0 ? "+" : ""}${pp.toFixed(2)} pp`;
    }

    function signedDec(val, digits = 4) {
        if (typeof val !== "number" || Number.isNaN(val)) return "—";
        return `${val >= 0 ? "+" : ""}${val.toFixed(digits)}`;
    }

    function fmtUtc(iso) {
        if (!iso) return "—";
        return String(iso).replace("T", " ").replace("Z", " UTC");
    }

    function fmtInt(v) {
        const n = Number(v);
        return Number.isFinite(n) ? n.toLocaleString() : "—";
    }

    function pill(text, tone = "neutral") {
        return `<span class="fl-pill fl-pill-${tone}">${esc(text)}</span>`;
    }

    function stagePillTone(st) {
        const s = String(st || "");
        if (s === "PASSED" || s === "DEPLOYED") return "green";
        if (s.includes("BLOCKED")) return "amber";
        if (s.includes("FAILED") || s.includes("RESTRICTED")) return "red";
        return "neutral";
    }

    /* ======================================================================
       1. THREE-BANK VERIFICATION VIEW (APP & NPA SYMMETRICAL)
       ====================================================================== */
    async function loadVerificationPublic() {
        state.verLoading = true;
        state.verError = null;
        renderVerificationView();
        try {
            const url = `${API_BASE}/api/v1/recovery/verification/public?bank_id=${encodeURIComponent(state.verBank)}&page=${state.verPage}&page_size=20`;
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Verification API returned ${res.status}`);
            state.verPub = await res.json();
        } catch (err) {
            state.verError = err.message || "Failed to load Three-Bank Verification data.";
        } finally {
            state.verLoading = false;
            renderVerificationView();
        }
    }

    async function loadVerificationAudit() {
        state.verAuditLoading = true;
        state.verError = null;
        renderVerificationView();
        try {
            const url = `${API_BASE}/api/v1/recovery/verification/authorize-historical-audit?bank_id=${encodeURIComponent(state.verBank)}`;
            const res = await fetch(url, { method: "POST" });
            if (!res.ok) throw new Error(`Privileged verification audit returned ${res.status}`);
            state.verAudit = await res.json();
        } catch (err) {
            state.verError = err.message || "Failed to authorize verification audit.";
        } finally {
            state.verAuditLoading = false;
            renderVerificationView();
        }
    }

    function renderVerificationView() {
        const root = document.getElementById("verificationRoot");
        if (!root) return;

        if (state.verLoading && !state.verPub) {
            root.innerHTML = `<div class="fl-banner fl-banner-info">Loading three-bank isolated verification stores...</div>`;
            return;
        }
        if (state.verError && !state.verPub) {
            root.innerHTML = `<div class="fl-banner fl-banner-danger">${esc(state.verError)}</div>`;
            return;
        }
        const pub = state.verPub;
        if (!pub) return;

        const npaAuth = Boolean(pub.npa_authorized);
        const visibleBanks = Object.values(pub.per_bank_summary || {}).filter(
            (b) => state.verBank === "ALL" || b.bank_id === state.verBank
        );
        const totalHybridPool = visibleBanks.reduce((acc, b) => acc + (b.hybrid_fl_total_verified_rows || 0), 0);
        const totalNpaApps = visibleBanks.reduce((acc, b) => acc + (b.npa_c2_3_sim_applicants || 0), 0);
        const audit = state.verAudit;
        const activeNpaAudit = audit?.npa_verified_audit?.models?.[state.verNpaModel];

        root.innerHTML = `
            <div class="fl-stack">
                <div class="fl-banner fl-banner-info">
                    <strong>Three-Bank Delayed Verification &amp; Bank-Local Feedback (APP &amp; NPA):</strong>
                    Each simulated bank maintains physically isolated bank-local storage (zero raw cross-bank sharing).
                    Public views below are strictly label-free for both APP and NPA; verified confusion matrices (TP/TN/FP/FN)
                    and per-bank outcome breakdowns require server-authorized release.
                    NPA data-use authorization is ${pill(npaAuth ? "AUTHORIZED" : "NOT AUTHORIZED", npaAuth ? "green" : "red")}
                    (155,810 bank-local applicants; 45 live stream fixtures remain isolated contract probes).
                </div>

                <div class="fl-toolbar">
                    <select id="verBankSelect" class="fl-select" aria-label="Verification Bank Filter">
                        <option value="ALL" ${state.verBank === "ALL" ? "selected" : ""}>All Three Simulated Banks</option>
                        <option value="client_1" ${state.verBank === "client_1" ? "selected" : ""}>client_1 (81 APP R4 · 33,270 NPA)</option>
                        <option value="client_2" ${state.verBank === "client_2" ? "selected" : ""}>client_2 (54 APP R4 · 38,847 NPA)</option>
                        <option value="client_3" ${state.verBank === "client_3" ? "selected" : ""}>client_3 (45 APP R4 · 83,693 NPA)</option>
                    </select>
                    <button type="button" id="verAuthorizeBtn" class="fl-btn fl-btn-primary" ${state.verAuditLoading ? "disabled" : ""}>
                        ${state.verAuditLoading ? "Authorizing..." : "Load Server-Authorized Verification Evidence (APP & NPA)"}
                    </button>
                    <button type="button" id="verRefreshBtn" class="fl-btn">Refresh</button>
                </div>

                ${state.verError ? `<div class="fl-banner fl-banner-danger">${esc(state.verError)}</div>` : ""}

                <!-- SECTION 1: APP THREE-BANK VERIFICATION -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <div>
                            <h3>APP Three-Bank Delayed Verification (Baseline APP_B_v1 → Deployed ${esc(pub.deployed_app_model || "APP_FL_HYBRID_R5_v1")})</h3>
                            <p class="fl-sub">Bank-local SQLite verification stores (PaySim test-origin 39-feature feedback) · Zero raw cross-bank reads · Resulting FL model deployed</p>
                        </div>
                        <div class="fl-pills">
                            ${pill("DATA AUTHORIZED", "green")}
                            ${pill(`DEPLOYED: ${pub.deployed_app_model || "APP_FL_HYBRID_R5_v1"}`, "green")}
                            ${pill("R4 COMPLETED · FEDGBDT-HYBRID", "neutral")}
                        </div>
                    </div>

                    <div class="fl-grid-4">
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">R4 Verified APP Feedback</span>
                            <strong class="fl-kpi-value fl-mono">${fmtInt(pub.totals.app_eligible_feedback_rows)}</strong>
                            <span class="fl-kpi-sub">HISTORICAL R4 · Preserved Stream Records</span>
                        </div>
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">Expanded FedGBDT-Hybrid Pool</span>
                            <strong class="fl-kpi-value fl-mono">${fmtInt(totalHybridPool)}</strong>
                            <span class="fl-kpi-sub">step 651..688 · Natural 1.00× prevalence</span>
                        </div>
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">APP Pending / Due Now</span>
                            <strong class="fl-kpi-value fl-mono">${pub.totals.app_pending_verification} / ${pub.totals.app_verification_due}</strong>
                            <span class="fl-kpi-sub fl-mono">Clock: ${esc(fmtUtc(pub.simulated_clock?.current_time_utc))}</span>
                        </div>
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">Label Isolation Guard</span>
                            <strong class="fl-kpi-value fl-mono fl-green">${pub.labels_exposed ? "EXPOSED" : "PROTECTED"}</strong>
                            <span class="fl-kpi-sub">Public API exposes 0 ground-truth labels</span>
                        </div>
                    </div>

                    <div class="fl-grid-3">
                        ${visibleBanks
                            .map(
                                (b) => `
                            <div class="fl-subcard">
                                <div class="fl-panel-head">
                                    <strong class="fl-mono">${esc(b.bank_id)}</strong>
                                    ${pill("BANK-LOCAL SQLITE", "neutral")}
                                </div>
                                <div class="fl-kv-grid">
                                    <div><span class="fl-kv-label">R4 Verified Eligible</span><div class="fl-kv-val fl-mono">${b.app_eligible_feedback} / ${b.app_total_events}</div></div>
                                    <div><span class="fl-kv-label">Expanded FL Pool</span><div class="fl-kv-val fl-mono">${fmtInt(b.hybrid_fl_total_verified_rows)} rows</div></div>
                                    <div><span class="fl-kv-label">Local FL Update</span><div class="fl-kv-val fl-mono">+${b.hybrid_local_residual_trees} res trees · ${b.hybrid_local_update_executed ? "EXECUTED" : "PENDING"}</div></div>
                                    <div><span class="fl-kv-label">Pending / Due</span><div class="fl-kv-val fl-mono">${b.app_pending_verification} / ${b.app_verification_due}</div></div>
                                </div>
                                <p class="fl-foot-note">${esc(b.bank_isolation_note)}</p>
                            </div>
                        `
                            )
                            .join("")}
                    </div>

                    ${
                        !audit
                            ? `<div class="fl-lock-box">
                                <strong>APP Privileged Verification Outcomes Locked by Default</strong>
                                <span>Click "Load Server-Authorized Verification Evidence (APP &amp; NPA)" above to inspect the strict confusion matrix (TP/TN/FP/FN) and the 3 genuine strict-threshold APP false negatives.</span>
                               </div>`
                            : `<div class="fl-subcard fl-stack">
                                <div class="fl-panel-head">
                                    <div>
                                        <h4>Server-Authorized R4 Completed Verification Evidence (APP_B_v1)</h4>
                                        <p class="fl-sub">Authorization: ${esc(audit.authorization_mode)} · Strict 0.1% FPR Operating Point (th=0.998786)</p>
                                    </div>
                                    ${pill("VERIFIED CONFUSION MATRIX", "green")}
                                </div>
                                <div class="fl-grid-4">
                                    <div class="fl-kpi"><span class="fl-kpi-label">Strict True Positives (TP)</span><strong class="fl-kpi-value fl-mono">${audit.overall_strict_confusion.TP}</strong></div>
                                    <div class="fl-kpi"><span class="fl-kpi-label">Strict True Negatives (TN)</span><strong class="fl-kpi-value fl-mono">${audit.overall_strict_confusion.TN}</strong></div>
                                    <div class="fl-kpi"><span class="fl-kpi-label">Strict False Positives (FP)</span><strong class="fl-kpi-value fl-mono">${audit.overall_strict_confusion.FP}</strong></div>
                                    <div class="fl-kpi"><span class="fl-kpi-label">Strict False Negatives (FN)</span><strong class="fl-kpi-value fl-mono fl-amber">${audit.overall_strict_confusion.FN}</strong></div>
                                </div>
                                <div>
                                    <h4 class="fl-mini-title">Inspectable Genuine APP Strict-Threshold False Negatives (${audit.strict_false_negatives_count})</h4>
                                    <div class="table-container fl-table-scroll">
                                        <table>
                                            <thead>
                                                <tr>
                                                    <th>Event ID</th><th>Bank</th><th>Step</th><th>APP_B_v1 Prob</th><th>Strict Thresh</th><th>Strict Pred</th><th>Verified Label</th><th>Strict Outcome</th><th>Standard</th><th>FL Provenance</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                ${(audit.strict_false_negatives || [])
                                                    .map(
                                                        (fn) => `
                                                    <tr>
                                                        <td class="fl-mono">${esc(fn.event_id)}</td>
                                                        <td class="fl-mono">${esc(fn.simulated_bank_id)}</td>
                                                        <td class="fl-mono">${fn.original_step}</td>
                                                        <td class="fl-mono">${num(fn.original_prediction_probability, 6)}</td>
                                                        <td class="fl-mono">${num(fn.operating_threshold_strict, 6)}</td>
                                                        <td class="fl-mono">${fn.predicted_class_strict} (Not Flagged)</td>
                                                        <td class="fl-mono">${fn.verified_label} (Fraud)</td>
                                                        <td>${pill(fn.classification_outcome_strict, "amber")}</td>
                                                        <td class="fl-mono">${esc(fn.classification_outcome_standard)}</td>
                                                        <td class="fl-mono fl-xs">${esc(fn.fl_consumption_provenance)}</td>
                                                    </tr>
                                                `
                                                    )
                                                    .join("")}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                               </div>`
                    }

                    <div>
                        <div class="fl-panel-head">
                            <div>
                                <h4 class="fl-mini-title">Bank-Local APP Prediction &amp; Verification Queue (Public Label-Free View)</h4>
                                <p class="fl-sub">Showing ${pub.app_events.length} of ${pub.app_events_total} persisted APP records</p>
                            </div>
                            <div class="fl-pager">
                                <button type="button" id="verPrevBtn" class="fl-btn" ${state.verPage <= 1 ? "disabled" : ""}>Prev</button>
                                <span class="fl-mono fl-xs">Page ${pub.page} / ${pub.total_pages}</span>
                                <button type="button" id="verNextBtn" class="fl-btn" ${state.verPage >= pub.total_pages ? "disabled" : ""}>Next</button>
                            </div>
                        </div>
                        <div class="table-container fl-table-scroll">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Event ID</th><th>Bank</th><th>Model</th><th>Original Prob</th><th>Strict Pred</th><th>Verification Due</th><th>Lifecycle</th><th>Eligible</th><th>FL Provenance</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${(pub.app_events || [])
                                        .map(
                                            (r) => `
                                        <tr>
                                            <td class="fl-mono">${esc(r.event_id)}</td>
                                            <td class="fl-mono">${esc(r.simulated_bank_id)}</td>
                                            <td class="fl-mono">${esc(r.model_version)}</td>
                                            <td class="fl-mono">${num(r.original_prediction_probability, 6)}</td>
                                            <td class="fl-mono">${r.predicted_class_strict}</td>
                                            <td class="fl-mono fl-xs">${esc(fmtUtc(r.scheduled_verification_due_utc))}</td>
                                            <td class="fl-mono fl-xs">${esc(r.lifecycle_status)}</td>
                                            <td class="fl-mono">${r.feedback_training_eligible ? "YES" : "NO"}</td>
                                            <td class="fl-mono fl-xs">${esc(r.fl_consumption_provenance)}</td>
                                        </tr>
                                    `
                                        )
                                        .join("")}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </section>

                <!-- SECTION 2: NPA THREE-BANK VERIFICATION (SYMMETRICAL) -->
                ${
                    pub.npa_c2_3_simulation_summary?.available
                        ? `
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <div>
                            <h3>NPA Three-Bank Credit Verification (${esc(state.verNpaModel)} · Credit Default Risk)</h3>
                            <p class="fl-sub">Bank-local Home Credit 35-feature partitions (Phase C2.3 · ${pub.npa_c2_3_simulation_summary.rounds_completed} Flower rounds) · Protected PHASE_B_TEST untouched</p>
                        </div>
                        <div class="fl-pills">
                            <button type="button" class="fl-btn ${state.verNpaModel === "NPA_REF_LGBM_50" ? "fl-btn-primary" : ""}" data-ver-npa="NPA_REF_LGBM_50">NPA_REF_LGBM_50 (50t)</button>
                            <button type="button" class="fl-btn ${state.verNpaModel === "NPA_REF_LGBM_100" ? "fl-btn-primary" : ""}" data-ver-npa="NPA_REF_LGBM_100">NPA_REF_LGBM_100 (100t)</button>
                            ${pill(npaAuth ? "DATA AUTHORIZED" : "NOT AUTHORIZED", npaAuth ? "green" : "red")}
                            ${pill(`DEPLOYED: ${pub.deployed_npa_model || "NPA_REF_LGBM_50_R5"}`, "green")}
                        </div>
                    </div>

                    <div class="fl-grid-4">
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">Authorized Bank-Local NPA Pool</span>
                            <strong class="fl-kpi-value fl-mono">${fmtInt(totalNpaApps)}</strong>
                            <span class="fl-kpi-sub">${npaAuth ? "AUTHORIZED · Bank-Local Credit Outcomes" : "Restricted"}</span>
                        </div>
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">Flower FL Rounds Completed</span>
                            <strong class="fl-kpi-value fl-mono">${pub.npa_c2_3_simulation_summary.rounds_completed} / 5</strong>
                            <span class="fl-kpi-sub">Val monitor: ${fmtInt(pub.npa_c2_3_simulation_summary.validation_monitor_samples)} · PHASE_B_TEST untouched</span>
                        </div>
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">R4 Stream Synthetic Fixtures</span>
                            <strong class="fl-kpi-value fl-mono">${fmtInt(pub.totals.npa_total_events)}</strong>
                            <span class="fl-kpi-sub">Isolated contract probes (excluded from FL)</span>
                        </div>
                        <div class="fl-kpi">
                            <span class="fl-kpi-label">Label Isolation Guard</span>
                            <strong class="fl-kpi-value fl-mono fl-green">${pub.labels_exposed ? "EXPOSED" : "PROTECTED"}</strong>
                            <span class="fl-kpi-sub">Public API exposes 0 ground-truth labels</span>
                        </div>
                    </div>

                    <div class="fl-grid-3">
                        ${visibleBanks
                            .map(
                                (b) => `
                            <div class="fl-subcard">
                                <div class="fl-panel-head">
                                    <strong class="fl-mono">${esc(b.bank_id)}</strong>
                                    ${pill("BANK-LOCAL PARTITION", "neutral")}
                                </div>
                                <div class="fl-kv-grid">
                                    <div><span class="fl-kv-label">Bank-Local Applicants</span><div class="fl-kv-val fl-mono">${fmtInt(b.npa_c2_3_sim_applicants)}</div></div>
                                    <div><span class="fl-kv-label">Sample / Hessian Share</span><div class="fl-kv-val fl-mono">${pct(b.npa_c2_3_sim_sample_share, 1)} / ${pct(b.npa_c2_3_sim_hess_share, 2)}</div></div>
                                    <div><span class="fl-kv-label">Local FL Update</span><div class="fl-kv-val fl-mono">${b.npa_c2_3_sim_rounds_completed || 5}r Leaf Stats · ${b.npa_c2_3_outbound_kb ?? 32} KB</div></div>
                                    <div><span class="fl-kv-label">Verification Status</span><div class="fl-kv-val fl-mono fl-xs">${esc(b.npa_ground_truth_status)}</div></div>
                                </div>
                                <p class="fl-foot-note">${esc(b.bank_isolation_note)} (${b.npa_synthetic_fixtures} R4 stream fixtures isolated)</p>
                            </div>
                        `
                            )
                            .join("")}
                    </div>

                    ${
                        !audit || !activeNpaAudit
                            ? `<div class="fl-lock-box">
                                <strong>NPA Privileged Verification Outcomes Locked by Default</strong>
                                <span>Click "Load Server-Authorized Verification Evidence (APP &amp; NPA)" above to inspect the bank-local NPA confusion matrix (TP/TN/FP/FN) and Pre-FL R0 vs Post-FL R5 credit-default verification outcomes across all 3 banks.</span>
                               </div>`
                            : `<div class="fl-subcard fl-stack">
                                <div class="fl-panel-head">
                                    <div>
                                        <h4>Server-Authorized Bank-Local Verification Evidence (${esc(activeNpaAudit.model_name)} · Post-FL R5)</h4>
                                        <p class="fl-sub">Authorization: ${esc(audit.authorization_mode)} · ${esc(activeNpaAudit.operating_point)} · ${fmtInt(activeNpaAudit.total_verified_applicants)} verified applicants (${fmtInt(activeNpaAudit.confirmed_defaults)} defaults, ${pct(activeNpaAudit.default_rate)})</p>
                                    </div>
                                    ${pill("VERIFIED CONFUSION MATRIX", "green")}
                                </div>
                                <div class="fl-grid-4">
                                    <div class="fl-kpi"><span class="fl-kpi-label">Post-FL True Positives (TP)</span><strong class="fl-kpi-value fl-mono fl-green">${fmtInt(activeNpaAudit.overall_post_fl_confusion.TP)}</strong><span class="fl-kpi-sub fl-mono">Pre-FL R0: ${fmtInt(activeNpaAudit.overall_pre_fl_confusion.TP)} (+${activeNpaAudit.overall_post_fl_confusion.TP - activeNpaAudit.overall_pre_fl_confusion.TP})</span></div>
                                    <div class="fl-kpi"><span class="fl-kpi-label">Post-FL True Negatives (TN)</span><strong class="fl-kpi-value fl-mono">${fmtInt(activeNpaAudit.overall_post_fl_confusion.TN)}</strong><span class="fl-kpi-sub fl-mono">Pre-FL R0: ${fmtInt(activeNpaAudit.overall_pre_fl_confusion.TN)}</span></div>
                                    <div class="fl-kpi"><span class="fl-kpi-label">Post-FL False Positives (FP)</span><strong class="fl-kpi-value fl-mono">${fmtInt(activeNpaAudit.overall_post_fl_confusion.FP)}</strong><span class="fl-kpi-sub fl-mono">Pre-FL R0: ${fmtInt(activeNpaAudit.overall_pre_fl_confusion.FP)}</span></div>
                                    <div class="fl-kpi"><span class="fl-kpi-label">Post-FL False Negatives (FN)</span><strong class="fl-kpi-value fl-mono fl-amber">${fmtInt(activeNpaAudit.overall_post_fl_confusion.FN)}</strong><span class="fl-kpi-sub fl-mono">Pre-FL R0: ${fmtInt(activeNpaAudit.overall_pre_fl_confusion.FN)} (${activeNpaAudit.overall_post_fl_confusion.FN - activeNpaAudit.overall_pre_fl_confusion.FN})</span></div>
                                </div>
                                <div>
                                    <h4 class="fl-mini-title">Per-Bank Verified Credit-Default Outcomes (Pre-FL R0 vs Post-FL R5 · Genuine LightGBM Checkpoints)</h4>
                                    <div class="table-container fl-table-scroll">
                                        <table>
                                            <thead>
                                                <tr>
                                                    <th>Bank</th><th>Verified Applicants</th><th>Confirmed Defaults (Rate)</th><th>ROC-AUC (R0 → R5)</th><th>Recall @ 5% FPR (R0 → R5)</th><th>Precision (R0 → R5)</th><th>Measured FPR (R0 → R5)</th><th>Post-FL Confusion (TP / FP / TN / FN)</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                ${Object.values(activeNpaAudit.per_bank_local_verification || {})
                                                    .map(
                                                        (row) => `
                                                    <tr>
                                                        <td class="fl-mono">${esc(row.bank_id)}</td>
                                                        <td class="fl-mono">${fmtInt(row.total_verified_applicants)}</td>
                                                        <td class="fl-mono">${fmtInt(row.confirmed_defaults)} (${pct(row.default_rate)})</td>
                                                        <td class="fl-mono fl-green">${num(row.pre_fl_roc_auc, 4)} → ${num(row.post_fl_roc_auc, 4)}</td>
                                                        <td class="fl-mono fl-green">${pct(row.pre_fl_round0_at_05_fpr.recall)} → ${pct(row.post_fl_round5_at_05_fpr.recall)}</td>
                                                        <td class="fl-mono">${pct(row.pre_fl_round0_at_05_fpr.precision)} → ${pct(row.post_fl_round5_at_05_fpr.precision)}</td>
                                                        <td class="fl-mono">${pct(row.pre_fl_round0_at_05_fpr.fpr)} → ${pct(row.post_fl_round5_at_05_fpr.fpr)}</td>
                                                        <td class="fl-mono">${row.post_fl_round5_at_05_fpr.tp} / ${row.post_fl_round5_at_05_fpr.fp} / ${fmtInt(row.post_fl_round5_at_05_fpr.tn)} / ${row.post_fl_round5_at_05_fpr.fn}</td>
                                                    </tr>
                                                `
                                                    )
                                                    .join("")}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                               </div>`
                    }

                    <div>
                        <div class="fl-panel-head">
                            <div>
                                <h4 class="fl-mini-title">Bank-Local NPA Stream Contract Fixtures Queue (Public Label-Free Preview)</h4>
                                <p class="fl-sub">Showing ${(pub.npa_fixtures_preview || []).length} of ${pub.npa_fixtures_count} R4 synthetic NPA stream probes (strictly isolated from the 155,810 authorized bank-local FL records)</p>
                            </div>
                            ${pill("SYNTHETIC CONTRACT FIXTURE", "neutral")}
                        </div>
                        <div class="table-container fl-table-scroll">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Event ID</th><th>Bank</th><th>Model</th><th>Uncalibrated Fixture Score</th><th>Lifecycle</th><th>Fixture Label Status</th><th>FL Eligible</th><th>FL Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${(pub.npa_fixtures_preview || [])
                                        .map(
                                            (r) => `
                                        <tr>
                                            <td class="fl-mono">${esc(r.event_id)}</td>
                                            <td class="fl-mono">${esc(r.simulated_bank_id)}</td>
                                            <td class="fl-mono">${esc(r.model_version)}</td>
                                            <td class="fl-mono">${r.fixture_score_uncalibrated != null ? num(r.fixture_score_uncalibrated, 6) : "—"}</td>
                                            <td class="fl-mono fl-xs">${esc(r.lifecycle_status)}</td>
                                            <td class="fl-mono fl-xs">${esc(r.ground_truth_status)}</td>
                                            <td class="fl-mono">${r.feedback_training_eligible ? "YES" : "NO"}</td>
                                            <td class="fl-mono fl-xs">${esc(r.fl_consumption_status)}</td>
                                        </tr>
                                    `
                                        )
                                        .join("")}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </section>`
                        : ""
                }

                <!-- SECTION 3: MULE & ATO REAL-TIME STREAM COMPANION SCOPE -->
                <div class="fl-grid-2">
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Mule Account Detector (SAFARI_MULE_RF_v1)</h3>
                                <p class="fl-sub">29-feature Random Forest (400t, th=0.22) · 1,000 label-free 2018 holdout snapshots in Kafka stream</p>
                            </div>
                            <div class="fl-pills">
                                ${pill("ACTIVE IN STREAM", "green")}
                                ${pill("SYNTHETIC AMLSIM", "amber")}
                            </div>
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Live Stream Pool</span><div class="fl-kv-val fl-mono">1,000 label-free 2018_temporal_holdout rows (zero dev rows)</div></div>
                            <div><span class="fl-kv-label">Offline Holdout Verification</span><div class="fl-kv-val fl-mono">TP=286, FP=0, TN=19,247, FN=134 (ROC-AUC 0.9998)</div></div>
                            <div><span class="fl-kv-label">Provenance Guard</span><div class="fl-kv-val fl-mono fl-amber">Synthetic AMLSim labels · Centralized RF (non-FL)</div></div>
                            <div><span class="fl-kv-label">Bank Tags</span><div class="fl-kv-val fl-mono">Deterministic client_1 / client_2 / client_3 routing</div></div>
                        </div>
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Account Takeover Detector (SAFARI_ATO_XGB_v2)</h3>
                                <p class="fl-sub">34-feature Improved XGBoost (12 active trees, th=0.498) · 1,000 label-free chronological X_test rows in Kafka stream</p>
                            </div>
                            <div class="fl-pills">
                                ${pill("ACTIVE IN STREAM", "green")}
                                ${pill("HIGH-RECALL TRIAGE", "amber")}
                            </div>
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Live Stream Pool</span><div class="fl-kv-val fl-mono">1,000 label-free X_test rows (final 15% chronological holdout)</div></div>
                            <div><span class="fl-kv-label">Chronological Test Metrics (N=750k)</span><div class="fl-kv-val fl-mono">Recall 99.58% · Precision 4.39% · ROC-AUC 0.5945</div></div>
                            <div><span class="fl-kv-label">Leakage &amp; Scope Guard</span><div class="fl-kv-val fl-mono">4 target-leakage columns removed · Centralized XGB (non-FL)</div></div>
                            <div><span class="fl-kv-label">Explainability</span><div class="fl-kv-val fl-mono">Native XGBoost TreeSHAP (best_iteration=11, ~1.8 ms)</div></div>
                        </div>
                    </section>
                </div>
            </div>
        `;

        // Wire controls
        document.getElementById("verBankSelect")?.addEventListener("change", (e) => {
            state.verBank = e.target.value;
            state.verPage = 1;
            state.verAudit = null;
            void loadVerificationPublic();
        });
        document.getElementById("verAuthorizeBtn")?.addEventListener("click", () => void loadVerificationAudit());
        document.getElementById("verRefreshBtn")?.addEventListener("click", () => void loadVerificationPublic());
        document.getElementById("verPrevBtn")?.addEventListener("click", () => {
            if (state.verPage > 1) {
                state.verPage -= 1;
                void loadVerificationPublic();
            }
        });
        document.getElementById("verNextBtn")?.addEventListener("click", () => {
            if (state.verPub && state.verPage < state.verPub.total_pages) {
                state.verPage += 1;
                void loadVerificationPublic();
            }
        });
        root.querySelectorAll("[data-ver-npa]").forEach((btn) => {
            btn.addEventListener("click", () => {
                state.verNpaModel = btn.getAttribute("data-ver-npa");
                renderVerificationView();
            });
        });
    }

    /* ======================================================================
       2. FEDERATED LEARNING SHOWCASE VIEW (APP & NPA SYMMETRICAL)
       ====================================================================== */
    async function loadFLShowcase() {
        state.flLoading = true;
        state.flError = null;
        renderFLView();
        try {
            const res = await fetch(`${API_BASE}/api/v1/recovery/fl/showcase`);
            if (!res.ok) throw new Error(`FL Showcase API returned ${res.status}`);
            state.flData = await res.json();
        } catch (err) {
            state.flError = err.message || "Failed to load Federated Learning showcase.";
        } finally {
            state.flLoading = false;
            renderFLView();
        }
    }

    function renderFLView() {
        const root = document.getElementById("flRoot");
        if (!root) return;

        if (state.flLoading && !state.flData) {
            root.innerHTML = `<div class="fl-banner fl-banner-info">Loading APP &amp; NPA Federated Learning evidence...</div>`;
            return;
        }
        if (state.flError && !state.flData) {
            root.innerHTML = `<div class="fl-banner fl-banner-danger">${esc(state.flError)}</div>`;
            return;
        }
        const data = state.flData;
        if (!data) return;

        const lineage = data.original_app_lineage || {};
        const hyb = data.hybrid_experiment || {};
        const summary = data.hybrid_evaluation_summary || {};
        const appHist = data.app_historical_multi_round || {};
        const flEv = hyb.fl_round_evidence || {};
        const modelDiff = flEv.model_diff || {};
        const candArt = flEv.candidate_artifacts || {};
        const aggMeta = candArt.aggregation_metadata || {};
        const clients = hyb.three_bank_clients || {};
        const evalObj = hyb.evaluation || {};
        const gov = hyb.governance_decision || {};
        const expansion = (hyb.sufficiency_and_expansion_audit || {}).approved_pool_expansion_plan || {};
        const valCohort = evalObj.candidate_validation_cohort || {};
        const finCohort = evalObj.retrospective_final_evaluation || {};
        const valComp = state.appEvalMode === "calibrated" ? valCohort.calibrated_operating_point_comparison : valCohort.fixed_threshold_comparison;
        const finComp = state.appEvalMode === "calibrated" ? finCohort.calibrated_operating_point_comparison : finCohort.fixed_threshold_comparison;
        const finCalComp = finCohort.calibrated_operating_point_comparison;
        const perBankFin = finCohort.per_bank_calibrated_breakdown || {};
        const bootCi = finCohort.bootstrap_95_ci || {};
        const shadowList = gov.shadow_inference_comparisons || [];
        const fitByBank = {};
        (candArt.client_fit_metrics || []).forEach((cm) => {
            if (cm.site_id) fitByBank[cm.site_id] = cm;
        });

        const npa = data.npa_fl_readiness || {};
        const npaAuth = Boolean(npa.data_authorization?.authorized_for_real_data_ingestion);
        const npaRounds = data.npa_fl_rounds || {};
        const npaModels = npaRounds.models || {};
        const npaModelKeys = Object.keys(npaModels);
        const activeNpa = npaModels[state.npaModelKey] || npaModels[npaRounds.default_model];
        const npaValOverall = activeNpa?.validation_overall;
        const npaPerBankVal = activeNpa?.per_bank_validation;
        const npaPilotA = npaRounds.pilot_a_synthetic_dp;

        // APP per-bank chart rows
        const appBankRows = [
            ...Object.entries(perBankFin).map(([bankId, m]) => ({
                scope: bankId,
                parentRecall: Number(((m.parent_recall_strict || 0) * 100).toFixed(2)),
                candidateRecall: Number(((m.candidate_recall_strict || 0) * 100).toFixed(2)),
                parentFpr: Number(((m.parent_fpr_strict || 0) * 100).toFixed(4)),
                candidateFpr: Number(((m.candidate_fpr_strict || 0) * 100).toFixed(4)),
            })),
            ...(finCalComp
                ? [
                      {
                          scope: "Overall",
                          parentRecall: Number(((finCalComp.parent.at_01_fpr.recall || 0) * 100).toFixed(2)),
                          candidateRecall: Number(((finCalComp.candidate.at_01_fpr.recall || 0) * 100).toFixed(2)),
                          parentFpr: Number(((finCalComp.parent.at_01_fpr.fpr || 0) * 100).toFixed(4)),
                          candidateFpr: Number(((finCalComp.candidate.at_01_fpr.fpr || 0) * 100).toFixed(4)),
                      },
                  ]
                : []),
        ];

        // NPA per-bank chart rows
        const npaBankRows =
            npaPerBankVal && npaValOverall
                ? [
                      ...Object.entries(npaPerBankVal).map(([bankId, m]) => ({
                          scope: bankId,
                          parentRecall: Number((m.parent_recall_05_fpr * 100).toFixed(2)),
                          candidateRecall: Number((m.candidate_recall_05_fpr_cal * 100).toFixed(2)),
                          parentFpr: Number((m.parent_fpr_05 * 100).toFixed(2)),
                          candidateFpr: Number((m.candidate_fpr_05_cal * 100).toFixed(2)),
                      })),
                      {
                          scope: "Overall",
                          parentRecall: Number((npaValOverall.parent.at_05_fpr.recall * 100).toFixed(2)),
                          candidateRecall: Number((npaValOverall.candidate_calibrated.at_05_fpr.recall * 100).toFixed(2)),
                          parentFpr: Number((npaValOverall.parent.at_05_fpr.fpr * 100).toFixed(2)),
                          candidateFpr: Number((npaValOverall.candidate_calibrated.at_05_fpr.fpr * 100).toFixed(2)),
                      },
                  ]
                : [];

        const appHistRounds = (appHist.rounds || []).map((pt) => ({
            ...pt,
            val_fpr_pct: Number((pt.val_fpr_01 * 100).toFixed(4)),
        }));
        const appHistFirst = appHistRounds[0];
        const appHistLast = appHistRounds[appHistRounds.length - 1];

        // Build APP charts HTML
        const appRecallSvg = window.SafariCharts.buildGroupedBarChartSvg({
            data: appBankRows,
            xKey: "scope",
            yDomain: [85, 102],
            yTickFormatter: (v) => `${v.toFixed(0)}%`,
            barLabelFormatter: (v) => `${v.toFixed(1)}%`,
            ariaLabel: "APP Calibrated Strict Recall Parent vs FedGBDT-Hybrid",
            series: [
                { key: "parentRecall", name: "APP_B_v1 (4t)", color: "#60a5fa", labelColor: "#93c5fd" },
                { key: "candidateRecall", name: "APP_FL_HYBRID_R5_v1 (10t)", color: "#42d392", labelColor: "#6ee7b7" },
            ],
        });
        const appFprSvg = window.SafariCharts.buildGroupedBarChartSvg({
            data: appBankRows,
            xKey: "scope",
            yDomain: [0, 0.28],
            yTickFormatter: (v) => `${v.toFixed(2)}%`,
            barLabelFormatter: (v) => `${v.toFixed(2)}%`,
            minBarPx: 4,
            ariaLabel: "APP Measured FPR Reduction Parent vs FedGBDT-Hybrid",
            series: [
                { key: "parentFpr", name: "APP_B_v1 FPR (%)", color: "#f59e0b", labelColor: "#fcd34d" },
                { key: "candidateFpr", name: "APP_FL_HYBRID_R5_v1 FPR (%)", color: "#42d392", labelColor: "#6ee7b7" },
            ],
        });

        const appHistAucSvg = appHistRounds.length
            ? window.SafariCharts.buildLineChartSvg({
                  data: appHistRounds,
                  xKey: "round_id",
                  xTickFormatter: (v) => `R${v}`,
                  leftTickFormatter: (v) => v.toFixed(4),
                  rightTickFormatter: (v) => v.toFixed(3),
                  ariaLabel: "APP Historical ROC-AUC and PR-AUC",
                  series: [
                      { key: "val_roc_auc", name: "Val ROC-AUC", color: "#42d392", axis: "left" },
                      { key: "val_pr_auc", name: "Val PR-AUC", color: "#60a5fa", axis: "right" },
                  ],
              })
            : "";
        const appHistTreeFprSvg = appHistRounds.length
            ? window.SafariCharts.buildLineChartSvg({
                  data: appHistRounds,
                  xKey: "round_id",
                  xTickFormatter: (v) => `R${v}`,
                  leftTickFormatter: (v) => `${Math.round(v)}t`,
                  rightTickFormatter: (v) => `${v.toFixed(3)}%`,
                  ariaLabel: "APP Tree Growth and Val FPR Descent",
                  series: [
                      { key: "num_trees", name: "Total Trees", color: "#a78bfa", axis: "left", format: (v) => `${v} trees` },
                      { key: "val_fpr_pct", name: "Val FPR (%)", color: "#f59e0b", axis: "right", format: (v) => `${v.toFixed(4)}%` },
                  ],
              })
            : "";

        // Build NPA charts HTML
        const npaRecallSvg =
            activeNpa && npaBankRows.length
                ? window.SafariCharts.buildGroupedBarChartSvg({
                      data: npaBankRows,
                      xKey: "scope",
                      yDomain: [0, 36],
                      yTickFormatter: (v) => `${v.toFixed(0)}%`,
                      barLabelFormatter: (v) => `${v.toFixed(1)}%`,
                      ariaLabel: "NPA Calibrated Recall at 5% FPR",
                      series: [
                          { key: "parentRecall", name: `${activeNpa.model_name} R0`, color: "#60a5fa", labelColor: "#93c5fd" },
                          { key: "candidateRecall", name: `${activeNpa.model_name} R${activeNpa.rounds_completed} (FL)`, color: "#42d392", labelColor: "#6ee7b7" },
                      ],
                  })
                : "";
        const npaFprSvg =
            activeNpa && npaBankRows.length
                ? window.SafariCharts.buildGroupedBarChartSvg({
                      data: npaBankRows,
                      xKey: "scope",
                      yDomain: [0, 8.5],
                      yTickFormatter: (v) => `${v.toFixed(1)}%`,
                      barLabelFormatter: (v) => `${v.toFixed(2)}%`,
                      ariaLabel: "NPA Measured FPR Round 0 vs Round 5",
                      series: [
                          { key: "parentFpr", name: `${activeNpa.model_name} R0 FPR (%)`, color: "#f59e0b", labelColor: "#fcd34d" },
                          { key: "candidateFpr", name: `${activeNpa.model_name} R${activeNpa.rounds_completed} FPR (%)`, color: "#42d392", labelColor: "#6ee7b7" },
                      ],
                  })
                : "";
        const npaAucSvg = activeNpa
            ? window.SafariCharts.buildLineChartSvg({
                  data: activeNpa.rounds || [],
                  xKey: "round_id",
                  xTickFormatter: (v) => `R${v}`,
                  leftTickFormatter: (v) => v.toFixed(4),
                  rightTickFormatter: (v) => v.toFixed(4),
                  ariaLabel: "NPA Validation ROC-AUC and PR-AUC Across Rounds",
                  series: [
                      { key: "roc_auc", name: "ROC-AUC", color: "#42d392", axis: "left" },
                      { key: "pr_auc", name: "PR-AUC", color: "#60a5fa", axis: "right" },
                  ],
              })
            : "";
        const npaLossSvg = activeNpa
            ? window.SafariCharts.buildLineChartSvg({
                  data: activeNpa.rounds || [],
                  xKey: "round_id",
                  xTickFormatter: (v) => `R${v}`,
                  leftTickFormatter: (v) => v.toFixed(4),
                  ariaLabel: "NPA Weighted Log-Loss Descent Across Rounds",
                  series: [{ key: "weighted_log_loss", name: "Weighted Log-Loss", color: "#f59e0b", axis: "left" }],
              })
            : "";

        const npaCandEval = npaValOverall
            ? state.npaEvalMode === "calibrated"
                ? npaValOverall.candidate_calibrated
                : npaValOverall.candidate_fixed
            : null;

        root.innerHTML = `
            <div class="fl-stack">
                <div class="fl-banner fl-banner-info">
                    <strong>SAFARI Federated Learning Research &amp; Deployment Evidence:</strong>
                    Displays both SAFARI's primary <strong>APP FedGBDT-Hybrid</strong> three-bank rounds
                    (<code class="fl-mono">APP_B_v1 → ${esc(candArt.candidate_version || "APP_FL_HYBRID_R5_v1")}</code>, 4 → 10 trees,
                    <code class="fl-mono">${esc(data.privacy_classification)}</code>) and completed
                    <strong>NPA Phase C2.3</strong> three-bank Flower rounds (<code class="fl-mono">NPA_REF_LGBM_50</code> &amp;
                    <code class="fl-mono">NPA_REF_LGBM_100</code>, 5 rounds each). Active stream models:
                    ${pill(`APP DEPLOYED: ${data.deployed_inference_version || "APP_FL_HYBRID_R5_v1"}`, "green")}
                    ${pill(`NPA DEPLOYED: ${data.deployed_npa_inference_version || "NPA_REF_LGBM_50_R5"}`, "green")}
                </div>

                <!-- TOP 4 EXECUTIVE KPIs -->
                <div class="fl-grid-4">
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">Deployed APP FL Model</span>
                        <strong class="fl-kpi-value fl-mono fl-md fl-green">${esc(data.deployed_inference_version || "APP_FL_HYBRID_R5_v1")}</strong>
                        <span class="fl-kpi-sub fl-mono">DEPLOYED (Live Stream) · ${modelDiff.parent_num_trees} → ${modelDiff.candidate_num_trees} trees (+${modelDiff.residual_trees_added} residual)</span>
                    </div>
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">Deployed NPA FL Model</span>
                        <strong class="fl-kpi-value fl-mono fl-md fl-green">${esc(data.deployed_npa_inference_version || "NPA_REF_LGBM_50_R5")}</strong>
                        <span class="fl-kpi-sub fl-mono">DEPLOYED (Live Stream) · 50 trees · Round 5 FL (th=0.744205)</span>
                    </div>
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">NPA Flower Simulation (C2.3)</span>
                        <strong class="fl-kpi-value fl-mono">${activeNpa ? `${activeNpa.rounds_accepted} / ${activeNpa.rounds_completed} Rounds` : "Ready"}</strong>
                        <span class="fl-kpi-sub fl-mono">${activeNpa ? `50t: ${npaModels.NPA_REF_LGBM_50?.summary_deltas?.final_roc_auc?.toFixed(4)} · 100t: ${npaModels.NPA_REF_LGBM_100?.summary_deltas?.final_roc_auc?.toFixed(4)} AUC` : "—"}</span>
                    </div>
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">FL Deployment Status (APP &amp; NPA)</span>
                        <strong class="fl-kpi-value fl-mono fl-md fl-green">${esc(gov.governed_candidate_decision || "DEPLOYED")}</strong>
                        <span class="fl-kpi-sub">${npaAuth ? "APP & NPA FL models deployed · Auto-promote disabled" : "Zero auto-deploy"}</span>
                    </div>
                </div>

                <!-- SECTION 1: APP FEDGBDT-HYBRID -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <div>
                            <h3>${
                                state.appTrack === "restored"
                                    ? `APP Three-Bank FedGBDT-Hybrid Rounds (${esc(candArt.candidate_version)} · ${modelDiff.parent_num_trees} → ${modelDiff.candidate_num_trees} Trees)`
                                    : `APP Three-Bank FedGBDT-Hybrid Historical Multi-Round Lineage (APP_FL_v1..v${appHist.rounds_completed || 6})`
                            }</h3>
                            <p class="fl-sub">Hessian-weighted shared-tree Newton leaf refinement + 2 bank-local residual trees/round via Flower · mode=${esc(aggMeta.leaf_aggregation_mode || "hessian")} · β_shared=${aggMeta.selected_shared_leaf_step} · α_res=${aggMeta.selected_residual_tree_scale} · Zero raw bank transactions centralized</p>
                        </div>
                        <div class="fl-pills">
                            <button type="button" class="fl-btn ${state.appTrack === "restored" ? "fl-btn-primary" : ""}" data-app-track="restored">APP_FL_HYBRID_R5_v1 (4→10t · 1r)</button>
                            ${
                                appHist.available
                                    ? `<button type="button" class="fl-btn ${state.appTrack === "historical" ? "fl-btn-primary" : ""}" data-app-track="historical">Historical APP_FL_v1..v${appHist.rounds_completed} (4→${appHistLast?.num_trees}t · ${appHist.rounds_completed}r)</button>`
                                    : ""
                            }
                            ${pill("DEPLOYED · FEDGBDT-HYBRID", "green")}
                        </div>
                    </div>

                    ${
                        state.appTrack === "restored"
                            ? `
                        ${
                            expansion.expansion_applied
                                ? `<div class="fl-banner fl-banner-warn">
                                    <strong>Approved Feedback-Pool Expansion (Zero Cherry-Picking):</strong>
                                    All <code class="fl-mono">${fmtInt(expansion.total_pool_rows)}</code> approved 39-feature records in PaySim
                                    <code class="fl-mono">step 651..688</code> (${expansion.existing_r4_verified_rows_preserved} preserved R4 + ${fmtInt(expansion.additional_unused_pool_rows)} pool rows)
                                    ran at <strong class="fl-mono">1.00×</strong> natural prevalence (${pct(expansion.natural_prevalence)}) with <strong>0</strong> overlap against validation (689..700) or final eval (701..743).
                                   </div>`
                                : ""
                        }

                        <div class="fl-grid-4">
                            <div class="fl-kpi"><span class="fl-kpi-label">Tree Growth &amp; Shared Leaves</span><strong class="fl-kpi-value fl-mono">${modelDiff.parent_num_trees} → ${modelDiff.candidate_num_trees} Trees</strong><span class="fl-kpi-sub fl-mono">+${modelDiff.residual_trees_added} residual · ${modelDiff.shared_changed_leaves}/${modelDiff.shared_total_leaves} shared (L2=${modelDiff.shared_leaf_delta_l2_norm})</span></div>
                            <div class="fl-kpi"><span class="fl-kpi-label">Retrospective PR-AUC (R0 → R1)</span><strong class="fl-kpi-value fl-mono fl-green">${finCalComp ? num(finCalComp.candidate.pr_auc, 6) : "—"}</strong><span class="fl-kpi-sub fl-mono">${finCalComp ? `${num(finCalComp.parent.pr_auc, 4)} → ${num(finCalComp.candidate.pr_auc, 4)} (${signedDec(finCalComp.pr_auc_delta, 4)})` : "—"}</span></div>
                            <div class="fl-kpi"><span class="fl-kpi-label">Calibrated Strict Recall</span><strong class="fl-kpi-value fl-mono fl-green">${finCalComp ? pct(finCalComp.candidate.at_01_fpr.recall) : "—"}</strong><span class="fl-kpi-sub fl-mono">${finCalComp ? `${pct(finCalComp.parent.at_01_fpr.recall)} → ${pct(finCalComp.candidate.at_01_fpr.recall)} (${signedPp(finCalComp.recall_01_delta)} · FN 42→10)` : "—"}</span></div>
                            <div class="fl-kpi"><span class="fl-kpi-label">Measured Out-of-Time FPR</span><strong class="fl-kpi-value fl-mono fl-green">${pct(summary.final_candidate_measured_fpr, 4)}</strong><span class="fl-kpi-sub fl-mono">Halved from ${pct(summary.final_parent_measured_fpr, 4)} (FP: 6 → 3 ≤ 0.10%)</span></div>
                        </div>

                        <div class="fl-grid-3">
                            ${Object.entries(clients)
                                .map(([bankId, info]) => {
                                    const fit = fitByBank[bankId];
                                    return `
                                    <div class="fl-subcard">
                                        <div class="fl-panel-head">
                                            <strong class="fl-mono">${esc(bankId)}</strong>
                                            ${pill(`+${info.local_residual_trees_trained} RESIDUAL TREES`, "neutral")}
                                        </div>
                                        <div class="fl-kv-grid">
                                            <div><span class="fl-kv-label">Bank-Local Verified Pool</span><div class="fl-kv-val fl-mono">${fmtInt(info.total_verified_rows)} (${info.positives} pos · ${pct(info.prevalence)})</div></div>
                                            <div><span class="fl-kv-label">R4 Preserved + Pool Exp.</span><div class="fl-kv-val fl-mono">${info.r4_original_180_rows} + ${fmtInt(info.approved_pool_expansion_rows)}</div></div>
                                            <div><span class="fl-kv-label">Local Trees / Shared Δ</span><div class="fl-kv-val fl-mono">${info.local_trees_before} → ${info.local_trees_after}t · ${info.local_shared_changed_leaves}/124 leaves</div></div>
                                            <div><span class="fl-kv-label">Flower Payload / Pre-FL FN</span><div class="fl-kv-val fl-mono">${fit?.payload_bytes ? `${(fit.payload_bytes / 1024).toFixed(1)} KB` : "~20.2 KB"} · FN=${info.verified_strict_outcomes_pre_fl?.FN}</div></div>
                                        </div>
                                    </div>
                                `;
                                })
                                .join("")}
                        </div>

                        <div class="fl-grid-2">
                            <div class="fl-subcard">
                                <h4 class="fl-mini-title">APP Calibrated Strict Recall (%) — Parent vs FedGBDT-Hybrid</h4>
                                <p class="fl-sub">Retrospective final cohort (step 701..743, N=${fmtInt(finCohort.sample_count)}) per bank &amp; overall</p>
                                ${appRecallSvg}
                            </div>
                            <div class="fl-subcard">
                                <h4 class="fl-mini-title">APP Measured FPR (%) Reduction — Parent vs FedGBDT-Hybrid</h4>
                                <p class="fl-sub">Lower is better (target ≤ 0.10%) · Overall FP halved (6 → 3) · client_3: 0.00% FPR (0 FP) for both models</p>
                                ${appFprSvg}
                            </div>
                        </div>

                        ${
                            valComp && finComp
                                ? `
                            <div class="fl-panel-head">
                                <div class="fl-sub"><strong>Parent (APP_B_v1, 4t) vs Candidate (${esc(candArt.candidate_version)}, 10t):</strong> Toggle between separately validation-calibrated thresholds and fixed baseline threshold.</div>
                                <div class="fl-pills">
                                    <button type="button" class="fl-btn ${state.appEvalMode === "calibrated" ? "fl-btn-primary" : ""}" data-app-eval="calibrated">Separately Calibrated</button>
                                    <button type="button" class="fl-btn ${state.appEvalMode === "fixed" ? "fl-btn-primary" : ""}" data-app-eval="fixed">Fixed Parent Threshold</button>
                                </div>
                            </div>
                            <div class="table-container fl-table-scroll">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Cohort</th><th>Model</th><th>Strict Thresh</th><th>ROC-AUC</th><th>PR-AUC</th><th>Recall (Strict)</th><th>Precision</th><th>Actual Measured FPR</th><th>Confusion (TP / FP / TN / FN)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <td rowspan="2"><strong>Validation</strong> (689..700)<div class="fl-xs fl-muted">N=${fmtInt(valCohort.sample_count)} · ${valCohort.positives} pos (${pct(valCohort.class_prevalence)})</div></td>
                                            <td class="fl-mono">APP_B_v1 (Parent, 4t)</td>
                                            <td class="fl-mono">${num(valComp.parent.at_01_fpr.threshold, 6)}</td>
                                            <td class="fl-mono">${num(valComp.parent.roc_auc, 6)}</td>
                                            <td class="fl-mono">${num(valComp.parent.pr_auc, 6)}</td>
                                            <td class="fl-mono">${pct(valComp.parent.at_01_fpr.recall)}</td>
                                            <td class="fl-mono">${pct(valComp.parent.at_01_fpr.precision)}</td>
                                            <td class="fl-mono">${pct(valComp.parent.at_01_fpr.fpr, 4)}</td>
                                            <td class="fl-mono">${valComp.parent.at_01_fpr.tp} / ${valComp.parent.at_01_fpr.fp} / ${valComp.parent.at_01_fpr.tn} / ${valComp.parent.at_01_fpr.fn}</td>
                                        </tr>
                                        <tr>
                                            <td class="fl-mono">APP_FL_HYBRID_R5_v1 (10t)</td>
                                            <td class="fl-mono">${num(valComp.candidate.at_01_fpr.threshold, 6)}</td>
                                            <td class="fl-mono">${num(valComp.candidate.roc_auc, 6)}</td>
                                            <td class="fl-mono">${num(valComp.candidate.pr_auc, 6)}</td>
                                            <td class="fl-mono">${pct(valComp.candidate.at_01_fpr.recall)}</td>
                                            <td class="fl-mono">${pct(valComp.candidate.at_01_fpr.precision)}</td>
                                            <td class="fl-mono fl-green">${pct(valComp.candidate.at_01_fpr.fpr, 4)}</td>
                                            <td class="fl-mono">${valComp.candidate.at_01_fpr.tp} / ${valComp.candidate.at_01_fpr.fp} / ${valComp.candidate.at_01_fpr.tn} / ${valComp.candidate.at_01_fpr.fn}</td>
                                        </tr>
                                        <tr>
                                            <td rowspan="2"><strong>Retrospective Final</strong> (701..743)<div class="fl-xs fl-muted">N=${fmtInt(finCohort.sample_count)} · ${finCohort.positives} pos (${pct(finCohort.class_prevalence)})</div></td>
                                            <td class="fl-mono">APP_B_v1 (Parent, 4t)</td>
                                            <td class="fl-mono">${num(finComp.parent.at_01_fpr.threshold, 6)}</td>
                                            <td class="fl-mono">${num(finComp.parent.roc_auc, 6)}</td>
                                            <td class="fl-mono">${num(finComp.parent.pr_auc, 6)}</td>
                                            <td class="fl-mono">${pct(finComp.parent.at_01_fpr.recall)}</td>
                                            <td class="fl-mono">${pct(finComp.parent.at_01_fpr.precision)}</td>
                                            <td class="fl-mono fl-amber">${pct(finComp.parent.at_01_fpr.fpr, 4)}</td>
                                            <td class="fl-mono">${finComp.parent.at_01_fpr.tp} / ${finComp.parent.at_01_fpr.fp} / ${finComp.parent.at_01_fpr.tn} / ${finComp.parent.at_01_fpr.fn}</td>
                                        </tr>
                                        <tr class="fl-row-highlight">
                                            <td class="fl-mono"><strong>APP_FL_HYBRID_R5_v1 (10t)</strong></td>
                                            <td class="fl-mono">${num(finComp.candidate.at_01_fpr.threshold, 6)}</td>
                                            <td class="fl-mono">${num(finComp.candidate.roc_auc, 6)}</td>
                                            <td class="fl-mono">${num(finComp.candidate.pr_auc, 6)} (${signedDec(finComp.pr_auc_delta)})</td>
                                            <td class="fl-mono"><strong>${pct(finComp.candidate.at_01_fpr.recall)} (${signedPp(finComp.recall_01_delta)})</strong></td>
                                            <td class="fl-mono">${pct(finComp.candidate.at_01_fpr.precision)}</td>
                                            <td class="fl-mono fl-green">${pct(finComp.candidate.at_01_fpr.fpr, 4)} (≤ 0.10%)</td>
                                            <td class="fl-mono">${finComp.candidate.at_01_fpr.tp} / ${finComp.candidate.at_01_fpr.fp} / ${finComp.candidate.at_01_fpr.tn} / ${finComp.candidate.at_01_fpr.fn}</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>

                            <details class="fl-details">
                                <summary>Expand Global Hessian Metadata, Bootstrap 95% CIs, Per-Bank Breakdown &amp; Shadow Inference (${shadowList.length} records)</summary>
                                <div class="fl-stack" style="margin-top:12px;">
                                    <div class="fl-kv-grid">
                                        <div><span class="fl-kv-label">Global Hessian Weights</span><div class="fl-kv-val fl-mono">[${(aggMeta.normalized_client_weights || []).join(", ")}]</div></div>
                                        <div><span class="fl-kv-label">Validation Gate &amp; Reload Parity</span><div class="fl-kv-val fl-mono">${candArt.strategy_validation_gate_passed ? "PASSED" : "FAILED"} · reload_max_diff=${candArt.reload_max_abs_diff} · Flower ${candArt.flower_elapsed_sec}s</div></div>
                                        ${
                                            bootCi.candidate_calibrated
                                                ? `<div><span class="fl-kv-label">Calibrated Recall 95% CI</span><div class="fl-kv-val fl-mono">[${pct(bootCi.candidate_calibrated.recall_at_01_fpr?.ci95_low)}, ${pct(bootCi.candidate_calibrated.recall_at_01_fpr?.ci95_high)}]</div></div>
                                                   <div><span class="fl-kv-label">Measured FPR 95% CI</span><div class="fl-kv-val fl-mono">[${pct(bootCi.candidate_calibrated.fpr_at_01?.ci95_low, 4)}, ${pct(bootCi.candidate_calibrated.fpr_at_01?.ci95_high, 4)}]</div></div>`
                                                : ""
                                        }
                                    </div>
                                    <div class="table-container fl-table-scroll">
                                        <table>
                                            <thead><tr><th>Bank (step 701..743)</th><th>Samples (Pos)</th><th>Parent PR-AUC → Cand PR-AUC</th><th>Parent Recall → Cand Cal Recall</th><th>Parent FPR → Cand FPR</th></tr></thead>
                                            <tbody>
                                                ${Object.entries(perBankFin)
                                                    .map(
                                                        ([b, m]) => `
                                                    <tr>
                                                        <td class="fl-mono">${esc(b)}</td>
                                                        <td class="fl-mono">${fmtInt(m.sample_count)} (${m.positives})</td>
                                                        <td class="fl-mono">${num(m.parent_pr_auc, 4)} → ${num(m.candidate_pr_auc, 4)}</td>
                                                        <td class="fl-mono">${pct(m.parent_recall_strict)} → ${pct(m.candidate_recall_strict)}</td>
                                                        <td class="fl-mono">${pct(m.parent_fpr_strict, 4)} → ${pct(m.candidate_fpr_strict, 4)}</td>
                                                    </tr>
                                                `
                                                    )
                                                    .join("")}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </details>
                        `
                                : ""
                        }
                    `
                            : `
                        <div class="fl-banner fl-banner-info">
                            <strong>Preserved Original Multi-Round FedGBDT-Hybrid Progression:</strong>
                            Read-only metrics from untouched <code class="fl-mono">APP_FL_v1..v${appHist.rounds_completed}</code>
                            (+6 local residual trees per round: <code class="fl-mono">4 → 10 → 16 → 22 → 28 → 34 → 40</code> trees).
                        </div>
                        <div class="fl-grid-4">
                            <div class="fl-kpi"><span class="fl-kpi-label">Historical Rounds &amp; Trees</span><strong class="fl-kpi-value fl-mono">${appHist.rounds_completed}r · 4 → ${appHistLast?.num_trees}t</strong><span class="fl-kpi-sub">+6 bank-local residual trees/round</span></div>
                            <div class="fl-kpi"><span class="fl-kpi-label">Val ROC-AUC (R0 → R${appHist.rounds_completed})</span><strong class="fl-kpi-value fl-mono fl-green">${num(appHistLast?.val_roc_auc, 6)}</strong><span class="fl-kpi-sub fl-mono">${num(appHistFirst?.val_roc_auc, 6)} → ${num(appHistLast?.val_roc_auc, 6)}</span></div>
                            <div class="fl-kpi"><span class="fl-kpi-label">Val Recall @ 0.1% FPR</span><strong class="fl-kpi-value fl-mono fl-green">${pct(appHistLast?.val_recall_01_fpr)}</strong><span class="fl-kpi-sub fl-mono">${pct(appHistFirst?.val_recall_01_fpr)} → ${pct(appHistLast?.val_recall_01_fpr)}</span></div>
                            <div class="fl-kpi"><span class="fl-kpi-label">Val FPR Reduction</span><strong class="fl-kpi-value fl-mono fl-green">${pct(appHistLast?.val_fpr_01, 4)}</strong><span class="fl-kpi-sub fl-mono">${pct(appHistFirst?.val_fpr_01, 4)} → ${pct(appHistLast?.val_fpr_01, 4)}</span></div>
                        </div>
                        <div class="fl-grid-2">
                            <div class="fl-subcard"><h4 class="fl-mini-title">APP Validation ROC-AUC &amp; PR-AUC (R0 → R${appHist.rounds_completed})</h4>${appHistAucSvg}</div>
                            <div class="fl-subcard"><h4 class="fl-mini-title">APP Tree Growth (4 → ${appHistLast?.num_trees}) &amp; Val FPR (%) Descent</h4>${appHistTreeFprSvg}</div>
                        </div>
                        <div class="table-container fl-table-scroll">
                            <table>
                                <thead><tr><th>Round / Version</th><th>Status</th><th>Trees</th><th>Val ROC-AUC</th><th>Val PR-AUC</th><th>Val Recall</th><th>Val FPR</th><th>Test Cal Recall</th><th>Blending (β / α)</th></tr></thead>
                                <tbody>
                                    ${appHistRounds
                                        .map(
                                            (pt) => `
                                        <tr>
                                            <td class="fl-mono"><strong>R${pt.round_id} · ${esc(pt.model_version)}</strong></td>
                                            <td>${pill(pt.status, pt.round_id === 0 ? "green" : "neutral")}</td>
                                            <td class="fl-mono">${pt.num_trees}</td>
                                            <td class="fl-mono">${num(pt.val_roc_auc, 6)}</td>
                                            <td class="fl-mono">${num(pt.val_pr_auc, 6)}</td>
                                            <td class="fl-mono">${pct(pt.val_recall_01_fpr)}</td>
                                            <td class="fl-mono fl-green">${pct(pt.val_fpr_01, 4)}</td>
                                            <td class="fl-mono">${pt.test_cal_recall_01_fpr != null ? pct(pt.test_cal_recall_01_fpr) : "—"}</td>
                                            <td class="fl-mono fl-xs">${pt.selected_shared_leaf_step != null ? `${pt.selected_shared_leaf_step} / ${pt.selected_residual_tree_scale}` : "—"}</td>
                                        </tr>
                                    `
                                        )
                                        .join("")}
                                </tbody>
                            </table>
                        </div>
                    `
                    }
                </section>

                <!-- SECTION 2: NPA THREE-BANK FL ROUNDS (SYMMETRICAL TO APP) -->
                ${
                    npaRounds.available && activeNpa
                        ? `
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <div>
                            <h3>NPA Three-Bank Federated Learning Rounds (${esc(activeNpa.model_name)} · ${activeNpa.rounds_completed} Flower Rounds)</h3>
                            <p class="fl-sub">${esc(npaRounds.algorithm)} · ${activeNpa.num_trees} fixed trees (${fmtInt(activeNpa.total_leaves)} leaves) · step η=${activeNpa.base_eta}/T=${activeNpa.effective_step_size} · λ=${activeNpa.l2_reg} · Zero raw applicant rows transferred</p>
                        </div>
                        <div class="fl-pills">
                            ${npaModelKeys
                                .map(
                                    (mk) =>
                                        `<button type="button" class="fl-btn ${activeNpa.model_name === mk ? "fl-btn-primary" : ""}" data-npa-model="${esc(mk)}">${esc(mk)} (${npaModels[mk].num_trees}t · ${npaModels[mk].rounds_completed}r)</button>`
                                )
                                .join("")}
                            ${npaAuth ? pill("DATA AUTHORIZED", "green") : pill("NOT AUTHORIZED", "red")}
                            ${pill(activeNpa.model_name === "NPA_REF_LGBM_50" ? "DEPLOYED · PHASE C2.3 (R5)" : "VALIDATED STANDBY · PHASE C2.3", activeNpa.model_name === "NPA_REF_LGBM_50" ? "green" : "neutral")}
                        </div>
                    </div>

                    <div class="fl-banner fl-banner-warn">
                        <strong>NPA FL Evaluation Scope &amp; Governance Boundary:</strong> ${esc(npaRounds.provenance_disclosure)}
                    </div>

                    <div class="fl-grid-4">
                        <div class="fl-kpi"><span class="fl-kpi-label">Rounds &amp; Fixed Topology</span><strong class="fl-kpi-value fl-mono">${activeNpa.rounds_accepted}/${activeNpa.rounds_completed}r · ${activeNpa.num_trees} Trees</strong><span class="fl-kpi-sub fl-mono">${fmtInt(activeNpa.total_leaves)} leaves · ${activeNpa.total_clipped_leaves} clipped · ${activeNpa.total_runtime_sec}s</span></div>
                        <div class="fl-kpi"><span class="fl-kpi-label">Validation ROC-AUC / PR-AUC (R0 → R${activeNpa.rounds_completed})</span><strong class="fl-kpi-value fl-mono fl-green">${num(activeNpa.summary_deltas.final_roc_auc, 6)}</strong><span class="fl-kpi-sub fl-mono">ROC ${signedDec(activeNpa.summary_deltas.roc_auc_delta, 4)} · PR ${num(activeNpa.summary_deltas.baseline_pr_auc, 4)} → ${num(activeNpa.summary_deltas.final_pr_auc, 4)}</span></div>
                        <div class="fl-kpi"><span class="fl-kpi-label">Calibrated Recall @ 5% FPR</span><strong class="fl-kpi-value fl-mono fl-green">${npaValOverall ? pct(npaValOverall.candidate_calibrated.at_05_fpr.recall) : "—"}</strong><span class="fl-kpi-sub fl-mono">${npaValOverall ? `${pct(npaValOverall.parent.at_05_fpr.recall)} → ${pct(npaValOverall.candidate_calibrated.at_05_fpr.recall)} (${signedPp(npaValOverall.candidate_calibrated.at_05_fpr.recall - npaValOverall.parent.at_05_fpr.recall)} · TP ${npaValOverall.parent.at_05_fpr.tp}→${npaValOverall.candidate_calibrated.at_05_fpr.tp})` : "—"}</span></div>
                        <div class="fl-kpi"><span class="fl-kpi-label">Measured Validation FPR &amp; Loss</span><strong class="fl-kpi-value fl-mono fl-green">${npaValOverall ? pct(npaValOverall.candidate_calibrated.at_05_fpr.fpr, 2) : "—"}</strong><span class="fl-kpi-sub fl-mono">${npaValOverall ? `Target ≤5.00% (FP: ${npaValOverall.parent.at_05_fpr.fp} → ${npaValOverall.candidate_calibrated.at_05_fpr.fp}) · Loss ${signedDec(activeNpa.summary_deltas.weighted_log_loss_delta, 4)}` : "—"}</span></div>
                    </div>

                    <div class="fl-grid-3">
                        ${Object.values(activeNpa.three_bank_clients || {})
                            .map(
                                (b) => `
                            <div class="fl-subcard">
                                <div class="fl-panel-head">
                                    <strong class="fl-mono">${esc(b.bank_id)}</strong>
                                    ${pill("LEAF STATS ONLY", "neutral")}
                                </div>
                                <div class="fl-kv-grid">
                                    <div><span class="fl-kv-label">Bank-Local Verified Pool</span><div class="fl-kv-val fl-mono">${fmtInt(b.num_samples)} (${fmtInt(b.num_positives)} def · ${pct(b.default_rate)})</div></div>
                                    <div><span class="fl-kv-label">Sample / Hessian Share</span><div class="fl-kv-val fl-mono">${pct(b.sample_share, 1)} / ${pct(b.hess_curvature_share, 2)}</div></div>
                                    <div><span class="fl-kv-label">Local Model / Rounds</span><div class="fl-kv-val fl-mono">${activeNpa.num_trees} trees (${fmtInt(activeNpa.total_leaves)} leaves) · ${activeNpa.rounds_completed}r</div></div>
                                    <div><span class="fl-kv-label">Flower Wire (Out / In)</span><div class="fl-kv-val fl-mono">${(b.outbound_proto_bytes / 1024).toFixed(1)} KB / ${(b.inbound_proto_bytes / 1024).toFixed(1)} KB</div></div>
                                </div>
                            </div>
                        `
                            )
                            .join("")}
                    </div>

                    ${
                        npaBankRows.length
                            ? `
                    <div class="fl-grid-2">
                        <div class="fl-subcard">
                            <h4 class="fl-mini-title">NPA Calibrated Recall @ 5% FPR (%) — Round 0 vs Round ${activeNpa.rounds_completed}</h4>
                            <p class="fl-sub">Server validation monitor (N=${fmtInt(activeNpa.validation_monitor_samples)}, ${fmtInt(activeNpa.validation_monitor_positives)} defaults · PHASE_B_TEST untouched)</p>
                            ${npaRecallSvg}
                        </div>
                        <div class="fl-subcard">
                            <h4 class="fl-mini-title">NPA Measured FPR (%) — Round 0 vs Round ${activeNpa.rounds_completed}</h4>
                            <p class="fl-sub">Global 5.00% target FPR budget · client_1 &amp; client_2 drop while overall stays ≤ 5.00%</p>
                            ${npaFprSvg}
                        </div>
                    </div>`
                            : ""
                    }

                    ${
                        npaValOverall && npaCandEval
                            ? `
                    <div class="fl-panel-head">
                        <div class="fl-sub"><strong>Parent (${esc(activeNpa.model_name)} R0) vs Candidate (R${activeNpa.rounds_completed} FL):</strong> Toggle between separately validation-calibrated 5% FPR threshold and fixed Round 0 threshold.</div>
                        <div class="fl-pills">
                            <button type="button" class="fl-btn ${state.npaEvalMode === "calibrated" ? "fl-btn-primary" : ""}" data-npa-eval="calibrated">Separately Calibrated</button>
                            <button type="button" class="fl-btn ${state.npaEvalMode === "fixed" ? "fl-btn-primary" : ""}" data-npa-eval="fixed">Fixed Parent Threshold</button>
                        </div>
                    </div>
                    <div class="table-container fl-table-scroll">
                        <table>
                            <thead>
                                <tr><th>Cohort</th><th>Model</th><th>Operating Thresh</th><th>ROC-AUC</th><th>PR-AUC</th><th>Recall (@ 5% FPR)</th><th>Precision</th><th>Actual Measured FPR</th><th>Confusion (TP / FP / TN / FN)</th></tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td rowspan="2"><strong>Validation Monitor</strong> (X_val)<div class="fl-xs fl-muted">N=${fmtInt(npaValOverall.parent.sample_count)} · ${fmtInt(npaValOverall.parent.positives)} def (${pct(npaValOverall.parent.prevalence)})</div></td>
                                    <td class="fl-mono">${esc(activeNpa.model_name)} (R0 Parent)</td>
                                    <td class="fl-mono">${num(npaValOverall.parent.at_05_fpr.threshold, 6)}</td>
                                    <td class="fl-mono">${num(npaValOverall.parent.roc_auc, 6)}</td>
                                    <td class="fl-mono">${num(npaValOverall.parent.pr_auc, 6)}</td>
                                    <td class="fl-mono">${pct(npaValOverall.parent.at_05_fpr.recall)}</td>
                                    <td class="fl-mono">${pct(npaValOverall.parent.at_05_fpr.precision)}</td>
                                    <td class="fl-mono">${pct(npaValOverall.parent.at_05_fpr.fpr, 2)} (target 5.00%)</td>
                                    <td class="fl-mono">${npaValOverall.parent.at_05_fpr.tp} / ${npaValOverall.parent.at_05_fpr.fp} / ${fmtInt(npaValOverall.parent.at_05_fpr.tn)} / ${npaValOverall.parent.at_05_fpr.fn}</td>
                                </tr>
                                <tr class="fl-row-highlight">
                                    <td class="fl-mono"><strong>${esc(activeNpa.model_name)} (R${activeNpa.rounds_completed} FL)</strong></td>
                                    <td class="fl-mono">${num(npaCandEval.at_05_fpr.threshold, 6)}</td>
                                    <td class="fl-mono">${num(npaCandEval.roc_auc, 6)} (${signedDec(npaCandEval.roc_auc - npaValOverall.parent.roc_auc)})</td>
                                    <td class="fl-mono">${num(npaCandEval.pr_auc, 6)} (${signedDec(npaCandEval.pr_auc - npaValOverall.parent.pr_auc)})</td>
                                    <td class="fl-mono"><strong>${pct(npaCandEval.at_05_fpr.recall)} (${signedPp(npaCandEval.at_05_fpr.recall - npaValOverall.parent.at_05_fpr.recall)})</strong></td>
                                    <td class="fl-mono">${pct(npaCandEval.at_05_fpr.precision)}</td>
                                    <td class="fl-mono ${npaCandEval.at_05_fpr.fpr <= 0.0505 ? "fl-green" : "fl-amber"}">${pct(npaCandEval.at_05_fpr.fpr, 2)}</td>
                                    <td class="fl-mono">${npaCandEval.at_05_fpr.tp} / ${npaCandEval.at_05_fpr.fp} / ${fmtInt(npaCandEval.at_05_fpr.tn)} / ${npaCandEval.at_05_fpr.fn}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>`
                            : ""
                    }

                    ${
                        npaPerBankVal
                            ? `
                    <details class="fl-details">
                        <summary>Expand Per-Bank Validation Breakdown (client_1 / client_2 / client_3 · Genuine LightGBM Checkpoints)</summary>
                        <div class="table-container fl-table-scroll" style="margin-top:10px;">
                            <table>
                                <thead><tr><th>Bank</th><th>Samples (Defaults)</th><th>R0 → R5 ROC-AUC</th><th>R0 → R5 PR-AUC</th><th>R0 → R5 Cal Recall (@ 5% FPR)</th><th>R0 → R5 Cal FPR</th></tr></thead>
                                <tbody>
                                    ${Object.entries(npaPerBankVal)
                                        .map(
                                            ([b, m]) => `
                                        <tr>
                                            <td class="fl-mono">${esc(b)}</td>
                                            <td class="fl-mono">${fmtInt(m.sample_count)} (${fmtInt(m.positives)})</td>
                                            <td class="fl-mono">${num(m.parent_roc_auc, 4)} → ${num(m.candidate_roc_auc, 4)}</td>
                                            <td class="fl-mono">${num(m.parent_pr_auc, 4)} → ${num(m.candidate_pr_auc, 4)}</td>
                                            <td class="fl-mono">${pct(m.parent_recall_05_fpr)} → ${pct(m.candidate_recall_05_fpr_cal)}</td>
                                            <td class="fl-mono">${pct(m.parent_fpr_05, 2)} → ${pct(m.candidate_fpr_05_cal, 2)}</td>
                                        </tr>
                                    `
                                        )
                                        .join("")}
                                </tbody>
                            </table>
                        </div>
                    </details>`
                            : ""
                    }

                    <div class="fl-grid-2">
                        <div class="fl-subcard">
                            <h4 class="fl-mini-title">NPA Validation ROC-AUC &amp; PR-AUC Across Rounds (0 → ${activeNpa.rounds_completed})</h4>
                            <p class="fl-sub">Server validation monitor (N=${fmtInt(activeNpa.validation_monitor_samples)} · PHASE_B_TEST untouched)</p>
                            ${npaAucSvg}
                        </div>
                        <div class="fl-subcard">
                            <h4 class="fl-mini-title">NPA Weighted Log-Loss Descent Across Rounds (0 → ${activeNpa.rounds_completed})</h4>
                            <p class="fl-sub">Monotonic reduction under L2-regularized tree-normalized Newton leaf updates</p>
                            ${npaLossSvg}
                        </div>
                    </div>

                    <div class="table-container fl-table-scroll">
                        <table>
                            <thead><tr><th>Round</th><th>Status</th><th>ROC-AUC</th><th>PR-AUC</th><th>Weighted Log-Loss (Δ)</th><th>Max Leaf Δ (Clipped)</th><th>Recall @ 1% / 5% / 10% FPR</th><th>Runtime</th><th>Flower Payload</th></tr></thead>
                            <tbody>
                                ${(activeNpa.rounds || [])
                                    .map(
                                        (pt) => `
                                    <tr class="${pt.round_id === activeNpa.rounds_completed ? "fl-row-highlight" : ""}">
                                        <td class="fl-mono"><strong>R${pt.round_id}</strong><div class="fl-xs fl-muted">${esc(pt.stage_note)}</div></td>
                                        <td>${pill(pt.status, pt.status === "ACCEPTED" ? "green" : "neutral")}</td>
                                        <td class="fl-mono">${num(pt.roc_auc, 6)}</td>
                                        <td class="fl-mono">${num(pt.pr_auc, 6)}</td>
                                        <td class="fl-mono">${num(pt.weighted_log_loss, 6)} ${pt.round_id > 0 ? `<span class="fl-green fl-xs">(${signedDec(pt.weighted_loss_delta, 5)})</span>` : ""}</td>
                                        <td class="fl-mono">${pt.round_id === 0 ? "—" : `${num(pt.max_abs_leaf_delta, 5)} (${pt.num_clipped_leaves})`}</td>
                                        <td class="fl-mono fl-xs">${pct(pt.recall_at_01_fpr)} / ${pct(pt.recall_at_05_fpr)} / ${pct(pt.recall_at_10_fpr)}</td>
                                        <td class="fl-mono">${pt.round_id === 0 ? "—" : `${pt.round_runtime_sec.toFixed(2)}s`}</td>
                                        <td class="fl-mono fl-xs">${pt.round_id === 0 ? "—" : `${(pt.outbound_proto_bytes / 1024).toFixed(0)} KB out · ${(pt.inbound_proto_bytes / 1024).toFixed(0)} KB in`}</td>
                                    </tr>
                                `
                                    )
                                    .join("")}
                            </tbody>
                        </table>
                    </div>

                    ${
                        npaPilotA?.available && (npaPilotA.runs || []).length
                            ? `
                    <details class="fl-details">
                        <summary>Expand Phase C2.4B-1 Pilot-A Synthetic Applicant-Level DP-FL Verification (${npaPilotA.runs.length} runs · SYNTHETIC_ONLY)</summary>
                        <div class="table-container fl-table-scroll" style="margin-top:10px;">
                            <table>
                                <thead><tr><th>Pilot-A Run (Synthetic)</th><th>Rounds</th><th>Certified ε (Add/Rem · Repl)</th><th>Noise (σ_g / σ_h)</th><th>ROC-AUC (R0 → R3)</th><th>PR-AUC (R0 → R3)</th><th>Log-Loss (R0 → R3)</th></tr></thead>
                                <tbody>
                                    ${npaPilotA.runs
                                        .map(
                                            (r) => `
                                        <tr>
                                            <td><strong>${esc(r.label)}</strong></td>
                                            <td class="fl-mono">${r.rounds_accepted} / ${r.rounds_completed}</td>
                                            <td class="fl-mono fl-xs">${r.dp_enabled ? `ε=${r.certified_epsilon_add_remove} · repl=${r.certified_epsilon_replacement}` : "Non-DP control"}</td>
                                            <td class="fl-mono fl-xs">${r.sigma_grad != null ? `${r.sigma_grad} / ${r.sigma_hess}` : "0 / 0"}</td>
                                            <td class="fl-mono">${num(r.baseline_roc_auc, 4)} → ${num(r.final_roc_auc, 4)}</td>
                                            <td class="fl-mono">${num(r.baseline_pr_auc, 4)} → ${num(r.final_pr_auc, 4)}</td>
                                            <td class="fl-mono">${num(r.baseline_log_loss, 4)} → ${num(r.final_log_loss, 4)}</td>
                                        </tr>
                                    `
                                        )
                                        .join("")}
                                </tbody>
                            </table>
                        </div>
                    </details>`
                            : ""
                    }
                </section>`
                        : ""
                }

                <!-- SYMMETRICAL PRIVACY & GOVERNANCE POSTURE CARDS -->
                <div class="fl-grid-2">
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <h3>APP FedGBDT-Hybrid Privacy &amp; Deployment Posture</h3>
                            ${pill("DEPLOYED · NON-DP DISCLOSURE", "green")}
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Privacy Classification</span><div class="fl-kv-val fl-mono">${esc(data.privacy_classification)}</div></div>
                            <div><span class="fl-kv-label">Formal DP Enabled?</span><div class="fl-kv-val fl-mono">NO (dp_mode="off")</div></div>
                            <div><span class="fl-kv-label">Raw Bank Data Locality</span><div class="fl-kv-val fl-mono">3 isolated SQLite DBs</div></div>
                            <div><span class="fl-kv-label">Deployment Status</span><div class="fl-kv-val fl-mono fl-green">DEPLOYED (${esc(data.deployed_inference_version || "APP_FL_HYBRID_R5_v1")} · th=0.997426)</div></div>
                        </div>
                    </section>
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <h3>NPA Privacy &amp; Deployment Posture</h3>
                            ${pill(npaAuth ? "AUTHORIZED · DEPLOYED" : "NOT AUTHORIZED", npaAuth ? "green" : "red")}
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Data Authorization</span><div class="fl-kv-val fl-mono ${npaAuth ? "fl-green" : "fl-red"}">${esc(npa.data_authorization?.status)}</div></div>
                            <div><span class="fl-kv-label">NPA Readiness Verdict</span><div class="fl-kv-val fl-mono fl-green">${esc(npa.npa_fl_readiness_verdict)}</div></div>
                            <div><span class="fl-kv-label">Authorized Bank-Local Pool</span><div class="fl-kv-val fl-mono">${fmtInt(npa.r4_npa_feedback_state?.eligible_npa_feedback_rows)} rows (${npa.r4_npa_feedback_state?.synthetic_contract_fixtures_preserved} R4 fixtures)</div></div>
                            <div><span class="fl-kv-label">Deployment Status</span><div class="fl-kv-val fl-mono fl-green">DEPLOYED (${esc(data.deployed_npa_inference_version || "NPA_REF_LGBM_50_R5")} · th=0.744205)</div></div>
                        </div>
                    </section>
                </div>

                <!-- APP MODEL LINEAGE TABLE -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <div>
                            <h3>Original APP Model Lineage (Preserved Registry vs Deployed FedGBDT-Hybrid)</h3>
                            <p class="fl-sub">${esc(lineage.historical_vs_hybrid_distinction)}</p>
                        </div>
                    </div>
                    <div class="table-container fl-table-scroll">
                        <table>
                            <thead><tr><th>Model Version</th><th>Cohort Scope</th><th>Parent</th><th>Status</th><th>Trees</th><th>Training Method</th><th>Deployment State</th></tr></thead>
                            <tbody>
                                ${(lineage.historical_versions || [])
                                    .map(
                                        (v) => `
                                    <tr>
                                        <td class="fl-mono"><strong>${esc(v.model_version)}</strong></td>
                                        <td class="fl-mono fl-xs">${esc(v.cohort_group)}</td>
                                        <td class="fl-mono">${esc(v.parent_model_version || "—")}</td>
                                        <td class="fl-mono">${esc(v.promotion_status)}</td>
                                        <td class="fl-mono">${v.num_trees ?? "—"}</td>
                                        <td class="fl-mono fl-xs">${esc(v.training_method)}</td>
                                        <td>${v.is_deployed ? pill("CURRENTLY DEPLOYED", "green") : pill(v.model_version === "APP_B_v1" ? "SUPERSEDED BASELINE" : "HISTORICAL ARTIFACT", "neutral")}</td>
                                    </tr>
                                `
                                    )
                                    .join("")}
                                ${
                                    lineage.hybrid_experiment_candidate
                                        ? `
                                    <tr class="fl-row-highlight">
                                        <td class="fl-mono"><strong>${esc(lineage.hybrid_experiment_candidate.model_version)}</strong></td>
                                        <td class="fl-mono fl-xs">RESTORED_FEDGBDT_HYBRID_FL</td>
                                        <td class="fl-mono">${esc(lineage.hybrid_experiment_candidate.parent_model_version)}</td>
                                        <td class="fl-mono fl-xs">${esc(lineage.hybrid_experiment_candidate.governed_decision)}</td>
                                        <td class="fl-mono">${lineage.hybrid_experiment_candidate.trees_before} → ${lineage.hybrid_experiment_candidate.trees_after}</td>
                                        <td class="fl-mono fl-xs">FedGBDT-Hybrid (NON_DP_FEDGBDT_HYBRID)</td>
                                        <td>${lineage.hybrid_experiment_candidate.is_deployed ? pill("CURRENTLY DEPLOYED", "green") : pill("EXPERIMENT ONLY · NOT DEPLOYED", "amber")}</td>
                                    </tr>
                                `
                                        : ""
                                }
                            </tbody>
                        </table>
                    </div>
                </section>

                <!-- MULE & ATO COMPANION MODELS SCOPE NOTE -->
                <div class="fl-grid-2">
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Mule Account Detection — Live Stream Companion (SAFARI_MULE_RF_v1)</h3>
                                <p class="fl-sub">Active in real-time Kafka streaming alongside APP &amp; NPA FL models; centralized RF</p>
                            </div>
                            <div class="fl-pills">
                                ${pill("LIVE STREAM ACTIVE", "green")}
                                ${pill("RANDOM FOREST · 400T", "neutral")}
                            </div>
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Model Artifact</span><div class="fl-kv-val fl-mono">SAFARI_MULE_RF_v1 (29 features · th=0.22)</div></div>
                            <div><span class="fl-kv-label">2018 Holdout (N=19,667)</span><div class="fl-kv-val fl-mono fl-green">ROC-AUC 0.9998 · PR-AUC 0.9938 · F1 0.8102 (0 FP)</div></div>
                            <div><span class="fl-kv-label">Explainability</span><div class="fl-kv-val fl-mono">Live shap.TreeExplainer (prob space, ~15 ms)</div></div>
                            <div><span class="fl-kv-label">FL Scope Boundary</span><div class="fl-kv-val fl-mono">Synthetic AMLSim labels · outside LightGBM FL rounds</div></div>
                        </div>
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Account Takeover Detection — Live Stream Companion (SAFARI_ATO_XGB_v2)</h3>
                                <p class="fl-sub">Active in real-time Kafka streaming via exact 34-feature contract matching; centralized XGBoost</p>
                            </div>
                            <div class="fl-pills">
                                ${pill("LIVE STREAM ACTIVE", "green")}
                                ${pill("XGBOOST · 12 ACTIVE TREES", "neutral")}
                            </div>
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Model Artifact</span><div class="fl-kv-val fl-mono">SAFARI_ATO_XGB_v2 (34 features · th=0.498)</div></div>
                            <div><span class="fl-kv-label">Chronological X_test (N=750,000)</span><div class="fl-kv-val fl-mono">ROC-AUC 0.5945 · PR-AUC 0.0444 · Recall 99.58%</div></div>
                            <div><span class="fl-kv-label">Explainability</span><div class="fl-kv-val fl-mono">Native XGBoost TreeSHAP (log-odds, ~1.8 ms)</div></div>
                            <div><span class="fl-kv-label">FL Scope Boundary</span><div class="fl-kv-val fl-mono">Centralized XGBoost v2 · outside LightGBM FL rounds</div></div>
                        </div>
                    </section>
                </div>
            </div>
        `;

        // Wire FL toggles
        root.querySelectorAll("[data-app-track]").forEach((btn) => {
            btn.addEventListener("click", () => {
                state.appTrack = btn.getAttribute("data-app-track");
                renderFLView();
            });
        });
        root.querySelectorAll("[data-app-eval]").forEach((btn) => {
            btn.addEventListener("click", () => {
                state.appEvalMode = btn.getAttribute("data-app-eval");
                renderFLView();
            });
        });
        root.querySelectorAll("[data-npa-model]").forEach((btn) => {
            btn.addEventListener("click", () => {
                state.npaModelKey = btn.getAttribute("data-npa-model");
                renderFLView();
            });
        });
        root.querySelectorAll("[data-npa-eval]").forEach((btn) => {
            btn.addEventListener("click", () => {
                state.npaEvalMode = btn.getAttribute("data-npa-eval");
                renderFLView();
            });
        });
    }

    /* ======================================================================
       3. EVALUATION & GOVERNANCE VIEW (APP & NPA SYMMETRICAL)
       ====================================================================== */
    async function loadGovernance() {
        state.govLoading = true;
        state.govError = null;
        renderGovernanceView();
        try {
            const res = await fetch(`${API_BASE}/api/v1/recovery/governance`);
            if (!res.ok) throw new Error(`Governance API returned ${res.status}`);
            state.govData = await res.json();
        } catch (err) {
            state.govError = err.message || "Failed to load Evaluation & Governance data.";
        } finally {
            state.govLoading = false;
            renderGovernanceView();
        }
    }

    function renderGovernanceView() {
        const root = document.getElementById("governanceRoot");
        if (!root) return;

        if (state.govLoading && !state.govData) {
            root.innerHTML = `<div class="fl-banner fl-banner-info">Loading Evaluation &amp; Governance posture...</div>`;
            return;
        }
        if (state.govError && !state.govData) {
            root.innerHTML = `<div class="fl-banner fl-banner-danger">${esc(state.govError)}</div>`;
            return;
        }
        const g = state.govData;
        if (!g) return;

        const summary = g.hybrid_evaluation_summary || {};
        const npaGov = g.npa_governance || {};
        const npaAuth = Boolean(npaGov.authorized ?? npaGov.data_authorization?.authorized_for_real_data_ingestion);
        const npaEval = state.govNpaKey === "100" && npaGov.npa_evaluation_summary_100 ? npaGov.npa_evaluation_summary_100 : npaGov.npa_evaluation_summary;
        const c23 = npaGov.historical_c2_3_simulation || {};

        root.innerHTML = `
            <div class="fl-stack">
                <div class="fl-banner fl-banner-info">
                    <strong>Strict Governance Separation — APP &amp; NPA (Read-Only):</strong>
                    Model structural verification, three-bank federated training completion, operating-point evaluation (Fixed vs Calibrated),
                    and production promotion authorization are strictly decoupled for both <strong>APP</strong> and <strong>NPA</strong>.
                    Automatic promotion is disabled (<code class="fl-mono">auto_promotion_enabled = false</code>), and no bypass Promote button is exposed.
                </div>

                <!-- TOP 4 SYMMETRICAL KPIs (2 APP + 2 NPA) -->
                <div class="fl-grid-4">
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">APP Deployed FL Model</span>
                        <strong class="fl-kpi-value fl-mono fl-md fl-green">${esc(g.deployed_inference_version)}</strong>
                        <span class="fl-kpi-sub fl-mono">DEPLOYED (Live Stream) · Supersedes APP_B_v1 · FPR ${pct(summary.final_parent_measured_fpr, 2)}→${pct(summary.final_candidate_measured_fpr, 2)}</span>
                    </div>
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">APP Deployment Status</span>
                        <strong class="fl-kpi-value fl-mono fl-md fl-green">${esc(g.hybrid_governed_decision)}</strong>
                        <span class="fl-kpi-sub fl-mono">${esc(g.privacy_classification)} · Technical checks PASSED · Auto-promote off</span>
                    </div>
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">NPA Deployed FL Model</span>
                        <strong class="fl-kpi-value fl-mono fl-md fl-green">${esc(npaGov.deployed_inference_version || g.deployed_npa_inference_version || "NPA_REF_LGBM_50_R5")}</strong>
                        <span class="fl-kpi-sub fl-mono">DATA ${npaAuth ? "AUTHORIZED" : "BLOCKED"} · 50t ${c23.lgbm50_summary?.final_roc_auc?.toFixed(4)} AUC · PHASE_B_TEST untouched</span>
                    </div>
                    <div class="fl-kpi">
                        <span class="fl-kpi-label">NPA Deployment Status</span>
                        <strong class="fl-kpi-value fl-mono fl-md fl-green">${esc(npaGov.npa_governed_decision || "DEPLOYED")}</strong>
                        <span class="fl-kpi-sub fl-mono">NPA_REF_LGBM_50_R5 live · 100t standby (${c23.lgbm100_summary?.final_roc_auc?.toFixed(4)} AUC) · Auto-promote off</span>
                    </div>
                </div>

                <!-- SECTION 1: APP FOUR-STAGE GOVERNANCE -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <h3>APP Four-Stage Governance Separation — ${esc(g.hybrid_candidate_version)} (${summary.trees_before} → ${summary.trees_after} trees)</h3>
                        <div class="fl-pills">
                            ${pill("DATA AUTHORIZED", "green")}
                            ${pill("APP FL DEPLOYED", "green")}
                            ${pill("AUTO-PROMOTE DISABLED", "neutral")}
                        </div>
                    </div>
                    <div class="fl-grid-2">
                        ${(g.four_stage_separation || [])
                            .map(
                                (st) => `
                            <div class="fl-subcard">
                                <div class="fl-panel-head">
                                    <strong>${esc(st.title)}</strong>
                                    ${pill(st.status, stagePillTone(st.status))}
                                </div>
                                <p class="fl-sub">${esc(st.detail)}</p>
                            </div>
                        `
                            )
                            .join("")}
                    </div>
                    ${g.hybrid_governed_rationale ? `<div class="fl-banner fl-banner-info"><strong>APP Governance Rationale:</strong> ${esc(g.hybrid_governed_rationale)}</div>` : ""}
                </section>

                <!-- APP EVALUATION INTEGRITY -->
                ${
                    summary.available
                        ? `
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <h3>APP Evaluation Integrity &amp; Operating-Point Disclosure</h3>
                        ${pill("RETROSPECTIVE EVALUATION", "amber")}
                    </div>
                    <div class="fl-kv-grid">
                        <div><span class="fl-kv-label">Calibrated Confusion (N=${fmtInt(summary.final_sample_count)})</span><div class="fl-kv-val fl-mono">TP=${summary.final_candidate_calibrated_confusion?.tp}, FP=${summary.final_candidate_calibrated_confusion?.fp}, TN=${summary.final_candidate_calibrated_confusion?.tn}, FN=${summary.final_candidate_calibrated_confusion?.fn} (Parent FN=${summary.final_parent_confusion?.fn})</div></div>
                        <div><span class="fl-kv-label">Fixed vs Calibrated Recall Δ &amp; PR-AUC Δ</span><div class="fl-kv-val fl-mono">Fixed: ${signedPp(summary.fixed_recall_delta)} · Calibrated: ${signedPp(summary.calibrated_recall_delta)} · PR-AUC ${signedDec(summary.pr_auc_delta)}</div></div>
                        <div><span class="fl-kv-label">Blind Holdout Claim?</span><div class="fl-kv-val fl-mono">${String(summary.blind_holdout_claim)} (${esc(summary.evaluation_designation)})</div></div>
                        <div><span class="fl-kv-label">Privacy Classification</span><div class="fl-kv-val fl-mono">${esc(summary.privacy_classification)} (dp_enabled=${String(summary.dp_enabled)})</div></div>
                    </div>
                    <details class="fl-details">
                        <summary>Expand APP Fixed vs Calibrated Threshold &amp; Tail Enrichment Explanations</summary>
                        <div class="fl-stack" style="margin-top:10px;">
                            <p class="fl-sub"><strong>Fixed vs Validation-Calibrated Operating Points:</strong> ${esc(summary.fpr_and_threshold_explanation)}</p>
                            <p class="fl-sub"><strong>Why Final Evaluation Is Fraud-Enriched (10.84%):</strong> ${esc(summary.final_cohort_enrichment_explanation)}</p>
                        </div>
                    </details>
                </section>`
                        : ""
                }

                <!-- SECTION 2: NPA FOUR-STAGE GOVERNANCE (SYMMETRICAL TO APP) -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <h3>NPA Four-Stage Governance Separation — ${esc(npaGov.deployed_inference_version || "NPA_REF_LGBM_50_R5")} &amp; NPA_REF_LGBM_100 (5 Flower Rounds)</h3>
                        <div class="fl-pills">
                            ${pill(npaAuth ? "DATA AUTHORIZED" : "NOT AUTHORIZED", npaAuth ? "green" : "red")}
                            ${pill("NPA FL DEPLOYED", "green")}
                            ${pill("AUTO-PROMOTE DISABLED", "neutral")}
                        </div>
                    </div>
                    <div class="fl-grid-2">
                        ${(npaGov.npa_four_stage_separation || [])
                            .map(
                                (st) => `
                            <div class="fl-subcard">
                                <div class="fl-panel-head">
                                    <strong>${esc(st.title)}</strong>
                                    ${pill(st.status, stagePillTone(st.status))}
                                </div>
                                <p class="fl-sub">${esc(st.detail)}</p>
                            </div>
                        `
                            )
                            .join("")}
                    </div>
                    ${npaGov.npa_governed_rationale ? `<div class="fl-banner fl-banner-info"><strong>NPA Governance Rationale:</strong> ${esc(npaGov.npa_governed_rationale)}</div>` : ""}
                </section>

                <!-- NPA EVALUATION INTEGRITY (SYMMETRICAL TO APP) -->
                <section class="fl-panel">
                    <div class="fl-panel-head">
                        <h3>NPA Evaluation Integrity &amp; Operating-Point Disclosure (${esc(npaEval?.model_name || npaGov.reference_model)})</h3>
                        <div class="fl-pills">
                            <button type="button" class="fl-btn ${state.govNpaKey === "50" ? "fl-btn-primary" : ""}" data-gov-npa="50">NPA_REF_LGBM_50 (50t)</button>
                            <button type="button" class="fl-btn ${state.govNpaKey === "100" ? "fl-btn-primary" : ""}" data-gov-npa="100">NPA_REF_LGBM_100 (100t)</button>
                            ${pill("PHASE_B_TEST UNTOUCHED", "amber")}
                        </div>
                    </div>

                    ${
                        npaEval?.available
                            ? `
                    <div class="fl-kv-grid">
                        <div><span class="fl-kv-label">Calibrated Confusion @ 5% FPR (N=${fmtInt(npaEval.validation_sample_count)})</span><div class="fl-kv-val fl-mono">TP=${npaEval.candidate_calibrated_confusion?.tp}, FP=${npaEval.candidate_calibrated_confusion?.fp}, TN=${fmtInt(npaEval.candidate_calibrated_confusion?.tn)}, FN=${npaEval.candidate_calibrated_confusion?.fn} (Parent FN=${npaEval.parent_confusion?.fn})</div></div>
                        <div><span class="fl-kv-label">Calibrated Recall Δ, ROC-AUC Δ &amp; PR-AUC Δ</span><div class="fl-kv-val fl-mono">Cal Recall: ${signedPp(npaEval.calibrated_recall_delta)} · ROC-AUC ${signedDec(npaEval.roc_auc_delta)} · PR-AUC ${signedDec(npaEval.pr_auc_delta)}</div></div>
                        <div><span class="fl-kv-label">Blind Holdout Claim?</span><div class="fl-kv-val fl-mono">${String(npaEval.blind_holdout_claim)} (${esc(npaEval.evaluation_designation)})</div></div>
                        <div><span class="fl-kv-label">Privacy Classification</span><div class="fl-kv-val fl-mono">${esc(npaEval.privacy_classification)} (dp_enabled=${String(npaEval.dp_enabled)})</div></div>
                    </div>
                    <details class="fl-details">
                        <summary>Expand NPA Fixed vs Calibrated Threshold &amp; Validation Monitor Scope Explanations</summary>
                        <div class="fl-stack" style="margin-top:10px;">
                            <p class="fl-sub"><strong>Fixed vs Validation-Calibrated Operating Points:</strong> ${esc(npaEval.fpr_and_threshold_explanation)}</p>
                            <p class="fl-sub"><strong>Validation Monitor Scope &amp; PHASE_B_TEST Protection:</strong> ${esc(npaEval.validation_scope_explanation)}</p>
                        </div>
                    </details>`
                            : ""
                    }

                    ${
                        c23.available
                            ? `
                    <div class="table-container fl-table-scroll">
                        <table>
                            <thead><tr><th>NPA FL Track &amp; Scope</th><th>Rounds</th><th>Privacy Posture</th><th>Validation ROC-AUC (R0 → Final)</th><th>Validation PR-AUC (R0 → Final)</th><th>Weighted Log-Loss (R0 → Final)</th><th>Deployment State</th></tr></thead>
                            <tbody>
                                ${
                                    c23.lgbm50_summary
                                        ? `<tr class="fl-row-highlight"><td class="fl-mono"><strong>NPA_REF_LGBM_50_R5 (50t · Phase C2.3)</strong></td><td class="fl-mono">${c23.rounds_completed_per_model} / 5</td><td class="fl-mono fl-xs">NON-PRIVATE EXPERIMENTAL</td><td class="fl-mono">${num(c23.lgbm50_summary.baseline_roc_auc, 6)} → ${num(c23.lgbm50_summary.final_roc_auc, 6)} (+${num(c23.lgbm50_summary.roc_auc_delta, 6)})</td><td class="fl-mono">${num(c23.lgbm50_summary.baseline_pr_auc, 6)} → ${num(c23.lgbm50_summary.final_pr_auc, 6)} (+${num(c23.lgbm50_summary.pr_auc_delta, 6)})</td><td class="fl-mono">${num(c23.lgbm50_summary.baseline_weighted_log_loss, 6)} → ${num(c23.lgbm50_summary.final_weighted_log_loss, 6)}</td><td>${pill("CURRENTLY DEPLOYED (R5)", "green")}</td></tr>`
                                        : ""
                                }
                                ${
                                    c23.lgbm100_summary
                                        ? `<tr><td class="fl-mono"><strong>NPA_REF_LGBM_100 (100t · Phase C2.3)</strong></td><td class="fl-mono">${c23.rounds_completed_per_model} / 5</td><td class="fl-mono fl-xs">NON-PRIVATE EXPERIMENTAL</td><td class="fl-mono">${num(c23.lgbm100_summary.baseline_roc_auc, 6)} → ${num(c23.lgbm100_summary.final_roc_auc, 6)} (+${num(c23.lgbm100_summary.roc_auc_delta, 6)})</td><td class="fl-mono">${num(c23.lgbm100_summary.baseline_pr_auc, 6)} → ${num(c23.lgbm100_summary.final_pr_auc, 6)} (+${num(c23.lgbm100_summary.pr_auc_delta, 6)})</td><td class="fl-mono">${num(c23.lgbm100_summary.baseline_weighted_log_loss, 6)} → ${num(c23.lgbm100_summary.final_weighted_log_loss, 6)}</td><td>${pill("VALIDATED STANDBY", "neutral")}</td></tr>`
                                        : ""
                                }
                                ${(c23.pilot_a_runs || [])
                                    .filter((r) => r.dp_enabled)
                                    .map(
                                        (r) => `
                                    <tr>
                                        <td class="fl-mono">${esc(r.label)} (C2.4B-1)</td>
                                        <td class="fl-mono">${r.rounds_accepted} / ${r.rounds_completed}</td>
                                        <td class="fl-mono fl-xs">SYNTHETIC DP (ε=${r.certified_epsilon_add_remove})</td>
                                        <td class="fl-mono">${num(r.baseline_roc_auc, 4)} → ${num(r.final_roc_auc, 4)}</td>
                                        <td class="fl-mono">${num(r.baseline_pr_auc, 4)} → ${num(r.final_pr_auc, 4)}</td>
                                        <td class="fl-mono">${num(r.baseline_log_loss, 4)} → ${num(r.final_log_loss, 4)}</td>
                                        <td>${pill("SYNTHETIC_ONLY VERIFICATION", "neutral")}</td>
                                    </tr>
                                `
                                    )
                                    .join("")}
                            </tbody>
                        </table>
                    </div>`
                            : ""
                    }
                </section>

                <!-- BOTTOM 2-COLUMN REGISTRY & NPA AUTHORIZATION -->
                <div class="fl-grid-2">
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Preserved Historical APP Registry Artifacts</h3>
                                <p class="fl-sub">Untouched in models/app/registry_index.json (${(g.historical_app_experiments || []).length} historical FL artifacts)</p>
                            </div>
                            ${pill("HISTORICAL REGISTRY", "neutral")}
                        </div>
                        <div class="table-container fl-table-scroll">
                            <table>
                                <thead><tr><th>Version</th><th>Parent</th><th>Status</th><th>Trees</th><th>Training Method</th></tr></thead>
                                <tbody>
                                    ${(g.historical_app_experiments || [])
                                        .map(
                                            (v) => `
                                        <tr>
                                            <td class="fl-mono"><strong>${esc(v.model_version)}</strong></td>
                                            <td class="fl-mono">${esc(v.parent_model_version || "—")}</td>
                                            <td class="fl-mono">${esc(v.promotion_status)}</td>
                                            <td class="fl-mono">${v.num_trees ?? "—"}</td>
                                            <td class="fl-mono fl-xs">${esc(v.training_method)}</td>
                                        </tr>
                                    `
                                        )
                                        .join("")}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <h3>NPA Data-Rights &amp; Deployment Posture</h3>
                            ${pill(npaAuth ? "AUTHORIZED · DEPLOYED" : "NOT AUTHORIZED", npaAuth ? "green" : "red")}
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Deployed FL Model</span><div class="fl-kv-val fl-mono fl-green">${esc(npaGov.deployed_inference_version || "NPA_REF_LGBM_50_R5")}</div></div>
                            <div><span class="fl-kv-label">Data Authorization</span><div class="fl-kv-val fl-mono ${npaAuth ? "fl-green" : "fl-red"}">${esc(npaGov.data_authorization?.status || "BLOCKED")}</div></div>
                            <div><span class="fl-kv-label">C2.3 Completed FL</span><div class="fl-kv-val fl-mono">${c23.rounds_completed_per_model || 5}r · 50t ${c23.lgbm50_summary?.final_roc_auc?.toFixed(4)} / 100t ${c23.lgbm100_summary?.final_roc_auc?.toFixed(4)} AUC</div></div>
                            <div><span class="fl-kv-label">Deployment Status</span><div class="fl-kv-val fl-mono fl-green">DEPLOYED (Owner-Approved · Pilot-A: ${c23.pilot_a_synthetic_dp_runs || 4} DP runs)</div></div>
                        </div>
                        <ul class="fl-req-list">
                            ${(npaGov.protected_data_requirements || []).map((req) => `<li>${esc(req)}</li>`).join("")}
                        </ul>
                    </section>
                </div>

                <!-- SECTION 3: MULE & ATO COMPANION DETECTORS GOVERNANCE & PROVENANCE -->
                <div class="fl-grid-2">
                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>Mule Detector Governance — SAFARI_MULE_RF_v1 (400t · 29f)</h3>
                                <p class="fl-sub">Exact 29-feature contract routing in Kafka live stream</p>
                            </div>
                            <div class="fl-pills">
                                ${pill("LIVE STREAM DEPLOYED", "green")}
                                ${pill("SYNTHETIC AMLSIM", "amber")}
                            </div>
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">2018 Holdout Confusion (N=19,667)</span><div class="fl-kv-val fl-mono">TP=286, FP=0, TN=19,247, FN=134 (th=0.22)</div></div>
                            <div><span class="fl-kv-label">Verified Holdout Metrics</span><div class="fl-kv-val fl-mono fl-green">ROC-AUC 0.9998 · PR-AUC 0.9938 · F1 0.8102</div></div>
                            <div><span class="fl-kv-label">Streaming Isolation</span><div class="fl-kv-val fl-mono">1,000 label-free 2018_temporal_holdout rows only</div></div>
                            <div><span class="fl-kv-label">Provenance Disclosure</span><div class="fl-kv-val fl-mono fl-amber">Synthetic AMLSim · Centralized RF (non-FL)</div></div>
                        </div>
                    </section>

                    <section class="fl-panel">
                        <div class="fl-panel-head">
                            <div>
                                <h3>ATO Detector Governance — SAFARI_ATO_XGB_v2 (12t · 34f)</h3>
                                <p class="fl-sub">Exact 34-feature behavioral contract routing in Kafka live stream</p>
                            </div>
                            <div class="fl-pills">
                                ${pill("LIVE STREAM DEPLOYED", "green")}
                                ${pill("HIGH-RECALL TRIAGE", "amber")}
                            </div>
                        </div>
                        <div class="fl-kv-grid">
                            <div><span class="fl-kv-label">Chronological X_test (N=750,000)</span><div class="fl-kv-val fl-mono">Recall 99.58% · Precision 4.39% · F1 0.0842 (th=0.498)</div></div>
                            <div><span class="fl-kv-label">Discrimination &amp; Parity</span><div class="fl-kv-val fl-mono">ROC-AUC 0.5945 · PR-AUC 0.0444 · SHAP err &lt; 1e-7</div></div>
                            <div><span class="fl-kv-label">Streaming Isolation</span><div class="fl-kv-val fl-mono">1,000 label-free final-15% X_test rows · 4 leakage cols dropped</div></div>
                            <div><span class="fl-kv-label">Provenance Disclosure</span><div class="fl-kv-val fl-mono fl-amber">High-recall triage baseline · Centralized XGB (non-FL)</div></div>
                        </div>
                    </section>
                </div>
            </div>
        `;

        root.querySelectorAll("[data-gov-npa]").forEach((btn) => {
            btn.addEventListener("click", () => {
                state.govNpaKey = btn.getAttribute("data-gov-npa");
                renderGovernanceView();
            });
        });
    }

    /* ======================================================================
       VIEW NAVIGATION ROUTER (INTEGRATES WITH FRIEND'S SIDEBAR)
       ====================================================================== */
    const VIEW_META = {
        overview: {
            eyebrow: "SAFARI COMMAND CENTER",
            title: "Stream Session Overview",
            subtitle: "Per-session real-time analytics across SAFARI's APP & NPA FL models and Mule RF & ATO XGBoost detectors.",
        },
        live: {
            eyebrow: "MONITORING / LIVE SIMULATION",
            title: "Live Simulation",
            subtitle: "Real-time fraud detection powered by federated learning.",
        },
        verification: {
            eyebrow: "FEDERATED VERIFICATION · APP, NPA, MULE & ATO SCOPE",
            title: "Three-Bank Delayed Verification",
            subtitle: "Isolated bank-local verification stores, server-authorized confusion matrices, and Mule/ATO holdout scope.",
        },
        fl: {
            eyebrow: "FEDERATED LEARNING · APP, NPA, MULE & ATO STATUS",
            title: "Federated Learning Showcase",
            subtitle: "APP FedGBDT-Hybrid, NPA Phase C2.3 Flower rounds, and Mule RF / ATO XGBoost live stream companion status.",
        },
        governance: {
            eyebrow: "MODEL GOVERNANCE · READ-ONLY",
            title: "Evaluation & Governance",
            subtitle: "Four-stage governance separation for APP & NPA FL, plus Mule RF & ATO XGBoost holdout provenance.",
        },
        transactions: {
            eyebrow: "AMLSIM TRANSACTION NETWORK · CYTOSCAPE",
            title: "Transaction Graph",
            subtitle: "Directed transfers from origin accounts to beneficiary accounts with SAR indicator inspection.",
        },
        "mule-chains": {
            eyebrow: "AMLSIM MULE-CHAIN CATALOGUE",
            title: "Mule Chains",
            subtitle: "Explore alert-associated transfer topologies (Cycle, Gather → Scatter, Scatter → Gather) and account roles.",
        },
    };

    function switchView(viewKey, scrollTargetId) {
        const normalized = VIEW_META[viewKey] ? viewKey : "overview";
        document.querySelectorAll(".view-panel").forEach((el) => {
            el.classList.toggle("hidden", el.id !== `view-${normalized}`);
        });
        document.querySelectorAll("aside.sidebar nav a[data-view]").forEach((a) => {
            const linkView = a.getAttribute("data-view");
            const linkScroll = a.getAttribute("data-scroll");
            const isActive = scrollTargetId
                ? linkView === normalized && linkScroll === scrollTargetId
                : linkView === normalized && !linkScroll;
            a.classList.toggle("active", isActive);
        });

        const meta = VIEW_META[normalized];
        const eyebrowEl = document.getElementById("headerEyebrow");
        const titleEl = document.getElementById("headerTitle");
        const subEl = document.getElementById("headerSubtitle");
        if (eyebrowEl) eyebrowEl.textContent = meta.eyebrow;
        if (titleEl) titleEl.textContent = meta.title;
        if (subEl) subEl.textContent = meta.subtitle;

        if (normalized === "overview") {
            void window.SafariOverview?.loadOverviewAnalytics();
        } else if (normalized === "verification" && !state.verPub && !state.verLoading) {
            void loadVerificationPublic();
        } else if (normalized === "fl" && !state.flData && !state.flLoading) {
            void loadFLShowcase();
        } else if (normalized === "governance" && !state.govData && !state.govLoading) {
            void loadGovernance();
        } else if (normalized === "transactions") {
            void window.SafariMuleExplorer?.initTransactionsView();
        } else if (normalized === "mule-chains") {
            void window.SafariMuleExplorer?.initMuleChainsView();
        }

        if (scrollTargetId) {
            document.getElementById(scrollTargetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
        } else {
            window.scrollTo({ top: 0, behavior: "instant" });
        }
    }

    function parseHash() {
        const h = (window.location.hash || "").replace(/^#\/?/, "").toLowerCase();
        if (h === "live" || h === "live-simulation") return "live";
        if (h === "verification" || h === "three-bank-verification") return "verification";
        if (h === "fl" || h === "federated-learning") return "fl";
        if (h === "governance" || h === "evaluation-governance") return "governance";
        if (h === "transactions" || h === "transaction-graph") return "transactions";
        if (h === "mule-chains" || h === "mule_chains") return "mule-chains";
        return "overview";
    }

    function initNavigation() {
        document.querySelectorAll("aside.sidebar nav a[data-view]").forEach((link) => {
            link.addEventListener("click", (e) => {
                e.preventDefault();
                const view = link.getAttribute("data-view");
                const scrollTarget = link.getAttribute("data-scroll");
                const hashMap = {
                    overview: "#overview",
                    live: "#live-simulation",
                    verification: "#verification",
                    fl: "#federated-learning",
                    governance: "#governance",
                    transactions: "#transaction-graph",
                    "mule-chains": "#mule-chains",
                };
                if (hashMap[view] && window.location.hash !== hashMap[view]) {
                    history.replaceState(null, "", hashMap[view]);
                }
                switchView(view, scrollTarget);
            });
        });

        window.addEventListener("hashchange", () => {
            switchView(parseHash());
        });

        switchView(parseHash());
    }

    window.SafariFLPages = {
        initNavigation,
        switchView,
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initNavigation);
    } else {
        initNavigation();
    }
})();
