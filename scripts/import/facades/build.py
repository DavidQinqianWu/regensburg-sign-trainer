"""Real house fronts for the drive of bus 16, from Mapillary photos (CC BY-SA 4.0).

    pip install numpy scipy opencv-python-headless torch efficientnet_lite_pytorch efficientnet_lite0_pytorch_model
    python3 scripts/import/facades/build.py <photo folder> --from 10900 --to 11800       one stretch, in metres from Bad Abbach
    python3 scripts/import/facades/build.py <photo folder>                               everything
    ... --only atlas                                                                    pack again what is there (after changes in by_eye.json)

The photo folder holds houses.json (measured walls and roofs), images.json, drive.json, meta/<id>.json (Mapillary's pose, lens and
outlines) and img/<id>.jpg (2048 px). Results of the steps stay in <photo folder>/facades, so a stopped run goes on where it was.
by_eye.json lists what a look at the finished pictures showed; look again when the pictures change, for example after new training.

Steps: segment.py (what is sky, house, car, tree) -> pose.py (exact camera) -> fronts.py (one picture per wall) -> atlas.py (files for the trainer)."""
import argparse, json, multiprocessing as mp, os, sys, time
for k in ('OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS'): os.environ.setdefault(k, '1')       # every worker process uses one core
import cv2, numpy as np
from street import Street, Cam
import pose, fronts, atlas

def load(f, d): return json.load(open(f)) if os.path.exists(f) else d
def save(f, d): json.dump(d, open(f + '.tmp', 'w')); os.replace(f + '.tmp', f)

def label(a):
    import torch, segment
    torch.set_num_threads(1); segment.apply(*a)

if __name__ == '__main__':
    A = argparse.ArgumentParser(); A.add_argument('folder'); A.add_argument('--from', dest='a', type=float, default=-1); A.add_argument('--to', dest='b', type=float, default=1e9); A.add_argument('--jobs', type=int, default=3)
    A.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../..')); A.add_argument('--only', default=''); A.add_argument('--again', default='', help='steps to repeat: pose, fronts'); A = A.parse_args()
    cv2.setNumThreads(1); S = Street(A.folder); work = f'{A.folder}/facades'; cls = f'{work}/cls'; os.makedirs(f'{work}/walls', exist_ok=True); t0 = time.time(); say = lambda *x: print(f'{time.time() - t0:5.0f} s', *x, flush=True)
    poses, facts = load(f'{work}/pose.json', {}), load(f'{work}/walls.json', {}); do = lambda s: not A.only or s in A.only.split(',')
    # photos in this stretch that stand near a house; of a camera that stands still one photo is enough
    houses = np.array([h['c'] for h in S.houses if h['kind'] != 'wall']); ids, last = [], {}
    for p in sorted(S.photos, key=lambda p: p['t'] + p['id']):
        d, s, _, _ = S.along(*p['p'])
        if p['pano'] or not A.a <= s <= A.b or np.hypot(*(houses - p['p']).T).min() > 50 or not os.path.exists(f'{A.folder}/img/{p["id"]}.jpg'): continue
        if any(np.hypot(p['p'][0] - q[0], p['p'][1] - q[1]) < .8 for q in last.get(p['seq'], [])): continue
        last.setdefault(p['seq'], []).append(p['p']); ids.append(p['id'])
    say(len(ids), 'photos')
    if do('segment'):
        if not os.path.exists(f'{work}/net.pt'): import segment; segment.train(A.folder, f'{work}/net.pt', [p['id'] for p in S.photos])
        with mp.get_context('spawn').Pool(A.jobs) as P: P.map(label, [(A.folder, f'{work}/net.pt', ids[i::A.jobs * 4], cls) for i in range(A.jobs * 4)], 1)
        say('segment done')
    if do('pose'):
        todo = [i for i in ids if i not in poses or 'pose' in A.again]; pose.STREET.append(S)
        if todo:
            with mp.Pool(A.jobs) as P: poses.update(pose.solve(S, todo, cls, P))
            save(f'{work}/pose.json', poses)
        say('pose done', sum('fix' in poses[i] for i in ids if i in poses), 'of', len(ids))
    at = {p['id']: S.along(*p['p'])[1] for p in S.photos if p['id'] in poses}             # walls of this stretch, photos also from a little beyond its ends
    here = lambda k: A.a <= S.houses[S.walls[int(k)]['house']]['s'] < A.b
    def sure(p, miss, share, lean): return 'fix' in p and p['light'] > 74 and p['points'] > 25 and p['miss'] < miss and p['share'] > share and p['lean'] < lean
    near = [i for i in at if A.a - 60 <= at[i] <= A.b + 60]; good = [i for i in near if sure(poses[i], .72, .02, .82)]; rest = [i for i in near if i not in set(good) and sure(poses[i], .8, .01, .9)]
    fronts.STREET.append(S); fronts.POSE.update(poses); fronts.DIRS['cls'] = cls
    if do('fronts'):
        views, n = {}, 0
        for k in [k for k in facts if here(k)]:                                          # forget what an earlier run made here
            del facts[k]
            if os.path.exists(f'{work}/walls/{k}.png'): os.remove(f'{work}/walls/{k}.png')
        for photos in (good, rest):                                                      # walls that the surest cameras do not show get a second try with the others
            with mp.Pool(A.jobs) as P:
                for i, L in P.imap_unordered(fronts.first_look, photos, 4):
                    for w, seen, use, res in L: views.setdefault(w, []).append((i, seen, use, res))
            jobs = sorted(((w, v) for w, v in views.items() if here(w) and (str(w) not in facts or facts[str(w)]['why'] and any(q[0] in photos for q in v))), key=lambda t: S.houses[S.walls[t[0]]['house']]['s'])
            say(len(photos), 'photos fit,', len(jobs), 'walls to make')
            with mp.Pool(A.jobs) as P:
                for w, im, f in P.imap_unordered(fronts.front, jobs, 3):
                    facts[str(w)] = f
                    if im is not None: cv2.imwrite(f'{work}/walls/{w}.png', im); n += 1
        save(f'{work}/walls.json', facts); say(n, 'walls accepted')
    if do('atlas'): say(atlas.write(S, facts, f'{work}/walls', A.out))
