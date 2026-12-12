<?php
/**
 * The electricity price picture for a small e-ink display (routes/display_prices.php).
 *
 * Pure functions on the hourly all-in prices ElspotPrices::compute() returns (kr/kWh per hour), so the logic is
 * unit-tested without a database or a network: php dev/test_display_prices.php.
 *
 * What the display needs, at a glance from a few metres:
 *  - the cheapest run of consecutive hours (default 3) in the next 24 hours: "use power 14-17",
 *  - which hours are expensive (default the 8 dearest, relative to the day, not a fixed kr limit),
 *  - the price now.
 */
final class DisplayPrices
{
    public const HORIZON_HOURS = 24;

    /**
     * @param list<array{date: string, hour: int, kr_kwh: float}> $hourly all-in prices, any order
     * @param \DateTimeImmutable $now           the current time (its zone decides "this hour")
     * @param int $windowHours                  length of the cheapest window
     * @param int $expensiveHours               how many of the dearest hours to flag (capped at a third of the hours shown)
     * @return array<string, mixed>
     */
    public static function build(array $hourly, \DateTimeImmutable $now, int $windowHours = 3, int $expensiveHours = 8): array
    {
        $tz = $now->getTimezone();
        $today = $now->format('Y-m-d');
        $currentKey = $today . ' ' . $now->format('H');

        $rows = [];
        foreach ($hourly as $r) {
            $key = $r['date'] . ' ' . sprintf('%02d', (int) $r['hour']);
            if ($key < $currentKey) continue;   // zero-padded 'Y-m-d HH' sorts as time
            $rows[$key] = [
                'date'   => (string) $r['date'],
                'hour'   => (int) $r['hour'],
                'kr_kwh' => (float) $r['kr_kwh'],
                'ts'     => (new \DateTimeImmutable($r['date'] . ' ' . sprintf('%02d', (int) $r['hour']) . ':00:00', $tz))->getTimestamp(),
            ];
        }
        ksort($rows);
        $rows = array_slice(array_values($rows), 0, self::HORIZON_HOURS);
        $n = count($rows);

        // The dearest hours (relative to the day). Ties: the earlier hour is flagged first.
        $flag = min(max(0, $expensiveHours), intdiv($n, 3));
        $expensive = [];
        if ($flag > 0) {
            $order = array_keys($rows);
            usort($order, fn($a, $b) => [$rows[$b]['kr_kwh'], $a] <=> [$rows[$a]['kr_kwh'], $b]);
            foreach (array_slice($order, 0, $flag) as $i) $expensive[$i] = true;
        }

        $window = self::cheapestWindow($rows, max(1, $windowHours));
        $hours = [];
        foreach ($rows as $i => $r) {
            $inWindow = $window !== null && $i >= $window['index'] && $i < $window['index'] + $window['hours'];
            $hours[] = [
                'date'      => $r['date'],
                'hour'      => $r['hour'],
                'kr_kwh'    => round($r['kr_kwh'], 2),
                'expensive' => isset($expensive[$i]),
                'cheapest'  => $inWindow,
            ];
        }

        $prices = array_column($rows, 'kr_kwh');
        $nowRow = ($n > 0 && $rows[0]['date'] === $today && $rows[0]['hour'] === (int) $now->format('G')) ? $rows[0] : null;

        return [
            'now' => $nowRow === null ? null : [
                'date' => $nowRow['date'], 'hour' => $nowRow['hour'], 'kr_kwh' => round($nowRow['kr_kwh'], 2),
                'expensive' => isset($expensive[0]),
            ],
            'cheapest_window' => $window === null ? null : [
                'from_date' => $rows[$window['index']]['date'],
                'from_hour' => $rows[$window['index']]['hour'],
                // The hour the window ends (exclusive), 0-24: "14-17" for hours 14, 15 and 16.
                'to_hour'   => ($rows[$window['index'] + $window['hours'] - 1]['hour'] + 1) % 24 === 0 ? 24 : $rows[$window['index'] + $window['hours'] - 1]['hour'] + 1,
                'hours'     => $window['hours'],
                'avg_kr_kwh' => round($window['avg'], 2),
            ],
            'hours' => $hours,
            'summary' => $n === 0 ? null : [
                'min_kr_kwh' => round(min($prices), 2),
                'max_kr_kwh' => round(max($prices), 2),
                'avg_kr_kwh' => round(array_sum($prices) / $n, 2),
                'hours'      => $n,
                'has_tomorrow' => count(array_filter($rows, fn($r) => $r['date'] > $today)) > 0,
            ],
        ];
    }

    /**
     * The run of $length consecutive hours (one hour after the other in real time, so a daylight-saving jump is fine)
     * with the lowest average. Ties: the earliest. Null when no such run exists.
     *
     * @param list<array{date: string, hour: int, kr_kwh: float, ts: int}> $rows ordered by time
     * @return array{index: int, hours: int, avg: float}|null
     */
    public static function cheapestWindow(array $rows, int $length): ?array
    {
        $best = null;
        for ($i = 0; $i + $length <= count($rows); $i++) {
            $sum = 0.0;
            $ok = true;
            for ($j = 0; $j < $length; $j++) {
                if ($j > 0 && $rows[$i + $j]['ts'] - $rows[$i + $j - 1]['ts'] !== 3600) { $ok = false; break; }
                $sum += $rows[$i + $j]['kr_kwh'];
            }
            if (!$ok) continue;
            $avg = $sum / $length;
            if ($best === null || $avg < $best['avg'] - 1e-9) $best = ['index' => $i, 'hours' => $length, 'avg' => $avg];
        }
        return $best;
    }
}
