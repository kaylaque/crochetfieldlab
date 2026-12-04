"""Build steps.json (sub-step pose examples) from a calibration export.

Usage: python3 scripts/build_steps.py docs/calibration/2026-12-01-recordings.json steps.json

Each frame with both hands becomes an 86-number pose: both hands' 21 points
relative to their own wrist and divided by palm length (wrist 0 to middle
knuckle 9), plus the second wrist's offset from the first. Per sub-step we keep
up to MAX_FRAMES evenly spaced examples and a distance limit: the 90th
percentile of how far each example sits from its nearest non-neighbouring
example of the same sub-step, times MARGIN. Live poses within
limit x TOLERANSI count as that sub-step.
"""
import json
import sys

import numpy as np

MAX_FRAMES = 40
MARGIN = 1.25
NEIGHBOUR_GAP = 4      # ignore frames this close in time when measuring spread
MIN_FRAMES = 15        # fewer two-hand frames than this: not enough to check


def pose(hands):
    if len(hands) < 2:
        return None
    parts = []
    for h in hands[:2]:
        p = np.array(h['pts'], dtype=float)[:, :2]
        s = np.linalg.norm(p[9] - p[0]) or 1e-6
        parts.append(((p - p[0]) / s).ravel())
    p1 = np.array(hands[0]['pts'], dtype=float)[:, :2]
    p2 = np.array(hands[1]['pts'], dtype=float)[:, :2]
    s1 = np.linalg.norm(p1[9] - p1[0]) or 1e-6
    parts.append((p2[0] - p1[0]) / s1)
    return np.concatenate(parts)


def step_code(name):
    return (name or '').strip().split(' ')[0]


def main(src, dst):
    data = json.load(open(src))
    by_step = {}
    for rec in data['recordings']:
        name = (rec.get('step') or rec.get('substep') or '').strip()
        if not name:
            continue
        # group by code ("2c"), keep the most descriptive name typed for it
        entry = by_step.setdefault(step_code(name), {'name': name, 'level': rec.get('level'), 'seqs': []})
        if len(name) > len(entry['name']):
            entry['name'] = name
        seq = [v for v in (pose(f['hands']) for f in rec['frames']) if v is not None]
        if seq:
            entry['seqs'].append(np.array(seq))

    steps = []
    for code, entry in by_step.items():
        name = entry['name']
        frames = [f for seq in entry['seqs'] for f in seq]
        if len(frames) < MIN_FRAMES:
            steps.append({'name': name, 'code': step_code(name), 'level': entry['level'], 'skip': True,
                          'reason': f'only {len(frames)} frames with both hands'})
            continue
        # spread: nearest same-step example that is not a time neighbour
        spreads = []
        for seq in entry['seqs']:
            for i in range(len(seq)):
                best = np.inf
                for other in entry['seqs']:
                    for j in range(len(other)):
                        if other is seq and abs(i - j) <= NEIGHBOUR_GAP:
                            continue
                        best = min(best, float(np.linalg.norm(seq[i] - other[j])))
                if np.isfinite(best):
                    spreads.append(best)
        limit = float(np.percentile(spreads, 90)) * MARGIN
        all_frames = np.array(frames)
        idx = np.linspace(0, len(all_frames) - 1, min(MAX_FRAMES, len(all_frames))).round().astype(int)
        steps.append({'name': name, 'code': step_code(name), 'level': entry['level'], 'limit': round(limit, 3),
                      'examples': [[round(float(x), 3) for x in all_frames[k]] for k in idx]})

    steps.sort(key=lambda s: (s['level'] if s['level'] is not None else 99, s['code']))
    json.dump({'built_from': src.split('/')[-1], 'steps': steps}, open(dst, 'w'), separators=(',', ':'))
    for s in steps:
        print(s['level'], s['name'], 'SKIP ' + s['reason'] if s.get('skip') else f"limit={s['limit']} examples={len(s['examples'])}")
    report(by_step, steps)


def report(by_step, steps):
    """Within each level: how often a step's own frames pass its limit, and how
    often frames of the other steps in that level would wrongly pass it."""
    print('\nlevel step  own-pass  others-pass')
    for s in steps:
        if s.get('skip'):
            continue
        ex = np.array(s['examples'])
        def passes(f):
            return float(np.min(np.linalg.norm(ex - f, axis=1))) <= s['limit']
        own = [f for seq in by_step[s['code']]['seqs'] for f in seq]
        others = [f for o in steps if o['level'] == s['level'] and o['code'] != s['code'] and not o.get('skip')
                  for seq in by_step[o['code']]['seqs'] for f in seq]
        own_rate = np.mean([passes(f) for f in own])
        oth_rate = np.mean([passes(f) for f in others]) if others else float('nan')
        print(f"{s['level']}     {s['code']:4}  {own_rate:7.0%}  {oth_rate:9.0%}")


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
