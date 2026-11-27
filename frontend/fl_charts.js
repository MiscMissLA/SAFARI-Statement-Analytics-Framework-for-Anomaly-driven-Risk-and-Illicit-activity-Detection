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

    /* ======================================================================
       OVERVIEW COMMAND-CENTER CHARTS (SPARKLINES, DONUT, AREA, VERTICAL BAR)
       ====================================================================== */
    function buildSparklineSvg(values, color) {
        const vals = (values || []).map((v) => Number(v)).filter((v) => Number.isFinite(v));
        if (vals.length < 2) {
            return `<svg viewBox="0 0 92 30" class="ov-sparkline"><line x1="2" y1="22" x2="90" y2="22" stroke="${color}" stroke-width="1.8" stroke-opacity="0.45" /></svg>`;
        }
        const W = 92;
        const H = 30;
        const lo = Math.min(...vals);
        const hi = Math.max(...vals);
        const span = Math.max(1e-6, hi - lo);
        const pts = vals.map((v, i) => {
            const x = 2 + ((W - 4) * i) / (vals.length - 1);
            const y = H - 4 - ((v - lo) / span) * (H - 8);
            return [x, y];
        });
        const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
        const area = `2,${H - 2} ${poly} ${W - 2},${H - 2}`;
        return `
            <svg viewBox="0 0 ${W} ${H}" class="ov-sparkline" aria-hidden="true">
                <polygon points="${area}" fill="${color}" fill-opacity="0.16" />
                <polyline fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" points="${poly}" />
            </svg>
        `;
    }

    function buildDonutChartSvg(segments, centerValue, centerLabel) {
        const R = 52;
        const C = 2 * Math.PI * R;
        const total = (segments || []).reduce((acc, s) => acc + (Number(s.count) || 0), 0);
        let offset = 0;
        const arcs = [];
        if (total > 0) {
            segments.forEach((s) => {
                const count = Number(s.count) || 0;
                if (count <= 0) return;
                const frac = count / total;
                const len = frac * C;
                arcs.push(
                    `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${s.color}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)"><title>${s.label}: ${count} (${(frac * 100).toFixed(1)}%)</title></circle>`
                );
                offset += len;
            });
        } else {
            arcs.push(`<circle cx="70" cy="70" r="${R}" fill="none" stroke="#252b34" stroke-width="16" />`);
        }

        const legendHtml = (segments || [])
            .map(
                (s) => `
                <div class="ov-donut-row">
                    <span class="ov-donut-dot" style="background:${s.color}"></span>
                    <span class="ov-donut-name">${s.label}</span>
                    <strong class="ov-donut-val fl-mono">${s.count}</strong>
                    <span class="ov-donut-pct fl-mono">(${Number(s.share_pct || 0).toFixed(1)}%)</span>
                </div>
            `
            )
            .join("");

        return `
            <div class="ov-donut-layout">
                <svg viewBox="0 0 140 140" class="ov-donut-svg" role="img" aria-label="Risk distribution donut chart">
                    <circle cx="70" cy="70" r="${R}" fill="none" stroke="#1c232d" stroke-width="16" />
                    ${arcs.join("")}
                    <text x="70" y="67" text-anchor="middle" fill="#f1f3f5" font-size="20" font-weight="800" font-family="ui-monospace, Consolas, monospace">${centerValue}</text>
                    <text x="70" y="83" text-anchor="middle" fill="#7c8796" font-size="10">${centerLabel}</text>
                </svg>
                <div class="ov-donut-legend">${legendHtml}</div>
            </div>
        `;
    }

    function buildAreaTrendSvg(cfg) {
        const W = 560;
        const H = cfg.height || 200;
        const pad = { top: 18, right: 16, bottom: 34, left: 42 };
        const plotW = W - pad.left - pad.right;
        const plotH = H - pad.top - pad.bottom;
        const data = cfg.data || [];
        const series = cfg.series || [];
        if (!data.length) return `<div class="fl-muted fl-xs" style="padding:24px 0;text-align:center;">No session telemetry yet. Start a stream or run a sample FL session.</div>`;

        let yMax = cfg.yMax ?? 0;
        series.forEach((s) => {
            data.forEach((d) => {
                const v = Number(d[s.key] || 0);
                if (v > yMax) yMax = v;
            });
        });
        if (yMax <= 0) yMax = 10;
        else yMax = yMax * 1.15;

        const xAt = (i) => (data.length === 1 ? pad.left + plotW / 2 : pad.left + (plotW * i) / (data.length - 1));
        const yAt = (v) => pad.top + plotH - (Math.max(0, Number(v) || 0) / yMax) * plotH;

        const grids = [];
        for (let i = 0; i <= 4; i++) {
            const val = (yMax * i) / 4;
            const y = pad.top + plotH - (plotH * i) / 4;
            const txt = cfg.yTickFormatter ? cfg.yTickFormatter(val) : `${Math.round(val)}`;
            grids.push(
                `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#1f2733" stroke-dasharray="3 3" />`,
                `<text x="${pad.left - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#7c8796" font-size="9.5" font-family="ui-monospace, Consolas, monospace">${txt}</text>`
            );
        }

        const step = Math.max(1, Math.ceil(data.length / 6));
        const xTicks = data
            .map((d, i) =>
                i % step === 0 || i === data.length - 1
                    ? `<text x="${xAt(i).toFixed(1)}" y="${H - pad.bottom + 15}" text-anchor="middle" fill="#8c96a3" font-size="9.5" font-family="ui-monospace, Consolas, monospace">${d[cfg.xKey]}</text>`
                    : ""
            )
            .join("");

        const layers = [];
        series.forEach((s) => {
            const pts = data.map((d, i) => [xAt(i), yAt(d[s.key])]);
            const linePts = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
            const baseY = (pad.top + plotH).toFixed(1);
            const areaPts = `${pts[0][0].toFixed(1)},${baseY} ${linePts} ${pts[pts.length - 1][0].toFixed(1)},${baseY}`;
            layers.push(`<polygon points="${areaPts}" fill="${s.color}" fill-opacity="0.14" />`);
            if (pts.length > 1) {
                layers.push(`<polyline fill="none" stroke="${s.color}" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" points="${linePts}" />`);
            }
            pts.forEach(([x, y], idx) => {
                const rawVal = Number(data[idx][s.key] || 0);
                const fmt = s.format ? s.format(rawVal) : String(rawVal);
                layers.push(`<g><title>${data[idx][cfg.xKey]} · ${s.name}: ${fmt}</title><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="${s.color}" stroke="#0b0e12" stroke-width="1" /></g>`);
            });
        });

        const legend = series
            .map((s) => `<span class="fl-legend-item"><span class="fl-legend-swatch" style="background:${s.color}"></span>${s.name}</span>`)
            .join("");

        return `
            <div class="fl-chart-wrap">
                <svg viewBox="0 0 ${W} ${H}" class="fl-svg-chart" role="img" aria-label="${cfg.ariaLabel || "Trend chart"}">
                    ${grids.join("")}
                    <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${W - pad.right}" y2="${pad.top + plotH}" stroke="#2f3947" />
                    ${xTicks}
                    ${layers.join("")}
                </svg>
                <div class="fl-chart-legend">${legend}</div>
            </div>
        `;
    }

    function buildSimpleBarChartSvg(cfg) {
        const W = 520;
        const H = cfg.height || 195;
        const pad = { top: 22, right: 14, bottom: 38, left: 38 };
        const plotW = W - pad.left - pad.right;
        const plotH = H - pad.top - pad.bottom;
        const data = cfg.data || [];
        if (!data.length) return `<div class="fl-muted fl-xs" style="padding:20px 0;text-align:center;">No sessions recorded yet.</div>`;

        let yMax = Math.max(1, ...data.map((d) => Number(d[cfg.yKey] || 0))) * 1.2;
        const barSlot = plotW / data.length;
        const barW = Math.max(14, Math.min(40, barSlot * 0.56));
        const baseY = pad.top + plotH;

        const grids = [];
        for (let i = 0; i <= 3; i++) {
            const val = (yMax * i) / 3;
            const y = baseY - (plotH * i) / 3;
            grids.push(
                `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#1f2733" stroke-dasharray="3 3" />`,
                `<text x="${pad.left - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#7c8796" font-size="9.5" font-family="ui-monospace, Consolas, monospace">${Math.round(val)}</text>`
            );
        }

        const bars = data
            .map((d, idx) => {
                const v = Number(d[cfg.yKey] || 0);
                const h = Math.max(4, (v / yMax) * plotH);
                const x = pad.left + idx * barSlot + (barSlot - barW) / 2;
                const y = baseY - h;
                const fill = d.active ? "#42d392" : cfg.color || "#38bdf8";
                return `
                    <g>
                        <title>${d[cfg.xKey]}: ${v} ${cfg.unit || ""}</title>
                        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}" fill-opacity="${d.active ? "1" : "0.78"}" />
                        <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="#cfd8e3" font-size="10" font-weight="700" font-family="ui-monospace, Consolas, monospace">${v}</text>
                        <text x="${(x + barW / 2).toFixed(1)}" y="${baseY + 15}" text-anchor="middle" fill="#8c96a3" font-size="9.5" font-family="ui-monospace, Consolas, monospace">${d[cfg.xKey]}</text>
                    </g>
                `;
            })
            .join("");

        return `
            <div class="fl-chart-wrap">
                <svg viewBox="0 0 ${W} ${H}" class="fl-svg-chart" role="img" aria-label="${cfg.ariaLabel || "Bar chart"}">
                    ${grids.join("")}
                    <line x1="${pad.left}" y1="${baseY}" x2="${W - pad.right}" y2="${baseY}" stroke="#2f3947" />
                    ${bars}
                </svg>
            </div>
        `;
    }

    if (window.SafariCharts) {
        window.SafariCharts.buildSparklineSvg = buildSparklineSvg;
        window.SafariCharts.buildDonutChartSvg = buildDonutChartSvg;
        window.SafariCharts.buildAreaTrendSvg = buildAreaTrendSvg;
        window.SafariCharts.buildSimpleBarChartSvg = buildSimpleBarChartSvg;
    }
