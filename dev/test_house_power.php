<?php
/**
 * Hus > Forbrug and Årsrapport must tell the same story in kr and kWh:
 *  - the EV in kr is Monta's price (daily and monthly), not the model's estimate, so "Hus total" = VP + rest + Monta;
 *  - the Årsrapport's heat pump / rest / house kr is the sum of the months, equal to the monthly view's sum;
 *  - "År til dato" keeps January 1 (the counter difference from Dec 31), like every other view.
 * Run:  php dev/test_house_power.php
 */
$cache = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'sparkspend_house_test_' . bin2hex(random_bytes(4));
mkdir($cache);
putenv('SPARKSPEND_ENV_FILE=' . __DIR__ . '/does-not-exist.env');
putenv('MOCK_EDS=true');
putenv('ELSPOT_AREA=DK2');
putenv('ELSPOT_GLN=0000000000000');
putenv('CACHE_DIR=' . $cache);
require __DIR__ . '/../includes/env.php';
require __DIR__ . '/../includes/Config.php';
require __DIR__ . '/../includes/autoload.php';
Config::load();
date_default_timezone_set('Europe/Copenhagen');

$fails = 0; $n = 0;
function check(string $name, bool $ok, string $info = ''): void {
    global $fails, $n; $n++;
    if ($ok) { echo "  ok   $name\n"; return; }
    $fails++; echo "  FAIL $name $info\n";
}
function freshDb(string $kind): PDO {
    $db = new PDO('sqlite::memory:'); $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    ob_start(); MigrationRunner::run($db, __DIR__ . "/../migrations/$kind"); ob_end_clean();
    return $db;
}
function close(float $a, float $b, float $eps = 0.05): bool { return abs($a - $b) <= $eps; }

$c = freshDb('charges');
$c->exec("INSERT INTO vehicles (id, vehicleName) VALUES (1, 'Enyaq')");
$i = 0;
foreach ([['2025-03-05', 20, 50], ['2025-07-01', 30, 90]] as [$day, $kwh, $kr]) {
    $c->prepare("INSERT INTO charges (id, vehicleId, startedAt, stoppedAt, consumedKwh, cost, state, pairingSource) VALUES (?, 1, ?, ?, ?, ?, 'completed', 'matched')")
      ->execute([++$i, "{$day}T10:00:00Z", "{$day}T12:00:00Z", $kwh, $kr]);
}

// 1 kWh/day heat pump, 3 kWh/day house, one reading a day, 2024-12-01 .. 2025-12-31
$p = freshDb('powerlog');
$hp = 0; $hus = 0;
for ($d = new DateTimeImmutable('2024-12-01 12:00:00'); $d <= new DateTimeImmutable('2025-12-31 12:00:00'); $d = $d->modify('+1 day')) {
    $hp += 1; $hus += 3;
    $p->prepare("INSERT INTO powerlogjord (logdate, kwh) VALUES (?, ?)")->execute([$d->format('Y-m-d H:i:s'), $hp]);
    $p->prepare("INSERT INTO powerloghus (logdate, kwh) VALUES (?, ?)")->execute([$d->format('Y-m-d H:i:s'), $hus]);
}

echo "Hus > Forbrug: the EV in kr is Monta's\n";
$m = HousePower::monthly($p, $c, '2025')['payload'];
$rows = array_column($m['months'], null, 'month');
check('March carries the 50 kr Monta charged', close($rows['2025-03']['ev_cost'], 50) && close($rows['2025-07']['ev_cost'], 90), json_encode([$rows['2025-03']['ev_cost'] ?? null, $rows['2025-07']['ev_cost'] ?? null]));
check('the cost block has the EV at 140 kr in total (not a spot estimate)', isset($m['cost']['totals']) && close($m['cost']['totals']['ev'], 140), json_encode($m['cost']['totals'] ?? null));
check('Hus total = heat pump + rest + EV', close($m['cost']['totals']['total'], $m['cost']['totals']['vp'] + $m['cost']['totals']['rest'] + $m['cost']['totals']['ev']), json_encode($m['cost']['totals'] ?? null));
$d = HousePower::daily($p, $c, '2025-03')['payload'];
$dayRow = array_column($d['days'], null, 'day')['2025-03-05'];
check('daily: the charge day carries 50 kr, and the cost block sums it', close($dayRow['ev_cost'], 50) && close($d['cost']['totals']['ev'], 50), json_encode([$dayRow['ev_cost'], $d['cost']['totals']['ev'] ?? null]));

echo "\nÅrsrapport = the sum of the months\n";
$a = AnnualSummary::build($c, $p)['payload'];
$y = array_column($a['years'], null, 'year')['2025'];
$cost = $y['cost'];
check('heat pump kr equals the monthly view\'s sum', close($cost['vp'], $m['cost']['totals']['vp']), json_encode([$cost['vp'], $m['cost']['totals']['vp']]));
check('rest kr equals the monthly view\'s sum', close($cost['rest'], $m['cost']['totals']['rest']), json_encode([$cost['rest'], $m['cost']['totals']['rest']]));
check('house kr equals the monthly view\'s Hus total', close($cost['hus'], $m['cost']['totals']['total']), json_encode([$cost['hus'], $m['cost']['totals']['total']]));

echo "\nÅr til dato keeps January 1\n";
$ytd = HousePower::ytd($p)['payload']['data'];
$byDay = array_column($ytd, 'kwh', 'day');
check('2025-01-01 is 3 kWh (counter difference from Dec 31), not 0', isset($byDay['2025-01-01']) && close((float) $byDay['2025-01-01'], 3.0), json_encode($byDay['2025-01-01'] ?? null));
$sum2025 = array_sum(array_map(fn($r) => (float) $r['kwh'], array_filter($ytd, fn($r) => $r['year'] === '2025')));
$daysSoFar = (int) date('z') + 1;
check('2025 to date = 3 kWh per day to today', close($sum2025, 3.0 * $daysSoFar, 0.1), "$sum2025 vs " . 3.0 * $daysSoFar);
check('the first reading ever (2024-12-01) is still 0: nothing before it', close((float) ($byDay['2024-12-01'] ?? -1), 0.0));

foreach (glob($cache . DIRECTORY_SEPARATOR . '*') ?: [] as $f) @unlink($f);
@rmdir($cache);
echo "\n$n checks, $fails failed\n";
exit($fails === 0 ? 0 : 1);
