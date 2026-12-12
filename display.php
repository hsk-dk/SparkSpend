<?php
/**
 * Price picture for an e-ink display - standalone file so it can be excluded from the Authentik proxy (the display
 * calls it directly, with "Authorization: Bearer <DISPLAY_KEY>"). The handler lives in routes/display_prices.php.
 */
require __DIR__ . '/includes/configuration.php';
require __DIR__ . '/includes/DatabaseManager.php';
require __DIR__ . '/includes/Router.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

Router::run('routes/display_prices.php', 'display');
