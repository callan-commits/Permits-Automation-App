"""
Add a new aerial imagery capture to the app (or remove one). No app code changes are needed.

    pip install "pyvips[binary]"
    python3 scripts/add_imagery.py path/to/SPA_AWP_10_MARS1_GDA20_Nov_04_2026.zip
    python3 scripts/add_imagery.py imagery.jpg --date 2027-02-10 --source "SPA AWP 10 MARS2"
    python3 scripts/add_imagery.py --remove 2026-11-04

Input: a zip holding the image and its world file, or the image itself with its world file beside it
(.jpg + .jgw/.wld, .tif + .tfw/.wld, .png + .pgw/.wld). The imagery must be GDA2020 / MGA zone 55 and
north-up (no rotation in the world file).

What it does:
  1. Cuts the image into 512 px JPEG tiles at <out>/<id>/{z}/{y}/{x}.jpg (libvips "google" layout),
     leaving out wholly black tiles (outside the flight area), plus <id>/tiles.json listing the tiles
     that exist. <id> is the capture date (YYYY-MM-DD), so each capture has its own folder.
  2. Adds the capture to the manifest (<out>/imagery.json), which the app reads on every load.
     The newest capture becomes "Site imagery – latest" unless the manifest pins a default (--pin).

Options:
  --date YYYY-MM-DD   capture date (otherwise read from the file name, e.g. "Nov_04_2026")
  --source TEXT       dataset / supplier shown in the map attribution (otherwise from the file name)
  --out DIR           imagery folder (default: public/imagery in this repo)
  --url URL           where the tiles will be served from, if not next to the manifest
                      (e.g. https://<user>.github.io/<imagery-repo>/2027-02-10/); the tiles are
                      still written to --out/<id>/ for you to upload there
  --manifest FILE     manifest to update (default: <out>/imagery.json)
  --pin               make this capture the default instead of the newest one
  --replace           replace a capture that already has this date
  --force             skip the coordinate-system check (only if you know it's MGA2020 zone 55)
  --remove ID         delete a capture's folder and manifest entry (git history still keeps it)
"""
import argparse, json, os, re, shutil, sys, tempfile, zipfile

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
IMAGE_EXT = ('.jpg', '.jpeg', '.tif', '.tiff', '.png')
WORLD_EXT = {'.jpg': ('.jgw', '.jpgw', '.wld'), '.jpeg': ('.jgw', '.jpegw', '.wld'), '.tif': ('.tfw', '.tifw', '.wld'),
             '.tiff': ('.tfw', '.tiffw', '.wld'), '.png': ('.pgw', '.pngw', '.wld')}
MONTHS = {m: i + 1 for i, m in enumerate(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'])}
# Rough MGA zone 55 easting / northing range for Victoria and southern NSW: catches imagery in another grid.
E_RANGE, N_RANGE = (100_000, 900_000), (5_500_000, 6_400_000)


def fail(msg):
    sys.exit(f'Error: {msg}')


def date_from_name(name):
    n = name.lower()
    m = re.search(r'(20\d\d)[-_.]?([01]\d)[-_.]?([0-3]\d)', n)
    if m:
        return f'{m[1]}-{m[2]}-{m[3]}'
    m = re.search(r'([a-z]{3})[a-z]*[-_ ]?([0-3]?\d)[-_ ,]+(20\d\d)', n)  # Nov_04_2026
    if m and m[1] in MONTHS:
        return f'{m[3]}-{MONTHS[m[1]]:02d}-{int(m[2]):02d}'
    m = re.search(r'([0-3]?\d)[-_ ]?([a-z]{3})[a-z]*[-_ ]?(20\d\d)', n)  # 04_Nov_2026
    if m and m[2] in MONTHS:
        return f'{m[3]}-{MONTHS[m[2]]:02d}-{int(m[1]):02d}'
    return None


def source_from_name(name):
    # Up to "_GDA…" or a date such as "_Nov_04_2026" (but not a word like "MARS1").
    stem = re.split(r'[_ -]GDA|[_ -](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[_ -]?[0-3]?\d[_ -]+20\d\d', os.path.splitext(name)[0], flags=re.I)[0]
    return stem.replace('_', ' ').strip() or None


def load_manifest(path):
    if not os.path.exists(path):
        return {'captures': []}
    with open(path) as f:
        m = json.load(f)
    m.setdefault('captures', [])
    return m


def save_manifest(path, m):
    m['captures'].sort(key=lambda c: c['date'], reverse=True)
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    with open(path, 'w') as f:
        json.dump(m, f, indent=2)
        f.write('\n')


def folder_size(path):
    total = count = 0
    for root, _, files in os.walk(path):
        for f in files:
            total += os.path.getsize(os.path.join(root, f))
            count += 1
    return total, count


def find_image(src, work):
    if src.lower().endswith('.zip'):
        with zipfile.ZipFile(src) as z:
            z.extractall(work)
        found = [os.path.join(r, f) for r, _, fs in os.walk(work) for f in fs if f.lower().endswith(IMAGE_EXT)]
        if len(found) != 1:
            fail(f'expected one image in the zip, found {len(found)}: {", ".join(os.path.basename(p) for p in found) or "none"}')
        return found[0]
    if not src.lower().endswith(IMAGE_EXT):
        fail('give a .zip, or a .jpg / .tif / .png image with its world file beside it')
    return src


def read_world(image):
    stem, ext = os.path.splitext(image)
    for wext in WORLD_EXT[ext.lower()]:
        for cand in (stem + wext, stem + wext.upper()):
            if os.path.exists(cand):
                vals = [float(v) for v in open(cand).read().split()]
                if len(vals) != 6:
                    fail(f'{os.path.basename(cand)} should hold 6 numbers')
                return vals
    fail(f'no world file found beside {os.path.basename(image)} (looked for {", ".join(WORLD_EXT[ext.lower()])})')


def check_crs(image, force):
    """Look for a .prj or .aux.xml beside the image and make sure it says GDA2020 / MGA zone 55."""
    stem = os.path.splitext(image)[0]
    texts = []
    for cand in (stem + '.prj', image + '.aux.xml', stem + '.aux.xml'):
        if os.path.exists(cand):
            texts.append(open(cand, errors='ignore').read())
    if not texts:
        print('Note: no .prj file found, so the coordinate system can\'t be checked; it must be GDA2020 / MGA zone 55.')
        return
    t = ' '.join(texts).upper()
    ok = ('2020' in t or '7855' in t) and ('55' in t)
    if not ok and not force:
        fail('the .prj doesn\'t look like GDA2020 / MGA zone 55. The app only uses that grid. Reproject first, or use --force if you\'re sure.')


def remove(args, manifest_path):
    m = load_manifest(manifest_path)
    before = len(m['captures'])
    m['captures'] = [c for c in m['captures'] if c['id'] != args.remove]
    if len(m['captures']) == before:
        fail(f'no capture {args.remove} in {manifest_path}')
    if m.get('default') == args.remove:
        del m['default']
    save_manifest(manifest_path, m)
    folder = os.path.join(args.out, args.remove)
    if os.path.isdir(folder):
        shutil.rmtree(folder)
    print(f'Removed capture {args.remove}. Git history still holds its tiles; the published site no longer will.')


def main():
    p = argparse.ArgumentParser(description='Add an aerial imagery capture to the app.')
    p.add_argument('source_file', nargs='?')
    p.add_argument('--date')
    p.add_argument('--source', dest='label')
    p.add_argument('--out', default=os.path.join(REPO, 'public', 'imagery'))
    p.add_argument('--url')
    p.add_argument('--manifest')
    p.add_argument('--pin', action='store_true')
    p.add_argument('--replace', action='store_true')
    p.add_argument('--force', action='store_true')
    p.add_argument('--remove')
    args = p.parse_args()
    manifest_path = args.manifest or os.path.join(args.out, 'imagery.json')
    if args.remove:
        return remove(args, manifest_path)
    if not args.source_file:
        p.error('give the imagery zip or image (or --remove ID)')

    import pyvips  # only needed for tiling

    name = os.path.basename(args.source_file)
    date = args.date or date_from_name(name)
    if not date or not re.fullmatch(r'20\d\d-[01]\d-[0-3]\d', date):
        fail('couldn\'t read the capture date from the file name: give it with --date YYYY-MM-DD')
    label = args.label or source_from_name(name)
    cid = date
    out = os.path.join(args.out, cid)
    m = load_manifest(manifest_path)
    if any(c['id'] == cid for c in m['captures']) or os.path.exists(out):
        if not args.replace:
            fail(f'a capture dated {date} already exists. Use --replace to overwrite it.')

    work = tempfile.mkdtemp()
    try:
        image = find_image(args.source_file, work)
        a, d, b, e, c, f = read_world(image)  # x size, rotation, rotation, -y size, x, y of the top-left pixel centre
        if abs(b) > 1e-9 or abs(d) > 1e-9:
            fail('the world file has rotation terms: the app needs north-up imagery.')
        if a <= 0 or e >= 0:
            fail('unexpected world file (pixel sizes should be +x, -y).')
        if abs(a + e) / a > 0.001:
            fail(f'pixels aren\'t square ({a} x {-e} m); the app assumes square pixels.')
        check_crs(image, args.force)
        img = pyvips.Image.new_from_file(image, access='sequential')
        left, top = c - a / 2, f - e / 2
        right, bottom = left + img.width * a, top + img.height * e
        if not (E_RANGE[0] < left < E_RANGE[1] and N_RANGE[0] < bottom < top < N_RANGE[1]) and not args.force:
            fail(f'the image sits at E {left:.0f}, N {top:.0f}, which isn\'t in MGA zone 55 around Victoria. Check its coordinate system (or --force).')
        if img.bands not in (1, 3):
            img = img[:3] if img.bands >= 3 else img[0]
        print(f'Tiling {name}: {img.width:,} x {img.height:,} px at {a * 100:.2f} cm, E {left:.0f}-{right:.0f}, N {bottom:.0f}-{top:.0f} ...')
        tmp_out = out + '.tmp'
        shutil.rmtree(tmp_out, ignore_errors=True)
        os.makedirs(args.out, exist_ok=True)
        img.dzsave(tmp_out, layout='google', tile_size=512, overlap=0, background=[0], suffix='.jpg[Q=80,optimize_coding,strip]')
    finally:
        shutil.rmtree(work, ignore_errors=True)
    # libvips also writes a blank tile and its metadata: not needed.
    for junk in (os.path.join(tmp_out, 'blank.png'), os.path.join(tmp_out, 'vips-properties.xml'), os.path.join(args.out, 'vips-properties.xml')):
        if os.path.exists(junk):
            os.remove(junk)
    tiles = {}
    for z in sorted((d for d in os.listdir(tmp_out) if d.isdigit()), key=int):
        tiles[z] = sorted([int(y), int(os.path.splitext(x)[0])] for y in os.listdir(os.path.join(tmp_out, z)) for x in os.listdir(os.path.join(tmp_out, z, y)))
    with open(os.path.join(tmp_out, 'tiles.json'), 'w') as fh:
        json.dump(tiles, fh, separators=(',', ':'))
    shutil.rmtree(out, ignore_errors=True)
    os.replace(tmp_out, out)

    entry = {
        'id': cid, 'date': date, **({'source': label} if label else {}),
        'url': args.url if args.url else f'{cid}/',
        'width': img.width, 'height': img.height, 'pixel': a,
        'left': round(left, 6), 'top': round(top, 6),
        'tileSize': 512, 'maxZoom': max(int(z) for z in tiles),
    }
    m['captures'] = [x for x in m['captures'] if x['id'] != cid] + [entry]
    if args.pin:
        m['default'] = cid
    save_manifest(manifest_path, m)

    size, count = folder_size(out)
    total, _ = folder_size(args.out)
    newest = max(x['date'] for x in m['captures'])
    print(json.dumps(entry, indent=1))
    print(f'\nAdded capture {cid}: {count:,} files, {size / 1e6:.0f} MB in {out}')
    print(f'Shown as: {"Site imagery – latest" if (m.get("default") or newest) == cid else "Site imagery – " + date} (manifest: {manifest_path})')
    if not args.url:
        print(f'All imagery in {args.out}: {total / 1e6:.0f} MB. GitHub Pages sites are limited to 1 GB, and every capture')
        print('committed stays in the repo\'s history for good. The repo is public: anyone can view and download the imagery.')
        print('Next: git add public/imagery && git commit -m "Imagery: add ' + cid + '" && git push (to main, or via a pull request).')
    else:
        print(f'Next: upload {out} so its files are served at {args.url}, then commit the manifest.')


if __name__ == '__main__':
    main()
