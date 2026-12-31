/**
 * SparkSpend Regning Module
 *
 * Shows a monthly table of EV charging and heat pump electricity consumption
 * (kWh and estimated cost) so the user can subtract these known loads from
 * their total electricity bill to find residual household consumption.
 *
 * Heat pump cost is computed the same way as jordvarme.js:
 *   monthly_kwh × average(daily_kr_kwh across the month)
 * using getElspotPrices.php (requires Priszone + Netselskab settings).
 */

const regningApp = (() => {
    let initialized = false;

    function init() {
        if (initialized) return;
        initialized = true;

        const tableWrapper = document.getElementById('regningTableWrapper');
        const statusEl     = document.getElementById('regningStatus');
        if (!tableWrapper) return;

        _setStatus(statusEl, 'Indlæser data…');

        Api.get('monthly-bill', { months: 24 })
            .then(billData => {
                // billData.cost (server-side elvarme model) is null without prices.
                _renderTable(tableWrapper, billData);
                _clearStatus(statusEl);
                const configured = window.sparkConfig?.elspotArea && window.sparkConfig?.elspotGln;
                if (!billData.cost) {
                    _setStatus(statusEl, configured
                        ? 'Varmepumpe el-omkostninger vises ikke — elpriserne kunne ikke hentes lige nu. Prøv igen om lidt.'
                        : 'Varmepumpe el-omkostninger vises ikke — sæt ELSPOT_AREA og ELSPOT_GLN i .env-filen.',
                        'text-muted');
                } else {
                    const missing = billData.months.filter(m => !billData.cost[m] && ((billData.hp[m]?.kwh || 0) > 0 || (billData.hus[m]?.kwh || 0) > 0)).length;
                    if (missing > 0) {
                        _setStatus(statusEl, `Elpriser mangler endnu for ${missing} ${missing === 1 ? 'måned' : 'måneder'} (hentes fra Energi Data Service) — de vises som —. Prøv igen om lidt.`, 'text-muted');
                    }
                }
            })
            .catch(err => {
                console.error('regningApp:', err);
                _clearStatus(statusEl);
                appUtils.showRetryError(tableWrapper, {
                    message: 'Kunne ikke hente regningsdata: ' + err.message,
                    onRetry: () => { initialized = false; init(); },
                });
            });
    }

    // -------------------------------------------------------------------------
    // Rendering
    // -------------------------------------------------------------------------

    function _renderTable(wrapper, billData) {
        const { months, ev, hp, hus } = billData;
        const hasCosts    = !!billData.cost;
        const hasHus      = hus && Object.keys(hus).length > 0;
        const hasResidual = hasHus && hasCosts;
        const skur        = billData.skur || {};
        const hasSkur     = Object.values(skur).some(v => v > 0);   // shed heater, part of Restforbrug

        // Accumulate totals
        let totEvKwh = 0, totEvCost = 0, totHpKwh = 0, totHpCost = 0,
            totHusKwh = 0, totResidualCost = 0, negMonths = 0;

        // In-cell bars in the three kr columns (a wall of numbers becomes something to read across): each column's bar is the month's
        // share of that column's largest month. The number stays in the cell, so the bar is only a second way to read it.
        const colMax = { ev: 0, hp: 0, rest: 0 };
        months.forEach(m => {
            const c = hasCosts && billData.cost[m];
            colMax.ev = Math.max(colMax.ev, (ev[m] && ev[m].cost) || 0);
            if (c) {
                colMax.hp = Math.max(colMax.hp, c.vp || 0);
                if (hasResidual && hus[m] && hus[m].kwh > 0) colMax.rest = Math.max(colMax.rest, c.rest || 0);
            }
        });
        const _bar = (value, max) => (value > 0 && max > 0 ? ` style="--bar:${Math.round(value / max * 100)}%"` : '');

        const MOBILE_MONTHS = 12;   // phones show the newest twelve month cards, the rest behind a button (CSS: .reg-old, .reg-all)
        const rows = months.map((m, idx) => {
            const evRow  = ev[m]  || { kwh: 0, cost: 0 };
            const hpRow  = hp[m]  || { kwh: 0 };
            const husRow = hus[m] || { kwh: 0 };

            // Elvarme model: first 333 kWh/month of VP+Rest at HIGH rate, rest
            // at LOW; split back onto VP and Rest by kWh share.
            const residualKwh = hasHus && husRow.kwh > 0
                ? husRow.kwh - evRow.kwh - hpRow.kwh : null;
            let hpCost = null, residualCost = null;
            if (hasCosts && billData.cost[m]) {
                // Elvarme model (server-side): VP+Rest first ~333 kWh/month at the HIGH rate, rest LOW.
                const c = billData.cost[m];
                hpCost = c.vp;
                residualCost = (hasResidual && residualKwh !== null) ? c.rest : null;
            }

            if (residualKwh !== null && residualKwh < 0) negMonths++;
            totEvKwh  += evRow.kwh;
            totEvCost += evRow.cost;
            totHpKwh  += hpRow.kwh;
            totHusKwh += husRow.kwh;
            if (hpCost !== null) totHpCost += hpCost;
            if (residualCost !== null) totResidualCost += residualCost;

            return `<tr${idx >= MOBILE_MONTHS ? ' class="reg-old"' : ''}>
                <td class="text-nowrap" data-label="Måned">${_monthLabel(m)}</td>
                ${hasHus ? `<td class="text-end" data-label="Hus kWh">${husRow.kwh > 0 ? appUtils.num(husRow.kwh, 1) : '—'}</td>` : ''}
                <td class="text-end${evRow.cost > 0 ? ' m-extra' : ''}" data-label="El-bil kWh">${evRow.kwh > 0 ? appUtils.num(evRow.kwh, 1) : '—'}</td>
                <td class="text-end reg-bar reg-bar-ev"${_bar(evRow.cost, colMax.ev)} data-label="El-bil kr">${evRow.cost > 0 ? _kr(evRow.cost) : '—'}</td>
                <td class="text-end${hasCosts ? ' m-extra' : ''}" data-label="VP kWh">${hpRow.kwh > 0 ? appUtils.num(hpRow.kwh, 1) : '—'}</td>
                ${hasCosts ? `<td class="text-end reg-bar reg-bar-hp"${_bar(hpCost, colMax.hp)} data-label="VP kr*">${hpCost > 0 ? _kr(hpCost) : '—'}</td>` : ''}
                ${hasHus ? `<td data-label="Restforbrug kWh" class="text-end fw-semibold${hasResidual ? ' m-extra' : ''}${residualKwh !== null && residualKwh < 0 ? ' text-danger' : ''}">${residualKwh !== null ? (residualKwh < 0 ? '<span title="Data inkonsistent: EV\u00a0+\u00a0VP overstiger hus-m\u00e5leren \u2014 tjek systemlog">\u26a0\ufe0f\u00a0</span>' : '') + appUtils.num(residualKwh, 1) : '\u2014'}</td>` : ''}
                ${hasResidual ? `<td class="text-end fw-semibold reg-bar reg-bar-rest"${_bar(residualCost, colMax.rest)} data-label="Restforbrug kr*">${residualCost !== null ? _kr(residualCost) : '—'}</td>` : ''}
                ${hasSkur ? `<td class="text-end text-muted m-extra" data-label="heraf Varme - Skur kWh">${skur[m] > 0 ? appUtils.num(skur[m], 1) : '—'}</td>` : ''}
            </tr>`;
        }).join('');

        const totResidualKwh = hasHus && totHusKwh > 0 ? totHusKwh - totEvKwh - totHpKwh : null;

        const husTh          = hasHus      ? '<th class="text-end">Hus kWh</th>' : '';
        const vpKrTh         = hasCosts    ? '<th class="text-end">VP kr*</th>' : '';
        const residualKwhTh  = hasHus      ? '<th class="text-end">Restforbrug kWh</th>' : '';
        const residualKrTh   = hasResidual ? '<th class="text-end">Restforbrug kr*</th>' : '';
        const skurTh         = hasSkur     ? '<th class="text-end text-muted" title="Skurets varmeapparat, målt af Home Assistant. Indgår i Restforbrug.">heraf Skur kWh</th>' : '';
        const totSkurTd      = hasSkur     ? `<td class="text-end text-muted m-extra" data-label="heraf Varme - Skur kWh">${appUtils.num(Object.entries(skur).filter(([mm]) => months.includes(mm)).reduce((a, [, v]) => a + v, 0), 1)}</td>` : '';

        const totHusTd       = hasHus
            ? `<td class="text-end fw-bold" data-label="Hus kWh">${totHusKwh > 0 ? appUtils.num(totHusKwh, 1) : '—'}</td>` : '';
        const totHpCostTd    = hasCosts
            ? `<td class="text-end fw-bold" data-label="VP kr*">${totHpCost > 0 ? _kr(totHpCost) : '—'}</td>` : '';
        const totResidualKwhTd = hasHus
            ? `<td data-label="Restforbrug kWh" class="text-end fw-bold${hasResidual ? ' m-extra' : ''}${totResidualKwh !== null && totResidualKwh < 0 ? ' text-danger' : ''}">${totResidualKwh !== null ? (totResidualKwh < 0 ? '<span title="Data inkonsistent: EV\u00a0+\u00a0VP overstiger hus-m\u00e5leren \u2014 tjek systemlog">\u26a0\ufe0f\u00a0</span>' : '') + appUtils.num(totResidualKwh, 1) : '\u2014'}</td>` : '';
        const totResidualCostTd = hasResidual
            ? `<td class="text-end fw-bold" data-label="Restforbrug kr*">${totResidualCost > 0 ? _kr(totResidualCost) : '—'}</td>` : '';

        const negNote = negMonths > 0
            ? `<div class="data-note" role="note"><i class="fas fa-triangle-exclamation"></i> ` +
              `${negMonths} ${negMonths === 1 ? 'måned' : 'måneder'} med ⚠️: el-bil + varmepumpe er målt til mere end hus-måleren. ` +
              `Restforbruget kan ikke være negativt, så det regnes som 0 kr, og de tre dele summerer derfor til mere end regningen. ` +
              `Typisk er målerne ikke synkroniseret på samme tidspunkt.</div>`
            : '';

        wrapper.innerHTML = negNote + `
            <div class="table-responsive">
                <table class="table table-sm table-hover align-middle mb-0">
                    <thead class="table-light">
                        <tr>
                            <th>Måned</th>
                            ${husTh}
                            <th class="text-end">El-bil kWh</th>
                            <th class="text-end">El-bil kr</th>
                            <th class="text-end">VP kWh</th>
                            ${vpKrTh}
                            ${residualKwhTh}
                            ${residualKrTh}
                            ${skurTh}
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                    <tfoot class="table-light fw-bold">
                        <tr>
                            <td data-label="Måned">Total</td>
                            ${totHusTd}
                            <td class="text-end${totEvCost > 0 ? ' m-extra' : ''}" data-label="El-bil kWh">${appUtils.num(totEvKwh, 1)}</td>
                            <td class="text-end" data-label="El-bil kr">${totEvCost > 0 ? _kr(totEvCost) : '—'}</td>
                            <td class="text-end${hasCosts ? ' m-extra' : ''}" data-label="VP kWh">${appUtils.num(totHpKwh, 1)}</td>
                            ${totHpCostTd}
                            ${totResidualKwhTd}
                            ${totResidualCostTd}
                            ${totSkurTd}
                        </tr>
                    </tfoot>
                </table>
            </div>
            ${months.length > MOBILE_MONTHS ? `<button type="button" class="btn btn-sm btn-outline-secondary reg-more">Vis ældre måneder (${months.length - MOBILE_MONTHS})</button>` : ''}
            ${hasCosts ? '<p class="text-muted small mt-2 mb-0">* Estimeret ud fra spotpris, nettarif, system- og transmissionstarif, elafgift og moms. Elvarme-model: første 4.000 kWh/år (≈333 kWh/md) af VP+Restforbrug til fuld elafgift, resten til reduceret elvarmesats. El-bil kr er fra Monta.</p>' : ''}
        `;

        // Phones only (the button is hidden on a wide screen): the older month cards
        wrapper.querySelector('.reg-more')?.addEventListener('click', () => wrapper.classList.add('reg-all'));
    }

    function _monthLabel(ym) {
        // e.g. '2026-01' → 'Januar 2026'
        const raw = new Date(ym + '-15').toLocaleString('da-DK', { month: 'long', year: 'numeric' });
        return raw.charAt(0).toUpperCase() + raw.slice(1);
    }

    function _kr(val) {
        return Math.round(val) + ' kr';
    }

    function _setStatus(el, msg, cls = 'text-muted') {
        if (!el) return;
        el.textContent = msg;
        el.className = 'small mt-2 ' + cls;
    }

    function _clearStatus(el) {
        if (!el) return;
        el.textContent = '';
    }

    return { init };
})();

window.regningApp = regningApp;

// =============================================================================
// Omkostningsfordeling Module
//
// Stacked monthly cost chart (EV / Varmepumpe / Restforbrug) + summary donut.
// Uses the same getMonthlyBillData.php + getElspotPrices.php data as regningApp.
// Falls back to kWh breakdown when elspot settings are not configured.
// =============================================================================
const fordelingApp = (() => {
    let initialized = false;
    let _barChart   = null;
    let _donutChart = null;

    // Colours consistent with the rest of the app
    // the --data-* tokens of style.css, opaque (dev/test_datacolors.js)
    const C_EV   = '#224b81';   // navy
    const C_HP   = '#0ea495';   // teal
    const C_REST = '#9e5f00';   // amber

    function init() {
        if (initialized) return;
        initialized = true;

        const statusEl  = document.getElementById('fordelingStatus');
        const contentEl = document.getElementById('fordelingContent');
        if (!contentEl) return;

        _setStatus(statusEl, 'Indlæser data…');

        Api.get('monthly-bill', { months: 24 })
            .then(billData => {
                if (!billData.cost) {
                    _render(billData, false);
                    const configured = window.sparkConfig?.elspotArea && window.sparkConfig?.elspotGln;
                    _setStatus(statusEl, configured
                        ? 'Viser kWh-fordeling — elpriserne kunne ikke hentes lige nu.'
                        : 'Viser kWh-fordeling — sæt ELSPOT_AREA og ELSPOT_GLN i .env for kr-estimater.',
                        'text-muted');
                    return;
                }
                _render(billData, true);
                const missing = billData.months.filter(m => !billData.cost[m] && ((billData.hp[m]?.kwh || 0) > 0 || (billData.hus && billData.hus[m]?.kwh > 0))).length;
                if (missing > 0) {
                    _setStatus(statusEl, `Elpriser mangler endnu for ${missing} ${missing === 1 ? 'måned' : 'måneder'} — kr-tallene er ufuldstændige. Prøv igen om lidt.`, 'text-muted');
                } else {
                    _clearStatus(statusEl);
                }
            })
            .catch(err => {
                console.error('fordelingApp:', err);
                _clearStatus(statusEl);
                appUtils.showRetryError(contentEl, {
                    message: 'Kunne ikke hente fordelingsdata: ' + err.message,
                    onRetry: () => { initialized = false; init(); },
                });
            });
    }

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------
    function _render(billData, hasCosts) {
        const { months, ev, hp, hus } = billData;
        const hasHus = hus && Object.keys(hus).length > 0;

        // Last 12 months, oldest → newest for the bar chart
        const last12 = months.slice(0, 12).reverse();

        const labels = [], evData = [], hpData = [], restData = [];
        let totEv = 0, totHp = 0, totRest = 0;

        for (const m of last12) {
            const evRow  = ev[m]  || { kwh: 0, cost: 0 };
            const hpRow  = hp[m]  || { kwh: 0 };
            const husRow = hus && hus[m] ? hus[m] : { kwh: 0 };

            labels.push(_monthShort(m));

            if (hasCosts) {
                // Elvarme model (server-side): VP+Rest first ~333 kWh/month at the HIGH rate, rest LOW.
                const c = { vpCost: billData.cost[m]?.vp ?? 0, restCost: billData.cost[m]?.rest ?? 0 };
                const evCost = evRow.cost;

                evData.push(Math.round(evCost));
                hpData.push(Math.round(c.vpCost));
                restData.push(Math.round(c.restCost));
                totEv   += evCost;
                totHp   += c.vpCost;
                totRest += c.restCost;
            } else {
                evData.push(Math.round(evRow.kwh * 10) / 10);
                hpData.push(Math.round(hpRow.kwh * 10) / 10);
                const residKwh = hasHus && husRow.kwh > 0 ? Math.max(0, husRow.kwh - evRow.kwh - hpRow.kwh) : 0;
                restData.push(Math.round(residKwh * 10) / 10);
                totEv   += evRow.kwh;
                totHp   += hpRow.kwh;
                totRest += residKwh;
            }
        }

        _renderSummaryCards(totEv, totHp, totRest, hasCosts, hasHus);
        _renderBarChart(labels, evData, hpData, restData, hasCosts, hasHus);
        _renderDonut(totEv, totHp, totRest, hasCosts, hasHus);
    }

    // -------------------------------------------------------------------------
    // Summary cards
    // -------------------------------------------------------------------------
    function _renderSummaryCards(totEv, totHp, totRest, hasCosts, hasHus) {
        const el = document.getElementById('fordelingSummaryCards');
        if (!el) return;

        const total = totEv + totHp + totRest;
        const shares = appUtils.percents([totEv, totHp, totRest]);
        const pctOf = i => total > 0 ? shares[i] + '%' : '—';
        const fmt = v => hasCosts
            ? new Intl.NumberFormat('da-DK').format(Math.round(v)) + ' kr'
            : new Intl.NumberFormat('da-DK', { maximumFractionDigits: 0 }).format(v) + ' kWh';

        const cards = [
            { label: 'El-bil', val: totEv,   colour: '#224b81', bg: 'rgba(34,75,129,0.08)' },
            { label: 'Varmepumpe', val: totHp, colour: '#0ea495', bg: 'rgba(14,164,149,0.08)' },
        ];
        if (hasHus) cards.push({ label: 'Restforbrug', val: totRest, colour: '#9e5f00', bg: 'rgba(158,95,0,0.08)' });

        el.innerHTML = cards.map((c, i) => `
            <div class="col">
                <div class="rounded p-3 text-center h-100" style="background:${c.bg}; border:1px solid ${c.colour}33; border-top:4px solid ${c.colour}">
                    <div class="small text-muted mb-1">${c.label}</div>
                    <div class="fw-bold fs-5">${fmt(c.val)}</div>
                    <div class="small text-muted">${pctOf(i)} af total</div>
                </div>
            </div>`).join('');
    }

    // -------------------------------------------------------------------------
    // Stacked bar chart
    // -------------------------------------------------------------------------
    function _renderBarChart(labels, evData, hpData, restData, hasCosts, hasHus) {
        const canvas = document.getElementById('fordelingChart');
        if (!canvas) return;
        if (_barChart) { _barChart.destroy(); _barChart = null; }

        const unit   = hasCosts ? 'kr' : 'kWh';
        const fmtTip = v => hasCosts
            ? new Intl.NumberFormat('da-DK').format(v) + ' kr'
            : new Intl.NumberFormat('da-DK', { maximumFractionDigits: 1 }).format(v) + ' kWh';

        const datasets = [
            { label: 'El-bil',      data: evData,   backgroundColor: C_EV,   borderRadius: { topLeft: 0, topRight: 0 } },
            { label: 'Varmepumpe',  data: hpData,   backgroundColor: C_HP,   borderRadius: { topLeft: 0, topRight: 0 } },
        ];
        if (hasHus) datasets.push(
            { label: 'Restforbrug', data: restData, backgroundColor: C_REST, borderRadius: { topLeft: 3, topRight: 3 } }
        );

        _barChart = new Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: { labels, datasets },
            options: {
                responsive: true,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: { position: 'top' },
                    tooltip: {
                        callbacks: {
                            label: ctx => ' ' + ctx.dataset.label + ': ' + fmtTip(ctx.raw),
                            footer: items => {
                                const s = items.reduce((a, i) => a + i.raw, 0);
                                return 'Total: ' + fmtTip(s);
                            },
                        },
                    },
                },
                scales: {
                    x: { stacked: true, grid: { display: false } },
                    y: {
                        stacked: true,
                        beginAtZero: true,
                        title: { display: true, text: unit },
                        ticks: { callback: v => new Intl.NumberFormat('da-DK').format(v) },
                    },
                },
            },
        });
    }

    // -------------------------------------------------------------------------
    // Donut chart
    // -------------------------------------------------------------------------
    function _renderDonut(totEv, totHp, totRest, hasCosts, hasHus) {
        const canvas = document.getElementById('fordelingDonutChart');
        if (!canvas) return;
        if (_donutChart) { _donutChart.destroy(); _donutChart = null; }

        const labels = ['El-bil', 'Varmepumpe'];
        const data   = [totEv, totHp];
        const colors = [C_EV, C_HP];
        if (hasHus) { labels.push('Restforbrug'); data.push(totRest); colors.push(C_REST); }

        const fmtTip = v => hasCosts
            ? new Intl.NumberFormat('da-DK').format(Math.round(v)) + ' kr'
            : new Intl.NumberFormat('da-DK', { maximumFractionDigits: 0 }).format(v) + ' kWh';

        const total = data.reduce((a, b) => a + b, 0);
        const shares = appUtils.percents(data);   // whole numbers that add up to 100

        _donutChart = new Chart(canvas.getContext('2d'), {
            type: 'doughnut',
            data: {
                labels,
                datasets: [{ data, backgroundColor: colors, borderWidth: 2 }],
            },
            options: {
                responsive: true,
                cutout: '62%',
                plugins: {
                    // The share is in the legend ("El-bil 43 %") and the tooltip, not on the slices: it needed a plugin for one chart
                    legend: {
                        position: 'bottom',
                        labels: {
                            generateLabels: chart => Chart.overrides.doughnut.plugins.legend.labels.generateLabels(chart)
                                .map((item, i) => ({ ...item, text: total > 0 ? `${item.text} ${shares[i]} %` : item.text })),
                        },
                    },
                    tooltip: {
                        callbacks: {
                            label: ctx => ' ' + ctx.label + ': ' + fmtTip(ctx.raw)
                                + (total > 0 ? ' (' + shares[ctx.dataIndex] + '%)' : ''),
                        },
                    },
                },
            },
        });
    }

    // -------------------------------------------------------------------------
    // Helpers (shared logic identical to regningApp helpers)
    // -------------------------------------------------------------------------
    function _monthAvgRate(costMap, month) {
        const rates = Object.entries(costMap)
            .filter(([d]) => d.startsWith(month))
            .map(([, r]) => r);
        return rates.length > 0 ? rates.reduce((a, b) => a + b, 0) / rates.length : 0;
    }

    function _monthShort(ym) {
        const d = new Date(ym + '-15');
        const mo = d.toLocaleString('da-DK', { month: 'short' });
        return mo.charAt(0).toUpperCase() + mo.slice(1) + ' ' + d.getFullYear().toString().slice(2);
    }

    function _setStatus(el, msg, cls = 'text-muted') {
        if (!el) return;
        el.textContent = msg;
        el.className = 'small mb-3 ' + cls;
    }

    function _clearStatus(el) {
        if (!el) return;
        el.textContent = '';
    }

    return { init };
})();

window.fordelingApp = fordelingApp;
