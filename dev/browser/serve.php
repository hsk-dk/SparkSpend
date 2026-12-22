<?php
/**
 * The app for the browser tests: synthetic data (dev/seed_dev.php) in a temporary folder, mocked prices, no .env and no
 * production data. Started by playwright.config.ts:  php dev/browser/serve.php 8099
 */
$port = (int) ($argv[1] ?? 8099);
$root = dirname(__DIR__, 2);
$dir  = sys_get_temp_dir() . '/sparkspend-browser-' . getmypid();
mkdir($dir, 0700);
register_shutdown_function(function () use ($dir) {
    foreach (array_merge(glob("$dir/cache/*") ?: [], glob("$dir/*") ?: []) as $f) is_file($f) && unlink($f);
    @rmdir("$dir/cache");
    @rmdir($dir);
});
foreach ([SIGTERM, SIGINT] as $signal) pcntl_signal($signal, fn() => exit(0));
pcntl_async_signals(true);

// The example for local development, with every path moved to the temporary folder.
$env = str_replace('data-dev/', "$dir/", file_get_contents("$root/.env.dev.example"));
file_put_contents("$dir/env", $env);
putenv("SPARKSPEND_ENV_FILE=$dir/env");
putenv("SEED_DIR=$dir");
passthru(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg("$root/dev/seed_dev.php"), $code);
if ($code !== 0) exit($code);

$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', $root], [2 => ['file', "$dir/server.log", 'w']], $pipes);   // one line per request: not in the test output
register_shutdown_function(fn() => proc_terminate($server));
while (proc_get_status($server)['running']) usleep(200_000);
