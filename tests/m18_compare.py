"""Unmodified M17 and M18 HTML, same phone-size Chromium fixture and first UI action; never contacts a model.
Usage: python3 tests/m18_compare.py dist Zhongzhong.html /path/to/M17-First-Scene.html
"""
import hashlib
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
from m18_generation import begin, f, snap

CASES = ('life:fault401', 'life:faultCut', 'start:faultRaw', 'life:filtered',
         'life:stop', 'life:429', 'native:cut')
ORIGINAL = 'fead6525a5b189fbc3281925107879d1c3f9ae156ae4952299435b41b4e030fb'

def measure(browser, path, task):
    mode, case = task.split(':')
    f.standalone = path
    c, page, calls, leaks, errors, _, outcomes = begin(browser, mode, case)
    try:
        row = snap(page)
        assert not leaks and not errors, (leaks, errors)
        assert all(x[1] == 32768 for x in calls)
        return {
            'targetPostsBeforeUserRetry': len(calls) - (len(outcomes) - 1),
            'visible': row,
            'errors': len(errors),
            'unexpectedRequests': len(leaks),
        }
    finally:
        c.close()

def main():
    original = Path(sys.argv[3]).resolve()
    assert hashlib.sha256(original.read_bytes()).hexdigest() == ORIGINAL, 'M17 First Scene build required'
    candidate = f.standalone
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=f.browser, args=['--no-sandbox','--disable-background-networking'])
        try:
            for task in CASES:
                old = measure(b, original, task)
                new = measure(b, candidate, task)
                assert new['targetPostsBeforeUserRetry'] == 1, (task, new)
                if task in ('life:stop', 'life:fault401', 'life:429', 'life:filtered'):
                    assert old['targetPostsBeforeUserRetry'] == 2
                    assert new['visible']['draft'] == '推门看看。'
                    assert '船娘唤住我。' not in new['visible']['feed']
                if task in ('life:faultCut', 'start:faultRaw'):
                    assert 'wire-only-do-not-render' in old['visible']['feed']
                    assert 'wire-only-do-not-render' not in new['visible']['feed']
                if task == 'native:cut':
                    assert '山门外传来半句' not in old['visible']['feed']
                    assert new['visible']['feed'].count('山门外传来半句') == 1
                print(json.dumps({'scenario': task, 'offline': True, 'M17': old, 'M18': new}, ensure_ascii=False), flush=True)
        finally:
            b.close()

if __name__ == '__main__':
    main()

