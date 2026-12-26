# New data do not take over an opened project's fit

2026-12-26

## What was wrong

Open a single-crystal project, load a PDF or a powder pattern, then load new reflections.
The new reflections came with the old project's fit, omitted reflections, weights and probe, without a message.
The PDF page did the same with the fit and the range, so a finished fit stood beside data it was never made with.

The App kept the opened project's page and gave it to whichever data opened that page next.
No detour was needed when the project's data had been loaded before its structure: then any new file opened the page anew, with the old fit.

## What changed

- A saved page goes only to the data it was saved with. After a detour, new data open the page as they do without a project.
- Reflections whose CIF names probe and wavelength are calculated with them, also when an instrument file of another radiation is loaded, and also on a crystal page that is already open. Before, the instrument file or the page won. The kept project had hidden this error in some cases.
- The next file that names no radiation gets back what the page had before such a CIF: its probe and wavelength, or the instrument's probe, or X-rays beside a SHELX .ins. What you set by hand stays.
  The project file keeps this too, so it also holds after saving and opening, and after a step back or forward.
- Where a CIF names only half of its radiation, the notice now says that the open page or a loaded instrument file goes before what was assumed.

The project file has one new optional entry for this, `beforeNamed`, in the single-crystal page and in each of its history steps. It is written only after a CIF that names its radiation was loaded; all other projects are saved as before. Older versions of MATERIA ignore it. A damaged entry is left out.

Data loaded before their structure stay as they were: the next file opens a fresh crystal or PDF page, now without the old fit. The refined values, weights and other settings of a project saved that way go with it, as they already did without a project.

## What users see differently

Fits made on data loaded after a detour should be made again: look at the omissions, the weights, the probe and the range.
A reflection CIF that names X-rays, loaded while a neutron powder instrument is loaded, now gives X-ray intensities.
A probe you switched by hand on the open page no longer stays for a CIF that names another one; it comes back with the next file that names none.

## Not solved here

- On the open crystal page a new file keeps the page's weights and resolution limits, and also its probe unless the file names probe and wavelength. The open PDF page keeps its distortion modes.
- What was loaded before a project is opened can still reach data loaded after it: the wavelength of a SHELX .ins and the probe of an instrument file, for data that name no radiation themselves. This needs a rule of its own, since a project can also come from that very .ins.
- The powder page keeps a magnetic model and the switch for the can lines, with its scale, when new powder data are loaded.

## Evidence

The whole app is run in a test: open a project, go over another page, load new data, save, and compare the saved project with one from a page that never saw a project.

- 30 tests of the app and two of the page's model: three pages, each with no detour and with each of the other two pages in between; each project still opens with its own fit and settings; data loaded before their structure; the radiation a CIF names against a loaded instrument and on the open page; the same after saving and opening, and after a step back and forward.
- Nine of the first 25 fail with main's app. Without the saved entry, three of the app's tests and one of the page's model fail. All pass here.
- Each test loads its file through the page that is open.
- Detours over two pages gave the same results, on main and here.
