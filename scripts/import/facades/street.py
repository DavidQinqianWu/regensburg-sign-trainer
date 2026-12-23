"""The measured street and the photos in one frame: x east, y up, z south, in metres (the trainer's local metres).

`Street(folder)` reads houses.json, images.json, drive.json, meta/<id>.json and img/<id>.jpg from the photo folder.
`Cam` is the camera of one photo, with a small correction found by pose.py. `depth` draws the measured buildings as that
camera sees them, so that every later step knows which wall is in front."""
import base64, json, math, os
import numpy as np, cv2

CLASSES = ['ground', 'sky', 'building', 'plants', 'vehicle', 'person', 'pole', 'barrier']   # what a photo pixel can be
SKY, BUILDING, PLANTS = 1, 2, 3

# ---------- Mapillary outlines (Mapbox vector tiles in base64, y counted downwards) ----------
def varint(b, i):
    v = s = 0
    while True:
        c = b[i]; i += 1; v |= (c & 127) << s; s += 7
        if c < 128: return v, i

def fields(b):
    i = 0
    while i < len(b):
        k, i = varint(b, i); t = k & 7
        if t == 0: v, i = varint(b, i)
        elif t == 2: n, i = varint(b, i); v = b[i:i + n]; i += n
        else: n = 8 if t == 1 else 4; v = b[i:i + n]; i += n
        yield k >> 3, v

def outline(text):
    """The polygons of one detection, corners from 0 to 1."""
    out, extent, shapes = [], 4096, []
    for k, layer in fields(base64.b64decode(text)):
        if k != 3: continue
        for f, v in fields(layer):
            if f == 5: extent = v
            if f == 2: shapes += [x for q, x in fields(v) if q == 4]
    for b in shapes:
        i = x = y = 0; c = []
        while i < len(b):
            k, i = varint(b, i)
            if k & 7 == 7: out.append(np.array(c, float) / extent); continue
            if k & 7 == 1: c = []
            for _ in range(k >> 3):
                a, i = varint(b, i); d, i = varint(b, i)
                x += (a >> 1) ^ -(a & 1); y += (d >> 1) ^ -(d & 1); c.append((x, y))
    return out

def detections(meta):
    d = meta.get('detections') or []
    return d.get('data', []) if isinstance(d, dict) else d

def label(v):
    """Mapillary's name -> our class, or None where the name says nothing."""
    if v == 'nature--sky': return 1
    if v in ('construction--structure--building', 'construction--structure--garage', 'object--sign--store'): return 2
    if v == 'nature--vegetation': return 3
    if v.startswith('object--vehicle') or v in ('void--ego-vehicle', 'void--car-mount'): return 4
    if v.startswith(('human', 'animal')): return 5
    if v.startswith('object') and any(k in v for k in ('--pole', 'traffic-sign', 'street-light', 'traffic-light', 'advertisement', 'trash', 'junction-box',
                                                     'banner', 'sign-frame', 'phone-booth', 'bench', 'bike-rack', 'utility-pole')): return 6
    if v.startswith(('regulatory', 'information', 'warning', 'complementary')): return 6
    if any(k in v for k in ('--fence', 'barrier--wall', 'guard-rail', 'concrete-block', 'barrier--temp', 'structure--bridge', 'structure--tunnel')): return 7
    return None if v.startswith('void--unl') else 0

def drawn(meta, w, h):
    """Class picture from Mapillary's own outlines; 255 = unknown."""
    y = np.full((h, w), 255, np.uint8); P = []
    for d in detections(meta):
        c = label(d['value'])
        if c is None: continue
        for p in outline(d['geometry']): q = np.int32(np.round(p * [w, h])); P.append((cv2.contourArea(q), c, q))
    for a, c, q in sorted(P, key=lambda t: -t[0]):
        if c or a < .2 * w * h: cv2.fillPoly(y, [q], c)
    return y

def outlined(meta):
    v = [d['value'] for d in detections(meta)]
    return 'nature--sky' in v and any('flat--road' in x for x in v)

# ---------- cameras ----------
def rot(v):
    v = np.array(v, float); th = np.linalg.norm(v)
    if th < 1e-9: return np.eye(3)
    k = v / th; K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(th) * K + (1 - math.cos(th)) * K @ K

class Cam:
    """fix = (dx, dz, dy in metres, yaw, pitch, roll in degrees): the correction of Mapillary's pose."""
    def __init__(s, street, id, fix=(0,) * 6, lift=1.9):
        s.id = id; m = s.meta = json.load(open(f'{street.dir}/meta/{id}.json'))
        g = (m.get('computed_geometry') or m['geometry'])['coordinates']
        x, z = (g[0] - 12.13) * 72945, (49.028 - g[1]) * 111195
        s.d, s.s, ground, _ = street.along(x, z); s.w, s.h = m['width'], m['height']; s.t = m['captured_at']
        p = m.get('camera_parameters') or []
        s.ok = bool(m.get('computed_rotation')) and len(p) >= 3 and not m.get('is_pano') and m.get('camera_type') in ('perspective', 'brown', 'fisheye')
        if not s.ok: return
        if m['camera_type'] == 'brown': p = [p[0], p[4], p[5]] if len(p) > 5 else p     # f, fy, cx, cy, k1, k2: the centre shift is below a pixel or two
        s.f, s.k1, s.k2 = p[:3]; s.fish = m['camera_type'] == 'fisheye'
        s.R0 = rot(m['computed_rotation']); s.C0 = np.array([x, -z, ground + lift]); s.fix = tuple(fix)
        s.R, s.C = s.moved(np.array([fix], float)); s.R, s.C = s.R[0], s.C[0]
        # radius (tangent of the angle) up to which the lens formula holds and the picture reaches
        r = np.linspace(0, 2.2, 1200); q = r * s.stretch(r) * s.f; corner = math.hypot(s.w, s.h) / 2 / max(s.w, s.h)
        good = np.concatenate([[True], np.diff(q) > 1e-5]); bad = np.argmin(good) if not good.all() else len(r)
        s.reach = float(min(r[bad - 1], r[min(np.searchsorted(q[:bad], corner), bad - 1)]))

    def stretch(s, r):
        if s.fish:
            th = np.arctan(r); return np.where(r > 1e-9, th * (1 + s.k1 * th ** 2 + s.k2 * th ** 4) / np.maximum(r, 1e-9), 1)
        return 1 + s.k1 * r ** 2 + s.k2 * r ** 4

    def moved(s, F):
        """Rotation and position for many corrections at once (n x 6)."""
        F = np.atleast_2d(F); a, b, c = np.radians(F[:, 3]), np.radians(F[:, 4]), np.radians(F[:, 5]); n = len(F); O, I = np.zeros(n), np.ones(n)
        Z = np.stack([np.cos(a), np.sin(a), O, -np.sin(a), np.cos(a), O, O, O, I], 1).reshape(n, 3, 3)            # turn about the vertical
        X = np.stack([I, O, O, O, np.cos(b), -np.sin(b), O, np.sin(b), np.cos(b)], 1).reshape(n, 3, 3)
        W = np.stack([np.cos(c), -np.sin(c), O, np.sin(c), np.cos(c), O, O, O, I], 1).reshape(n, 3, 3)
        return W @ X @ s.R0 @ Z, s.C0 + np.stack([F[:, 0], -F[:, 1], F[:, 2]], 1)

    def view(s, P):
        """Trainer points (x, y, z) -> camera coordinates (right, down, forward)."""
        P = np.atleast_2d(P); return (np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1) - s.C) @ s.R.T

    def pixels(s, c, W, H):
        """Camera coordinates -> pixels in a W x H picture, and whether the point can be in it."""
        z = np.where(c[..., 2] < 1e-3, 1e-3, c[..., 2]); x, y = c[..., 0] / z, c[..., 1] / z; r = np.hypot(x, y); k = s.stretch(r) * s.f * max(W, H)
        return np.stack([x * k + W / 2 - .5, y * k + H / 2 - .5], -1), (c[..., 2] > .3) & (r < s.reach)

    def plane(s, uv, W, H):
        """Pixels -> plain pinhole coordinates (the lens bend taken out)."""
        q = (np.asarray(uv, float) + .5 - [W / 2, H / 2]) / (s.f * max(W, H)); r = np.linspace(0, s.reach, 600); d = np.hypot(q[:, 0], q[:, 1]); return q * (np.interp(d, r * s.stretch(r), r) / np.maximum(d, 1e-9))[:, None]

# ---------- the measured buildings ----------
def ends(w): return tuple(round(float(c) * 10) for c in (*w['a'], *w['b']))                   # left and right end of a wall in decimetres, its name in all lists

# What a look at the finished pictures showed, by the ends of the wall: "wrong" shows something else, leave it out; "from" is good only above
# this height (decimetres above the floor); "right" is good although it has sloping lines, which are otherwise a sign of a wrong camera.
EYE = {k: {tuple(e[:4]): e[4:] for e in L} for k, L in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'by_eye.json'))).items()}

class Street:
    def __init__(s, folder):
        s.dir = folder; J = lambda n: json.load(open(f'{folder}/{n}'))
        dr = J('drive.json'); s.P = np.array([d['p'] for d in dr]); s.S = np.array([d['s'] for d in dr]); s.Y = np.array([d['y'] for d in dr])
        s.houses = J('houses.json'); s.photos = J('images.json'); s.polys = []; s.walls = []
        for hi, h in enumerate(s.houses):
            for wi, w in enumerate(h['walls']): s.add(hi, h, w, wi)
            for w in h['roofs']: s.add(hi, h, w, -1)
        s.mid = np.array([p['mid'] for p in s.polys]); s.rad = np.array([p['rad'] for p in s.polys])

    def along(s, x, z):
        """Distance to the route, metres along it, ground height there, side (+1 right, -1 left)."""
        a, b = s.P[:-1], s.P[1:]; d = b - a; L = np.maximum((d ** 2).sum(1), 1e-9)
        t = np.clip(((np.array([x, z]) - a) * d).sum(1) / L, 0, 1); c = a + d * t[:, None]; e = np.hypot(x - c[:, 0], z - c[:, 1]); i = int(e.argmin())
        side = 1 if d[i][0] * (z - c[i][1]) - d[i][1] * (x - c[i][0]) > 0 else -1
        return float(e[i]), float(s.S[i] + t[i] * (s.S[i + 1] - s.S[i])), float(s.Y[i] + t[i] * (s.Y[i + 1] - s.Y[i])), side

    def add(s, hi, h, w, wi):
        q = np.array(w, float); P = np.stack([q[:, 0], q[:, 1] + h['floor'], q[:, 2]], 1); m = P.mean(0)
        p = dict(house=hi, P=P, mid=m[[0, 2]], rad=float(np.hypot(*(P[:, [0, 2]] - m[[0, 2]]).T).max()), wall=-1)
        if wi >= 0:
            d = P[:, [0, 2]] - m[[0, 2]]; u = np.linalg.svd(d, full_matrices=False)[2][0]; t = d @ u; a, b = q[t.argmin()][[0, 2]], q[t.argmax()][[0, 2]]; L = float(np.hypot(*(b - a)))
            if L > .3:
                n = np.array([(b - a)[1], -(b - a)[0]]) / L; ring = np.float32(h['ring']); c = (a + b) / 2
                inside = [cv2.pointPolygonTest(ring, tuple(map(float, c + n * e)), False) > 0 for e in (.25, -.25)]
                if inside[0] == inside[1]:       # a wall above an annex: trust the winding of the polygon
                    e1, y1 = (q[:, [0, 2]] - a) @ (b - a) / L, q[:, 1]; area = (e1 * np.roll(y1, -1) - np.roll(e1, -1) * y1).sum(); flip = area < 0
                else: flip = inside[0]
                # seen from outside the left end comes first; n points out of the house (x east, z south)
                if flip: n = -n
                right = np.array([n[1], -n[0]])
                if (b - a) @ right < 0: a, b = b, a
                e1 = (q[:, [0, 2]] - a) @ (b - a) / L
                p['wall'] = len(s.walls)
                s.walls.append(dict(id=len(s.walls), house=hi, n=h['n'], a=a, b=b, L=L, y0=float(q[:, 1].min()), y1=float(q[:, 1].max()), out=n, floor=h['floor'],
                                    shape=np.stack([e1, q[:, 1]], 1), poly=len(s.polys)))
        s.polys.append(p)

    def near(s, x, z, r): return np.nonzero(np.hypot(s.mid[:, 0] - x, s.mid[:, 1] - z) - s.rad < r)[0]

    def depth(s, cam, width=900, r=110):
        """(1/distance, polygon number + 1, pixels per unit, half width, half height) of the measured buildings in a plain pinhole picture."""
        X = cam.reach; f = width / 2 / X; hw = width // 2; hh = int(min(X, .75 * X * cam.h / cam.w * 1.4) * f); W, H = 2 * hw, 2 * hh
        iz = np.zeros((H, W), np.float32); who = np.zeros((H, W), np.int32); gx = (np.arange(W) + .5 - hw) / f; gy = (np.arange(H) + .5 - hh) / f
        for k in s.near(cam.C[0], -cam.C[1], r):
            c = cam.view(s.polys[k]['P'])
            if c[:, 2].max() < .3: continue
            if c[:, 2].min() < .3:                 # cut off what is behind the camera
                o = []
                for i in range(len(c)):
                    p, q = c[i], c[(i + 1) % len(c)]
                    if p[2] >= .3: o.append(p)
                    if (p[2] >= .3) != (q[2] >= .3): o.append(p + (q - p) * (.3 - p[2]) / (q[2] - p[2]))
                c = np.array(o)
                if len(c) < 3: continue
            uv = c[:, :2] / c[:, 2:] * f + [hw, hh]; lo = np.floor(uv.min(0)).astype(int); hi = np.ceil(uv.max(0)).astype(int) + 1
            x0, y0, x1, y1 = max(lo[0], 0), max(lo[1], 0), min(hi[0], W), min(hi[1], H)
            if x0 >= x1 or y0 >= y1: continue
            n = np.zeros(3)
            for i in range(len(c)): n += np.cross(c[i], c[(i + 1) % len(c)])
            d = n @ c.mean(0)
            if abs(d) <= 1e-6 * np.linalg.norm(n) + 1e-12 or not np.isfinite(d) or not np.isfinite(n).all(): continue
            m = np.zeros((y1 - y0, x1 - x0), np.uint8); cv2.fillPoly(m, [np.int32(np.clip((uv - [x0, y0]) * 16, -2 ** 24, 2 ** 24))], 1, shift=4)
            v = ((n[0] * gx[x0:x1])[None] + (n[1] * gy[y0:y1])[:, None] + n[2]) / d; t = iz[y0:y1, x0:x1]; g = (m > 0) & (v > t) & (v < 4)
            t[g] = v[g]; who[y0:y1, x0:x1][g] = k + 1
        return iz, who, f, hw, hh
