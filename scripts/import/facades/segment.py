"""Finds out what every photo pixel shows: ground, sky, building, plants, vehicle, person, pole, barrier.

Mapillary gives full outlines for about half of the photos. Those teach a small network (pre-trained EfficientNet-Lite0 from the pip
packages efficientnet_lite_pytorch and efficientnet_lite0_pytorch_model), which then labels the photos that have none."""
import json, os, pickle, random, time, types
import numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F
from street import drawn, outlined

WIDE = 768                                 # width of the class pictures

class Safe(pickle.Unpickler):
    """The weights come as an old pickle: allow plain tensors only."""
    def find_class(s, m, n):
        if (m, n) in {('collections', 'OrderedDict'), ('torch._utils', '_rebuild_tensor_v2')} or (m == 'torch' and n.endswith('Storage')): return super().find_class(m, n)
        raise pickle.UnpicklingError(f'{m}.{n} is not allowed')
safe = types.ModuleType('safe'); safe.Unpickler = Safe; safe.load = lambda f, **k: Safe(f, **k).load()

class Net(nn.Module):
    def __init__(s, start=False):
        from efficientnet_lite_pytorch import EfficientNet
        super().__init__(); s.e = EfficientNet.from_name('efficientnet-lite0')
        if start:
            from efficientnet_lite0_pytorch_model import EfficientnetLite0ModelFile as M
            s.e.load_state_dict(torch.load(M.get_model_file_path(), weights_only=False, pickle_module=safe))
        ch, D = [16, 24, 40, 112, 320], [128, 96, 64, 48, 32]; s.top = nn.Sequential(nn.Conv2d(320, D[0], 1), nn.BatchNorm2d(D[0]), nn.ReLU()); s.g = nn.Conv2d(320, D[0], 1)
        conv = lambda a, b: [nn.Conv2d(a, b, 3, padding=1, bias=False), nn.BatchNorm2d(b), nn.ReLU()]
        s.d = nn.ModuleList(nn.Sequential(*conv(D[i] + ch[3 - i], D[i + 1]), *conv(D[i + 1], D[i + 1])) for i in range(4)); s.o = nn.Conv2d(D[4], 8, 1)
    def forward(s, x):
        e = s.e; x = e._swish(e._bn0(e._conv_stem(x))); f = {}
        for b in e._blocks: x = b(x); f[x.shape[2]] = x
        L = [f[k] for k in sorted(f)]; y = s.top(L[0]) + s.g(L[0].mean((2, 3), keepdim=True))
        for i, d in enumerate(s.d): y = d(torch.cat([F.interpolate(y, size=L[i + 1].shape[2:], mode='nearest'), L[i + 1]], 1))
        return s.o(y)                      # half the size of the input

def small(folder, id):
    im = cv2.imread(f'{folder}/img/{id}.jpg'); return cv2.resize(im, (WIDE, round(im.shape[0] * WIDE / im.shape[1])), interpolation=cv2.INTER_AREA)
def tensor(im): return torch.from_numpy(((im[..., ::-1].astype(np.float32) - 127) / 128).copy()).permute(2, 0, 1)

def sample(im, y, S=320):
    """A random part of a photo, larger or smaller, brighter or darker, with its classes."""
    s = random.uniform(.65, 1.5); H, W = y.shape; n = min(int(S / s), H, W); a, b = random.randint(0, H - n), random.randint(0, W - n)
    im = cv2.resize(im[a:a + n, b:b + n], (S, S), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR); y = cv2.resize(y[a:a + n, b:b + n], (S // 2, S // 2), interpolation=cv2.INTER_NEAREST)
    if random.random() < .5: im, y = im[:, ::-1], y[:, ::-1]
    im = im.astype(np.float32) * random.uniform(.55, 1.4) * np.array([random.uniform(.85, 1.15) for _ in range(3)], np.float32); g = im.mean(2, keepdims=True)
    im = (g + (im - g) * random.uniform(.3, 1.5) - 128) * random.uniform(.8, 1.25) + 128
    if random.random() < .3: im = cv2.GaussianBlur(im, (0, 0), random.uniform(.4, 1.5))
    return tensor(np.clip(im, 0, 255)), torch.from_numpy(y.copy()).long()

def train(folder, out, ids, steps=750, batch=6):
    X = []
    for i in ids:
        m = json.load(open(f'{folder}/meta/{i}.json'))
        if m.get('is_pano') or not outlined(m): continue
        im = small(folder, i); y = drawn(m, im.shape[1], im.shape[0]); X.append((im, y, .12 + min(8 * float((y == 2).mean()), 2.5)))      # streets with houses count most
    net = Net(True); old = [*net.e._conv_stem.parameters(), *net.e._bn0.parameters(), *[q for b in net.e._blocks[:5] for q in b.parameters()]]
    for p in old: p.requires_grad_(False)
    opt = torch.optim.AdamW([{'params': [p for p in net.e.parameters() if p.requires_grad], 'lr': 4e-4}, {'params': [p for n, p in net.named_parameters() if n[:2] != 'e.'], 'lr': 3e-3}], weight_decay=1e-3)
    base = [g['lr'] for g in opt.param_groups]; weight = torch.tensor([.7, 1, 1.2, 1.2, 1.5, 2.5, 2.5, 1.]); net.train(); net.e.eval()
    for i in range(steps):
        for g, b in zip(opt.param_groups, base): g['lr'] = b * (min(1, (i + 1) / 50) * (.5 + .5 * np.cos(np.pi * i / steps)) + .01)
        x, y = zip(*[sample(a, b) for a, b, _ in random.choices(X, [q[2] for q in X], k=batch)])
        l = F.cross_entropy(net(torch.stack(x)), torch.stack(y), weight=weight, ignore_index=255); opt.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(net.parameters(), 2); opt.step()
        if i % 50 == 49: print('segment: step', i + 1, 'loss', round(l.item(), 3), flush=True)
    torch.save(net.state_dict(), out)

def apply(folder, net_file, ids, out):
    """Writes <out>/<id>.png with one class per pixel. Mapillary's own outlines win where they exist."""
    os.makedirs(out, exist_ok=True); ids = [i for i in ids if not os.path.exists(f'{out}/{i}.png')]
    if not ids: return
    net = Net(); net.load_state_dict(torch.load(net_file)); net.eval()
    with torch.no_grad():
        for i in ids:
            im = small(folder, i); h, w = im.shape[:2]; H = -(-h // 32) * 32; x = tensor(cv2.copyMakeBorder(im, 0, H - h, 0, 0, cv2.BORDER_REPLICATE))[None]
            p = F.interpolate((net(x) + net(x.flip(3)).flip(3)), scale_factor=2, mode='bilinear')[0, :, :h].argmax(0).numpy().astype(np.uint8); m = json.load(open(f'{folder}/meta/{i}.json')); y = drawn(m, w, h)
            if outlined(m): p = np.where(y < 255, y, p)
            else: p = np.where((y < 255) & (y > 3), y, p)
            cv2.imwrite(f'{out}/{i}.png', p)
