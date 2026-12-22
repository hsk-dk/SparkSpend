<?php
/**
 * Keeps the front end on its one request layer (includes/api.js) and its one escape function.
 * Static scan of includes/**.js and index.php; the behaviour of Api itself is in dev/test_api.js.
 * Run:  php dev/test_frontend.php
 */
$fails = 0; $n = 0;
function check(string $name, bool $ok, string $info = ''): void {
    global $fails, $n; $n++;
    if ($ok) { echo "  ok   $name\n"; return; }
    $fails++; echo "  FAIL $name $info\n";
}
$root  = dirname(__DIR__);
$files = array_merge(glob("$root/includes/*.js") ?: [], glob("$root/includes/elbil/*.js") ?: []);
$rel   = fn(string $f) => str_replace('\\', '/', substr($f, strlen($root) + 1));
$src   = [];
foreach ($files as $f) $src[$rel($f)] = file_get_contents($f);
$routes = require "$root/includes/routes.php";

/** Strip // and /* *​/ comments, so a comment that mentions fetch( does not count. */
$code = fn(string $s) => preg_replace(['~/\*.*?\*/~s', '~(?<![:\'"])//[^\n]*~'], '', $s);

echo "One request layer\n";
$bad = [];
foreach ($src as $f => $s) {
    if (in_array($f, ['includes/api.js', 'includes/app.js'], true)) continue;   // api.js sends; app.js wraps window.fetch
    if (preg_match('/(?<![\w.])fetch\s*\(/', $code($s))) $bad[] = $f;
}
check('no module calls fetch() itself (use Api.get / Api.post)', $bad === [], implode(', ', $bad));
check('app.js only wraps fetch, it does not send requests', !preg_match('/await\s+fetch\s*\(|(?<![\w.])fetch\s*\(\s*[\'"`]/', $code($src['includes/app.js'])));
check('the old handleFetchResponse is gone', !preg_grep('/handleFetchResponse/', array_map($code, $src)));
$bad = [];
foreach ($src as $f => $s) if (preg_match("~['\"`]api\.php\?~", $code($s)) && $f !== 'includes/api.js') $bad[] = $f;
check('no module builds an api.php URL by hand', $bad === [], implode(', ', $bad));

echo "\nEvery action a module asks for is a real route, with the right verb\n";
$seen = [];
foreach ($src as $f => $s) {
    if (!preg_match_all('/\bApi\.(get|post)\(\s*([\'"])([a-z0-9-]+)\2/', $code($s), $m, PREG_SET_ORDER)) continue;
    foreach ($m as [, $verb, , $action]) $seen[$action][strtoupper($verb)][] = $f;
}
check('found the call sites', count($seen) >= 20, 'only ' . count($seen));
foreach ($seen as $action => $verbs) {
    foreach ($verbs as $verb => $in) {
        $route = $routes[$action] ?? null;
        check("$verb $action", $route !== null && $route['method'] === $verb,
            $route === null ? 'no such route (' . implode(', ', array_unique($in)) . ')' : 'route is ' . $route['method']);
    }
}
$page = file_get_contents("$root/index.php");
foreach (['Elbil', 'Jordvarme', 'Hus'] as $title) {
    check("the $title card is opened by a real button named by its visible title",
        (bool) preg_match('~<div class="dash-title" role="heading" aria-level="3"[^>]*><button type="button" class="dash-open">' . $title . '</button></div>~', $page));
}
check('no dashboard card is itself a button (that hid its figures from a screen reader)', !preg_match('~class="dashboard-card"[^>]*role=~', $page));
$dynamic = [];
foreach ($src as $f => $s) if (preg_match('/\bApi\.(get|post)\(\s*[^\s\'"]/', $code($s))) $dynamic[] = $f;
check('actions are literals (so this test can see them)', $dynamic === [], implode(', ', $dynamic));

echo "\nReads that need the CSRF token on a GET\n";
// A route that checks X-CSRF-Token on a GET (system-log) is not served by the fetch wrapper, which only adds it to
// POST/PUT/PATCH/DELETE: the caller must send it. Dropping it in the move to Api.get made the log panel say "Adgang nægtet".
$sysLog = file_get_contents("$root/routes/get_system_log.php");
check('system-log still checks X-CSRF-Token', str_contains($sysLog, "header('X-CSRF-Token')"));
check('so the sync modal sends it with Api.get', (bool) preg_match("~Api\.get\('system-log'.*?X-CSRF-Token~s", $src['includes/sync-modal.js']));

echo "\nChart.js plugins\n";
// There is no datalabels plugin any more (it was for one doughnut and caused "reading '_listened'" crashes whenever a chart was made
// before it was registered): no chart plugin is loaded or registered, and the share of a doughnut slice is in its legend.
$plugin = [];
foreach ($src as $f => $s) if (preg_match('/ChartDataLabels|datalabels|Chart\.register\s*\(/i', $code($s))) $plugin[] = $f;
check('no file registers or configures a Chart.js plugin of the library kind (the a11y plugin is the app\'s own)', array_values(array_diff($plugin, ['includes/a11y.js'])) === [], implode(', ', $plugin));
check('and the page does not load one', !preg_match('~chartjs-plugin~', file_get_contents("$root/index.php")));

echo "\nJordvarme: a view switch must not re-render the old rows\n";
// Cost and weather answers re-render from lastKwhData; after a switch (ytd -> monthly ...) it still holds the old view's rows,
// which have another shape: "reading 'month'" / "reading 'slice'". The click handler clears it before it fetches.
check('the view switch clears lastKwhData before fetchAndRender()',
    (bool) preg_match('/currentMode\s*=\s*this\.value;.*?lastKwhData\s*=\s*null;.*?fetchAndRender\(\)/s', $src['includes/jordvarme.js']));

echo "\nAccessibility: landmarks, names, text alternatives\n";
$index = file_get_contents("$root/index.php");
$css   = file_get_contents("$root/includes/style.css");
check('a skip link is the first thing after <body> and points at <main>', (bool) preg_match('~<body>\s*<a class="skip-link" href="#main">~', $index));
check('there is one <main id="main"> around all five pages', substr_count($index, '<main id="main"') === 1 && substr_count($index, '</main>') === 1
    && strpos($index, '<main id="main"') < strpos($index, 'id="oversigt-section"') && strpos($index, 'id="aarsrapport-section"') < strpos($index, '</main>'));
foreach (['oversigt', 'elbil', 'jordvarme', 'hus', 'aarsrapport'] as $page) {
    check("the $page page starts with a visually hidden h2 (the h3s of its cards no longer jump from the h1)",
        (bool) preg_match('~<section id="' . $page . '-section" class="tab-section">\s*<h2 class="visually-hidden">~', $index));
}
check('the three menus have names (Hovedmenu, Elbil, Hus)', substr_count($index, '<nav class="header-nav u-indicator" aria-label="Hovedmenu">') === 1
    && substr_count($index, '<nav class="sub-nav u-indicator" aria-label="Elbil">') === 1 && substr_count($index, '<nav class="sub-nav u-indicator" aria-label="Hus">') === 1);
check('the overview cards are headings (level 3)', substr_count($index, 'class="dash-title" role="heading" aria-level="3"') === 3);
// A u-segmented choice (useful-design): a fieldset of real radio buttons, named by a hidden legend, one name per group
check('every view choice (.hp-mode-nav) is a fieldset of radio buttons named by a legend',
    preg_match_all('~<fieldset class="hp-mode-nav u-segmented u-indicator[^"]*"[^>]*>\s*<legend class="u-visually-hidden">[^<]+</legend>((?:\s*<label class="u-segmented__option"><input type="radio" name="(\w+)"[^>]*>[^<]+</label>)+)\s*</fieldset>~', $index, $groups) === 6
    && count(array_unique($groups[2])) === 6 && substr_count($index, 'class="hp-mode-nav') === 6, json_encode($groups[2] ?? []));
check('the year chip bars are named groups', substr_count($index, 'role="group" aria-label="Vælg år" class="year-chip-bar') === 3);
check('a11y.js is loaded after api.js and before the first module, so its chart plugin exists before any chart',
    strpos($index, 'includes/a11y.js') !== false && strpos($index, 'includes/api.js') < strpos($index, 'includes/a11y.js') && strpos($index, 'includes/a11y.js') < strpos($index, 'includes/nav.js'));
check('the skip link is hidden until it is focused, and <main> shows no outline when the skip link moves focus there',
    str_contains($css, '.skip-link:focus { top: 12px;') && str_contains($css, 'main:focus { outline: none; }'));
check('the chart plugin is registered once, in a11y.js', substr_count($src['includes/a11y.js'], "Chart.register({ id: 'a11yLabel'") === 1
    && !array_filter($src, fn($s, $f) => $f !== 'includes/a11y.js' && str_contains($s, "id: 'a11yLabel'"), ARRAY_FILTER_USE_BOTH));

echo "\nOne escape function\n";
$bad = [];
foreach ($src as $f => $s) {
    if ($f === 'includes/app.js') continue;
    if (preg_match('~replace\(\s*/&/g~', $code($s))) $bad[] = $f;
}
check('no module has its own HTML escaping', $bad === [], implode(', ', $bad));
check('app.js escapeHtml accepts null/undefined/numbers', str_contains($src['includes/app.js'], 'String(text ?? \'\')'));
check('Elbil.esc is appUtils.escapeHtml', str_contains($src['includes/elbil/core.js'], 'const esc = appUtils.escapeHtml;'));

echo "\nLoading\n";
$index = file_get_contents("$root/index.php");
$pos = fn(string $f) => strpos($index, "includes/$f') ?>");
check('index.php loads api.js', $pos('api.js') !== false);
check('api.js loads after app.js and before the first module', $pos('app.js') < $pos('api.js') && $pos('api.js') < $pos('nav.js'));
check('every includes/*.js is loaded by index.php', (function () use ($src, $index) {
    foreach (array_keys($src) as $f) if (!str_contains($index, "asset('$f')")) { echo "       not loaded: $f\n"; return false; }
    return true;
})());

echo "\n$n checks, $fails failed\n";
exit($fails === 0 ? 0 : 1);
