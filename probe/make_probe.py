"""Ace mic probe v1: a boot that slides over the phone's bottom edge and carries sound
from the spot the tip touches into the phone's bottom mic, while blocking room noise.

Print it upside down (open pocket on the bed, tip up): no supports needed.
Run:  python3 make_probe.py   (needs: pip install trimesh manifold3d numpy)
Edit SIZES below for another phone or case. All numbers in mm.
"""
import numpy as np, trimesh
from manifold3d import Manifold, CrossSection, JoinType

SIZES = {                     # name: (phone width, phone thickness) including any case
    'bare-iphone':  (71.8, 8.3),   # iPhone 15 / 16 / Pro with no case
    'slim-case':    (75.0, 11.0),
    'rugged-case':  (78.0, 14.0),
}
CLEAR  = 0.4    # gap each side between phone and boot (tighten to 0.3 for TPU)
WALL   = 2.0    # boot wall
SLEEVE = 16.0   # how far the boot slides up the phone
FLOOR  = 4.0    # floor under the phone's bottom edge
PLEN_D = 1.6    # depth of the sound channel under the mic grille
PLEN_W = 4.0    # channel width (across the phone's thickness)
USB_HALF = 6.5  # keep the channel clear of the charge port (port half width + margin)
CORNER = 7.0    # keep the channel this far from the phone's corner
TUBE_L = 38.0   # tube from floor to bell
TUBE_OD, TUBE_ID = 10.0, 5.0
BELL_D, BELL_ID, BELL_RIM = 9.0, 18.0, 2.0   # bell depth, mouth inside diameter, rim width
SEG = 96

def box(x, y, z, cx=0, cy=0, z0=0):
    return Manifold.cube([x, y, z]).translate([cx - x / 2, cy - y / 2, z0])

def cyl(h, r1, r2=None, z0=0, cx=0, cy=0):
    return Manifold.cylinder(h, r1, r1 if r2 is None else r2, SEG).translate([cx, cy, z0])

def rbox(x, y, z, r, z0=0):
    cs = CrossSection.square([x - 2 * r, y - 2 * r], center=True).offset(r, JoinType.Round, 2.0, SEG)
    return Manifold.extrude(cs, z).translate([0, 0, z0])

def probe(W, T):
    iw, it = W + 2 * CLEAR, T + 2 * CLEAR            # pocket
    ow, ot = iw + 2 * WALL, it + 2 * WALL            # outside
    # Built tip-down: z=0 is the bell rim, the phone goes in from the top.
    zf = BELL_D + TUBE_L                             # bottom of floor
    zp = zf + FLOOR                                  # top of floor = phone edge
    x0, x1 = USB_HALF, iw / 2 - CORNER               # channel under the mic grille
    xm = (x0 + x1) / 2
    boot = rbox(ow, ot, FLOOR + SLEEVE, min(WALL + it / 2 - 0.5, 4.0), zf)
    pocket = rbox(iw, it, SLEEVE + 1, min(it / 2 - 0.2, 3.0), zp)
    chan = rbox(x1 - x0, PLEN_W, PLEN_D + 0.01, PLEN_W / 2 - 0.01, zp - PLEN_D).translate([xm, 0, 0])
    tube = cyl(TUBE_L + 1, TUBE_OD / 2, z0=BELL_D - 0.5, cx=xm)
    # tube meets the floor with a small fillet-like cone so it doesn't snap off
    root = cyl(6, TUBE_OD / 2, TUBE_OD / 2 + 4, z0=zf - 6 + 0.01, cx=xm)
    bell_out = cyl(BELL_D, BELL_ID / 2 + BELL_RIM, TUBE_OD / 2, z0=0, cx=xm)
    body = boot + tube + root + bell_out
    bore = cyl(zp - BELL_D + 0.5, TUBE_ID / 2, z0=BELL_D - 0.5, cx=xm)   # tube bore up into the channel
    bell_in = cyl(BELL_D + 0.01, BELL_ID / 2, TUBE_ID / 2, z0=-0.005, cx=xm)
    body = body - pocket - chan - bore - bell_in
    # Raised dot on the outside marks the mic side ("dot goes under the mic grille").
    dot = Manifold.sphere(1.4, 32).translate([xm, -ot / 2, zf + (FLOOR + SLEEVE) / 2])
    body = body + dot
    return body

def to_mesh(m, flip):
    g = m.to_mesh()
    mesh = trimesh.Trimesh(vertices=np.asarray(g.vert_properties)[:, :3], faces=np.asarray(g.tri_verts), process=True)
    if flip:   # print orientation: open pocket on the bed, tip up
        mesh.apply_transform(trimesh.transformations.rotation_matrix(np.pi, [1, 0, 0]))
        mesh.apply_translation([0, 0, -mesh.bounds[0][2]])
    return mesh

if __name__ == '__main__':
    import os, sys
    out = os.path.dirname(os.path.abspath(__file__))
    for name, (W, T) in SIZES.items():
        m = probe(W, T)
        mesh = to_mesh(m, True)
        path = os.path.join(out, f'ace-mic-probe-{name}.stl')
        mesh.export(path)
        print(name, 'watertight', mesh.is_watertight, 'size mm', np.round(mesh.extents, 1), 'volume cm3', round(mesh.volume / 1000, 1), '->', os.path.basename(path))
