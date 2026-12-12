<?php
if (!defined('SPARKSPEND_BOOTED')) { http_response_code(404); exit; }
/**
 * Price picture for an e-ink display: the cheapest window and the dear hours in the next 24 hours.
 *
 * 200 {"now":..., "cheapest_window":..., "hours":[...], "summary":...}
 * 401 / 503  wrong / no key (DISPLAY_KEY, fails closed)
 * 503        ELSPOT_GLN not set, or the price components are incomplete (a tariff lookup was rate-limited):
 *            the display keeps its last picture instead of showing wrong prices
 *
 * Query: tariff=low|high (default low, the reduced elvarme rate), window=1..12 hours (default 3),
 * expensive=0..12 hours to flag (default 8). The calculation is DisplayPrices::build().
 */
require_once __DIR__ . '/../includes/ApiAuth.php';
require_once __DIR__ . '/../includes/ElspotPrices.php';

return static function (Request $request): Response {
    ApiAuth::requireBearer(Config::displayKey(), 'DISPLAY_KEY', $request);
    if (!in_array($request->method, ['GET', 'HEAD'], true)) {
        Http::fail('Method not allowed', 405);
    }

    $tariff = $request->param('tariff', 'low');
    if (!in_array($tariff, ['low', 'high'], true)) Http::fail('tariff skal være low eller high.');
    $window = Http::int($request->query, 'window', 3);
    $expensive = Http::int($request->query, 'expensive', 8);
    if ($window < 1 || $window > 12) Http::fail('window skal være 1-12 timer.');
    if ($expensive < 0 || $expensive > 12) Http::fail('expensive skal være 0-12 timer.');

    $area = Config::elspotArea();
    $gln = Config::elspotGln();
    if ($gln === '') Http::fail('ELSPOT_GLN er ikke sat.', 503);

    $now = new DateTimeImmutable('now');
    $result = ElspotPrices::compute($now->format('Y-m-d'), $now->modify('+1 day')->format('Y-m-d'), $area, $gln, $tariff);
    if (!$result['complete']) {
        Http::fail('Priserne er ikke komplette lige nu (en tarifopslag er ikke svaret). Prøv igen om lidt.', 503);
    }

    $picture = DisplayPrices::build($result['hourly'], $now, $window, $expensive);
    if ($picture['summary'] === null) {
        Http::fail('Ingen priser for de næste timer endnu.', 503);
    }

    return Response::json([
        'generated' => $now->format(DATE_ATOM),
        'area'      => $area,
        'tariff'    => $tariff,
        'unit'      => 'kr/kWh',
    ] + $picture);
};
