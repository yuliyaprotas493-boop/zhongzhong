"""Independent finite reference checks; not execution of Rust or timing benchmark."""
from itertools import product
cycle=(0,1,0,2,0,1,0)
checks=0
# Every nonempty fixed lane set gets at least one grant per <=7 successful grants;
# pointer persists across arbitrary frame boundaries. Empty lanes skip.
for mask in range(1,8):
    lanes={i for i in range(3) if mask & (1<<i)}
    for start in range(7):
        for frames in product(range(1,4),repeat=4):
            pointer=start; grants=[]
            for frame in frames:
                for _ in range(frame):
                    while True:
                        lane=cycle[pointer];pointer=(pointer+1)%7
                        if lane in lanes:break
                    grants.append(lane)
            for i in range(len(grants)-6):assert set(grants[i:i+7])==lanes
            checks+=1
print(f'Fairness reference: {checks} lane/pointer/frame scenarios passed.')
# Exhaust feedback combinations and verify budget bounds, pressure monotonicity,
# idle no-increase. Iterate reachable states rather than enumerating redundant paths.
reachable={7}; transitions=0
for _ in range(20):
    following=set()
    for b in reachable:
        for elapsed,pending,saturated in product((0,2000,4000,4001),(False,True),(False,True)):
            pressure=pending or elapsed>4000
            n=max(7,b//2) if pressure else min(56,b+max(1,b//8)) if saturated and elapsed<=2000 else b
            assert 7<=n<=56
            if pressure:assert n<=b
            if not saturated:assert n<=b
            following.add(n);transitions+=1
    reachable=following
print(f'Budget reference: {transitions} transitions passed.')
# Ordered delivery with atomic head fallback; test all short weight sequences.
cases=0
for weights in product((1,2,4,8),repeat=4):
    for cursor,soft,hard,cap in product(range(5),(1,2,4),(4,8),(1,2,4)):
        tail=weights[cursor:];out=[];total=0
        for w in tail:
            if len(out)==cap or total+w>soft:break
            total+=w;out.append(w)
        if tail and not out and tail[0]<=hard:out=[tail[0]]
        assert tuple(out)==tail[:len(out)] and len(out)<=cap and sum(out)<=hard
        if tail and tail[0]<=hard:assert out
        if tail and tail[0]>hard:assert not out
        cases+=1
print(f'Ordered batch reference: {cases} cases passed.')
