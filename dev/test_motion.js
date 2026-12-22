/**
 * Motion follows useful-design D16 (v0.10.0): only what the user did moves, 150-250 ms from the tokens, never "transition: all".
 *  - the header menu and the Elbil and Hus sub-menus have u-indicator: the mark glides to the chosen item;
 *  - every view choice (Daglig / Månedlig ..., kWh / kr, periods) is a u-segmented u-indicator of real radio buttons;
 *  - confirmations are u-toast in one u-toast-region directly in body, and a delete or an edit of an external charge and a
 *    delete of a provider offer "Fortryd" instead of asking first;
 *  - data that changes by itself (the dashboard's auto-refresh) does not animate: no width transition on the bars.
 * Run:  node dev/test_motion.js
 */
const fs = require('fs');
const path = require('path');
let n = 0, fails = 0;
function check(name, ok, info = '') { n++; if (ok) { console.log('  ok   ' + name); return; } fails++; console.log('  FAIL ' + name + ' ' + info); }
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').split('\r\n').join('\n');
const index = read('index.php');
const css = read('includes/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('includes/app.js'), charges = read('includes/elbil/charges.js'), manage = read('includes/elbil/manage.js');
const nav = read('includes/nav.js');

console.log('\nD16 technique');
const transitions = [...css.matchAll(/transition:\s*([^;]+);/g)].map(m => m[1]);
check('no "transition: all"', transitions.every(t => !/\ball\b/.test(t)), transitions.filter(t => /\ball\b/.test(t)).join(' | '));
check('every transition takes its duration and curve from the tokens', transitions.every(t => !/\d(\.\d+)?m?s\b/.test(t) && /var\(--duration-(fast|base)\) var\(--ease-standard\)/.test(t)),
    transitions.filter(t => /\d(\.\d+)?m?s\b/.test(t)).join(' | '));
check('no width transition (bars that auto-refresh must not move by themselves)', !transitions.some(t => /\bwidth\b/.test(t)));
check('the tab fade is 250 ms from the tokens', css.includes('animation: fadeIn var(--duration-base) var(--ease-standard);'));
const loops = [...css.matchAll(/animation:\s*([\w-]+)[^;]*infinite/g)].map(m => m[1]);
check('the only loops are loading (skeleton shimmer, pulse while loading, refresh spinner)', loops.every(l => ['shimmer', 'dash-shimmer', 'dash-pulse', 'dash-refresh-spin'].includes(l)), loops.join(', '));

console.log('\nsliding indicator');
check('the header menu and both sub-menus carry u-indicator', index.includes('<nav class="header-nav u-indicator"')
    && (index.match(/<nav class="sub-nav u-indicator"/g) || []).length === 2);
check('the header indicator is white, and the static underline steps aside only where anchor positioning works',
    /@supports \(anchor-name: --u-indicator\) \{[^@]*\.header-nav\.u-indicator::after \{ background: var\(--color-on-header\); \}[^@]*\.header-nav\.u-indicator \.header-tab-button\.active \{ border-bottom-color: transparent; \}/.test(css));
check('high contrast keeps a visible static mark', /@media \(forced-colors: active\) \{\s*\.header-nav\.u-indicator \.header-tab-button\.active \{ border-bottom-color: CanvasText; \}/.test(css));
check('a first visit marks the shown sub-page\'s button (so the indicator has something to sit under)',
    (nav.match(/_markShownSub\('(elbil|hus)-section'\)/g) || []).length === 2);
const segs = index.match(/<fieldset class="hp-mode-nav u-segmented u-indicator[^"]*"/g) || [];
check('six view choices are u-segmented u-indicator', segs.length === 6 && !index.includes('hp-mode-btn'));
check('the generic label margins do not reach the options (they made the box 23 px too tall)', /\.u-segmented__option \{ margin: 0; \}/.test(css));
check('each choice starts with one option checked', [...index.matchAll(/<fieldset class="hp-mode-nav[\s\S]*?<\/fieldset>/g)].every(m => (m[0].match(/ checked>/g) || []).length === 1));

console.log('\ntoast');
check('one u-toast-region, directly in body, before the header', /<body>\s*<a class="skip-link"[^\n]*\n[^\n]*\n\s*<div id="toastContainer" class="u-toast-region" role="status" aria-live="polite"><\/div>/.test(index));
check('it sits above Bootstrap modals (1055)', /\.u-toast-region \{ z-index: 1080; \}/.test(css));
check('showToast builds u-toast with u-toast__message, an optional action and a close button, and leaves with u-toast--leaving',
    ['u-toast', 'u-toast__message', 'u-toast__action', 'u-toast__close', 'u-toast--leaving'].every(c => app.includes(`'${c}'`) || app.includes(`'u-toast__action ${c}'`)));
check('the message is set as text, not HTML', /msg\.textContent = String\(message\)/.test(app) && !/toast\.innerHTML/.test(app));
check('it pauses while the pointer or focus is on it', ['pointerenter', 'pointerleave', 'focusin', 'focusout'].every(e => app.includes(`'${e}'`)));
check('a toast with an action stays until it is used, closed or replaced (WCAG 2.2.1); without one it goes after 5 s', /type === 'danger' \|\| action \? 0 : 5000/.test(app) && /_replaceActionToast\?\.\(\);\s*_replaceActionToast = action \? dismiss : null;/.test(app));
check('no old spark-toast is left', !/spark-toast/.test(css + app + index));

console.log('\nFortryd');
check('a deleted external charge is offered back with Fortryd (created again from its own values)',
    /'Ladningen er slettet', 'success', before \?/.test(charges) && /Api\.post\('create-ext-charge', \{\s*vehicleId: before\.vehicleId, providerId: before\.providerId,\s*chargeDateTime: before\.datetime, kwh: before\.kwh, pris: before\.pris,/.test(charges));
check('a charge that cannot be written back is still confirmed first', /if \(!before\) \{\s*const ok = await appUtils\.confirmDialog/.test(charges));
check('an edited external charge can be put back with Fortryd', /'Ekstern ladning opdateret', 'success', before \?[\s\S]*?Api\.post\('update-ext-charge', before\)/.test(charges));
check('the values to put back are taken when the edit dialog opens', /_extOriginal = \{ id, vehicleId, providerId, datetime, kwh, pris \};/.test(charges));
check('a deleted provider is offered back with Fortryd, without a confirm dialog first',
    /Api\.post\('create-provider', \{ name \}\)/.test(manage) && !/title: 'Slet udbyder'/.test(manage));
check('the static delete confirm modal is gone', !index.includes('deleteConfirmModal'));

console.log('\nheader');
check('the sync and filter buttons in the header are white, not .btn-secondary blue on night blue',
    /header \.btn-secondary \{ color: var\(--color-on-header\);/.test(css) && /header \.btn-secondary:hover \{ color: var\(--color-on-header\);/.test(css));

console.log('\n' + n + ' checks, ' + fails + ' failed');
process.exit(fails === 0 ? 0 : 1);
