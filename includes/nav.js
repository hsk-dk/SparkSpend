/**
 * SparkSpend Navigation
 *
 * Manages:
 * - Top-level tabs: Oversigt, Elbil, Jordvarme, Hus
 * - Sub-tabs within Elbil: Ladninger, Analyse, Sammenligning
 * - Sub-tabs within Hus: Forbrug, Regning
 * - URL hash routing (#oversigt, #elbil/ladninger, #jordvarme, #hus/forbrug, #hus/regning)
 * - Contextual header buttons (filter toggle + new-charge only on Elbil)
 * - Lazy initialisation of modules on first visit
 */

const SparkNav = (() => {
    let currentTab = 'oversigt-section';
    let _hashDateRange    = null;   // set by readHash(), consumed by elbilApp.init()
    let dashboardLoaded   = false;
    let elbilLoaded       = false;
    let jordvarmeLoaded   = false;
    let husForbrugLoaded  = false;
    let husRegningLoaded  = false;
    let husFordelingLoaded = false;
    // Run a tab's init once its section is laid out. Two animation frames let Chart.js
    // measure a visible canvas; the timeout is the fallback for
    // pages that get no frames (background tab, hidden pane), so a tab never stays on
    // "Indlæser…" waiting for a paint that does not come.
    function afterLayout(fn) {
        let done = false;
        const once = () => { if (!done) { done = true; fn(); } };
        requestAnimationFrame(() => requestAnimationFrame(once));
        setTimeout(once, 250);
    }

    let aarsrapportLoaded = false;

    // Resize all Chart.js charts in a section after it becomes visible.
    // Must run after a paint so the browser has applied display:block.
    function _resizeSection(sectionId) {
        requestAnimationFrame(() => {
            document.querySelectorAll(`#${sectionId} canvas`).forEach(canvas => {
                const chart = typeof Chart !== 'undefined' && Chart.getChart(canvas);
                if (chart) chart.resize();
            });
        });
    }

    // On a first visit nothing is saved yet: the sub-page shown is the one marked active in the markup, and its button
    // must say so too (before, no pill was chosen until the user clicked one, and the sliding indicator had nothing to sit under).
    function _markShownSub(sectionId) {
        const section = document.getElementById(sectionId);
        if (!section || section.querySelector('.sub-nav-btn.active')) return;
        const shown = section.querySelector('.sub-section.active');
        if (shown) section.querySelector(`.sub-nav-btn[data-sub="${shown.id}"]`)?.classList.add('active');
    }

    // -------------------------------------------------------------------------
    // Main tab switching
    // -------------------------------------------------------------------------
    const _TAB_TITLES = {
        'oversigt-section':    'Oversigt',
        'elbil-section':       'Elbil',
        'jordvarme-section':   'Jordvarme',
        'hus-section':         'Hus',
        'aarsrapport-section': 'Årsrapport',
    };

    function switchMainTab(tabId, writeHash = true) {
        document.querySelectorAll('.tab-section').forEach(s => s.classList.remove('active'));
        document.querySelectorAll('.header-tab-button').forEach(b => b.classList.remove('active'));

        const section = document.getElementById(tabId);
        if (section) section.classList.add('active');

        const btn = document.querySelector(`.header-tab-button[data-target="${tabId}"]`);
        if (btn) btn.classList.add('active');

        document.title = 'SparkSpend \u2014 ' + (_TAB_TITLES[tabId] || tabId);
        currentTab = tabId;
        updateContextualButtons();
        if (writeHash) updateHash();

        // Lazy-load on first visit; resize charts on return visits
        if (tabId === 'oversigt-section') {
            if (!dashboardLoaded) {
                loadDashboard();
                dashboardLoaded = true;
            } else {
                _resizeSection('oversigt-section');
            }
            startDashboardAutoRefresh();
        } else {
            stopDashboardAutoRefresh();
        }
        if (tabId === 'elbil-section') {
            // Restore last visited sub-tab (sessionStorage, set by switchSubTab)
            const savedSub = sessionStorage.getItem('sparkspend_elbil_sub');
            if (savedSub && document.getElementById(savedSub)) {
                const elbilSection = document.getElementById('elbil-section');
                elbilSection?.querySelectorAll('.sub-section').forEach(s => s.classList.remove('active'));
                elbilSection?.querySelectorAll('.sub-nav-btn').forEach(b => b.classList.remove('active'));
                document.getElementById(savedSub).classList.add('active');
                elbilSection?.querySelector(`.sub-nav-btn[data-sub="${savedSub}"]`)?.classList.add('active');
            }
            _markShownSub('elbil-section');
            if (!elbilLoaded) {
                elbilLoaded = true;
                afterLayout(() => window.elbilApp?.init());
            }
        }
        if (tabId === 'jordvarme-section') {
            if (!jordvarmeLoaded) {
                jordvarmeLoaded = true;
                // Double-RAF: first frame lets the browser apply display:block + layout;
                // second frame lets Chart.js ResizeObserver settle before we create charts.
                afterLayout(() => window.jordvarmeApp?.init());
            }
        }
        if (tabId === 'hus-section') {
            // Restore last visited hus sub-tab
            const savedHusSub = sessionStorage.getItem('sparkspend_hus_sub');
            if (savedHusSub && document.getElementById(savedHusSub)) {
                const husSection = document.getElementById('hus-section');
                husSection?.querySelectorAll('.sub-section').forEach(s => s.classList.remove('active'));
                husSection?.querySelectorAll('.sub-nav-btn').forEach(b => b.classList.remove('active'));
                document.getElementById(savedHusSub).classList.add('active');
                husSection?.querySelector(`.sub-nav-btn[data-sub="${savedHusSub}"]`)?.classList.add('active');
            }
            _markShownSub('hus-section');
            // Init whichever hus sub-tab is currently active
            _lazyInitHusSub();
            _resizeSection('hus-section');
        }
        if (tabId === 'aarsrapport-section') {
            if (!aarsrapportLoaded) {
                aarsrapportLoaded = true;
                // Double-RAF for the same reason as jordvarme above.
                afterLayout(() => window.annualApp?.init());
            }
            // No _resizeSection on return visits: responsive:true lets Chart.js handle
            // its own resizing via the internal ResizeObserver.
        }
    }

    // -------------------------------------------------------------------------
    // Sub-tab switching (Elbil)
    // -------------------------------------------------------------------------
    function switchSubTab(subId) {
        const elbilSection = document.getElementById('elbil-section');
        if (!elbilSection) return;

        elbilSection.querySelectorAll('.sub-section').forEach(s => s.classList.remove('active'));
        elbilSection.querySelectorAll('.sub-nav-btn').forEach(b => b.classList.remove('active'));

        const sub = document.getElementById(subId);
        if (sub) sub.classList.add('active');

        const btn = elbilSection.querySelector(`.sub-nav-btn[data-sub="${subId}"]`);
        if (btn) btn.classList.add('active');

        sessionStorage.setItem('sparkspend_elbil_sub', subId);
        window.elbilApp?.onSubTab(subId);
        updateHash();
    }

    // -------------------------------------------------------------------------
    // Sub-tab switching (Hus)
    // -------------------------------------------------------------------------
    function switchHusSubTab(subId) {
        if (subId === 'hus-fordeling') subId = 'hus-forbrug';   // old bookmarks / saved tab: merged into Forbrug
        const husSection = document.getElementById('hus-section');
        if (!husSection) return;

        husSection.querySelectorAll('.sub-section').forEach(s => s.classList.remove('active'));
        husSection.querySelectorAll('.sub-nav-btn').forEach(b => b.classList.remove('active'));

        const sub = document.getElementById(subId);
        if (sub) sub.classList.add('active');

        const btn = husSection.querySelector(`.sub-nav-btn[data-sub="${subId}"]`);
        if (btn) btn.classList.add('active');

        sessionStorage.setItem('sparkspend_hus_sub', subId);
        _lazyInitHusSub();
        _resizeSection('hus-section');
        updateHash();
    }

    function _lazyInitHusSub() {
        const husSection  = document.getElementById('hus-section');
        const activeSub   = husSection?.querySelector('.sub-section.active');
        const activeSubId = activeSub?.id;

        if (activeSubId === 'hus-forbrug' && !husForbrugLoaded) {
            husForbrugLoaded = true;
            afterLayout(() => window.husApp?.init());
        }
        // The 12-month cost split (formerly its own "Fordeling" tab) lives on the Forbrug tab
        if (activeSubId === 'hus-forbrug' && !husFordelingLoaded) {
            husFordelingLoaded = true;
            afterLayout(() => window.fordelingApp?.init());
            afterLayout(() => window.baseloadApp?.init());
        }
        if (activeSubId === 'hus-regning' && !husRegningLoaded) {
            husRegningLoaded = true;
            afterLayout(() => window.regningApp?.init());
        }
    }

    // -------------------------------------------------------------------------
    // Context-aware header buttons
    // -------------------------------------------------------------------------
    function updateContextualButtons() {
        const isElbil = currentTab === 'elbil-section';
        const filterBtn     = document.getElementById('filterToggleBtn');
        const newChargeBtn  = document.querySelector('.button-create-charge');
        const filterDrawer  = document.getElementById('filterDrawer');
        const filterBackdrop= document.getElementById('filterBackdrop');

        if (filterBtn)    filterBtn.style.display    = isElbil ? '' : 'none';
        if (newChargeBtn) newChargeBtn.style.display = isElbil ? '' : 'none';

        if (filterDrawer) {
            filterDrawer.style.display = isElbil ? '' : 'none';
            if (!isElbil) {
                filterDrawer.classList.remove('open');
                if (filterBackdrop) filterBackdrop.classList.remove('visible');
                document.body.classList.remove('filter-open');
            }
        }
    }

    // -------------------------------------------------------------------------
    // URL hash helpers
    // -------------------------------------------------------------------------
    function _getActiveElbilSubId() {
        const active = document.querySelector('#elbil-section .sub-section.active');
        return active ? active.id : 'elbil-ladninger';
    }

    function _getActiveHusSubId() {
        const active = document.querySelector('#hus-section .sub-section.active');
        return active ? active.id : 'hus-forbrug';
    }

    function updateHash() {
        let hash = '#oversigt';
        if (currentTab === 'elbil-section') {
            const sub = _getActiveElbilSubId().replace('elbil-', '');
            hash = '#elbil/' + sub;
            // Append date range on the ladninger sub-tab
            if (sub === 'ladninger') {
                const dr = window.elbilApp?.getDateRange?.();
                if (dr) hash += '?dr=' + dr.start + '_' + dr.end;
            }
        } else if (currentTab === 'jordvarme-section') {
            hash = '#jordvarme';
        } else if (currentTab === 'hus-section') {
            const sub = _getActiveHusSubId().replace('hus-', '');
            hash = '#hus/' + sub;
        } else if (currentTab === 'aarsrapport-section') {
            hash = '#aarsrapport';
        }
        history.replaceState(null, '', hash);
    }

    function readHash() {
        const rawHash = location.hash.slice(1);
        // Split path from query string: elbil/ladninger?dr=2026-05-01_2026-05-31
        const [hash, hashQuery] = rawHash.split('?');
        // Parse optional date range param
        _hashDateRange = null;
        if (hashQuery) {
            const params = new URLSearchParams(hashQuery);
            const dr = params.get('dr');
            if (dr) {
                const [start, end] = dr.split('_');
                if (start && end) _hashDateRange = { start, end };
            }
        }
        if (hash.startsWith('elbil')) {
            const parts = hash.split('/');
            const sub = parts[1] ? 'elbil-' + parts[1] : 'elbil-ladninger';
            switchMainTab('elbil-section', false);
            switchSubTab(sub);
        } else if (hash === 'jordvarme') {
            switchMainTab('jordvarme-section', false);
        } else if (hash.startsWith('hus')) {
            const parts = hash.split('/');
            const sub = parts[1] ? 'hus-' + parts[1] : 'hus-forbrug';
            switchMainTab('hus-section', false);
            switchHusSubTab(sub);
        } else if (hash === 'aarsrapport') {
            switchMainTab('aarsrapport-section', false);
        } else {
            switchMainTab('oversigt-section', false);
        }
        updateHash();
    }

    // -------------------------------------------------------------------------
    // Public helper: navigate programmatically (e.g. from dashboard cards)
    // -------------------------------------------------------------------------
    function navigateTo(mainTabId, subTabId) {
        switchMainTab(mainTabId, false);
        if (subTabId) {
            if (mainTabId === 'hus-section') {
                switchHusSubTab(subTabId);
            } else {
                switchSubTab(subTabId);
            }
        }
        updateHash();
    }

    // -------------------------------------------------------------------------
    // Init
    // -------------------------------------------------------------------------
    function init() {
        // Main tab buttons
        document.querySelectorAll('.header-tab-button').forEach(btn => {
            btn.addEventListener('click', () => switchMainTab(btn.dataset.target));
        });

        // Elbil sub-tab buttons
        document.querySelectorAll('#elbil-section .sub-nav-btn').forEach(btn => {
            btn.addEventListener('click', () => switchSubTab(btn.dataset.sub));
        });

        // Hus sub-tab buttons
        document.querySelectorAll('#hus-section .sub-nav-btn').forEach(btn => {
            btn.addEventListener('click', () => switchHusSubTab(btn.dataset.sub));
        });

        // Keyboard activation for clickable dashboard cards (role="button").
        // The cards use inline onclick for navigation; this makes Enter/Space
        // trigger the same handler so keyboard users can activate them.
        document.querySelectorAll('.dashboard-card[role="button"]').forEach(card => {
            card.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
                    e.preventDefault();
                    card.click();
                }
            });
        });

        // Apply hash or default to oversigt
        if (location.hash) {
            readHash();
        } else {
            switchMainTab('oversigt-section', false);
        }
    }

    return { init, switchMainTab, switchSubTab, switchHusSubTab, navigateTo, updateHash, getHashDateRange: () => _hashDateRange };
})();

window.SparkNav = SparkNav;
document.addEventListener('DOMContentLoaded', SparkNav.init);
