"""
Cut the site aerial imagery into the tile pyramid the app serves (public/imagery/site/).

    pip install "pyvips[binary]"
    python3 scripts/tile_site_imagery.py path/to/imagery.zip   (or the .jpg, with its .jgw beside it)

The imagery is one JPEG in GDA2020 / MGA zone 55 with a world file. The output is 512 px JPEG tiles at
{z}/{y}/{x}.jpg (libvips "google" layout: level 0 is the whole image in one tile; each level doubles the
resolution up to the full-resolution level), with tiles that are wholly black (outside the flight area)
left out, plus tiles.json listing the tiles that exist so the app never asks for a missing one.

After re-tiling, update SITE_IMAGERY in src/map/basemaps.ts with the printed values.
"""
import json, os, shutil, sys, tempfile, zipfile
import pyvips

src = sys.argv[1]
out = os.path.join(os.path.dirname(__file__), '..', 'public', 'imagery', 'site')
work = tempfile.mkdtemp()
if src.endswith('.zip'):
    with zipfile.ZipFile(src) as z:
        z.extractall(work)
    jpg = next(os.path.join(work, f) for f in os.listdir(work) if f.lower().endswith(('.jpg', '.jpeg')))
else:
    jpg = src
world = [float(v) for v in open(os.path.splitext(jpg)[0] + '.jgw').read().split()]
img = pyvips.Image.new_from_file(jpg, access='sequential')
shutil.rmtree(out, ignore_errors=True)
os.makedirs(os.path.dirname(out), exist_ok=True)
img.dzsave(out, layout='google', tile_size=512, overlap=0, background=[0], suffix='.jpg[Q=80,optimize_coding,strip]')
# libvips also writes a blank tile and its metadata (next to the output folder): not needed.
for p in (os.path.join(out, 'blank.png'), os.path.join(out, 'vips-properties.xml'), os.path.join(os.path.dirname(out), 'vips-properties.xml')):
    if os.path.exists(p):
        os.remove(p)
tiles = {}
for z in sorted(os.listdir(out), key=int):
    tiles[z] = sorted([int(y), int(os.path.splitext(x)[0])] for y in os.listdir(os.path.join(out, z)) for x in os.listdir(os.path.join(out, z, y)))
json.dump(tiles, open(os.path.join(out, 'tiles.json'), 'w'), separators=(',', ':'))
print(json.dumps({
    'width': img.width, 'height': img.height, 'pixel': world[0], 'pixelY': -world[3],
    'left': world[4] - world[0] / 2, 'top': world[5] - world[3] / 2,
    'maxZoom': max(int(z) for z in tiles), 'tiles': sum(len(v) for v in tiles.values()),
}, indent=1))
