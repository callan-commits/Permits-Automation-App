# GPP Automation System

*Prototype app for preparing ground-penetration permits on rail jobs. The repository is named Permits-Automation-App.*

An app intended to automate the civil engineering ground penetration permit process on rail jobs.

**Open the app:** https://callan-commits.github.io/Permits-Automation-App/ in **Microsoft Edge** or **Google Chrome** (the survey folder needs one of these).

**Version:** shown at the bottom right of the app. See [CHANGELOG.md](CHANGELOG.md) for what each version contains and which are marked known good (✅). Each known-good version is kept on a `known-good/vX.Y.Z` branch.

The live app asks search engines not to index it (`noindex`), even though the repository is public.
## Setting up the survey folder (v1.0.0)

Surveys aren't uploaded each time. The app reads them straight from a SharePoint folder that's synced to each user's computer. Survey files are never uploaded or published, and never changed.

**Once, for the job (SharePoint):**
1. Make a folder for the surveys in the job's SharePoint or Teams site, e.g. `GPP Automation/Surveys`.
2. Put the current utility surveys (`.12daz`, `.12da`, `.dwg`, `.dxf`) directly in it, one file per survey.
3. Make a subfolder named **Feature survey** for the feature survey (ground levels, for depths).
4. Optionally, make a **Superseded** subfolder for old revisions. The app ignores every subfolder except Feature survey.
5. Give everyone who uses the app read access, and the person who updates the surveys edit access.

**Once, for each person:**
1. Open the folder in SharePoint and click **Sync**, or **Add shortcut to My files**, so it appears in File Explorer under the Acciona OneDrive.
   - Optionally, right-click it in File Explorer and choose **Always keep on this device**, so updates load without a download pause.
2. Open the app and click **Choose survey folder…** under **Surveys**. Pick that folder (the folder itself, not OneDrive as a whole), then allow the browser to view its files.

**Each visit:** the app reopens the same folder and shows the surveys ticked last time. If the browser asks again, click **Open surveys** and allow it; recent Edge and Chrome versions offer "Allow on every visit".

**When a new revision arrives:**
1. Replace the old file in the folder (or move the old one to Superseded) and add the new one.
2. OneDrive syncs it to everyone, and the app loads it next time it opens, or when **Refresh** then **Show ticked surveys** is pressed.
3. Changed files are marked **Updated**, and new files **New**.
4. Saved owners and types carry over to the new revision, even if the file is renamed. They're matched by each service's layer, name and position; services that were re-surveyed or moved are left blank to be checked.

## Current status (v1.0.0)

Working:

- **Surveys** (top of the side panel): the survey folder's files as a ticklist.
  - Tick utility surveys, pick a feature survey (or None), and press **Show ticked surveys**: new or changed files are opened and unticked ones closed. The ticks are remembered for next visit.
  - Each file shows its date and size, with **New** or **Updated** since it was last shown. **Refresh** reads the folder again; **Change folder…** picks another.
  - Formats: `.dwg` (via [LibreDWG](https://www.gnu.org/software/libredwg/) compiled to WebAssembly), ASCII `.dxf`, and 12d Model `.12daz` / `.12da`. There's no Open button or drag-and-drop: surveys come from the folder only.
  - **12d files:**
    - Each 12d model becomes a layer, and each string's attributes become its object data. Owner, service type and QL are read from `OWNER` / `TYPE` / `QUALITY_LEVEL`, or VicTrack's `VT_UTL_OWNER` etc.
    - Lines keep their 3D levels, and arcs, circles and single-point strings are drawn. A positive 12d radius is a clockwise arc.
    - Per-vertex survey attributes are skipped, so even very large exports open quickly. They're streamed: unzipped and decoded in the background, a piece at a time.
- **Several surveys at once**: tick several; they're shown together, and schedules, permits and printouts cover all of them. The Layers section lists the surveys shown, each with ✕ to stop showing it (which also unticks it). Layers of the same name in different surveys show as one layer. A clicked object shows which survey it came from. Saved owners and types follow each service, so they apply whatever a survey is shown with, and carry over to its next revision.
- **Display over aerial imagery**: the map runs in MGA2020 Zone 55 (EPSG:7855), the only grid the app uses; there is no grid selector. Drawing coordinates are never altered. The **Imagery** menu offers:
  - **Site imagery – latest (25 Nov 2026)**, the default: the newest of the project's aerial captures, served with the app (now the 7 cm SPA AWP 10 MARS1 monthly site-wide capture of 25 Nov 2026, about 4.5 × 4.5 km around the site; outside the flight area the map is dark). The 4 Nov 2026 capture is still listed. It moves to a new capture as soon as one is added. When there are several captures, each is also listed by date, so older imagery can be shown.
  - **Esri World Imagery**, reprojected to fit.
  - **None** (dark background).
- **Side panel**, top to bottom:
  - **Surveys:** the survey folder's ticklist (see above).
  - **Boxes:** a card per work area.
  - **Selected feature:** details of the utility clicked on the map, in a framed box.
  - **Layers:** collapsed until clicked. It shows the survey file and its extent, the layer list and the feature survey's layers. Colours follow the CAD layer colours, with toggles, a filter and a feature count. Layers that are off or frozen in the drawing start hidden.
- **CAD objects drawn**: lines, polylines (including arcs and bulges, and 3D polylines with levels), arcs, circles, ellipses, splines, points, text/MTEXT, block inserts with attributes (nested), hatches, solids and dimensions.
- **Draw work areas ("boxes")**:
  - **▭ Box** draws a rectangle square to the screen (click two corners).
  - **⬠ Free-form** draws any shape. Click each corner, then finish by clicking the first corner, double-clicking or pressing Enter. Backspace undoes a corner.
  - Work areas show bright green with a 40% fill (a white dashed edge when selected).
  - Select a box to edit it: drag inside to move it, drag a corner to reshape it, click an edge to add a corner, and Alt+click a corner to remove it. Shapes whose edges cross are rejected.
  - The box card shows area, perimeter, extents, bearing, centre and every corner in MGA (with **Copy corners**). **Services within 10 m** is collapsed until clicked.
- **Rotate the map**: use the rotation box (type degrees, or ±15° buttons), **North up**, **Align to box** (puts the selected box's long side left to right), **right-click and drag** on the map (the map turns with the pointer, around the centre of the view; the box shows the angle to 0.1°), Alt+Shift+drag, or a two-finger twist. The north arrow always shows grid north.
- **Service register** (**Services…** in the Layers panel): each layer's service type, owner and overhead flag.
  - Values come from object data where present (OWNER / SERVICE / QL attributes or `KEY=VALUE` XDATA), otherwise they're guessed from the layer name (e.g. `GAS-MULTINET` → Gas, Multinet Gas; `OH`, `OVERHEAD`, `AERIAL` → overhead).
  - Unknowns are highlighted for you to fill in. Edits last for the session; **Save owners & types…** at the foot of the schedule keeps the owners and types in that browser for any drawing using the same layer names.
  - Owner abbreviations are recognised (Metro Trains Melbourne → shown as MTM; UE → United Energy, SEW → South East Water…).
  - Overhead services are drawn dashed.
- **Box schedule**: for each box, every service within 10 m (box card summary, plus **Open schedule** for the full table):
  - **RL**: at each crossing of the box outline, or at the service's closest point if it doesn't cross. **Distance** is horizontal from the box outline (0 m if crossing or inside).
  - **Columns**, left to right: ID, Service type, Owner, QL, Distance, Offset, RL, Surface / depth, Include, Details / layer.
  - **Offset**: tick to show the service's offset from the box on the printout, as a measurement.
  - **Delete ticked**: tick rows in the ID column and delete them from this box's schedule. That takes away the row, its callout on the printout and its marker on the map. The service itself stays in the survey, on the map and in the permit check. **Restore deleted** brings them back. Deletions apply to that box only, for the session. It's ticked by default when the service triggers a permit (its owner has a rule and it's within the rule's distance) or is within 1 m. Services that cross the box or lie inside it have no offset.
  - Under the RL, its source is noted in a word or two (e.g. "interpolated" from the line's 3D levels). Under the surface, the depth and how the surface was found go on one line, e.g. "Depth 1.198 · interpolated"; hover for the full detail.
  - **RLs**, best source first: the line's own 3D levels interpolated at that exact point, the object's elevation, an RL attribute, then a nearby "RL 12.345" text label. The source is shown, and a level of exactly 0 counts as not set.
  - "~" marks levels not surveyed to QL-A, as on existing markups.
  - Pits and other block symbols are treated as one item.
  - Unknown owner, type or RL is highlighted. Type over any value to correct it, or untick to leave a service off. Edits last for the session only (see **Saving** below).
  - **Saving:** nothing is saved automatically, and the survey file is never changed. At the foot of the schedule, **Save owners & types…** asks first, then keeps only owners and service types (for this survey, and for layers set under **Services…**) in this browser, to be filled in next time. RLs, surfaces, Include, offset ticks, splits, banks and groups are never saved.
  - **Saved data** (a small link in the status bar, or **Saved data…** at the foot of a schedule) lists every save with its date and time, newest first:
    - which surveys it covers, how many owner/type entries and layer settings it holds, and whether it's **in use** (the newest save of a survey is what's filled in) or replaced by a later save;
    - **Details** shows the owners and types it holds;
    - **Delete** removes one save, and the previous save of that survey applies again; **Delete all saves…** clears everything. Owners and types on screen are updated to match. Other edits, like RLs, stay.
    - Saves no longer in use are kept as history, up to 30.
  - Saves are kept in **this browser only** (its local storage). Nothing is sent anywhere, so each person (and each browser) has their own saves, and clearing the browser's site data removes them.
  - **Joined services:** pieces of one service that meet end to end are joined into one row and one S number.
    - Pieces join when their ends meet within 1 cm on the same layer, with the same owner, type and QL; a QL change keeps them apart.
    - At a branch, only the straight-on pair is joined.
    - Nothing is moved: RLs still come from each piece's own levels.
    - **Split** / **Re-join** in the schedule undo or redo a join.
    - **QL sections (potholes):** a section of better QL within a service (e.g. a QL-A pothole on a QL-B cable) doesn't split it. The QL-B parts either side stay one service with one callout; the QL-A section gets its own callout.
  - **Banks of parallel services:** cables or conduits laid together (e.g. 4 electrical conduits in one trench) get one row and one callout, e.g. **4x Jemena Elec**, at the shallowest of them.
    - Found per box, within its 10 m zone. Two services run together where, every 0.5 m along one, the other is within **150 mm** and heading the same way (within **15°**). Both are measured locally, so services that curve together still match.
    - They must run together for at least **2 m** and for **80%** of the length either has in the zone, so services that only cross, touch or briefly pass close aren't grouped.
    - Neighbours chain into a bank, so a bank can be wider than 150 mm. A bank wider than **1.0 m** is split at its widest gap.
    - Only the same type and QL chain. The bank is called out once per owner: unknown-owner cables in a VicTrack bank print as a yellow **7x [insert service] Signalling** next to **5x VicTrack Signalling**. Entering the owner on the bank row applies it to every member.
    - **Split** a bank, or **Take out** one member (under **Members**); **Re-group** puts them back.
    - **Group by hand:** tick services in the ID column and press **Group ticked** to call them out together; **Ungroup** undoes it.
  - **Drain obverts:** an obvert running along an invert (80% of its length within 0.3 m) is left out, and the invert is used.
  - Map markers (S1, S2…) show where each RL applies, with a dashed line showing the gap for services that don't cross. While a schedule is open, the markers are for that box.
  - **The schedule opens in a floating panel**, so the map stays usable alongside it. The map shifts so the box isn't hidden behind the panel. Drag the panel by its title bar and resize it from the bottom-right corner; it reopens where you left it. **⧉ Pop out** moves it into its own browser window (e.g. on a second screen). Edits and **Show on map** clicks there update the app, and **Back to app** docks it again. The browser must allow pop-ups for the site.
  - Layers can be marked **not a service** in the Services table (survey points, fences, contours…).
- **Depths** (the feature survey, picked under **Surveys**):
  - **What it reads:** a feature survey DWG/DXF (or 12d) with levels across the site. Levels come from 3D points, spot-height blocks (RL/LEVEL attribute or insertion level) and 3D string vertices. Level text is used only if there are hardly any 3D levels.
  - **Layers:** layers named like inverts, pipes, cables, overhead wires or roofs are left out by default. Every layer can be ticked or unticked under **Feature survey** in the Layers section.
  - **Surface at a callout point:**
    1. a surveyed level within 0.30 m;
    2. otherwise linear interpolation on the TIN, if the triangle's 3 points are all within 5 m;
    3. otherwise an inverse-distance-weighted average of the nearest ≤6 levels within 5 m, if there are at least 3;
    4. otherwise flagged "[find manually]".
  - **Depth** = surface − RL. Callouts read owner/type, RL, Surface and Depth, and go at the crossing with the smallest depth.
  - **By hand:** a surface can be typed into the schedule.
  - **Map:** the levels aren't drawn; they're only used for surfaces and depths.
  - Logic in `src/analysis/surface.ts`; test data from `scripts/make_feature_survey_dxf.py`.
- **Permits** (**Permit rules** in the toolbar): the permit cheat sheet is built into the app (`src/permits/builtInRules.ts`); there is no spreadsheet import. Rules can be edited in the app, kept in that browser only, with **Reset to built-in rules**. To change a rule for everyone, edit `builtInRules.ts`.
  - A rule can apply to **any owner** (`*`, including unknown owners), to **underground** or **overhead** assets only, and to certain **service types** only (e.g. `Elec`; a service of unknown type still counts).
  - Built-in rules (16 Dec 2026):

    | Owner | Applies to | Within | Permit |
    |---|---|---|---|
    | MTM / Metro Trains Melbourne | all | 2 m | NAE |
    | VicTrack | all | 5 m | PTW |
    | Jemena, Zinfra, Powercor | underground power | 2 m | VESI |
    | Jemena, Zinfra | overhead | 6.4 m | VESI |
    | Any owner | overhead | 6.4 m | WVOP |
    | Melbourne Water | all | 5 m | PTW |
    | APA (gas transmission) | gas | 3 m | ATWP (Authority To Work Permit) |
    | Mobil (fuel pipeline) | all | 3 m | TPWA (Third Party Works Authorisation) |
    | AusNet (gas transmission) | gas | 3 m | PTW (Permit to Work) |

  - A permit is required when a box is within the trigger distance (horizontally, inclusive) of any asset of that owner. Crossing or inside counts as 0 m.
  - Every service counts, including overhead ones.
  - Alternative owner names are separated by "/" (e.g. `MTM/Metro Trains Melbourne`), and known abbreviations match.
  - Each box card shows the required permits. The schedule explains each trigger (owner, distance, rule, ID) and lists every rule with its nearest asset.
- **BYDA** (on each box card): checks SmarterWX (Before You Dig Australia) for a valid enquiry covering the box, and lodges one from the box if there isn't.
  - **Sign in** with a SmarterWX **API key** (Client ID + Client Secret), not your username and password. BYDA must first approve your account or email domain for API access; then generate the key in SmarterWX under *Developer tools → API keys*. The key is kept in memory until the app is closed or reloaded, never saved; **Sign out** forgets it sooner.
  - **Check:** downloads the enquiries your key can see (lodged in the last 200 days, with their outlines) and checks which cover the whole box. An enquiry is taken as valid for 28 days after lodgement, or until its auto-renew date if later. SmarterWX has no expiry date on an enquiry; each asset owner prints its own validity on its plans, so check those.
  - **Lodge:** when no valid enquiry covers the box, **Lodge a new enquiry…** asks for the enquiry type and activities, job dates (and optional auto-renew), road reserve / private property, the site address (suburb, state and postcode must match the box), who the work is for, a reference (the box name) and notes. The job site is the box outline. The details are checked by SmarterWX first (a dry run, using no credit), then the enquiry is lodged.
  - Calls go straight from your browser to `smarterwx.byda.com.au`. Code: `src/byda/` and `src/ui/bydaDialog.ts`.
- **A3 printout at 1:300** (**A3 printout** on a box card): a PDF centred on the box, using the map's rotation, imagery and visible layers.
  - **Offset measurements**: for each service ticked under *Offset* in the schedule, a PDF distance measurement from the box outline to the service's closest point, calibrated to the sheet's 1:300 scale. In Bluebeam, PDF-XChange or Acrobat, drag either end and the length updates by itself. It's drawn as those editors draw their own: pure black, no background or outline, with the length beside the line on a connector (a short leg from the line's middle, then an underline beneath the text). Line, arrows, connector and text are one markup and move together.
  - **Editable callouts**: standard PDF callout annotations, like those made in Bluebeam or Acrobat, with a coloured leader and an open arrow. There is one per service: at its shallowest crossing (highest RL) if it crosses the box, otherwise at its closest point. Each callout reads "[owner] [asset type]", e.g. "VicTrack Comms", then "RL: ~45.100 QLB" (or "RL: [insert RL]"). The owner and type come from the survey, or from what was entered in the box's schedule against each S number.
    - Services with no owner read "[insert service]".
    - Callouts still to complete are highlighted yellow; the rest are white.
  - **Callout layout**: callouts sit on a ring (an ellipse) around the work area, in the same clock order as their arrow tips, so leaders don't cross. Busy areas first enlarge the ring, then use a second ring out to the sheet edge. A final pass swaps or nudges callouts to remove any remaining crossings, and any leader running under another box. Boxes never overlap each other, the work area, another arrow tip, the legend, the north arrow or the scale bar.
  - The work area is an editable polygon: bright green, filled, at 40% opacity (the same as on the map).
  - **Legend** (top right, left of the north arrow): an editable text box with a bold "Legend" title, and below it an editable "[insert excavation]" box with a swatch in the work area's colour.
  - The page is calibrated, so PDF measuring tools read metres at 1:300.
  - North arrow, scale bar and footer (source, datum, scale, date).
  - Imagery is stored as JPEG and linework as PNG, so line colours stay exact.
  - **Overheads plan**: a separate PDF with just the overhead services. The services plan leaves them out.
  - Text labels stay upright at any map rotation.
- **Inspect**: click any utility to see its layer, object type, handle, block, length and levels, plus all its non-graphical data (see below).
- **Utility metadata is kept** with every object:
  - **Block attributes by tag** (e.g. `OWNER`, `PIT_ID`, `RL_LID`), including invisible ones. They're attached to the symbol's geometry and labels, so clicking a pit shows them all.
  - **Extended entity data (XDATA)**, with `KEY=VALUE` strings split into fields.
  - **Extension dictionary records (XRECORD)**.
  - **Levels**: 3D polyline and line vertex levels, plus the elevation of polylines, points, circles and block insertion points.
  - **Linetype**, when it's set on the object itself.
- **Privacy**: everything runs in the browser, so survey files are never uploaded anywhere.

## Running it

The live site above is rebuilt automatically whenever `main` changes (see `.github/workflows/deploy-pages.yml`; progress is shown in the repo's **Actions** tab).

To run it locally instead (e.g. while developing), you need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev        # then open http://localhost:5173
```

Choose a folder of surveys under **Surveys** (any local folder works for testing). A synthetic test survey (invented geometry near Caulfield) is kept in `tests/data/` for the automated tests; it is not published with the app.

Other commands:

```bash
npm test           # unit tests (CAD conversion, geometry, coordinate transforms)
npm run build      # static production build in dist/ (this is what gets published)
npm run sample     # regenerate the sample DXF (needs: pip install ezdxf)
```

To run the tests against your own DWG files, put them in `tests/fixtures/`. That folder is git-ignored, so client data stays out of the repo.

## How it fits together

```
src/
  cad/
    worker.ts      Web Worker: LibreDWG (WASM) reads DWG/DXF off the main thread; 12d files go to twelveD.ts
    twelveD.ts     12d ASCII reader (.12da / .12daz): streamed unzip + UTF-16/UTF-8 decode, line parser
    convert.ts     CAD entities -> simple lines/polygons/points/text in drawing coordinates
    aci.ts         AutoCAD colour index -> hex
    loader.ts      Main-thread wrapper around the worker
  geo/crs.ts       MGA2020 / MGA94 definitions, GDA94->GDA2020 transform, sanity checks
  map/
    basemaps.ts    Imagery sources: site captures from public/imagery/imagery.json, Esri World Imagery
    utilityLayer.ts  Styling, layer visibility, CAD-scaled text labels
    boxTool.ts     Draw / select / move / delete boxes
  analysis/geometry.ts  Box dimensions, polygon-to-line distances, nearby utilities
  ui/panels.ts     Sidebar panels
  main.ts          App wiring
```

## Large drawings

Surveys with 100,000+ objects stay responsive:

- **Merged drawing.** Geometry is merged into a few thousand map objects (by layer, colour and area) and drawn as one image that slides while you pan.
- **Level of detail.** Small symbols, such as survey points, pits and hatches, appear once they're a couple of pixels across. Ordinary lines are always drawn.
- **Labels on demand.** Text labels are created only for the area in view, once they're big enough to read (up to 4,000 at a time, largest first).
- **Spatial index.** Clicks and offset checks look only at nearby objects.

Benchmark: on a synthetic survey with 104,000 objects (`python3 scripts/make_stress_dxf.py`), panning takes about 1–3 ms per frame, with a 0.05–0.2 s redraw after each move. Most of the load time is the DWG/DXF parsing, which runs in the background with progress shown.

## Notes and limitations

- **Accuracy**: boxes and distances are calculated in MGA grid coordinates, straight from the survey, so they are not affected by imagery alignment. The site imagery is in MGA2020 Zone 55 and lines up with the surveys; Esri imagery is only accurate to a few metres. GDA2020 is treated as WGS84, a difference of under 0.5 m. Use the imagery for context, not for measuring.
- **DWG support**: LibreDWG reads most DWG versions, but some drawings may fail or lose objects. If a file won't open, save it as DXF from Civil 3D/AutoCAD. Not yet drawn: 3D solids, MLINE, tolerances, raster images and xrefs.
- **Local site grids**: if the coordinates don't look like MGA, the app warns. A site-grid transformation would need adding.
- **Licensing**: LibreDWG is GPL-3.0. That is fine for internal use, but distributing the app to others would require it to be released under the GPL (or the DWG reader swapped for a commercial one).
- **Imagery**: Esri World Imagery is used under Esri's terms. Site imagery captures are in `public/imagery/<date>/` as 512 px JPEG tiles (the 4 Nov 2026 capture: 2,746 tiles, 113 MB), listed in `public/imagery/imagery.json`. The repo and site are public, so the imagery can be viewed and downloaded by anyone with the link.

## Updating the background imagery

No app code changes are needed. You need Python 3 and a local copy of the repo (GitHub's web upload can't handle thousands of tile files).

1. `pip install "pyvips[binary]"` (once).
2. `python3 scripts/add_imagery.py path/to/SPA_AWP_..._Mar_02_2027.zip`. It takes the zip as delivered (or the image with its world file beside it: `.jpg`+`.jgw`, `.tif`+`.tfw`, `.png`+`.pgw`, or `.wld`). It reads the date from the file name (or give `--date 2027-03-02`) and the supplier name (or `--source "..."`). Then it:
   - checks the imagery is north-up and in MGA zone 55 (it reads the `.prj` if there is one);
   - cuts it into tiles in `public/imagery/2027-03-02/`;
   - adds it to `public/imagery/imagery.json`.
3. Commit and push to `main` (directly or with a pull request): `git add public/imagery && git commit -m "Imagery: add 2027-03-02" && git push`. GitHub Pages republishes in a couple of minutes.
4. Everyone gets **Site imagery – latest** on the new capture at their next load; older captures stay in the menu by date.

Options:
- `--pin` keeps a particular capture as the default instead of the newest.
- `--replace` re-tiles a capture with the same date.
- `--remove 2026-11-04` deletes a capture's folder and its entry.
- `--url https://…/2027-03-02/` records tiles hosted somewhere else (see below).

Things to know:
- **Size:** each capture adds roughly 100–150 MB for a similar flight. GitHub Pages sites are limited to 1 GB, so keep up to about 5–6 captures published, removing old ones with `--remove`.
- **History:** every committed capture stays in the repo's git history for good, even after `--remove`. GitHub recommends repos under about 1 GB, so the history fills after roughly 8 captures.
- **Hosting elsewhere:** to avoid both limits, publish the tile folders from a separate repo (its own GitHub Pages site) or a storage bucket. Pass `--url` so the manifest points there; that host must allow cross-site requests (CORS), which GitHub Pages does, or printouts can't include the imagery.
- **Public:** anything committed here is public. Check that each new capture is cleared for publishing.
- **Coordinate system:** the app only uses GDA2020 / MGA zone 55. The script refuses imagery that's rotated, far outside zone 55 around Victoria, or whose `.prj` names another grid. Without a `.prj` it can't check the grid, so confirm it with the supplier.
- **Same date:** two captures on the same day need `--replace`.


## Roadmap

1. ✅ Display DWG utility data on imagery, and draw work areas (rectangle, free-form)
2. ✅ Map rotation
3. ✅ Service register: owner, type and overhead per layer, unknowns highlighted
4. ✅ Box schedule: services within 10 m, with RLs at crossings / closest points
5. ✅ Permits from the cheat sheet (built in)
6. ✅ A3 PDF markup at 1:300 with editable callouts, plus an overheads plan
7. Methodology prompt and pre-filled permit documents (waiting on blank forms)
8. Later: depths (surface levels), several drawings at once, saving and reopening a job
