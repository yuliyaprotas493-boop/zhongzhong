"""Independent contract oracle: parent-vector forests vs ordered adjacency edits.
No execution of Rust. Exhausts all forests of 4 named nodes and all move anchors.
"""
from itertools import product
from copy import deepcopy
N=4
ids=tuple(range(1,N+1))
def acyclic(p):
    for x in ids:
        seen=set()
        while x:
            if x in seen:return False
            seen.add(x);x=p[x]
    return True
forests=moves=accepted=rejected=0
for parents in product(range(N+1),repeat=N):
    p=dict(zip(ids,parents))
    if not acyclic(p):continue
    forests+=1
    base={x:[i for i in ids if p[i]==x] for x in range(N+1)}
    for i,target,anchor in product(ids,range(N+1),range(N+1)):
        moves+=1
        # Independent reference: replace edge, validate entire resulting graph and anchor.
        proposed=p|{i:target}
        ok=acyclic(proposed) and (anchor==0 or p[anchor]==target) and (anchor!=i or p[i]==target)
        # Algorithm-shaped transactional copy: walk ancestors, then detach/attach.
        adj=deepcopy(base);cur=target;allowed=True
        while cur:
            if cur==i:allowed=False;break
            cur=p[cur]
        if allowed:
            if anchor==i:allowed=p[i]==target
            else:
                adj[p[i]].remove(i)
                if anchor and anchor not in adj[target]:allowed=False
                else:adj[target].insert(adj[target].index(anchor) if anchor else len(adj[target]),i)
        assert allowed==ok,(p,i,target,anchor)
        if allowed:
            accepted+=1
            actual={n:parent for parent,children in adj.items() for n in children}
            assert actual==proposed and sum(map(len,adj.values()))==N
            if anchor and anchor!=i:assert adj[target].index(i)+1==adj[target].index(anchor)
        else:
            rejected+=1
            # discard overlay, base unchanged
            assert base=={x:[n for n in ids if p[n]==x] for x in range(N+1)}
print(f'forests={forests}; move scenarios={moves}; accepted={accepted}; rejected={rejected}; assertions passed')
# Verify the logical journal upper bound for maximum dirty-node fanout on player edit.
# 64 header + 2048 node IDs + 256 fixed views + 1 maximum cell + 16 abort frames.
weight=64+2048*8+256*8+64+8192+16*(64+64)
assert weight<=32*1024
assert 64+64+128*(128+32*4)<=64*1024
print(f'logical player-edit reservation bound={weight} / {32*1024} bytes; topology bound={64+64+128*(128+32*4)} / {64*1024} bytes')
