"""Remove off-board packed trees and buildings without changing retained geometry."""
from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Callable

import numpy as np
from measure_in_local_metres import point_in_polygons

Keep = Callable[[float, float], bool]


def clip_tree_table(rows: np.ndarray, scales: list[float], keep: Keep) -> np.ndarray:
    """Use the same decoded tree positions the viewer uses for its board test."""
    return rows[np.array([keep(float(r[0]) * scales[0], float(r[1]) * scales[1]) for r in rows], dtype=bool)].copy()


def clip_building_table(raw: np.ndarray, spans: list[list], keep: Keep) -> tuple[np.ndarray, list[list]]:
    """Keep entire buildings by their decoded vertex mean, and rebase their offsets."""
    chunks: list[np.ndarray] = []
    kept: list[list] = []
    offset_out = 0
    for offset, count, roof_count, ox, oy, oz, scale in spans:
        part = raw[offset:offset + count]
        if len(part) != count:
            raise ValueError("building span exceeds its packed vertices")
        if not count:
            continue
        xy = (part[:, :2].astype(np.float64) * scale + [ox, oy]).astype(np.float32)
        x, y = xy.mean(axis=0, dtype=np.float64)
        if keep(float(x), float(y)):
            chunks.append(part.copy())
            kept.append([offset_out, count, roof_count, ox, oy, oz, scale])
            offset_out += count
    return (np.concatenate(chunks) if chunks else np.empty((0, 3), dtype='<i2')), kept


def compact_packed_structures(out: Path, region_file: Path) -> dict[str, int]:
    """Compact Exit 12N's packed web assets, leaving source tables and other areas alone."""
    region = json.loads(region_file.read_text())
    easement, board = region['easement']['outlines'], region['neighbourhood']['outlines']
    def keep(x: float, y: float) -> bool:
        return point_in_polygons((x, y), easement) or point_in_polygons((x, y), board)

    tree_meta_path = out / 'trees-web.json'
    tree_meta = json.loads(tree_meta_path.read_text())
    tree_path = out / (tree_meta['file'] + '.gz')
    tree_raw = np.frombuffer(gzip.decompress(tree_path.read_bytes()), dtype='<i2')
    fields = len(tree_meta['fields'])
    if tree_raw.size != tree_meta['count'] * fields:
        raise ValueError('tree table size does not match its metadata')
    trees = clip_tree_table(tree_raw.reshape(-1, fields), tree_meta['scales'], keep)

    building_meta_path = out / 'buildings-web.json'
    building_meta = json.loads(building_meta_path.read_text())
    building_path = out / (building_meta['file'] + '.gz')
    building_raw = np.frombuffer(gzip.decompress(building_path.read_bytes()), dtype='<i2')
    if building_raw.size != building_meta['vertexCount'] * 3:
        raise ValueError('building table size does not match its metadata')
    buildings, spans = clip_building_table(building_raw.reshape(-1, 3), building_meta['spans'], keep)

    # Calculate all outputs before replacing files, so malformed input cannot leave a partial crop.
    tree_bytes = trees.astype('<i2', copy=False).tobytes()
    building_bytes = buildings.astype('<i2', copy=False).tobytes()
    tree_meta['count'] = len(trees)
    building_meta['vertexCount'] = len(buildings)
    building_meta['spans'] = spans
    tree_path.write_bytes(gzip.compress(tree_bytes, mtime=0))
    building_path.write_bytes(gzip.compress(building_bytes, mtime=0))
    tree_meta_path.write_text(json.dumps(tree_meta, separators=(',', ':')))
    building_meta_path.write_text(json.dumps(building_meta, separators=(',', ':')))
    # When raw siblings exist (development / repacking), keep them consistent with their gzip files.
    for path, data in ((out / tree_meta['file'], tree_bytes), (out / building_meta['file'], building_bytes)):
        if path.exists():
            path.write_bytes(data)
    return {'trees': len(trees), 'buildings': len(spans), 'buildingVertices': len(buildings)}
