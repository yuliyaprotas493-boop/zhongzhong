"""Independent contract oracle, NOT execution of the Rust implementation."""
from itertools import permutations
cases=0
for reads_player in (False, True):
    # A: generation reads player optionally, writes model field A; B: independent model field B.
    for order in permutations(('beginA','stageA','commitA','beginB','stageB','commitB','edit','cancelA')):
        pos={v:i for i,v in enumerate(order)}
        if not (pos['beginA']<pos['stageA']<pos['commitA'] and pos['beginB']<pos['stageB']<pos['commitB']): continue
        cells=[0,0,0]; versions=[0,0,0]; branches={}; accepted=[]
        for op in order:
            if op.startswith('begin'):
                key=op[-1]; target=1 if key=='A' else 2
                deps=[target]+([0] if key=='A' and reads_player else [])
                branches[key]=({i:versions[i] for i in deps},None,target)
            elif op.startswith('stage'):
                key=op[-1]
                if key in branches:
                    rv,_,t=branches[key];branches[key]=(rv,10+t,t)
            elif op.startswith('commit'):
                key=op[-1]; b=branches.pop(key,None)
                if b is not None:
                    rv,val,t=b
                    if all(versions[i]==v for i,v in rv.items()) and val is not None:
                        cells[t]=val;versions[t]+=1;accepted.append(key)
            elif op=='edit':cells[0]=7;versions[0]+=1
            elif op=='cancelA':branches.pop('A',None)
        cancelled=pos['beginA']<pos['cancelA']<pos['commitA']
        stale=reads_player and pos['beginA']<pos['edit']<pos['commitA']
        expected_a=not cancelled and not stale
        assert ('A' in accepted)==expected_a,order
        assert 'B' in accepted and cells[2]==12,order
        assert cells[0]==7 and cells[1]==(11 if expected_a else 0),order
        cases+=1
print(f'Independent contract oracle: {cases} valid interleavings checked, all assertions passed.')
