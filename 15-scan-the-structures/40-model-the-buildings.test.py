import numpy as np
from model_the_buildings import triangulate_polygon


def test_triangulation_covers_a_wall_with_a_hole_and_faces_outward():
    # a vertical wall in the x-z plane facing -y (counter-clockwise seen from -y), with a window
    outer = [(0, 0, 0), (10, 0, 0), (10, 0, 6), (0, 0, 6)]
    hole = [(4, 0, 2), (4, 0, 4), (6, 0, 4), (6, 0, 2)]
    tris = triangulate_polygon([np.array(outer, float), np.array(hole, float)])
    assert tris.shape[1] == 3 and len(tris) % 3 == 0
    t = tris.reshape(-1, 3, 3)
    area = 0.5 * np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1).sum()
    assert abs(area - (60 - 4)) < 1e-6
    normals = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    assert (normals[:, 1] < 0).all()
