#!/usr/bin/env python3
"""Version CSS/JS references in a staging directory; never edit repository source."""
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

if len(sys.argv) != 2:
    raise SystemExit('Usage: version-assets.py STAGING_DIRECTORY')
ROOT = Path(sys.argv[1]).resolve()
SOURCE = Path(__file__).resolve().parent.parent / 'src'
if ROOT == SOURCE.resolve() or SOURCE.resolve() in ROOT.parents or ROOT in SOURCE.resolve().parents:
    raise SystemExit('Use a staging directory outside the source tree')
if not (ROOT / 'html/index.html').is_file():
    raise SystemExit('Missing extension html/index.html')

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]

def stamp(url, owner):
    parts = urlsplit(url)
    if parts.scheme or parts.netloc or not parts.path or parts.path.startswith('/'):
        return url
    target = (owner.parent / parts.path).resolve()
    if ROOT not in target.parents:
        return url
    if target.suffix.lower() not in {'.js', '.css'}:
        return url
    if not target.is_file():
        raise SystemExit(f'Missing asset: {owner}: {url}')
    params = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k != 'v']
    params.append(('v', digest(target)))
    return urlunsplit(('', '', parts.path, urlencode(params), parts.fragment))

def rewrite(path, pattern):
    original = path.read_text(encoding='utf-8')
    updated = re.sub(pattern, lambda m: m[1] + stamp(m[2], path) + m[3], original)
    if updated != original:
        path.write_text(updated, encoding='utf-8')

# The CSS editor resolves its fetch URL relative to the options page.
for script, page in [('js/customize.js', 'html/options.html')]:
    path = ROOT / script
    source = path.read_text(encoding='utf-8')
    pattern = r"(['\"])((?:\.\./|\./)css/index\.css(?:\?[^'\"]*)?)(['\"])"
    updated = re.sub(pattern, lambda m: m[1] + stamp(m[2], ROOT / page) + m[3], source)
    if updated != source:
        path.write_text(updated, encoding='utf-8')

for path in sorted(ROOT.rglob('*.html')):
    rewrite(path, r'''(\b(?:src|href)\s*=\s*["'])([^"']+)(["'])''')

# Fingerprint the extension package, including the manifest and preset.
files = sorted(p for p in ROOT.rglob('*') if p.is_file() and not any(part.startswith('.') for part in p.relative_to(ROOT).parts) and p.name not in {'build.json', 'AstralNewTab.website.json', 'setup-hooks.sh'})
assets = {p.relative_to(ROOT).as_posix(): digest(p) for p in files}
build = hashlib.sha256(json.dumps(assets, sort_keys=True).encode()).hexdigest()[:16]
(ROOT / 'build.json').write_text(json.dumps({'build': build, 'files': assets}, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
print(f'Astral build {build}')
