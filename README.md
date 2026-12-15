# Gridfinity planner

**Design Gridfinity bins, plan the drawer, print exactly what fits.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646cff?logo=vite&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-000000?logo=threedotjs&logoColor=white)

Runs locally in the browser; nothing is uploaded.

![Space planner: a drawer laid out in 2D and 3D, with the print list and baseplate pieces](docs/screenshots/space-planner.png)

| | |
|---|---|
| **Plan** | Place and stack bins in 2D or 3D. The planner flags anything that would not work in real life. |
| **Design** | Set size, height, lip and compartments, with live measurements. |
| **Baseplate** | Generated for your space, cut to fit your print bed. |
| **Print** | A print list, with 3MF and STL export. |

## Bin designer

![Bin designer: a 3x3 organizer with six compartments and its inside and outside measurements](docs/screenshots/bin-designer.png)

Dividers set lower than the walls sweep up into them with a rounded join. Tick **Scoop the divider tops (scallop)** to dip each divider along a smooth curve, deepest in the middle for easy access; set its depth at the walls and in the middle as a percentage of the divider height (the depths and the divider height are sliders).

Under **Divider shape**, set the **Divider width** and curve the compartment corners, one curve at the outer walls and one where dividers cross. Equal curves on square compartments make round holes; different curves make oval ones. For tubes, enter the diameter and clearance under **Round holes for tubes** and press **Make round holes**; it sets the dividers, their width and the curves in one step.

## Install

Needs Node.js (LTS or newer).

```
npm install
```

## Use

```
npm run dev
```

Open the address it prints (normally http://localhost:5173/).

**Bin designer tab**
- Pick or create a design, then set width and depth in grid cells, height in
  U (7 mm each), stacking lip, wall thickness and compartments.
- The 3D preview updates as you type. It shows the measurements in mm: grey
  for the outside, blue for the inside and each compartment. The **Dimensions**
  tick box hides them. The same numbers are listed under the form.
- **Export 3MF** or **Export STL** downloads the bin for your slicer.

**Space planner tab**
- Set the space's inside width, depth and height in mm. Seat height is how far
  above the floor a bin's feet sit in the baseplate.
- **Leftover width** and **Leftover depth** choose where the space that is
  not a whole 42 mm cell goes: split evenly, or all on one side.
- **Baseplate** lists the pieces to print for this space, cut to fit the
  **Print bed** size, with **3MF** and **STL** buttons for each. **Fill
  leftover space** adds solid margin so the plate spans the whole space. The
  plate's floor is as thick as the seat height; set seat height to 0 for a
  standard open frame. The dashed lines in the 2D view show the pieces.
- Click a design under **Place a bin**, then click a grid cell in the 2D view
  or a spot in the 3D view. Clicking on top of lipped bins stacks. The **Rotate** button or `R` rotates
  the bin, `Esc` stops placing.
- **Import STL / 3MF** adds bins made elsewhere as designs you can place. The
  file must be in millimetres and the right way up, as it would print. A model saved turned on the print bed
  (say 45° to fit a long bin) is squared up to the grid on import. The app
  guesses the grid size, height and lip from the model's size; correct them in
  the Bin designer if needed. A 3MF with several objects adds one design per
  different object.
- Click a placed bin in either view to rotate, move or delete it.
- In the 3D view, drag to orbit, use the wheel to zoom and right-drag to pan.
  **Iso / Top / Front / Side** set the camera.
- **2D / 3D / Both** switches the view. **Issues** lists anything that would
  not work in real life. **Print list** counts what to print.

The project autosaves in the browser. **Save file** and **Open file** move it
as JSON, imported models included. `Ctrl+Z` and `Ctrl+Y` undo and redo.

## Try the example

`examples/simple-test.json` is a small space with two designs, a stack and a
lowered divider. Load it with **Open file**. It replaces the current project, so
use a private browser window to leave your own untouched.

## Develop

```
npm test           # unit tests
npm run typecheck
npm run build      # production build into dist/
```

## Docs

- `SPEC.md`: requirements.
- `test/fixtures/`: models the import tests read.

## License

[MIT](LICENSE). The models in `test/fixtures/` come from third-party downloads
and are not covered by it.
