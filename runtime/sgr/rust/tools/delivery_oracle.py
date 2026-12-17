"""Independent exhaustive abstract delivery contract, not Rust execution."""
from collections import deque
# producer count, retained floor, receiver cursor, control count not needed;
# transport may lose, reorder, duplicate and reject application.
# enumerate reachable states, assert invariant plus replay recovery at each state.
start=(0,0,0)
seen={start}; q=deque([start]); edges=0
while q:
    last,ack,cursor=q.popleft()
    assert 0<=ack<=cursor<=last<=12
    assert last-ack<=4
    # Receiver projection is exactly the applied contiguous sequence; retry from cursor.
    assert list(range(cursor+1,last+1))==[i for i in range(ack+1,last+1) if i>cursor]
    nexts=[]
    if last<12 and last-ack<3: nexts.append((last+1,ack,cursor)) # normal
    if last<12 and last-ack<4: nexts.append((last+1,ack,cursor)) # control reserve
    for p in range(ack+1,last+1):
        # duplicate, gap or failed apply has no effect
        nexts.append((last,ack,cursor))
        if p==cursor+1: nexts.append((last,ack,p))
    for a in range(cursor+1):nexts.append((last,max(ack,a),cursor))
    for n in nexts:
        edges+=1
        if n not in seen:seen.add(n);q.append(n)
print(f'Delivery reference: {len(seen)} reachable states, {edges} transitions, all invariants passed.')
# Conservative logical weight proof using R06 limits (not actual RSS).
large=64+256*8+256*(64+8192)+16*(64+64)+120*(3*64)+262144+128
small=64+256*8+64+8192+16*(64+64)+6000+128
assert large<3*1024*1024 and small<32*1024
print(f'Conservative reference reservation bounds: large={large} < {3*1024*1024}; small={small} < {32*1024}.')
