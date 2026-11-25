import {
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  LinearFilter,
  Mesh,
  NoColorSpace,
  PerspectiveCamera,
  ShaderMaterial,
  Uint16BufferAttribute,
  Vector3,
} from 'three';

export interface KnowledgeAtlasItem {
  id: string;
  label: string;
  kind: 'note' | 'tag';
  x: number;
  y: number;
  z: number;
  fontSize: number;
  color: string;
  status?: string | null;
  count?: number;
  emphasized?: boolean;
  selected?: boolean;
  dimmed?: boolean;
}

export interface KnowledgeAtlasPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface KnowledgeAtlasPackedPage {
  width: number;
  height: number;
  placements: Map<string, KnowledgeAtlasPlacement>;
}

export interface KnowledgeProjectedHitBox {
  nodeId: string;
  item: KnowledgeAtlasItem;
  px: number;
  py: number;
  halfW: number;
  halfH: number;
  zIndex: number;
  camDist: number;
  inFront: boolean;
}

interface AtlasPageEntry {
  item: KnowledgeAtlasItem;
  halfW: number;
  halfH: number;
  quadIdx: number;
  lastAlpha: number;
}

export interface KnowledgeAtlasPage {
  mesh: Mesh;
  geometry: BufferGeometry;
  material: ShaderMaterial;
  texture: CanvasTexture;
  alphaAttr: Float32BufferAttribute;
  indexAttr: Uint16BufferAttribute;
  entries: readonly AtlasPageEntry[];
  sortedScratch: {quadIdx: number; camDist: number}[];
  maxQuads: number;
}

const FONT_NOTE =
  "Inter, 'Noto Sans SC', 'PingFang SC', ui-sans-serif, system-ui, sans-serif";
const FONT_TAG =
  "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Trim long note titles cleanly inside 3D atlas cells while preserving full text in tooltips/catalogues. */
export function truncateLabel(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…';
}

/**
 * Shared perspective scale, opacity, atmospheric fog, and z-index mapping between
 * screen-space hit testing and the WebGL text atlas vertex shader.
 */
export function computeKnowledgeDepthMetrics(
  baseDistance: number,
  camDist: number,
  isDark = true,
): {depthScale: number; depthOpacity: number; depthFog: number; zIndex: number} {
  const minRatio = 0.48;
  const maxRatio = 1.72;
  const depthRatio = clampNumber(baseDistance / Math.max(12, camDist), minRatio, maxRatio);
  const depthT = clampNumber((depthRatio - minRatio) / (maxRatio - minRatio), 0, 1);
  const minOpacity = isDark ? 0.24 : 0.36;
  const maxFog = isDark ? 0.58 : 0.38;
  return {
    depthScale: round2(clampNumber(0.52 + Math.pow(depthT, 1.12) * 0.86, 0.52, 1.38)),
    depthOpacity: round2(clampNumber(minOpacity + Math.pow(depthT, 1.3) * (1 - minOpacity), minOpacity, 1.0)),
    depthFog: round2(clampNumber(Math.pow(1 - depthT, 1.55) * maxFog, 0, maxFog)),
    zIndex: Math.round(depthRatio * 100),
  };
}

/** Deterministic 2D shelf packer across `maxSize x maxSize` WebGL texture pages. */
export function packKnowledgeAtlas(
  items: readonly {id: string; width: number; height: number}[],
  maxSize = 2048,
  pad = 4,
): KnowledgeAtlasPackedPage[] {
  if (items.length === 0) return [];
  const safeMax = Math.max(32, Math.floor(maxSize));
  const safePad = Math.max(0, Math.floor(pad));
  const maxContent = Math.max(1, safeMax - safePad * 2);

  const pages: KnowledgeAtlasPackedPage[] = [];
  let placements = new Map<string, KnowledgeAtlasPlacement>();
  let curX = safePad;
  let curY = safePad;
  let rowH = 0;
  let maxUsedX = safePad;

  const finalize = () => {
    if (placements.size === 0) return;
    pages.push({
      width: Math.min(safeMax, Math.max(1, maxUsedX + safePad)),
      height: Math.min(safeMax, Math.max(1, curY + rowH + safePad)),
      placements,
    });
    placements = new Map();
    curX = safePad;
    curY = safePad;
    rowH = 0;
    maxUsedX = safePad;
  };

  for (const item of items) {
    const w = Math.min(maxContent, Math.max(1, Math.ceil(item.width)));
    const h = Math.min(maxContent, Math.max(1, Math.ceil(item.height)));
    if (curX > safePad && curX + w + safePad > safeMax) {
      curX = safePad;
      curY += rowH + safePad;
      rowH = 0;
    }
    if (curY + h + safePad > safeMax) {
      finalize();
    }
    placements.set(item.id, {x: curX, y: curY, width: w, height: h});
    maxUsedX = Math.max(maxUsedX, curX + w);
    curX += w + safePad;
    rowH = Math.max(rowH, h);
  }
  finalize();
  return pages;
}

/** Pick the front-most projected hit box containing `(x, y)` within `padPx`. */
export function pickKnowledgeHitBox(
  boxes: readonly KnowledgeProjectedHitBox[],
  x: number,
  y: number,
  padPx = 6,
): KnowledgeProjectedHitBox | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let best: KnowledgeProjectedHitBox | null = null;
  for (const box of boxes) {
    if (!box.inFront) continue;
    if (Math.abs(x - box.px) <= box.halfW + padPx && Math.abs(y - box.py) <= box.halfH + padPx) {
      if (
        !best ||
        box.zIndex > best.zIndex ||
        (box.zIndex === best.zIndex &&
          (box.camDist < best.camDist || (box.camDist === best.camDist && box.nodeId < best.nodeId)))
      ) {
        best = box;
      }
    }
  }
  return best;
}

const ATLAS_VERTEX_SHADER = `
attribute vec2 aCorner;
attribute vec2 aSize;
attribute vec2 aUv;
attribute float aAlpha;

uniform vec2 uViewport;
uniform float uBaseDistance;
uniform float uIsDark;

varying vec2 vUv;
varying float vOpacity;
varying float vFog;
varying float vNearLift;

float safePow(float baseVal, float expVal) {
  return baseVal <= 0.0 ? 0.0 : pow(baseVal, expVal);
}

void main() {
  vUv = aUv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float camDist = length(mvPosition.xyz);

  float minRatio = 0.48;
  float maxRatio = 1.72;
  float depthRatio = clamp(uBaseDistance / max(12.0, camDist), minRatio, maxRatio);
  float depthT = clamp((depthRatio - minRatio) / (maxRatio - minRatio), 0.0, 1.0);

  float minOpacity = uIsDark > 0.5 ? 0.24 : 0.36;
  float maxFog = uIsDark > 0.5 ? 0.58 : 0.38;
  float depthScale = clamp(0.52 + safePow(depthT, 1.12) * 0.86, 0.52, 1.38);
  float depthOpacity = clamp(minOpacity + safePow(depthT, 1.3) * (1.0 - minOpacity), minOpacity, 1.0);

  vOpacity = depthOpacity * aAlpha;
  vFog = clamp(safePow(1.0 - depthT, 1.55) * maxFog, 0.0, maxFog);
  vNearLift = smoothstep(0.68, 1.0, depthT);

  vec4 clipPos = projectionMatrix * mvPosition;
  vec2 safeViewport = max(uViewport, vec2(1.0));
  vec2 offsetPx = aCorner * aSize * depthScale;
  clipPos.xy += (offsetPx * 2.0 / safeViewport) * clipPos.w;
  gl_Position = clipPos;
}
`;

const ATLAS_FRAGMENT_SHADER = `
uniform sampler2D uAtlas;
uniform vec3 uFogColor;
uniform float uIsDark;

varying vec2 vUv;
varying float vOpacity;
varying float vFog;
varying float vNearLift;

void main() {
  vec4 texel = texture2D(uAtlas, vUv);
  float alpha = texel.a * vOpacity;
  if (alpha < 0.01) {
    discard;
  }
  vec3 lifted = uIsDark > 0.5
    ? mix(texel.rgb, vec3(1.0), vNearLift * 0.14)
    : mix(texel.rgb, texel.rgb * 0.88, vNearLift * 0.16);
  vec3 rgb = mix(lifted, uFogColor, vFog);
  gl_FragColor = vec4(rgb, alpha);
}
`;

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function parseRgbTuple(color: string): [number, number, number] | null {
  const clean = color.trim();
  if (clean.startsWith('#')) {
    const hex = clean.slice(1);
    if (hex.length === 3) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
      ];
    }
    if (hex.length === 6) {
      return [
        Number.parseInt(hex.slice(0, 2), 16),
        Number.parseInt(hex.slice(2, 4), 16),
        Number.parseInt(hex.slice(4, 6), 16),
      ];
    }
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(clean);
  if (m) {
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  return null;
}

function colorWithAlpha(color: string, alpha: number): string {
  const rgb = parseRgbTuple(color);
  if (rgb && rgb.every(Number.isFinite)) {
    return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${alpha})`;
  }
  return color;
}

function normalizedRgb(color: string, fallback: [number, number, number]): [number, number, number] {
  const rgb = parseRgbTuple(color);
  if (rgb && rgb.every(Number.isFinite)) {
    return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
  }
  return fallback;
}

export function buildKnowledgeAtlasPages(
  items: readonly KnowledgeAtlasItem[],
  options: {
    isDark: boolean;
    fogColor: string;
    haloColor: string;
    dpr: number;
    viewport: {width: number; height: number};
    baseDistance: number;
  },
): KnowledgeAtlasPage[] {
  if (typeof document === 'undefined' || items.length === 0) return [];
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) return [];

  const pixelScale = clampNumber(options.dpr || 1, 1.5, 2.5);
  const maxCssSpan = Math.floor(2048 / pixelScale) - 16;

  interface MeasuredSpec {
    item: KnowledgeAtlasItem;
    displayLabel: string;
    countBadge: string;
    fontSpec: string;
    countFontSpec: string;
    cssW: number;
    cssH: number;
    texW: number;
    texH: number;
    dotGap: number;
  }

  const measuredById = new Map<string, MeasuredSpec>();
  const packInputs: {id: string; width: number; height: number}[] = [];

  for (const item of items) {
    const isTag = item.kind === 'tag';
    const isArchiveOrDeprecated =
      item.status === 'archived' || item.status === 'deprecated' || item.status === 'superseded';
    const fontWeight = item.selected || item.emphasized ? 600 : isTag ? (options.isDark ? 500 : 560) : options.isDark ? 460 : 520;
    const fontStyle = isArchiveOrDeprecated ? 'italic ' : '';
    const fontFamily = isTag ? FONT_TAG : FONT_NOTE;
    const fontSpec = `${fontStyle}${fontWeight} ${item.fontSize}px ${fontFamily}`;
    const displayLabel = isTag
      ? `#${truncateLabel(item.label, 28)}`
      : truncateLabel(item.label, item.emphasized || item.selected ? 44 : 34);
    const countBadge = isTag && typeof item.count === 'number' ? String(item.count) : '';
    const countFontSize = Math.max(10, Math.round(item.fontSize * 0.78));
    const countFontSpec = `600 ${countFontSize}px ${FONT_TAG}`;

    measureCtx.font = fontSpec;
    const labelW = Math.ceil(measureCtx.measureText(displayLabel).width);
    let countW = 0;
    if (countBadge) {
      measureCtx.font = countFontSpec;
      countW = Math.ceil(measureCtx.measureText(countBadge).width) + 8;
    }
    const dotGap = isTag ? 0 : 10;
    const padX = isTag ? 12 : item.selected || item.emphasized ? 10 : 7;
    const padY = isTag ? 5 : 4;
    const cssW = clampNumber(labelW + countW + dotGap + padX * 2, 24, maxCssSpan);
    const cssH = Math.ceil(item.fontSize * 1.32 + padY * 2);
    const texW = Math.ceil(cssW * pixelScale);
    const texH = Math.ceil(cssH * pixelScale);

    measuredById.set(item.id, {
      item,
      displayLabel,
      countBadge,
      fontSpec,
      countFontSpec,
      cssW,
      cssH,
      texW,
      texH,
      dotGap,
    });
    packInputs.push({id: item.id, width: texW, height: texH});
  }

  const packedPages = packKnowledgeAtlas(packInputs, 2048, 4);
  const strokeStyle = options.isDark
    ? colorWithAlpha(options.haloColor, 0.8)
    : 'rgba(248, 250, 252, 0.96)';
  const fogUniform = normalizedRgb(options.fogColor, options.isDark ? [0.027, 0.067, 0.114] : [0.957, 0.969, 0.988]);
  const pages: KnowledgeAtlasPage[] = [];

  for (const packed of packedPages) {
    const canvas = document.createElement('canvas');
    canvas.width = packed.width;
    canvas.height = packed.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.clearRect(0, 0, packed.width, packed.height);

    const count = packed.placements.size;
    if (count === 0) continue;

    const positions = new Float32Array(count * 4 * 3);
    const corners = new Float32Array(count * 4 * 2);
    const sizes = new Float32Array(count * 4 * 2);
    const uvs = new Float32Array(count * 4 * 2);
    const alphas = new Float32Array(count * 4);
    const indices = new Uint16Array(count * 6);
    const entries: AtlasPageEntry[] = [];

    let quadIdx = 0;
    for (const [id, box] of packed.placements.entries()) {
      const spec = measuredById.get(id);
      if (!spec) continue;
      const {item, displayLabel, countBadge, fontSpec, countFontSpec, cssW, cssH, dotGap} = spec;

      ctx.save();
      ctx.translate(box.x, box.y);
      ctx.scale(pixelScale, pixelScale);

      if (item.kind === 'tag') {
        drawRoundedRectPath(ctx, 1, 1, cssW - 2, cssH - 2, (cssH - 2) / 2);
        if (!options.isDark) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.fill();
        }
        ctx.fillStyle = colorWithAlpha(
          item.color,
          item.emphasized || item.selected ? (options.isDark ? 0.22 : 0.16) : options.isDark ? 0.12 : 0.08,
        );
        ctx.fill();
        ctx.lineWidth = item.emphasized || item.selected ? 1.5 : options.isDark ? 1.0 : 1.2;
        ctx.strokeStyle = colorWithAlpha(
          item.color,
          item.emphasized || item.selected ? 0.85 : options.isDark ? 0.45 : 0.42,
        );
        ctx.stroke();

        ctx.font = fontSpec;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const padX = 11;
        const midY = cssH / 2 + 0.5;
        ctx.fillStyle = item.color;
        ctx.fillText(displayLabel, padX, midY);

        if (countBadge) {
          ctx.font = countFontSpec;
          ctx.textAlign = 'right';
          ctx.fillStyle = colorWithAlpha(item.color, options.isDark ? 0.78 : 0.82);
          ctx.fillText(countBadge, cssW - padX, midY);
        }
      } else {
        const isDraft = item.status === 'draft';
        const padX = item.selected || item.emphasized ? 9 : 6;
        const midY = cssH / 2 + 0.5;

        if (item.selected || item.emphasized) {
          drawRoundedRectPath(ctx, 1, 1, cssW - 2, cssH - 2, 7);
          ctx.fillStyle = colorWithAlpha(item.color, options.isDark ? 0.16 : 0.11);
          ctx.fill();
          ctx.lineWidth = 1.25;
          ctx.strokeStyle = colorWithAlpha(item.color, 0.72);
          ctx.stroke();
        } else if (isDraft) {
          ctx.beginPath();
          ctx.setLineDash([3, 2.5]);
          ctx.moveTo(padX + dotGap, cssH - 2.5);
          ctx.lineTo(cssW - padX, cssH - 2.5);
          ctx.lineWidth = 1.1;
          ctx.strokeStyle = colorWithAlpha(item.color, 0.65);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Small status dot at leading edge of note title
        ctx.beginPath();
        ctx.arc(padX + 2.5, midY, options.isDark ? 2.6 : 2.8, 0, Math.PI * 2);
        if (isDraft) {
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = item.color;
          ctx.stroke();
        } else {
          ctx.fillStyle = item.color;
          ctx.fill();
        }

        ctx.font = fontSpec;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const textX = padX + dotGap;
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = options.isDark ? 2.4 : 3.6;
        ctx.strokeStyle = strokeStyle;
        ctx.strokeText(displayLabel, textX, midY);
        ctx.fillStyle = item.color;
        ctx.fillText(displayLabel, textX, midY);
      }
      ctx.restore();

      const u0 = box.x / packed.width;
      const u1 = (box.x + box.width) / packed.width;
      const vTop = 1.0 - box.y / packed.height;
      const vBottom = 1.0 - (box.y + box.height) / packed.height;

      const cornerCoords: readonly [number, number, number, number][] = [
        [-0.5, 0.5, u0, vTop],
        [0.5, 0.5, u1, vTop],
        [0.5, -0.5, u1, vBottom],
        [-0.5, -0.5, u0, vBottom],
      ];

      const alphaVal = item.dimmed ? 0.22 : item.selected || item.emphasized ? 1.0 : 0.94;
      const vBase = quadIdx * 4;
      for (let c = 0; c < 4; c += 1) {
        const vIdx = vBase + c;
        positions[vIdx * 3] = item.x;
        positions[vIdx * 3 + 1] = item.y;
        positions[vIdx * 3 + 2] = item.z;
        corners[vIdx * 2] = cornerCoords[c][0];
        corners[vIdx * 2 + 1] = cornerCoords[c][1];
        sizes[vIdx * 2] = cssW;
        sizes[vIdx * 2 + 1] = cssH;
        uvs[vIdx * 2] = cornerCoords[c][2];
        uvs[vIdx * 2 + 1] = cornerCoords[c][3];
        alphas[vIdx] = alphaVal;
      }

      const iBase = quadIdx * 6;
      indices[iBase] = vBase;
      indices[iBase + 1] = vBase + 1;
      indices[iBase + 2] = vBase + 2;
      indices[iBase + 3] = vBase;
      indices[iBase + 4] = vBase + 2;
      indices[iBase + 5] = vBase + 3;

      entries.push({
        item,
        halfW: cssW / 2,
        halfH: cssH / 2,
        quadIdx,
        lastAlpha: alphaVal,
      });
      quadIdx += 1;
    }

    const texture = new CanvasTexture(canvas);
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = NoColorSpace;
    texture.needsUpdate = true;

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aCorner', new Float32BufferAttribute(corners, 2));
    geometry.setAttribute('aSize', new Float32BufferAttribute(sizes, 2));
    geometry.setAttribute('aUv', new Float32BufferAttribute(uvs, 2));
    const alphaAttr = new Float32BufferAttribute(alphas, 1);
    alphaAttr.setUsage(DynamicDrawUsage);
    geometry.setAttribute('aAlpha', alphaAttr);

    const indexAttr = new Uint16BufferAttribute(indices, 1);
    indexAttr.setUsage(DynamicDrawUsage);
    geometry.setIndex(indexAttr);
    geometry.setDrawRange(0, quadIdx * 6);

    const material = new ShaderMaterial({
      uniforms: {
        uAtlas: {value: texture},
        uViewport: {value: [Math.max(1, options.viewport.width), Math.max(1, options.viewport.height)]},
        uBaseDistance: {value: options.baseDistance},
        uFogColor: {value: fogUniform},
        uIsDark: {value: options.isDark ? 1.0 : 0.0},
      },
      vertexShader: ATLAS_VERTEX_SHADER,
      fragmentShader: ATLAS_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    });

    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;

    pages.push({
      mesh,
      geometry,
      material,
      texture,
      alphaAttr,
      indexAttr,
      entries,
      sortedScratch: [],
      maxQuads: quadIdx,
    });
  }

  return pages;
}

const _projScratch = new Vector3();

export function updateKnowledgeAtlasPages(
  pages: readonly KnowledgeAtlasPage[],
  camera: PerspectiveCamera,
  viewport: {width: number; height: number},
  baseDistance: number,
  dimmedIds: ReadonlySet<string>,
  highlightedIds: ReadonlySet<string>,
): KnowledgeProjectedHitBox[] {
  const hitBoxes: KnowledgeProjectedHitBox[] = [];
  if (pages.length === 0 || viewport.width <= 0 || viewport.height <= 0) {
    return hitBoxes;
  }

  camera.updateMatrixWorld();

  for (const page of pages) {
    const isDark = (page.material.uniforms.uIsDark?.value ?? 1.0) > 0.5;
    page.material.uniforms.uViewport.value[0] = Math.max(1, viewport.width);
    page.material.uniforms.uViewport.value[1] = Math.max(1, viewport.height);
    page.material.uniforms.uBaseDistance.value = baseDistance;

    const alphaArr = page.alphaAttr.array as Float32Array;
    const scratch = page.sortedScratch;
    let visibleCount = 0;

    const projected: {
      entry: AtlasPageEntry;
      px: number;
      py: number;
      halfW: number;
      halfH: number;
      zIndex: number;
      camDist: number;
      inFront: boolean;
    }[] = [];

    for (const entry of page.entries) {
      _projScratch.set(entry.item.x, entry.item.y, entry.item.z);
      const camDist = camera.position.distanceTo(_projScratch);
      _projScratch.project(camera);
      const inFront = _projScratch.z >= -1 && _projScratch.z <= 1;
      const px = round2((_projScratch.x * 0.5 + 0.5) * viewport.width);
      const py = round2((-_projScratch.y * 0.5 + 0.5) * viewport.height);
      const {depthScale, zIndex} = computeKnowledgeDepthMetrics(baseDistance, camDist, isDark);
      const halfW = entry.halfW * depthScale;
      const halfH = entry.halfH * depthScale;

      projected.push({entry, px, py, halfW, halfH, zIndex, camDist, inFront});

      hitBoxes.push({
        nodeId: entry.item.id,
        item: entry.item,
        px,
        py,
        halfW,
        halfH,
        zIndex,
        camDist,
        inFront,
      });

      if (inFront) {
        if (visibleCount < scratch.length) {
          scratch[visibleCount].quadIdx = entry.quadIdx;
          scratch[visibleCount].camDist = camDist;
        } else {
          scratch.push({quadIdx: entry.quadIdx, camDist});
        }
        visibleCount += 1;
      }
    }

    const occluded = new Set<string>();
    if (highlightedIds.size === 0 && dimmedIds.size === 0) {
      const frontFirst = projected
        .filter(p => p.inFront)
        .sort((a, b) => a.camDist - b.camDist || a.entry.quadIdx - b.entry.quadIdx);
      const accepted: {x0: number; x1: number; y0: number; y1: number}[] = [];
      for (const item of frontFirst) {
        const hw = item.halfW * 0.78;
        const hh = item.halfH * 0.72;
        const x0 = item.px - hw;
        const x1 = item.px + hw;
        const y0 = item.py - hh;
        const y1 = item.py + hh;
        const hitsFront = accepted.some(r => x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0);
        if (hitsFront) {
          occluded.add(item.entry.item.id);
        } else {
          accepted.push({x0, x1, y0, y1});
        }
      }
    }

    let alphaDirty = false;
    for (const {entry} of projected) {
      const id = entry.item.id;
      const targetAlpha = highlightedIds.has(id)
        ? 1.0
        : dimmedIds.has(id)
          ? 0.18
          : occluded.has(id)
            ? 0.16
            : 0.96;
      if (targetAlpha !== entry.lastAlpha) {
        entry.lastAlpha = targetAlpha;
        const aBase = entry.quadIdx * 4;
        alphaArr[aBase] = targetAlpha;
        alphaArr[aBase + 1] = targetAlpha;
        alphaArr[aBase + 2] = targetAlpha;
        alphaArr[aBase + 3] = targetAlpha;
        alphaDirty = true;
      }
    }

    if (alphaDirty) {
      page.alphaAttr.needsUpdate = true;
    }

    scratch.length = visibleCount;
    scratch.sort((a, b) => b.camDist - a.camDist || a.quadIdx - b.quadIdx);

    const idxArr = page.indexAttr.array as Uint16Array;
    let writePos = 0;
    for (let i = 0; i < visibleCount; i += 1) {
      const vBase = scratch[i].quadIdx * 4;
      idxArr[writePos] = vBase;
      idxArr[writePos + 1] = vBase + 1;
      idxArr[writePos + 2] = vBase + 2;
      idxArr[writePos + 3] = vBase;
      idxArr[writePos + 4] = vBase + 2;
      idxArr[writePos + 5] = vBase + 3;
      writePos += 6;
    }
    page.indexAttr.needsUpdate = true;
    page.geometry.setDrawRange(0, writePos);
  }

  return hitBoxes;
}

export function disposeKnowledgeAtlasPages(pages: readonly KnowledgeAtlasPage[]): void {
  for (const page of pages) {
    page.geometry.dispose();
    page.material.dispose();
    page.texture.dispose();
  }
}
