# New data do not take over an opened project's fit

2026-12-26

## What was wrong

Open a single-crystal project, load a PDF or a powder pattern, then load new reflections.
The new reflections came with the old project's fit, omitted reflections, weights and probe, without a message.
The PDF page did the same with the fit and the range, so a finished fit stood beside data it was never made with.

The App kept the opened project's page and gave it to whichever data opened that page next.
No detour was needed when the project's reflections had been loaded before its structure: then any new file opened the page anew.

## What changed

A saved page goes only to the data it was saved with. New data open the page as they do without a project.

Two things stay as they were. The powder page had no such error. A file that replaces the reflections without opening the page anew keeps the page's weights and probe, and clears the fit and the omissions.

## What users see differently

Fits made on data loaded that way should be made again: look at the omissions, the weights, the probe and the range.
A project whose reflections were loaded before its structure loses its weights and probe when a new file is loaded, as already happens without a project.

## Not solved here

What was loaded before a project is opened can still reach data loaded after it: the wavelength of a SHELX .ins and the probe of an instrument file. This needs a rule of its own, since a project can also come from that very .ins.

## Evidence

The whole app is run in a test: open a project, go over another page, load new data, save, and compare the saved project with one from a page that never saw a project.

- 13 tests: three pages, each with no detour and with each of the other two pages in between; each project still opens with its own fit and settings; a project with reflections loaded before the structure.
- Five of them fail on main and pass here: crystal and PDF, each over both other pages, and the last one.
- Detours over two pages gave the same results, on main and here.
