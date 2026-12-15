# Gridfinity planner: spec

A local browser app that designs Gridfinity bins, exports them for printing,
and shows how they fit and stack in a configured space such as the vanity drawer.

## Requirements

1. **Bins follow the Gridfinity specification.** 42 mm grid, 7 mm height
   units (U), standard foot profile, bin footprint 0.5 mm smaller than its
   grid cells. Dimensions live in `src/core/constants.ts`. *As built.*
2. **Bins lock together by stacking.** A bin with the stacking lip accepts the
   feet of any bin placed on it. The lip adds 4.4 mm above the body. *As built.*
3. **Bin parameters:** width and depth in grid units, height in U, stacking
   lip on or off, wall thickness, compartments made by dividers at equal or
   uneven positions, divider height. A divider lower than the body top
   sweeps up into the wall at each end in a 3 mm quarter circle (smaller
   when there is less room above it). An optional scallop dips each divider
   top along a parabola, deepest in the middle: its depth at the walls and in
   the middle are set as a percentage of the divider's height (up to 90%, the
   middle never shallower than the walls), and the rounded join blends the
   curve into the wall. Divider width is set on its own (0.8 to 20 mm; unset
   means the wall thickness). The compartments can have rounded corners as
   seen from above: one curve for corners at the outer walls and another where
   dividers cross, each from 0% (sharp) to 100% (half-circle) of half the
   compartment's shorter side. Equal curves on square compartments make round
   holes (for tubes such as lipstick); different curves make oval holes. Depths,
   divider height, width and curves are sliders. A preset sizes the dividers
   so each hole is a tube diameter plus a clearance. The inside readout gives
   each compartment's size and the largest tube it takes. *As built. Not built:
   a hole-diameter mode independent of the compartment grid, per-divider width
   or curve overrides, finger scoops in the walls, labels, rounded divider top
   edges, and fillets where dividers meet the floor.*
4. **Export** each bin as 3MF and STL for Bambu Studio. *As built.*
5. **Space planner.** A space is width x depth x height in mm plus the seat
   height (how far above the floor a seated bin's feet sit). The app derives
   the whole-cell grid and the leftover strips. Bins are placed on the grid
   and stacked; the planner shows the result top-down and in 3D. Bins can be placed,
   stacked and selected in either view, and the 3D view can be orbited and
   set to preset camera angles. *As built.*
6. **Starting space: the vanity,** 760 x 270 x 160 mm. The 160 mm already
   allows for 5 mm of top clearance, so the full 160 mm is usable. That gives
   an 18 x 6 grid with 4 mm spare in width and 18 mm spare in depth. *As built.*
7. **Planner rules.** *As built, in `src/core/layout.ts`.*
   - No two bins occupy the same cells at overlapping heights.
   - A bin above the baseplate must sit on whole lipped bins that together
     cover its footprint exactly and whose tops are level. A small bin on part
     of a bigger bin, or a bin overhanging the bins below, is rejected.
   - A stack's top, lip included, must not exceed the space height. In the
     vanity with a 3.5 mm seat height that is 21U under a lipped top bin and
     22U under a plain one.
8. **Projects persist:** autosave in the browser, plus save and open as a JSON
   file. *As built.*
9. **Print list:** how many of each bin design the layout needs. *As built.*
10. **Import bins made elsewhere.** An STL or 3MF becomes a bin design that
    is placed, stacked and shown like any other. Its grid size, height in U
    and lip are guessed from its bounding box and can be corrected. *As built.*

11. **Baseplate generator.** The planner builds the baseplate for the space
    and exports it as 3MF and STL. *As built, in `src/core/baseplate.ts` and
    `src/core/geometry/baseplate.ts`.*
    - Leftover width and depth (the space is rarely a multiple of 42 mm) go
      where **Leftover width** and **Leftover depth** say: split evenly, or
      all on one side. The same setting places the planner's grid.
    - With **Fill leftover space** on, the leftover becomes solid margin on the
      outer pieces so the plate spans the whole space; off, the plate covers
      the grid only.
    - The plate is split into the fewest pieces that fit the print bed
      (256 mm by default), as even in size as possible.
    - The plate has a solid floor as thick as the seat height, so bins sit
      where the planner assumes. A seat height of 0 gives the standard 4.65 mm
      open frame.
    - *Not built:* magnet and screw holes, connectors between pieces, a
      fit clearance around the plate, a 3D preview, non-square print beds.

## Not built

- Label tabs, scoops, magnet and screw holes, lids.
- Arranging a whole layout across print plates automatically.
- Half-grid (21 mm) bin sizes.
- Sideways connectors between bins, and snap-fit into the baseplate.
