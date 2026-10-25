# Read-only Viewer Overrides

> **SURFACE:** global, task and scene viewers — `src/components/ReadOnlyViewer.tsx`,
> `src/components/CodeViewer.tsx`, `src/components/DocumentMetadata.tsx`

## Shell

`.viewer-shell` (`role="dialog"`, focus trap, Escape closes): 2px accent rule, header with icon
tile, title, type (mono) and scope chips, close button; body is the only scroll owner; footer with
mono `Read-only` mode and `Close`. Floating viewers use `--shadow-viewer`.

## Body

- Path line: `Clip` of `repository / path`.
- File history (`.git-controls`): mono caption, Current/Revision/Diff tabs (`aria-pressed`),
  revision selects, selected commit and revision/diff references as mono `Clip`s.
- Code and diffs: Monaco, read-only. Theme follows the colour scheme (`vs` light, `vs-dark` dark)
  through `useColorScheme` (`src/theme.ts`), so the header toggle switches it immediately.
- Markdown (`.markdown-content`): sans headings (h2 underlined by a hairline), cyan list markers,
  inline code on `--fill-soft`, code blocks on `--surface` with a cyan left rule, blockquotes on
  `--accent-wash`, tables scroll horizontally with mono headers.
- Document metadata: mono caption, `dt` mono muted / `dd` text rows on hairlines, nested values in
  `details`. Only the first 2 top-level rows show (`foldMetadata`, document order, tested); one
  native disclosure (`details.metadata-more`, keyboard operable, expanded state exposed by the
  summary) labelled `Show all N fields` / `Show fewer` (`Show original YAML` when nothing else folds)
  holds the remaining rows and the `Original YAML` disclosure. Folded rows stay in the DOM. The
  summary is lifted onto the title line (absolute, right; link-style accent text with an
  `aria-hidden` ▾/▴), so the visual order is title + toggle, preview rows, then the folded rows.
  Malformed front matter shows the alert with `Original YAML` open and no fold. Expansion resets per
  opened document (the component is keyed by path + title).
- String values longer than 240 characters, including nested values, start folded in their own
  native disclosure: the triangle and `Show full value` / `Show less` form one summary control
  in the existing accent style, with no duplicated preview. Expansion retains the full escaped value and its whitespace;
  short values stay inline. This fold is independent of the top-level field disclosure.
- In `.viewer-body` the section is sticky at the top (`z-index: 2`, opaque `--raised` background,
  soft bottom shadow, plus an opaque `--raised` shadow lifted by `--viewer-pad` that fills the body's
  top padding so no text shows above it) so it stays reachable while the document scrolls. Its height
  follows the content, with no panel height cap or separate scrolling region; long values fold
  individually instead. Outside the reader (agenda detail, authored history) it is not sticky.
- Admitted links: mono caption with count, `.link-row` (label `Clip`, reason as warning, `Open`).

## Overrides

- Links never resolve from labels; only supplied opaque destinations open (unchanged).
- Metadata keeps `<dt>key</dt>` markup and never renders raw HTML.
