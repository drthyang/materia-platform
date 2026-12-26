# New data do not take over an opened project's fit

2026-12-26

## What was wrong

Open a single-crystal project, load a PDF or a powder pattern, then load new reflections.
The new reflections came with the old project's fit, omitted reflections, weights and probe, without a message.
The PDF page did the same with the fit and the range, so a finished fit stood beside data it was never made with.

The App kept the opened project's page and gave it to whichever data mounted that page next.

The wavelength (and HKLF code) of a loaded SHELX .ins had the same fault: it stayed after a project or a demo was opened, and the next plain .hkl was read as X-ray data at that wavelength.

## What changed

- A saved page goes only to the data it was saved with.
- Opening a project or a demo forgets the .ins that was loaded before.

The powder page had no such error. Another file loaded on the open crystal page still keeps the page's weights and probe, as before, and clears the fit and the omissions.

## What users see differently

After such a detour new data open as they do on a fresh page. Fits made on data loaded that way should be made again: look at the omissions, the weights, the probe and the range.

## Evidence

The whole app is run in a test: open a project, go over another page, load new data, save, and compare the saved project with the one from a page that never saw a project.

- 13 tests: three pages, each with no detour and with each of the other two pages in between; each project still opens with its own fit and settings; the .ins.
- Five of them fail on main and pass here: crystal and PDF, each over both other pages, and the .ins.
- Detours over two pages gave the same results, on main and here.
- The same line for a demo was read, not run.
