import numpy as np
from clip_surface_tiles import clip_tiles


def test_keeps_crossing_tile_and_rebases_packed_offsets():
    # The first tile is outside. The second starts outside but reaches into the board.
    vertices=np.array([[0,0,0,0],[100,0,0,0],[0,100,0,0], [0,0,0,1],[400,0,0,1],[0,400,0,1]],dtype='<i2')
    indices=np.array([0,1,2, 0,1,2],dtype='<u2')
    meta={'classes':['road','walk'],'tiles':[{'origin':[-20,0,0],'vertexOffset':0,'vertexCount':3,'indexOffset':0,'indexCount':3},
          {'origin':[-2,0,0],'vertexOffset':3,'vertexCount':3,'indexOffset':3,'indexCount':3}]}
    v,i,out=clip_tiles(vertices,indices,meta,(0,0,10,10),False)
    assert v.tolist()==vertices[3:].tolist()
    assert i.tolist()==[0,1,2]
    assert out['tiles'][0]['vertexOffset']==0 and out['tiles'][0]['indexOffset']==0
    assert out['vertexCount']==3 and out['triangleCount']==1
    assert out['trianglesByClass']=={'road':0,'walk':1}


def test_delta_coordinate_wrap_is_decoded_before_bounding():
    # 32760 + 20 wraps to -32756: the first and second points straddle zero in local coordinates.
    vertices=np.array([[32760,0,0,0],[20,0,0,0],[0,100,0,0]],dtype='<i2')
    indices=np.array([0,1,2],dtype='<u2')
    meta={'classes':['road'],'tiles':[{'origin':[0,0,0],'vertexOffset':0,'vertexCount':3,'indexOffset':0,'indexCount':3}]}
    _,_,out=clip_tiles(vertices,indices,meta,(-1,-1,1,1),False)
    assert len(out['tiles'])==1


def test_line_classes_account_for_side_bits():
    vertices=np.array([[0,0,0,3],[100,0,0,3],[0,100,0,3]],dtype='<i2')
    indices=np.array([0,1,2],dtype='<u2')
    meta={'classes':['white','yellow'],'tiles':[{'origin':[0,0,0],'vertexOffset':0,'vertexCount':3,'indexOffset':0,'indexCount':3}]}
    _,_,out=clip_tiles(vertices,indices,meta,(-1,-1,10,10),True)
    assert out['trianglesByClass']=={'white':0,'yellow':1}
