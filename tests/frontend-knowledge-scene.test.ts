import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Note} from '../shared/contracts.ts';
import KnowledgeScene from '../src/components/KnowledgeScene.tsx';
import {
  computeKnowledgeDepthMetrics,
  packKnowledgeAtlas,
  pickKnowledgeHitBox,
  truncateLabel,
  type KnowledgeProjectedHitBox,
} from '../src/components/knowledgeAtlas.ts';

test('knowledgeAtlas computes monotonic perspective depth metrics, shelf-packs deterministically, and picks front-most box', () => {
  const near = computeKnowledgeDepthMetrics(60, 35, true);
  const far = computeKnowledgeDepthMetrics(60, 120, true);
  assert.ok(near.depthScale > far.depthScale);
  assert.ok(near.depthOpacity > far.depthOpacity);
  assert.ok(near.depthFog < far.depthFog);
  assert.ok(near.zIndex > far.zIndex);

  const nearLight = computeKnowledgeDepthMetrics(60, 35, false);
  const farLight = computeKnowledgeDepthMetrics(60, 120, false);
  assert.ok(nearLight.depthScale > farLight.depthScale);
  assert.ok(nearLight.depthOpacity > farLight.depthOpacity);
  assert.ok(nearLight.depthFog < farLight.depthFog);
  assert.ok(farLight.depthOpacity > far.depthOpacity, 'light mode preserves firmer minimum readability for deeper notes');

  const pages = packKnowledgeAtlas(
    [
      {id: 'a', width: 600, height: 120},
      {id: 'b', width: 600, height: 120},
      {id: 'c', width: 600, height: 120},
    ],
    1024,
    8,
  );
  assert.equal(pages.length, 1);
  assert.equal(pages[0]!.placements.size, 3);

  const multiPage = packKnowledgeAtlas(
    Array.from({length: 6}, (_, i) => ({id: `n${i}`, width: 400, height: 400})),
    900,
    8,
  );
  assert.ok(multiPage.length >= 2, 'large items split across multiple texture pages');

  const boxes: KnowledgeProjectedHitBox[] = [
    {
      nodeId: 'back',
      item: {id: 'back', label: 'Back', kind: 'note', x: 0, y: 0, z: -10, fontSize: 12, color: '#ffffff'},
      px: 100,
      py: 100,
      halfW: 40,
      halfH: 14,
      zIndex: 80,
      camDist: 100,
      inFront: true,
    },
    {
      nodeId: 'front',
      item: {id: 'front', label: 'Front', kind: 'note', x: 0, y: 0, z: 10, fontSize: 12, color: '#ffffff'},
      px: 100,
      py: 100,
      halfW: 40,
      halfH: 14,
      zIndex: 130,
      camDist: 50,
      inFront: true,
    },
  ];
  assert.equal(pickKnowledgeHitBox(boxes, 100, 100)?.nodeId, 'front');
  assert.equal(pickKnowledgeHitBox(boxes, 500, 500), null);
  assert.equal(truncateLabel('Short note', 20), 'Short note');
  assert.match(truncateLabel('Very long note title exceeding limit', 16), /…$/);
});

const SAMPLE_NOTES: Note[] = [
  {
    id: 'note-alpha',
    title: 'Domain Boundary Authority',
    path: '.work-bundle/knowledge/notes/architecture/domain-boundary.md',
    status: 'current',
    tags: ['architecture', 'boundaries'],
    relations: [{target: 'note-beta', type: 'related_notes'}],
    metadata: {perspective: 'architecture/component-boundary'},
  },
  {
    id: 'note-beta',
    title: 'Incremental Projection Index',
    path: '.work-bundle/knowledge/notes/development-design/projection-index.md',
    status: 'draft',
    tags: ['architecture'],
    relations: [],
    metadata: {perspective: 'development-design/patterns'},
  },
];

test('KnowledgeScene renders full-bleed 3D backdrop, auto-collapsible left catalogue, and distinct Notes & Tags views', () => {
  const notesHtml = renderToStaticMarkup(
    createElement(KnowledgeScene, {
      notes: SAMPLE_NOTES,
      noteId: '',
      mode: 'notes',
      focusedTag: '',
      diagnostics: [],
      navigate: () => {},
    }),
  );
  assert.match(notesHtml, /class="workspace-view knowledge-view"/);
  assert.match(notesHtml, /data-testid="knowledge-scene"/);
  assert.match(notesHtml, /data-catalogue-drawer="true" data-expanded="false"/);
  assert.match(notesHtml, /aria-expanded="false"/);
  assert.match(notesHtml, /Domain Boundary Authority/);
  assert.doesNotMatch(notesHtml, /<select/);

  const tagsOverviewHtml = renderToStaticMarkup(
    createElement(KnowledgeScene, {
      notes: SAMPLE_NOTES,
      noteId: '',
      mode: 'tags',
      focusedTag: '',
      diagnostics: [],
      navigate: () => {},
    }),
  );
  assert.match(tagsOverviewHtml, /data-view="tags"/);
  assert.match(tagsOverviewHtml, /#architecture/);
  assert.match(tagsOverviewHtml, /#boundaries/);
  assert.match(tagsOverviewHtml, /2 topic tags/);

  const tagFocusHtml = renderToStaticMarkup(
    createElement(KnowledgeScene, {
      notes: SAMPLE_NOTES,
      noteId: '',
      mode: 'tags',
      focusedTag: 'architecture',
      diagnostics: [],
      navigate: () => {},
    }),
  );
  assert.match(tagFocusHtml, /All tags/);
  assert.match(tagFocusHtml, /#architecture constellation/);

  const emptyHtml = renderToStaticMarkup(
    createElement(KnowledgeScene, {
      notes: [],
      noteId: '',
      mode: 'notes',
      focusedTag: '',
      diagnostics: [],
      navigate: () => {},
    }),
  );
  assert.match(emptyHtml, /No curated notes are available/);
  assert.match(emptyHtml, /data-testid="knowledge-language-indicator"/);
  assert.match(emptyHtml, /data-language="en"/);
});

test('KnowledgeScene renders knowledge language indicator and non-hover warnings across notes, tags, and empty states', () => {
  const workspaceOverride = {
    language: 'zh-CN',
    source: 'workspace' as const,
    valid: true,
    indexCompatibility: 'degraded' as const,
    warning:
      "Configured knowledge language 'zh-CN' is non-English while the active FTS5 (unicode61) and vector (BAAI/bge-small-en-v1.5) backend is English-optimized; lexical and semantic recall may degrade.",
    diagnostics: [],
  };

  for (const mode of ['notes', 'tags'] as const) {
    const html = renderToStaticMarkup(
      createElement(KnowledgeScene, {
        notes: SAMPLE_NOTES,
        knowledgeLanguage: workspaceOverride,
        noteId: '',
        mode,
        focusedTag: '',
        diagnostics: [],
        navigate: () => {},
      }),
    );
    assert.match(html, /data-testid="knowledge-language-indicator"/);
    assert.match(html, /data-language="zh-CN"/);
    assert.match(html, /data-source="workspace"/);
    assert.match(html, /data-compatibility="degraded"/);
    assert.match(html, /workspace/);
    assert.match(html, /non-EN index/);
    assert.match(html, /data-testid="knowledge-language-warning"/);
    assert.match(html, /BAAI\/bge-small-en-v1\.5/);
  }

  const invalidEmptyHtml = renderToStaticMarkup(
    createElement(KnowledgeScene, {
      notes: [],
      knowledgeLanguage: {
        language: 'en',
        source: 'default',
        valid: false,
        indexCompatibility: 'compatible',
        diagnostics: [
          {
            code: 'WB_INFRASTRUCTURE_SCHEMA_INVALID',
            message: 'Workspace knowledge language settings failed validation',
          },
        ],
      },
      noteId: '',
      mode: 'notes',
      focusedTag: '',
      diagnostics: [],
      navigate: () => {},
    }),
  );
  assert.match(invalidEmptyHtml, /data-testid="knowledge-language-indicator"/);
  assert.match(invalidEmptyHtml, /data-valid="false"/);
  assert.match(invalidEmptyHtml, /invalid/);
  assert.match(invalidEmptyHtml, /data-testid="knowledge-language-warning"/);
  assert.match(invalidEmptyHtml, /Workspace knowledge language settings failed validation/);
});
