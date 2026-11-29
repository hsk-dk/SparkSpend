/**
 * The app icon and what points at it. One design (night blue, three bars, a solid gold bolt) drawn in four SVGs and rendered to four
 * committed PNGs; the manifest, the page and the service worker point at files that exist, and the browser and splash colours are the
 * header's, not the old marine blue. Solid shapes only: the old favicon was an outline bolt that vanished at 16 px.
 * Run:  node dev/test_app_icon.js
 */
const fs = require('fs');
const path = require('path');
let n = 0, fails = 0;
function check(name, ok, info = '') { n++; if (ok) { console.log('  ok   ' + name); return; } fails++; console.log('  FAIL ' + name + ' ' + info); }
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').split('\r\n').join('\n');
const exists = f => fs.existsSync(path.join(root, f));
const png = f => { const b = fs.readFileSync(path.join(root, f)); return { ok: b.slice(1, 4).toString() === 'PNG', w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };

console.log('the drawings');
const svgs = ['includes/favicon.svg', 'images/logo.svg', 'images/icon-square.svg', 'images/icon-maskable.svg'];
for (const f of svgs) {
    const s = read(f);
    check(`${f}: no "--" inside an XML comment (a browser refuses the whole file)`, !(s.match(/<!--[\s\S]*?-->/g) || []).some(c => c.slice(4, -3).includes('--')));
    check(`${f}: a solid gold bolt, not an outline`, /<path[^>]*fill="#FFD700"/.test(s) && !/fill="none"/.test(s));
}
check('the favicon and the header logo are the same drawing', read('includes/favicon.svg') === read('images/logo.svg'));
check('the apple-touch drawing has no rounded corners (iOS fills transparent corners with black)', !/<rect width="64" height="64" rx=/.test(read('images/icon-square.svg')));
check('the maskable drawing keeps the art inside the safe zone (scaled to 0.8 or less)', /scale\((0\.[0-7]\d*)\)/.test(read('images/icon-maskable.svg')));
check('none of the old colours (cobalt, green) is left', !svgs.some(f => /#0047AB|#4caf50/i.test(read(f))));

console.log('\nthe files');
const sizes = { 'images/icon-192.png': 192, 'images/icon-512.png': 512, 'images/apple-touch-icon.png': 180, 'images/icon-maskable-512.png': 512 };
for (const [f, s] of Object.entries(sizes)) {
    const ok = exists(f) && png(f);
    check(`${f} is a ${s} x ${s} PNG and is in the repository`, !!ok && ok.ok && ok.w === s && ok.h === s);
}

console.log('\nwhat points at them');
const manifest = JSON.parse(read('manifest.json'));
check('every icon in the manifest exists', manifest.icons.every(i => exists(i.src)));
check('"any" and "maskable" are separate icons, never "any maskable"', manifest.icons.every(i => i.purpose === 'any' || i.purpose === 'maskable') && manifest.icons.some(i => i.purpose === 'maskable') && manifest.icons.filter(i => i.purpose === 'any').length >= 2);
const index = read('index.php');
check('apple-touch-icon is the 180 px square one', /rel="apple-touch-icon" href="\/images\/apple-touch-icon\.png"/.test(index));
check('the service worker precaches an icon that exists', (read('sw.js.php').match(/'\/images\/(icon-[\w-]+\.png)'/g) || []).every(m => exists('images/' + m.match(/images\/([\w.-]+)/)[1])));

console.log('\nthe colours');
const useful = read('includes/useful.css');
const start = (useful.match(/--header-gradient:\s*linear-gradient\([^,]+,\s*(#[0-9a-fA-F]{6})/) || [])[1];
check('theme-color is the start of the header gradient, in the page and in the manifest', !!start && new RegExp(`name="theme-color" content="${start}"`, 'i').test(index) && manifest.theme_color.toLowerCase() === start.toLowerCase(), start);
check('the splash is white (the page is light only), not the old marine blue', manifest.background_color.toLowerCase() === '#ffffff');
check('the old marine blue #1a2635 is gone from the manifest and the meta tag', !/1a2635/i.test(read('manifest.json') + index.match(/name="theme-color"[^>]*/)[0]));

console.log(`\n${n} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
