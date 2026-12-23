"""Corrects the camera of every photo so that the measured buildings lie on the photographed ones.

What is compared: the roof line against the sky border of the class picture, and house corners, eaves and ridges against straight
lines in the photo. Neighbouring photos of one ride share most of their error, so the coarse search adds up a window of them."""
import math
import numpy as np, cv2
from scipy.stats import qmc
from street import *

W = 1024                                   # width at which lines are compared
FAR = 60.                                  # pixels after which a miss no longer gets worse
BINS = 6                                   # line directions, 30 degrees each
SPREAD = np.array([1.6, 1.6, .7, 1.3, .8, .5])       # expected error: metres, metres, metres, degrees x 3

def lines(gray):
    """The straight lines, and the distance to the next one, one picture per direction."""
    h, w = gray.shape; L = cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD).detect(gray)[0]; out = [np.full((h, w), 255, np.uint8) for _ in range(BINS)]; L = L.reshape(-1, 4) if L is not None else np.zeros((0, 4))
    for x0, y0, x1, y1 in L:
        n = math.hypot(x1 - x0, y1 - y0)
        if n < 22: continue
        t = math.degrees(math.atan2(y1 - y0, x1 - x0)) % 180 / (180 / BINS)
        for b in {int(t) % BINS, int(round(t)) % BINS, int(round(t) - 1) % BINS}: cv2.line(out[b], (int(x0), int(y0)), (int(x1), int(y1)), 0, 1)
    return np.stack([np.minimum(cv2.distanceTransform(o, cv2.DIST_L2, 3), FAR) for o in out]), L

class Fit:
    def __init__(s, street, cam, cls):
        s.street, s.cam = street, cam; im = cv2.imread(f'{street.dir}/img/{cam.id}.jpg'); s.H = round(W * im.shape[0] / im.shape[1])
        im = cv2.resize(im, (W, s.H), interpolation=cv2.INTER_AREA); im = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY); s.line, L = lines(im); cls = cv2.resize(cls, (W, s.H), interpolation=cv2.INTER_NEAREST)
        s.sky = np.uint8(cls == SKY); s.house = np.uint8(cls == BUILDING); near = cv2.dilate(s.house, np.ones((7, 7))) & cv2.dilate(s.sky, np.ones((7, 7)))
        s.roof = np.minimum(cv2.distanceTransform(1 - near, cv2.DIST_L2, 3), FAR) if near.any() else None
        s.bad = np.float32(s.sky); s.share = float(s.house.mean()); s.sharp = float(cv2.Laplacian(im, cv2.CV_32F).var()); s.light = float(im.mean())
        n = np.hypot(L[:, 2] - L[:, 0], L[:, 3] - L[:, 1]); L = L[n > 16]; s.ends = [cam.plane(L[:, :2], W, s.H), cam.plane(L[:, 2:], W, s.H)]; s.weight = np.minimum(n[n > 16], 60)

    def level(s, fix):
        """Straight lines on visible fronts, and the way the wall under each of them runs. Windows and eaves are level and plumb: this gives the turn of the camera, wherever it stands."""
        s.cam.R, s.cam.C = (a[0] for a in s.cam.moved(np.array([fix], float))); iz, who, f, hw, hh = s.street.depth(s.cam, 500, 60); m = (s.ends[0] + s.ends[1]) / 2; j = np.int32(np.clip(m * f + [hw, hh], 0, [2 * hw - 1, 2 * hh - 1])); k = who[j[:, 1], j[:, 0]]
        w = np.array([s.street.polys[q - 1]['wall'] if q else -1 for q in k], int); ok = w >= 0
        if ok.sum() < 8: return None
        run = np.array([(s.street.walls[q]['b'] - s.street.walls[q]['a']) / s.street.walls[q]['L'] for q in w[ok]]); d = s.ends[1][ok] - s.ends[0][ok]
        return m[ok], d / np.linalg.norm(d, axis=1, keepdims=True), np.float32(np.stack([run[:, 0], -run[:, 1], 0 * run[:, 0]], 1)), s.weight[ok]

    def lean(s, X, F, most=4.):
        """Mean angle between those lines and level or plumb, for many corrections; `most` degrees and above count as 1."""
        m, d, run, w = X; R = np.float32(s.cam.moved(F)[0]); lim = math.sin(math.radians(most)); out = []
        for i in range(0, len(F), 1500):
            r = R[i:i + 1500]; e = []
            for D in (np.einsum('kij,nj->kni', r, run), np.broadcast_to(r[:, None, :, 2], (len(r), len(m), 3))):
                p = D[..., :2] - m[None] * D[..., 2:]; e.append(np.abs(p[..., 0] * d[:, 1] - p[..., 1] * d[:, 0]) / np.maximum(np.hypot(p[..., 0], p[..., 1]), .02))
            out.append((np.minimum(np.minimum(*e), lim) / lim * w).sum(1) / w.sum())
        return np.concatenate(out)

    def features(s, fix):
        """Points on visible building edges (absolute), their direction in the photo, their kind (roof line or inner edge); points on visible fronts."""
        s.cam.R, s.cam.C = (a[0] for a in s.cam.moved(np.array([fix], float))); iz, who, f, hw, hh = s.street.depth(s.cam, 700, 75)
        far = cv2.dilate(iz, np.ones((5, 5))); E, D, K, F = [], [], [], []
        for k in np.unique(who):
            if not k: continue
            P = s.street.polys[k - 1]['P']; n = len(P)
            for i in range(n):
                a, b = P[i], P[(i + 1) % n]; L = np.linalg.norm(b - a); flat = abs(a[1] - b[1]) < .05
                if L < 1 or (flat and a[1] < s.street.houses[s.street.polys[k - 1]['house']]['floor'] + 1.2): continue       # not the foot of the wall: cars hide it
                m = max(2, min(40, int(L / .4))); E.append(a + (b - a) * ((np.arange(m) + .5) / m)[:, None]); D.append(np.repeat([(b - a) / L], m, 0))
            if s.street.polys[k - 1]['wall'] >= 0 and (who == k).sum() > 150:
                lo, hi = P.min(0), P.max(0); a, b = np.random.rand(2, 12); F.append(P[0] + (lo + (hi - lo) * np.stack([a, .3 + .6 * b, a], 1) - P[0]) * [0, 1, 0] +
                    (P[np.argmax(np.linalg.norm(P[:, [0, 2]] - P[0][[0, 2]], axis=1))] - P[0]) * np.stack([a, 0 * a, a], 1))
        if not E: return None
        E, D = np.concatenate(E), np.concatenate(D); c = s.cam.view(E); ok = c[:, 2] > 1.5; E, D, c = E[ok], D[ok], c[ok]
        uv = c[:, :2] / c[:, 2:] * f + [hw, hh]; j = np.int32(uv); ok = (j[:, 0] > 3) & (j[:, 0] < 2 * hw - 4) & (j[:, 1] > 9) & (j[:, 1] < 2 * hh - 4); E, D, c, j = E[ok], D[ok], c[ok], j[ok]
        if len(E) < 12: return None
        ok = 1 / c[:, 2] > far[j[:, 1], j[:, 0]] * .985 - .001; E, D, c, j = E[ok], D[ok], c[ok], j[ok]
        if len(E) < 12: return None
        up = iz[np.maximum(j[:, 1] - 8, 0), j[:, 0]] == 0; side = (iz[j[:, 1], np.maximum(j[:, 0] - 4, 0)] == 0) | (iz[j[:, 1], np.minimum(j[:, 0] + 4, 2 * hw - 1)] == 0)
        p, q = s.cam.pixels(c, W, s.H)[0], s.cam.pixels(s.cam.view(E + D * .1), W, s.H)[0]; t = np.degrees(np.arctan2(*(q - p).T[::-1])) % 180
        if len(E) > 40: i = np.random.choice(len(E), min(420, int(len(E) * .8)), False, p=(w := np.minimum(np.linalg.norm(q - p, axis=1), 12)) / w.sum()); E, t, up, side = E[i], t[i], up[i], side[i]
        return E, np.int32(t / (180 / BINS)) % BINS, up | side, np.concatenate(F) if F else np.zeros((0, 3))

    def cost(s, X, F, far=30., chunk=300, most=420):
        """Mean miss (0 = perfect, 1 = nothing fits) for many corrections; `far` pixels count as a full miss."""
        E, bins, edge, inner = X; out = []
        if len(E) > most: E, bins, edge = E[:most], bins[:most], edge[:most]
        for i in range(0, len(F), chunk):
            R, C = s.cam.moved(F[i:i + chunk]); R, C = np.float32(R), np.float32(C)
            def at(P):
                e = np.float32(np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1)); c = e @ R.transpose(0, 2, 1) - (C[:, None] @ R.transpose(0, 2, 1)); uv, ok = s.cam.pixels(c, W, s.H); j = np.int32(np.clip(uv, -9e4, 9e4) + .5)
                ok &= (j[..., 0] >= 0) & (j[..., 0] < W) & (j[..., 1] >= 0) & (j[..., 1] < s.H); return np.where(ok, j[..., 0], 0), np.where(ok, j[..., 1], 0), ok
            x, y, ok = at(E); d = np.minimum(s.line[bins[None], y, x], far) / far
            if s.roof is not None: d = np.where(edge[None], .35 * d + .65 * np.minimum(s.roof[y, x], far) / far, d)
            c = np.where(ok, d, .8).mean(1)
            if len(inner): x, y, ok = at(inner); c = c + 1.2 * np.where(ok, s.bad[y, x], 0).mean(1)      # a front must not lie in the sky
            out.append(c)
        return np.concatenate(out)

def prior(F, at=0, spread=SPREAD): return .035 * (((F - at) / spread) ** 2).sum(1)

def box(n, *half): g = qmc.scale(qmc.Sobol(len(half), seed=3).random(n), [-h for h in half], half); return np.hstack([np.vstack([np.zeros(len(half)), g]), np.zeros((n + 1, 6 - len(half)))])
g = lambda n, d: np.arange(-n, n + 1) * d
turns = lambda *a: np.array([(0, 0, 0, y, p, r) for y in g(*a[0]) for p in g(*a[1]) for r in g(*a[2])], float)
STEPS = [('turn', turns((10, .42), (12, .4), (15, .5)), 12, [9, 9, 9, 2, 1.5, 3]), ('place', box(16384, 9, 13, 1., .5), 12, [5, 5, .7, .5, 1, 1]),
         ('turn', turns((8, .15), (6, .15), (5, .15)), 8, [9, 9, 9, 1, .7, .5]), ('place', box(4096, 1.3, 1.3, .4, .4), 8, [1, 1, .3, .4, 1, 1])]      # turn and place in turns: first wide, then close

def refine(fit, start, spread, rounds=5, n=420):
    """Cross entropy search around `start`."""
    rng = np.random.default_rng(1); mu, sd = np.array(start, float), np.array(spread) * .8; best = (9, mu)
    for r in range(rounds):
        if r in (0, 2): X, Y = fit.features(mu), fit.level(mu)
        if X is None: return None
        F = np.vstack([mu, best[1], rng.normal(mu, sd, (n, 6))]); c = fit.cost(X, F) + (fit.lean(Y, F, 3.) if Y else 0) + prior(F, start, spread); i = np.argsort(c)[:n // 12]; mu, sd = F[i].mean(0), F[i].std(0) * 1.15 + .004
        best = (c[i[0]], F[i[0]])
    return mu, float(fit.cost(X, mu[None])[0]), len(X[0]), float(fit.lean(Y, mu[None], 3.)[0]) if Y else 1.

STREET = []                                # filled before the worker processes start, so that they share it

def one(a):
    id, cls, start, step = a; street = STREET[0]; np.random.seed(int(id) % 2 ** 31); cam = Cam(street, id)
    if not cam.ok: return id, None
    f = Fit(street, cam, cv2.imread(cls, 0)); info = dict(share=round(f.share, 3), sharp=round(f.sharp), light=round(f.light), at=(cam.C0[0], cam.C0[1]), t=cam.t)
    if step < len(STEPS):
        kind, grid, _, _ = STEPS[step]; X = f.level(start) if kind == 'turn' else f.features(start)
        if not X: return id, dict(info, cost=None)
        return id, dict(info, cost=np.float32(f.lean(X, grid + start, 5. if step else 8.) if kind == 'turn' else f.cost(X, grid + start, 30. if step > 1 else 60., most=300 if step > 1 else 200)))
    r = refine(f, start, np.array([.25, .25, .12, .3, .3, .3])); X = f.features((0,) * 6)
    if r is None: return id, dict(info, cost=None)
    return id, dict(info, cost=1, fix=[round(float(v), 4) for v in r[0]], miss=round(r[1], 4), before=round(float(f.cost(X, np.zeros((1, 6)))[0]), 4) if X else 1., points=r[2], lean=round(r[3], 4))

def together(A, name, grid, reach, spread, drift):
    """The best grid point of every photo of a ride, when neighbours count too and the correction may only change slowly along the ride."""
    seq, best = {}, {}
    for i in A: seq.setdefault(name[i], []).append(i)
    for S in seq.values():
        S.sort(key=lambda i: A[i]['t']); pick, cost = [], []; gaps = [math.dist(A[a]['at'], A[b]['at']) for a, b in zip(S, S[1:])]; wide = min(max(reach, float(np.median(gaps)) if gaps else 0), 25)
        for i in S:
            c = prior(grid, 0, spread); n = .0
            for j in S:
                d = math.dist(A[i]['at'], A[j]['at'])
                if d < 2.5 * wide: k = math.exp(-(d / wide) ** 2); c = c + A[j]['cost'] * k; n += k
            c = c / n; k = np.argsort(c)[:160]; pick.append(k); cost.append(c[k])
        total, back = [cost[0]], []
        for a in range(1, len(S)):                       # cheapest path through the photos
            d = math.dist(A[S[a]]['at'], A[S[a - 1]]['at']); u, v = grid[pick[a]], grid[pick[a - 1]]; w = np.minimum(1, 30 / max(d, 1))
            jump = (((u[:, None] - v[None]) / (np.array([.35, .35, .12, .3, .3, .3]) + d * np.array([.05, .05, .01, .03, .02, .02]))) ** 2).sum(2); t = total[-1][None] + drift * w * np.minimum(jump, 30); back.append(t.argmin(1)); total.append(cost[a] + t.min(1))
        k = int(total[-1].argmin())
        for a in range(len(S) - 1, -1, -1):
            best[S[a]] = grid[pick[a][k]]
            if a: k = int(back[a - 1][k])
        G = np.array([best[i] for i in S]); at = np.array([A[i]['at'] for i in S])
        for a, i in enumerate(S): w = np.exp(-(np.hypot(*(at - at[a]).T) / 8) ** 2 - np.abs(np.hypot(*(G[:, :2] - G[a, :2]).T)) / 1.5); best[i] = (G * w[:, None]).sum(0) / w.sum()
    return best

def slope(street, id):
    """First guess: Mapillary takes every ride for level, so uphill the camera is tilted by the slope of the road."""
    c = Cam(street, id)
    if not c.ok or c.d > 25: return np.zeros(6)
    p, q = (np.array([np.interp(c.s + e, street.S, v) for v in (street.P[:, 0], street.P[:, 1], street.Y)]) for e in (-15, 15)); d = q - p; n = math.hypot(d[0], d[1]); f = c.R0.T @ [0, 0, 1]
    return np.array([0, 0, 0, 0, -math.degrees(math.atan2(d[2], n)) * (f[0] * d[0] - f[1] * d[1]) / n / math.hypot(f[0], f[1]), 0]) if n > 5 else np.zeros(6)

def solve(street, ids, clsdir, pool):
    """{photo: {fix, miss, before, ...}}; miss is the mean distance to the photographed edges, 0 to 1."""
    name = {p['id']: p['seq'] for p in street.photos}; start = {i: slope(street, i) for i in ids}; out = {}
    for step in range(len(STEPS) + 1):
        A = {i: r for i, r in pool.imap_unordered(one, [(i, f'{clsdir}/{i}.png', start[i], step) for i in start], 2) if r}
        for i, r in A.items():
            if step == len(STEPS) and r['cost'] is not None: out[i] = {k: v for k, v in r.items() if k not in ('cost', 'at', 't')} | {'start': [round(float(v), 2) for v in start[i]]}
            else: out[i] = dict(share=r['share'], sharp=r['sharp'], light=r['light'], miss=1.)
        if step == len(STEPS): return out
        B = {i: r for i, r in A.items() if r['cost'] is not None}; kind, grid, reach, spread = STEPS[step]; d = together(B, name, grid, reach, np.array(spread), .004)
        start = {i: start[i] + d[i] if i in d else start[i] for i in A if i in d or kind == 'turn'}
