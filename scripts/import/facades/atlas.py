"""Packs the wall pictures into one picture per 160 m tile and writes the lists for the trainer."""
import json, math, os
import numpy as np, cv2
from fronts import srgb, lab
from street import EYE, ends

SIZE, EDGE, TILE = 2048, 4, 160
hexa = lambda c: '#%02x%02x%02x' % tuple(int(round(v)) for v in np.clip(srgb(np.array(c[::-1])) * 255, 0, 255))

def pack(sizes, side):
    """Rows of similar height. Places for (w, h) pictures in a side x side square, or None."""
    order = sorted(range(len(sizes)), key=lambda i: -sizes[i][1]); at = [None] * len(sizes); rows, y = [], 0
    for i in order:
        w, h = sizes[i]
        r = min((r for r in rows if r[0] + w <= side and h <= r[2]), key=lambda r: r[2] - h, default=None)
        if r is None:
            if y + h > side or w > side: return None, 0
            r = [0, y, h]; rows.append(r); y += h
        at[i] = (r[0], r[1]); r[0] += w
    return at, y

linear = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
def house_colours(street, out):
    """What a person read as the colour of each house, from public/fronts.json, if that exists."""
    try: seen = json.load(open(f'{out}/public/fronts.json'))['houses']
    except OSError: return {}
    found = {}
    for hi, h in enumerate(street.houses):
        ring = np.float32(h['ring'])
        for x, z, look in seen:
            if look.get('wall') and abs(x / 10 - ring[0][0]) < 90 and abs(z / 10 - ring[0][1]) < 90 and cv2.pointPolygonTest(ring, (x / 10, z / 10), False) >= 0: c = look.get('upper') or look['wall']; found[hi] = linear(np.array([int(c[k:k + 2], 16) for k in (4, 2, 0)]) / 255.); break
    return found
def daylight(p, coat):
    """Photos show a wall in its own shade, and the trainer shades it again. So its plaster gets the brightness, and half the tint, of the house colour."""
    v = linear(p / 255.); light = v @ np.array([.0722, .7152, .2126]); mid = np.median(v[abs(light - np.quantile(light, .6)) < .03 + .05 * light.max()], 0); m, c = (float(q @ np.array([.0722, .7152, .2126])) for q in (mid, coat))
    v = v * np.clip((c / m) ** .9, .8, 2.3) * np.clip((coat / c) / (mid / m), .75, 1.35) ** .5; v = np.where(v > .8, .8 + .2 * (1 - np.exp(-(v - .8) / .2)), v)
    return np.clip(np.where(v <= .0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - .055) * 255 + .5, 0, 255).astype(np.uint8)

def write(street, facts, walls, out):
    coats = house_colours(street, out)
    os.makedirs(f'{out}/public/facades', exist_ok=True); os.makedirs(f'{out}/data/bus16', exist_ok=True); tiles, used, index = {}, set(), {}
    for k, f in facts.items():
        if os.path.exists(f'{walls}/{k}.png') and not f['why'] and ends(street.walls[int(k)]) not in EYE['wrong']: h = street.houses[street.walls[int(k)]['house']]; tiles.setdefault((math.floor(h['ring'][0][0] / TILE), math.floor(h['ring'][0][1] / TILE)), []).append(int(k))
    total = 0
    for (i, j), W in sorted(tiles.items()):
        W.sort(); pics, foot = [cv2.imread(f'{walls}/{k}.png') for k in W], {}
        for n, k in enumerate(W):
            v, p = street.walls[k], pics[n]; y0 = facts[str(k)].get('y0', v['y0']); cut = EYE['from'].get(ends(v)); foot[k] = y0
            if cut and cut[0] / 10 > y0: foot[k] = cut[0] / 10; pics[n] = p[:max(8, round(p.shape[0] * (v['y1'] - foot[k]) / (v['y1'] - y0)))]
            if v['house'] in coats: pics[n] = daylight(pics[n], coats[v['house']])
            b = EYE.get('blur', {}).get(tuple(ends(v)))                                      # the name of a person on a small sign
            if b: l, t, r, d = (round(q * m) for q, m in zip(b, (*pics[n].shape[1::-1], *pics[n].shape[1::-1]))); q = pics[n][t:d, l:r]; pics[n][t:d, l:r] = cv2.resize(cv2.resize(q, (5, 8), interpolation=cv2.INTER_AREA), (r - l, d - t))
        far = np.array([street.houses[street.walls[k]['house']]['d'] for k in W]); size = [1.] * len(W)
        for turn in range(60):
            S = [(max(4, round(p.shape[1] * z)) + 2 * EDGE, max(4, round(p.shape[0] * z)) + 2 * EDGE) for p, z in zip(pics, size)]; at, used_h = pack(S, SIZE)
            if at: break
            lim = np.quantile(far, max(0, .8 - .05 * turn)); size = [z * .88 if d >= lim else z for z, d in zip(size, far)]
        else: raise SystemExit(f'tile {i}_{j} does not fit')
        side_w = min(SIZE, -(-max(a[0] + s[0] for a, s in zip(at, S)) // 8) * 8); A = np.full((min(SIZE, -(-used_h // 8) * 8), side_w, 3), 128, np.uint8); L = []
        for k, p, (x, y), (w, h) in zip(W, pics, at, S):
            q = cv2.resize(p, (w - 2 * EDGE, h - 2 * EDGE), interpolation=cv2.INTER_AREA) if (p.shape[1], p.shape[0]) != (w - 2 * EDGE, h - 2 * EDGE) else p; A[y:y + h, x:x + w] = cv2.copyMakeBorder(q, EDGE, EDGE, EDGE, EDGE, cv2.BORDER_REPLICATE); v = street.walls[k]
            L.append([*ends(v), round(foot[k] * 10), round(float(v['y1']) * 10)] + [x + EDGE, y + EDGE, x + w - EDGE, y + h - EDGE]); used.update(facts[str(k)]['photos'])
        f = f'{out}/public/facades/{i}_{j}.jpg'; cv2.imwrite(f + '.tmp.jpg', A, [cv2.IMWRITE_JPEG_QUALITY, 80, cv2.IMWRITE_JPEG_PROGRESSIVE, 1, cv2.IMWRITE_JPEG_OPTIMIZE, 1]); os.replace(f + '.tmp.jpg', f); total += os.path.getsize(f); index[f'{i}:{j}'] = L
    f = f'{out}/public/facades/index.json'; json.dump(dict(source='Mapillary contributors, CC BY-SA 4.0', walls=index, photos=sorted(used)), open(f + '.tmp', 'w'), separators=(',', ':')); os.replace(f + '.tmp', f)
    for n in os.listdir(f'{out}/public/facades'):
        if n.endswith('.jpg') and n[:-4].replace('_', ':') not in index: os.remove(f'{out}/public/facades/{n}')
    by = {}
    def plaster(x):                                                      # a wall that is only partly seen may have given the colour of a roof, a hedge or a window
        L, a, b = lab(x['colour'])[0]; return not x['why'] or x['seen'] > .2 and L > 40 and not (a > 16 and L < 56)
    for k, x in facts.items():
        if x.get('colour') and not x['why'].startswith(('neighbour', 'leaning')) and x['area'] * x['seen'] > 3 and ends(street.walls[int(k)]) not in EYE['wrong'] and plaster(x): by.setdefault(street.walls[int(k)]['house'], []).append(x)
    rows = []
    for hi, X in sorted(by.items()):
        h = street.houses[hi]; w = np.array([x['area'] * x['seen'] for x in X]); c = np.array([x['colour'] for x in X]); m = [c[np.argsort(c[:, q])[np.searchsorted(np.cumsum(w[np.argsort(c[:, q])]), w.sum() / 2)], q] for q in range(3)]; ring = np.float32(h['ring']); at = h['c']
        if cv2.pointPolygonTest(ring, tuple(map(float, at)), True) < .2:                 # a point well inside the outline
            G = np.stack(np.meshgrid(*[np.linspace(*r, 24) for r in zip(ring.min(0), ring.max(0))]), -1).reshape(-1, 2); at = G[np.argmax([cv2.pointPolygonTest(ring, tuple(map(float, g)), True) for g in G])]
        rows.append(dict(n=h['n'], at=[round(float(v), 1) for v in at], wall=hexa(m), photos=len({p for x in X for p in x['photos']})))
    f = f'{out}/data/bus16/wall-colours.json'; open(f + '.tmp', 'w').write('[\n' + ',\n'.join(json.dumps(r) for r in rows) + '\n]\n'); os.replace(f + '.tmp', f)
    return f'{sum(map(len, index.values()))} walls of {len({street.walls[int(k)]["house"] for W in tiles.values() for k in W})} houses in {len(index)} tiles, {total / 1e6:.1f} MB; {len(rows)} house colours'
