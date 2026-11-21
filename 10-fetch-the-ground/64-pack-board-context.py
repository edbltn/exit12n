"""Pack measured distant terrain at about 8 m, retaining the source photo's extent."""
import gzip
import json
from pathlib import Path
import numpy as np


def pack_board_context(folder: Path, stride: int = 4) -> bool:
    """Keep nearest source samples on a coarse grid; the inner terrain remains unchanged."""
    source = folder / 'heights-middle.json'
    if not source.exists():
        return False
    meta = json.loads(source.read_text())
    packed = folder / (meta['int16']['file'] + '.gz')
    if not packed.exists():
        return False
    original = np.frombuffer(gzip.decompress(packed.read_bytes()), dtype='<i2').reshape(meta['height'], meta['width'])
    height, width = [(size + stride - 1) // stride for size in original.shape]
    rows = np.minimum(original.shape[0]-1, ((np.arange(height)+.5)*original.shape[0]/height).astype(int))
    cols = np.minimum(original.shape[1]-1, ((np.arange(width)+.5)*original.shape[1]/width).astype(int))
    values = original[np.ix_(rows, cols)]
    for key in ('cellLonDeg', 'cellEastM'):
        meta[key] *= original.shape[1] / width
    for key in ('cellLatDeg', 'cellNorthM'):
        meta[key] *= original.shape[0] / height
    meta.update(width=width, height=height, heightsFile='heights-board.f32')
    meta['int16']['file'] = 'heights-board.i16'
    (folder / 'heights-board.i16.gz').write_bytes(gzip.compress(values.tobytes(), mtime=0))
    (folder / 'heights-board.json').write_text(json.dumps(meta, separators=(',', ':')) + '\n')
    inner = folder / 'heights.json'
    fine = json.loads(inner.read_text())
    fine['coarserFiles'] = ['heights-board.json']
    inner.write_text(json.dumps(fine, separators=(',', ':')))
    return True
