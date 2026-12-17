"""Independent reference semantics and fixture UTF-8 checks, NOT Rust execution."""
from itertools import permutations
from pathlib import Path
import codecs,json
cases=0
for dependent in (False,True):
    for order in permutations(('beginA','appendA','finishA','beginB','appendB','finishB','edit','cancelA')):
        p={v:i for i,v in enumerate(order)}
        if not(p['beginA']<p['appendA']<p['finishA'] and p['beginB']<p['appendB']<p['finishB']):continue
        active=set(); provisional=set(); committed=set(); cancelled=set(); revocations=[]
        for op in order:
            key=op[-1]
            if op.startswith('begin'):active.add(key)
            elif op.startswith('append') and key in active:provisional.add(key)
            elif op.startswith('finish') and key in active:
                assert key in provisional
                active.remove(key);provisional.remove(key);committed.add(key)
            elif op=='cancelA' or (op=='edit' and dependent):
                if 'A' in active:
                    active.remove('A');provisional.discard('A');cancelled.add('A');revocations.append(op)
            assert not (provisional & cancelled or committed & cancelled)
        expected=not(p['beginA']<p['cancelA']<p['finishA'] or (dependent and p['beginA']<p['edit']<p['finishA']))
        assert ('A' in committed)==expected and 'B' in committed
        assert len(revocations)==int(not expected)
        cases+=1
print(f'Session reference: {cases} interleavings, all assertions passed (Python).')
count=0
for path in sorted((Path(__file__).parent.parent/'tests/fixtures').glob('*.json')):
    b=path.read_bytes(); expected=b.decode('utf-8');json.loads(expected)
    for i in range(len(b)+1):
        d=codecs.getincrementaldecoder('utf-8')('strict')
        assert d.decode(b[:i])+d.decode(b[i:],final=True)==expected
        count+=1
    d=codecs.getincrementaldecoder('utf-8')('strict')
    assert ''.join(d.decode(bytes([v])) for v in b)+d.decode(b'',final=True)==expected
    count+=1
print(f'UTF-8 reference: {count} fixture chunkings, all passed (Python stdlib).')
