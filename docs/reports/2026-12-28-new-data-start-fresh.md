# The page says when new data start from the structure

2026-12-28

A crystal or PDF page that opens on other data than those of the project before it takes none of the project's refined values and settings (reflections still take its probe and typed wavelength). The page finds this out itself, once, when it opens, and tells the shell with `useTellShell` (`src/app/useOnChange.ts`), as it tells whether the model is magnetic. The notice bar then says so.

## Why `useTellShell` is a layout effect

Do not turn it back into `useEffect`. The crystal and the PDF page share one Magnetic mark, and React may run a plain effect in a later task than the drawing of the new page.

Measured in the test environment (happy-dom, outside `act`, invented data): a magnetic crystal project is open, then a neutron PDF project without moments is opened.

| | the Magnetic mark on the PDF page |
|---|---|
| before this change (two marks) | never lit |
| one mark, `useEffect` | lit at first, gone in the next task, about 28 ms later (3 runs of 3) |
| one mark, `useLayoutEffect` | never lit (3 runs of 3) |

No test in the repository holds this: under `act` the effects run before anyone can look, and a test outside it takes about 20 lines. It was not measured in a real browser.

Checked once, with and without StrictMode: a magnetic crystal project opened over itself keeps the mark, one without moments takes it away, and the line on new data comes once and goes when the project is opened again, for crystal and PDF.
