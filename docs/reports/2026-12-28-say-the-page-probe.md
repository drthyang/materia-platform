# The page says the probe it uses

2026-12-28

## What was wrong

The crystal page keeps its probe when another reflection file is loaded, and a loaded instrument or an opened project sets the probe before the file does.
The load message did not know that. A neutron CIF on a page set to X-rays was announced as "neutron, λ 2.5 Å, as the CIF names it", and the page calculated X-rays. The same happened the other way round, and with an X-ray CIF beside a neutron instrument.
That message went only to the browser's console, so on the page itself nothing was said at all. For a CIF that names a probe without a wavelength, the notice on the page was wrong too: "MATERIA used neutrons at 1.54 Å".

## What changed

The page's probe is read from the page itself (what it would save) and held against what the loaded files name. Where they differ, a line stands at the top of the page:

> “n.cif” names neutrons, but the page is set to X-rays. If the file is right, switch the probe on the page.

- On a time-of-flight page: “n.cif” names neutrons of one wavelength, but the page is set to time-of-flight neutrons. If the file is right, switch the probe on the page.
- A bare .hkl gives no line, with or without a SHELX .ins before it: a CELL card gives a wavelength and names no probe.
- The nuclear file and the magnetic partner each have their line, because the page calculates both with its own probe.
- The line follows the page: it goes when the probe is switched to the file's and comes when it is switched away, also by Back and Forward. ✕ hides it until the next load or switch.
- For a CIF without a wavelength, the notice says: Read “half.cif”: The CIF names X-rays but gives no wavelength. MATERIA assumed λ 0.71073 Å. Change it if that is wrong. It no longer claims a probe that the page does not use.
- Where the page does not calculate with that wavelength, the notice ends after "gives no wavelength.": a wavelength is typed on the page (before or after the load), the page is set to time of flight, or the file is the magnetic partner.
- Nothing is said of another probe until the page with the new data has been read. Before, with many reflections, a line or the notice could stand for some 30 to 60 ms against the probe of the page before.
- The notice of a partner file goes when Back takes the partner away, and Forward brings it back. If the same file is also the nuclear one, the notice then reads as the nuclear file's.

**New data that start from the structure.** Since the change before this one, reflections or PDF data loaded after another page no longer take the open project's model and settings (`2026-12-28-project-fit-stays-with-its-data.md`). The page now says it in a line of its own:

> The new data start from the structure. Earlier refined values and settings are only in a project file saved before.

- It comes only where the page opens anew although a project held a saved page of that kind: after another page in between, or directly where the project's data were loaded before its structure.
- It does not come for a file loaded directly on the open project, a second file on the new page, the project itself, a project without a page of that kind, or powder data. ✕, Close and the next load take it away. It stands below the other notices and replaces none.
- Where two files are read at once, the page is judged as it stands when each lands, not as it stood when its reading began. A PDF file read again as neutron data keeps the line only if the line is about the data on the page.
- It says "a project file saved before", not "the project's file": the same happens after Back in a session where no project was ever saved.
- For reflections one thing is not covered by "settings": the project's probe and typed wavelength still go to the new file.

The console message of a nuclear file ends with the line's words where the two differ. That of a magnetic partner is as before.
Where file and page agree, and in the Agent's tools, every text is as before, letter for letter. No number, probe, wavelength or saved file changes, and what a file names is not saved.

## Evidence

- `src/app/ui/otherProbe.dom.test.ts` drives the app: five ways to a page with a probe of its own, each with an X-ray and a neutron CIF and .fcf, a bare .hkl, first files, a switch there and back, ✕, Back and Forward, a project opened over a file with a line, a file of the same name with another probe, no wavelength (assumed, or typed before or after the load), time of flight, a magnetic partner, one file as both, a bare .hkl after an .ins, and what the app remembers of a file. The text is held against the probe in the project that the app saves.
- 48 cases on main (891a9722) and here: the saved projects and the page's whole text below the notices are byte-identical (times masked).
- The alerts are also watched at every change of the page while files load, on Back, Forward and Close and when a project opens. Each is held against the probe button pressed at that moment.
- `src/app/ui/newDataAfterProject.dom.test.ts` holds the line on new data that start from the structure: every order of a powder, crystal and PDF project with nothing or another page in between, and data loaded before the structure.
- 49 tests of the first file and 62 of the second pass. With the program of main 29 and 12 of them fail. The parts of the change were taken out one at a time, and at least one test fails for each but one: that opening a project forgets the line of new data. The line is also held to the data on the page, which does the same.
- With every drawing of the app made 0.1 s or 0.2 s slower, both files pass.
- With the neighbouring tests: 534 pass, 5 are skipped.
- Before the last round, 100,000 invented reflections, three runs of the app in the test environment, main → here: load 2.7 s → 2.7 s, a switch of the probe 2.4 s → 2.6 s, Back 1.1 s → 1.3 s (middle values).

## Not done

- The page remembers the last nuclear file and the last partner file only. Back to an earlier partner file gives no line. (A nuclear file starts a new history, so Back does not reach an earlier one.)
- After a project is opened, nothing is known of what its files named, so there is no line.
- After Back and then Forward, the project's saved page is no longer held. A file loaded then starts from the structure without the line, though settings are lost. The version before says nothing either.
- The line goes on Back and does not return on Forward.
- Without a project, reflections loaded after a powder file lose the weights set before, and nothing says so, as before.
- **Close can miss a change made right after a project was opened** (found here, the same on main, not changed). For a short time after opening, the app still takes the page as it is for the saved one. On a slow page, new data loaded then and closed within about 0.1 s went without a question. So did a weight typed within about 0.25 s of opening, also on a fast page.
- A switch of the probe by hand: the line of before can stand until the page is drawn again.
- After Back to an earlier file of the same name, the same number of rows and the same radiation, the line of the later one can stand.
- Two equal sentences (a nuclear and a partner file of one name) are shown once.
- Two files read in the same moment can write their console messages in another order than before.
- A time-of-flight page still says "MATERIA used neutrons at 1.54 Å" for a neutron CIF without a wavelength.
- The probe a file should get is not changed: that is a separate decision.
- A CIF that gives a wavelength but names no probe, or names two, still says "MATERIA assumed neutrons" on a page that is set to X-rays.
- A partner without a wavelength, where the probes agree, still says that a wavelength was assumed, though the page uses its own.
- Where the probes agree but a wavelength was typed on the page, the notice still says the wavelength that was assumed, and the console message the file's.
- A FullProf .int or a TOPAZ file is neutron data by its format but names no probe, so an X-ray page says nothing.
