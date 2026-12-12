<?php
/**
 * Unit tests for includes/DisplayPrices.php (no database, no network): the price picture for the e-ink display.
 * Run:  php dev/test_display_prices.php
 */
require __DIR__ . '/../includes/DisplayPrices.php';

$fails = 0; $n = 0;
function check(string $name, $actual, $expected): void {
    global $fails, $n; $n++;
    if ($actual === $expected) { echo "  ok   $name\n"; return; }
    $fails++; echo "  FAIL $name\n       expected " . json_encode($expected) . "\n       got      " . json_encode($actual) . "\n";
}
/** hourly rows for a date range: $prices[hour] for each hour, optionally from hour $from */
function day(string $date, array $prices, int $from = 0): array {
    $o = [];
    foreach ($prices as $i => $p) $o[] = ['date' => $date, 'hour' => $from + $i, 'kr_kwh' => $p];
    return $o;
}
$tz = new DateTimeZone('Europe/Copenhagen');
$at = fn(string $t) => new DateTimeImmutable($t, $tz);

echo "the picture\n";
// 24 hours of 2.00, with 14-16 at 1.00 (the cheapest 3 in a row) and 17-19 at 3.00 (the dearest)
$today = array_fill(0, 24, 2.0);
foreach ([14, 15, 16] as $h) $today[$h] = 1.0;
foreach ([17, 18, 19] as $h) $today[$h] = 3.0;
$p = DisplayPrices::build(day('2026-12-12', $today), $at('2026-12-12 00:30:00'), 3, 3);
check('the cheapest window is the three cheap hours in a row', [$p['cheapest_window']['from_hour'], $p['cheapest_window']['to_hour'], $p['cheapest_window']['hours']], [14, 17, 3]);
check('...with its average', $p['cheapest_window']['avg_kr_kwh'], 1.0);
check('the dear hours are flagged', array_column(array_filter($p['hours'], fn($h) => $h['expensive']), 'hour'), [17, 18, 19]);
check('the hours in the cheapest window are marked', array_column(array_filter($p['hours'], fn($h) => $h['cheapest']), 'hour'), [14, 15, 16]);
check('now is hour 0', [$p['now']['hour'], $p['now']['kr_kwh']], [0, 2.0]);
check('24 hours are shown', count($p['hours']), 24);
check('the summary has min, max and the number of hours', [$p['summary']['min_kr_kwh'], $p['summary']['max_kr_kwh'], $p['summary']['hours']], [1.0, 3.0, 24]);
check('no tomorrow yet', $p['summary']['has_tomorrow'], false);

echo "the horizon starts at the current hour\n";
$p = DisplayPrices::build(array_merge(day('2026-12-12', $today), day('2026-12-13', array_fill(0, 24, 2.5))), $at('2026-12-12 15:10:00'), 3, 3);
check('the first hour shown is the current one', [$p['hours'][0]['date'], $p['hours'][0]['hour']], ['2026-12-12', 15]);
check('hours already past are not shown, and the list is 24 long', count($p['hours']), 24);
check('the list runs into tomorrow', [end($p['hours'])['date'], end($p['hours'])['hour']], ['2026-12-13', 14]);
check('tomorrow is flagged as present', $p['summary']['has_tomorrow'], true);
check('now is hour 15 (1.00)', [$p['now']['hour'], $p['now']['kr_kwh']], [15, 1.0]);
check('a window that has already begun still counts only the hours ahead: 15-16 are cheap but 3 in a row needs 15,16 and 17 (avg 1.67), tomorrow is 2.5, so the best starts at 15',
    [$p['cheapest_window']['from_date'], $p['cheapest_window']['from_hour']], ['2026-12-12', 15]);
check('the window can end at midnight: to_hour is 24, not 0', DisplayPrices::build(day('2026-12-12', [5, 5, 1, 1, 1], 19), $at('2026-12-12 19:00:00'), 3, 0)['cheapest_window']['to_hour'], 24);

echo "tomorrow is not published yet\n";
$p = DisplayPrices::build(day('2026-12-12', array_fill(0, 24, 2.0)), $at('2026-12-12 20:00:00'), 3, 8);
check('only the hours that exist are shown (20-23)', count($p['hours']), 4);
check('the number of dear hours is at most a third of the hours shown', count(array_filter($p['hours'], fn($h) => $h['expensive'])), 1);
$p = DisplayPrices::build(day('2026-12-12', [1.0, 2.0], 22), $at('2026-12-12 22:00:00'), 3, 8);
check('fewer hours than the window: no window, but the picture is still there', [$p['cheapest_window'], count($p['hours'])], [null, 2]);
$p = DisplayPrices::build([], $at('2026-12-12 12:00:00'), 3, 8);
check('no prices at all: no summary (the route answers 503)', [$p['summary'], $p['now'], $p['cheapest_window'], $p['hours']], [null, null, null, []]);
$p = DisplayPrices::build(day('2026-12-13', [1.0, 2.0]), $at('2026-12-12 12:00:00'), 1, 0);
check('prices that start later than now: now is null', $p['now'], null);

echo "ties and gaps\n";
$flat = DisplayPrices::build(day('2026-12-12', array_fill(0, 24, 2.0)), $at('2026-12-12 00:00:00'), 3, 0);
check('equal prices: the earliest window wins', $flat['cheapest_window']['from_hour'], 0);
check('0 dear hours flags nothing', count(array_filter($flat['hours'], fn($h) => $h['expensive'])), 0);
$gap = array_merge(day('2026-12-12', [1.0, 1.0], 10), day('2026-12-12', [9.0, 9.0, 9.0], 14));
$g = DisplayPrices::build($gap, $at('2026-12-12 10:00:00'), 3, 0);
check('a window never spans a missing hour (10,11 then 14,15,16: only 14-17 is three in a row)', [$g['cheapest_window']['from_hour'], $g['cheapest_window']['to_hour']], [14, 17]);

echo "daylight saving\n";
// Spring forward 2027-03-28: 02:00 does not exist. Hours 0, 1, 3, 4 are consecutive in real time across the jump.
$spring = array_merge(
    [['date' => '2027-03-28', 'hour' => 0, 'kr_kwh' => 1.0], ['date' => '2027-03-28', 'hour' => 1, 'kr_kwh' => 1.0],
     ['date' => '2027-03-28', 'hour' => 3, 'kr_kwh' => 1.0], ['date' => '2027-03-28', 'hour' => 4, 'kr_kwh' => 5.0]]
);
$s = DisplayPrices::build($spring, $at('2027-03-28 00:00:00'), 3, 0);
check('a window may cross the spring jump (1, 1, 1 at 00, 01 and 03)', [$s['cheapest_window']['from_hour'], $s['cheapest_window']['hours']], [0, 3]);

echo "\n$n checks, $fails failed\n";
exit($fails === 0 ? 0 : 1);
