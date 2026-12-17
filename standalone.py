"""Inline Vite's single JS and CSS bundles into a portable HTML file."""
import re
from pathlib import Path
root = Path('single')
html = (root/'index.html').read_text(encoding='utf8')
# A one-chunk build may put component rules before the reset. Declare the
# web entry's layer order before either, or the reset wins over button text.
layers = re.search(r'^\s*(@layer\s+[\w, \t-]+;)', Path('src/entry.css').read_text(encoding='utf8'), re.M)
if not layers:
    raise ValueError('Missing CSS layer order in src/entry.css')
def embed(match):
    asset = (root / match.group(1)).read_text(encoding='utf8')
    if match.group(1).endswith('.css'):
        return '<style>'+layers.group(1)+asset+'</style>'
    return '<script type="module">'+re.sub('</script', r'<\\/script', asset, flags=re.I)+'</script>'
html = re.sub(r'<script type="module" crossorigin src="([^"]+)"></script>',embed,html)
html = re.sub(r'<link rel="stylesheet" crossorigin href="([^"]+)">',embed,html)
assert 'src="./assets/' not in html and 'href="./assets/' not in html
Path('Zhongzhong.html').write_text(html,encoding='utf8')
