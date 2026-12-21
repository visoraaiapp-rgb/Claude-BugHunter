#!/usr/bin/env python3
"""Génère le kit 3D des nuggets (assets/3d/NuggetKit.glb) + src/shared/NuggetKitData.luau.

Un seul fichier à importer dans Roblox Studio (Accueil -> Importer 3D) : il contient le corps
panné du nugget, sa bouche et les accessoires, chacun en MeshPart nommé « Accessoire__Rôle ».
Le jeu (NuggetFactory) colorie chaque pièce selon son rôle (Skin, Gold, Accent, Dark...).

Unités : studs, pour un nugget de taille 1 (Commun). Avant = -Z (comme Roblox), haut = +Y.
Dépendance : numpy.   Lancer : python3 tools/nugget3d/generate.py
"""
import json
import math
import struct
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT_GLB = ROOT / 'assets' / '3d' / 'NuggetKit.glb'
OUT_LUAU = ROOT / 'src' / 'shared' / 'NuggetKitData.luau'

# Ellipsoïde de base du corps (le visage procédural de NuggetFactory s'y appuie)
EA, EB, EC = 1.18, 1.05, 1.10
FLOOR = -0.86          # dessous aplati (le nugget est posé)
MAX_TRIS = 19000       # limite Roblox : 20 000 triangles par MeshPart

rng = np.random.default_rng(7)


# ------------------------------------------------------------------ outils maillage
class Mesh:
    def __init__(self, v=None, f=None):
        self.v = np.zeros((0, 3)) if v is None else np.asarray(v, float)
        self.f = np.zeros((0, 3), int) if f is None else np.asarray(f, int)

    def __add__(self, o):
        return Mesh(np.vstack([self.v, o.v]), np.vstack([self.f, o.f + len(self.v)]))

    def tf(self, m=None, t=(0, 0, 0)):
        v = self.v if m is None else self.v @ np.asarray(m).T
        return Mesh(v + np.asarray(t), self.f.copy())

    def flipped(self):
        return Mesh(self.v.copy(), self.f[:, ::-1].copy())


def join(ms):
    out = Mesh()
    for m in ms:
        out = out + m
    return out


def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def grid_faces(nu, nv, wrap_u=False):
    """Faces d'une grille nu x nv (indices i*nv + j), u éventuellement bouclé."""
    f = []
    uu = nu if wrap_u else nu - 1
    for i in range(uu):
        i2 = (i + 1) % nu
        for j in range(nv - 1):
            a, b, c, d = i * nv + j, i2 * nv + j, i2 * nv + j + 1, i * nv + j + 1
            f += [(a, b, c), (a, c, d)]
    return np.array(f, int)


def fan_cap(center, ring_idx, flip=False):
    f = [(center, ring_idx[k], ring_idx[(k + 1) % len(ring_idx)]) for k in range(len(ring_idx))]
    f = np.array(f, int)
    return f[:, ::-1] if flip else f


def lathe(profile, seg=48):
    """Surface de révolution autour de Y ; profile = [(rayon, y)] de bas en haut. Fermée aux pôles si r=0."""
    prof = np.asarray(profile, float)
    n = len(prof)
    th = np.linspace(0, 2 * math.pi, seg, endpoint=False)
    v = np.zeros((seg, n, 3))
    v[:, :, 0] = np.cos(th)[:, None] * prof[None, :, 0]
    v[:, :, 1] = prof[None, :, 1]
    v[:, :, 2] = np.sin(th)[:, None] * prof[None, :, 0]
    f = grid_faces(seg, n, wrap_u=True)[:, ::-1]
    return Mesh(v.reshape(-1, 3), f)


def uv_sphere(r=1.0, nu=24, nv=16):
    prof = [(r * math.sin(t), -r * math.cos(t)) for t in np.linspace(0, math.pi, nv)]
    return lathe(prof, nu)


def torus(R, r, nu=64, nv=16):
    u = np.linspace(0, 2 * math.pi, nu, endpoint=False)
    w = np.linspace(0, 2 * math.pi, nv, endpoint=False)
    U, W = np.meshgrid(u, w, indexing='ij')
    v = np.stack([(R + r * np.cos(W)) * np.cos(U), r * np.sin(W), (R + r * np.cos(W)) * np.sin(U)], -1)
    f = []
    for i in range(nu):
        for j in range(nv):
            a, b = i * nv + j, ((i + 1) % nu) * nv + j
            c, d = ((i + 1) % nu) * nv + (j + 1) % nv, i * nv + (j + 1) % nv
            f += [(a, d, c), (a, c, b)]
    return Mesh(v.reshape(-1, 3), np.array(f))


def tube(path, radius, seg=14, caps=True, squash=1.0):
    """Tube le long d'un chemin (transport parallèle). radius : scalaire ou tableau par point."""
    P = np.asarray(path, float)
    n = len(P)
    R = np.full(n, radius, float) if np.isscalar(radius) else np.asarray(radius, float)
    keep = np.r_[True, np.linalg.norm(np.diff(P, axis=0), axis=1) > 1e-6]   # points en double
    P = P[keep]; R = R[keep]; n = len(P)
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    ref = np.array([0, 1, 0]) if abs(T[0][1]) < 0.9 else np.array([1, 0, 0])
    N = np.cross(T[0], ref); N /= np.linalg.norm(N)
    frames = []
    for i in range(n):
        if i:
            N = N - T[i] * np.dot(N, T[i]); N /= np.linalg.norm(N)
        B = np.cross(T[i], N)
        frames.append((N.copy(), B))
    th = np.linspace(0, 2 * math.pi, seg, endpoint=False)
    v = np.zeros((n, seg, 3))
    for i, (Ni, Bi) in enumerate(frames):
        v[i] = P[i] + R[i] * (np.cos(th)[:, None] * Ni + squash * np.sin(th)[:, None] * Bi)
    v = v.reshape(-1, 3)
    f = []
    for i in range(n - 1):
        for j in range(seg):
            a, b = i * seg + j, i * seg + (j + 1) % seg
            c, d = (i + 1) * seg + (j + 1) % seg, (i + 1) * seg + j
            f += [(a, b, c), (a, c, d)]
    m = Mesh(v, np.array(f))
    if caps:
        c0 = len(m.v); m.v = np.vstack([m.v, P[0], P[-1]])
        m.f = np.vstack([m.f, fan_cap(c0, list(range(seg))[::-1]), fan_cap(c0 + 1, [(n - 1) * seg + j for j in range(seg)])])
    return m


def shell_from_grid(outer, inner):
    """Plaque épaisse à partir de deux grilles (nu, nv, 3) : faces avant/arrière + bords."""
    nu, nv, _ = outer.shape
    v = np.vstack([outer.reshape(-1, 3), inner.reshape(-1, 3)])
    fo = grid_faces(nu, nv)
    fi = fo[:, ::-1] + nu * nv
    rim = []
    def idx(i, j): return i * nv + j
    border = [idx(i, 0) for i in range(nu)] + [idx(nu - 1, j) for j in range(1, nv)] + \
             [idx(i, nv - 1) for i in range(nu - 2, -1, -1)] + [idx(0, j) for j in range(nv - 2, 0, -1)]
    for k in range(len(border)):
        a, b = border[k], border[(k + 1) % len(border)]
        rim += [(a, b + nu * nv, b), (a, a + nu * nv, b + nu * nv)]
    return Mesh(v, np.vstack([fo, fi, np.array(rim)]))


# ------------------------------------------------------------------ le corps panné
LUMPS = [(d / np.linalg.norm(d), rng.uniform(0.035, 0.085), rng.uniform(0.06, 0.16))
         for d in rng.normal(size=(11, 3))]
CRUMB_DIRS = rng.normal(size=(18, 3)); CRUMB_DIRS /= np.linalg.norm(CRUMB_DIRS, axis=1, keepdims=True)
CRUMB_PH = rng.uniform(0, 2 * math.pi, 18)
FINE_DIRS = rng.normal(size=(24, 3)); FINE_DIRS /= np.linalg.norm(FINE_DIRS, axis=1, keepdims=True)
FINE_PH = rng.uniform(0, 2 * math.pi, 24)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def face_mask(d):
    """1 dans la zone du visage (avant, -Z), 0 ailleurs."""
    x, y, z = d[..., 0], d[..., 1], d[..., 2]
    return smoothstep(-0.25, -0.6, z) * smoothstep(0.75, 0.45, np.abs(x)) * smoothstep(-0.62, -0.42, y) * smoothstep(0.7, 0.5, y)


def body_point(d):
    """Point de la surface du corps dans la direction unitaire d (tableau (...,3))."""
    d = np.asarray(d, float)
    x, y, z = d[..., 0], d[..., 1], d[..., 2]
    r = 1 / np.sqrt((x / EA) ** 2 + (y / EB) ** 2 + (z / EC) ** 2)
    lump = sum(A * np.exp(-(1 - (d @ u)) / w) for u, A, w in LUMPS)
    crumb = np.mean([np.sin(9.0 * (d @ k) + p) for k, p in zip(CRUMB_DIRS, CRUMB_PH)], axis=0)
    fine = np.mean([np.sin(23.0 * (d @ k) + p) for k, p in zip(FINE_DIRS, FINE_PH)], axis=0)
    fine = (1 - np.abs(fine * 2.2).clip(0, 1)) ** 3          # petites miettes saillantes
    fm = face_mask(d)
    disp = lump * (1 - 0.85 * fm) + (0.05 * crumb + 0.022 * fine) * (1 - 0.55 * fm)
    p = d * (r + disp)[..., None]
    py = p[..., 1]
    soft = np.where(py < FLOOR, FLOOR + (py - FLOOR) * 0.25, py)
    return np.stack([p[..., 0], soft, p[..., 2]], -1)


def make_body():
    nu, nv = 128, 72          # ~18 200 triangles
    th = np.linspace(0, 2 * math.pi, nu, endpoint=False)
    ph = np.linspace(0.0, math.pi, nv)
    TH, PH = np.meshgrid(th, ph, indexing='ij')
    d = np.stack([np.sin(PH) * np.cos(TH), -np.cos(PH), np.sin(PH) * np.sin(TH)], -1)
    v = body_point(d).reshape(-1, 3)
    f = grid_faces(nu, nv, wrap_u=True)[:, ::-1]
    return Mesh(v, f)


def surface_along(dir_vec):
    d = np.asarray(dir_vec, float); d = d / np.linalg.norm(d)
    return body_point(d)


def surface_front(x, y):
    """Point de surface avant (z<0) au-dessus de (x, y) — recherche le long des rayons."""
    d = np.array([x / EA, y / EB, -math.sqrt(max(1 - (x / EA) ** 2 - (y / EB) ** 2, 0.02))])
    for _ in range(25):
        p = surface_along(d)
        d = d + np.array([x - p[0], y - p[1], 0]) * 0.8
    return surface_along(d)


def height_at(x, z):
    """Hauteur du dessus du corps au-dessus de (x, z)."""
    d = np.array([x, 1.0, z])
    for _ in range(25):
        p = surface_along(d)
        d = d + np.array([x - p[0], 0, z - p[2]]) * 0.8
    return float(surface_along(d)[1])


def radius_at(theta, y):
    """Rayon horizontal du corps à la hauteur y, dans la direction theta (x=cos, z=sin)."""
    lo, hi = -0.99, 0.99
    for _ in range(30):
        m = (lo + hi) / 2
        d = np.array([math.cos(theta) * math.sqrt(1 - m * m), m, math.sin(theta) * math.sqrt(1 - m * m)])
        if surface_along(d)[1] < y:
            lo = m
        else:
            hi = m
    p = surface_along(d)
    return math.hypot(p[0], p[2])


# ------------------------------------------------------------------ visage : bouche
def make_smile():
    xs = np.linspace(-0.3, 0.3, 28)
    pts = []
    for x in xs:
        y = -0.29 + 0.13 * (x / 0.3) ** 2
        p = surface_front(x, y)
        n = p / np.linalg.norm(p)
        pts.append(p - n * 0.015)
    rad = 0.06 - 0.022 * (xs / 0.3) ** 2
    return tube(pts, rad, seg=16)


# ------------------------------------------------------------------ accessoires
def make_crown():
    ring_r, thick = 0.64, 0.06
    base = height_at(ring_r, 0) - 0.07
    n = 240
    th = np.linspace(0, 2 * math.pi, n, endpoint=False)
    saw = 1 - np.abs(((th * 5 / (2 * math.pi)) % 1) * 2 - 1)        # 5 pointes
    top = 0.24 + 0.36 * saw ** 1.6
    nv = 8
    outer = np.zeros((n, nv, 3)); inner = np.zeros((n, nv, 3))
    for j in range(nv):
        h = base + top * j / (nv - 1)
        bulge = 0.02 * math.sin(math.pi * j / (nv - 1))
        for k, rr in ((0, ring_r + thick / 2 + bulge), (1, ring_r - thick / 2)):
            arr = outer if k == 0 else inner
            arr[:, j, 0] = np.cos(th) * rr; arr[:, j, 1] = h; arr[:, j, 2] = np.sin(th) * rr
    # anneau fermé : on recolle la couture en dupliquant la première colonne
    outer = np.concatenate([outer, outer[:1]], 0); inner = np.concatenate([inner, inner[:1]], 0)
    band = shell_from_grid(outer, inner)
    rim = torus(ring_r + 0.01, 0.055, 96, 12).tf(t=(0, base + 0.02, 0))
    balls = []
    for i in range(5):
        a = (i + 0.5) / 5 * 2 * math.pi
        balls.append(uv_sphere(0.075, 16, 10).tf(t=(math.cos(a) * ring_r, base + 0.62, math.sin(a) * ring_r)))
    gold = band + rim + join(balls)
    gems = {}
    for name, a in (('GemRed', -math.pi / 2), ('GemBlue', -math.pi / 2 - 2 * math.pi / 5), ('GemGreen', -math.pi / 2 + 2 * math.pi / 5)):
        g = uv_sphere(0.085, 14, 8).tf(np.diag([1, 1.15, 0.6]))
        g = g.tf(rot_y(-a - math.pi / 2), (math.cos(a) * (ring_r + 0.05), base + 0.15, math.sin(a) * (ring_r + 0.05)))
        gems[name] = g
    tilt = rot_z(math.radians(-7))
    out = {'Gold': gold.tf(tilt)}
    for k, g in gems.items():
        out[k] = g.tf(tilt)
    return out


def make_wizard_hat():
    top = height_at(0, 0)
    brim = lathe([(0.0, 0.0), (1.38, -0.02), (1.42, 0.02), (1.32, 0.05), (0.0, 0.05)], 72)
    prof = [(0.82, 0.0), (0.8, 0.12), (0.7, 0.45), (0.56, 0.8), (0.4, 1.15), (0.24, 1.48), (0.1, 1.75), (0.0, 1.85)]
    cone = lathe(prof, 56)
    v = cone.v.copy()
    h = np.clip(v[:, 1] / 1.85, 0, 1)
    v[:, 0] += 0.55 * h ** 2.2       # pointe qui plie
    v[:, 1] -= 0.18 * h ** 3
    cone = Mesh(v, cone.f)
    band = lathe([(0.84, 0.06), (0.86, 0.1), (0.85, 0.24), (0.82, 0.28), (0.78, 0.28), (0.78, 0.06)], 64)
    tip = np.array([0.55, 1.85 - 0.18, 0])
    star = make_star(0.2, 0.09, 0.07).tf(t=tip + np.array([0.06, 0.1, 0]))
    place = lambda m: m.tf(rot_z(math.radians(-10)), (0, top - 0.32, 0))
    return {'Accent': place(brim + cone), 'Gold': place(band), 'Glow': place(star)}


def make_star(R, r, depth):
    pts = []
    for i in range(10):
        a = math.pi / 2 + i * math.pi / 5
        rr = R if i % 2 == 0 else r
        pts.append((math.cos(a) * rr, math.sin(a) * rr))
    pts = np.array(pts)
    v = [(0, 0, -depth), (0, 0, depth)]
    for x, y in pts:
        v.append((x, y, 0))
    f = []
    for i in range(10):
        a, b = 2 + i, 2 + (i + 1) % 10
        f += [(0, b, a), (1, a, b)]
    return Mesh(v, f)


def make_nightcap():
    top = height_at(0, 0)
    cuff = torus(0.86, 0.13, 72, 14).tf(t=(0, top - 0.25, 0))
    t = np.linspace(0, 1, 40)
    path = np.stack([0.7 * t ** 2.2 + 0.05 * t, top - 0.2 + 1.05 * t - 0.75 * t ** 3, 0.12 * t], -1)
    rad = 0.82 * (1 - t) ** 1.1 + 0.07
    cap = tube(path, rad, seg=40)
    pom = lumpy_ball(0.2, seed=3).tf(t=path[-1] + np.array([0.08, -0.08, 0]))
    return {'Accent': cap, 'White': cuff + pom}


def lumpy_ball(r, seed=1):
    m = uv_sphere(1, 28, 18)
    rr = np.random.default_rng(seed)
    dirs = rr.normal(size=(9, 3)); dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
    k = 1 + 0.08 * np.mean([np.sin(7 * (m.v @ dd) + i) for i, dd in enumerate(dirs)], axis=0)
    return Mesh(m.v * (r * k)[:, None], m.f)


def make_helmet():
    """Casque de chevalier : calotte qui épouse le corps, ouverte devant le visage, + nasal et cimier."""
    nu, nv = 120, 30
    th = np.linspace(0, 2 * math.pi, nu, endpoint=False)
    outer = np.zeros((nu, nv, 3)); inner = np.zeros((nu, nv, 3))
    for i, a in enumerate(th):
        front = max(0.0, -math.sin(a))            # 1 devant (-Z)
        low = -0.38 + 0.9 * smooth01(front)       # bord bas : 0.52 devant, -0.38 derrière
        for j in range(nv):
            el = low + (0.999 - low) * (j / (nv - 1)) ** 0.9
            ce = math.sqrt(max(1 - el * el, 1e-6))
            d = np.array([math.cos(a) * ce, el, math.sin(a) * ce])
            p = surface_along(d); n = p / np.linalg.norm(p)
            outer[i, j] = p + n * 0.16
            inner[i, j] = p + n * 0.07
    outer = np.concatenate([outer, outer[:1]], 0); inner = np.concatenate([inner, inner[:1]], 0)
    dome = shell_from_grid(outer, inner)
    # rebord + nasal
    rim_pts = outer[:, 0]
    rim = tube(np.vstack([rim_pts, rim_pts[:1]]), 0.06, seg=10, caps=False)
    nasal_top = surface_front(0, 0.56); nasal_bot = surface_front(0, 0.12)
    ns = [nasal_top + (nasal_bot - nasal_top) * s for s in np.linspace(0, 1, 8)]
    ns = [p - p / np.linalg.norm(p) * -0.2 for p in ns]
    nasal = tube(ns, 0.07, seg=10, squash=0.5)
    metal = dome + rim + nasal
    t = np.linspace(0, 1, 36)
    yt = height_at(0, 0)
    plume_path = np.stack([np.zeros_like(t), yt + 0.25 + 0.35 * np.sin(math.pi * t) - 0.25 * t, -0.35 + 1.3 * t], -1)
    plume = tube(plume_path, 0.16 + 0.06 * np.sin(t * 14) ** 2 - 0.1 * t, seg=18, squash=0.55)
    return {'Metal': metal, 'Plume': plume}


def smooth01(x):
    x = min(max(x, 0), 1)
    return x * x * (3 - 2 * x)


def make_horns():
    acc, tip = [], []
    for side in (-1, 1):
        t = np.linspace(0, 1, 30)
        base = surface_along([side * 0.5, 0.85, 0.05])
        path = np.stack([base[0] + side * (0.32 * t + 0.25 * t ** 2), base[1] + 0.75 * t - 0.12 * t ** 3, base[2] - 0.18 * t ** 2], -1)
        rad = 0.2 * (1 - t) ** 0.9 + 0.015 + 0.012 * np.sin(t * 40) * (1 - t)
        cut = 22
        acc.append(tube(path[:cut + 1], rad[:cut + 1], seg=18))
        tip.append(tube(path[cut:], rad[cut:], seg=18))
    return {'Accent': join(acc), 'Bone': join(tip)}


def feather(length, width, thick=0.04):
    m = uv_sphere(1, 20, 12)                     # plume verticale (plan XY), fine en Z
    m = m.tf(rot_z(math.pi / 2))                 # axe de révolution -> X
    return m.tf(np.diag([length / 2, width / 2, thick])).tf(t=(length / 2, 0, 0))


def make_wings():
    parts = []
    for side in (-1, 1):
        root = np.array([side * 0.55, 0.3, 0.72])
        rows = [(1.35, 0.42, 25), (1.1, 0.34, 5), (0.85, 0.3, -15), (0.62, 0.26, -35), (0.42, 0.22, -55)]
        for k, (L, W, ang) in enumerate(rows):
            f = feather(L, W).tf(rot_z(math.radians(ang)))
            f = f.tf(rot_y(math.radians(-25)), (0, 0, 0.03 * k))
            if side < 0:
                f = Mesh(f.v * np.array([-1, 1, 1]), f.f[:, ::-1])
            parts.append(f.tf(t=root))
    return {'Accent': join(parts)}


def make_halo():
    top = height_at(0, 0)
    return {'Glow': torus(0.72, 0.085, 96, 14).tf(rot_x(math.radians(-8)), (0, top + 0.55, 0.05))}


def make_cape():
    nu, nv = 44, 34
    u = np.linspace(-1, 1, nu); vv = np.linspace(0, 1, nv)
    outer = np.zeros((nu, nv, 3)); inner = np.zeros((nu, nv, 3))
    for i, uu in enumerate(u):
        for j, w in enumerate(vv):
            a = math.pi / 2 + uu * 1.05                     # demi-tour à l'arrière (+Z)
            y = 0.62 - 1.55 * w
            r_body = radius_at(a, max(min(y, 0.9), -0.8)) if y > -0.85 else radius_at(a, -0.8)
            r = r_body + 0.1 + 0.35 * w ** 1.4 + 0.07 * math.sin(uu * math.pi * 3.5) * w
            p = np.array([math.cos(a) * r, y, math.sin(a) * r])
            outer[i, j] = p
            n = np.array([math.cos(a), 0, math.sin(a)])
            inner[i, j] = p - n * 0.05
    cloth = shell_from_grid(outer, inner)
    t = np.linspace(-1, 1, 40)
    collar = np.stack([np.cos(math.pi / 2 + t * 1.1) * (radius_at(math.pi / 2, 0.6) + 0.12), np.full_like(t, 0.64),
                       np.sin(math.pi / 2 + t * 1.1) * (radius_at(math.pi / 2, 0.6) + 0.12)], -1)
    gold = tube(collar, 0.09, seg=12)
    for s in (-1, 1):
        gold = gold + uv_sphere(0.13, 16, 10).tf(t=collar[0 if s < 0 else -1])
    return {'Accent': cloth, 'Gold': gold}


def make_sunglasses():
    parts = []
    for side in (-1, 1):
        cx, cy = 0.38 * side, 0.28
        nu, nv = 26, 18
        outer = np.zeros((nu, nv, 3)); inner = np.zeros((nu, nv, 3))
        for i, uu in enumerate(np.linspace(-1, 1, nu)):
            for j, w in enumerate(np.linspace(-1, 1, nv)):
                # carré -> disque, mélangé au carré : verres aux coins arrondis
                du, dw = uu * math.sqrt(1 - w * w / 2), w * math.sqrt(1 - uu * uu / 2)
                su, sw = 0.45 * uu + 0.55 * du, 0.45 * w + 0.55 * dw
                x = cx + su * 0.33; y = cy + sw * 0.21 * (1 - 0.25 * max(su * side, 0))
                p = surface_front(x, y)
                n = p / np.linalg.norm(p)
                outer[i, j] = p + n * 0.3
                inner[i, j] = p + n * 0.25
        parts.append(shell_from_grid(outer, inner))
        # branche vers l'oreille
        a0 = surface_front(cx + side * 0.33, cy); n0 = a0 / np.linalg.norm(a0)
        start = a0 + n0 * 0.27
        ear = surface_along([side * 1.0, 0.3, 0.1]); ear = ear + ear / np.linalg.norm(ear) * 0.05
        t = np.linspace(0, 1, 14)[:, None]
        mid = (start + ear) / 2 + np.array([side * 0.25, 0.02, 0])
        path = (1 - t) ** 2 * start + 2 * (1 - t) * t * mid + t ** 2 * ear
        parts.append(tube(path, 0.035, seg=8))
    b0 = surface_front(-0.05, 0.36); b1 = surface_front(0.05, 0.36)
    nb = b0 / np.linalg.norm(b0)
    br = [b0 + nb * 0.3 + (b1 - b0) * s + np.array([0, 0.03 * math.sin(math.pi * s), 0]) for s in np.linspace(-1.2, 2.2, 10)]
    parts.append(tube(br, 0.035, seg=8))
    return {'Dark': join(parts)}


def make_headphones():
    top = height_at(0, 0)
    t = np.linspace(0, math.pi, 50)
    side_r = radius_at(0, 0.15) + 0.2
    band = np.stack([np.cos(t) * (side_r + 0.02), 0.15 + np.sin(t) * (top + 0.18 - 0.15), np.zeros_like(t)], -1)
    dark = tube(band, 0.075, seg=12, squash=0.7)
    glow = Mesh()
    for s in (-1, 1):
        cup = lathe([(0.0, -0.18), (0.38, -0.18), (0.44, -0.12), (0.46, 0.06), (0.4, 0.14), (0.0, 0.16)], 36)
        cup = cup.tf(rot_z(-s * math.pi / 2), (s * (side_r - 0.02), 0.15, 0))
        dark = dark + cup
        glow = glow + torus(0.3, 0.05, 48, 10).tf(rot_z(math.pi / 2), (s * (side_r + 0.14), 0.15, 0))
    return {'Dark': dark, 'Glow': glow}


def make_cheese():
    nu = nv = 30
    outer = np.zeros((nu, nv, 3)); inner = np.zeros((nu, nv, 3))
    ang = math.radians(20)
    for i, uu in enumerate(np.linspace(-1, 1, nu)):
        for j, w in enumerate(np.linspace(-1, 1, nv)):
            x0, z0 = uu * 0.8, w * 0.8
            x = x0 * math.cos(ang) - z0 * math.sin(ang); z = x0 * math.sin(ang) + z0 * math.cos(ang)
            rr = math.hypot(x, z)
            lim = 0.9
            if rr > lim:          # au-delà du dessus : le fromage retombe
                k = lim / rr
                xs, zs = x * k, z * k
                y = height_at(xs, zs) - (rr - lim) * 1.6
                rad = radius_at(math.atan2(zs, xs), y) + 0.03
                x, z = xs / lim * rad, zs / lim * rad
            else:
                y = height_at(x, z)
            outer[i, j] = (x, y + 0.08, z)
            inner[i, j] = (x, y + 0.02, z)
    slab = shell_from_grid(outer, inner)
    drips = []
    for a in (0.4, 1.7, 2.9, 4.1, 5.3):
        p0 = None
        pts = []
        for y in np.linspace(0.55, 0.05 + 0.25 * math.sin(a * 3), 10):
            r = radius_at(a, y) + 0.04
            pts.append((math.cos(a) * r, y, math.sin(a) * r))
        drips.append(tube(pts, np.linspace(0.07, 0.05, 10), seg=10))
    return {'Cheese': slab + join(drips)}


def make_band(y0=0.6, h=0.26, tails=False, tilt=0.1):
    """Bandeau épais qui suit la tête : plus haut devant (au-dessus des yeux), plus bas derrière."""
    n = 160
    th = np.linspace(0, 2 * math.pi, n, endpoint=False)
    nv = 9
    outer = np.zeros((n, nv, 3)); inner = np.zeros((n, nv, 3))
    for i, a in enumerate(th):
        yc = y0 - tilt * math.sin(a)          # sin(a) < 0 devant (-Z) : bandeau plus haut devant
        for j in range(nv):
            u = j / (nv - 1)
            y = yc - h / 2 + h * u
            r = radius_at(a, y)
            bul = 0.13 + 0.06 * math.sin(math.pi * u) ** 0.6   # épaisseur + bords arrondis
            outer[i, j] = (math.cos(a) * (r + bul), y, math.sin(a) * (r + bul))
            inner[i, j] = (math.cos(a) * (r - 0.05), y, math.sin(a) * (r - 0.05))
    outer = np.concatenate([outer, outer[:1]], 0); inner = np.concatenate([inner, inner[:1]], 0)
    # ordre des lignes inversé : normales du bandeau vers l'extérieur
    out = {'Accent': shell_from_grid(outer[:, ::-1], inner[:, ::-1])}
    if tails:
        yb = y0 - tilt
        rb = radius_at(math.pi / 2, yb)
        knot = lumpy_ball(0.22, seed=5).tf(np.diag([1, 0.85, 0.75]), (0.0, yb, rb + 0.2))
        rib = []
        for s in (-1, 1):
            t = np.linspace(0, 1, 18)
            path = np.stack([s * (0.1 + 0.38 * t), yb - 0.08 - 0.75 * t, rb + 0.24 + 0.25 * t + 0.06 * np.sin(t * 7)], -1)
            rib.append(tube(path, 0.15 * (1 - 0.25 * t), seg=12, squash=0.4))
        out['Accent'] = out['Accent'] + knot + join(rib)
    return out


# ------------------------------------------------------------------ assemblage + export GLB
ROLE_PREVIEW = {
    'Skin': (0.87, 0.61, 0.24), 'Dark': (0.08, 0.08, 0.1), 'Gold': (1.0, 0.78, 0.2), 'GemRed': (1, 0.16, 0.27),
    'GemBlue': (0.16, 0.59, 1), 'GemGreen': (0.24, 0.9, 0.47), 'Accent': (0.45, 0.25, 0.8), 'Glow': (1, 0.9, 0.31),
    'White': (0.98, 0.98, 0.98), 'Metal': (0.69, 0.71, 0.75), 'Plume': (0.82, 0.12, 0.16), 'Bone': (0.94, 0.9, 0.82),
    'Cheese': (1, 0.8, 0.2),
}


def vertex_normals(m):
    v, f = m.v, m.f
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    n = np.zeros_like(v)
    for k in range(3):
        np.add.at(n, f[:, k], fn)
    ln = np.linalg.norm(n, axis=1, keepdims=True); ln[ln == 0] = 1
    return n / ln


def weld(m, eps=1e-5):
    key = np.round(m.v / eps).astype(np.int64)
    _, idx, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    f = inv.reshape(-1)[m.f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    return Mesh(m.v[idx], f)


def write_glb(parts, path):
    bin_chunks, buffer_views, accessors, meshes, nodes, materials = [], [], [], [], [], []
    offset = 0
    mat_index = {}

    def add_view(data, target):
        nonlocal offset
        pad = (-len(data)) % 4
        bin_chunks.append(data + b'\x00' * pad)
        buffer_views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(data), 'target': target})
        offset += len(data) + pad
        return len(buffer_views) - 1

    for name, role, m in parts:
        m = weld(m)
        nrm = vertex_normals(m).astype(np.float32)
        pos = m.v.astype(np.float32)
        idx = m.f.astype(np.uint32).reshape(-1)
        bv_p = add_view(pos.tobytes(), 34962)
        bv_n = add_view(nrm.tobytes(), 34962)
        bv_i = add_view(idx.tobytes(), 34963)
        accessors.append({'bufferView': bv_p, 'componentType': 5126, 'count': len(pos), 'type': 'VEC3',
                          'min': pos.min(0).tolist(), 'max': pos.max(0).tolist()})
        accessors.append({'bufferView': bv_n, 'componentType': 5126, 'count': len(nrm), 'type': 'VEC3'})
        accessors.append({'bufferView': bv_i, 'componentType': 5125, 'count': len(idx), 'type': 'SCALAR'})
        if role not in mat_index:
            r, g, b = ROLE_PREVIEW.get(role, (0.8, 0.8, 0.8))
            materials.append({'name': role, 'pbrMetallicRoughness': {'baseColorFactor': [r, g, b, 1], 'metallicFactor': 0.0, 'roughnessFactor': 0.8}})
            mat_index[role] = len(materials) - 1
        meshes.append({'name': name, 'primitives': [{'attributes': {'POSITION': len(accessors) - 3, 'NORMAL': len(accessors) - 2},
                                                      'indices': len(accessors) - 1, 'material': mat_index[role]}]})
        nodes.append({'name': name, 'mesh': len(meshes) - 1})

    gltf = {
        'asset': {'version': '2.0', 'generator': 'steal-a-nugget/tools/nugget3d'},
        'scene': 0, 'scenes': [{'name': 'NuggetKit', 'nodes': [len(nodes)]}],
        'nodes': nodes + [{'name': 'NuggetKit', 'children': list(range(len(nodes)))}],
        'meshes': meshes, 'materials': materials, 'accessors': accessors, 'bufferViews': buffer_views,
        'buffers': [{'byteLength': offset}],
    }
    js = json.dumps(gltf, separators=(',', ':')).encode()
    js += b' ' * ((-len(js)) % 4)
    binary = b''.join(bin_chunks)
    glb = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binary))
    glb += struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(binary), 0x004E4942) + binary
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(glb)


def main():
    kit = [('Body', 'Skin', make_body()), ('Smile', 'Dark', make_smile())]
    groups = {
        'Crown': make_crown(), 'WizardHat': make_wizard_hat(), 'Nightcap': make_nightcap(),
        'KnightHelmet': make_helmet(), 'Horns': make_horns(), 'Wings': make_wings(), 'Halo': make_halo(),
        'Cape': make_cape(), 'Sunglasses': make_sunglasses(), 'Headphones': make_headphones(), 'Cheese': make_cheese(),
        'Headband': make_band(0.7, 0.3), 'NinjaBand': make_band(0.77, 0.32, tails=True), 'Bandana': make_band(0.74, 0.36, tails=True),
    }
    for acc, roles in groups.items():
        for role, m in roles.items():
            kit.append((acc, role, m))
    parts = [(f'{acc}__{role}', role, m) for acc, role, m in kit]
    report = []
    for name, _, m in parts:
        tris = len(m.f)
        assert tris <= MAX_TRIS, f'{name} : {tris} triangles (> {MAX_TRIS})'
        assert np.isfinite(m.v).all(), f'{name} : sommets invalides'
        report.append((name, tris))
    write_glb(parts, OUT_GLB)

    body = weld(make_body())
    bmin, bmax = body.v.min(0), body.v.max(0)
    center, size = (bmin + bmax) / 2, bmax - bmin
    v3 = lambda a: f'Vector3.new({a[0]:.4f}, {a[1]:.4f}, {a[2]:.4f})'
    OUT_LUAU.write_text(f"""--!strict
-- Généré par tools/nugget3d/generate.py : ne pas modifier à la main.
-- Mesures du kit 3D (ReplicatedStorage.NuggetKit) pour un nugget de taille 1.
return {{
	BodySize = {v3(size)}, -- taille du MeshPart Body__Skin
	BodyCenter = {v3(center)}, -- centre du MeshPart par rapport à l'origine du nugget
	Ellipsoid = Vector3.new({EA}, {EB}, {EC}), -- forme de base (le visage s'y appuie)
	HalfHeight = {-bmin[1]:.4f}, -- de l'origine au sol
}}
""")
    total = sum(t for _, t in report)
    print(f'{OUT_GLB.relative_to(ROOT)} : {len(parts)} pièces, {total} triangles, {OUT_GLB.stat().st_size // 1024} Ko')
    for name, t in report:
        print(f'  {name:26s} {t:6d}')


if __name__ == '__main__':
    main()
