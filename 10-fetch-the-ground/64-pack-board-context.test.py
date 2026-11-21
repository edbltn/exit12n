"""The distant context uses measured samples and retains the photo's bounds."""
import gzip
import json
import numpy as np
from pack_board_context import pack_board_context

def test_context_preserves_source_extent_and_samples(tmp_path):
    values=np.arange(80,dtype='<i2').reshape(8,10)
    meta={'width':10,'height':8,'bbox':[0,0,10,8],'cellLonDeg':1,'cellLatDeg':1,'cellEastM':2,'cellNorthM':3,'heightsFile':'heights-middle.f32','int16':{'file':'heights-middle.i16','scale':.01,'offset':0,'noData':-32768},'orthoWebFile':'ortho-middle-web.jpg'}
    (tmp_path/'heights-middle.json').write_text(json.dumps(meta));(tmp_path/'heights-middle.i16.gz').write_bytes(gzip.compress(values.tobytes()))
    (tmp_path/'heights.json').write_text(json.dumps({'coarserFiles':[]}))
    pack_board_context(tmp_path)
    out=json.loads((tmp_path/'heights-board.json').read_text());raw=np.frombuffer(gzip.decompress((tmp_path/'heights-board.i16.gz').read_bytes()),dtype='<i2').reshape(out['height'],out['width'])
    assert out['bbox']==meta['bbox'] and out['orthoWebFile']==meta['orthoWebFile']
    assert raw.tolist()==values[np.ix_([2,6],[1,5,8])].tolist()
    assert json.loads((tmp_path/'heights.json').read_text())['coarserFiles']==['heights-board.json']
