import * as THREE from 'three';

export type EntityType = 'duck' | 'typha' | 'stone';
export type RiskLevel = 'safe' | 'elevated' | 'danger';
export type SpriteKey = `${EntityType}_${RiskLevel}`;

const SVG_TEMPLATES: Record<EntityType, (color: string) => string> = {
  duck: (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="128" height="128">
    <path d="M 88 42 L 106 45 C 110 46, 110 53, 106 54 L 88 56 Z" fill="#E88D38" stroke="#2E2E33" stroke-width="6.5" stroke-linejoin="round"/>
    <path d="M 16 64 C 22 68, 30 66, 38 60 C 46 56, 56 56, 62 58 C 56 50, 56 34, 68 28 C 82 22, 94 34, 92 48 C 90 56, 84 60, 78 62 C 88 68, 90 84, 78 92 C 64 98, 34 98, 22 88 C 14 80, 14 70, 16 64 Z" fill="${color}" stroke="#2E2E33" stroke-width="6.5" stroke-linejoin="round"/>
    <path d="M 38 74 C 48 70, 62 70, 68 75 C 62 82, 46 82, 38 74 Z" fill="#000000" fill-opacity="0.12" stroke="#2E2E33" stroke-width="5.5" stroke-linejoin="round"/>
    <circle cx="77" cy="41" r="4.5" fill="#2E2E33"/>
  </svg>`,

  typha: (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="128" height="128">
    <path d="M 56 104 L 56 16" fill="none" stroke="#2E2E33" stroke-width="6.5" stroke-linecap="round"/>
    <path d="M 56 96 C 58 76, 72 60, 86 52 C 78 68, 68 84, 56 96 Z" fill="#7EB87A" stroke="#2E2E33" stroke-width="6" stroke-linejoin="round"/>
    <rect x="44" y="28" width="24" height="44" rx="12" fill="${color}" stroke="#2E2E33" stroke-width="6.5"/>
  </svg>`,

  stone: (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="128" height="128">
    <path d="M 34 98 C 32 68, 38 22, 60 20 C 82 22, 88 68, 86 98 C 86 102, 34 102, 34 98 Z" fill="${color}" stroke="#2E2E33" stroke-width="6.5" stroke-linejoin="round"/>
    <path d="M 46 36 C 44 50, 44 68, 45 82" fill="none" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="5" stroke-linecap="round"/>
  </svg>`,
};

const PALETTE: Record<EntityType, Record<RiskLevel, string>> = {
  duck: { safe: '#9DC998', elevated: '#F7CE68', danger: '#E05A5A' },
  typha: { safe: '#7EB87A', elevated: '#E89238', danger: '#D44848' },
  stone: { safe: '#8EB88A', elevated: '#F2A949', danger: '#E05A5A' },
};

async function svgToCanvasAndBitmap(svgString: string, size = 128): Promise<{ canvas: HTMLCanvasElement; bitmap: ImageBitmap }> {
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.width = size;
  img.height = size;

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = (e) => reject(e);
    img.src = url;
  });

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, size, size);
  URL.revokeObjectURL(url);

  const bitmap = await createImageBitmap(canvas);
  return { canvas, bitmap };
}

export interface PondTextureAtlas {
  textures: Record<SpriteKey, THREE.CanvasTexture>;
  bitmaps: Record<SpriteKey, ImageBitmap>;
  dispose: () => void;
}

/**
 * Generates and caches all 9 Pond sprites (3 entities x 3 risk levels)
 * as THREE.CanvasTexture and ImageBitmap instances for high-FPS rendering.
 */
export async function createPondTextureAtlas(size = 128): Promise<PondTextureAtlas> {
  const textures = {} as Record<SpriteKey, THREE.CanvasTexture>;
  const bitmaps = {} as Record<SpriteKey, ImageBitmap>;

  const entries: [EntityType, RiskLevel][] = [];
  (['duck', 'typha', 'stone'] as EntityType[]).forEach((e) => {
    (['safe', 'elevated', 'danger'] as RiskLevel[]).forEach((r) => entries.push([e, r]));
  });

  await Promise.all(
    entries.map(async ([entity, risk]) => {
      const key: SpriteKey = `${entity}_${risk}`;
      const svg = SVG_TEMPLATES[entity](PALETTE[entity][risk]);
      const { canvas, bitmap } = await svgToCanvasAndBitmap(svg, size);

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;

      textures[key] = texture;
      bitmaps[key] = bitmap;
    })
  );

  return {
    textures,
    bitmaps,
    dispose: () => {
      Object.values(textures).forEach((t) => t.dispose());
      Object.values(bitmaps).forEach((b) => b.close());
    },
  };
}
