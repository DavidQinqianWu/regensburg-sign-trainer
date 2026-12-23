"""Makes one clean picture per street-side wall out of the photos that show it."""
import math, os
import numpy as np, cv2
from street import *

NEAR, COARSE = 45., 4                      # metres from camera to wall; grid points per metre for the first look
STREET, POSE, DIRS = [], {}, {}            # shared with the worker processes

lin = lambda a: np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
srgb = lambda a: np.where(a <= .0031308, a * 12.92, 1.055 * np.maximum(a, 0) ** (1 / 2.4) - .055)
LIN = np.float32(lin(np.arange(256) / 255))
def show(a): a = np.maximum(a, 0); a = np.where(a > .6, .6 + .4 * (1 - np.exp(-(a - .6) / .4)), a); return np.uint8(np.clip(srgb(a) * 255 + .5, 0, 255))    # bright parts roll off softly

def classes(id):
    """Class picture; small patches inside a front (reflections in windows) count as building."""
    c = cv2.imread(f'{DIRS["cls"]}/{id}.png', 0); house = np.uint8(c == BUILDING); ring = np.ones((5, 5), np.uint8); out = c.copy()
    for k, most in ((SKY, .012), (PLANTS, .002), (0, .004), (7, .004), (4, .0015)):
        n, lab, st, _ = cv2.connectedComponentsWithStats(np.uint8(c == k))
        for i in range(1, n):
            x, y, w, h, a = st[i]
            if a > most * c.size: continue
            x0, y0 = max(x - 3, 0), max(y - 3, 0); m = np.uint8(lab[y0:y + h + 3, x0:x + w + 3] == i); r = (cv2.dilate(m, ring) > 0) & (m == 0)
            if house[y0:y + h + 3, x0:x + w + 3][r].mean() > (.93 if k == 4 else .85): out[y0:y + h + 3, x0:x + w + 3][m > 0] = BUILDING
    return out

def daylight(im, c):
    """Gain per colour that turns the photo into neutral daylight: the road is grey (unless it is clearly red paving), light plaster is light."""
    s = LIN[cv2.resize(im, (c.shape[1], c.shape[0]), interpolation=cv2.INTER_AREA)]; road = c == 0; road[:c.shape[0] // 2] = False; house = c == BUILDING; g = np.ones(3); L = s @ [.0722, .7152, .2126]
    if road.mean() > .02: r = L[road]; m = np.median(s[road][(r >= np.percentile(r, 50)) & (r <= np.percentile(r, 92))], 0) + .003; t = np.hypot(*lab(m)[0][1:]); g = (m @ [.0722, .7152, .2126] / m) ** (.6 * np.clip((16 - t) / 6, 0, 1)); base = .14 / (m @ [.0722, .7152, .2126]) * 1.5
    else: base = 1.6
    if house.mean() > .02: base = math.sqrt(base * .60 / max(np.percentile(L[house], 85), .02))
    return np.float32(np.clip(g, .8, 1.25) * np.clip(base, .7, 3.2))

def grid(w, ppm):
    """Points of the wall picture, row 0 at the top, column 0 at the left end."""
    nu, nv = max(2, round(w['L'] * ppm)), max(2, round((w['y1'] - w['y0']) * ppm)); u, v = (np.arange(nu) + .5) / nu, (np.arange(nv) + .5) / nv; q = w['a'] + (w['b'] - w['a']) * u[:, None]
    P = np.empty((nv, nu, 3)); P[..., 0], P[..., 2] = q[:, 0], q[:, 1]; P[..., 1] = (w['floor'] + w['y1'] - (w['y1'] - w['y0']) * v)[:, None]; return P

def inside(w, shape):
    """The wall's outline in its picture (a gable does not fill it)."""
    h, wd = shape; q = np.stack([w['shape'][:, 0] / w['L'] * wd, (w['y1'] - w['shape'][:, 1]) / (w['y1'] - w['y0']) * h], 1); m = np.zeros((h, wd), np.uint8); cv2.fillPoly(m, [np.int32(np.round(q * 16))], 1, shift=4); return m > 0

class Photo:
    keep = {}
    def __init__(s, id):
        S = STREET[0]; s.id = id; s.cam = Cam(S, id, POSE[id]['fix']); s.im = None; c = classes(id); s.raw = c; s.near = S.depth(s.cam)
        k = np.ones((3, 3), np.uint8); s.ok = np.uint8(c == BUILDING)
        for cl, n in ((SKY, 1), (PLANTS, 3), (4, 4), (5, 4), (6, 4), (7, 1), (0, 1)): s.ok[cv2.dilate(np.uint8(c == cl), k, iterations=n) > 0] = 0
    @classmethod
    def get(c, id):
        if id not in c.keep:
            if len(c.keep) > 14: c.keep.pop(next(iter(c.keep)))
            c.keep[id] = c(id)
        return c.keep[id]
    def picture(s):
        if s.im is None: s.im = cv2.imread(f'{STREET[0].dir}/img/{s.id}.jpg'); s.gain = daylight(s.im, s.raw)
        return s.im
    def look(s, w, P):
        """For the points of a wall: free view (1/0), pixels per metre (2048 px photo), sky seen where the wall should be."""
        sh = P.shape[:2]; c = s.cam.view(P.reshape(-1, 3)); h, wd = s.ok.shape; uv, ok = s.cam.pixels(c, wd, h); j = np.int32(np.clip(uv, -9e4, 9e4) + .5); ok &= (j[:, 0] >= 1) & (j[:, 0] < wd - 1) & (j[:, 1] >= 1) & (j[:, 1] < h - 1)
        x, y = np.where(ok, j[:, 0], 0), np.where(ok, j[:, 1], 0); iz, who, f, hw, hh = s.near; z = np.maximum(c[:, 2], .3); g = np.int32(np.clip(c[:, :2] / z[:, None] * f + [hw, hh], 0, [2 * hw - 1, 2 * hh - 1])); front = iz[g[:, 1], g[:, 0]] <= 1 / z * 1.04 + .003
        d = s.cam.C[[0, 1]] * [1, -1] - P[0, :, [0, 2]].T; r = np.hypot(*d.T); cos = np.abs(d @ w['out']) / np.maximum(r, .1); dist = np.sqrt(r ** 2 + (s.cam.C[2] - P[:, :1, 1]) ** 2)
        dens = s.cam.f * 2048 / dist * np.minimum(cos, .8) / .8
        return (ok & front & (s.ok[y, x] > 0)).reshape(sh), dens, (ok & front & (s.raw[y, x] == SKY)).reshape(sh), (ok & front).reshape(sh)

def first_look(id):
    """Which walls does this photo show, and how well? [(wall, share seen, usable resolution)]"""
    S = STREET[0]; p = Photo(id); clear = min(1, POSE[id]['sharp'] / 500) ** .5; C = np.array([p.cam.C[0], -p.cam.C[1]]); out = []; seen = np.bincount(p.near[1].ravel(), minlength=2)
    for k in np.nonzero(seen > 60)[0]:
        wi = S.polys[k - 1]['wall'] if k else -1
        if wi < 0: continue
        w = S.walls[wi]
        if w['L'] < 2.5 or w['y1'] - w['y0'] < 2 or S.houses[w['house']]['kind'] == 'wall' or (C - w['a']) @ w['out'] < .8: continue
        t = np.clip((C - w['a']) @ (w['b'] - w['a']) / w['L'] ** 2, 0, 1)
        if math.dist(C, w['a'] + (w['b'] - w['a']) * t) > NEAR: continue
        P = grid(w, COARSE); ok, dens, sky, front = p.look(w, P); m = inside(w, ok.shape); n = m.sum()
        if n < 12 or (ok & m).sum() < .08 * n: continue
        if (sky & m).sum() > .2 * max((front & m).sum(), 1): continue                    # the camera is wrong for this wall
        out.append((wi, float((ok & m).sum() / n), float(np.where(ok & m, np.minimum(dens, 40), 0).sum() / n / 40) * clear, float(np.median(dens * np.ones(ok.shape)[:, :]))))
    return id, out

def rectify(p, w, ppm):
    """(picture in linear neutral light, usable mask, pixels per metre) of a wall in one photo."""
    im = p.picture(); H, W = im.shape[:2]; P2 = grid(w, ppm * 2); c = p.cam.view(P2.reshape(-1, 3)); uv, ok = p.cam.pixels(c, W, H); uv = uv.reshape(P2.shape[:2] + (2,)); P = grid(w, ppm); free, dens, _, _ = p.look(w, P)
    ok = ok.reshape(uv.shape[:2]) & (uv[..., 0] > 0) & (uv[..., 1] > 0) & (uv[..., 0] < W - 1) & (uv[..., 1] < H - 1)
    if not ok.any(): return None
    x0, y0 = np.floor(uv[ok].min(0)).astype(int); x1, y1 = np.ceil(uv[ok].max(0)).astype(int) + 2; crop = im[y0:y1, x0:x1]; s = min(1., 2.2 * ppm / float(np.median(dens)))
    if s < .8: crop = cv2.resize(crop, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    else: s = 1.
    m = np.float32((uv - [x0, y0] + .5) * s - .5); a = cv2.remap(crop, m[..., 0], m[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE); a = LIN[a] * p.gain
    return cv2.resize(a, (free.shape[1], free.shape[0]), interpolation=cv2.INTER_AREA), free, np.broadcast_to(dens, free.shape)

def detail(a):
    """Edges of a picture, independent of its brightness."""
    g = np.log(a.mean(2) + .02); return np.float32(cv2.GaussianBlur(g, (0, 0), 1.0) - cv2.GaussianBlur(g, (0, 0), 7))

def align(a, ma, b, mb, ppm):
    """Moves b onto a. Returns the 2 x 3 matrix and how well they agree (correlation of details), or None."""
    da, db = detail(a), detail(b); r = int(1.3 * ppm); h, w = da.shape; ma, mb = np.float32(ma), np.float32(mb); best = None
    A = cv2.copyMakeBorder(da * ma, r, r, r, r, cv2.BORDER_CONSTANT); MA = cv2.copyMakeBorder(ma, r, r, r, r, cv2.BORDER_CONSTANT); AA = cv2.copyMakeBorder(da * da * ma, r, r, r, r, cv2.BORDER_CONSTANT)
    f = lambda X, Y: cv2.matchTemplate(X, Y, cv2.TM_CCORR)
    n = f(MA, mb); num = f(A, db * mb); d1 = f(AA, mb); d2 = f(MA, db * db * mb); s = np.where(n > .12 * min(ma.sum(), mb.sum()) + 300, num / np.sqrt(np.maximum(d1 * d2, 1e-9)), -1)
    y, x = np.mgrid[-r:r + 1, -r:r + 1]; s = s - .04 * (x * x + y * y) / r ** 2; i = np.unravel_index(s.argmax(), s.shape); dx, dy = i[1] - r, i[0] - r
    if s[i] < .22: return None
    M = np.float32([[1, 0, -dx], [0, 1, -dy]])                              # maps places in a to places in b
    try: _, M2 = cv2.findTransformECC(da, db, M.copy(), cv2.MOTION_AFFINE, (cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 40, 1e-5), np.uint8(cv2.erode(mb, np.ones((3, 3)))), 3)
    except cv2.error: M2 = M
    def fit(M):
        q = cv2.warpAffine(db, M, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP); m = (ma > 0) & (cv2.warpAffine(mb, M, (w, h), flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP) > .5)
        if m.sum() < 200: return -1
        u, v = da[m] - da[m].mean(), q[m] - q[m].mean(); return float((u * v).sum() / math.sqrt((u * u).sum() * (v * v).sum() + 1e-9))
    if abs(M2[0, 0] - 1) > .12 or abs(M2[1, 1] - 1) > .12 or abs(M2[0, 1]) > .12 or abs(M2[1, 0]) > .12 or np.abs(M2[:, 2] - M[:, 2]).max() > .8 * ppm: M2 = M
    f1, f2 = fit(M), fit(M2); return (M2, f2) if f2 > f1 else (M, f1)

def upright(a, m):
    """Share of the straight lines that run level or plumb. In a picture taken with the wrong camera the windows lean."""
    g = np.uint8(np.clip(srgb(np.clip(a.mean(2), 0, 1)) * 255, 0, 255)); L = cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD).detect(g)[0]
    if L is None: return 1.
    L = L.reshape(-1, 4); c = np.int32((L[:, :2] + L[:, 2:]) / 2); d = L[:, 2:] - L[:, :2]; n = np.hypot(*d.T); k = (n > 12) & m[np.clip(c[:, 1], 0, m.shape[0] - 1), np.clip(c[:, 0], 0, m.shape[1] - 1)]; d, n = d[k], n[k]
    if n.sum() < .4 * sum(m.shape): return 1.                              # a plain wall without windows
    t = np.degrees(np.arctan2(d[:, 1], d[:, 0])) % 90; return float(n[np.minimum(t, 90 - t) < 4].sum() / n.sum())

def plaster(a, m):
    """The wall's own colour: the largest group of similar pixels that is not dark like a window. Linear light."""
    x = a[m]
    if len(x) < 60: return None
    if len(x) > 4000: x = x[np.random.default_rng(0).choice(len(x), 4000, False)]
    lab = cv2.cvtColor(np.float32(srgb(np.clip(x, 0, 1)))[None, :, :], cv2.COLOR_BGR2LAB)[0]; cv2.setRNGSeed(1); _, k, c = cv2.kmeans(np.float32(lab), 4, None, (3, 20, .5), 2, cv2.KMEANS_PP_CENTERS)
    n = np.bincount(k.ravel(), minlength=4) * np.clip((c[:, 0] - 12) / 40, .02, 1); return np.median(x[k.ravel() == n.argmax()], 0)

def unshade(own):
    """Gain per colour for a wall that lies in shade: under a blue sky white plaster looks dark blue there (much stronger blue is paint). Near-white walls also lose a faint tint."""
    L, a, b = lab(own)[0]; k = np.clip((-b - 3.5) / 6, 0, 1) * np.clip((b + 24) / 6, 0, 1) * np.clip((72 - L) / 12, 0, 1); grey = own.mean() / own; g = grey ** (.9 * k) * (max(1., .56 / own.mean()) ** k)
    if math.hypot(a, b) < 9 and L > (74 if b < 0 else 82): g = g * grey ** .6
    return np.float32(g)

def soft(m, r): return np.clip(cv2.GaussianBlur(np.float32(m), (0, 0), r) * 2 - 1, 0, 1)[..., None]

def lab(c): return cv2.cvtColor(np.float32(srgb(np.clip(np.asarray(c, np.float32).reshape(1, -1, 3), 0, 1))), cv2.COLOR_BGR2LAB)[0]

def foreign(a, have, m, ppm, own):
    """Strips at the sides and the top that belong to a neighbour, the roof or the sky: another colour than the wall, with a straight border.
    Returns the picture's usable places without them and the widest strip's share."""
    h, w = have.shape; ok = have & m; O = lab(own)[0]; worst = 0; out = have.copy()
    def runs(a, ok, size):                                               # middle colour of thin slices, windows left out
        n = max(1, int(.1 * ppm)); C = []
        for i in range(0, size, n):
            p, q = a[:, i:i + n], ok[:, i:i + n]; q = q & (p.mean(2) > .3 * own.mean()); C.append(np.median(p[q], 0) if q.sum() > .15 * q.size else np.full(3, np.nan))
        return lab(np.nan_to_num(np.array(C), nan=-1)), np.isfinite(np.array(C)[:, 0]), n
    body = slice(0, max(4, int(h * .8)))                                    # the ground floor may have its own colour
    for flip in (0, 1):
        p, q = (a[body, ::-1], ok[body, ::-1]) if flip else (a[body], ok[body]); C, seen, n = runs(p, q, w); d = np.linalg.norm((C - O) * [.6, 1.3, 1.3], axis=1); odd = seen & (d > 13); k = 0; gap = 0
        for i in range(len(C)):                                          # how far the other colour reaches from this end
            if odd[i]: k, gap = i + 1, 0
            elif seen[i]:
                gap += 1
                if gap > 2: break
        if k and odd[:k].mean() > .6:
            k = min(w, k * n + max(1, n // 2)); worst = max(worst, k / w)
            if flip: out[:, w - k:] = False
            else: out[:, :k] = False
    p, q = a.transpose(1, 0, 2), ok.T; C, seen, n = runs(p, q, h); d = np.linalg.norm((C - O) * [.6, 1.3, 1.3], axis=1); k = 0
    while k < len(C) and (not seen[k] or d[k] > 13): k += 1
    if 0 < k < len(C) and seen[:k].any(): k = min(h, k * n + max(1, n // 2)); worst = max(worst, .8 * k / h if k > .5 * ppm else 0); out[:k] = False
    return out, worst

def slanted(a, m, ppm):
    """Length of straight sloping lines in the picture, away from the wall's own outline, in metres: a roof edge or a leaning wall that does not belong there."""
    g = np.uint8(np.clip(srgb(np.clip(a.mean(2), 0, 1)) * 255, 0, 255)); L = cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD).detect(g)[0]
    if L is None: return 0.
    q = cv2.distanceTransform(np.uint8(cv2.copyMakeBorder(np.uint8(m), 1, 1, 1, 1, cv2.BORDER_CONSTANT)), cv2.DIST_L2, 3)[1:-1, 1:-1]; L = L.reshape(-1, 4); c = np.int32((L[:, :2] + L[:, 2:]) / 2); d = L[:, 2:] - L[:, :2]; n = np.hypot(*d.T) / ppm
    t = np.degrees(np.arctan2(d[:, 1], d[:, 0])) % 90; k = (n > .9) & (np.minimum(t, 90 - t) > 9) & (q[np.clip(c[:, 1], 0, m.shape[0] - 1), np.clip(c[:, 0], 0, m.shape[1] - 1)] > .45 * ppm); return float(n[k].sum())

def tidy(have, m, ppm):
    """Drops scraps: single small islands, and the foot of the wall where little of it shows between the cars."""
    h, w = have.shape; have = have & m; n, lab, st, _ = cv2.connectedComponentsWithStats(np.uint8(have))
    for i in range(1, n):
        if st[i, 4] < .5 * ppm ** 2: have[lab == i] = False
    share = have.sum(1) / np.maximum(m.sum(1), 1); low = int(h * .55); y = h
    while y > low and share[max(y - max(2, int(.25 * ppm)), 0):y].mean() < .58: y -= 1
    have[y:] = False; return have

def fill(a, have, m, ppm, own):
    """Closes the gaps: with a clean part of the same wall moved sideways where its surroundings agree, else with the wall's own colour."""
    h, w = have.shape; out, done = a.copy(), have.copy(); todo = m & ~have
    if todo.any():
        n, lab, st, _ = cv2.connectedComponentsWithStats(np.uint8(todo), connectivity=8); d = np.log(np.maximum(cv2.GaussianBlur(np.float32(a), (0, 0), 1.2), .003))
        for i in np.argsort(-st[1:, 4]) + 1:
            x, y, cw, ch, area = st[i]; g = lab == i
            if area < 6: continue
            r = max(3, int(.3 * ppm)); x0, x1, y0, y1 = max(x - r, 0), min(x + cw + r, w), max(y - r, 0), min(y + ch + r, h); G = g[y0:y1, x0:x1]; ringm = (cv2.dilate(np.uint8(G), np.ones((2 * r + 1, 2 * r + 1))) > 0) & have[y0:y1, x0:x1]; best = (9, None)
            if ringm.sum() > 40 and cw < .7 * w:
                for sx in range(-x0, w - x1 + 1, 2):
                    if abs(sx) < .5 * ppm: continue
                    H = have[y0:y1, x0 + sx:x1 + sx]
                    if (G & ~H).sum() > .03 * area or (ringm & H).sum() < .7 * ringm.sum(): continue
                    q = ringm & H; e = float(np.minimum(np.abs(d[y0:y1, x0:x1][q] - d[y0:y1, x0 + sx:x1 + sx][q]).mean(1), .8).mean())
                    if e < best[0]: best = (e, sx)
            if best[0] < .16:
                sx = best[1]; q = G & have[y0:y1, x0 + sx:x1 + sx]; k = soft(cv2.dilate(np.uint8(q), np.ones((3, 3))), 1.2); src = a[y0:y1, x0 + sx:x1 + sx]; t = out[y0:y1, x0:x1]
                g2 = np.where((q | ringm)[..., None], np.where(q[..., None], 1, k), 0) * have[y0:y1, x0 + sx:x1 + sx][..., None]; out[y0:y1, x0:x1] = t * (1 - g2) + src * g2; done[y0:y1, x0:x1] |= q
    rest = m & ~done
    if rest.any():                                                       # the colour the wall has at this height (plaster, plinth), without the dark windows
        lum, C = a.mean(2), np.full((h, 3), np.nan); light = done & (lum > .3 * own.mean())
        for y in range(h):
            r = slice(max(y - 2, 0), y + 3); q = light[r]
            if q.sum() > .1 * w * 5: C[y] = np.median(a[r][q], 0)
        ok = np.isfinite(C[:, 0]); C = np.stack([np.interp(np.arange(h), np.nonzero(ok)[0], C[ok, c], left=own[c]) for c in range(3)], 1) if ok.any() else np.repeat(own[None], h, 0)
        C = np.float32(np.clip(C, .35 * own.mean(), 1.6 * own.mean())); C = cv2.GaussianBlur(C[:, None], (0, 0), 1.2, borderType=cv2.BORDER_REPLICATE)
        noise = cv2.GaussianBlur(np.random.default_rng(2).normal(0, 1, (h, w)).astype(np.float32), (0, 0), 1.0) * .05; flat = C * (1 + noise)[..., None]
        k = cv2.GaussianBlur(np.float32(cv2.dilate(np.uint8(rest), np.ones((3, 3)))), (0, 0), .05 * ppm + .8)[..., None]; k = np.where(rest[..., None], 1, k * done[..., None]); out = out * (1 - k) + flat * k
    out[~m] = own                                                        # beyond the gable; the renderer cuts it off
    return out, done

def front(a):
    """One wall: (wall, picture or None, facts)."""
    wi, views = a; S = STREET[0]; w = S.walls[wi]; H = w['y1'] - w['y0']; strict = ends(w) not in EYE['right']; views = sorted(views, key=lambda v: -v[2])[:7]; facts = dict(wall=wi, n=w['n'], photos=[], why='')
    best = max(v[3] for v in views[:3]); ppm = min(40., max(14., 1.3 * best), (512 if w['L'] <= 13 else 1024) / w['L'], 640 / H)
    R = []; m = None                                                      # the views: picture, usable places, pixels per metre, photo; all moved onto the first one
    for id, _, _, _ in views:
        r = rectify(Photo.get(id), w, ppm)
        if r is None: continue
        im, ok, dens = np.float32(r[0]), r[1], np.float32(r[2])
        if m is None: m = inside(w, ok.shape)
        if (ok & m).sum() < .06 * m.sum(): continue
        if R:
            M = max(((align(q[0], q[1], im, ok, ppm) or (None, 0)) for q in R[:2]), key=lambda t: t[1])
            if M[1] < .3: facts['odd'] = facts.get('odd', 0) + 1; continue
            size = (ok.shape[1], ok.shape[0]); W = lambda x: cv2.warpAffine(x, M[0], size, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP); im, ok, dens = W(im), W(np.float32(ok)) > .98, W(dens); q = max(R, key=lambda q: (q[1] & ok).sum()); both = q[1] & ok
            if both.sum() < 200: continue
            im = im * np.float32(np.clip(np.median(q[0][both] / np.maximum(im[both], .004), 0), .4, 2.5))
        R.append([im, ok, dens, id])
        if len(R) == 5: break
    comp = None
    if len(R) > 2:                                                       # what stands in front shows up at another place in every view: two views that agree overrule a third (only for
                                                                         # things taller or wider than a window, as panes and frames also look different from every side)
        g = [cv2.GaussianBlur(np.log(np.maximum(q[0], .01)), (0, 0), .05 * ppm) for q in R]; n = len(R); D = {(i, j): np.abs(g[i] - g[j]).mean(2) for i in range(n) for j in range(i)}; d = lambda i, j: D[(max(i, j), min(i, j))]; drop = []
        for i in range(n):
            bad = np.zeros(m.shape, bool)
            for j in range(n):
                for k in range(j):
                    if i not in (j, k): bad |= R[i][1] & R[j][1] & R[k][1] & (d(j, k) < .16) & (np.minimum(d(i, j), d(i, k)) > .3)
            bad = cv2.morphologyEx(np.uint8(bad), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)); parts, st = cv2.connectedComponentsWithStats(cv2.dilate(bad, np.ones((3, 3), np.uint8)))[1:3]
            bad = bad * np.uint8(np.isin(parts, np.nonzero(st[:, 2:4].max(1) > 1.8 * ppm)[0])); drop.append(cv2.dilate(bad, np.ones((3, 3), np.uint8), iterations=max(1, int(.05 * ppm))) > 0)
        for q, bad in zip(R, drop): q[1] = q[1] & ~bad
    for im, ok, dens, id in R:
        if comp is None: comp, have, q = im.copy(), ok.copy(), np.where(ok, dens, 0); facts['photos'].append(id); continue
        new = ok & (~have | (dens > 1.8 * q)); new = cv2.morphologyEx(np.uint8(new), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0; both = have & ok & (cv2.dilate(np.uint8(new), np.ones((9, 9), np.uint8), iterations=3) > 0)
        if (new & m).sum() < .004 * m.sum(): continue
        if both.sum() > 150: im = im * np.float32(np.clip(np.median(comp[both] / np.maximum(im[both], .004), 0), .7, 1.4))         # same brightness along the seam
        reach = cv2.dilate(np.uint8(new), np.ones((9, 9))) > 0; k = cv2.GaussianBlur(np.float32(new), (0, 0), 3)[..., None]; k = np.where(~have[..., None], 1, k) * ok[..., None]; k = np.where((reach | new)[..., None], k, 0)
        comp = comp * (1 - k) + im * k; q = np.where(new, dens, q); have |= new; facts['photos'].append(id)
    if comp is None: return wi, None, dict(facts, why='no view')
    have = tidy(have, m, ppm)
    own = plaster(comp, have & m)
    if own is None: return wi, None, dict(facts, why='too little seen')
    if own.mean() < .7: have &= cv2.dilate(cv2.morphologyEx(np.uint8(comp.mean(2) > 1.15), cv2.MORPH_OPEN, np.ones((max(3, int(.25 * ppm)),) * 2, np.uint8)), np.ones((5, 5), np.uint8)) == 0      # sky that shines through a tree
    have, strip = foreign(comp, have, m, ppm, own); got = float((have & m).sum() / m.sum()); facts.update(seen=round(got, 3), strip=round(strip, 3), ppm=round(ppm, 2), area=float(m.sum() / ppm ** 2), raw=[round(float(v)) for v in lab(own)[0]], colour=[round(float(v), 4) for v in np.minimum(own * unshade(own), .9)])
    if strip > .3: return wi, None, dict(facts, why='neighbour or roof in the picture')
    if got < .3: return wi, None, dict(facts, why='too little seen')
    rows = np.nonzero((have & m).any(1))[0]; low = rows[-1] + 1             # a hidden ground floor: the picture ends above it
    if (len(have) - low) > .15 * len(have): comp, have, m = comp[:low], have[:low], m[:low]; q = q[:low]; facts['y0'] = round(w['y1'] - low / ppm, 2)
    seen = float((have & m).sum() / m.sum()); facts['left'] = round(seen, 3); facts['res'] = round(float(np.median(q[have & m])), 1)
    if seen < (.55 if got >= .45 else .62) or low < 2.4 * ppm: return wi, None, dict(facts, why='too little seen')
    if facts['res'] < 17: return wi, None, dict(facts, why='too coarse')
    if S.houses[w['house']]['kind'] == 'shed' and (seen < .75 or facts['res'] < 25): return wi, None, dict(facts, why='shed, not clear')
    gap = np.uint8(m & ~have); facts['ragged'] = round(float((cv2.dilate(gap, np.ones((3, 3), np.uint8)) & np.uint8(have & m)).sum() / math.sqrt(m.sum())), 2)
    facts['upright'] = round(upright(comp, have & m), 3); facts['slant'] = round(slanted(comp, have & m, ppm) / math.sqrt(m.sum()) * ppm, 3)
    fit = POSE[facts['photos'][0]]['miss']; facts['fit'] = fit                 # the less certain the camera, the better the picture has to look
    if strict and facts['upright'] < (.5 if fit < .58 else .68): return wi, None, dict(facts, why='leaning')
    if strict and facts['slant'] > .48: return wi, None, dict(facts, why='sloping lines')
    g = detail(comp); sharp = float(np.abs(cv2.Laplacian(g, cv2.CV_32F))[have & m].mean()); facts['sharp'] = round(sharp, 4)
    out, done = fill(comp, have, m, ppm, own); facts['filled'] = round(float((done & m).sum() / m.sum()), 3); return wi, show(out * unshade(own)), facts
