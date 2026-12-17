from pathlib import Path
p=Path(__file__).parent
s=(p/'history.template.html').read_text()
for tag,file in [('PROJECTION','projection.mjs'),('HISTORY','history.mjs')]:s=s.replace('/* '+tag+' */',(p/file).read_text().replace('export class ','class '))
(p/'history.html').write_text(s)
