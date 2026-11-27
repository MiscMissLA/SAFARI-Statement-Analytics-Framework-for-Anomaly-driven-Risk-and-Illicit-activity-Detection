/**
 * SAFARI Offline Zero-Dependency Responsive SVG Charts
 * Supports grouped bar charts (with minPointSize + top data labels) and
 * single/dual-axis multi-series line charts. Works 100% offline with zero CDN.
 */
(function () {
    "use strict";

    function esc(str) {
        return String(str ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    /**
     * Render a grouped vertical bar chart as crisp responsive SVG.
     * @param {Object} cfg
     * @param {Array<Object>} cfg.data - Array of items, each with [cfg.xKey] and series keys
     * @param {string} cfg.xKey
     * @param {Array<{key:string, name:string, color:string, labelColor?:string}>} cfg.series
     * @param {[number, number]} cfg.yDomain
     * @param {function(number):string} cfg.yTickFormatter
     * @param {function(number):string} cfg.barLabelFormatter
     * @param {number} [cfg.minBarPx=4]
     * @param {number} [cfg.height=230]
     */
    function buildGroupedBarChartSvg(cfg) {
        const W = 560;
        const H = cfg.height || 235;
        const pad = { top: 24, right: 16, bottom: 48, left: 48 };
        const plotW = W - pad.left - pad.right;
        const plotH = H - pad.top - pad.bottom;

        const data = cfg.data || [];
        const series = cfg.series || [];
        const [yMin, yMax] = cfg.yDomain;
        const ySpan = Math.max(1e-9, yMax - yMin);
        const minBarPx = cfg.minBarPx ?? 4;

        const yToPx = (val) => {
            const clamped = Math.max(yMin, Math.min(yMax, Number(val) || 0));
            return pad.top + plotH - ((clamped - yMin) / ySpan) * plotH;
        };

        const tickCount = 4;
        const gridParts = [];
        for (let i = 0; i <= tickCount; i++) {
            const val = yMin + (ySpan * i) / tickCount;
            const y = pad.top + plotH - (plotH * i) / tickCount;
            gridParts.push(
                `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#222a36" stroke-dasharray="3 3" />`,
                `<text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#7c8796" font-size="10" font-family="ui-monospace, Consolas, monospace">${esc(cfg.yTickFormatter(val))}</text>`
            );
        }

        const groupW = plotW / Math.max(1, data.length);
        const innerPad = Math.min(20, groupW * 0.16);
        const barGap = 5;
        const barW = Math.max(10, Math.min(34, (groupW - innerPad * 2 - barGap * (series.length - 1)) / Math.max(1, series.length)));
        const totalBarsW = barW * series.length + barGap * (series.length - 1);

        const barsParts = [];
        data.forEach((row, idx) => {
            const groupLeft = pad.left + idx * groupW;
            const startX = groupLeft + (groupW - totalBarsW) / 2;
            const labelX = groupLeft + groupW / 2;

            barsParts.push(
                `<text x="${labelX.toFixed(1)}" y="${H - pad.bottom + 16}" text-anchor="middle" fill="#aeb5bd" font-size="11" font-family="ui-monospace, Consolas, monospace">${esc(row[cfg.xKey])}</text>`
            );

            series.forEach((s, sIdx) => {
                const rawVal = Number(row[s.key] ?? 0);
                const x = startX + sIdx * (barW + barGap);
                const baselineY = pad.top + plotH;
                const naturalY = yToPx(rawVal);
                let barH = baselineY - naturalY;
                if (barH < minBarPx) barH = minBarPx;
                const barY = baselineY - barH;
                const labelTxt = cfg.barLabelFormatter ? cfg.barLabelFormatter(rawVal) : String(rawVal);
                const tooltip = `${row[cfg.xKey]} · ${s.name}: ${labelTxt}`;

                barsParts.push(
                    `<g>`,
                    `<title>${esc(tooltip)}</title>`,
                    `<rect x="${x.toFixed(1)}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${s.color}" />`,
                    `<text x="${(x + barW / 2).toFixed(1)}" y="${(barY - 5).toFixed(1)}" text-anchor="middle" fill="${s.labelColor || s.color}" font-size="9.5" font-weight="600" font-family="ui-monospace, Consolas, monospace">${esc(labelTxt)}</text>`,
                    `</g>`
                );
            });
        });

        const legendItems = series
            .map(
                (s) =>
                    `<span class="fl-legend-item"><span class="fl-legend-swatch" style="background:${s.color}"></span>${esc(s.name)}</span>`
            )
            .join("");

        return `
            <div class="fl-chart-wrap">
                <svg viewBox="0 0 ${W} ${H}" class="fl-svg-chart" role="img" aria-label="${esc(cfg.ariaLabel || "Bar chart")}">
                    ${gridParts.join("")}
                    <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${W - pad.right}" y2="${pad.top + plotH}" stroke="#333c4a" />
                    <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#333c4a" />
                    ${barsParts.join("")}
                </svg>
                <div class="fl-chart-legend">${legendItems}</div>
            </div>
        `;
    }

    /**
     * Render a single- or dual-axis line chart as crisp responsive SVG.
     * @param {Object} cfg
     * @param {Array<Object>} cfg.data
     * @param {string} cfg.xKey
     * @param {function(*):string} cfg.xTickFormatter
     * @param {Array<{key:string, name:string, color:string, axis?:"left"|"right", format?:function(number):string}>} cfg.series
     * @param {function(number):string} [cfg.leftTickFormatter]
     * @param {function(number):string} [cfg.rightTickFormatter]
     */
    function buildLineChartSvg(cfg) {
        const W = 560;
        const H = cfg.height || 225;
        const hasRight = (cfg.series || []).some((s) => s.axis === "right");
        const pad = { top: 20, right: hasRight ? 54 : 18, bottom: 38, left: 54 };
        const plotW = W - pad.left - pad.right;
        const plotH = H - pad.top - pad.bottom;

        const data = cfg.data || [];
        const series = cfg.series || [];
        if (!data.length) return `<div class="fl-muted">No chart data available.</div>`;

        function computeDomain(axisName) {
            const vals = [];
            series
                .filter((s) => (s.axis || "left") === axisName)
                .forEach((s) => {
                    data.forEach((d) => {
                        const v = Number(d[s.key]);
                        if (Number.isFinite(v)) vals.push(v);
                    });
                });
            if (!vals.length) return [0, 1];
            let lo = Math.min(...vals);
            let hi = Math.max(...vals);
            if (Math.abs(hi - lo) < 1e-9) {
                lo -= 0.01;
                hi += 0.01;
            }
            const margin = (hi - lo) * 0.14;
            return [lo - margin, hi + margin];
        }

        const leftDom = computeDomain("left");
        const rightDom = hasRight ? computeDomain("right") : null;
        const leftSeriesColor = (series.find((s) => (s.axis || "left") === "left") || {}).color || "#7c8796";
        const rightSeriesColor = (series.find((s) => s.axis === "right") || {}).color || "#7c8796";

        const xAt = (idx) => {
            if (data.length === 1) return pad.left + plotW / 2;
            return pad.left + (plotW * idx) / (data.length - 1);
        };
        const yAt = (val, dom) => {
            const span = Math.max(1e-9, dom[1] - dom[0]);
            return pad.top + plotH - ((val - dom[0]) / span) * plotH;
        };

        const tickCount = 4;
        const gridParts = [];
        for (let i = 0; i <= tickCount; i++) {
            const y = pad.top + plotH - (plotH * i) / tickCount;
            const lv = leftDom[0] + ((leftDom[1] - leftDom[0]) * i) / tickCount;
            const lText = cfg.leftTickFormatter ? cfg.leftTickFormatter(lv) : lv.toFixed(4);
            gridParts.push(
                `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#222a36" stroke-dasharray="3 3" />`,
                `<text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="${leftSeriesColor}" font-size="10" font-family="ui-monospace, Consolas, monospace">${esc(lText)}</text>`
            );
            if (hasRight && rightDom) {
                const rv = rightDom[0] + ((rightDom[1] - rightDom[0]) * i) / tickCount;
                const rText = cfg.rightTickFormatter ? cfg.rightTickFormatter(rv) : rv.toFixed(4);
                gridParts.push(
                    `<text x="${W - pad.right + 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="start" fill="${rightSeriesColor}" font-size="10" font-family="ui-monospace, Consolas, monospace">${esc(rText)}</text>`
                );
            }
        }

        const xLabels = data.map((row, idx) => {
            const x = xAt(idx);
            const txt = cfg.xTickFormatter ? cfg.xTickFormatter(row[cfg.xKey]) : String(row[cfg.xKey]);
            return `<text x="${x.toFixed(1)}" y="${H - pad.bottom + 16}" text-anchor="middle" fill="#aeb5bd" font-size="10.5" font-family="ui-monospace, Consolas, monospace">${esc(txt)}</text>`;
        });

        const lineParts = [];
        series.forEach((s) => {
            const dom = s.axis === "right" && rightDom ? rightDom : leftDom;
            const pts = [];
            const dots = [];
            data.forEach((row, idx) => {
                const v = Number(row[s.key]);
                if (!Number.isFinite(v)) return;
                const x = xAt(idx);
                const y = yAt(v, dom);
                pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
                const fmtVal = s.format ? s.format(v) : v.toFixed(6);
                const xTxt = cfg.xTickFormatter ? cfg.xTickFormatter(row[cfg.xKey]) : String(row[cfg.xKey]);
                dots.push(
                    `<g><title>${esc(`${xTxt} · ${s.name}: ${fmtVal}`)}</title><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="${s.color}" stroke="#0b0e12" stroke-width="1.2" /></g>`
                );
            });
            if (pts.length > 1) {
                lineParts.push(
                    `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${pts.join(" ")}" />`
                );
            }
            lineParts.push(dots.join(""));
        });

        const legendItems = series
            .map(
                (s) =>
                    `<span class="fl-legend-item"><span class="fl-legend-swatch" style="background:${s.color}"></span>${esc(s.name)}</span>`
            )
            .join("");

        return `
            <div class="fl-chart-wrap">
                <svg viewBox="0 0 ${W} ${H}" class="fl-svg-chart" role="img" aria-label="${esc(cfg.ariaLabel || "Line chart")}">
                    ${gridParts.join("")}
                    <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${W - pad.right}" y2="${pad.top + plotH}" stroke="#333c4a" />
                    <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#333c4a" />
                    ${hasRight ? `<line x1="${W - pad.right}" y1="${pad.top}" x2="${W - pad.right}" y2="${pad.top + plotH}" stroke="#333c4a" />` : ""}
                    ${xLabels.join("")}
                    ${lineParts.join("")}
                </svg>
                <div class="fl-chart-legend">${legendItems}</div>
            </div>
        `;
    }

    window.SafariCharts = {
        buildGroupedBarChartSvg,
        buildLineChartSvg,
    };
})();
