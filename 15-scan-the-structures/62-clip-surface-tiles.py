"""Drop packed street tiles wholly outside the Exit 12N board's bounding box."""
from __future__ import annotations

import gzip
import json
from pathlib import Path

import numpy as np


def clip_tiles(vertices: np.ndarray, indices: np.ndarray, meta: dict, bounds: tuple[float, float, float, float], lines: bool):
    """Retain whole intersecting tiles, preserving their delta-coded vertex/index payloads."""
    w, s, e, n = bounds
    vs, ix, tiles = [], [], []
    counts = {name: 0 for name in meta['classes']}
    vo = io = 0
    for tile in meta['tiles']:
        v = vertices[tile['vertexOffset']:tile['vertexOffset'] + tile['vertexCount']]
        i = indices[tile['indexOffset']:tile['indexOffset'] + tile['indexCount']]
        if len(v) != tile['vertexCount'] or len(i) != tile['indexCount'] or len(i) % 3:
            raise ValueError('surface tile exceeds its packed buffers')
        if not len(v):
            continue
        # The renderer accumulates coordinates with 16-bit wrapping from each tile origin.
        xy = np.cumsum(v[:, :2], axis=0, dtype=np.int64).astype('<i2').astype(np.float64) / 100
        xy += tile['origin'][:2]
        lo, hi = xy.min(axis=0), xy.max(axis=0)
        if hi[0] < w or lo[0] > e or hi[1] < s or lo[1] > n:
            continue
        first = np.cumsum(i[::3], dtype=np.uint64) % 65536
        if len(first) and int(first.max()) >= len(v):
            raise ValueError('surface tile index exceeds its vertices')
        codes = v[first.astype(np.int64), 3].astype(np.int64)
        if lines:
            codes //= 2
        for code in np.unique(codes):
            if code < 0 or code >= len(meta['classes']):
                raise ValueError('surface tile has an unknown class')
            counts[meta['classes'][int(code)]] += int(np.count_nonzero(codes == code))
        vs.append(v.copy()); ix.append(i.copy())
        tiles.append({**tile, 'vertexOffset': vo, 'indexOffset': io})
        vo += len(v); io += len(i)
    output = {**meta, 'tiles': tiles, 'vertexCount': vo, 'triangleCount': io // 3, 'trianglesByClass': counts}
    return (np.concatenate(vs) if vs else np.empty((0, 4), dtype='<i2'),
            np.concatenate(ix) if ix else np.empty(0, dtype='<u2'), output)


def compact_surface_tiles(out: Path, region_file: Path, stems=('surfaces-ground', 'surfaces-lines')) -> dict[str, int]:
    region = json.loads(region_file.read_text())
    points = [point for ring in region['neighbourhood']['outlines'] + region['easement']['outlines'] for point in ring]
    if not points:
        raise ValueError('board has no extent')
    xy = np.asarray(points, dtype=float)
    lo, hi = xy.min(axis=0), xy.max(axis=0)
    bounds = (float(lo[0]), float(lo[1]), float(hi[0]), float(hi[1]))
    result = {}
    for stem in stems:
        path = out / (stem + '.json')
        if not path.exists():
            continue
        meta = json.loads(path.read_text())
        vp, ip = out / (meta['vertexFile'] + '.gz'), out / (meta['indexFile'] + '.gz')
        vraw = np.frombuffer(gzip.decompress(vp.read_bytes()), dtype='<i2')
        iraw = np.frombuffer(gzip.decompress(ip.read_bytes()), dtype='<u2')
        if vraw.size != meta['vertexCount'] * 4 or iraw.size != meta['triangleCount'] * 3:
            raise ValueError(f'{stem} buffers do not match their metadata')
        v, i, updated = clip_tiles(vraw.reshape(-1, 4), iraw, meta, bounds, stem == 'surfaces-lines')
        vb, ib = v.astype('<i2', copy=False).tobytes(), i.astype('<u2', copy=False).tobytes()
        vp.write_bytes(gzip.compress(vb, mtime=0)); ip.write_bytes(gzip.compress(ib, mtime=0))
        path.write_text(json.dumps(updated, separators=(',', ':')))
        for raw_path, data in ((out / meta['vertexFile'], vb), (out / meta['indexFile'], ib)):
            if raw_path.exists():
                raw_path.write_bytes(data)
        result[stem] = len(updated['tiles'])
    return result
