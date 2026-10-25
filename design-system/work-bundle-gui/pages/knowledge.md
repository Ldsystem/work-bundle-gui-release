# Knowledge Overrides

> **SURFACE:** `#/workspace` operation `knowledge` — `src/components/KnowledgeScene.tsx` (lazy)

## Layout

1. Page heading `Knowledge base` (mono note count) + `Reset camera`.
2. `hud-panel.knowledge-panel`:
   - `.panel-head`: Notes/Tags segmented control (`role="group"`, `aria-pressed`), one-line hint,
     aside badges (notes; links in Notes view, tags in Tags view);
   - `.scene-toolbar`: focus-tag select (Tags view), mono gesture hint, `Focus selected note`;
   - `.knowledge-scene` (height `--scene-height`), with the anchored scene viewer popup.
3. `Unavailable note reference notices` — `.disclosure` (Notes view, only when present).
4. `Navigate n notes` — open `.disclosure` with a 2-column grid of note buttons (title `Clip`, mono id,
   relation count or tags `Clip`, status badge).

## Scene colours

Background, fog, hemisphere light, note/tag materials, selected and focused glows, edges, arrows
and grid come from `--scene-*` tokens (see MASTER *Scene tokens*), read when the scene is built
(`scenePalette`). A change of the resolved theme (header toggle or OS change) rebuilds the scene; the saved camera pose and
the selection survive because poses are stored on cleanup. Labels use `--scene-label-*`; the directional key light uses `--scene-key-light`. Scene labels
carry their full text in the accessible name (`Open note …`/`Focus tag …`), not `title`, and widen to
show the full text on hover or keyboard focus. Note ids in the directory are `Clip`s.

## Overrides

- Layout algorithms, camera, controls, label projection/collision and picking are unchanged.
- No animation loop: the scene renders only on input, selection, resize or theme change.
