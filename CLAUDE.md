# SparkSpend

- Reply to Henrik in Danish. Code, comments and `CHANGELOG.md` are in English; the UI and `README.md` are Danish.
- Read `README.md` (architecture, API and route patterns, tests) and `BACKLOG.md` before changing behaviour. Add an entry to `CHANGELOG.md` under `[Unreleased]` for every change.
- Check everything with `php dev/run_tests.php` (Node is needed for the JS tests), and `bash dev/ci-local.sh` before pushing (PHP syntax, tests and PHPStan in the same container as CI; needs Docker).

## Design (hsk-dk/useful-design)

- Use only Useful design tokens (`var(--color-text)` and so on) and `u-` classes from `includes/useful.css`. No standalone colours, shadows, radii or spacing where a token exists. SparkSpend's own rules go in `includes/style.css`, which loads after `useful.css` and must never redefine a token (`dev/test_useful_css.js` fails if it does). Bootstrap variables stay fixed beside the tokens.
- If a token or class is missing, open a pull request in `hsk-dk/useful-design` first, get it into a tagged release, and only then use it here.
- `includes/useful.css` is a pinned copy of `dist/useful.css` from a tagged release of useful-design. Never edit it by hand, and never copy it from `main`, a branch or "latest". The pin is the version in its first line plus `VERSION` and `SHA256` in `dev/test_useful_css.js`.
- To upgrade: read `CHANGELOG.md` in useful-design for every version between the current pin and the new tag; copy `dist/useful.css` from that tag into `includes/useful.css` (LF line endings); update `VERSION`, `SHA256` and the tag and commit in the header comment of `dev/test_useful_css.js`, and the version in the comment in `index.php`; add a `CHANGELOG.md` entry; then run `php dev/run_tests.php` and `bash dev/ci-local.sh`.

## Git

- Do not push to `main`; work on a branch and open one pull request. Never merge without Henrik's ok. Do not create tags or releases yourself.
