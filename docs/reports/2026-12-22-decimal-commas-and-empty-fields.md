# Decimal commas and empty fields

2026-12-22 · how columns of numbers are read from text files

## What a user saw

The powder reader split a line at commas and spaces together, in any mix, and
dropped what it could not read. Nothing on the page or in MCP said so.

| A line of an invented file | Before | Now |
| --- | --- | --- |
| `10,02 1234,5 35,1` | x = 10, y = 2, σ = 1234 | 10.02, 1234.5, 35.1 |
| `10,02;1234,5;35,1` | not read | 10.02, 1234.5, 35.1 |
| `10,02;1234;35` | not read | 10.02, 1234, 35 |
| `10,02 1234 35` | x = 10, y = 2, σ = 1234 | refused, with the line |
| `10.04 1,234 35` | y = 1, σ = 234 | refused, with the line |
| `10.02,,35` | y = 35 | left out, counted |
| `10.02,1234,` in every line | σ = 0, so weight 1 for every point | no σ |
| `10.02 12x4 35` | gone, unsaid | left out, counted |
| the same between two time-of-flight bins | also moved the bin before it by half a bin | that bin keeps its centre |
| G(r): `1,00 0,5` | r = 1, G = 0, σ = 5 | 1.00, 0.5 |
| h k l list: `1 0 0 100 5,2` beside `90,5 5,1` | σ dropped (unit weight); the next row gone | refused, with the line |
| GSAS-II CSV with an empty `obs` | 0 counts, σ = 1 | left out, counted |

## What changed

`parsers/numberTable.ts` is the one reader of columns of numbers. It looks at the
whole table before it reads a line:

- **Separator**: `;` anywhere; else commas, where nothing else stands between the
  numbers; else tabs or spaces.
- **Decimal comma**: only where a semicolon, a tab or spaces separate the columns, no
  number has two commas or a decimal point, and one of them at least cannot be a
  thousands separator ("10,02"). Where only spaces separate the columns, every number
  needs its comma too (the indices of an h k l list do not). Whole counts beside a decimal
  comma, `10,02;1234;35`, are read with semicolons and tabs: the owner's decision of
  2026-12-22.
- **Refused, naming the line**: everything else with commas; a file where more than one
  row in ten has another number of columns; numbers cut in two (a piece that starts with
  a zero after another number, or a first column that stands still).
- **An empty field keeps its place.** Two tabs that only line up the columns are none.

| Reader | Same error before | Now |
| --- | --- | --- |
| Powder x y [σ] (`powderData.ts`) | yes | the table |
| Reduced PDF (`pdfData.ts`) | yes, the same split | the table |
| Format detection (`detectFormat.ts`) | yes: `1,5 2,0 3,1` was an h k l list | the table |
| Plain h k l list (`hkl.ts`) | split at spaces; bad rows and bad σ vanished | the table |
| PDFgui fit (`fgrData.ts`) | split at spaces; bad rows vanished | the table |
| GSAS-II CSV (`gsasPattern.ts`) | an empty field was 0 | left out, counted |
| SHELX `.hkl`, `.fcf`, TOPAZ `.hkl` | no: fixed columns or spaces; bad rows counted | unchanged |
| GSAS histogram, GSAS-II reflection list, ILL, FullProf INSTRM 6 | no such split; see "Not done" | unchanged |
| k vectors, matrices and indices typed on the page | a decimal comma gives too many numbers and is not accepted | unchanged |

**Who is told what.** The page's notice bar: "Not every row was read of “comma.xy”: 2 rows
left out (lines 18 and 41: a field empty, missing or not a number)." The load messages the
code already wrote go to the browser's console only, so a count there would not have
been seen. MCP: `summary.rowsLeftOut` (`count`, and the first ten `lines`) from
`parse_powder_data` and `parse_pdf_data`; `dropped` and `problems` of an h k l list.
`parse_powder_data` with fewer than three points is an error now, as on the page; it gave
an empty pattern.

## Evidence

- `parsers/numberTable.test.ts`: 51 tests. The first 41 were run against main's readers:
  31 fail, on the values in the table above; the other 10 are files main read right.
- **Never another number.** One of the tests writes 40 random tables in every mix of six
  separators, two decimal marks and five thousands marks, and asks for the numbers
  written or an error. A longer run (2500 tables) found nothing but the case below.
- The bundled patterns read as a plain split at spaces reads them, number for number.
- In the app (dev server, Chromium): a file with decimal commas and two empty fields, and
  a file that is refused, which left the page as it was.

## What no reader can tell

One character with two jobs, in a table where no number shows it: `9,50,535,231,25` is
five whole numbers, or 9.50, 535.231 and 25; `9.50 21 812.225` is three numbers, or 9.50
and 21 812.225. Such a table is refused as soon as one number shows it, and is read
wrong otherwise (docs/LIMITATIONS.md).

## What changes for users

- **Load the data again** if the file had decimal commas, a comma at the end of each line,
  or empty fields. A saved project keeps the points as they were read then, and does not
  say so.
- Files that loaded and are refused now: those with commas that can be read two ways;
  commas and spaces mixed between the numbers, even where the numbers came out right
  (`10.02, 1234 35`); more than one row in ten with another number of columns.
- Rows that gave a point and do not now: a row without σ in a file whose other rows have
  one (it was weighed √y); a row with more or fewer columns than the table. A first line
  of numbers that is no data (`5 0.02 120`) was a point and is left out now.
- Switching the unit of a stored file that is refused now leaves the page as it is and
  says why.

## Not done

- **ILL files**: a token that is not a number is skipped, which shifts every later pair of
  flag and count (`illPowder.ts`). Not seen in a real file.
- **GSAS histograms and GSAS-II reflection lists** drop rows they cannot read, uncounted.
- **SHELX, `.fcf` and TOPAZ files**: the rows left out are counted, but the count goes to
  the console, not the notice bar.
- **FullProf `.int`** (another pull request's file): read by its declared columns, so no
  such split. A σ that is blank or not a number is dropped, unsaid, and the reflection
  gets unit weight.
