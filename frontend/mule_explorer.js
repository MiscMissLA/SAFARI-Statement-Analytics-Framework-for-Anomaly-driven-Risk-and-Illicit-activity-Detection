/**
 * SAFARI Graph & Mule Explorer Views (Transaction Graph + Mule Chains)
 * Ported cleanly from safari-mule-explorer to zero-build vanilla JS + Cytoscape.
 */
(function () {
    "use strict";

    const MAX_EDGES = 160;
    const MAX_TABLE_ROWS = 200;

    function resolveDataUrl(filename) {
        const path = window.location.pathname || "/";
        if (path.startsWith("/ui")) {
            return `/ui/data/${filename}`;
        }
        return `data/${filename}`;
    }

    function esc(str) {
        return String(str ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    function amountValue(value) {
        const number = Number(value);
        return Number.isFinite(number) ? number : 0;
    }

    function displayAmount(value) {
        return amountValue(value).toLocaleString(undefined, {
            maximumFractionDigits: 2,
        });
    }

    function formatMoney(value) {
        if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
        return new Intl.NumberFormat("en-IN", {
            style: "currency",
            currency: "INR",
            maximumFractionDigits: 2,
        }).format(Number(value));
    }

    function formatDate(value) {
        if (!value) return "—";
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
    }

    function alertTypeOf(edge) {
        return edge.alert_type ?? edge.alertType ?? edge.alert_context?.alert_type ?? null;
    }

    function alertIdOf(edge) {
        const value = edge.alert_id ?? edge.alertId ?? edge.alert_context?.alert_id;
        if (value === undefined || value === null || value === "" || Number(value) === -1) {
            return null;
        }
        return value;
    }

    function isSar(edge) {
        return edge.is_sar === true || edge.is_sar === 1 || String(edge.is_sar).toLowerCase() === "true";
    }

    function avatarSvg(priorSar) {
        return `
            <span class="transaction-avatar${priorSar ? " has-prior-sar" : ""}" aria-label="${priorSar ? "Account with prior SAR indicator" : "Account"}">
                <svg viewBox="0 0 48 48" role="img" aria-hidden="true">
                    <circle cx="24" cy="24" r="21.5" fill="none" stroke="currentColor" stroke-width="1.5" />
                    <circle cx="24" cy="17" r="7" fill="currentColor" />
                    <path d="M11 38c1-8 6-12 13-12s12 4 13 12" fill="currentColor" />
                </svg>
            </span>
        `;
    }

    /* ======================================================================
       1. TRANSACTION GRAPH (CYTOSCAPE)
       ====================================================================== */
    const txState = {
        initialized: false,
        loading: false,
        data: null,
        error: "",
        accountMap: new Map(),
        edgesByAccount: new Map(),
        quickAccounts: [],
        search: "",
        selectedAccount: "",
        selectedTransaction: null,
        direction: "all",
        sarOnly: false,
        minAmount: "",
        maxAmount: "",
        startDate: "",
        endDate: "",
        cy: null,
    };

    async function initTransactionsView() {
        const root = document.getElementById("transactionsRoot");
        if (!root) return;
        if (txState.initialized && txState.data) {
            if (txState.cy) {
                txState.cy.resize();
                txState.cy.fit(undefined, 40);
            }
            return;
        }
        if (txState.loading) return;

        txState.loading = true;
        root.innerHTML = `
            <section class="transaction-explorer">
                <div class="transaction-panel transaction-muted">Loading simulated bank transaction data…</div>
            </section>
        `;

        try {
            const url = resolveDataUrl("safari_transaction_graph.json");
            const resp = await fetch(url);
            if (!resp.ok) {
                throw new Error(`Unable to load transaction data. Server response: ${resp.status}.`);
            }
            const json = await resp.json();
            if (!Array.isArray(json.nodes) || !Array.isArray(json.edges)) {
                throw new Error("The transaction data has an unexpected structure.");
            }
            txState.data = json;
            txState.accountMap = new Map(json.nodes.map((a) => [String(a.acct_id), a]));
            txState.edgesByAccount = new Map();
            const sarDegree = new Map();

            json.edges.forEach((edge) => {
                const src = String(edge.source);
                const dst = String(edge.target);
                if (!txState.edgesByAccount.has(src)) txState.edgesByAccount.set(src, []);
                txState.edgesByAccount.get(src).push(edge);
                if (dst !== src) {
                    if (!txState.edgesByAccount.has(dst)) txState.edgesByAccount.set(dst, []);
                    txState.edgesByAccount.get(dst).push(edge);
                }
                if (isSar(edge)) {
                    sarDegree.set(src, (sarDegree.get(src) || 0) + 1);
                    sarDegree.set(dst, (sarDegree.get(dst) || 0) + 1);
                }
            });

            txState.quickAccounts = [...sarDegree.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 6)
                .map(([id]) => id);
            if (!txState.quickAccounts.length) {
                txState.quickAccounts = json.nodes.slice(0, 6).map((n) => String(n.acct_id));
            }

            txState.error = "";
            txState.initialized = true;
            renderTransactionsShell(root);
        } catch (err) {
            txState.error = err.message || "Unable to load transaction data.";
            root.innerHTML = `
                <section class="transaction-explorer">
                    <div class="transaction-panel">
                        <h2>Unable to load transaction network</h2>
                        <p class="transaction-error">${esc(txState.error)}</p>
                        <p class="transaction-muted">Confirm that <code>safari_transaction_graph.json</code> is in <code>frontend/data/</code>, then refresh.</p>
                    </div>
                </section>
            `;
        } finally {
            txState.loading = false;
        }
    }

    function getAccountTransactions() {
        if (!txState.selectedAccount) return [];
        return txState.edgesByAccount.get(String(txState.selectedAccount)) || [];
    }

    function getVisibleTransactions() {
        const selected = String(txState.selectedAccount);
        let rows = getAccountTransactions();
        if (txState.direction === "incoming") {
            rows = rows.filter((e) => String(e.target) === selected);
        } else if (txState.direction === "outgoing") {
            rows = rows.filter((e) => String(e.source) === selected);
        }
        if (txState.sarOnly) rows = rows.filter(isSar);
        if (txState.minAmount !== "") {
            const minVal = Number(txState.minAmount);
            rows = rows.filter((e) => amountValue(e.amount) >= minVal);
        }
        if (txState.maxAmount !== "") {
            const maxVal = Number(txState.maxAmount);
            rows = rows.filter((e) => amountValue(e.amount) <= maxVal);
        }
        if (txState.startDate) {
            const startMs = new Date(`${txState.startDate}T00:00:00`).getTime();
            rows = rows.filter((e) => {
                const ms = new Date(e.timestamp).getTime();
                return Number.isFinite(ms) && ms >= startMs;
            });
        }
        if (txState.endDate) {
            const endMs = new Date(`${txState.endDate}T23:59:59.999`).getTime();
            rows = rows.filter((e) => {
                const ms = new Date(e.timestamp).getTime();
                return Number.isFinite(ms) && ms <= endMs;
            });
        }
        return [...rows].sort((a, b) => {
            const sarDiff = Number(isSar(b)) - Number(isSar(a));
            if (sarDiff) return sarDiff;
            return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
        });
    }

    function renderTransactionsShell(root) {
        const d = txState.data;
        const sarTotal = d.metadata?.sar_transactions ?? d.edges.filter(isSar).length;
        const sourceTotal = d.metadata?.total_transactions_in_source ?? "—";

        root.innerHTML = `
            <section class="transaction-explorer">
                <div class="transaction-panel">
                    <h2>Simulated Bank Transaction Network</h2>
                    <p class="transaction-muted">
                        Explore simulated bank transfers. Arrows show transfer direction. Red connections indicate transactions labelled for a Suspicious Activity Report (SAR). A SAR label or prior SAR indicator is an investigation signal, not proof of fraud.
                    </p>
                    <div class="transaction-metrics">
                        <div class="transaction-metric">
                            <div class="transaction-metric-label">Accounts in export</div>
                            <strong class="transaction-metric-value">${d.nodes.length.toLocaleString()}</strong>
                        </div>
                        <div class="transaction-metric">
                            <div class="transaction-metric-label">Transactions in export</div>
                            <strong class="transaction-metric-value">${d.edges.length.toLocaleString()}</strong>
                        </div>
                        <div class="transaction-metric">
                            <div class="transaction-metric-label">SAR-labelled transactions</div>
                            <strong class="transaction-metric-value">${Number(sarTotal).toLocaleString()}</strong>
                        </div>
                        <div class="transaction-metric">
                            <div class="transaction-metric-label">Transactions in source dataset</div>
                            <strong class="transaction-metric-value">${Number.isFinite(Number(sourceTotal)) ? Number(sourceTotal).toLocaleString() : esc(sourceTotal)}</strong>
                        </div>
                    </div>
                </div>

                <div class="transaction-panel">
                    <form id="txSearchForm" class="transaction-search">
                        <input id="txSearchInput" value="${esc(txState.search)}" placeholder="Search by account identifier, e.g. 311" aria-label="Search by account identifier" />
                        <button class="secondary-button" type="submit">Explore account</button>
                        <button id="txResetAllBtn" class="secondary-button" type="button">Reset</button>
                    </form>
                    <div id="txSuggestionsArea"></div>
                    <div id="txErrorArea"></div>
                </div>

                <div id="txDynamicArea"></div>
            </section>
        `;

        const form = root.querySelector("#txSearchForm");
        const input = root.querySelector("#txSearchInput");
        const resetBtn = root.querySelector("#txResetAllBtn");

        form.addEventListener("submit", (ev) => {
            ev.preventDefault();
            const q = txState.search.trim();
            if (txState.accountMap.has(q)) {
                openAccount(q);
            } else {
                const matches = getSuggestions(q);
                if (matches.length > 0) {
                    openAccount(matches[0].acct_id);
                } else {
                    txState.error = "No matching account identifier was found in the exported data.";
                    renderTxSuggestionsAndError();
                }
            }
        });

        input.addEventListener("input", () => {
            txState.search = input.value;
            txState.error = "";
            renderTxSuggestionsAndError();
        });

        resetBtn.addEventListener("click", () => {
            txState.search = "";
            txState.selectedAccount = "";
            txState.selectedTransaction = null;
            resetTxFiltersOnly();
            input.value = "";
            renderTxSuggestionsAndError();
            renderTxDynamicArea();
        });

        renderTxSuggestionsAndError();
        renderTxDynamicArea();
    }

    function getSuggestions(queryStr) {
        const q = String(queryStr || "").trim().toLowerCase();
        if (!q || !txState.data) return [];
        return txState.data.nodes
            .filter((a) => String(a.acct_id).toLowerCase().includes(q))
            .slice(0, 8);
    }

    function renderTxSuggestionsAndError() {
        const sugArea = document.getElementById("txSuggestionsArea");
        const errArea = document.getElementById("txErrorArea");
        if (!sugArea || !errArea) return;

        const suggestions = getSuggestions(txState.search);
        if (suggestions.length > 0 && txState.search.trim()) {
            sugArea.innerHTML = `
                <p class="transaction-muted" style="margin-top:10px;margin-bottom:0;">Matching accounts</p>
                <div class="transaction-suggestions">
                    ${suggestions.map((a) => `<button class="secondary-button" type="button" data-open-acct="${esc(a.acct_id)}">${esc(a.acct_id)}</button>`).join("")}
                </div>
            `;
        } else if (!txState.selectedAccount && txState.quickAccounts.length) {
            sugArea.innerHTML = `
                <p class="transaction-muted" style="margin-top:10px;margin-bottom:0;">Suggested high-activity SAR accounts</p>
                <div class="transaction-suggestions">
                    ${txState.quickAccounts.map((id) => `<button class="secondary-button" type="button" data-open-acct="${esc(id)}">Account ${esc(id)}</button>`).join("")}
                </div>
            `;
        } else {
            sugArea.innerHTML = "";
        }

        sugArea.querySelectorAll("[data-open-acct]").forEach((btn) => {
            btn.addEventListener("click", () => openAccount(btn.getAttribute("data-open-acct")));
        });

        errArea.innerHTML = txState.error ? `<p class="transaction-error" style="margin-top:10px;margin-bottom:0;">${esc(txState.error)}</p>` : "";
    }

    function openAccount(accountId) {
        txState.selectedAccount = String(accountId);
        txState.search = String(accountId);
        txState.selectedTransaction = null;
        txState.error = "";
        const input = document.getElementById("txSearchInput");
        if (input) input.value = txState.search;
        renderTxSuggestionsAndError();
        renderTxDynamicArea();
    }

    function resetTxFiltersOnly() {
        txState.direction = "all";
        txState.sarOnly = false;
        txState.minAmount = "";
        txState.maxAmount = "";
        txState.startDate = "";
        txState.endDate = "";
        txState.selectedTransaction = null;
        txState.error = "";
    }

    function renderTxDynamicArea() {
        const dyn = document.getElementById("txDynamicArea");
        if (!dyn) return;

        if (txState.cy) {
            txState.cy.destroy();
            txState.cy = null;
        }

        const selected = txState.selectedAccount;
        const selectedProfile = selected ? txState.accountMap.get(String(selected)) : null;
        const accountTx = getAccountTransactions();
        const visibleTx = getVisibleTransactions();

        let profileHtml = "";
        if (selected && selectedProfile) {
            const incoming = accountTx.filter((e) => String(e.target) === String(selected));
            const outgoing = accountTx.filter((e) => String(e.source) === String(selected));
            const counterparties = new Set(
                accountTx.map((e) => (String(e.source) === String(selected) ? String(e.target) : String(e.source)))
            );
            const incomingAmt = incoming.reduce((s, e) => s + amountValue(e.amount), 0);
            const outgoingAmt = outgoing.reduce((s, e) => s + amountValue(e.amount), 0);
            const sarCount = accountTx.filter(isSar).length;
            const priorSar = amountValue(selectedProfile.prior_sar_count) > 0;

            profileHtml = `
                <div class="transaction-panel">
                    <div class="transaction-profile">
                        ${avatarSvg(priorSar)}
                        <div class="transaction-profile-info">
                            <span class="transaction-metric-label">ACCOUNT INVESTIGATION</span>
                            <h2>Account ${esc(selected)}</h2>
                            <p class="transaction-muted">
                                Bank ID: ${esc(selectedProfile.bank_id ?? "Unknown")} · Account type: ${esc(selectedProfile.type ?? "Unknown")}
                            </p>
                            <span class="transaction-status${priorSar ? " status-warning" : ""}">
                                Prior SAR count: ${esc(selectedProfile.prior_sar_count ?? 0)}
                            </span>
                        </div>
                    </div>
                    <div class="transaction-metrics">
                        <div class="transaction-metric"><div class="transaction-metric-label">Incoming transfers</div><strong class="transaction-metric-value">${incoming.length}</strong></div>
                        <div class="transaction-metric"><div class="transaction-metric-label">Outgoing transfers</div><strong class="transaction-metric-value">${outgoing.length}</strong></div>
                        <div class="transaction-metric"><div class="transaction-metric-label">Incoming total amount</div><strong class="transaction-metric-value">${esc(displayAmount(incomingAmt))}</strong></div>
                        <div class="transaction-metric"><div class="transaction-metric-label">Outgoing total amount</div><strong class="transaction-metric-value">${esc(displayAmount(outgoingAmt))}</strong></div>
                        <div class="transaction-metric"><div class="transaction-metric-label">Unique counterparties</div><strong class="transaction-metric-value">${counterparties.size}</strong></div>
                        <div class="transaction-metric"><div class="transaction-metric-label">SAR-labelled transfers</div><strong class="transaction-metric-value">${sarCount}</strong></div>
                    </div>
                    <p class="transaction-muted" style="margin-top:12px;margin-bottom:0;">
                        These figures are calculated from the transactions in the exported subset, not necessarily the account's complete banking history.
                    </p>
                </div>
            `;
        }

        const selectedEdges = visibleTx.slice(0, MAX_EDGES);
        const nodeIdSet = new Set(selected ? [String(selected)] : []);
        selectedEdges.forEach((e) => {
            nodeIdSet.add(String(e.source));
            nodeIdSet.add(String(e.target));
        });
        const graphNodes = [...nodeIdSet]
            .map((id) => txState.accountMap.get(id))
            .filter(Boolean)
            .map((acct) => ({
                data: {
                    id: String(acct.acct_id),
                    label: String(acct.acct_id),
                    priorReportIndicator: amountValue(acct.prior_sar_count) > 0,
                    isSelected: String(acct.acct_id) === String(selected),
                },
            }));
        const graphEdges = selectedEdges.map((edge) => ({
            data: {
                id: `tx-${edge.transaction_id}`,
                source: String(edge.source),
                target: String(edge.target),
                transactionId: String(edge.transaction_id),
                amount: edge.amount,
                timestamp: edge.timestamp,
                transactionType: edge.transaction_type ?? edge.tx_type,
                hasSuspiciousReportLabel: isSar(edge),
                alertId: alertIdOf(edge),
                alertType: alertTypeOf(edge),
            },
        }));

        const graphPanelHtml = `
            <div class="transaction-panel">
                <div class="transaction-section-heading">
                    <h3>${selected ? `Transactions around account ${esc(selected)}` : "Choose an account to explore"}</h3>
                    <span class="transaction-muted">${graphNodes.length} accounts · ${graphEdges.length} transfers shown in graph</span>
                </div>
                ${
                    selected && graphEdges.length > 0
                        ? `
                    <div class="transaction-graph-wrapper">
                        <div id="txCyStage" class="transaction-graph-stage"></div>
                        <div class="tx-zoom-controls">
                            <button type="button" id="txZoomInBtn" title="Zoom in">+</button>
                            <button type="button" id="txZoomOutBtn" title="Zoom out">−</button>
                            <button type="button" id="txFitBtn" title="Fit graph">Fit</button>
                        </div>
                        <div class="transaction-legend">
                            <span><i class="legend-selected"></i> Selected account</span>
                            <span><i class="legend-other"></i> Other account</span>
                            <span><i class="legend-sar"></i> SAR-labelled transfer</span>
                            <span><i class="legend-prior"></i> Prior SAR indicator</span>
                        </div>
                    </div>
                    <p class="transaction-muted" style="margin-top:10px;margin-bottom:0;">
                        Showing up to ${MAX_EDGES} transfers matching the filters. Select an edge or a table row to inspect a transfer.
                    </p>
                    `
                        : `<p class="transaction-muted" style="margin:0;">${selected ? "No transfers match the active filters for this account." : "Search for an account (or pick a suggested account above) to view its connected transfers."}</p>`
                }
            </div>
        `;

        let historyPanelHtml = "";
        if (selected) {
            const tableRowsHtml = visibleTx.length
                ? visibleTx
                      .slice(0, MAX_TABLE_ROWS)
                      .map((edge) => {
                          const incoming = String(edge.target) === String(selected);
                          const active = String(txState.selectedTransaction?.transactionId) === String(edge.transaction_id);
                          const alertType = alertTypeOf(edge);
                          const alertId = alertIdOf(edge);
                          const sar = isSar(edge);
                          return `
                            <tr class="${sar ? "sar-row" : ""} ${active ? "selected-row" : ""}" data-tx-id="${esc(edge.transaction_id)}" tabindex="0" aria-selected="${active}">
                                <td class="fl-mono">${esc(edge.transaction_id)}</td>
                                <td>${incoming ? "Incoming" : "Outgoing"}</td>
                                <td class="fl-mono">${esc(incoming ? edge.source : edge.target)}</td>
                                <td class="fl-mono">${esc(displayAmount(edge.amount))}</td>
                                <td class="fl-mono">${esc(formatDate(edge.timestamp))}</td>
                                <td><span class="transaction-status${sar ? " status-warning" : ""}">${sar ? "Yes" : "No"}</span></td>
                                <td>${esc(alertType ?? "Not included in export")}</td>
                                <td class="fl-mono">${esc(alertId ?? "—")}</td>
                            </tr>
                          `;
                      })
                      .join("")
                : `<tr><td colspan="8">No transfers match these filters.</td></tr>`;

            historyPanelHtml = `
                <div class="transaction-panel">
                    <div class="transaction-section-heading">
                        <h3>Transaction history</h3>
                        <span class="transaction-muted">${visibleTx.length.toLocaleString()} matching records</span>
                    </div>
                    <div class="transaction-filters">
                        <label>
                            Transfer direction
                            <select id="txFilterDir">
                                <option value="all"${txState.direction === "all" ? " selected" : ""}>Incoming and outgoing</option>
                                <option value="incoming"${txState.direction === "incoming" ? " selected" : ""}>Incoming only</option>
                                <option value="outgoing"${txState.direction === "outgoing" ? " selected" : ""}>Outgoing only</option>
                            </select>
                        </label>
                        <label class="transaction-checkbox">
                            <input id="txFilterSar" type="checkbox"${txState.sarOnly ? " checked" : ""} />
                            SAR-labelled transfers only
                        </label>
                        <label>
                            Minimum amount
                            <input id="txFilterMin" type="number" min="0" step="any" value="${esc(txState.minAmount)}" placeholder="No minimum" />
                        </label>
                        <label>
                            Maximum amount
                            <input id="txFilterMax" type="number" min="0" step="any" value="${esc(txState.maxAmount)}" placeholder="No maximum" />
                        </label>
                        <label>
                            From date
                            <input id="txFilterStart" type="date" value="${esc(txState.startDate)}"${txState.endDate ? ` max="${esc(txState.endDate)}"` : ""} />
                        </label>
                        <label>
                            To date
                            <input id="txFilterEnd" type="date" value="${esc(txState.endDate)}"${txState.startDate ? ` min="${esc(txState.startDate)}"` : ""} />
                        </label>
                        <button id="txClearFiltersBtn" class="secondary-button" type="button">Clear filters</button>
                    </div>
                    <div class="transaction-table-wrap">
                        <table class="transaction-table">
                            <thead>
                                <tr>
                                    <th>Transaction ID</th>
                                    <th>Direction</th>
                                    <th>Counterparty account</th>
                                    <th>Amount</th>
                                    <th>Date and time</th>
                                    <th>SAR flag</th>
                                    <th>Alert type</th>
                                    <th>Alert ID</th>
                                </tr>
                            </thead>
                            <tbody id="txHistoryTbody">${tableRowsHtml}</tbody>
                        </table>
                    </div>
                    ${
                        visibleTx.length > MAX_TABLE_ROWS
                            ? `<p class="transaction-muted" style="margin-top:10px;margin-bottom:0;">Showing the first ${MAX_TABLE_ROWS} rows. Use the filters to narrow the list.</p>`
                            : ""
                    }
                </div>
            `;
        }

        dyn.innerHTML = `
            <div class="transaction-dyn-stack">
                ${profileHtml}
                ${graphPanelHtml}
                ${historyPanelHtml}
                <div id="txDetailsPanel" class="transaction-panel"></div>
            </div>
        `;

        renderTxDetailsPanel();

        // Wire filters
        if (selected) {
            const dirEl = document.getElementById("txFilterDir");
            const sarEl = document.getElementById("txFilterSar");
            const minEl = document.getElementById("txFilterMin");
            const maxEl = document.getElementById("txFilterMax");
            const startEl = document.getElementById("txFilterStart");
            const endEl = document.getElementById("txFilterEnd");
            const clearBtn = document.getElementById("txClearFiltersBtn");

            dirEl?.addEventListener("change", () => {
                txState.direction = dirEl.value;
                txState.selectedTransaction = null;
                renderTxDynamicArea();
            });
            sarEl?.addEventListener("change", () => {
                txState.sarOnly = sarEl.checked;
                txState.selectedTransaction = null;
                renderTxDynamicArea();
            });
            minEl?.addEventListener("change", () => {
                txState.minAmount = minEl.value;
                renderTxDynamicArea();
            });
            maxEl?.addEventListener("change", () => {
                txState.maxAmount = maxEl.value;
                renderTxDynamicArea();
            });
            startEl?.addEventListener("change", () => {
                txState.startDate = startEl.value;
                renderTxDynamicArea();
            });
            endEl?.addEventListener("change", () => {
                txState.endDate = endEl.value;
                renderTxDynamicArea();
            });
            clearBtn?.addEventListener("click", () => {
                resetTxFiltersOnly();
                renderTxSuggestionsAndError();
                renderTxDynamicArea();
            });

            const edgeLookup = new Map(visibleTx.slice(0, MAX_TABLE_ROWS).map((e) => [String(e.transaction_id), e]));
            const tbody = document.getElementById("txHistoryTbody");
            tbody?.addEventListener("click", (ev) => {
                const tr = ev.target.closest("tr[data-tx-id]");
                if (!tr) return;
                const edge = edgeLookup.get(tr.getAttribute("data-tx-id"));
                if (edge) selectTxFromTable(edge);
            });
            tbody?.addEventListener("keydown", (ev) => {
                if (ev.key !== "Enter" && ev.key !== " ") return;
                const tr = ev.target.closest("tr[data-tx-id]");
                if (!tr) return;
                ev.preventDefault();
                const edge = edgeLookup.get(tr.getAttribute("data-tx-id"));
                if (edge) selectTxFromTable(edge);
            });
        }

        // Mount Cytoscape if stage exists
        const stageEl = document.getElementById("txCyStage");
        if (stageEl && typeof window.cytoscape === "function" && graphNodes.length > 0) {
            const cy = window.cytoscape({
                container: stageEl,
                elements: [...graphNodes, ...graphEdges],
                layout: {
                    name: "breadthfirst",
                    directed: true,
                    roots: `#${CSS.escape(String(selected))}`,
                    padding: 45,
                    spacingFactor: 1.25,
                    animate: false,
                },
                minZoom: 0.15,
                maxZoom: 4,
                wheelSensitivity: 0.2,
                style: [
                    {
                        selector: "node",
                        style: {
                            shape: "ellipse",
                            label: "data(label)",
                            "font-size": 10,
                            color: "#dce7f1",
                            "text-valign": "bottom",
                            "text-margin-y": 7,
                            "background-color": "#294353",
                            width: 35,
                            height: 35,
                            "border-width": 2,
                            "border-color": "#59d8e8",
                            "text-outline-color": "#0c121a",
                            "text-outline-width": 2,
                        },
                    },
                    {
                        selector: "node[priorReportIndicator = true]",
                        style: {
                            "background-color": "#5b4723",
                            "border-color": "#f4c56b",
                            "border-width": 3,
                        },
                    },
                    {
                        selector: "node[isSelected = true]",
                        style: {
                            "background-color": "#174e5b",
                            "border-color": "#59d8e8",
                            width: 46,
                            height: 46,
                            "border-width": 4,
                            "font-weight": "bold",
                            "font-size": 12,
                            "z-index": 10,
                        },
                    },
                    {
                        selector: "node[priorReportIndicator = true][isSelected = true]",
                        style: {
                            "border-color": "#ffffff",
                            "border-style": "double",
                            "border-width": 5,
                        },
                    },
                    {
                        selector: "edge",
                        style: {
                            width: 1.5,
                            "line-color": "#526579",
                            "target-arrow-color": "#8195a9",
                            "target-arrow-shape": "triangle",
                            "curve-style": "bezier",
                            "arrow-scale": 0.9,
                            opacity: 0.85,
                        },
                    },
                    {
                        selector: "edge[hasSuspiciousReportLabel = true]",
                        style: {
                            width: 2.8,
                            "line-color": "#ff6f7d",
                            "target-arrow-color": "#ff6f7d",
                            opacity: 1,
                            "z-index": 5,
                        },
                    },
                    {
                        selector: "edge:selected",
                        style: {
                            width: 5,
                            "line-color": "#59d8e8",
                            "target-arrow-color": "#59d8e8",
                            opacity: 1,
                            "z-index": 20,
                        },
                    },
                ],
            });

            cy.on("tap", "edge", (event) => {
                const e = event.target.data();
                txState.selectedTransaction = {
                    transactionId: e.transactionId,
                    source: e.source,
                    target: e.target,
                    amount: e.amount,
                    timestamp: e.timestamp,
                    transactionType: e.transactionType,
                    isSar: e.hasSuspiciousReportLabel,
                    alertId: e.alertId,
                    alertType: e.alertType,
                };
                highlightTableSelection();
                renderTxDetailsPanel();
            });

            if (txState.selectedTransaction) {
                const matchEdge = cy.getElementById(`tx-${txState.selectedTransaction.transactionId}`);
                if (matchEdge && matchEdge.length) matchEdge.select();
            }

            txState.cy = cy;
            document.getElementById("txZoomInBtn")?.addEventListener("click", () => {
                cy.zoom({ level: Math.min(4, cy.zoom() * 1.25), renderedPosition: { x: stageEl.clientWidth / 2, y: stageEl.clientHeight / 2 } });
            });
            document.getElementById("txZoomOutBtn")?.addEventListener("click", () => {
                cy.zoom({ level: Math.max(0.15, cy.zoom() * 0.8), renderedPosition: { x: stageEl.clientWidth / 2, y: stageEl.clientHeight / 2 } });
            });
            document.getElementById("txFitBtn")?.addEventListener("click", () => {
                cy.fit(undefined, 40);
            });
        }
    }

    function selectTxFromTable(edge) {
        txState.selectedTransaction = {
            transactionId: String(edge.transaction_id),
            source: String(edge.source),
            target: String(edge.target),
            amount: edge.amount,
            timestamp: edge.timestamp,
            transactionType: edge.transaction_type ?? edge.tx_type,
            isSar: isSar(edge),
            alertId: alertIdOf(edge),
            alertType: alertTypeOf(edge),
        };
        highlightTableSelection();
        renderTxDetailsPanel();

        if (txState.cy) {
            txState.cy.edges().unselect();
            const graphEdge = txState.cy.getElementById(`tx-${txState.selectedTransaction.transactionId}`);
            if (graphEdge && graphEdge.length) {
                graphEdge.select();
                txState.error = "";
            } else {
                txState.error = "This transfer is in the table but outside the current graph display limit. Narrow the filters to bring it into the graph.";
            }
            renderTxSuggestionsAndError();
        }
    }

    function highlightTableSelection() {
        const activeId = String(txState.selectedTransaction?.transactionId || "");
        document.querySelectorAll("#txHistoryTbody tr[data-tx-id]").forEach((tr) => {
            const match = tr.getAttribute("data-tx-id") === activeId;
            tr.classList.toggle("selected-row", match);
            tr.setAttribute("aria-selected", String(match));
        });
    }

    function renderTxDetailsPanel() {
        const panel = document.getElementById("txDetailsPanel");
        if (!panel) return;
        const tx = txState.selectedTransaction;
        if (!tx) {
            panel.innerHTML = `
                <h3>Transaction details</h3>
                <p class="transaction-muted" style="margin:0;">Select a connection in the graph or a row in the transaction table to inspect its details.</p>
            `;
            return;
        }
        const rows = [
            ["Transaction ID", tx.transactionId],
            ["Origin account", tx.source],
            ["Beneficiary account", tx.target],
            ["Transaction amount", displayAmount(tx.amount)],
            ["Date and time", formatDate(tx.timestamp)],
            ["Transaction type", tx.transactionType],
            ["SAR flag", tx.isSar ? "Yes" : "No"],
            ["Alert type", tx.alertType ?? "Not included in export"],
            ["Alert ID", tx.alertId ?? "—"],
        ];
        panel.innerHTML = `
            <h3 style="margin-bottom:14px;">Transaction details</h3>
            <div class="transaction-details-grid">
                ${rows
                    .map(
                        ([k, v]) => `
                    <div>
                        <strong>${esc(k)}</strong>
                        <span class="fl-mono">${esc(v ?? "—")}</span>
                    </div>
                `
                    )
                    .join("")}
            </div>
        `;
    }

    /* ======================================================================
       2. MULE CHAINS EXPLORER
       ====================================================================== */
    const TYPE_LABELS = {
        cycle: "Cycle",
        gather_scatter: "Gather → Scatter",
        scatter_gather: "Scatter → Gather",
    };

    const muleState = {
        initialized: false,
        loading: false,
        chains: [],
        error: "",
        search: "",
        typeFilter: "All",
        selectedAlert: "",
        selectedAccount: "",
    };

    function readChains(payload) {
        if (Array.isArray(payload)) return payload;
        if (payload && Array.isArray(payload.chains)) return payload.chains;
        if (payload && Array.isArray(payload.alerts)) return payload.alerts;
        return [];
    }

    async function initMuleChainsView() {
        const root = document.getElementById("muleChainsRoot");
        if (!root) return;
        if (muleState.initialized && muleState.chains.length) return;
        if (muleState.loading) return;

        muleState.loading = true;
        root.innerHTML = `<section class="mule-panel mule-loading">Loading mule-chain catalogue…</section>`;

        try {
            const url = resolveDataUrl("safari_mule_chains.json");
            const resp = await fetch(url);
            if (!resp.ok) {
                throw new Error(`Could not load ${url} (HTTP ${resp.status}).`);
            }
            const payload = await resp.json();
            const loaded = readChains(payload);
            if (!loaded.length) {
                throw new Error("The JSON loaded, but no alert chains were found. Check its structure.");
            }
            muleState.chains = loaded;
            const preferred = loaded.find((c) => String(c.alert_id) === "20") || loaded[0];
            muleState.selectedAlert = String(preferred.alert_id ?? "");
            muleState.error = "";
            muleState.initialized = true;
            renderMuleChainsShell(root);
        } catch (err) {
            muleState.error = err.message || "Unable to load the mule-chain catalogue.";
            root.innerHTML = `
                <section class="mule-panel">
                    <h2>Mule Chains catalogue unavailable</h2>
                    <p class="transaction-error">${esc(muleState.error)}</p>
                    <p class="transaction-muted">Confirm that <code>safari_mule_chains.json</code> is inside <code>frontend/data/</code>, then refresh the page.</p>
                </section>
            `;
        } finally {
            muleState.loading = false;
        }
    }

    function getFilteredChains() {
        const query = muleState.search.trim().toLowerCase();
        return muleState.chains.filter((chain) => {
            const matchesSearch =
                !query ||
                String(chain.alert_id ?? "").toLowerCase().includes(query) ||
                String(chain.alert_type ?? "").toLowerCase().includes(query) ||
                (chain.accounts || []).some((a) => String(a.account_id ?? "").toLowerCase().includes(query)) ||
                (chain.transactions || []).some((tx) =>
                    [tx.transaction_id, tx.source, tx.target].some((v) => String(v ?? "").toLowerCase().includes(query))
                );
            return matchesSearch && (muleState.typeFilter === "All" || chain.alert_type === muleState.typeFilter);
        });
    }

    function renderMuleChainsShell(root) {
        const chains = muleState.chains;
        const totalTx = chains.reduce((s, c) => s + Number(c.transaction_count || 0), 0);
        const totalCycles = chains.filter((c) => c.alert_type === "cycle").length;
        const totalAccounts = chains.reduce((s, c) => s + Number(c.account_count || 0), 0);

        root.innerHTML = `
            <div class="mule-explorer">
                <section class="mule-metrics">
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">ALERT CHAINS</span><strong class="transaction-metric-value">${chains.length}</strong><span class="mule-metric-note">Catalogue entries</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">ALERT TRANSACTIONS</span><strong class="transaction-metric-value">${totalTx}</strong><span class="mule-metric-note">Across catalogue entries</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">CYCLE ALERTS</span><strong class="transaction-metric-value">${totalCycles}</strong><span class="mule-metric-note">Cycle-shaped patterns</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">ACCOUNT OCCURRENCES</span><strong class="transaction-metric-value">${totalAccounts}</strong><span class="mule-metric-note">May repeat across alerts</span></div>
                </section>

                <section class="mule-panel">
                    <div class="mule-heading">
                        <div>
                            <h2>Mule-chain catalogue</h2>
                            <p>Choose an alert to inspect its transfer pattern, account roles, and transactions.</p>
                        </div>
                        <span id="muleAlertCount" class="mule-count"></span>
                    </div>
                    <div class="mule-filters">
                        <input id="muleSearchInput" value="${esc(muleState.search)}" placeholder="Search alert, account, or transaction ID…" aria-label="Search mule-chain catalogue" />
                        <select id="muleTypeSelect" aria-label="Filter alert type">
                            <option value="All"${muleState.typeFilter === "All" ? " selected" : ""}>All pattern types</option>
                            <option value="cycle"${muleState.typeFilter === "cycle" ? " selected" : ""}>Cycle</option>
                            <option value="gather_scatter"${muleState.typeFilter === "gather_scatter" ? " selected" : ""}>Gather → Scatter</option>
                            <option value="scatter_gather"${muleState.typeFilter === "scatter_gather" ? " selected" : ""}>Scatter → Gather</option>
                        </select>
                    </div>
                    <div id="muleAlertList" class="mule-alert-list"></div>
                </section>

                <div id="muleActiveDetail"></div>
            </div>
        `;

        const searchInput = root.querySelector("#muleSearchInput");
        const typeSelect = root.querySelector("#muleTypeSelect");

        searchInput.addEventListener("input", () => {
            muleState.search = searchInput.value;
            renderMuleCatalogueAndDetail();
        });
        typeSelect.addEventListener("change", () => {
            muleState.typeFilter = typeSelect.value;
            renderMuleCatalogueAndDetail();
        });

        renderMuleCatalogueAndDetail();
    }

    function renderMuleCatalogueAndDetail() {
        const filtered = getFilteredChains();
        const activeChain =
            filtered.find((c) => String(c.alert_id) === muleState.selectedAlert) || filtered[0] || null;
        if (activeChain && String(activeChain.alert_id) !== muleState.selectedAlert) {
            muleState.selectedAlert = String(activeChain.alert_id);
        }
        if (!activeChain) muleState.selectedAccount = "";

        const countEl = document.getElementById("muleAlertCount");
        if (countEl) countEl.textContent = `${filtered.length} of ${muleState.chains.length} alerts`;

        const listEl = document.getElementById("muleAlertList");
        if (listEl) {
            listEl.innerHTML = filtered.length
                ? filtered
                      .map((chain) => {
                          const isSel = activeChain && String(activeChain.alert_id) === String(chain.alert_id);
                          return `
                            <button type="button" class="mule-alert-row${isSel ? " selected" : ""}" data-alert-id="${esc(chain.alert_id)}">
                                <span class="mule-alert-id">Alert ${esc(chain.alert_id)}</span>
                                <span class="mule-type-tag type-${esc(chain.alert_type)}">${esc(TYPE_LABELS[chain.alert_type] || chain.alert_type || "Unknown type")}</span>
                                <span>${chain.transaction_count ?? (chain.transactions || []).length} tx</span>
                                <span>${chain.account_count ?? (chain.accounts || []).length} accounts</span>
                                <span class="mule-alert-amount">${esc(formatMoney(chain.total_transaction_amount))}</span>
                            </button>
                          `;
                      })
                      .join("")
                : `<div class="mule-empty">No alerts match your search and filter.</div>`;

            listEl.querySelectorAll("[data-alert-id]").forEach((btn) => {
                btn.addEventListener("click", () => {
                    muleState.selectedAlert = btn.getAttribute("data-alert-id");
                    muleState.selectedAccount = "";
                    renderMuleCatalogueAndDetail();
                });
            });
        }

        renderMuleActiveChainDetail(activeChain);
    }

    function buildChainSvgHtml(chain) {
        const accounts = chain.accounts || [];
        const transactions = chain.transactions || [];
        if (!accounts.length || !transactions.length) {
            return `<div class="mule-graph-empty">No account or transaction data is available to draw this chain.</div>`;
        }

        const accountIds = accounts.map((a) => String(a.account_id));
        const incoming = new Map(accountIds.map((id) => [id, 0]));
        const outgoing = new Map(accountIds.map((id) => [id, 0]));
        transactions.forEach((tx) => {
            const src = String(tx.source ?? "");
            const dst = String(tx.target ?? "");
            if (outgoing.has(src)) outgoing.set(src, outgoing.get(src) + 1);
            if (incoming.has(dst)) incoming.set(dst, incoming.get(dst) + 1);
        });

        const width = 1000;
        const height = Math.max(280, Math.ceil(accounts.length / 4) * 125 + 60);
        const positions = new Map();
        const isCycle = chain.alert_type === "cycle";

        if (isCycle) {
            accounts.forEach((account, idx) => {
                const angle = -Math.PI / 2 + (2 * Math.PI * idx) / accounts.length;
                positions.set(String(account.account_id), {
                    x: width / 2 + Math.cos(angle) * Math.min(300, 115 + accounts.length * 12),
                    y: height / 2 + Math.sin(angle) * Math.min(115, 60 + accounts.length * 4),
                });
            });
        } else {
            const sources = accounts.filter((a) => (incoming.get(String(a.account_id)) || 0) === 0);
            const sinks = accounts.filter((a) => (outgoing.get(String(a.account_id)) || 0) === 0);
            const used = new Set([...sources, ...sinks].map((a) => String(a.account_id)));
            const middle = accounts.filter((a) => !used.has(String(a.account_id)));
            const placeColumn = (items, x) =>
                items.forEach((account, idx) => {
                    positions.set(String(account.account_id), {
                        x,
                        y: 55 + ((idx + 1) * (height - 100)) / (items.length + 1),
                    });
                });
            placeColumn(sources, 115);
            placeColumn(middle, width / 2);
            placeColumn(sinks, width - 115);
            accounts.forEach((account, idx) => {
                const id = String(account.account_id);
                if (!positions.has(id)) {
                    positions.set(id, { x: 150 + (idx % 3) * 350, y: 60 + Math.floor(idx / 3) * 95 });
                }
            });
        }

        const nodeRadius = accounts.length > 14 ? 17 : 22;
        const colorFor = (id) => {
            const inc = incoming.get(id) || 0;
            const out = outgoing.get(id) || 0;
            if (isCycle) return "#f4c56b";
            if (inc === 0 && out > 0) return "#59d8e8";
            if (out === 0 && inc > 0) return "#ff8792";
            return "#70d7a7";
        };

        const edgesSvg = transactions
            .map((tx) => {
                const src = String(tx.source ?? "");
                const dst = String(tx.target ?? "");
                const a = positions.get(src);
                const b = positions.get(dst);
                if (!a || !b) return "";
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const len = Math.max(1, Math.hypot(dx, dy));
                const startX = a.x + (dx / len) * nodeRadius;
                const startY = a.y + (dy / len) * nodeRadius;
                const endX = b.x - (dx / len) * (nodeRadius + 5);
                const endY = b.y - (dy / len) * (nodeRadius + 5);
                const midX = (startX + endX) / 2;
                const midY = (startY + endY) / 2;
                const sar = isSar(tx);
                return `
                    <g>
                        <line x1="${startX.toFixed(1)}" y1="${startY.toFixed(1)}" x2="${endX.toFixed(1)}" y2="${endY.toFixed(1)}" stroke="${sar ? "#ff6f7d" : "#60788d"}" stroke-width="${sar ? 2.5 : 1.7}" opacity="0.9" marker-end="url(#mule-arrow-${esc(chain.alert_id)})" />
                        <title>${esc(`${tx.transaction_id ?? "Transaction"}: ${src} → ${dst}; ${formatMoney(tx.amount)}`)}</title>
                        <text x="${midX.toFixed(1)}" y="${(midY - 5).toFixed(1)}" class="mule-edge-label">${esc(formatMoney(tx.amount))}</text>
                    </g>
                `;
            })
            .join("");

        const nodesSvg = accounts
            .map((account) => {
                const id = String(account.account_id);
                const pt = positions.get(id);
                const active = id === String(muleState.selectedAccount);
                return `
                    <g class="mule-svg-node" role="button" tabindex="0" data-chain-acct="${esc(id)}" aria-label="Select account ${esc(id)}">
                        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${nodeRadius + (active ? 5 : 0)}" fill="${active ? "#1b414a" : "#101923"}" stroke="${active ? "#ffffff" : colorFor(id)}" stroke-width="${active ? 3 : 2.5}" />
                        <text x="${pt.x.toFixed(1)}" y="${(pt.y + 4).toFixed(1)}" class="mule-node-label">${esc(id)}</text>
                        <title>${esc(`${id}: ${account.role || "Account"}; ${incoming.get(id) || 0} incoming transfers; ${outgoing.get(id) || 0} outgoing transfers`)}</title>
                    </g>
                `;
            })
            .join("");

        return `
            <div class="mule-graph-wrap">
                <svg class="mule-chain-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Directed transaction flow for alert ${esc(chain.alert_id)}">
                    <defs>
                        <marker id="mule-arrow-${esc(chain.alert_id)}" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="strokeWidth">
                            <path d="M0,0 L0,6 L6,3 z" fill="#60788d" />
                        </marker>
                    </defs>
                    ${edgesSvg}
                    ${nodesSvg}
                </svg>
                <div class="mule-graph-legend">
                    <span><i class="source-dot"></i> Source</span>
                    <span><i class="middle-dot"></i> Intermediate</span>
                    <span><i class="sink-dot"></i> Sink</span>
                    <span><i class="sar-dot"></i> SAR-labelled transfer</span>
                </div>
            </div>
        `;
    }

    function renderMuleActiveChainDetail(activeChain) {
        const detailEl = document.getElementById("muleActiveDetail");
        if (!detailEl) return;
        if (!activeChain) {
            detailEl.innerHTML = "";
            return;
        }

        const accounts = activeChain.accounts || [];
        const transactions = activeChain.transactions || [];
        const focusedAccount = accounts.find((a) => String(a.account_id) === muleState.selectedAccount);
        const sarCount = transactions.filter(isSar).length;
        const uniqueLinks = new Set(transactions.map((tx) => `${tx.source ?? ""}→${tx.target ?? ""}`)).size;
        const patternLabel = TYPE_LABELS[activeChain.alert_type] || activeChain.alert_type || "—";

        detailEl.innerHTML = `
            <div class="mule-detail-stack">
                <section class="mule-metrics mule-chain-metrics">
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">SELECTED ALERT</span><strong class="transaction-metric-value">#${esc(activeChain.alert_id)}</strong><span class="mule-metric-note">${esc(patternLabel)}</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">TRANSACTIONS</span><strong class="transaction-metric-value">${esc(activeChain.transaction_count ?? transactions.length)}</strong><span class="mule-metric-note">Alert-associated transfers</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">ACCOUNTS</span><strong class="transaction-metric-value">${esc(activeChain.account_count ?? accounts.length)}</strong><span class="mule-metric-note">Accounts in this chain</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">DIRECTED CYCLE</span><strong class="transaction-metric-value">${activeChain.has_directed_cycle ? "Yes" : "No"}</strong><span class="mule-metric-note">Topology indicator only</span></div>
                </section>

                <section class="mule-metrics mule-topology-metrics">
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">SAR-LABELLED TX</span><strong class="transaction-metric-value">${sarCount}</strong><span class="mule-metric-note">Simulated source labels</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">UNIQUE DIRECTED LINKS</span><strong class="transaction-metric-value">${esc(activeChain.unique_directed_links ?? uniqueLinks)}</strong><span class="mule-metric-note">Distinct source → target pairs</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">CONNECTED COMPONENTS</span><strong class="transaction-metric-value">${esc(activeChain.connected_components ?? "—")}</strong><span class="mule-metric-note">Catalogue topology summary</span></div>
                    <div class="transaction-metric mule-metric"><span class="transaction-metric-label">ALERT PATTERN</span><strong class="transaction-metric-value">${esc(patternLabel)}</strong><span class="mule-metric-note">Supplied catalogue label</span></div>
                </section>

                <section class="mule-panel">
                    <div class="mule-heading">
                        <div>
                            <h2>Alert ${esc(activeChain.alert_id)} · ${esc(patternLabel)}</h2>
                            <p>First transfer: ${esc(formatDate(activeChain.first_transaction))} · Last transfer: ${esc(formatDate(activeChain.last_transaction))}</p>
                        </div>
                        <div class="mule-total">
                            <span>Total transaction amount</span>
                            <strong>${esc(formatMoney(activeChain.total_transaction_amount))}</strong>
                        </div>
                    </div>

                    <div class="mule-pattern-note">
                        <strong>Investigation aid, not a fraud verdict.</strong> Pattern names describe the detected transfer topology. They do not establish intent or prove illicit activity.
                    </div>

                    <div class="mule-section-title">
                        <h3>Directed transaction flow</h3>
                        <span>Arrow direction follows source → target</span>
                    </div>
                    ${buildChainSvgHtml(activeChain)}

                    <div class="mule-section-title">
                        <h3>Account roles</h3>
                        <span>Select an account to inspect its local details</span>
                    </div>
                    <div class="mule-account-grid">
                        ${accounts
                            .map((a) => {
                                const isSel = String(a.account_id) === muleState.selectedAccount;
                                return `
                                    <button type="button" class="mule-account-card${isSel ? " selected" : ""}" data-chain-acct="${esc(a.account_id)}">
                                        <strong>${esc(a.account_id)}</strong>
                                        <span class="mule-role">${esc(a.role || "Account")}</span>
                                        <span>Incoming accounts: ${a.incoming_accounts ?? 0}</span>
                                        <span>Outgoing accounts: ${a.outgoing_accounts ?? 0}</span>
                                    </button>
                                `;
                            })
                            .join("")}
                    </div>
                    ${
                        focusedAccount
                            ? `
                        <div class="mule-account-focus">
                            <strong>Selected account: ${esc(focusedAccount.account_id)}</strong>
                            <span>Role: ${esc(focusedAccount.role || "Not specified")}</span>
                            <span>Incoming connections: ${focusedAccount.incoming_accounts ?? 0}</span>
                            <span>Outgoing connections: ${focusedAccount.outgoing_accounts ?? 0}</span>
                        </div>
                        `
                            : ""
                    }

                    <div class="mule-section-title">
                        <h3>Transactions in this alert</h3>
                        <span>${transactions.length} records</span>
                    </div>
                    <div class="transaction-table-wrap">
                        <table class="transaction-table mule-transactions-table">
                            <thead>
                                <tr>
                                    <th>Transaction ID</th>
                                    <th>Source account</th>
                                    <th>Target account</th>
                                    <th>Type</th>
                                    <th>Amount</th>
                                    <th>Timestamp</th>
                                    <th>SAR label</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${
                                    transactions.length
                                        ? transactions
                                              .map((tx) => {
                                                  const sar = isSar(tx);
                                                  return `
                                                    <tr>
                                                        <td class="fl-mono">${esc(tx.transaction_id ?? "—")}</td>
                                                        <td class="fl-mono">${esc(tx.source ?? "—")}</td>
                                                        <td class="fl-mono">${esc(tx.target ?? "—")}</td>
                                                        <td>${esc(tx.transaction_type ?? tx.tx_type ?? tx.type ?? "—")}</td>
                                                        <td class="fl-mono">${esc(formatMoney(tx.amount))}</td>
                                                        <td class="fl-mono">${esc(formatDate(tx.timestamp))}</td>
                                                        <td><span class="mule-sar${sar ? " yes" : ""}">${sar ? "Yes" : "No"}</span></td>
                                                    </tr>
                                                `;
                                              })
                                              .join("")
                                        : `<tr><td colspan="7">No transaction records are available for this alert.</td></tr>`
                                }
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>
        `;

        detailEl.querySelectorAll("[data-chain-acct]").forEach((node) => {
            const id = node.getAttribute("data-chain-acct");
            const toggle = () => {
                muleState.selectedAccount = muleState.selectedAccount === id ? "" : id;
                renderMuleActiveChainDetail(activeChain);
            };
            node.addEventListener("click", toggle);
            node.addEventListener("keydown", (ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    toggle();
                }
            });
        });
    }

    window.SafariMuleExplorer = {
        initTransactionsView,
        initMuleChainsView,
    };
})();
