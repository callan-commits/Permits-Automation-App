# Changelog

The version shows at the bottom right of the app (hover over it for the build number and date).

- **Numbering:** versions are numbered `MAJOR.MINOR.PATCH`. v1.0.0 (17 Dec 2026) is the first full version; MAJOR stayed 0 while the app was a prototype. MINOR goes up for a tranche of new features, PATCH for fixes only.
- **Known good:** a version marked ✅ has been tested end to end and is safe to go back to. Each is kept on its own branch, named `known-good/vX.Y.Z`, which is never changed or deleted.

## Going back to a known-good version

1. **Look at it:** on GitHub, pick `known-good/v0.5.0` in the branch list. **Code → Download ZIP** gets that exact version.
2. **Put the live app back to it:** ask Claude to "revert to v0.5.0", or run `git revert` on the commits made since. This is done through a pull request, as usual, so nothing is lost and it can be undone.

## v1.0.0 (17 Dec 2026)

- **Surveys come from a survey folder.** It's the job's SharePoint folder, synced to each computer with OneDrive, so files aren't uploaded every visit.
  - A new **Surveys** section at the top of the side panel lists the folder's files: utility surveys at the top level, the feature survey in a **Feature survey** subfolder. Other subfolders (e.g. Superseded) and other files are ignored.
  - Tick the surveys to show (and pick a feature survey, or None), then press **Show ticked surveys**. The ticks are remembered, so the same surveys load by themselves next visit. At most, the browser asks once to allow access.
  - Each file shows its date and size, marked **New** or **Updated** since it was last shown. Changed files are reloaded.
  - **Refresh** re-reads the folder; **Change folder…** picks another. Setup steps are in the README.
  - Files are read where they are: nothing is uploaded, and survey files are never changed. This needs Microsoft Edge or Google Chrome.
- **Removed:** the **Open survey** and **Open feature survey** buttons, and drag-and-drop onto the map. Surveys come from the folder only.
- **Saved owners and types carry over to new revisions.**
  - Saves now follow each service by its layer, 12d string name, shape and position (to the cm), rather than its number in the file, which changes on every export.
  - The newest save of each service wins. A service that was re-surveyed or moved is left blank to be checked.
  - Saves made with earlier versions are converted the first time their survey is opened.
- **Saved data:** a save is "In use" while it's the newest save of any service; deleting one says how many services go back to an earlier save.
- **Fix:** edits made this session (owners, RLs, Include…) are no longer lost when another survey is ticked or one is closed. They're kept for each survey that stays shown; a survey that's reloaded or closed starts again from its saves.
- **Fix:** "Last saved" now shows straight after saving, not only after the survey is reopened.
- **Fix:** the browser-tab icon's markup was malformed.

## v0.22.0 (17 Dec 2026)

- **Saved data:** a log of your saves, where saves can be viewed and deleted.
  - **Opening it:** a small **Saved data** link in the status bar, or **Saved data…** at the foot of a schedule. This replaces **Clear saved**.
  - **What it lists:** every **Save owners & types…** adds an entry with its date and time.
    - The list shows which surveys each save covers, how many owners/types and layer settings it holds, and whether it's in use (the newest save of a survey is what's filled in) or replaced by a later one.
    - **Details** lists the owners and types in a save.
  - **Deleting:** **Delete** removes a save, after asking, and the previous save of that survey applies again. **Delete all saves…** clears everything.
    - Owners and types on screen are updated straight away; RLs and other session edits stay.
    - Survey files are never changed.
  - **Storage:** everything stays in this browser only, so other people and other browsers have their own saves.
    - Saves no longer in use are kept as history, up to 30, and the oldest go first if the browser's storage runs out.
    - Saves made with v0.18.0–v0.21.1 become the first entries in the log.

## v0.21.1 (16 Dec 2026)

- **Permit rule changes** (Callan):
  - **Jemena and Zinfra:** VESI is now needed within **2 m** of their **underground** power, and still within **6.4 m** of their **overhead** assets. Before, it was 6.4 m of any Jemena or Zinfra asset.
  - **WVOP** is needed within **6.4 m** of **any overhead** service, whoever owns it, including unknown owners. So overhead Jemena or Zinfra within 6.4 m needs both VESI and WVOP.
  - **New rules:**
    - Powercor: underground power within 2 m → VESI;
    - APA gas transmission within 3 m → ATWP (Authority To Work Permit);
    - Mobil fuel pipeline within 3 m → TPWA (Third Party Works Authorisation);
    - AusNet gas transmission within 3 m → PTW (Permit to Work).
- **Permit rules** dialog: rules can now be limited to underground or overhead assets (**Applies to**) and to service types, and `*` means any owner. The full permit name shows when hovering over a permit on a box card.
- **Fix:** an owner written "AusNet" (with a capital N) is now recognised as AusNet Services.
- **If your permit rules were edited in this browser**, the new rules don't show until you press **Reset to built-in rules** in Permit rules.

## v0.21.0 (16 Dec 2026)

- **BYDA button on each box card** (SmarterWX / Before You Dig Australia):
  - **Signing in:** asks for your SmarterWX **API key** (Client ID + Client Secret) when needed. It's kept in memory for the session only, never saved, with **Sign out** to forget it. A help section explains how to get BYDA API approval and generate a key.
  - **Checking:** says whether a valid enquiry covers the whole box and when it expires. Expiry is taken as lodgement + 28 days, or the auto-renew date if later. Expired enquiries, and ones covering only part of the box, are listed separately.
  - **Lodging:** if none covers the box, **Lodge a new enquiry…** opens a form and lodges the enquiry with the box as the job site. Missing details are flagged before anything is sent. SmarterWX checks the details with a dry run first, then the enquiry is lodged, and the new enquiry number and expiry are shown.
  - **Not yet tested against the real SmarterWX** (it needs a BYDA-approved API key); tested against a stand-in.

## v0.20.0 (16 Dec 2026)

- **Rotate the map by right-click and drag:** hold the right mouse button anywhere on the map and drag around the centre; the map turns with the pointer.
  - The rotation box (top right) still sets an exact angle, and shows the dragged angle, rounded to 0.1°.
  - A plain right-click does nothing, and the browser's right-click menu no longer appears over the map.
  - Right-dragging never pans, draws, moves a box or adds a corner.
  - The ±15° buttons, **North up**, **Align to box**, Alt+Shift+drag and two-finger twist still work.

## v0.19.0 (16 Dec 2026)

- **New aerial imagery can be added without changing the app.**
  - **The list:** site imagery captures are now listed in `public/imagery/imagery.json`, which the app reads on each load.
  - **Adding a capture:** `scripts/add_imagery.py` (was `tile_site_imagery.py`) takes the delivered zip, checks it's north-up and in MGA zone 55, cuts the tiles into a folder named by date (e.g. `public/imagery/2027-03-02/`) and adds the capture to the list. Commit and push, and it's live. Steps and limits are under **Updating the background imagery** in the README.
  - **Removing a capture:** `--remove` deletes it.
  - **Other hosting:** `--url` points the list at tiles hosted somewhere else, so the imagery needn't live in this repo.
- **Imagery menu:**
  - **Site imagery – latest (date)** is the default and moves to the newest capture by itself.
  - With more than one capture, each is also listed by date.
  - The map's attribution names the capture and its date.
  - A choice that's no longer offered falls back to the latest capture. If the list can't be loaded, the app says so and shows Esri imagery.
- **Moved:** the 4 Nov 2026 tiles moved from `public/imagery/site/` to `public/imagery/2026-11-04/`. The files are only renamed, so this adds nothing to the repo's size.
- **Fixes:**
  - Switching to a capture before its tile list had loaded could leave the map (or a printout) without imagery.
  - Printouts now wait for the imagery's tile list.

## v0.18.0 (10 Dec 2026)

- **Nothing is saved automatically any more.** Schedule edits and layer settings (**Services…**) now last for the session only. Before, they were kept in the browser, so an owner typed in for one job showed up next time.
- **Save owners & types…**: a small link at the foot of the schedule.
  - **Asks first**, saying how many entries will be kept.
  - **What it keeps:** only owners and service types, for the survey and for layers, in this browser.
  - **Never kept:** RLs, surfaces, Include, offset ticks, splits, banks and groups.
  - **Afterwards:** the foot shows when it was saved, with **Clear saved** to forget it.
- **Fresh start:** the first time v0.18.0 opens, everything previously kept is cleared: schedule edits, layer settings, hand-edited permit rules and feature-survey layer ticks. The imagery choice and the schedule panel's position are kept.
- **Fixes:**
  - The schedule's column headings no longer overlap the rows when scrolling.
  - Leaving some cables of a bank off the plan no longer splits the rest of the bank.

## v0.17.0 (7 Dec 2026)

- **Renamed** to **GPP Automation System** (for now): header, browser tab, status bar, schedule pop-out window and PDF author. Saved settings carry over.
- **Several surveys shown together:** open DWG, DXF or 12d files one after another, or pick several at once (or drop them on the map).
  - **What covers them:** the map, schedules, permits and printouts treat them as one survey.
  - **Layers section:** lists the surveys open (with object counts), each with **✕** to stop showing it. The heading shows e.g. "211 · 2 surveys".
  - **Same name:** opening a file with the same name again replaces it.
  - **Layers:** layers of the same name in different surveys are shown as one.
  - **Selected feature:** shows which survey the object came from.
  - **No clashes:** 12d object IDs repeat between files (e.g. "12d-100"), so objects of each survey after the first get a short prefix to keep them apart.
  - **Edits:** schedule edits (owners, offsets, banks…) are still saved per survey, so a survey's edits apply whether it's shown alone or with others, in any order.
  - **Tested** with 0008 and 0006 together: 31,639 objects; adding 0006 to 0008 takes about 14 s.

## v0.16.0 (4 Dec 2026)

- **Permits at exactly the trigger distance:** a service exactly at a rule's distance (e.g. MTM at 2.0 m for NAE) now always triggers it. Distances are judged as shown, to the centimetre, so a service shown at 2.00 m that's really 2.0003 m away counts. The same rule decides which offsets are ticked by default.
- **Delete rows from a schedule:** tick rows in the ID column and press **Delete ticked**.
  - **What goes:** the row leaves that box's schedule, its callout leaves the printout, and its marker (the dotted line) leaves the map.
  - **What stays:** the service itself stays in the survey, on the map and in the permit check.
  - **Undo:** **Restore deleted (n)** brings the rows back.
  - **Scope:** deletions apply to that box only, for the session. Deleting a row never regroups the others: a bank chained through a deleted cable stays one bank.
- **Printout footer:** the bottom left shows only the survey file's name.
- **Offset measurements restyled** to match Bluebeam's own: pure black, with no white backing, halo or outline. The length sits beside the line on a connector (a short leg from the line's middle, then an underline beneath the text), all in the one markup, so it moves together. Short measurements get their arrows outside, pointing in.

## v0.15.0 (4 Dec 2026)

- **Offsets are now real measurements:** each ticked offset on the printout is a PDF distance measurement (a Line markup with intent LineDimension and a scale of 1 mm = 0.3 m). Before, it was an arrow plus a separate text box.
  - **Dragging:** in Bluebeam, PDF-XChange or Acrobat, drag either end and the length re-measures itself.
  - **The length:** it's the measurement's own caption, e.g. "1.38 m", shown on the line.
  - **When captions would collide** (two services measured from the same spot) or would cover the legend, a caption moves below or along its line. This uses the measurement's caption offset, which editors keep when they redraw it.
- **New measurements:** the page's scale for measurements you add now reads to 2 decimals (was 3).

## v0.14.0 (3 Dec 2026)

- **Site imagery:** the project's own aerial capture (SPA AWP 10 MARS1, 4 Nov 2026, 7 cm per pixel, GDA2020 / MGA zone 55) is now built into the app, and it's the default imagery.
  - **No reprojection:** it's in the map's own grid. The georeferencing comes from the delivered world file and lines up with the 0008 survey.
  - **Stored as tiles:** 2,746 tiles of 512 px (113 MB) in `public/imagery/site/`, cut with `scripts/tile_site_imagery.py`. Areas outside the flight area aren't stored, and the map leaves them dark.
  - **Printouts** use it too.
- **Imagery menu:** Site imagery (default), Esri World Imagery, or None. OpenStreetMap has been removed. Everyone starts on the site imagery, and the app then remembers your choice.

## v0.13.0 (3 Dec 2026)

- **Offset dimensions on the printout:** services that don't cross the box can show their offset from it: a dimension line from the box outline to the service, with an editable label such as **0.85 m**.
  - **Choosing:** a new **Offset** column in the schedule has a tickbox per service.
  - **Ticked by default:** services that trigger a permit (e.g. VicTrack within 5 m) and services within 1 m.
  - **No offset:** services that cross the box or lie inside it.
  - **Banks:** a bank uses its nearest member, and its tick applies to all members.
  - **On the sheet:** the label sits just inside the work area beside the line where there's room, otherwise beside the line or beyond the service, and never over another label, a callout or the legend. Short dimensions get end ticks instead of arrowheads. The line and label can be moved or edited in a PDF editor.
- **Schedule intro** cut to one line.

## v0.12.0 (2 Dec 2026)

Tidier services schedule.

- **Where column removed.** Distance still shows how far each service is from the box (0 m if crossing or inside).
- **Details / layer** is now the last column, on the right.
- **RL source:** levels from a line's 3D vertices now just say **interpolated**.
- **Surface note:** one line, e.g. **Depth 1.198 · interpolated**. It reads *surveyed point*, *interpolated*, *averaged*, *not found* or *entered*. Hover over it for the full detail (e.g. which points were used).

## v0.11.0 (2 Dec 2026)

Tidier side panel, print dialog and printout.

- **Side panel order:** Boxes first, then Selected feature, then Layers.
- **Selected feature:** the details of the utility clicked on the map now appear in their own framed section, titled **Selected feature**. Before, they landed in the Feature survey box, and the old Selected feature section stayed empty.
- **Layers:** collapsed until you click the heading. The old **Drawing** section is gone; the survey's file name, extent and any warnings now show at the top of Layers. The feature survey's layer tickboxes are inside Layers too.
- **Box cards:** **Services within 10 m** starts collapsed, and stays open once you open it.
- **Print dialog:** just the **Services plan** and **Overheads plan** tick boxes and the Create button. A warning still appears if the box doesn't fit on one sheet.
- **Printout footer:** "RL at crossing or closest point" removed.
- **Rotated box removed:** use **▭ Box** or **⬠ Free-form**. **Align to box** (rotating the map) is unchanged.

## v0.10.0 (1 Dec 2026)

- **Banks of parallel services:** services laid together in one trench (e.g. a bank of 4 electrical conduits) get one schedule row and one callout, e.g. **4x Jemena Elec**. The callout's RL, surface and depth come from the shallowest member, and it points at that member's crossing.
  - **How a bank is found:** worked out per box, for the services in its 10 m zone.
    - Every 0.5 m along a service, check whether the other is within **150 mm** and heading the same way (within **15°**). Services that curve together still match.
    - They must run together for at least **2 m** and for **80%** of the length either has in the zone. Services that cross, touch or briefly pass close aren't grouped.
    - Neighbours chain, so a bank can be wider than 150 mm. A bank wider than **1.0 m** is split at its widest gap.
  - **What's grouped:** only the same service type and QL. A bank is called out once per owner: on the 0008 corridor, the 12-cable signalling bank prints as **5x VicTrack Signalling** and a yellow **7x [insert service] Signalling**. Entering the owner on a bank row fills in all its members, so here the two become **12x VicTrack Signalling**.
  - **A different QL stays separate:** a QL-A pothole gets its own callout.
  - **Schedule:** a bank row shows **Bank of N** with its **Members**. **Split** schedules them separately, **Take out** removes one, and **Re-group** puts them back. Owner, type and Include apply to every member.
- **Group by hand:** tick services in the schedule's ID column and press **Group ticked** to call them out together. **Ungroup** undoes it.
- **QL-A potholes don't split a service:** where a better-QL section (e.g. a QL-A pothole) breaks a QL-B cable, the QL-B parts either side stay one service with one callout. The pothole has its own callout. On the 0006 survey, 720 such sections were found (median 0.22 m long).

## v0.9.1 (1 Dec 2026)

- **Feature survey levels hidden:** levels are no longer drawn on the map. They're only used behind the scenes for surface levels and depths, and the "Show levels on the map" option is gone.
- **MTM:** Metro Trains Melbourne is always shown as **MTM**: on callouts, in the schedule, the box cards and the Services table. "Metro Trains Melbourne" and "Metro" are still recognised in survey data and when typed. Owners saved earlier under the full name show as MTM too.

## v0.9.0 (27 Nov 2026)

- **Depths from a feature survey:** **Open feature survey** loads a DWG/DXF (or 12d file) with levels across the site. Each callout then reads, for example:

  ```
  Jemena Elec
  RL: ~34.564 QLB
  Surface: 35.566
  Depth: 1.002
  ```

- **Levels used:** 3D points, spot-height blocks (from an RL/LEVEL attribute or the insertion level), and the vertices of 3D strings (kerbs, edges). Level text ("RL 35.566") is only used when a drawing has hardly any 3D levels.
- **Layers left out:** layers whose names say they aren't ground (inverts, pipes, cables, overhead wires, roofs) are left out by default. The **Feature survey** panel lists every layer with levels, so any layer can be ticked or unticked.
- **Surface at a callout point:**
  1. a surveyed level within **30 cm**, used directly;
  2. otherwise, interpolated on the survey's triangulated surface (TIN), if the triangle's three points are all within **5 m**;
  3. otherwise (e.g. at the edge of the survey), a distance-weighted average of the nearest 6 levels within 5 m, if there are at least 3;
  4. otherwise **Surface: [find manually]**, highlighted yellow.
- **Depth:** surface − RL. A negative depth (service above the surface) is flagged. Overhead services get no depth.
- **Callout position:** the callout goes at the crossing with the smallest depth.
- **Schedule:** shows the surface, how it was found, and the depth. A surface can be typed in by hand, e.g. where the survey has none; this also works without a feature survey.
- **Map:** shows the survey's levels when zoomed in.
- **Printout:** the print dialog says whether depths are included and counts surfaces to find manually. The printout footer names the feature survey.

## v0.8.0 (27 Nov 2026)

- **One service, one row:** surveys often break a cable or pipe into pieces that meet end to end. These pieces are now joined into one service when the survey loads.
  - **When pieces join:** their ends meet within 1 cm, and they're on the same layer with the same owner, type and quality level. A change of QL keeps them apart.
  - **Corners and branches:** corners are fine. Where three or more pieces of one service meet, only the pair that carries straight on is joined.
  - **Never joined:** pit outlines and symbols.
  - **Accuracy:** nothing is moved. Crossing points and RLs still come from each piece's own levels.
  - **In the schedule:** a joined service shows "Joined from N pieces" with a **Split** button, and its pieces offer **Re-join**.
  - **Load message:** shows how many pieces were joined.
  - **On your surveys:** 685 pieces joined into 171 services in 0008, and 6,590 into 2,676 in 0006.
- **One callout per service:** at the shallowest crossing (highest RL) if it crosses the box more than once, otherwise at its closest point. The schedule shows which RL the printout uses.
- **Drain inverts and obverts:** where an obvert line runs along an invert (80% of its length within 0.3 m), only the invert is scheduled and called out. Obvert-only drains are kept. 22 such obverts were found in 0006.
- **Faster loading:** owner, type and QL lookups are cached, so large 12d surveys load and redraw faster (0006: 14 s → 11 s).

## v0.7.0 (27 Nov 2026)

- **Callouts name the service:** each callout now reads "[owner] [asset type]", e.g. "VicTrack Comms", then the RL and QL as before.
  - The type isn't repeated when the owner's name already includes it ("Multinet Gas", "Melbourne Water").
  - Callouts with an owner are white.
  - Services with no owner still say "[insert service]" and are highlighted yellow.
  - Services with an owner but no type say "[owner] [insert type]", also yellow.
- **Schedule entries reach the printout:** owner and type entered in the schedule against an S number are used on the callouts. The schedule and the print dialog now say so, and the print dialog counts how many callouts are still to complete.

## v0.6.0 (27 Nov 2026)

- **12d surveys:** opens 12d Model files (.12daz, and plain .12da) as well as DWG and DXF.
  - Each 12d model becomes a layer. Each string's own attributes become its object data, so owner, service type and quality level come straight from the survey (`OWNER` / `TYPE` / `QUALITY_LEVEL`, or VicTrack's `VT_UTL_…` fields).
  - Levels come from the strings' 3D points, so RLs at crossings are interpolated as for 3D polylines.
  - Arcs (rounded pit outlines), circles and single-point strings are drawn.
  - Abandoned and removed utilities are shown like any other layer.
  - Large exports are read in pieces in the background: a 33 MB .12daz (about 690 MB unzipped, 30,695 strings) opens in about 14 s.
- **Owner values:** values meaning "not known" ("Unknown", "NA", "TBC"…) count as no owner, so those services are highlighted for input (DWG too). More owner spellings are recognised: ARTC, Mobil/ExxonMobil, FibreconX, Victrack, Vline.
- **Layer names:** long names such as 12d model paths show their last part first in the layer list and the Services table (full name on hover).
- **Open button:** the button is now **Open survey**.

## ✅ v0.5.0 (27 Nov 2026), known good

The first numbered version, covering everything built so far (pull requests #1–#12, plus this one).

- **Viewer:** opens DWG/DXF utility surveys over aerial imagery, in MGA2020 Zone 55 only.
  - Fast with large surveys.
  - Object data is kept (owner, service, QL, RLs).
- **Work areas:** box, rotated box or free-form shape. Corners can be edited, and the map can be rotated.
  - Shown bright green with a 40% fill.
- **Services:** service type, owner and overhead flag for each layer, from object data or the layer name.
  - Editable in **Services…**.
  - Layers can be marked "not a service".
- **Schedule:** every service within 10 m of a box, with the RL where it crosses the box or at its closest point.
  - Opens in a floating, movable, resizable panel that can pop out into its own window.
  - S1, S2… markers show each service on the map.
- **Permits:** worked out from the built-in permit cheat sheet (MTM, VicTrack, Jemena, Zinfra, Melbourne Water). Rules can be edited in the browser.
- **A3 1:300 PDF printout,** centred on the box and following the map's rotation:
  - aerial imagery;
  - editable yellow callouts ("[insert service]" / "RL: …"), arranged around the work area without crossing;
  - an editable legend;
  - a north arrow and scale bar.
  - A separate overheads plan is also produced.
- **Hidden from search engines** (no-index).
