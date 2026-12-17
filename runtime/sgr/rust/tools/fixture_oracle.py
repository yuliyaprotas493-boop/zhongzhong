"""Independent static oracle for complete fixture shape. Does NOT execute Rust."""
import collections, json, pathlib
LEAF={'Text','Title','Caption','Label','Quote','Emphasis'}
LAYOUT={'Container','Row','Column','Grid','Stack','Flow'}
def inspect(d):
    counts=collections.Counter(); total=0
    def walk(n,ok=True):
        nonlocal total
        total+=1
        ok=ok and set(n)<= {'type','props','id','children'}
        k=n.get('type'); t=n.get('props',{}).get('text')
        if ok and k in LEAF and isinstance(t,str) and t and 'children' not in n: counts[k]+=1
        for ch in n.get('children',[]):walk(ch,ok and k in LAYOUT)
    assert d['schema']=='wanshi-composition' and d['version']==1
    walk(d['root']);return total,dict(counts),sum(counts.values())
if __name__=='__main__':
    for p in sorted((pathlib.Path(__file__).resolve().parents[1]/'tests/fixtures').glob('*.json')):
        print(p.name,*inspect(json.loads(p.read_text())))
