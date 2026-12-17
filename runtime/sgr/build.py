from pathlib import Path
p=Path(__file__).parent
s=(p/'demo.template.html').read_text()
(p/'demo.html').write_text(s.replace('/* PROJECTION */',(p/'projection.mjs').read_text().replace('export class Projection','class Projection')))
