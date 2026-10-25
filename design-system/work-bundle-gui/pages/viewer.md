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
  `details`, `Original YAML` disclosure.
- Admitted links: mono caption with count, `.link-row` (label `Clip`, reason as warning, `Open`).

## Overrides

- Links never resolve from labels; only supplied opaque destinations open (unchanged).
- Metadata keeps `<dt>key</dt>` markup and never renders raw HTML.
