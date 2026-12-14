import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Focus,
  Globe,
  RotateCcw,
  Search,
  Tag,
} from 'lucide-react';
import type {Diagnostic, KnowledgeLanguagePolicy, Note} from '../../shared/contracts.ts';
import {buildKnowledgeLayout, type KnowledgeMode, type Point3, type Selection} from '../state.ts';
import {useColorScheme} from '../theme.ts';
import ReadOnlyViewer from './ReadOnlyViewer.tsx';
import {statusTone} from './dashboard/display.ts';
import {
  buildKnowledgeAtlasPages,
  disposeKnowledgeAtlasPages,
  pickKnowledgeHitBox,
  updateKnowledgeAtlasPages,
  type KnowledgeAtlasItem,
  type KnowledgeAtlasPage,
  type KnowledgeProjectedHitBox,
} from './knowledgeAtlas.ts';
import {Badge} from './viz/Badge.tsx';
import {Clip} from './viz/Clip.tsx';
import {CopyButton} from './viz/Copy.tsx';

interface SceneHandle {
  focus: (id: string) => void;
  reset: () => void;
  render: () => void;
  setDocked: () => void;
}

interface Pose {
  tag: string;
  position: THREE.Vector3;
  target: THREE.Vector3;
}

const point = (p: Point3) => new THREE.Vector3(p.x, p.y, p.z);
const hasTag = (note: Note, tag: string) => (note.tags.length ? note.tags : ['Untagged']).includes(tag);
const labelPixelsPerWorldUnit = 24;

const sceneTokens = {
  ground: ['--scene-ground', '#0b141e'],
  sky: ['--scene-sky', '#e7faff'],
  key: ['--scene-key-light', '#ffffff'],
  horizon: ['--scene-horizon', '#192b47'],
  note: ['--scene-note', '#79d8df'],
  noteSelected: ['--scene-note-selected', '#ffcb77'],
  noteSelectedGlow: ['--scene-note-selected-glow', '#231805'],
  tag: ['--scene-tag', '#a9b2f0'],
  tagFocused: ['--scene-tag-focused', '#d3c5ff'],
  tagFocusedGlow: ['--scene-tag-focused-glow', '#181326'],
  edge: ['--scene-edge', '#57728a'],
  edgeRelated: ['--scene-edge-related', '#f5c376'],
  grid: ['--scene-grid', '#263c52'],
  gridCenter: ['--scene-grid-center', '#536278'],
} as const;

const PERSPECTIVE_TOKENS = [
  '--kb-p0',
  '--kb-p1',
  '--kb-p2',
  '--kb-p3',
  '--kb-p4',
  '--kb-p5',
  '--kb-p6',
  '--kb-p7',
] as const;

const FALLBACK_PERSPECTIVE_TOKENS = [
  '--ws-fg-0',
  '--ws-fg-1',
  '--ws-fg-2',
  '--ws-fg-3',
  '--ws-fg-4',
  '--ws-fg-5',
  '--ws-fg-6',
  '--ws-fg-7',
  '--ws-fg-8',
  '--ws-fg-9',
] as const;

export type ScenePalette = Record<keyof typeof sceneTokens, string>;

/** Scene colours come from design tokens; WebGL needs plain hex or rgb(), so anything else keeps the dark fallback. */
export function scenePalette(read: (token: string) => string): ScenePalette {
  return Object.fromEntries(
    Object.entries(sceneTokens).map(([key, [token, fallback]]) => {
      const value = read(token).trim();
      return [
        key,
        /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\([\d.,\s%]+\))$/i.test(value) ? value : fallback,
      ];
    }),
  ) as ScenePalette;
}

export function createSceneControls(camera: THREE.PerspectiveCamera, element: HTMLElement): OrbitControls {
  const controls = new OrbitControls(camera, element);
  controls.enableDamping = false;
  controls.minDistance = 3;
  controls.maxDistance = 650;
  controls.screenSpacePanning = true;
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
  return controls;
}

export interface BillboardProjection {
  x: number;
  y: number;
  scale: number;
  left: number;
  top: number;
  width: number;
  height: number;
  visible: boolean;
  transform: string;
}

export function projectSceneLabel(
  position: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  viewport: {width: number; height: number},
  size: {width: number; height: number},
): BillboardProjection | null {
  const view = position.clone().applyMatrix4(camera.matrixWorldInverse);
  const depth = -view.z;
  const projectionY = camera.projectionMatrix.elements[5];
  const p = position.clone().project(camera);
  if (
    depth <= 0 ||
    p.z <= -1 ||
    p.z >= 1 ||
    ![depth, p.x, p.y, p.z, projectionY, viewport.width, viewport.height, size.width, size.height].every(
      Number.isFinite,
    ) ||
    projectionY <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    size.width <= 0 ||
    size.height <= 0
  ) {
    return null;
  }
  const scale = (viewport.height * projectionY) / (2 * depth * labelPixelsPerWorldUnit);
  const width = size.width * scale;
  const height = size.height * scale;
  const x = ((p.x + 1) * viewport.width) / 2;
  const y = ((-p.y + 1) * viewport.height) / 2;
  const left = x - width / 2;
  const top = y - height * 1.4;
  if (![scale, width, height, x, y, left, top].every(Number.isFinite)) return null;
  return {
    x,
    y,
    scale,
    left,
    top,
    width,
    height,
    visible: left > 12 && left + width < viewport.width - 12 && top > 12 && top + height < viewport.height - 18,
    transform: 'translate(-50%, -100%) scale(' + scale + ')',
  };
}

export function sceneLabelsOverlap(a: BillboardProjection, b: BillboardProjection): boolean {
  return (
    a.left < b.left + b.width + 10 &&
    a.left + a.width + 10 > b.left &&
    a.top < b.top + b.height + 7 &&
    a.top + a.height + 7 > b.top
  );
}

function stableHashIndex(key: string, modulo: number): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % modulo;
}

/** Extract a concise perspective label from note metadata or relative directory path. */
export function notePerspective(note: Note): string {
  const raw = note.metadata?.perspective;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  const rel = note.path.replace(/^.*\/notes\//, '');
  const parts = rel.split('/').filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join('/') : 'general';
}

function isPlainCssColor(value: string): boolean {
  return /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\([\d.,\s%]+\))$/i.test(value.trim());
}

const DEFAULT_KNOWLEDGE_LANGUAGE: KnowledgeLanguagePolicy = {
  language: 'en',
  source: 'default',
  valid: true,
  indexCompatibility: {
    status: 'compatible',
    profile: 'en',
    embeddingModel: 'BAAI/bge-small-en-v1.5',
    embeddingModelVersion: 'v1.5',
    dimensions: 384,
    ftsTokenizer: 'unicode61',
    warning: null,
  },
  diagnostics: [],
};

function shortEmbeddingModelName(model: string): string {
  const slash = model.lastIndexOf('/');
  return slash >= 0 ? model.slice(slash + 1) : model;
}

export function formatKnowledgeLanguage(tag: string): {label: string; code: string} {
  const code = tag.trim() || 'en';
  try {
    const names = new Intl.DisplayNames(['en'], {type: 'language'});
    const label = names.of(code);
    if (label && label.toLowerCase() !== code.toLowerCase()) {
      return {label, code};
    }
  } catch {
    // Fall back to canonical tag when Intl.DisplayNames cannot resolve it.
  }
  return {label: code, code};
}

export default function KnowledgeScene({
  notes,
  knowledgeLanguage,
  noteId,
  mode,
  focusedTag,
  diagnostics,
  navigate,
}: {
  notes: Note[];
  knowledgeLanguage?: KnowledgeLanguagePolicy;
  noteId: string;
  mode: KnowledgeMode;
  focusedTag: string;
  diagnostics: Diagnostic[];
  navigate: (patch: Partial<Selection>) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<SceneHandle | null>(null);
  const selectedRef = useRef(noteId);
  selectedRef.current = noteId;
  const hoveredRef = useRef<string | null>(null);
  const poses = useRef(new Map<string, Pose>());

  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{x: number; y: number} | null>(null);

  const [drawerHovered, setDrawerHovered] = useState(false);
  const [drawerFocused, setDrawerFocused] = useState(false);
  const [drawerPinned, setDrawerPinned] = useState(false);
  const [drawerDismissed, setDrawerDismissed] = useState(false);
  const drawerPointerRef = useRef(false);
  const drawerSuppressFocusRef = useRef(false);
  const drawerTabRef = useRef<HTMLButtonElement>(null);

  const searchInputId = useId();
  const drawerListId = useId();
  const scheme = useColorScheme();

  const selected = notes.find(n => n.id === noteId);
  const tag = mode === 'tags' ? (focusedTag || selected?.tags[0] || (selected ? 'Untagged' : '')) : '';
  const layout = useMemo(() => buildKnowledgeLayout(notes, mode, tag), [notes, mode, tag]);
  const anchored = !!selected && layout.notes.some(n => n.id === selected.id);
  const anchoredRef = useRef(anchored);
  anchoredRef.current = anchored;
  const referenceDiagnostics = diagnostics.filter(
    d => d.code === 'NOTE_REFERENCE_UNAVAILABLE' || d.code === 'NOTE_REFERENCE_DIAGNOSTICS_LIMIT',
  );
  const effectiveLanguage = knowledgeLanguage ?? DEFAULT_KNOWLEDGE_LANGUAGE;
  const langDisplay = formatKnowledgeLanguage(effectiveLanguage.language);
  const compat = effectiveLanguage.indexCompatibility;
  const modelLabel = shortEmbeddingModelName(compat.embeddingModel);
  const languageIssues: Diagnostic[] = [
    ...effectiveLanguage.diagnostics,
    ...(compat.warning
      ? [{code: 'KNOWLEDGE_LANGUAGE_INDEX_WARNING', message: compat.warning}]
      : []),
  ];
  const hasLanguageAlert = !effectiveLanguage.valid || Boolean(compat.warning);
  const languageAriaLabel = `Knowledge language: ${langDisplay.label} (${langDisplay.code}), source: ${effectiveLanguage.source}, index profile: ${compat.profile}, embedding: ${compat.embeddingModel} (${compat.dimensions}d), FTS5 tokenizer: ${compat.ftsTokenizer}${
    !effectiveLanguage.valid ? ', invalid language settings' : ''
  }`;
  const languageIndicator = (
    <div
      className={'knowledge-hud-pill knowledge-language-pill' + (hasLanguageAlert ? ' is-warning' : '')}
      role="group"
      data-testid="knowledge-language-indicator"
      data-language={effectiveLanguage.language}
      data-source={effectiveLanguage.source}
      data-valid={effectiveLanguage.valid ? 'true' : 'false'}
      data-compatibility={compat.status}
      data-profile={compat.profile}
      data-embedding-model={compat.embeddingModel}
      data-dimensions={String(compat.dimensions)}
      data-fts-tokenizer={compat.ftsTokenizer}
      title={`${compat.embeddingModel} (${compat.dimensions}d) · FTS5 ${compat.ftsTokenizer}`}
      aria-label={languageAriaLabel}
    >
      <Globe size={13} aria-hidden="true" />
      <span>{langDisplay.label}</span>
      {langDisplay.label !== langDisplay.code && <span className="mono muted">{langDisplay.code}</span>}
      {effectiveLanguage.source === 'workspace' && <Badge tone="blue">workspace</Badge>}
      <span className="mono muted" data-testid="knowledge-index-profile">
        {modelLabel} · {compat.ftsTokenizer}
      </span>
      {!effectiveLanguage.valid && <Badge tone="amber">invalid</Badge>}
    </div>
  );

  const noteById = useMemo(() => new Map(notes.map(n => [n.id, n])), [notes]);
  const tagById = useMemo(() => new Map(layout.tags.map(t => [t.id, t])), [layout.tags]);

  const queryNorm = searchQuery.trim().toLowerCase();
  const visibleNotes = useMemo(() => {
    const base = mode === 'tags' && tag ? notes.filter(n => hasTag(n, tag)) : notes;
    if (!queryNorm) return base;
    return base.filter(
      n =>
        n.title.toLowerCase().includes(queryNorm) ||
        n.id.toLowerCase().includes(queryNorm) ||
        notePerspective(n).toLowerCase().includes(queryNorm) ||
        n.tags.some(t => t.toLowerCase().includes(queryNorm)),
    );
  }, [notes, mode, tag, queryNorm]);

  const sortedTags = useMemo(() => {
    const base = [...layout.tags].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
    if (!queryNorm) return base;
    return base.filter(t => t.id.toLowerCase().includes(queryNorm));
  }, [layout.tags, queryNorm]);

  const matchingAtlasIds = useMemo(() => {
    if (!queryNorm) return null;
    if (mode === 'tags' && !tag) {
      return new Set(sortedTags.map(t => 'tag:' + t.id));
    }
    return new Set(visibleNotes.map(n => n.id));
  }, [queryNorm, mode, tag, sortedTags, visibleNotes]);
  const matchingRef = useRef(matchingAtlasIds);
  matchingRef.current = matchingAtlasIds;

  const isDrawerExpanded = !drawerDismissed && (drawerPinned || drawerHovered || drawerFocused);

  const openNote = (id: string) => {
    const note = noteById.get(id);
    if (!note) return;
    navigate({
      noteId: id,
      ...(mode === 'tags' && !hasTag(note, tag) ? {knowledgeTag: note.tags[0] ?? 'Untagged'} : {}),
    });
    handle.current?.focus(id);
  };

  const focusTag = (name: string) => {
    setHoveredId(null);
    setHoverPos(null);
    navigate({knowledgeTag: name, noteId: selected && name && hasTag(selected, name) ? noteId : ''});
  };

  const changeMode = (next: KnowledgeMode) => {
    setHoveredId(null);
    setHoverPos(null);
    setSearchQuery('');
    navigate({
      knowledgeView: next,
      ...(next === 'tags' && selected && !hasTag(selected, focusedTag)
        ? {knowledgeTag: selected.tags[0] ?? 'Untagged'}
        : {}),
    });
  };

  const actions = useRef({
    openNote,
    focusTag,
    clearNote: () => navigate({noteId: ''}),
  });
  actions.current = {
    openNote,
    focusTag,
    clearNote: () => navigate({noteId: ''}),
  };

  const handleCatalogueHover = (id: string | null) => {
    hoveredRef.current = id;
    setHoveredId(id);
    setHoverPos(null);
    handle.current?.render();
  };

  useEffect(() => {
    const element = host.current;
    if (!element || !notes.length) return;
    setReady(false);
    setError('');

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
    } catch {
      setError('3D rendering unavailable. Enable WebGL to navigate the knowledge scene.');
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const styles = getComputedStyle(element);
    const readToken = (token: string) => styles.getPropertyValue(token).trim();
    const palette = scenePalette(readToken);
    const isDark =
      document.documentElement.dataset.theme === 'light'
        ? false
        : document.documentElement.dataset.theme === 'dark'
          ? true
          : !window.matchMedia?.('(prefers-color-scheme: light)').matches;
    const kbPerspective = PERSPECTIVE_TOKENS.map(tok => readToken(tok)).filter(isPlainCssColor);
    const perspectiveColors = kbPerspective.length
      ? kbPerspective
      : FALLBACK_PERSPECTIVE_TOKENS.map(tok => readToken(tok)).filter(isPlainCssColor);

    const surface = document.createElement('div');
    surface.style.position = 'absolute';
    surface.style.inset = '0';
    element.prepend(surface);

    renderer.domElement.setAttribute(
      'aria-label',
      mode === 'notes' ? 'Three.js related notes scene' : 'Three.js weighted tags scene',
    );
    renderer.domElement.dataset.testid = 'three-scene';
    surface.append(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 2000);
    const controls = createSceneControls(camera, surface);

    const positions = new Map(layout.notes.map(n => [n.id, point(n.position)]));
    const groups = new Map(layout.tags.map(t => [t.id, point(t.position)]));
    const disposables: {dispose: () => void}[] = [];

    // Compute scene center and calibrated spatial spread
    const groupPoints = tag
      ? [groups.get(tag)].filter((p): p is THREE.Vector3 => !!p)
      : [...groups.values()];
    const allPoints = [...positions.values(), ...groupPoints];
    const box = new THREE.Box3().setFromPoints(allPoints);
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const distances = allPoints.map(p => p.distanceTo(center)).sort((a, b) => a - b);
    const percentileRadius = distances.length
      ? distances[Math.min(distances.length - 1, Math.floor(distances.length * 0.82))]!
      : 14;
    const size = Math.max(11, percentileRadius);
    const cameraDir = new THREE.Vector3(0.24, 0.36, 1.0).normalize();

    const applyDockOffset = () => {
      const w = Math.max(1, element.clientWidth);
      const h = Math.max(1, element.clientHeight);
      if (anchoredRef.current && w >= 720) {
        const dockW = Math.min(480, Math.round(w * 0.46));
        camera.setViewOffset(w, h, Math.round(dockW * 0.5), 0, w, h);
      } else {
        camera.clearViewOffset();
      }
    };

    const fit = () => {
      const focused = layout.tags.find(t => t.id === tag);
      const target = focused ? point(focused.position) : center;
      const w = Math.max(1, element.clientWidth);
      const h = Math.max(1, element.clientHeight);
      const aspect = w / h;
      const mobileScale = aspect < 0.85 ? 1.24 : 1.0;
      const radius = focused ? Math.max(7.5, focused.spread * 1.48 * mobileScale) : size * mobileScale;
      const distance =
        (radius / (Math.tan((48 * Math.PI) / 360) * Math.min(1, aspect))) * (focused ? 1.06 : 0.88);
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(cameraDir, distance);
      controls.update();
      applyDockOffset();
      return camera.position.distanceTo(target);
    };

    const defaultDist = fit();
    const saved = poses.current.get(mode + ':' + tag);
    if (saved && saved.tag === tag) {
      camera.position.copy(saved.position);
      controls.target.copy(saved.target);
      controls.update();
    }

    // Subtle atmospheric 3D starfield dust around the spatial center
    const starCount = 140;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i += 1) {
      const theta = stableHashIndex('t:' + i, 3600) * (Math.PI / 1800);
      const phi = Math.acos(1 - 2 * ((stableHashIndex('p:' + i, 1000) + 0.5) / 1000));
      const r = size * (1.05 + (stableHashIndex('r:' + i, 100) / 100) * 1.35);
      starPos[i * 3] = center.x + r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = center.y + r * Math.cos(phi) * 0.72;
      starPos[i * 3 + 2] = center.z + r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: palette.edge,
      size: 1.5,
      sizeAttenuation: false,
      transparent: true,
      opacity: isDark ? 0.35 : 0.28,
      depthWrite: false,
    });
    scene.add(new THREE.Points(starGeo, starMat));
    disposables.push(starGeo, starMat);

    // Subtle horizontal orbital reference rings for depth framing
    const ringOrigin = tag && groups.has(tag) ? groups.get(tag)! : center;
    const focusedObj = tag ? layout.tags.find(t => t.id === tag) : undefined;
    const baseRingR = focusedObj ? Math.max(5, focusedObj.spread) : Math.max(10, size * 0.65);
    const ringY = focusedObj ? ringOrigin.y - 2.2 : box.isEmpty() ? -6 : box.min.y - 4;
    for (const mult of [0.55, 1.0]) {
      const segs = 72;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(ringOrigin.x + Math.cos(a) * baseRingR * mult, ringY, ringOrigin.z + Math.sin(a) * baseRingR * mult));
      }
      const rGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const rMat = new THREE.LineBasicMaterial({
        color: palette.gridCenter,
        transparent: true,
        opacity: mult < 1 ? 0.16 : 0.22,
      });
      scene.add(new THREE.LineLoop(rGeo, rMat));
      disposables.push(rGeo, rMat);
    }

    // Build 3D edge geometry (vertex-colored gradient edges + camera-scaled open chevrons)
    interface SceneEdgeRef {
      source: string;
      target: string;
      material: THREE.LineBasicMaterial;
      chevron?: THREE.LineSegments;
      chevronMat?: THREE.LineBasicMaterial;
      targetPos: THREE.Vector3;
      direction: THREE.Vector3;
      length: number;
    }
    const edges: SceneEdgeRef[] = [];
    const upVec = new THREE.Vector3(0, 1, 0);
    const edgeStartCol = new THREE.Color(palette.edge);
    const edgeEndCol = new THREE.Color(palette.edgeRelated);
    // Slender crossed open V-chevron geometry pointing +Y at local origin
    const sharedChevronGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-0.24, -0.72, 0),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.24, -0.72, 0),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.72, -0.24),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.72, 0.24),
    ]);
    disposables.push(sharedChevronGeo);

    const addEdge = (a: THREE.Vector3, b: THREE.Vector3, related: boolean, source: string, target: string) => {
      const geometry = new THREE.BufferGeometry().setFromPoints([a, b]);
      const delta = b.clone().sub(a);
      const length = delta.length();
      const direction = length > 0.01 ? delta.clone().divideScalar(length) : upVec.clone();

      let material: THREE.LineBasicMaterial;
      if (related) {
        geometry.setAttribute(
          'color',
          new THREE.Float32BufferAttribute(
            [edgeStartCol.r, edgeStartCol.g, edgeStartCol.b, edgeEndCol.r, edgeEndCol.g, edgeEndCol.b],
            3,
          ),
        );
        material = new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: isDark ? 0.44 : 0.38,
        });
      } else {
        material = new THREE.LineBasicMaterial({
          color: palette.edge,
          transparent: true,
          opacity: isDark ? 0.28 : 0.26,
        });
      }
      scene.add(new THREE.Line(geometry, material));
      disposables.push(geometry, material);

      let chevron: THREE.LineSegments | undefined;
      let chevronMat: THREE.LineBasicMaterial | undefined;
      if (related && length > 0.25) {
        chevronMat = new THREE.LineBasicMaterial({
          color: palette.edgeRelated,
          transparent: true,
          opacity: isDark ? 0.34 : 0.3,
        });
        chevron = new THREE.LineSegments(sharedChevronGeo, chevronMat);
        chevron.quaternion.setFromUnitVectors(upVec, direction);
        scene.add(chevron);
        disposables.push(chevronMat);
      }
      edges.push({source, target, material, chevron, chevronMat, targetPos: b, direction, length});
    };

    if (mode === 'notes') {
      for (const edge of layout.edges) {
        const a = positions.get(edge.source);
        const b = positions.get(edge.target);
        if (a && b) addEdge(a, b, true, edge.source, edge.target);
      }
    } else if (tag && groups.has(tag)) {
      const centerTagPos = groups.get(tag)!;
      for (const node of layout.notes) {
        const p = positions.get(node.id);
        if (p) addEdge(centerTagPos, p, false, 'tag:' + tag, node.id);
      }
    }

    // Prepare floating typographic atlas items (replacing balls with crisp names!)
    const atlasItems: KnowledgeAtlasItem[] = [];
    if (mode === 'tags') {
      for (const group of layout.tags.filter(g => !tag || g.id === tag)) {
        const p = groups.get(group.id)!;
        const isFocused = group.id === tag;
        const tagColor = isFocused
          ? palette.tagFocused
          : perspectiveColors[stableHashIndex(group.id, Math.max(1, perspectiveColors.length))] ?? palette.tag;
        atlasItems.push({
          id: 'tag:' + group.id,
          label: group.id,
          kind: 'tag',
          x: p.x,
          y: p.y,
          z: p.z,
          fontSize: isFocused ? 16 : Math.round(11 + Math.min(5, Math.log2(group.count + 1) * 1.35)),
          color: tagColor,
          count: group.count,
          emphasized: isFocused,
          selected: isFocused,
        });
      }
    }

    const inboundCount = new Map<string, number>();
    for (const e of layout.edges) {
      inboundCount.set(e.source, (inboundCount.get(e.source) ?? 0) + 1);
      inboundCount.set(e.target, (inboundCount.get(e.target) ?? 0) + 1);
    }

    for (const nodeLayout of layout.notes) {
      const p = positions.get(nodeLayout.id)!;
      const note = noteById.get(nodeLayout.id);
      if (!note) continue;
      const persp = notePerspective(note);
      const isSelected = note.id === selectedRef.current;
      const color = isSelected
        ? palette.noteSelected
        : mode === 'notes' && perspectiveColors.length > 0
          ? perspectiveColors[stableHashIndex(persp, perspectiveColors.length)]!
          : palette.note;
      const degree = inboundCount.get(note.id) ?? 0;
      atlasItems.push({
        id: note.id,
        label: note.title,
        kind: 'note',
        x: p.x,
        y: p.y,
        z: p.z,
        fontSize: isSelected ? 14 : mode === 'tags' ? 12.5 : degree > 2 ? 13.5 : 12,
        color,
        status: note.status,
        selected: isSelected,
      });
    }

    let atlasPages: KnowledgeAtlasPage[] = buildKnowledgeAtlasPages(atlasItems, {
      isDark,
      fogColor: palette.ground,
      haloColor: palette.ground,
      dpr,
      viewport: {
        width: element.clientWidth || 960,
        height: element.clientHeight || 620,
      },
      baseDistance: defaultDist,
    });
    for (const page of atlasPages) scene.add(page.mesh);

    // Selection reticle ring positioned around the active note in 3D space
    const reticleSegs = 40;
    const reticlePts: THREE.Vector3[] = [];
    for (let i = 0; i < reticleSegs; i += 1) {
      const a = (i / reticleSegs) * Math.PI * 2;
      reticlePts.push(new THREE.Vector3(Math.cos(a) * 1.35, 0, Math.sin(a) * 1.35));
    }
    const reticleGeo = new THREE.BufferGeometry().setFromPoints(reticlePts);
    const reticleMat = new THREE.LineBasicMaterial({
      color: palette.noteSelected,
      transparent: true,
      opacity: 0.68,
    });
    const reticleRing = new THREE.LineLoop(reticleGeo, reticleMat);
    reticleRing.visible = false;
    scene.add(reticleRing);
    disposables.push(reticleGeo, reticleMat);

    let lastHitBoxes: KnowledgeProjectedHitBox[] = [];

    const render = () => {
      camera.updateMatrixWorld();
      const activeId = hoveredRef.current || selectedRef.current || '';
      const selPos = selectedRef.current ? positions.get(selectedRef.current) : undefined;
      if (selPos) {
        const selDist = camera.position.distanceTo(selPos);
        const ringScale = Math.min(1.0, Math.max(0.24, selDist * 0.02));
        reticleRing.position.copy(selPos);
        reticleRing.scale.setScalar(ringScale);
        reticleRing.visible = true;
      } else {
        reticleRing.visible = false;
      }
      const activeNeighbors = new Set<string>();
      if (activeId) {
        activeNeighbors.add(activeId);
        for (const e of layout.edges) {
          if (e.source === activeId) activeNeighbors.add(e.target);
          if (e.target === activeId) activeNeighbors.add(e.source);
        }
        if (tag && mode === 'tags') {
          activeNeighbors.add('tag:' + tag);
        }
      }

      const highlighted = new Set<string>();
      const dimmed = new Set<string>();
      const matched = matchingRef.current;
      for (const item of atlasItems) {
        if (matched) {
          if (matched.has(item.id) || item.id === selectedRef.current || item.id === hoveredRef.current) {
            highlighted.add(item.id);
          } else {
            dimmed.add(item.id);
          }
        } else if (activeId) {
          if (activeNeighbors.has(item.id)) highlighted.add(item.id);
          else dimmed.add(item.id);
        }
      }

      for (const edge of edges) {
        const incident = !!activeId && (edge.source === activeId || edge.target === activeId);
        edge.material.opacity = activeId
          ? incident
            ? 0.94
            : 0.08
          : mode === 'notes'
            ? isDark
              ? 0.44
              : 0.36
            : isDark
              ? 0.28
              : 0.26;
        if (edge.chevron && edge.chevronMat) {
          const camDist = camera.position.distanceTo(edge.targetPos);
          const chevronScale = Math.min(0.68, Math.max(0.11, camDist * 0.014));
          const pullback = Math.min(edge.length * 0.34, chevronScale * 2.3);
          edge.chevron.scale.setScalar(chevronScale);
          edge.chevron.position.copy(edge.targetPos).addScaledVector(edge.direction, -pullback);
          edge.chevronMat.opacity = activeId ? (incident ? 0.95 : 0.08) : isDark ? 0.34 : 0.28;
        }
      }

      lastHitBoxes = updateKnowledgeAtlasPages(
        atlasPages,
        camera,
        {width: element.clientWidth || 960, height: element.clientHeight || 620},
        defaultDist,
        dimmed,
        highlighted,
      );

      renderer.render(scene, camera);
    };

    const focus = (id: string) => {
      const p = positions.get(id) ?? groups.get(id.replace(/^tag:/, ''));
      if (!p) return;
      controls.target.copy(p);
      const focusDist = Math.max(12, Math.min(defaultDist * 0.58, 22));
      camera.position.copy(p).addScaledVector(cameraDir, focusDist);
      controls.update();
      applyDockOffset();
      render();
    };

    const resize = () => {
      const w = Math.max(1, element.clientWidth);
      const h = Math.max(1, element.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      applyDockOffset();
      camera.updateProjectionMatrix();
      render();
    };

    handle.current = {
      focus,
      reset: () => {
        fit();
        render();
      },
      render,
      setDocked: () => {
        applyDockOffset();
        camera.updateProjectionMatrix();
        render();
      },
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    window.addEventListener('resize', resize);
    controls.addEventListener('change', render);

    let down: {x: number; y: number; pointerId: number} | null = null;
    const pointerMove = (e: PointerEvent) => {
      if (down) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = pickKnowledgeHitBox(lastHitBoxes, x, y, 6);
      const nextId = hit?.nodeId ?? null;
      surface.style.cursor = hit ? 'pointer' : 'grab';
      if (hoveredRef.current !== nextId) {
        hoveredRef.current = nextId;
        setHoveredId(nextId);
        render();
      }
      if (hit) {
        setHoverPos({x, y});
      } else {
        setHoverPos(null);
      }
    };
    const pointerLeave = () => {
      surface.style.cursor = 'grab';
      if (hoveredRef.current !== null) {
        hoveredRef.current = null;
        setHoveredId(null);
        setHoverPos(null);
        render();
      }
    };
    const pointerDown = (e: PointerEvent) => {
      if (e.button === 1) e.preventDefault();
      down = e.button === 0 ? {x: e.clientX, y: e.clientY, pointerId: e.pointerId} : null;
    };
    const pointerCancel = () => {
      down = null;
    };
    const pointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const start = down;
      down = null;
      if (!start || start.pointerId !== e.pointerId || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) {
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      const hit = pickKnowledgeHitBox(lastHitBoxes, e.clientX - rect.left, e.clientY - rect.top, 6);
      if (!hit) {
        if (selectedRef.current) actions.current.clearNote();
        return;
      }
      if (hit.item.kind === 'tag') {
        actions.current.focusTag(hit.nodeId.replace(/^tag:/, ''));
      } else {
        actions.current.openNote(hit.nodeId);
      }
    };

    surface.addEventListener('pointermove', pointerMove);
    surface.addEventListener('pointerleave', pointerLeave);
    surface.addEventListener('pointerdown', pointerDown);
    surface.addEventListener('pointerup', pointerUp);
    surface.addEventListener('pointercancel', pointerCancel);
    resize();
    setReady(true);

    return () => {
      poses.current.set(mode + ':' + tag, {
        tag,
        position: camera.position.clone(),
        target: controls.target.clone(),
      });
      observer.disconnect();
      window.removeEventListener('resize', resize);
      controls.removeEventListener('change', render);
      controls.dispose();
      surface.removeEventListener('pointermove', pointerMove);
      surface.removeEventListener('pointerleave', pointerLeave);
      surface.removeEventListener('pointerdown', pointerDown);
      surface.removeEventListener('pointerup', pointerUp);
      surface.removeEventListener('pointercancel', pointerCancel);
      disposeKnowledgeAtlasPages(atlasPages);
      atlasPages = [];
      disposables.forEach(d => d.dispose());
      renderer.dispose();
      surface.remove();
      handle.current = null;
    };
  }, [layout, mode, tag, scheme]);

  useEffect(() => {
    handle.current?.setDocked();
  }, [noteId, queryNorm, anchored]);
  const hoveredTagId = hoveredId?.startsWith('tag:') ? hoveredId.slice(4) : null;
  const hoveredTagObj = hoveredTagId ? tagById.get(hoveredTagId) : undefined;
  const hoveredNoteObj = hoveredId && !hoveredTagId ? noteById.get(hoveredId) : undefined;

  const handleDrawerPointerDown = () => {
    drawerPointerRef.current = true;
    window.requestAnimationFrame(() => {
      drawerPointerRef.current = false;
    });
  };
  const handleDrawerFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (drawerSuppressFocusRef.current) {
      drawerSuppressFocusRef.current = false;
      return;
    }
    if (!drawerPointerRef.current && ((e.target as Node | null) === drawerTabRef.current || !drawerHovered)) {
      setDrawerDismissed(false);
      setDrawerFocused(true);
    }
  };
  const handleDrawerBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (!e.currentTarget.contains(next)) {
      setDrawerFocused(false);
    }
  };
  const handleDrawerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && isDrawerExpanded) {
      e.preventDefault();
      drawerSuppressFocusRef.current = true;
      setDrawerPinned(false);
      setDrawerFocused(false);
      setDrawerDismissed(true);
      drawerTabRef.current?.focus();
    }
  };

  if (!notes.length) {
    return (
      <section className="workspace-view knowledge-view is-empty" aria-labelledby="knowledge-title">
        <div className="knowledge-empty-card hud-panel">
          <h1 id="knowledge-title">Knowledge base</h1>
          <div className="knowledge-empty-language">{languageIndicator}</div>
          <p>No curated notes are available in this workspace.</p>
          {languageIssues.length > 0 && (
            <div className="knowledge-language-alert" role="status" data-testid="knowledge-language-warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <div>
                {languageIssues.map((d, i) => (
                  <p key={i}>{d.message}</p>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      className="workspace-view knowledge-view"
      aria-labelledby="knowledge-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && mode === 'tags' && tag && !selected) {
          focusTag('');
        }
      }}
    >
      {/* Full-bleed 3D WebGL background canvas */}
      <div
        ref={host}
        className="knowledge-scene"
        data-testid="knowledge-scene"
        data-view={mode}
        data-focus-tag={tag}
        data-note-count={layout.notes.length}
        data-edge-count={layout.edges.length}
        aria-label={'Navigable Three.js ' + (mode === 'notes' ? 'related notes' : 'tag') + ' scene'}
        aria-busy={!ready && !error}
      >
        {error && (
          <p role="alert" className="scene-error hud-panel">
            {error}
          </p>
        )}
      </div>

      {/* Hover Tooltip over active 3D label */}
      {(hoveredNoteObj || hoveredTagObj) && hoverPos && (
        <div
          className="knowledge-hover-tip hud-panel"
          style={{
            left: `${Math.max(16, Math.min(hoverPos.x + 16, 760))}px`,
            top: `${Math.max(70, hoverPos.y - 10)}px`,
          }}
          role="status"
        >
          {hoveredTagObj ? (
            <>
              <div className="knowledge-hover-tip__head">
                <Tag size={13} aria-hidden="true" />
                <strong className="mono">#{hoveredTagObj.id}</strong>
                <Badge tone="purple">{hoveredTagObj.count} {hoveredTagObj.count === 1 ? 'note' : 'notes'}</Badge>
              </div>
              <small>Click to open tag constellation</small>
            </>
          ) : hoveredNoteObj ? (
            <>
              <div className="knowledge-hover-tip__head">
                <strong className="knowledge-hover-tip__title">{hoveredNoteObj.title}</strong>
                <Badge tone={statusTone(hoveredNoteObj.status ?? null)} dot>
                  {hoveredNoteObj.status ?? 'undeclared'}
                </Badge>
              </div>
              <small className="mono">{notePerspective(hoveredNoteObj)}</small>
            </>
          ) : null}
        </div>
      )}

      {/* Floating Top HUD Overlay */}
      <header className="knowledge-hud-top">
        <div className="knowledge-hud-cluster">
          <div className="knowledge-hud-pill knowledge-title-pill">
            <h1 id="knowledge-title">Knowledge base</h1>
            <span className="mono muted">{notes.length}</span>
          </div>

          {languageIndicator}

          <div className="segmented knowledge-view-controls" role="group" aria-label="Knowledge scene views">
            <button type="button" aria-pressed={mode === 'notes'} onClick={() => changeMode('notes')}>
              Notes
            </button>
            <button type="button" aria-pressed={mode === 'tags'} onClick={() => changeMode('tags')}>
              Tags
            </button>
          </div>

          {mode === 'tags' && tag && (
            <div className="knowledge-hud-pill knowledge-tag-crumb">
              <button type="button" className="link-button" onClick={() => focusTag('')}>
                <ArrowLeft size={14} aria-hidden="true" /> All tags
              </button>
              <span className="mono">#{tag}</span>
              <Badge tone="purple">
                {visibleNotes.length} {visibleNotes.length === 1 ? 'note' : 'notes'}
              </Badge>
            </div>
          )}
        </div>

        <div className="knowledge-hud-cluster knowledge-hud-actions">
          <label htmlFor={searchInputId} className="knowledge-search-pill">
            <Search size={14} aria-hidden="true" />
            <span className="sr-only">Filter {mode === 'tags' && !tag ? 'tags' : 'notes'}</span>
            <input
              id={searchInputId}
              type="search"
              value={searchQuery}
              placeholder={mode === 'tags' && !tag ? 'Filter tags…' : 'Filter notes…'}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </label>

          {selected && (
            <button
              type="button"
              className="knowledge-hud-btn"
              onClick={() => {
                if (anchored) handle.current?.focus(selected.id);
                else openNote(selected.id);
              }}
            >
              <Focus size={14} aria-hidden="true" /> Focus selected
            </button>
          )}

          <button
            type="button"
            className="knowledge-hud-btn"
            aria-label="Reset camera"
            title="Reset camera"
            onClick={() => handle.current?.reset()}
          >
            <RotateCcw size={14} aria-hidden="true" /> Reset
          </button>

          {((mode === 'notes' && (referenceDiagnostics.length > 0 || layout.unresolved.length > 0)) ||
            languageIssues.length > 0) && (() => {
            const totalWarnings =
              languageIssues.length +
              (mode === 'notes' ? referenceDiagnostics.length + layout.unresolved.length : 0);
            return (
            <details className="knowledge-diagnostics-popover">
              <summary
                className="knowledge-hud-pill is-warning"
                aria-label={`${totalWarnings} knowledge ${totalWarnings === 1 ? 'warning' : 'warnings'}`}
              >
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{totalWarnings}</span>
              </summary>
              <div className="knowledge-diagnostics-card hud-panel bounded-list">
                {languageIssues.map((d, i) => (
                  <p key={'lang-' + i} data-testid="knowledge-language-warning">
                    {d.message}
                  </p>
                ))}
                {mode === 'notes' &&
                  referenceDiagnostics.map((d, i) => (
                    <p key={i}>
                      {d.message}
                      {d.source && <small className="mono"> · {d.source}</small>}
                    </p>
                  ))}
                {mode === 'notes' &&
                  layout.unresolved.map((r, i) => (
                    <p key={'layout' + i}>
                      <span className="mono">{r.source}</span>: declared Related Notes target unavailable.
                    </p>
                  ))}
              </div>
            </details>
            );
          })()}
        </div>
      </header>

      {/* Middle Floating Band (left auto-collapsible catalogue + right reader dock) */}
      <div className="knowledge-overlay-band">
      <aside
        className={'knowledge-catalogue-drawer' + (isDrawerExpanded ? ' is-expanded' : '')}
        data-catalogue-drawer="true"
        data-expanded={isDrawerExpanded ? 'true' : 'false'}
        aria-label={mode === 'tags' && !tag ? 'Tag groups catalogue' : 'Notes catalogue'}
        onMouseEnter={() => {
          setDrawerHovered(true);
          setDrawerDismissed(false);
        }}
        onMouseLeave={() => {
          setDrawerHovered(false);
          setDrawerDismissed(false);
        }}
        onPointerDownCapture={handleDrawerPointerDown}
        onFocus={handleDrawerFocus}
        onBlur={handleDrawerBlur}
        onKeyDown={handleDrawerKeyDown}
      >
        <div className="knowledge-catalogue-sensor" aria-hidden="true" />
        <div id={drawerListId} className="knowledge-catalogue-panel">
          <div className="knowledge-catalogue-head">
            <span className="knowledge-catalogue-heading">
              {mode === 'tags' && !tag ? (
                <>
                  <Tag size={13} aria-hidden="true" /> Tag groups ({sortedTags.length})
                </>
              ) : (
                <>
                  <BookOpen size={13} aria-hidden="true" />{' '}
                  {mode === 'tags' && tag ? `#${tag} · ${visibleNotes.length}` : `Notes (${visibleNotes.length})`}
                </>
              )}
            </span>
            {mode === 'tags' && tag && (
              <button type="button" className="link-button" onClick={() => focusTag('')}>
                ← All
              </button>
            )}
          </div>

          <div className="knowledge-catalogue-list" role="list">
            {mode === 'tags' && !tag
              ? sortedTags.map(t => (
                  <button
                    key={t.id}
                    type="button"
                    role="listitem"
                    className={'knowledge-catalogue-item is-tag' + (hoveredTagId === t.id ? ' is-hovered' : '')}
                    onMouseEnter={() => handleCatalogueHover('tag:' + t.id)}
                    onMouseLeave={() => handleCatalogueHover(null)}
                    onClick={() => focusTag(t.id)}
                  >
                    <Clip text={'#' + t.id} className="mono knowledge-catalogue-item-label" focusable={false} />
                    <span className="knowledge-catalogue-count tabular-nums">{t.count}</span>
                  </button>
                ))
              : visibleNotes.map(n => {
                  const relCount = n.relations.filter(r => r.type === 'related_notes').length;
                  const isActive = noteId === n.id;
                  return (
                    <div
                      key={n.id}
                      role="listitem"
                      className={
                        'knowledge-catalogue-row' +
                        (isActive ? ' is-selected' : '') +
                        (hoveredId === n.id ? ' is-hovered' : '')
                      }
                      onMouseEnter={() => handleCatalogueHover(n.id)}
                      onMouseLeave={() => handleCatalogueHover(null)}
                    >
                      <button
                        type="button"
                        aria-pressed={isActive}
                        className="knowledge-catalogue-item"
                        onClick={() => openNote(n.id)}
                      >
                        <span className={'dot tone-' + statusTone(n.status ?? null)} aria-hidden="true" />
                        <Clip text={n.title} className="knowledge-catalogue-item-label" focusable={false} />
                        {mode === 'notes' && relCount > 0 && (
                          <span className="knowledge-catalogue-count tabular-nums">{relCount}</span>
                        )}
                      </button>
                      <span className="knowledge-catalogue-copy">
                        <CopyButton value={n.id} label="Copy note ID" />
                      </span>
                    </div>
                  );
                })}
          </div>
        </div>

        <button
          ref={drawerTabRef}
          type="button"
          className={'knowledge-catalogue-tab' + (drawerPinned || selected || tag ? ' has-selection' : '')}
          aria-expanded={isDrawerExpanded}
          aria-controls={drawerListId}
          onClick={() => {
            setDrawerDismissed(false);
            setDrawerPinned(prev => !prev);
          }}
        >
          {mode === 'tags' && !tag ? <Tag size={14} aria-hidden="true" /> : <BookOpen size={14} aria-hidden="true" />}
          <span>{mode === 'tags' && !tag ? 'Tags' : 'Catalogue'}</span>
          <span className="knowledge-catalogue-tab-count tabular-nums">
            {mode === 'tags' && !tag ? sortedTags.length : visibleNotes.length}
          </span>
          <ChevronRight size={14} className="knowledge-catalogue-chevron" aria-hidden="true" />
        </button>
      </aside>

      {/* Right-Docked Note Reader Overlay */}
      {anchored && selected && (
        <div className="scene-popup knowledge-reader-dock" data-testid="scene-anchor">
          {selected.contentRef ? (
            <ReadOnlyViewer
              scene
              target={{ref: selected.contentRef, label: selected.title, type: 'knowledge-note', scope: 'workspace'}}
              onClose={() => navigate({noteId: ''})}
            />
          ) : (
            <div className="hud-panel scene-unavailable">
              <p>{selected.title}: content unavailable.</p>
              <button type="button" onClick={() => navigate({noteId: ''})}>
                Close
              </button>
            </div>
          )}
        </div>
      )}
      </div>

      {/* Floating Bottom Legend & Camera Hint */}
      <footer className="knowledge-hud-bottom">
        <div className="knowledge-hud-pill knowledge-legend-pill">
          <span>
            {mode === 'notes'
              ? `${layout.notes.length} notes · ${layout.edges.length} related links`
              : tag
                ? `#${tag} constellation · ${layout.notes.length} notes`
                : `${layout.tags.length} topic tags · ${notes.length} notes`}
          </span>
          <span className="knowledge-legend-detail muted">·</span>
          <span className="knowledge-legend-detail muted">
            {mode === 'notes'
              ? 'Color = perspective · Arrows = declared links'
              : tag
                ? 'Spokes = members of focused tag'
                : 'Size = note count · Click tag to focus'}
          </span>
          <span className="knowledge-gestures-hint muted">Drag orbit · Scroll zoom</span>
        </div>
      </footer>
    </section>
  );
}
