<?php
/**
 * Annual report: per-year totals for EV (internal + external charges), heat pump and house,
 * with the estimated heat pump / whole-house cost per year (CostEstimates::annual).
 * No HTTP and no cache here (see routes/get_annual_summary.php).
 */
final class AnnualSummary
{
    /**
     * @return array{payload: array, complete: bool}  complete=false when the prices behind the
     *         cost estimate were incomplete (rate-limited): such a payload must not be cached
     */
    public static function build(PDO $chargesDb, PDO $powerlogDb): array
    {
        // =========================================================================
        // EV — internal charges: SQL aggregation by year (using stoppedAt date).
        // For annual totals, the midnight-split precision is unnecessary — at most
        // 1-2 charges per year cross the Dec 31 → Jan 1 boundary.
        // =========================================================================
        $intByYear = [];
        $stmt = $chargesDb->query("
            SELECT strftime('%Y', stoppedAt) AS year,
                   COUNT(*)                   AS cnt,
                   COUNT(DISTINCT strftime('%Y-%m', stoppedAt)) AS months,
                   COALESCE(SUM(consumedKwh), 0) AS kwh,
                   COALESCE(SUM(cost), 0)        AS cost
            FROM charges
            WHERE startedAt IS NOT NULL AND stoppedAt IS NOT NULL
            GROUP BY strftime('%Y', stoppedAt)
            ORDER BY year
        ");
        foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $intByYear[$row['year']] = [
                'cnt'  => intval($row['cnt']),
                'months' => intval($row['months']),
                'kwh'  => round(floatval($row['kwh']), 2),
                'cost' => round(floatval($row['cost']), 2),
            ];
        }
        ksort($intByYear);

        // =========================================================================
        // EV — external charges
        // =========================================================================
        $extByYear = [];
        $extRows = ChargeRepository::getExternal($chargesDb);
        foreach ($extRows as $r) {
            $year = substr($r['datetime'], 0, 4);
            if (!isset($extByYear[$year])) {
                $extByYear[$year] = ['cnt' => 0, 'kwh' => 0.0, 'cost' => 0.0];
            }
            $extByYear[$year]['cnt']++;
            $extByYear[$year]['kwh']  += floatval($r['kwh']);
            $extByYear[$year]['cost'] += floatval($r['pris']);
        }

        // =========================================================================
        // Heatpump — LAG-based daily delta, summed by year
        // =========================================================================
        $allDataStart = '2000-01-01';
        $allDataEnd   = date('Y-m-d');

        $hpByYear = PowerlogRepository::lagDeltaByYear($powerlogDb, 'powerlogjord', $allDataStart, $allDataEnd);

        // =========================================================================
        // House — same pattern, wrapped in try/catch (table may not exist yet)
        // =========================================================================
        $husByYear = null;
        try {
            $husByYear = PowerlogRepository::lagDeltaByYear($powerlogDb, 'powerloghus', $allDataStart, $allDataEnd);
        } catch (\Throwable $husEx) {
            $husByYear = null;
            error_log('getAnnualSummary: house query failed — ' . $husEx->getMessage());
        }

        // Where the meters start. The totals per year come from counter differences, so a gap in the
        // readings (the heat pump / house logs have one from Nov 2021 to Oct 2022) still gives the right
        // yearly total; only the year the meters were installed is a partial year.
        $meterStart = null;   // the LATEST first reading of the house / heat pump meters
        foreach (['powerloghus', 'powerlogjord'] as $_tbl) {
            try {
                $_first = $powerlogDb->query("SELECT MIN(logdate) FROM $_tbl")->fetchColumn();
                if ($_first && ($meterStart === null || $_first > $meterStart)) $meterStart = $_first;
            } catch (\Throwable $e) { /* table may not exist yet */ }
        }
        $startYear  = $meterStart ? substr($meterStart, 0, 4) : null;
        $startMonth = $meterStart ? (int) substr($meterStart, 5, 2) : 1;

        // Each meter's own first reading. The "rest" of the house is the house meter minus the heat pump and the EV: it is only that
        // when the heat pump meter covers every day the house meter does. In the year the house meter starts before the heat pump
        // meter, the heat pump's missing months would be counted as "rest" (real data: house from 2021-03-09, heat pump from 2021-10-25).
        $firstReading = [];
        foreach (['powerloghus' => 'hus', 'powerlogjord' => 'hp'] as $_tbl => $_key) {
            try {
                $_f = $powerlogDb->query("SELECT MIN(logdate) FROM $_tbl")->fetchColumn();
                $firstReading[$_key] = $_f ? substr((string) $_f, 0, 10) : null;
            } catch (\Throwable $e) { $firstReading[$_key] = null; }
        }
        $splitOk = function (string $year) use ($firstReading): bool {
            if ($firstReading['hus'] === null || $firstReading['hp'] === null) return false;
            $coverageStart = max($year . '-01-01', $firstReading['hus']);   // the first day of this year the house meter covers
            return $firstReading['hp'] <= $coverageStart;
        };

        // =========================================================================
        // Merge all year keys and assemble response
        // =========================================================================
        $allYears = array_unique(array_merge(
            array_keys($intByYear),
            array_keys($extByYear),
            array_keys($hpByYear),
            $husByYear !== null ? array_keys($husByYear) : []
        ));
        sort($allYears);

        $years = [];
        foreach ($allYears as $year) {
            $int = $intByYear[$year] ?? ['cnt' => 0, 'months' => 0, 'kwh' => 0.0, 'cost' => 0.0];
            $ext = $extByYear[$year] ?? ['cnt' => 0, 'kwh' => 0.0, 'cost' => 0.0];
            $hp  = $hpByYear[$year]  ?? 0.0;

            $years[] = [
                'year'     => $year,
                'split_ok' => $splitOk((string) $year),   // false: the house meter covers days the heat pump meter does not, so "rest" cannot be derived
                'data_months' => ($startYear !== null && (string) $year === $startYear) ? 13 - $startMonth : 12,   // months the meters cover (12 = complete year)
                'ev'       => [
                    'charges' => $int['cnt'] + $ext['cnt'],
                    'kwh'     => round($int['kwh'] + $ext['kwh'], 2),
                    'cost'    => round($int['cost'] + $ext['cost'], 2),
                    // Home charging only: what passes the house meter (used for the "rest" split)
                    'home_kwh' => round($int['kwh'], 2),
                    // ...and what it cost (Monta's price): the EV part of the stacked kr chart
                    'home_cost' => round($int['cost'], 2),
                    // Months of the year that have at least one home charge (a year with fewer is a partial year)
                    'months'   => $int['months'] ?? 0,
                ],
                'heatpump' => ['kwh' => $hp],
                'hus'      => $husByYear !== null
                    ? ['kwh' => $husByYear[$year] ?? 0.0]
                    : null,
            ];
        }

        // Estimated VP / whole-house cost per year (elvarme model, server-side).
        $_costsComplete = true;
        try {
            // The cost is the sum of the months (like Hus > Forbrug monthly and Regning): kWh per month of the meters and of
            // the home charging, split across midnight the same way as there.
            $_evMonth = [];
            $_st = $chargesDb->query("SELECT startedAt, stoppedAt, COALESCE(consumedKwh, 0) AS kwh FROM charges WHERE startedAt IS NOT NULL AND stoppedAt IS NOT NULL");
            foreach ($_st->fetchAll(PDO::FETCH_ASSOC) as $_row) {
                foreach (DateHelper::splitChargeByDays($_row['startedAt'], $_row['stoppedAt'], floatval($_row['kwh']), 0.0) as $_day => $_slice) {
                    $_mon = substr($_day, 0, 7);
                    $_evMonth[$_mon] = ($_evMonth[$_mon] ?? 0.0) + $_slice['kwh'];
                }
            }
            $_monthly = [
                'hp'  => PowerlogRepository::lagDeltaByMonth($powerlogDb, 'powerlogjord', $allDataStart, $allDataEnd),
                'hus' => $husByYear !== null ? PowerlogRepository::lagDeltaByMonth($powerlogDb, 'powerloghus', $allDataStart, $allDataEnd) : [],
                'ev'  => $_evMonth,
            ];
            $_annual = CostEstimates::annual($years, date('Y-m-d'), $_monthly);
            $_costsComplete = $_annual['complete'];
            foreach ($years as &$_y) {
                $_y['cost'] = $_annual['costs'][(string) $_y['year']] ?? null;
            }
            unset($_y);
        } catch (\Throwable $e) {
            error_log('getAnnualSummary cost estimate: ' . $e->getMessage());
            $_costsComplete = false;
        }

        return ['payload' => ['years' => $years, 'meters' => ['hus_from' => $firstReading['hus'], 'hp_from' => $firstReading['hp']]], 'complete' => $_costsComplete];
    }
}
