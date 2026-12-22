/**
 * SparkSpend Dashboard Application
 * Modern, organized JavaScript for vehicle charging analytics
 *
 * Structure:
 * - Utility Functions
 * - API/Data Fetching
 * - Chart Management
 * - Form Handlers
 * - Event Delegation
 * - Initialization
 */

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Debounce function to limit execution frequency
 * @param {Function} fn - Function to debounce
 * @param {number} delayMs - Delay in milliseconds
 * @returns {Function} Debounced function
 */
const debounce = (fn, delayMs) => {
  let timeoutId = null;
  return function(...args) {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delayMs);
  };
};

/**
 * Initialize tooltips for elements with data-bs-toggle="tooltip"
 * Modern approach: one instance per element, no memory leaks
 */
const initializeTooltips = () => {
  document.querySelectorAll('[data-bs-toggle="tooltip"]:not(.tooltip-initialized)').forEach(el => {
    new bootstrap.Tooltip(el);
    el.classList.add('tooltip-initialized');
  });
};

/**
 * A number the Danish way (comma for decimals, dot between thousands) with a fixed number of decimals; '—' for null/NaN.
 * Use this instead of toFixed() for anything the user reads (toFixed gives 9192.2 where the rest of the app says 9.192,2).
 */
const num = (value, decimals = 0) => {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('da-DK', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Number(value));
};

/**
 * Whole percentages of a set of values that add up to exactly 100 (largest remainder), so a pie of 44.6 + 18.8 + 36.6 does not read
 * 45 + 19 + 37 = 101. Negative values count as 0; an empty or all-zero set gives zeros.
 */
const percents = (values) => {
  const pos = values.map(v => Math.max(0, Number(v) || 0));
  const total = pos.reduce((s, v) => s + v, 0);
  if (!(total > 0)) return pos.map(() => 0);
  const raw = pos.map(v => v / total * 100);
  const out = raw.map(Math.floor);
  const left = 100 - out.reduce((s, v) => s + v, 0);
  raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, left).forEach(([, i]) => { out[i]++; });
  return out;
};

/**
 * Format currency to Danish Krone format
 * @param {number} value - Value to format
 * @returns {string} Formatted value
 */
const formatCurrency = (value) => `${num(value, 2)} kr`;

/**
 * Format date to Danish locale
 * @param {string|Date} dateStr - Date string or Date object
 * @returns {string} Formatted date
 */
/**
 * Local calendar date as YYYY-MM-DD. Use this instead of date.toISOString().slice(0, 10):
 * toISOString() is UTC, so a date at local midnight (the start of a month, "today" before
 * 02:00 in Denmark) comes out one day early.
 * @param {Date} [d] defaults to now
 */
const ymd = (d = new Date()) =>
  d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

/**
 * Index (0-11) of the month that is still running in `year`, else null. A running month holds only part
 * of its days, so month-by-month charts must not present it as a full month.
 */
const runningMonthIndex = (year, now = new Date()) =>
  String(year) === String(now.getFullYear()) ? now.getMonth() : null;

/**
 * Chart.js line styling for a month-by-month series of `year`: straight lines (a smoothed curve invents
 * values between the months) and the running month drawn as a hollow point on a dashed segment.
 */
const monthLineStyle = (year, color) => {
  const run = runningMonthIndex(year);
  if (run === null) return { tension: 0 };
  return {
    tension: 0,
    segment: { borderDash: (c) => (c.p1DataIndex === run ? [4, 4] : undefined) },
    pointBackgroundColor: (c) => (c.dataIndex === run ? '#fff' : color),
    pointBorderColor: color,
    pointBorderWidth: 2,
  };
};

const formatDate = (dateStr) => {
  return new Date(dateStr).toLocaleString('da-DK', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

/**
 * Escape HTML special characters to prevent XSS. The one escape function of the front end: every value that
 * comes from the server or the user and goes into an innerHTML template passes through this.
 * @param {*} text - Text to escape
 * @returns {string} Escaped text
 */
const escapeHtml = (text) => {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  // null/undefined become '' and numbers become text, so a missing field cannot throw halfway through a template
  return String(text ?? '').replace(/[&<>"']/g, m => map[m]);
};

// ============================================================================
// CHART MANAGEMENT
// ============================================================================

/**
 * Destroy and recreate a Chart.js instance
 * Prevents memory leaks from accumulating canvas contexts
 * @param {Chart} chartInstance - Previous chart instance
 * @param {string} canvasId - Canvas element ID
 * @param {Object} config - Chart configuration
 _ @returns {Chart} New chart instance
 */
const updateChartInstance = (chartInstance, canvasId, config) => {
  if (chartInstance) {
    chartInstance.destroy();
  }
  const ctx = document.getElementById(canvasId).getContext('2d');
  return new Chart(ctx, config);
};

// ============================================================================
// FORM UTILITIES
// ============================================================================

/**
 * Show form message with auto-hide for success
 * @param {string} elementId - Element to show message in
 * @param {string} message - Message text
 * @param {string} type - 'success' or 'danger'
 * @param {number} autoHideMs - Auto-hide delay (0 = no auto-hide)
 */
const showFormMessage = (elementId, message, type = 'success', autoHideMs = 3000) => {
  const msgEl = document.getElementById(elementId);
  const className = type === 'success' ? 'alert-success' : 'alert-danger';
  msgEl.innerHTML = `<div class="alert ${className}" role="alert">${escapeHtml(message)}</div>`;

  if (autoHideMs > 0 && type === 'success') {
    setTimeout(() => {
      msgEl.innerHTML = '';
    }, autoHideMs);
  }
};

/**
 * Validate form using HTML5 validation API
 * @param {HTMLFormElement} form - Form to validate
 * @returns {boolean} Is form valid
 */
const validateForm = (form) => {
  return form.checkValidity() === true;
};

// ============================================================================
// LOADING STATES
// ============================================================================

/**
 * Set loading state for a data container
 * @param {string} elementId - Element to show loading in
 * @param {boolean} isLoading - Loading state
 */
const setLoadingState = (elementId, isLoading) => {
  const el = document.getElementById(elementId);
  if (isLoading) {
    el.innerHTML = `
      <tr>
        <td colspan="999" class="text-center">
          <span class="spinner-border spinner-border-sm me-2"></span>
          Indlæser data...
        </td>
      </tr>
    `;
  }
};

// ============================================================================
// DATA PARSING
// ============================================================================

/**
 * Parse date range string and return standardized dates
 * @param {string} dateStr - Date string in format "YYYY-MM-DD til YYYY-MM-DD"
 * @returns {Object} { start, end } dates
 */
const parseDateRange = (dateStr) => {
  const { start, end } = dateStr.split(' til ').reduce((acc, date, idx) => {
    if (idx === 0) acc.start = date.trim();
    else acc.end = date.trim();
    return acc;
  }, {});
  return { start, end };
};

/**
 * Extract data from table row using data-attributes
 * Modern approach to avoid inline event handlers
 * @param {HTMLTableRowElement} row - Table row element
 * @returns {Object} Charge data from row
 */
const extractChargeData = (row) => {
  return {
    id: row.dataset.chargeId,
    source: row.dataset.source,
    datetime: row.dataset.datetime,
    kwh: parseFloat(row.dataset.kwh),
    pris: parseFloat(row.dataset.pris),
    vehicleId: parseInt(row.dataset.vehicleId),
    providerId: row.dataset.providerId ? parseInt(row.dataset.providerId) : null
  };
};

// ============================================================================
// INITIALIZATION HELPERS
// ============================================================================

/**
 * Initialize application utilities when DOM is ready
 * Call this once on DOMContentLoaded
 */
const initializeAppUtilities = () => {
  // Any global initialization needed
};

// Global event bus for cross-module communication
window.SparkEvents = new EventTarget();

// ============================================================================
// SESSION EXPIRY DETECTION
// Intercepts all fetch() calls globally so every module automatically detects
// when the Authentik (or any auth-proxy) session has expired, without requiring
// changes to individual modules.
//
// Expiry is signalled by either:
//   - HTTP 401 / 403 (proxy configured to return these for API requests), or
//   - A redirect that was transparently followed to an HTML login page
//     (fetch follows 302 → 200 HTML; response.redirected === true and
//      Content-Type is text/html, originating from a different path).
// ============================================================================

let _authExpiryNotified = false;

function _handleAuthExpiry() {
    if (_authExpiryNotified) return;
    _authExpiryNotified = true;

    // Show a non-blocking banner at the top of the page
    const banner = document.createElement('div');
    banner.style.cssText = [
        'position:fixed', 'top:0', 'left:0', 'right:0', 'z-index:99999',
        'background:#1e293b', 'color:#f8fafc',
        'padding:.75rem 1.25rem',
        'font-size:var(--text-sm)', 'text-align:center',
        'box-shadow:0 2px 8px rgba(0,0,0,.4)',
    ].join(';');
    banner.textContent = 'Din session er udløbet — du videresendes til login…';
    document.body.prepend(banner);

    // Reload after a short pause so the user sees the message
    setTimeout(() => window.location.reload(), 2000);
}

(function _installFetchInterceptor() {
    const _nativeFetch = window.fetch;
    const _getCsrfToken = () =>
        document.querySelector('meta[name="csrf-token"]')?.content ?? '';

    window.fetch = async function(input, init) {
        // Attach CSRF token to all state-mutating requests
        const method = ((init && init.method) || 'GET').toUpperCase();
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
            const token = _getCsrfToken();
            if (token) {
                init = init ? Object.assign({}, init) : {};
                init.headers = Object.assign({}, init.headers || {}, { 'X-CSRF-Token': token });
            }
        }

        const response = await _nativeFetch(input, init);

        // Direct auth failure from the reverse proxy (Authentik).
        // Our own PHP endpoints also return 401/403 for CSRF or admin-key failures,
        // but those have Content-Type: application/json. The auth proxy returns
        // HTML or has no JSON content-type. Only treat non-JSON 401/403 as session expiry.
        if (response.status === 401 || response.status === 403) {
            const ct = response.headers.get('content-type') || '';
            if (!ct.includes('application/json')) {
                _handleAuthExpiry();
            }
            return response;
        }

        // Auth-proxy transparent redirect: 302 → 200 HTML login page
        // response.redirected is true when fetch followed at least one redirect.
        // We only treat it as auth expiry when Content-Type is HTML, because
        // legitimate same-origin redirects (if any) would not return HTML here.
        if (response.redirected) {
            const ct = response.headers.get('content-type') || '';
            if (ct.includes('text/html')) {
                _handleAuthExpiry();
                // Throw so callers that check .ok or catch errors surface an error,
                // but don't wait for JSON parsing (which would fail on HTML anyway).
                throw new Error('Session udløbet');
            }
        }

        return response;
    };
})();

// ============================================================================
// TOAST NOTIFICATIONS
// ============================================================================

/**
 * Show a short confirmation of something the user just did: useful-design u-toast (D16).
 *
 * Toasts are the app-wide way to confirm async actions (sync, save, delete) that close a modal and would otherwise leave the
 * user without feedback. The region (#toastContainer, role="status") is an aria-live region, so screen readers announce it.
 * At most one action, such as "Fortryd". It goes after 5 s, and stays while the pointer or focus is on it.
 * A toast with an action stays until it is used, closed or replaced by a new one, so nobody has to race a clock (WCAG 2.2.1).
 * An error stays until it is closed, so it can be read.
 *
 * @param {string} message - Text to show (plain text, set with textContent)
 * @param {'success'|'danger'|'info'} [type='success'] - 'danger' makes it stay until closed
 * @param {number|{durationMs?: number, action?: {label: string, run: Function}}} [opts] - delay in ms (0 = sticky), or options
 * @returns {{dismiss: Function}}
 */
let _replaceActionToast = null;   // dismisses the toast whose action is still on offer
const showToast = (message, type = 'success', opts = {}) => {
  if (typeof opts === 'number') opts = { durationMs: opts };
  const action = opts.action || null;
  const durationMs = opts.durationMs ?? (type === 'danger' || action ? 0 : 5000);

  let region = document.getElementById('toastContainer');
  if (!region) {
    // Self-heal if the markup is missing so callers never crash.
    region = document.createElement('div');
    region.id = 'toastContainer';
    region.className = 'u-toast-region';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.appendChild(region);
  }

  const toast = document.createElement('div');
  toast.className = 'u-toast';
  const msg = document.createElement('span');
  msg.className = 'u-toast__message';
  msg.textContent = String(message);
  toast.append(msg);

  let timer = null;
  let gone = false;
  const dismiss = () => {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    toast.classList.add('u-toast--leaving');
    // Remove after the leave animation; the timer covers reduced motion and a hidden page, where no animationend may come.
    const done = () => toast.remove();
    toast.addEventListener('animationend', done, { once: true });
    setTimeout(done, 400);
  };

  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'u-toast__action';
    b.textContent = action.label;
    b.addEventListener('click', () => { dismiss(); action.run(); });
    toast.append(b);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'u-toast__action u-toast__close';
  close.setAttribute('aria-label', 'Luk besked');
  close.textContent = '\u00d7';
  close.addEventListener('click', dismiss);
  toast.append(close);

  _replaceActionToast?.();
  _replaceActionToast = action ? dismiss : null;
  region.append(toast);

  if (durationMs > 0) {
    const start = () => { clearTimeout(timer); timer = setTimeout(dismiss, durationMs); };
    const stop = () => clearTimeout(timer);
    toast.addEventListener('pointerenter', stop);
    toast.addEventListener('pointerleave', start);
    toast.addEventListener('focusin', stop);
    toast.addEventListener('focusout', start);
    start();
  }
  return { dismiss };
};

// ============================================================================
// ERROR STATE WITH RETRY
// ============================================================================

/**
 * Render a consistent error state with a "Prøv igen" button into a container.
 *
 * Replaces the many dead-end "Fejl: …" messages scattered across modules so a
 * failed fetch always offers a way forward without a full page reload.
 *
 * @param {string|HTMLElement} target - Element or element id to render into
 * @param {object} [opts]
 * @param {string}  [opts.message='Kunne ikke hente data.'] - Error text
 * @param {Function} [opts.onRetry] - Called when the user clicks "Prøv igen"
 * @param {boolean} [opts.asTableRow=false] - Render as a <tr>/<td> (for tbody)
 * @param {number}  [opts.colspan=1] - Column span when asTableRow is true
 */
const showRetryError = (target, opts = {}) => {
  const {
    message = 'Kunne ikke hente data.',
    onRetry,
    asTableRow = false,
    colspan = 1,
  } = opts;

  const el = typeof target === 'string' ? document.getElementById(target) : target;
  if (!el) return;

  const safeMsg = escapeHtml(String(message));
  const btnHtml = onRetry
    ? `<button type="button" class="btn btn-sm btn-outline-danger spark-retry-btn">
         <i class="fas fa-rotate-right me-1" aria-hidden="true"></i>Prøv igen</button>`
    : '';

  if (asTableRow) {
    el.innerHTML =
      `<tr><td colspan="${colspan}" class="text-center">
        <div class="spark-error" role="alert">
          <i class="fas fa-triangle-exclamation spark-error-icon" aria-hidden="true"></i>
          <span class="spark-error-msg">${safeMsg}</span>
          ${btnHtml}
        </div></td></tr>`;
  } else {
    el.innerHTML =
      `<div class="spark-error" role="alert">
        <i class="fas fa-triangle-exclamation spark-error-icon" aria-hidden="true"></i>
        <span class="spark-error-msg">${safeMsg}</span>
        ${btnHtml}
      </div>`;
  }

  if (onRetry) {
    el.querySelector('.spark-retry-btn')?.addEventListener('click', () => onRetry());
  }
};

// ============================================================================
// EMPTY STATE
// ============================================================================

/**
 * Render a consistent empty state (icon + message + optional action) so the
 * "no data" case looks the same across the app and can point the user forward.
 *
 * @param {string|HTMLElement} target - Element or element id to render into
 * @param {object} [opts]
 * @param {string}  [opts.message='Ingen data at vise.'] - Explanation text
 * @param {string}  [opts.icon='fa-inbox']  - Font Awesome icon (without "fas")
 * @param {string}  [opts.actionLabel]      - Optional action button label
 * @param {Function} [opts.onAction]        - Called when the action is clicked
 * @param {boolean} [opts.asTableRow=false] - Render as a <tr>/<td>
 * @param {number}  [opts.colspan=1]        - Column span when asTableRow
 */
const showEmptyState = (target, opts = {}) => {
  const {
    message = 'Ingen data at vise.',
    icon = 'fa-inbox',
    actionLabel,
    onAction,
    asTableRow = false,
    colspan = 1,
  } = opts;

  const el = typeof target === 'string' ? document.getElementById(target) : target;
  if (!el) return;

  const btnHtml = (actionLabel && onAction)
    ? `<button type="button" class="btn btn-sm btn-secondary spark-empty-btn">${escapeHtml(actionLabel)}</button>`
    : '';
  const inner =
    `<div class="spark-empty">
      <i class="fas ${escapeHtml(icon)} spark-empty-icon" aria-hidden="true"></i>
      <span class="spark-empty-msg">${escapeHtml(String(message))}</span>
      ${btnHtml}
    </div>`;

  el.innerHTML = asTableRow
    ? `<tr><td colspan="${colspan}" class="text-center">${inner}</td></tr>`
    : inner;

  if (actionLabel && onAction) {
    el.querySelector('.spark-empty-btn')?.addEventListener('click', () => onAction());
  }
};

// ============================================================================
// CONFIRM DIALOG
// ============================================================================

/**
 * Promise-based confirmation dialog rendered as a styled Bootstrap modal.
 *
 * Replaces the native window.confirm() so destructive actions share one
 * consistent, keyboard-accessible look across the app. Reuses a single
 * reusable modal element (#confirmDialogModal), creating it on first use.
 *
 * @param {object} [opts]
 * @param {string} [opts.title='Bekræft']       - Modal heading
 * @param {string} [opts.message='Er du sikker?'] - Body text
 * @param {string} [opts.confirmLabel='Bekræft'] - Confirm button label
 * @param {string} [opts.cancelLabel='Annuller'] - Cancel button label
 * @param {boolean} [opts.danger=true]           - Style confirm button as destructive
 * @returns {Promise<boolean>} Resolves true if confirmed, false otherwise
 */
const confirmDialog = (opts = {}) => {
  const {
    title = 'Bekræft',
    message = 'Er du sikker?',
    confirmLabel = 'Bekræft',
    cancelLabel = 'Annuller',
    danger = true,
  } = opts;

  return new Promise((resolve) => {
    // Fallback if Bootstrap is unavailable for any reason.
    if (typeof bootstrap === 'undefined' || !bootstrap.Modal) {
      resolve(window.confirm(message));
      return;
    }

    let modalEl = document.getElementById('confirmDialogModal');
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'confirmDialogModal';
      modalEl.className = 'modal fade';
      modalEl.tabIndex = -1;
      modalEl.setAttribute('aria-hidden', 'true');
      modalEl.innerHTML =
        `<div class="modal-dialog modal-sm modal-dialog-centered">
          <div class="modal-content">
            <div class="modal-header py-2">
              <h6 class="modal-title mb-0" data-confirm-title></h6>
              <button type="button" class="btn-close btn-sm" data-bs-dismiss="modal" aria-label="Luk"></button>
            </div>
            <div class="modal-body" data-confirm-message></div>
            <div class="modal-footer py-2">
              <button type="button" class="btn btn-secondary btn-sm" data-confirm-cancel></button>
              <button type="button" class="btn btn-sm" data-confirm-ok></button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(modalEl);
    }

    modalEl.querySelector('[data-confirm-title]').textContent = title;
    modalEl.querySelector('[data-confirm-message]').textContent = message;
    const cancelBtn = modalEl.querySelector('[data-confirm-cancel]');
    const okBtn     = modalEl.querySelector('[data-confirm-ok]');
    cancelBtn.textContent = cancelLabel;
    okBtn.textContent     = confirmLabel;
    okBtn.className        = 'btn btn-sm ' + (danger ? 'btn-danger' : 'btn-primary');

    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    let settled = false;

    const cleanup = (result) => {
      if (settled) return;
      settled = true;
      okBtn.removeEventListener('click', onConfirm);
      modalEl.removeEventListener('hidden.bs.modal', onHidden);
      resolve(result);
    };
    const onConfirm = () => { cleanup(true); modal.hide(); };
    const onHidden  = () => cleanup(false); // covers cancel, backdrop, Esc, close

    okBtn.addEventListener('click', onConfirm);
    modalEl.addEventListener('hidden.bs.modal', onHidden);
    // Move focus to the confirm button once shown for keyboard users.
    modalEl.addEventListener('shown.bs.modal', () => okBtn.focus(), { once: true });
    modal.show();
  });
};

/**
 * A heat table: rows x columns of numbers, each cell tinted by its value (the tint is the --heat custom property, 0 to maxAlpha, over
 * the --heat-color of the table's class). The figure is in every cell, so the colour is never the only way to read it, and the
 * tint is capped so the text keeps 4.5:1 (dev/test_heat_tables.js measures it). `values` is rows x columns, null for no data.
 * @returns {string} HTML: a table with a caption, column headers and a header per row
 */
const heatTable = ({ caption, cols, rows, values, cls, maxAlpha = 0.5, fmt, title }) => {
  const shown = values.reduce((all, row) => all.concat(row), []).filter(v => Number.isFinite(v) && v > 0);
  const hi = shown.length ? Math.max(...shown) : 0;
  const lo = shown.length ? Math.min(...shown) : 0;
  const heat = v => {
    if (!(Number.isFinite(v) && v > 0)) return 0;
    const a = hi === lo ? maxAlpha : 0.08 + (maxAlpha - 0.08) * (v - lo) / (hi - lo);
    return Math.round(a * 1000) / 1000;
  };
  const head = cols.map(c => `<th scope="col">${c}</th>`).join('');
  const body = rows.map((r, i) => `<tr><th scope="row">${r}</th>` + cols.map((c, j) => {
    const v = values[i][j];
    return Number.isFinite(v) ? `<td style="--heat:${heat(v)}" title="${title(r, c, v)}">${fmt(v)}</td>` : `<td class="heat-none" title="${c} ${r}: ingen data">–</td>`;
  }).join('') + '</tr>').join('');
  return `<table class="heat-table ${cls}"><caption>${caption}</caption><thead><tr><td></td>${head}</tr></thead><tbody>${body}</tbody></table>`;
};

// The Useful design system's series colours (--series-1...6, D23) for charts with many series (one line per year), and the marker
// shape that goes with each (a cue that does not depend on colour). The tokens are read from the pinned useful.css; the fallback is
// the same six values (dev/test_datacolors.js checks they are equal), for a page where the stylesheet has not loaded.
const SERIES_FALLBACK = ['#4f1e1e', '#f35e14', '#1b67be', '#c87f6d', '#7c14f3', '#2c2460'];
const SERIES_POINTS = ['circle', 'triangle', 'rect', 'rectRot', 'crossRot', 'star'];
const seriesColors = () => {
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
  return SERIES_FALLBACK.map((fallback, i) => (style && style.getPropertyValue('--series-' + (i + 1)).trim()) || fallback);
};

// Export for use in index.php inline scripts
window.appUtils = {
  seriesColors,
  SERIES_POINTS,
  heatTable,
  debounce,
  initializeTooltips,
  formatCurrency,
  num,
  percents,
  formatDate,
  ymd,
  runningMonthIndex,
  monthLineStyle,
  escapeHtml,
  updateChartInstance,
  showFormMessage,
  showToast,
  confirmDialog,
  showRetryError,
  showEmptyState,
  validateForm,
  setLoadingState,
  parseDateRange,
  extractChargeData,
  initializeAppUtilities
};

// Phones: Chart.js' default shape (twice as wide as tall) leaves a 70 px high chart on a 300 px wide card.
document.addEventListener('DOMContentLoaded', () => {
  if (window.Chart && window.innerWidth < 600) Chart.defaults.aspectRatio = 1.2;
});
