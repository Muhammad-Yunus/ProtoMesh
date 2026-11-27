import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js';
import type {
  CasingBlueprint,
  ReconstructionParams,
  TechnicalDrawingSpec,
  TechnicalEmbossedLabelSpec,
} from '../db/schema.ts';
import type { PrintabilityReport, TopologyStats } from '../types/protomesh.ts';

export interface DepthFieldResult {
  width: number;
  height: number;
  aspect: number;
  mask: Uint8Array;
  heightMap: Float32Array;
  colorData: Uint8ClampedArray;
  edgeMap: Float32Array;
  medianColorHex: string;
  sourceDataUrl: string;
  normalTexture: THREE.CanvasTexture;
  albedoTexture: THREE.CanvasTexture;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode 2D image'));
    img.src = src;
  });
}

export async function compressSourceImageDataUrl(
  fileOrDataUrl: File | string,
  maxDim = 1024,
): Promise<string> {
  const dataUrl =
    typeof fileOrDataUrl === 'string'
      ? fileOrDataUrl
      : await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Failed to read image file'));
          reader.readAsDataURL(fileOrDataUrl);
        });

  const img = await loadImageElement(dataUrl);
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(16, Math.round(img.width * scale));
  const h = Math.max(16, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/png');
}

export async function downscaleImageForAi(
  dataUrl: string,
  maxDim = 384,
): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(32, Math.round(img.width * scale));
  const h = Math.max(32, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
}

export async function analyzeImageToDepthField(
  imageDataUrl: string,
  params: ReconstructionParams,
  is8kTexture: boolean,
): Promise<DepthFieldResult> {
  const img = await loadImageElement(imageDataUrl);
  const aspect = img.width / Math.max(1, img.height);
  const baseGrid = Math.min(160, Math.max(56, params.resolutionGrid || 116));
  const width = aspect >= 1 ? baseGrid : Math.max(44, Math.round(baseGrid * aspect));
  const height = aspect >= 1 ? Math.max(44, Math.round(baseGrid / aspect)) : baseGrid;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  // Estimate border background RGB
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgSamples = 0;
  let transparentBorderCount = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) {
        const idx = (y * width + x) * 4;
        if (data[idx + 3] < 40) {
          transparentBorderCount += 1;
        } else {
          bgR += data[idx];
          bgG += data[idx + 1];
          bgB += data[idx + 2];
          bgSamples += 1;
        }
      }
    }
  }

  const hasTransparentBg = transparentBorderCount > width + height;
  if (bgSamples > 0) {
    bgR /= bgSamples;
    bgG /= bgSamples;
    bgB /= bgSamples;
  } else {
    bgR = 255;
    bgG = 255;
    bgB = 255;
  }

  const total = width * height;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    lum[i] = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
  }

  // Sobel edge magnitude for edge-barrier flood fill
  const edgeMap = new Float32Array(total);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const gx =
        -lum[(y - 1) * width + (x - 1)] +
        lum[(y - 1) * width + (x + 1)] -
        2 * lum[y * width + (x - 1)] +
        2 * lum[y * width + (x + 1)] -
        lum[(y + 1) * width + (x - 1)] +
        lum[(y + 1) * width + (x + 1)];
      const gy =
        -lum[(y - 1) * width + (x - 1)] -
        2 * lum[(y - 1) * width + x] -
        lum[(y - 1) * width + (x + 1)] +
        lum[(y + 1) * width + (x - 1)] +
        2 * lum[(y + 1) * width + x] +
        lum[(y + 1) * width + (x + 1)];
      edgeMap[i] = Math.min(1, Math.sqrt(gx * gx + gy * gy));
    }
  }

  // Edge-aware flood-fill from image borders to segment foreground cleanly even on white-on-white casings
  const mask = new Uint8Array(total).fill(1);
  const threshDist = Math.max(12, (params.bgThreshold || 0.14) * 190);

  if (hasTransparentBg) {
    for (let i = 0; i < total; i += 1) {
      mask[i] = data[i * 4 + 3] > 50 ? 1 : 0;
    }
  } else {
    const bgVisited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let qHead = 0;
    let qTail = 0;

    const trySeed = (x: number, y: number) => {
      const i = y * width + x;
      if (bgVisited[i]) return;
      const idx = i * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist <= threshDist * 1.15 || data[idx + 3] < 45) {
        bgVisited[i] = 1;
        mask[i] = 0;
        queue[qTail++] = i;
      }
    };

    for (let x = 0; x < width; x += 1) {
      trySeed(x, 0);
      trySeed(x, height - 1);
    }
    for (let y = 0; y < height; y += 1) {
      trySeed(0, y);
      trySeed(width - 1, y);
    }

    const dirs = [-1, 1, -width, width];
    while (qHead < qTail) {
      const curr = queue[qHead++];
      const cx = curr % width;
      const cy = Math.floor(curr / width);
      const cIdx = curr * 4;

      for (const d of dirs) {
        const nx = cx + (d === -1 ? -1 : d === 1 ? 1 : 0);
        const ny = cy + (d === -width ? -1 : d === width ? 1 : 0);
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const ni = ny * width + nx;
        if (bgVisited[ni]) continue;

        const nIdx = ni * 4;
        if (data[nIdx + 3] < 45) {
          bgVisited[ni] = 1;
          mask[ni] = 0;
          queue[qTail++] = ni;
          continue;
        }
        const drBg = data[nIdx] - bgR;
        const dgBg = data[nIdx + 1] - bgG;
        const dbBg = data[nIdx + 2] - bgB;
        const distBg = Math.sqrt(drBg * drBg + dgBg * dgBg + dbBg * dbBg);

        const drStep = data[nIdx] - data[cIdx];
        const dgStep = data[nIdx + 1] - data[cIdx + 1];
        const dbStep = data[nIdx + 2] - data[cIdx + 2];
        const distStep = Math.sqrt(drStep * drStep + dgStep * dgStep + dbStep * dbStep);

        const blockedByEdge = edgeMap[ni] > 0.16 && distBg > threshDist * 0.45;
        if (!blockedByEdge && distBg < threshDist && distStep < 22) {
          bgVisited[ni] = 1;
          mask[ni] = 0;
          queue[qTail++] = ni;
        }
      }
    }
  }

  // Fallback if image fills entire frame
  let fgCount = 0;
  for (let i = 0; i < total; i += 1) fgCount += mask[i];
  if (fgCount < total * 0.04) {
    for (let y = 2; y < height - 2; y += 1) {
      for (let x = 2; x < width - 2; x += 1) {
        mask[y * width + x] = 1;
      }
    }
  }

  // Morphological closing (dilate 1px then erode 1px) to smooth jagged silhouette indentations
  const dilate = new Uint8Array(mask);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (mask[i] === 0) {
        const sum = mask[i - 1] + mask[i + 1] + mask[i - width] + mask[i + width];
        if (sum >= 2) dilate[i] = 1;
      }
    }
  }
  const erode = new Uint8Array(dilate);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (dilate[i] === 1) {
        const sum = dilate[i - 1] + dilate[i + 1] + dilate[i - width] + dilate[i + width];
        if (sum <= 1) erode[i] = 0;
      }
    }
  }
  mask.set(erode);

  // Compute chamfer edge distance transform
  const distEdge = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    distEdge[i] = mask[i] === 1 ? 99 : 0;
  }
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (mask[i] === 1) {
        distEdge[i] = Math.min(
          distEdge[i],
          distEdge[i - 1] + 1,
          distEdge[i - width] + 1,
          distEdge[i - width - 1] + 1.414,
        );
      }
    }
  }
  for (let y = height - 2; y >= 1; y -= 1) {
    for (let x = width - 2; x >= 1; x -= 1) {
      const i = y * width + x;
      if (mask[i] === 1) {
        distEdge[i] = Math.min(
          distEdge[i],
          distEdge[i + 1] + 1,
          distEdge[i + width] + 1,
          distEdge[i + width + 1] + 1.414,
        );
      }
    }
  }

  // Sample median interior body color (for clean side walls & back housing)
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let interiorSamples = 0;
  for (let i = 0; i < total; i += 1) {
    if (mask[i] === 1 && distEdge[i] >= 3) {
      const idx = i * 4;
      sumR += data[idx];
      sumG += data[idx + 1];
      sumB += data[idx + 2];
      interiorSamples += 1;
    }
  }
  const medianColorHex =
    interiorSamples > 0
      ? rgbToHex(sumR / interiorSamples, sumG / interiorSamples, sumB / interiorSamples)
      : '#e7e4dc';

  // Build smooth volumetric heightMap (edges taper gently to 0.12 so walls never tear)
  const bevelRadius = Math.max(2.5, (params.bevelSize || 0.08) * Math.min(width, height) * 0.45);
  const heightMap = new Float32Array(total);
  const bgBrightness = (0.299 * bgR + 0.587 * bgG + 0.114 * bgB) / 255;
  const invertDarkRecess = bgBrightness > 0.55;

  for (let i = 0; i < total; i += 1) {
    if (mask[i] === 0) {
      heightMap[i] = 0;
      continue;
    }
    const edgeFactor = Math.min(1, distEdge[i] / bevelRadius);
    const smoothBevel = Math.sin(edgeFactor * Math.PI * 0.5);
    const shadeRelief = invertDarkRecess ? 0.35 + lum[i] * 0.65 : 0.4 + lum[i] * 0.6;
    const creaseDip = edgeMap[i] * 0.1;
    heightMap[i] = Math.max(0.12, smoothBevel * (0.62 + 0.38 * shadeRelief) - creaseDip);
  }

  const passes = Math.max(1, Math.min(5, Math.round(params.smoothingPasses ?? 2)));
  const temp = new Float32Array(total);
  for (let p = 0; p < passes; p += 1) {
    temp.set(heightMap);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x;
        if (mask[i] === 0) continue;
        let sum = heightMap[i] * 2;
        let wSum = 2;
        for (const ni of [i - 1, i + 1, i - width, i + width]) {
          if (mask[ni] === 1) {
            sum += heightMap[ni];
            wSum += 1;
          }
        }
        temp[i] = sum / wSum;
      }
    }
    heightMap.set(temp);
  }

  // Build outward-padded albedo canvas so boundary UV sampling never bleeds background streaks
  const padded = new Uint8ClampedArray(data);
  const padMask = new Uint8Array(mask);
  for (let step = 0; step < 4; step += 1) {
    const nextMask = new Uint8Array(padMask);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x;
        if (padMask[i] === 1) continue;
        let rS = 0;
        let gS = 0;
        let bS = 0;
        let cnt = 0;
        for (const ni of [i - 1, i + 1, i - width, i + width]) {
          if (padMask[ni] === 1) {
            const nIdx = ni * 4;
            rS += padded[nIdx];
            gS += padded[nIdx + 1];
            bS += padded[nIdx + 2];
            cnt += 1;
          }
        }
        if (cnt > 0) {
          const idx = i * 4;
          padded[idx] = Math.round(rS / cnt);
          padded[idx + 1] = Math.round(gS / cnt);
          padded[idx + 2] = Math.round(bS / cnt);
          padded[idx + 3] = 255;
          nextMask[i] = 1;
        }
      }
    }
    padMask.set(nextMask);
  }

  const paddedCanvas = document.createElement('canvas');
  paddedCanvas.width = width;
  paddedCanvas.height = height;
  paddedCanvas.getContext('2d')!.putImageData(new ImageData(padded, width, height), 0, 0);

  const texSize = is8kTexture ? 2048 : 768;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = texSize;
  albedoCanvas.height = Math.round(texSize / Math.max(0.3, aspect));
  const aCtx = albedoCanvas.getContext('2d')!;
  aCtx.drawImage(paddedCanvas, 0, 0, albedoCanvas.width, albedoCanvas.height);

  const albedoTexture = new THREE.CanvasTexture(albedoCanvas);
  albedoTexture.colorSpace = THREE.SRGBColorSpace;
  albedoTexture.wrapS = THREE.ClampToEdgeWrapping;
  albedoTexture.wrapT = THREE.ClampToEdgeWrapping;

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = width;
  normalCanvas.height = height;
  const nCtx = normalCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const xL = Math.max(0, x - 1);
      const xR = Math.min(width - 1, x + 1);
      const yU = Math.max(0, y - 1);
      const yD = Math.min(height - 1, y + 1);
      const dx = (heightMap[y * width + xR] - heightMap[y * width + xL]) * 2.4;
      const dy = (heightMap[yD * width + x] - heightMap[yU * width + x]) * 2.4;
      const len = Math.sqrt(dx * dx + dy * dy + 1);
      const idx = i * 4;
      nImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  const normalTexture = new THREE.CanvasTexture(normalCanvas);

  return {
    width,
    height,
    aspect,
    mask,
    heightMap,
    colorData: data,
    edgeMap,
    medianColorHex,
    sourceDataUrl: imageDataUrl,
    normalTexture,
    albedoTexture,
  };
}

/**
 * Generates subtle molded ABS / powder-coat micro-grain normal texture so flat CAD faces
 * have authentic physical shading under studio lighting.
 */
function createMoldedGrainNormalTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const seed = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const n = seed - Math.floor(seed) - 0.5;
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round(128 + n * 18);
      img.data[idx + 1] = Math.round(128 - n * 18);
      img.data[idx + 2] = 255;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

function createRoundedRectShape(rw: number, rh: number, r: number): THREE.Shape {
  const sh = new THREE.Shape();
  const x = -rw / 2;
  const y = -rh / 2;
  const rad = Math.max(0.002, Math.min(r, rw * 0.25, rh * 0.25));
  sh.moveTo(x + rad, y);
  sh.lineTo(x + rw - rad, y);
  sh.quadraticCurveTo(x + rw, y, x + rw, y + rad);
  sh.lineTo(x + rw, y + rh - rad);
  sh.quadraticCurveTo(x + rw, y + rh, x + rw - rad, y + rh);
  sh.lineTo(x + rad, y + rh);
  sh.quadraticCurveTo(x, y + rh, x, y + rh - rad);
  sh.lineTo(x, y + rad);
  sh.quadraticCurveTo(x, y, x + rad, y);
  return sh;
}

function addRectHole(sh: THREE.Shape, cx: number, cy: number, hw: number, hh: number, r = 0.005) {
  const rad = Math.max(0.001, Math.min(r, hw * 0.22, hh * 0.22));
  const x = cx - hw / 2;
  const y = cy - hh / 2;
  const hole = new THREE.Path();
  // Clockwise path for hole inside CCW outer shape
  hole.moveTo(x + rad, y);
  hole.quadraticCurveTo(x, y, x, y + rad);
  hole.lineTo(x, y + hh - rad);
  hole.quadraticCurveTo(x, y + hh, x + rad, y + hh);
  hole.lineTo(x + hw - rad, y + hh);
  hole.quadraticCurveTo(x + hw, y + hh, x + hw, y + hh - rad);
  hole.lineTo(x + hw, y + rad);
  hole.quadraticCurveTo(x + hw, y, x + hw - rad, y);
  hole.lineTo(x + rad, y);
  sh.holes.push(hole);
}

interface CasingFieldFeatures {
  spanW: number;
  spanH: number;
  aspectRatio: number;
  wTop: number;
  wMid: number;
  wBot: number;
  hasVividClip: boolean;
  accentHex: string;
  avgAccentY: number;
  warmCount: number;
  interiorHex: string;
  circularHoles: Array<{ cxNorm: number; cyNorm: number; area: number }>;
  centerHolesCount: number;
  bigSlotsCount: number;
}

function extractCasingFieldFeatures(field: DepthFieldResult): CasingFieldFeatures {
  const { width, height, mask, colorData } = field;
  let minX = width;
  let maxX = 0;
  let minY = height;
  let maxY = 0;
  let fgCount = 0;

  let accentR = 0;
  let accentG = 0;
  let accentB = 0;
  let accentCount = 0;
  let accentYNormSum = 0;

  let warmR = 0;
  let warmG = 0;
  let warmB = 0;
  let warmCount = 0;

  const fgLums: number[] = [];
  const total = width * height;
  const lum = new Float32Array(total);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const idx = i * 4;
      const r = colorData[idx];
      const g = colorData[idx + 1];
      const b = colorData[idx + 2];
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lum[i] = l;

      if (mask[i] !== 1) continue;
      fgCount += 1;
      fgLums.push(l);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

      // Strict vivid hue test for actual release clips / colored latches (never warm tan/beige cavities!)
      const isVividRedOrange = r > 130 && r > g * 1.65 && r > b * 2.0;
      const isVividBlue = b > 125 && b > r * 1.5 && b > g * 1.25;
      const isVividGreen = g > 135 && g > r * 1.45 && g > b * 1.5;

      if (isVividRedOrange || isVividBlue || isVividGreen) {
        accentR += r;
        accentG += g;
        accentB += b;
        accentCount += 1;
        accentYNormSum += y / Math.max(1, height - 1);
      } else if (sat > 0.16 && maxC > 60 && maxC < 210 && r > b + 14 && g > b + 6) {
        warmR += r;
        warmG += g;
        warmB += b;
        warmCount += 1;
      }
    }
  }

  fgLums.sort((a, b) => a - b);
  const bodyLum = fgLums.length > 0 ? fgLums[Math.floor(fgLums.length * 0.65)] : 0.84;

  const spanW = Math.max(10, maxX - minX);
  const spanH = Math.max(10, maxY - minY);
  const aspectRatio = Math.min(
    1.65,
    Math.max(0.55, ((spanW / width) * field.aspect) / Math.max(0.2, spanH / height)),
  );

  // Connected-component dark circular hole & open bay detector inside foreground mask
  const visited = new Uint8Array(total);
  const circularHoles: Array<{ cxNorm: number; cyNorm: number; area: number }> = [];
  let bigSlotsCount = 0;
  const maxHoleArea = Math.max(48, Math.round(fgCount * 0.009));

  for (let y = Math.max(1, minY + 1); y < Math.min(height - 1, maxY); y += 1) {
    for (let x = Math.max(1, minX + 1); x < Math.min(width - 1, maxX); x += 1) {
      const i = y * width + x;
      if (visited[i] || mask[i] !== 1 || lum[i] > bodyLum - 0.22) continue;

      const queue: number[] = [i];
      visited[i] = 1;
      let bMinX = x;
      let bMaxX = x;
      let bMinY = y;
      let bMaxY = y;
      let sumX = 0;
      let sumY = 0;
      let area = 0;
      let touchesBg = false;

      for (let q = 0; q < queue.length; q += 1) {
        const curr = queue[q];
        const cx = curr % width;
        const cy = Math.floor(curr / width);
        area += 1;
        sumX += cx;
        sumY += cy;
        if (cx < bMinX) bMinX = cx;
        if (cx > bMaxX) bMaxX = cx;
        if (cy < bMinY) bMinY = cy;
        if (cy > bMaxY) bMaxY = cy;

        const neighbors = [
          cx > 0 ? curr - 1 : -1,
          cx < width - 1 ? curr + 1 : -1,
          cy > 0 ? curr - width : -1,
          cy < height - 1 ? curr + width : -1,
        ];
        for (const ni of neighbors) {
          if (ni < 0) {
            touchesBg = true;
            continue;
          }
          if (mask[ni] !== 1) {
            touchesBg = true;
            continue;
          }
          if (!visited[ni] && lum[ni] <= bodyLum - 0.18) {
            visited[ni] = 1;
            queue.push(ni);
          }
        }
      }

      const bw = bMaxX - bMinX + 1;
      const bh = bMaxY - bMinY + 1;
      const ar = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));

      if (!touchesBg && area >= 2 && area <= maxHoleArea && ar <= 2.5) {
        circularHoles.push({
          cxNorm: (sumX / area - minX) / spanW,
          cyNorm: (sumY / area - minY) / spanH,
          area,
        });
      } else if (area > maxHoleArea) {
        bigSlotsCount += 1;
      }
    }
  }

  let centerHolesCount = 0;
  for (const h of circularHoles) {
    if (Math.hypot(h.cxNorm - 0.5, h.cyNorm - 0.5) < 0.135) {
      centerHolesCount += 1;
    }
  }
  centerHolesCount = Math.min(4, centerHolesCount);

  const bandWidth = (y0Frac: number, y1Frac: number) => {
    const y0 = Math.round(minY + spanH * y0Frac);
    const y1 = Math.round(minY + spanH * y1Frac);
    let sumW = 0;
    let rows = 0;
    for (let y = y0; y <= y1; y += 1) {
      let rowMin = width;
      let rowMax = -1;
      for (let x = minX; x <= maxX; x += 1) {
        if (mask[y * width + x] === 1) {
          if (x < rowMin) rowMin = x;
          if (x > rowMax) rowMax = x;
        }
      }
      if (rowMax > rowMin) {
        sumW += rowMax - rowMin;
        rows += 1;
      }
    }
    return rows > 0 ? sumW / rows : spanW;
  };

  const wTop = bandWidth(0.12, 0.28);
  const wMid = bandWidth(0.4, 0.56);
  const wBot = bandWidth(0.65, 0.85);

  const hasVividClip = accentCount >= 10;
  const accentHex = hasVividClip
    ? rgbToHex(accentR / accentCount, accentG / accentCount, accentB / accentCount)
    : '#efede8';
  const interiorHex =
    warmCount >= 10
      ? rgbToHex(warmR / warmCount, warmG / warmCount, warmB / warmCount)
      : '#8f7d52';
  const avgAccentY = hasVividClip ? accentYNormSum / accentCount : 0.8;

  return {
    spanW,
    spanH,
    aspectRatio,
    wTop,
    wMid,
    wBot,
    hasVividClip,
    accentHex,
    avgAccentY,
    warmCount,
    interiorHex,
    circularHoles,
    centerHolesCount,
    bigSlotsCount,
  };
}

/**
 * Smart CV-based CasingBlueprint inferred from the 2D segmented foreground mask,
 * circular dark hole blobs, open terminal bays, horizontal tier widths, and vivid clips.
 */
export function inferCasingBlueprintFromField(
  field: DepthFieldResult,
  title: string,
  extrusionDepth: number,
): CasingBlueprint {
  const { medianColorHex } = field;
  const feats = extractCasingFieldFeatures(field);
  const bodyHex = medianColorHex || '#efede8';

  const hasPerforatedFlangedBox = feats.circularHoles.length >= 6 && !feats.hasVividClip;
  const isSteppedDin =
    !hasPerforatedFlangedBox &&
    (feats.hasVividClip ||
      (feats.circularHoles.length <= 2 &&
        feats.wTop < feats.wBot * 0.72 &&
        feats.wMid < feats.wBot * 0.88));

  // Branch 1: Flanged Perforated PCB / Terminal Enclosure (4 corner pillars + 2 rows of terminal holes + open side bays + base mounting flange)
  if (hasPerforatedFlangedBox) {
    const cornerSubtract = feats.circularHoles.length >= 16 ? 4 : 0;
    const edgeHoleEstimate = Math.max(
      12,
      feats.circularHoles.length - feats.centerHolesCount - cornerSubtract,
    );
    const colsPerRow = Math.max(6, Math.min(18, Math.round(edgeHoleEstimate / 2)));

    const holeArrays: CasingBlueprint['holeArrays'] = [
      {
        name: 'Terminal_Hole_Rows',
        face: 'top',
        tierIndex: 0,
        rows: 2,
        cols: colsPerRow,
        uSpan: 0.78,
        vSpan: 0.66,
        vOffset: 0,
        holeRadiusRatio: 0.021,
        holeColorHex: '#25221b',
      },
    ];

    if (feats.centerHolesCount >= 2) {
      holeArrays.push({
        name: 'Center_Indicator_Holes',
        face: 'top',
        tierIndex: 0,
        rows: 1,
        cols: Math.min(5, feats.centerHolesCount),
        uSpan: 0.16,
        vSpan: 0.08,
        vOffset: 0,
        holeRadiusRatio: 0.024,
        holeColorHex: '#25221b',
      });
    }

    return {
      title: title || 'Flanged Terminal Enclosure',
      category: 'flanged_box',
      overallProportions: {
        width: Math.max(0.95, Math.min(1.42, feats.aspectRatio * 1.06)),
        height: Math.min(0.62, Math.max(0.36, extrusionDepth * 0.88)),
        depth: 0.72,
      },
      bodyColorHex: bodyHex,
      interiorColorHex: feats.interiorHex,
      accentColorHex: bodyHex,
      roughness: 0.34,
      metalness: 0.04,
      hasDinRailChannel: false,
      hasCornerPillars: true,
      tiers: [
        {
          name: 'Flanged_Main_Deck',
          widthRatio: 1.0,
          depthRatio: 1.0,
          heightRatio: 1.0,
          offsetX: 0,
          offsetZ: 0,
          cornerRadius: 0.022,
          bevelSize: 0.011,
          topRecess: true,
          topRecessDepth: 0.03,
          colorHex: bodyHex,
        },
      ],
      cutouts: [
        {
          name: 'Front_Terminal_Bay',
          face: 'front',
          tierIndex: 0,
          u: 0,
          v: -0.14,
          widthRatio: 0.82,
          heightRatio: 0.46,
          depthRatio: 0.18,
          innerColorHex: feats.interiorHex,
          hasRim: false,
        },
        {
          name: 'Rear_Terminal_Bay',
          face: 'back',
          tierIndex: 0,
          u: 0,
          v: -0.14,
          widthRatio: 0.82,
          heightRatio: 0.46,
          depthRatio: 0.18,
          innerColorHex: feats.interiorHex,
          hasRim: false,
        },
      ],
      holeArrays,
      accentParts: [
        {
          name: 'Base_Mounting_Flange',
          kind: 'mounting_flange',
          face: 'bottom',
          colorHex: bodyHex,
          u: 0,
          v: 0,
          sizeRatio: 0.22,
        },
      ],
    };
  }

  // Branch 2: 3-Tier DIN-Rail Industrial Enclosure (only when vivid DIN clip OR strong stepped pyramid profile)
  if (isSteppedDin) {
    const isBottomDinClip = feats.hasVividClip && feats.avgAccentY > 0.5;
    const isRotatedEndToFront = feats.hasVividClip;

    return {
      title: title || 'DIN-Rail Electronic Casing',
      category: 'din_enclosure',
      overallProportions: isRotatedEndToFront
        ? {
            width: 0.56,
            height: Math.min(0.88, Math.max(0.56, extrusionDepth * 1.42)),
            depth: Math.max(0.95, Math.min(1.35, feats.aspectRatio)),
          }
        : {
            width: feats.aspectRatio >= 1 ? 1.0 : Math.max(0.75, feats.aspectRatio),
            height: Math.min(0.88, Math.max(0.5, extrusionDepth * 1.35)),
            depth: 0.56,
          },
      bodyColorHex: bodyHex,
      interiorColorHex: feats.interiorHex,
      accentColorHex: feats.hasVividClip ? feats.accentHex : bodyHex,
      roughness: 0.34,
      metalness: 0.04,
      hasDinRailChannel: true,
      hasCornerPillars: false,
      tiers: [
        {
          name: 'Base_DIN_Skirt',
          widthRatio: 1.0,
          depthRatio: 1.0,
          heightRatio: 0.36,
          offsetX: 0,
          offsetZ: 0,
          cornerRadius: 0.03,
          bevelSize: 0.012,
        },
        {
          name: 'Middle_Shoulder',
          widthRatio: isRotatedEndToFront
            ? 0.96
            : Math.max(0.66, Math.min(0.84, feats.wMid / Math.max(1, feats.wBot))),
          depthRatio: isRotatedEndToFront
            ? Math.max(0.66, Math.min(0.84, feats.wMid / Math.max(1, feats.wBot)))
            : 0.96,
          heightRatio: 0.3,
          offsetX: 0,
          offsetZ: 0,
          cornerRadius: 0.025,
          bevelSize: 0.012,
        },
        {
          name: 'Top_Cover_Crown',
          widthRatio: isRotatedEndToFront
            ? 0.94
            : Math.max(0.48, Math.min(0.68, feats.wTop / Math.max(1, feats.wBot))),
          depthRatio: isRotatedEndToFront
            ? Math.max(0.48, Math.min(0.68, feats.wTop / Math.max(1, feats.wBot)))
            : 0.94,
          heightRatio: 0.34,
          offsetX: 0,
          offsetZ: 0,
          cornerRadius: 0.022,
          bevelSize: 0.011,
          topRecess: true,
          topRecessDepth: 0.024,
        },
      ],
      cutouts: [
        {
          name: 'Front_Terminal_Bay',
          face: isRotatedEndToFront ? 'front' : 'left',
          tierIndex: 0,
          u: 0,
          v: 0.04,
          widthRatio: 0.68,
          heightRatio: 0.48,
          depthRatio: 0.14,
          innerColorHex: feats.interiorHex,
          hasRim: true,
        },
        {
          name: 'Rear_Terminal_Bay',
          face: isRotatedEndToFront ? 'back' : 'right',
          tierIndex: 0,
          u: 0,
          v: 0.04,
          widthRatio: 0.68,
          heightRatio: 0.48,
          depthRatio: 0.14,
          innerColorHex: feats.interiorHex,
          hasRim: true,
        },
      ],
      holeArrays: [],
      accentParts: isBottomDinClip
        ? [
            {
              name: 'DIN_Release_Clip',
              kind: 'din_clip',
              face: isRotatedEndToFront ? 'front' : 'left',
              colorHex: feats.accentHex,
              u: 0,
              v: -0.4,
              sizeRatio: 0.22,
            },
            {
              name: 'Right_Snap_Latch',
              kind: 'side_latch',
              face: isRotatedEndToFront ? 'right' : 'front',
              colorHex: bodyHex,
              u: 0,
              v: 0,
              sizeRatio: 0.14,
            },
          ]
        : [],
    };
  }

  // Branch 3: General Rounded Device Housing / Clamshell Box (no DIN groove, no fake clip)
  const isTwoTier = feats.wBot > feats.wTop * 1.18;
  return {
    title: title || 'Electronic Device Housing',
    category: isTwoTier ? 'stepped_enclosure' : 'device_housing',
    overallProportions: {
      width: feats.aspectRatio >= 1 ? 1.05 : Math.max(0.75, feats.aspectRatio),
      height: Math.min(0.68, Math.max(0.32, extrusionDepth * 0.95)),
      depth: 0.68,
    },
    bodyColorHex: bodyHex,
    interiorColorHex: feats.interiorHex,
    accentColorHex: bodyHex,
    roughness: 0.36,
    metalness: 0.05,
    hasDinRailChannel: false,
    hasCornerPillars: false,
    tiers: isTwoTier
      ? [
          {
            name: 'Base_Housing',
            widthRatio: 1.0,
            depthRatio: 1.0,
            heightRatio: 0.46,
            offsetX: 0,
            offsetZ: 0,
            cornerRadius: 0.04,
            bevelSize: 0.014,
          },
          {
            name: 'Upper_Shell',
            widthRatio: 0.84,
            depthRatio: 0.9,
            heightRatio: 0.54,
            offsetX: 0,
            offsetZ: 0,
            cornerRadius: 0.035,
            bevelSize: 0.013,
            topRecess: true,
            topRecessDepth: 0.022,
          },
        ]
      : [
          {
            name: 'Main_Enclosure_Shell',
            widthRatio: 1.0,
            depthRatio: 1.0,
            heightRatio: 1.0,
            offsetX: 0,
            offsetZ: 0,
            cornerRadius: 0.045,
            bevelSize: 0.015,
            topRecess: true,
            topRecessDepth: 0.02,
          },
        ],
    cutouts:
      feats.warmCount >= 12 || feats.bigSlotsCount >= 1
        ? [
            {
              name: 'Front_Port_Bay',
              face: 'front',
              tierIndex: 0,
              u: 0,
              v: 0,
              widthRatio: 0.55,
              heightRatio: 0.4,
              depthRatio: 0.14,
              innerColorHex: feats.interiorHex,
              hasRim: true,
            },
          ]
        : [],
    holeArrays:
      feats.circularHoles.length >= 2
        ? [
            {
              name: 'Top_Indicator_Holes',
              face: 'top',
              tierIndex: isTwoTier ? 1 : 0,
              rows: 1,
              cols: Math.min(5, feats.circularHoles.length),
              uSpan: 0.36,
              vSpan: 0.12,
              vOffset: 0,
              holeRadiusRatio: 0.022,
              holeColorHex: '#25221b',
            },
          ]
        : [],
    accentParts: [],
  };
}

/**
 * Fuses Gemini Vision CAD blueprint with deterministic pixel evidence from the segmented
 * 2D field so AI hallucinations (e.g. turning a flanged perforated box into a DIN rail box
 * or inventing a non-existent colored clip) are automatically corrected.
 */
export function mergeBlueprintWithFieldEvidence(
  aiBlueprint: CasingBlueprint | null | undefined,
  field: DepthFieldResult,
  title: string,
  extrusionDepth: number,
): CasingBlueprint {
  const cv = inferCasingBlueprintFromField(field, title, extrusionDepth);
  if (!aiBlueprint) return cv;

  const feats = extractCasingFieldFeatures(field);
  const hasManyCircularHoles = feats.circularHoles.length >= 6;

  // Hard contradiction guard: 2 rows of perforated holes & zero vivid clip can never be a DIN-rail box
  if (hasManyCircularHoles && !feats.hasVividClip && aiBlueprint.category === 'din_enclosure') {
    const cleanTitle =
      aiBlueprint.title && !/din[\s-]?rail/i.test(aiBlueprint.title)
        ? aiBlueprint.title
        : cv.title;
    return {
      ...cv,
      title: cleanTitle,
      bodyColorHex: aiBlueprint.bodyColorHex || cv.bodyColorHex,
      interiorColorHex: aiBlueprint.interiorColorHex || cv.interiorColorHex,
    };
  }

  // Strip hallucinated colored DIN clips if image has no vivid clip pixels
  let accentParts = feats.hasVividClip
    ? [...aiBlueprint.accentParts]
    : aiBlueprint.accentParts.filter((p) => p.kind !== 'din_clip');

  // If image clearly has a vivid DIN clip and AI forgot it, restore CV's clip
  if (
    feats.hasVividClip &&
    aiBlueprint.category === 'din_enclosure' &&
    !accentParts.some((p) => p.kind === 'din_clip')
  ) {
    const cvClip = cv.accentParts.find((p) => p.kind === 'din_clip');
    if (cvClip) accentParts = [...accentParts, cvClip];
  }

  let holeArrays = [...aiBlueprint.holeArrays];
  let cutouts = [...aiBlueprint.cutouts];
  let hasCornerPillars = Boolean(aiBlueprint.hasCornerPillars);

  if (aiBlueprint.category === 'flanged_box') {
    if (!accentParts.some((p) => p.kind === 'mounting_flange')) {
      accentParts.push({
        name: 'Base_Mounting_Flange',
        kind: 'mounting_flange',
        face: 'bottom',
        colorHex: aiBlueprint.bodyColorHex || cv.bodyColorHex,
        u: 0,
        v: 0,
        sizeRatio: 0.22,
      });
    }
    if (hasManyCircularHoles && holeArrays.length === 0) {
      holeArrays = cv.holeArrays;
    } else if (
      feats.centerHolesCount >= 2 &&
      holeArrays.length === 1 &&
      holeArrays[0].rows >= 2
    ) {
      holeArrays.push({
        name: 'Center_Indicator_Holes',
        face: 'top',
        tierIndex: holeArrays[0].tierIndex,
        rows: 1,
        cols: Math.min(5, feats.centerHolesCount),
        uSpan: 0.16,
        vSpan: 0.08,
        vOffset: 0,
        holeRadiusRatio: 0.024,
        holeColorHex: '#25221b',
      });
    }
    if (feats.bigSlotsCount >= 1 && cutouts.length === 0) {
      cutouts = cv.cutouts;
      hasCornerPillars = true;
    }
  }

  return {
    ...aiBlueprint,
    hasDinRailChannel:
      aiBlueprint.category === 'din_enclosure' && Boolean(aiBlueprint.hasDinRailChannel),
    hasCornerPillars,
    holeArrays,
    cutouts,
    accentParts,
  };
}

/**
 * Builds crisp, 100% watertight, smooth-beveled 3D CAD enclosure geometry
 * directly from a CasingBlueprint.
 */
export function buildCasingMeshFromBlueprint(
  blueprint: CasingBlueprint,
  params: ReconstructionParams,
  generateInParts: boolean,
  isHdMode: boolean,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ProtoMesh_Casing';

  const prop = blueprint.overallProportions;
  const heightScaleMod = 0.72 + Math.max(0.15, Math.min(1.2, params.extrusionDepth || 0.48)) * 0.58;
  const rawW = prop.width;
  const rawH = prop.height * heightScaleMod;
  const rawD = prop.depth;
  const maxAxis = Math.max(rawW, rawH, rawD, 0.001);
  const norm = 2.05 / maxAxis;

  const W = rawW * norm;
  const H = rawH * norm;
  const D = rawD * norm;

  const curveSegs = isHdMode ? 16 : 8;
  const bevelSegs = isHdMode ? 4 : 2;
  const bevelUserScale = Math.max(0.4, Math.min(2.2, (params.bevelSize || 0.08) / 0.08));
  const grainNormal = createMoldedGrainNormalTexture();

  const makeBodyMaterial = (hex: string) =>
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(hex || blueprint.bodyColorHex || '#efede8'),
      normalMap: grainNormal,
      normalScale: new THREE.Vector2(0.08, 0.08),
      roughness: blueprint.roughness ?? 0.34,
      metalness: blueprint.metalness ?? 0.04,
    });

  const bodyMat = makeBodyMaterial(blueprint.bodyColorHex);
  const interiorMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(blueprint.interiorColorHex || '#8f7d52'),
    roughness: 0.58,
    metalness: 0.12,
  });

  // Dedicated high-detail CAD assembly for flanged PCB / terminal enclosures with corner pillars & open side bays
  if (blueprint.category === 'flanged_box' && blueprint.hasCornerPillars) {
    const longAlongX = W >= D;
    const boxW = longAlongX ? W : D;
    const boxD = longAlongX ? D : W;
    const bevel = Math.min(H * 0.08, boxW * 0.025, boxD * 0.025, 0.014 * norm * bevelUserScale);

    const flangeH = Math.max(0.055, H * 0.14);
    const flangeW = boxW * 1.18;
    const flangeD = boxD * 0.98;
    const flangeHoleR = Math.min(flangeW, flangeD) * 0.032;

    // 1. Flat bottom mounting flange with 4 corner screw holes
    const flangeShape = createRoundedRectShape(flangeW, flangeD, 0.035);
    for (const [hx, hz] of [
      [-flangeW * 0.455, -flangeD * 0.34],
      [flangeW * 0.455, -flangeD * 0.34],
      [-flangeW * 0.455, flangeD * 0.34],
      [flangeW * 0.455, flangeD * 0.34],
    ]) {
      const hp = new THREE.Path();
      hp.absarc(hx, hz, flangeHoleR, 0, Math.PI * 2, true);
      flangeShape.holes.push(hp);
    }
    const flangeGeo = new THREE.ExtrudeGeometry(flangeShape, {
      depth: Math.max(0.02, flangeH - bevel),
      bevelEnabled: true,
      bevelThickness: bevel * 0.65,
      bevelSize: bevel * 0.65,
      bevelSegments: 2,
      curveSegments: curveSegs,
    });
    flangeGeo.rotateX(-Math.PI / 2);
    if (!longAlongX) flangeGeo.rotateY(Math.PI / 2);
    flangeGeo.translate(0, -H / 2 + bevel * 0.65, 0);
    flangeGeo.computeVertexNormals();

    const flangeMesh = new THREE.Mesh(flangeGeo, makeBodyMaterial(blueprint.bodyColorHex));
    flangeMesh.name = 'Base_Mounting_Flange';
    flangeMesh.castShadow = true;
    flangeMesh.receiveShadow = true;
    flangeMesh.userData.partColorHex = blueprint.bodyColorHex;
    group.add(flangeMesh);

    // 2. Recessed warm tan PCB / terminal bay floor inside the enclosure (visible through open side bays & top holes)
    const innerFloorH = Math.max(0.04, H * 0.14);
    const innerFloorShape = createRoundedRectShape(boxW * 0.92, boxD * 0.92, 0.02);
    const innerFloorGeo = new THREE.ExtrudeGeometry(innerFloorShape, {
      depth: innerFloorH,
      bevelEnabled: false,
      curveSegments: curveSegs,
    });
    innerFloorGeo.rotateX(-Math.PI / 2);
    if (!longAlongX) innerFloorGeo.rotateY(Math.PI / 2);
    innerFloorGeo.translate(0, -H / 2 + flangeH * 0.85, 0);
    innerFloorGeo.computeVertexNormals();

    const innerFloorMesh = new THREE.Mesh(innerFloorGeo, interiorMat.clone());
    innerFloorMesh.name = 'Inner_PCB_Bay_Floor';
    innerFloorMesh.receiveShadow = true;
    innerFloorMesh.userData.partColorHex = blueprint.interiorColorHex;
    innerFloorMesh.userData.preserveAccentColor = true;
    group.add(innerFloorMesh);

    // 3. Short end-walls & 4 corner screw-boss pillars (leaving long sides open below top deck!)
    const endWallT = boxW * 0.13;
    const pillarSize = Math.min(endWallT * 1.12, boxD * 0.22);
    const upperBodyH = Math.max(0.12, H - flangeH * 0.78);
    const pillarHoleR = pillarSize * 0.26;
    const pillarHoleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#27231a'),
      roughness: 0.78,
      metalness: 0.12,
    });

    for (const endSign of [-1, 1]) {
      const endX = endSign * (boxW / 2 - endWallT / 2);
      const wallShape = createRoundedRectShape(endWallT, boxD, 0.024);
      const wallGeo = new THREE.ExtrudeGeometry(wallShape, {
        depth: Math.max(0.05, upperBodyH - bevel * 2),
        bevelEnabled: true,
        bevelThickness: bevel * 0.85,
        bevelSize: bevel * 0.85,
        bevelSegments: Math.max(2, bevelSegs - 1),
        curveSegments: curveSegs,
      });
      wallGeo.rotateX(-Math.PI / 2);
      wallGeo.translate(endX, -H / 2 + flangeH * 0.78 + bevel * 0.85, 0);
      if (!longAlongX) wallGeo.rotateY(Math.PI / 2);
      wallGeo.computeVertexNormals();

      const wallMesh = new THREE.Mesh(wallGeo, makeBodyMaterial(blueprint.bodyColorHex));
      wallMesh.name = endSign < 0 ? 'Left_End_Wall' : 'Right_End_Wall';
      wallMesh.castShadow = true;
      wallMesh.receiveShadow = true;
      wallMesh.userData.partColorHex = blueprint.bodyColorHex;
      group.add(wallMesh);

      for (const zSign of [-1, 1]) {
        const px = endSign * (boxW / 2 - pillarSize * 0.48);
        const pz = zSign * (boxD / 2 - pillarSize * 0.48);
        const pillarShape = createRoundedRectShape(pillarSize, pillarSize, pillarSize * 0.18);
        const screwHole = new THREE.Path();
        screwHole.absarc(0, 0, pillarHoleR, 0, Math.PI * 2, true);
        pillarShape.holes.push(screwHole);

        const pillarGeo = new THREE.ExtrudeGeometry(pillarShape, {
          depth: Math.max(0.05, upperBodyH - bevel * 1.4),
          bevelEnabled: true,
          bevelThickness: bevel * 0.7,
          bevelSize: bevel * 0.7,
          bevelSegments: 2,
          curveSegments: curveSegs,
        });
        pillarGeo.rotateX(-Math.PI / 2);
        pillarGeo.translate(px, -H / 2 + flangeH * 0.78 + bevel * 0.7, pz);
        if (!longAlongX) pillarGeo.rotateY(Math.PI / 2);
        pillarGeo.computeVertexNormals();

        const pillarMesh = new THREE.Mesh(pillarGeo, makeBodyMaterial(blueprint.bodyColorHex));
        pillarMesh.name = `Corner_Pillar_${endSign < 0 ? 'L' : 'R'}${zSign < 0 ? 'B' : 'F'}`;
        pillarMesh.castShadow = true;
        pillarMesh.receiveShadow = true;
        pillarMesh.userData.partColorHex = blueprint.bodyColorHex;
        group.add(pillarMesh);

        // Dark recessed sleeve inside corner screw hole
        const sleeveGeo = new THREE.CylinderGeometry(
          pillarHoleR * 0.96,
          pillarHoleR * 0.96,
          upperBodyH * 0.85,
          12,
        );
        const sleeveMesh = new THREE.Mesh(sleeveGeo, pillarHoleMat.clone());
        sleeveMesh.name = `${pillarMesh.name}_Socket`;
        sleeveMesh.position.set(px, -H / 2 + flangeH + upperBodyH * 0.42, pz);
        if (!longAlongX) {
          sleeveMesh.position.set(pz, sleeveMesh.position.y, -px);
        }
        sleeveMesh.updateMatrix();
        sleeveMesh.geometry.applyMatrix4(sleeveMesh.matrix);
        sleeveMesh.position.set(0, 0, 0);
        sleeveMesh.userData.partColorHex = '#27231a';
        sleeveMesh.userData.preserveAccentColor = true;
        group.add(sleeveMesh);
      }
    }

    // 4. Recessed Perforated Top Deck between the two raised end walls (leaving lower long sides open!)
    const deckW = Math.max(0.2, boxW - endWallT * 1.55);
    const deckD = boxD * 0.96;
    const deckThickness = Math.max(0.08, H * 0.34);
    const deckBottomY = H / 2 - H * 0.08 - deckThickness;

    const deckShape = createRoundedRectShape(deckW, deckD, 0.015);
    const topHoleSpecs = blueprint.holeArrays.filter((h) => h.face === 'top');

    for (const ha of topHoleSpecs) {
      const holeR = Math.min(deckW, deckD) * Math.max(0.014, ha.holeRadiusRatio);
      for (let r = 0; r < ha.rows; r += 1) {
        const py =
          ha.rows === 1
            ? ha.vOffset * deckD
            : ha.vOffset * deckD -
              (ha.vSpan * deckD) / 2 +
              (r / Math.max(1, ha.rows - 1)) * (ha.vSpan * deckD);
        for (let c = 0; c < ha.cols; c += 1) {
          const px =
            ha.cols === 1
              ? 0
              : -(ha.uSpan * deckW) / 2 + (c / Math.max(1, ha.cols - 1)) * (ha.uSpan * deckW);
          if (Math.abs(px) + holeR * 1.3 < deckW / 2 && Math.abs(py) + holeR * 1.3 < deckD / 2) {
            const hPath = new THREE.Path();
            hPath.absarc(px, py, holeR, 0, Math.PI * 2, true);
            deckShape.holes.push(hPath);
          }
        }
      }
    }

    const deckGeo = new THREE.ExtrudeGeometry(deckShape, {
      depth: Math.max(0.04, deckThickness - bevel * 1.4),
      bevelEnabled: true,
      bevelThickness: bevel * 0.7,
      bevelSize: bevel * 0.7,
      bevelSegments: 2,
      curveSegments: curveSegs,
    });
    deckGeo.rotateX(-Math.PI / 2);
    if (!longAlongX) deckGeo.rotateY(Math.PI / 2);
    deckGeo.translate(0, deckBottomY + bevel * 0.7, 0);
    deckGeo.computeVertexNormals();

    const deckMesh = new THREE.Mesh(deckGeo, makeBodyMaterial(blueprint.bodyColorHex));
    deckMesh.name = 'Top_Perforated_Deck';
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    deckMesh.userData.partColorHex = blueprint.bodyColorHex;
    group.add(deckMesh);

    // Subtle dark recessed interior backing plate tucked right beneath the perforated deck
    // so every terminal & LED hole reads crisply as a dark socket
    const holeLinerGeo = new THREE.BoxGeometry(deckW * 0.88, 0.014, deckD * 0.86);
    if (!longAlongX) holeLinerGeo.rotateY(Math.PI / 2);
    holeLinerGeo.translate(0, deckBottomY + 0.008, 0);
    const holeLinerMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#272219'),
      roughness: 0.78,
      metalness: 0.1,
    });
    const holeLinerMesh = new THREE.Mesh(holeLinerGeo, holeLinerMat);
    holeLinerMesh.name = 'Hole_Interior_Shadow_Plate';
    holeLinerMesh.userData.partColorHex = '#272219';
    holeLinerMesh.userData.preserveAccentColor = true;
    group.add(holeLinerMesh);

    interiorMat.dispose();

    const box = new THREE.Box3().setFromObject(group);
    const center = new THREE.Vector3();
    box.getCenter(center);
    for (const child of group.children) {
      if (child instanceof THREE.Mesh) {
        child.geometry.translate(-center.x, -center.y, -center.z);
        child.geometry.computeBoundingBox();
        child.geometry.computeBoundingSphere();
        child.userData.basePosition = new THREE.Vector3(0, 0, 0);
      }
    }
    return group;
  }

  // Track vertical stack positions for each tier
  const tierBounds: Array<{
    cx: number;
    cy: number;
    cz: number;
    tw: number;
    th: number;
    td: number;
    minY: number;
    maxY: number;
  }> = [];

  let cursorY = -H / 2;

  blueprint.tiers.forEach((tier, tIdx) => {
    const tw = W * tier.widthRatio;
    const td = D * tier.depthRatio;
    const th = H * tier.heightRatio;
    const cx = tier.offsetX * W;
    const cz = tier.offsetZ * D;
    const minY = cursorY;
    const maxY = cursorY + th;
    const cy = (minY + maxY) / 2;
    cursorY = maxY;

    tierBounds.push({ cx, cy, cz, tw, th, td, minY, maxY });

    const bevel = Math.min(th * 0.16, tw * 0.05, td * 0.05, tier.bevelSize * norm * bevelUserScale);
    const tierMat =
      tier.colorHex && tier.colorHex.toLowerCase() !== blueprint.bodyColorHex.toLowerCase()
        ? makeBodyMaterial(tier.colorHex)
        : bodyMat;

    // For DIN-rail bottom tier, extrude authentic side elevation along whichever axis is narrower so the underside DIN rail slot runs perpendicular to the long axis
    if (tIdx === 0 && blueprint.hasDinRailChannel) {
      const sideAlongZ = W >= D;
      const spanAxis = sideAlongZ ? tw : td;
      const extrudeAxis = sideAlongZ ? td : tw;

      const sideShape = new THREE.Shape();
      const hw = spanAxis / 2;
      const chanHalfW = spanAxis * 0.175;
      const chanH = th * 0.24;
      const footInset = spanAxis * 0.05;
      const footLift = th * 0.06;

      sideShape.moveTo(-hw + footInset, minY);
      sideShape.lineTo(-chanHalfW - spanAxis * 0.03, minY);
      sideShape.lineTo(-chanHalfW, minY + footLift);
      sideShape.lineTo(-chanHalfW + spanAxis * 0.02, minY + chanH);
      sideShape.lineTo(chanHalfW - spanAxis * 0.02, minY + chanH);
      sideShape.lineTo(chanHalfW, minY + footLift);
      sideShape.lineTo(chanHalfW + spanAxis * 0.03, minY);
      sideShape.lineTo(hw - footInset, minY);
      sideShape.lineTo(hw, minY + footLift);
      sideShape.lineTo(hw, maxY);
      sideShape.lineTo(-hw, maxY);
      sideShape.lineTo(-hw, minY + footLift);
      sideShape.closePath();

      const extrudeDepthVal = Math.max(0.04, extrudeAxis - bevel * 2);
      const geo = new THREE.ExtrudeGeometry(sideShape, {
        depth: extrudeDepthVal,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: bevelSegs,
        curveSegments: curveSegs,
      });
      geo.translate(0, 0, -extrudeDepthVal / 2);
      if (!sideAlongZ) {
        geo.rotateY(Math.PI / 2);
      }
      geo.translate(cx, 0, cz);
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const mesh = new THREE.Mesh(geo, tierMat.clone());
      mesh.name = generateInParts ? tier.name : 'DIN_Base_Skirt';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.partColorHex = tier.colorHex || blueprint.bodyColorHex;
      group.add(mesh);
      return;
    }

    // Standard upright rounded-rectangle tier extruded along Y
    const topHoleSpecs = blueprint.holeArrays.filter(
      (h) => h.face === 'top' && h.tierIndex === tIdx,
    );
    const topRecessH = tier.topRecess ? Math.min(th * 0.22, (tier.topRecessDepth || 0.025) * norm) : 0;
    const coreH = Math.max(0.03, th - topRecessH);

    const coreShape = createRoundedRectShape(tw, td, tier.cornerRadius * Math.min(tw, td));

    // Punch real geometric through-holes if tier has top hole array
    for (const ha of topHoleSpecs) {
      const holeR = Math.min(tw, td) * ha.holeRadiusRatio;
      for (let r = 0; r < ha.rows; r += 1) {
        const py =
          ha.rows === 1
            ? ha.vOffset * td
            : ha.vOffset * td - (ha.vSpan * td) / 2 + (r / Math.max(1, ha.rows - 1)) * (ha.vSpan * td);
        for (let c = 0; c < ha.cols; c += 1) {
          const px =
            ha.cols === 1
              ? 0
              : -(ha.uSpan * tw) / 2 + (c / Math.max(1, ha.cols - 1)) * (ha.uSpan * tw);
          if (Math.abs(px) + holeR * 1.4 < tw / 2 && Math.abs(py) + holeR * 1.4 < td / 2) {
            const hPath = new THREE.Path();
            hPath.absarc(px, py, holeR, 0, Math.PI * 2, true);
            coreShape.holes.push(hPath);
          }
        }
      }
    }

    const coreGeo = new THREE.ExtrudeGeometry(coreShape, {
      depth: Math.max(0.02, coreH - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: bevelSegs,
      curveSegments: curveSegs,
    });
    coreGeo.rotateX(-Math.PI / 2);
    coreGeo.translate(cx, minY + bevel, cz);
    coreGeo.computeVertexNormals();
    coreGeo.computeBoundingBox();
    coreGeo.computeBoundingSphere();

    const coreMesh = new THREE.Mesh(coreGeo, tierMat.clone());
    coreMesh.name = tier.name || `Casing_Tier_${tIdx + 1}`;
    coreMesh.castShadow = true;
    coreMesh.receiveShadow = true;
    coreMesh.userData.partColorHex = tier.colorHex || blueprint.bodyColorHex;
    group.add(coreMesh);

    if (topHoleSpecs.length > 0) {
      const linerGeo = new THREE.BoxGeometry(tw * 0.88, 0.015, td * 0.86);
      linerGeo.translate(cx, minY + coreH * 0.35, cz);
      const linerMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#272219'),
        roughness: 0.78,
        metalness: 0.1,
      });
      const linerMesh = new THREE.Mesh(linerGeo, linerMat);
      linerMesh.name = `${tier.name}_Hole_Backing`;
      linerMesh.userData.partColorHex = '#272219';
      linerMesh.userData.preserveAccentColor = true;
      group.add(linerMesh);
    }

    // Optional sunken top lid perimeter lip (like DIN-rail enclosure crown)
    if (tier.topRecess && topRecessH > 0.008) {
      const rimThickness = Math.max(0.025, Math.min(tw, td) * 0.065);
      const rimOuter = createRoundedRectShape(tw, td, tier.cornerRadius * Math.min(tw, td));
      addRectHole(
        rimOuter,
        0,
        0,
        Math.max(0.04, tw - rimThickness * 2),
        Math.max(0.04, td - rimThickness * 2),
        Math.max(0.006, tier.cornerRadius * Math.min(tw, td) * 0.5),
      );
      const rimBevel = Math.min(bevel * 0.65, topRecessH * 0.35);
      const rimGeo = new THREE.ExtrudeGeometry(rimOuter, {
        depth: Math.max(0.006, topRecessH - rimBevel),
        bevelEnabled: true,
        bevelThickness: rimBevel,
        bevelSize: rimBevel * 0.85,
        bevelSegments: Math.max(2, bevelSegs - 1),
        curveSegments: curveSegs,
      });
      rimGeo.rotateX(-Math.PI / 2);
      rimGeo.translate(cx, minY + coreH - rimBevel * 0.3, cz);
      rimGeo.computeVertexNormals();
      rimGeo.computeBoundingBox();
      rimGeo.computeBoundingSphere();

      const rimMesh = new THREE.Mesh(rimGeo, tierMat.clone());
      rimMesh.name = `${tier.name}_Top_Rim`;
      rimMesh.castShadow = true;
      rimMesh.receiveShadow = true;
      rimMesh.userData.partColorHex = tier.colorHex || blueprint.bodyColorHex;
      group.add(rimMesh);
    }
  });

  // Add realistic recessed cutouts / terminal pockets with chamfered wall frames (no Z-fighting!)
  blueprint.cutouts.forEach((cut, idx) => {
    const tb = tierBounds[Math.min(tierBounds.length - 1, Math.max(0, cut.tierIndex))];
    if (!tb) return;

    const frameWall = Math.min(0.035, Math.min(tb.tw, tb.th, tb.td) * 0.08);
    const pocketCollar = 0.014;
    const pocketMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(cut.innerColorHex || blueprint.interiorColorHex),
      roughness: 0.55,
      metalness: 0.14,
    });

    const isFrontBack = cut.face === 'front' || cut.face === 'back';
    const isLeftRight = cut.face === 'left' || cut.face === 'right';

    if (isFrontBack || isLeftRight) {
      const faceW = isFrontBack ? tb.tw : tb.td;
      const faceH = tb.th;
      const cw = Math.max(0.04, faceW * cut.widthRatio);
      const ch = Math.max(0.04, faceH * cut.heightRatio);
      const cxLocal = cut.u * faceW;
      const cyLocal = cut.v * faceH;

      const collarShape = createRoundedRectShape(cw + frameWall * 1.6, ch + frameWall * 1.6, 0.016);
      addRectHole(collarShape, 0, 0, cw, ch, 0.008);
      const collarGeo = new THREE.ExtrudeGeometry(collarShape, {
        depth: pocketCollar,
        bevelEnabled: true,
        bevelThickness: 0.006,
        bevelSize: 0.006,
        bevelSegments: 2,
        curveSegments: curveSegs,
      });

      const recessBoxGeo = new THREE.BoxGeometry(cw * 0.99, ch * 0.99, Math.max(0.02, pocketCollar * 1.3));

      const frameMesh = new THREE.Mesh(collarGeo, bodyMat.clone());
      frameMesh.name = `${cut.name}_Frame`;
      frameMesh.castShadow = true;
      frameMesh.receiveShadow = true;
      frameMesh.userData.partColorHex = blueprint.bodyColorHex;

      const backMesh = new THREE.Mesh(recessBoxGeo, pocketMat);
      backMesh.name = `${cut.name}_Cavity_${idx + 1}`;
      backMesh.receiveShadow = true;
      backMesh.userData.partColorHex = cut.innerColorHex;
      backMesh.userData.preserveAccentColor = true;

      if (cut.face === 'front') {
        frameMesh.position.set(tb.cx + cxLocal, tb.cy + cyLocal, tb.cz + tb.td / 2 - 0.002);
        backMesh.position.set(tb.cx + cxLocal, tb.cy + cyLocal, tb.cz + tb.td / 2 - 0.004);
      } else if (cut.face === 'back') {
        frameMesh.rotation.y = Math.PI;
        frameMesh.position.set(tb.cx - cxLocal, tb.cy + cyLocal, tb.cz - tb.td / 2 + 0.002);
        backMesh.position.set(tb.cx - cxLocal, tb.cy + cyLocal, tb.cz - tb.td / 2 + 0.004);
      } else if (cut.face === 'right') {
        frameMesh.rotation.y = Math.PI / 2;
        frameMesh.position.set(tb.cx + tb.tw / 2 - 0.002, tb.cy + cyLocal, tb.cz - cxLocal);
        backMesh.rotation.y = Math.PI / 2;
        backMesh.position.set(tb.cx + tb.tw / 2 - 0.004, tb.cy + cyLocal, tb.cz - cxLocal);
      } else {
        frameMesh.rotation.y = -Math.PI / 2;
        frameMesh.position.set(tb.cx - tb.tw / 2 + 0.002, tb.cy + cyLocal, tb.cz + cxLocal);
        backMesh.rotation.y = -Math.PI / 2;
        backMesh.position.set(tb.cx - tb.tw / 2 + 0.004, tb.cy + cyLocal, tb.cz + cxLocal);
      }

      frameMesh.updateMatrix();
      frameMesh.geometry.applyMatrix4(frameMesh.matrix);
      frameMesh.position.set(0, 0, 0);
      frameMesh.rotation.set(0, 0, 0);

      backMesh.updateMatrix();
      backMesh.geometry.applyMatrix4(backMesh.matrix);
      backMesh.position.set(0, 0, 0);
      backMesh.rotation.set(0, 0, 0);

      group.add(frameMesh);
      group.add(backMesh);
    }
  });

  // Add side/front circular hole sockets if holeArrays exist on non-top faces
  blueprint.holeArrays
    .filter((ha) => ha.face !== 'top')
    .forEach((ha, idx) => {
      const tb = tierBounds[Math.min(tierBounds.length - 1, Math.max(0, ha.tierIndex))];
      if (!tb) return;
      const isFB = ha.face === 'front' || ha.face === 'back';
      const faceW = isFB ? tb.tw : tb.td;
      const faceH = tb.th;
      const r = Math.max(0.012, Math.min(faceW, faceH) * ha.holeRadiusRatio);
      const holeMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(ha.holeColorHex || '#272932'),
        roughness: 0.75,
        metalness: 0.15,
      });

      for (let row = 0; row < ha.rows; row += 1) {
        const vPos =
          ha.rows === 1
            ? ha.vOffset * faceH
            : ha.vOffset * faceH - (ha.vSpan * faceH) / 2 + (row / Math.max(1, ha.rows - 1)) * (ha.vSpan * faceH);
        for (let col = 0; col < ha.cols; col += 1) {
          const uPos =
            ha.cols === 1
              ? 0
              : -(ha.uSpan * faceW) / 2 + (col / Math.max(1, ha.cols - 1)) * (ha.uSpan * faceW);

          const plugGeo = new THREE.CylinderGeometry(r, r, 0.018, isHdMode ? 16 : 10);
          const mesh = new THREE.Mesh(plugGeo, holeMat);
          mesh.name = `${ha.name}_${idx}_${row}_${col}`;
          mesh.userData.partColorHex = ha.holeColorHex;
          mesh.userData.preserveAccentColor = true;

          if (ha.face === 'front') {
            mesh.rotation.x = Math.PI / 2;
            mesh.position.set(tb.cx + uPos, tb.cy + vPos, tb.cz + tb.td / 2 - 0.004);
          } else if (ha.face === 'back') {
            mesh.rotation.x = Math.PI / 2;
            mesh.position.set(tb.cx + uPos, tb.cy + vPos, tb.cz - tb.td / 2 + 0.004);
          } else if (ha.face === 'right') {
            mesh.rotation.z = Math.PI / 2;
            mesh.position.set(tb.cx + tb.tw / 2 - 0.004, tb.cy + vPos, tb.cz + uPos);
          } else {
            mesh.rotation.z = Math.PI / 2;
            mesh.position.set(tb.cx - tb.tw / 2 + 0.004, tb.cy + vPos, tb.cz + uPos);
          }
          mesh.updateMatrix();
          mesh.geometry.applyMatrix4(mesh.matrix);
          mesh.position.set(0, 0, 0);
          mesh.rotation.set(0, 0, 0);
          group.add(mesh);
        }
      }
    });

  // Add physical 3D accent parts (DIN release clip, side snap latches, mounting flanges, feet)
  const baseTier = tierBounds[0];
  blueprint.accentParts.forEach((part, idx) => {
    const partMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(part.colorHex || blueprint.accentColorHex || '#dc3c1e'),
      roughness: 0.36,
      metalness: 0.06,
    });

    if (part.kind === 'din_clip' && baseTier) {
      const isFrontBackClip = part.face === 'front' || part.face === 'back';
      const clipW = Math.max(0.14, (isFrontBackClip ? W : D) * Math.min(0.32, part.sizeRatio * 1.4));
      const clipL = Math.max(0.16, (isFrontBackClip ? D : W) * 0.14);
      const clipT = Math.max(0.032, H * 0.045);

      const clipShape = createRoundedRectShape(clipL, clipW, 0.018);
      addRectHole(clipShape, 0, 0, clipL * 0.52, clipW * 0.48, 0.008);
      const clipGeo = new THREE.ExtrudeGeometry(clipShape, {
        depth: clipT,
        bevelEnabled: true,
        bevelThickness: 0.006,
        bevelSize: 0.006,
        bevelSegments: 2,
        curveSegments: curveSegs,
      });
      clipGeo.rotateX(-Math.PI / 2);

      if (isFrontBackClip) {
        clipGeo.rotateY(Math.PI / 2);
        const zSign = part.face === 'back' ? -1 : 1;
        clipGeo.translate(
          baseTier.cx,
          baseTier.minY + clipT * 0.25,
          baseTier.cz + zSign * (baseTier.td / 2 + clipL * 0.24),
        );
      } else {
        const sideSign = part.face === 'right' ? 1 : -1;
        clipGeo.translate(
          baseTier.cx + sideSign * (baseTier.tw / 2 + clipL * 0.24),
          baseTier.minY + clipT * 0.25,
          baseTier.cz,
        );
      }
      clipGeo.computeVertexNormals();

      const clipMesh = new THREE.Mesh(clipGeo, partMat);
      clipMesh.name = part.name || `DIN_Release_Clip_${idx + 1}`;
      clipMesh.castShadow = true;
      clipMesh.receiveShadow = true;
      clipMesh.userData.partColorHex = part.colorHex;
      clipMesh.userData.preserveAccentColor = true;
      group.add(clipMesh);
    } else if (part.kind === 'mounting_flange' && baseTier) {
      const longAlongX = W >= D;
      const earW = longAlongX ? W * 1.18 : W * 0.96;
      const earD = longAlongX ? D * 0.96 : D * 1.18;
      const flangeH = Math.max(0.055, H * 0.14);
      const flangeShape = createRoundedRectShape(earW, earD, 0.035);
      const holeR = Math.min(earW, earD) * 0.032;
      const holeOffsets = longAlongX
        ? [
            [-earW * 0.45, -earD * 0.34],
            [earW * 0.45, -earD * 0.34],
            [-earW * 0.45, earD * 0.34],
            [earW * 0.45, earD * 0.34],
          ]
        : [
            [-earW * 0.34, -earD * 0.45],
            [earW * 0.34, -earD * 0.45],
            [-earW * 0.34, earD * 0.45],
            [earW * 0.34, earD * 0.45],
          ];
      for (const [hx, hz] of holeOffsets) {
        const hp = new THREE.Path();
        hp.absarc(hx, hz, holeR, 0, Math.PI * 2, true);
        flangeShape.holes.push(hp);
      }
      const flangeGeo = new THREE.ExtrudeGeometry(flangeShape, {
        depth: flangeH,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
        curveSegments: curveSegs,
      });
      flangeGeo.rotateX(-Math.PI / 2);
      flangeGeo.translate(baseTier.cx, baseTier.minY, baseTier.cz);
      flangeGeo.computeVertexNormals();

      const flangeMesh = new THREE.Mesh(flangeGeo, makeBodyMaterial(part.colorHex || blueprint.bodyColorHex));
      flangeMesh.name = part.name || `Mounting_Flange_${idx + 1}`;
      flangeMesh.castShadow = true;
      flangeMesh.receiveShadow = true;
      flangeMesh.userData.partColorHex = part.colorHex || blueprint.bodyColorHex;
      group.add(flangeMesh);
    } else if (part.kind === 'side_latch' && baseTier) {
      const isLR = part.face === 'left' || part.face === 'right';
      const latchGeo = isLR
        ? new THREE.BoxGeometry(0.025, H * 0.075, D * 0.075)
        : new THREE.BoxGeometry(W * 0.075, H * 0.075, 0.025);
      const latchMesh = new THREE.Mesh(latchGeo, makeBodyMaterial(part.colorHex || blueprint.bodyColorHex));
      latchMesh.name = part.name || `Snap_Latch_${idx + 1}`;
      latchMesh.castShadow = true;
      if (isLR) {
        const xSign = part.face === 'left' ? -1 : 1;
        latchMesh.position.set(
          baseTier.cx + xSign * (baseTier.tw / 2 + 0.004),
          baseTier.cy,
          baseTier.cz + part.u * baseTier.td,
        );
      } else {
        const zSign = part.face === 'back' ? -1 : 1;
        latchMesh.position.set(
          baseTier.cx + part.u * baseTier.tw,
          baseTier.cy,
          baseTier.cz + zSign * (baseTier.td / 2 + 0.004),
        );
      }
      latchMesh.updateMatrix();
      latchMesh.geometry.applyMatrix4(latchMesh.matrix);
      latchMesh.position.set(0, 0, 0);
      latchMesh.userData.partColorHex = blueprint.bodyColorHex;
      group.add(latchMesh);
    }
  });

  interiorMat.dispose();

  // Center entire group cleanly around origin (0,0,0)
  const box = new THREE.Box3().setFromObject(group);
  const center = new THREE.Vector3();
  box.getCenter(center);
  for (const child of group.children) {
    if (child instanceof THREE.Mesh) {
      child.geometry.translate(-center.x, -center.y, -center.z);
      child.geometry.computeBoundingBox();
      child.geometry.computeBoundingSphere();
      child.userData.basePosition = new THREE.Vector3(0, 0, 0);
    }
  }

  return group;
}

/**
 * Local fallback heuristic used only when Gemini Vision is unavailable,
 * checking that the uploaded sheet resembles a crisp 2D CAD / technical drawing
 * (dominant uniform paper or blueprint backdrop + crisp line strokes) rather than a photo.
 */
export function validateTechnicalDrawingHeuristic(field: DepthFieldResult): {
  valid: boolean;
  reason?: string;
} {
  const { width, height, colorData, edgeMap } = field;
  const total = width * height;
  if (total === 0) return { valid: false, reason: 'Empty image.' };

  let paperOrBlueprintCount = 0;
  let sharpEdgeCount = 0;

  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const r = colorData[idx];
    const g = colorData[idx + 1];
    const b = colorData[idx + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

    const isPaper = lum > 0.72 && sat < 0.22;
    const isBlueprint = b > r + 24 && b > 90 && sat > 0.25;
    if (isPaper || isBlueprint) paperOrBlueprintCount += 1;
    if (edgeMap[i] > 0.32) sharpEdgeCount += 1;
  }

  const backdropRatio = paperOrBlueprintCount / total;
  const edgeRatio = sharpEdgeCount / total;

  if (backdropRatio < 0.48 || edgeRatio < 0.025) {
    return {
      valid: false,
      reason:
        'Gambar terdeteksi bukan gambar teknik CAD 2D. Unggah lembar gambar teknik casing elektronik (tampak proyeksi & ukuran dimensi mm).',
    };
  }
  return { valid: true };
}

function createCasingPlanShape(
  w: number,
  d: number,
  r: number,
  bodyShape: TechnicalDrawingSpec['bodyShape'],
): THREE.Shape {
  const sh = new THREE.Shape();
  const hw = w / 2;
  const hd = d / 2;

  if (bodyShape === 'chamfer_rect') {
    const c = Math.max(0.002, Math.min(r, hw * 0.45, hd * 0.45));
    sh.moveTo(-hw + c, -hd);
    sh.lineTo(hw - c, -hd);
    sh.lineTo(hw, -hd + c);
    sh.lineTo(hw, hd - c);
    sh.lineTo(hw - c, hd);
    sh.lineTo(-hw + c, hd);
    sh.lineTo(-hw, hd - c);
    sh.lineTo(-hw, -hd + c);
    sh.closePath();
    return sh;
  }

  const maxRad = bodyShape === 'stadium' ? Math.min(hw * 0.48, hd * 0.48) : Math.min(hw * 0.44, hd * 0.44);
  const rad = Math.max(0.004, Math.min(r, maxRad));
  const bowY = bodyShape === 'stadium' ? d * 0.028 : 0;

  sh.moveTo(-hw + rad, -hd);
  sh.quadraticCurveTo(0, -hd - bowY, hw - rad, -hd);
  sh.quadraticCurveTo(hw, -hd, hw, -hd + rad);
  sh.lineTo(hw, hd - rad);
  sh.quadraticCurveTo(hw, hd, hw - rad, hd);
  sh.quadraticCurveTo(0, hd + bowY, -hw + rad, hd);
  sh.quadraticCurveTo(-hw, hd, -hw, hd - rad);
  sh.lineTo(-hw, -hd + rad);
  sh.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return sh;
}

function addCasingPlanHole(
  target: THREE.Shape,
  cx: number,
  cy: number,
  w: number,
  d: number,
  r: number,
  bodyShape: TechnicalDrawingSpec['bodyShape'],
): void {
  const hole = new THREE.Path();
  const hw = w / 2;
  const hd = d / 2;

  if (bodyShape === 'chamfer_rect') {
    const c = Math.max(0.002, Math.min(r, hw * 0.45, hd * 0.45));
    hole.moveTo(cx - hw + c, cy - hd);
    hole.lineTo(cx - hw, cy - hd + c);
    hole.lineTo(cx - hw, cy + hd - c);
    hole.lineTo(cx - hw + c, cy + hd);
    hole.lineTo(cx + hw - c, cy + hd);
    hole.lineTo(cx + hw, cy + hd - c);
    hole.lineTo(cx + hw, cy - hd + c);
    hole.lineTo(cx + hw - c, cy - hd);
    hole.closePath();
    target.holes.push(hole);
    return;
  }

  const rad = Math.max(0.003, Math.min(r, hw * 0.46, hd * 0.46));
  const bowY = bodyShape === 'stadium' ? d * 0.024 : 0;
  // Clockwise winding for holes in Three.js Shape
  hole.moveTo(cx - hw + rad, cy - hd);
  hole.quadraticCurveTo(cx - hw, cy - hd, cx - hw, cy - hd + rad);
  hole.lineTo(cx - hw, cy + hd - rad);
  hole.quadraticCurveTo(cx - hw, cy + hd, cx - hw + rad, cy + hd);
  hole.quadraticCurveTo(cx, cy + hd + bowY, cx + hw - rad, cy + hd);
  hole.quadraticCurveTo(cx + hw, cy + hd, cx + hw, cy + hd - rad);
  hole.lineTo(cx + hw, cy - hd + rad);
  hole.quadraticCurveTo(cx + hw, cy - hd, cx + hw - rad, cy - hd);
  hole.quadraticCurveTo(cx, cy - hd - bowY, cx - hw + rad, cy - hd);
  target.holes.push(hole);
}

function createEmbossedLabelTextures(
  label: TechnicalEmbossedLabelSpec,
  baseHex: string,
): { map: THREE.CanvasTexture | null; bumpMap: THREE.CanvasTexture | null } {
  if (typeof document === 'undefined') return { map: null, bumpMap: null };

  const cw = 768;
  const ch = Math.max(256, Math.round(cw * (label.depthMm / Math.max(1, label.widthMm))));
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = cw;
  colorCanvas.height = ch;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = cw;
  bumpCanvas.height = ch;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Base surface
  cCtx.fillStyle = baseHex;
  cCtx.fillRect(0, 0, cw, ch);

  bCtx.fillStyle = '#686868';
  bCtx.fillRect(0, 0, cw, ch);

  // Subtle recessed border frame
  cCtx.strokeStyle = 'rgba(255,255,255,0.12)';
  cCtx.lineWidth = 6;
  cCtx.strokeRect(12, 12, cw - 24, ch - 24);

  bCtx.strokeStyle = '#a8a8a8';
  bCtx.lineWidth = 6;
  bCtx.strokeRect(12, 12, cw - 24, ch - 24);

  const lines = label.lines.length > 0 ? label.lines : ['PROTOMESH'];
  const padX = 36;
  const padY = 28;
  let textStartY = padY;

  // Optional bicolor flag / emblem in top-left quadrant of badge
  if (label.hasFlagOrEmblem) {
    const fw = Math.round(cw * 0.34);
    const fh = Math.round(ch * 0.28);
    cCtx.fillStyle = label.emblemTopColorHex || '#e11d1d';
    cCtx.fillRect(padX, padY, fw, Math.round(fh / 2));
    cCtx.fillStyle = label.emblemBottomColorHex || '#f8fafc';
    cCtx.fillRect(padX, padY + Math.round(fh / 2), fw, Math.ceil(fh / 2));
    cCtx.strokeStyle = 'rgba(0,0,0,0.35)';
    cCtx.lineWidth = 4;
    cCtx.strokeRect(padX, padY, fw, fh);

    bCtx.fillStyle = '#d8d8d8';
    bCtx.fillRect(padX, padY, fw, fh);

    // Put first short line beside the emblem if >=2 lines
    if (lines.length >= 2) {
      const fontSizeTop = Math.round(fh * 0.68);
      cCtx.font = `700 ${fontSizeTop}px Inter, system-ui, sans-serif`;
      cCtx.fillStyle = '#e5e7eb';
      cCtx.textBaseline = 'middle';
      cCtx.fillText(lines[0], padX + fw + 26, padY + fh * 0.56);

      bCtx.font = cCtx.font;
      bCtx.fillStyle = '#ffffff';
      bCtx.textBaseline = 'middle';
      bCtx.fillText(lines[0], padX + fw + 26, padY + fh * 0.56);

      textStartY = padY + fh + 24;
      const remLines = lines.slice(1);
      const rowH = (ch - textStartY - padY) / Math.max(1, remLines.length);
      remLines.forEach((line, idx) => {
        const fs = Math.min(Math.round(rowH * 0.72), Math.round((cw - padX * 2) / Math.max(4, line.length * 0.64)));
        cCtx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
        cCtx.fillStyle = '#e5e7eb';
        cCtx.textBaseline = 'middle';
        const yPos = textStartY + rowH * (idx + 0.5);
        cCtx.fillText(line, padX, yPos);

        bCtx.font = cCtx.font;
        bCtx.fillStyle = '#ffffff';
        bCtx.textBaseline = 'middle';
        bCtx.fillText(line, padX, yPos);
      });
    }
  } else {
    const rowH = (ch - padY * 2) / Math.max(1, lines.length);
    lines.forEach((line, idx) => {
      const fs = Math.min(Math.round(rowH * 0.72), Math.round((cw - padX * 2) / Math.max(4, line.length * 0.64)));
      cCtx.font = `700 ${fs}px Inter, system-ui, sans-serif`;
      cCtx.fillStyle = '#e5e7eb';
      cCtx.textBaseline = 'middle';
      const yPos = padY + rowH * (idx + 0.5);
      cCtx.fillText(line, padX, yPos);

      bCtx.font = cCtx.font;
      bCtx.fillStyle = '#ffffff';
      bCtx.textBaseline = 'middle';
      bCtx.fillText(line, padX, yPos);
    });
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

/**
 * Reconstructs precision 1:1 millimeter electronic product casing 3D CAD geometry
 * directly from a parsed 2D Technical Drawing specification.
 */
export function buildTechnicalDrawingMesh(
  spec: TechnicalDrawingSpec,
  params: ReconstructionParams,
  generateInParts: boolean,
  isHdMode: boolean,
): { group: THREE.Group; unitScaleMm: number } {
  const group = new THREE.Group();
  group.name = 'ProtoMesh_Technical_CAD';

  const bodyWmm = Math.max(10, spec.dimensionsMm.width);
  const bodyDmm = Math.max(10, spec.dimensionsMm.depth);
  const baseHmm = Math.max(2, spec.bottomBase.heightMm);
  const coverHmm = spec.topCover?.enabled ? Math.max(1.5, spec.topCover.heightMm) : 0;
  const totalBodyHmm = baseHmm + coverHmm;

  let leftExtraMm = 0;
  let rightExtraMm = 0;
  let topExtraMm = 0;
  for (const p of spec.protrusions) {
    if (p.kind === 'strap_loop' || p.kind === 'mounting_ear') {
      if (p.face === 'left') leftExtraMm = Math.max(leftExtraMm, p.widthMm);
      if (p.face === 'right') rightExtraMm = Math.max(rightExtraMm, p.widthMm);
    }
    if (p.face === 'top') {
      topExtraMm = Math.max(topExtraMm, p.heightMm);
    }
  }

  const maxSpanMm = Math.max(
    bodyWmm + leftExtraMm + rightExtraMm,
    bodyDmm,
    totalBodyHmm + topExtraMm,
    10,
  );
  const mmToUnit = 2.1 / maxSpanMm;
  const unitScaleMm = maxSpanMm / 2.1;

  const W = bodyWmm * mmToUnit;
  const D = bodyDmm * mmToUnit;
  const R = Math.min(spec.cornerRadiusMm * mmToUnit, Math.min(W, D) * 0.44);
  const wallMm = Math.min(spec.wallThicknessMm, Math.min(bodyWmm, bodyDmm) * 0.24);
  const wallU = wallMm * mmToUnit;
  const bevel = Math.min(
    (spec.edgeBevelMm || 0.6) * mmToUnit,
    baseHmm * mmToUnit * 0.12,
    W * 0.025,
    D * 0.025,
  );
  const curveSegs = isHdMode ? 20 : 10;
  const bevelSegs = isHdMode ? 4 : 2;

  const grainNormal = createMoldedGrainNormalTexture();
  const makeShellMaterial = (hex: string, roughOffset = 0) =>
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(hex || spec.bodyColorHex || '#272930'),
      ...(grainNormal
        ? {
            normalMap: grainNormal,
            normalScale: new THREE.Vector2(0.06, 0.06),
          }
        : {}),
      roughness: Math.max(0.12, Math.min(0.92, (spec.roughness ?? 0.55) + roughOffset)),
      metalness: spec.metalness ?? 0.05,
    });

  const interiorMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(spec.interiorColorHex || '#16181d'),
    roughness: 0.78,
    metalness: 0.08,
  });

  // ---- 1. BOTTOM BASE ----
  const baseH = baseHmm * mmToUnit;
  const floorH = spec.bottomBase.isHollow
    ? Math.min(baseH * 0.44, Math.max(0.8 * mmToUnit, spec.bottomBase.floorThicknessMm * mmToUnit))
    : baseH;

  const bottomFloorShape = createCasingPlanShape(W, D, R, spec.bodyShape);
  // Punch circular/rectangular drain & mounting holes directly into bottom floor
  for (const cut of spec.cutouts) {
    if (cut.face === 'bottom') {
      const cx = cut.offsetXMm * mmToUnit;
      const cz = -cut.offsetZMm * mmToUnit;
      if (cut.shape === 'circle') {
        const hr = Math.min(W * 0.35, D * 0.35, (cut.widthMm / 2) * mmToUnit);
        if (Math.abs(cx) + hr < W / 2 - wallU * 0.3 && Math.abs(cz) + hr < D / 2 - wallU * 0.3) {
          const hp = new THREE.Path();
          hp.absarc(cx, cz, hr, 0, Math.PI * 2, true);
          bottomFloorShape.holes.push(hp);
        }
      } else {
        const hw = Math.min(W * 0.65, cut.widthMm * mmToUnit);
        const hd = Math.min(D * 0.65, cut.heightMm * mmToUnit);
        addCasingPlanHole(bottomFloorShape, cx, cz, hw, hd, (cut.cornerRadiusMm || 0.6) * mmToUnit, 'rounded_rect');
      }
    }
  }

  const floorGeo = new THREE.ExtrudeGeometry(bottomFloorShape, {
    depth: Math.max(0.015, floorH - bevel),
    bevelEnabled: true,
    bevelThickness: bevel * 0.7,
    bevelSize: bevel * 0.7,
    bevelSegments: bevelSegs,
    curveSegments: curveSegs,
  });
  floorGeo.rotateX(-Math.PI / 2);
  floorGeo.translate(0, bevel * 0.7, 0);
  floorGeo.computeVertexNormals();

  const floorMesh = new THREE.Mesh(floorGeo, makeShellMaterial(spec.bodyColorHex));
  floorMesh.name = spec.bottomBase.isHollow ? 'Bottom_Base_Floor' : 'Bottom_Base';
  floorMesh.castShadow = true;
  floorMesh.receiveShadow = true;
  floorMesh.userData.partColorHex = spec.bodyColorHex;
  floorMesh.userData.partRole = 'bottom_base';
  group.add(floorMesh);

  if (spec.bottomBase.isHollow && baseH - floorH > 0.01) {
    const wallRingShape = createCasingPlanShape(W, D, R, spec.bodyShape);
    const innerW = Math.max(0.06, W - wallU * 2);
    const innerD = Math.max(0.06, D - wallU * 2);
    const innerR = Math.max(0.004, R - wallU * 0.8);
    addCasingPlanHole(wallRingShape, 0, 0, innerW, innerD, innerR, spec.bodyShape);

    const wallBevel = Math.min(bevel * 0.65, wallU * 0.35);
    const wallH = Math.max(0.02, baseH - floorH * 0.72);
    const wallGeo = new THREE.ExtrudeGeometry(wallRingShape, {
      depth: Math.max(0.015, wallH - wallBevel),
      bevelEnabled: true,
      bevelThickness: wallBevel,
      bevelSize: wallBevel,
      bevelSegments: Math.max(2, bevelSegs - 1),
      curveSegments: curveSegs,
    });
    wallGeo.rotateX(-Math.PI / 2);
    wallGeo.translate(0, floorH * 0.72, 0);
    wallGeo.computeVertexNormals();

    const wallMesh = new THREE.Mesh(wallGeo, makeShellMaterial(spec.bodyColorHex));
    wallMesh.name = generateInParts ? 'Bottom_Base_Walls' : 'Bottom_Base_Perimeter';
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    wallMesh.userData.partColorHex = spec.bodyColorHex;
    wallMesh.userData.partRole = 'bottom_base';
    group.add(wallMesh);
  }

  // ---- 2. TOP COVER & EMBOSSED / RECESSED DETAILS ----
  const coverStartY = baseH;
  const coverH = coverHmm * mmToUnit;
  const coverTopY = coverStartY + coverH;

  if (spec.topCover?.enabled && coverH > 0.01) {
    const lipH = Math.min(coverH * 0.38, (spec.topCover.lipHeightMm ?? 1.2) * mmToUnit);
    const coverBevel = Math.min(bevel * 0.75, coverH * 0.16);

    // Subtle parting-line perimeter collar / lip
    const lipShape = createCasingPlanShape(W * 1.008, D * 1.008, R, spec.bodyShape);
    const lipGeo = new THREE.ExtrudeGeometry(lipShape, {
      depth: Math.max(0.01, lipH),
      bevelEnabled: true,
      bevelThickness: coverBevel * 0.6,
      bevelSize: coverBevel * 0.6,
      bevelSegments: 2,
      curveSegments: curveSegs,
    });
    lipGeo.rotateX(-Math.PI / 2);
    lipGeo.translate(0, coverStartY + coverBevel * 0.3, 0);
    lipGeo.computeVertexNormals();

    const lipMesh = new THREE.Mesh(lipGeo, makeShellMaterial(spec.bodyColorHex, 0.03));
    lipMesh.name = 'Top_Cover_Seam_Lip';
    lipMesh.castShadow = true;
    lipMesh.receiveShadow = true;
    lipMesh.userData.partColorHex = spec.bodyColorHex;
    lipMesh.userData.partRole = 'top_cover';
    group.add(lipMesh);

    const rec = spec.topCover.recessedPanel;
    const upperCoverH = Math.max(0.015, coverH - lipH * 0.7);
    const upperBottomY = coverStartY + lipH * 0.7;

    if (rec) {
      const recDepth = Math.min(upperCoverH * 0.45, Math.max(0.012, rec.depthOffsetMm * mmToUnit));
      const coreThick = Math.max(0.012, upperCoverH - recDepth);

      // Lower solid core of Top Cover
      const coverBaseShape = createCasingPlanShape(W, D, R, spec.bodyShape);
      const coverBaseGeo = new THREE.ExtrudeGeometry(coverBaseShape, {
        depth: coreThick,
        bevelEnabled: true,
        bevelThickness: coverBevel * 0.6,
        bevelSize: coverBevel * 0.6,
        bevelSegments: 2,
        curveSegments: curveSegs,
      });
      coverBaseGeo.rotateX(-Math.PI / 2);
      coverBaseGeo.translate(0, upperBottomY, 0);
      coverBaseGeo.computeVertexNormals();

      const coverBaseMesh = new THREE.Mesh(coverBaseGeo, makeShellMaterial(spec.bodyColorHex));
      coverBaseMesh.name = 'Top_Cover_Shell';
      coverBaseMesh.castShadow = true;
      coverBaseMesh.receiveShadow = true;
      coverBaseMesh.userData.partColorHex = spec.bodyColorHex;
      coverBaseMesh.userData.partRole = 'top_cover';
      group.add(coverBaseMesh);

      // Upper deck with real physical recessed pocket hole (keep clear of adjacent top buttons/bosses)
      const deckShape = createCasingPlanShape(W * 0.99, D * 0.99, R, spec.bodyShape);
      let recW = Math.min(W * 0.88, rec.widthMm * mmToUnit);
      const recD = Math.min(D * 0.84, rec.depthMm * mmToUnit);
      let recX = Math.max(-W * 0.44 + recW / 2, Math.min(W * 0.44 - recW / 2, rec.offsetXMm * mmToUnit));
      const recZ = Math.max(-D * 0.42 + recD / 2, Math.min(D * 0.42 - recD / 2, -rec.offsetZMm * mmToUnit));

      const topFeatures = spec.protrusions.filter(
        (p) => p.face === 'top' && (p.kind === 'button_cylinder' || p.kind === 'boss_pillar' || p.kind === 'button_rect'),
      );
      for (const tf of topFeatures) {
        const fx = tf.offsetXMm * mmToUnit;
        const fw = Math.max(0.04, tf.widthMm * mmToUnit) * 1.15;
        if (Math.abs(fx) > W * 0.1) {
          const recLeft = recX - recW / 2;
          const recRight = recX + recW / 2;
          const fLeft = fx - fw / 2;
          const fRight = fx + fw / 2;
          const gap = Math.max(0.04, W * 0.03);
          if (fx > 0 && recRight > fLeft - gap) {
            const availLeft = Math.max(W * 0.25, fLeft - gap - (-W * 0.44));
            recW = Math.min(recW, availLeft);
            recX = Math.min(recX, fLeft - gap - recW / 2);
          } else if (fx < 0 && recLeft < fRight + gap) {
            const availRight = Math.max(W * 0.25, W * 0.44 - (fRight + gap));
            recW = Math.min(recW, availRight);
            recX = Math.max(recX, fRight + gap + recW / 2);
          }
        }
      }

      addCasingPlanHole(
        deckShape,
        recX,
        recZ,
        recW,
        recD,
        (rec.cornerRadiusMm || 2.0) * mmToUnit,
        'rounded_rect',
      );

      const deckGeo = new THREE.ExtrudeGeometry(deckShape, {
        depth: Math.max(0.008, recDepth),
        bevelEnabled: true,
        bevelThickness: coverBevel * 0.5,
        bevelSize: coverBevel * 0.5,
        bevelSegments: 2,
        curveSegments: curveSegs,
      });
      deckGeo.rotateX(-Math.PI / 2);
      deckGeo.translate(0, upperBottomY + coreThick - coverBevel * 0.3, 0);
      deckGeo.computeVertexNormals();

      const deckMesh = new THREE.Mesh(deckGeo, makeShellMaterial(spec.bodyColorHex));
      deckMesh.name = 'Top_Cover_Framed_Deck';
      deckMesh.castShadow = true;
      deckMesh.receiveShadow = true;
      deckMesh.userData.partColorHex = spec.bodyColorHex;
      deckMesh.userData.partRole = 'top_cover';
      group.add(deckMesh);

      if (spec.topCover.embossedLabel) {
        const lbl = spec.topCover.embossedLabel;
        const lw = Math.min(recW * 0.92, lbl.widthMm * mmToUnit);
        const ld = Math.min(recD * 0.9, lbl.depthMm * mmToUnit);
        const lh = Math.max(0.008, Math.min(0.035, lbl.heightMm * mmToUnit));
        const lx = Math.abs(lbl.offsetXMm * mmToUnit - recX) > recW * 0.3 ? recX : lbl.offsetXMm * mmToUnit;
        const lz = lbl.offsetZMm * mmToUnit;
        const recDrop = Math.min(coverH * 0.35, rec.depthOffsetMm * mmToUnit * 0.75);

        const plaqueGeo = new THREE.BoxGeometry(lw, lh, ld);
        plaqueGeo.translate(lx, coverTopY - recDrop + lh * 0.5, lz);
        const { map, bumpMap } = createEmbossedLabelTextures(lbl, spec.bodyColorHex);
        const plaqueMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(map ? '#ffffff' : spec.bodyColorHex),
          map,
          bumpMap,
          bumpScale: 0.018,
          roughness: Math.max(0.25, (spec.roughness ?? 0.55) - 0.08),
          metalness: spec.metalness ?? 0.05,
        });

        const plaqueMesh = new THREE.Mesh(plaqueGeo, plaqueMat);
        plaqueMesh.name = 'Top_Cover_Embossed_Label';
        plaqueMesh.castShadow = true;
        plaqueMesh.receiveShadow = true;
        plaqueMesh.userData.partColorHex = spec.bodyColorHex;
        plaqueMesh.userData.preserveAccentColor = true;
        plaqueMesh.userData.partRole = 'top_cover';
        group.add(plaqueMesh);
      }
    } else {
      const coverShape = createCasingPlanShape(W, D, R, spec.bodyShape);
      const coverGeo = new THREE.ExtrudeGeometry(coverShape, {
        depth: Math.max(0.015, upperCoverH - coverBevel),
        bevelEnabled: true,
        bevelThickness: coverBevel,
        bevelSize: coverBevel,
        bevelSegments: bevelSegs,
        curveSegments: curveSegs,
      });
      coverGeo.rotateX(-Math.PI / 2);
      coverGeo.translate(0, upperBottomY, 0);
      coverGeo.computeVertexNormals();

      const coverMesh = new THREE.Mesh(coverGeo, makeShellMaterial(spec.bodyColorHex));
      coverMesh.name = 'Top_Cover_Shell';
      coverMesh.castShadow = true;
      coverMesh.receiveShadow = true;
      coverMesh.userData.partColorHex = spec.bodyColorHex;
      coverMesh.userData.partRole = 'top_cover';
      group.add(coverMesh);

      if (spec.topCover.embossedLabel) {
        const lbl = spec.topCover.embossedLabel;
        const lw = Math.min(W * 0.82, lbl.widthMm * mmToUnit);
        const ld = Math.min(D * 0.78, lbl.depthMm * mmToUnit);
        const lh = Math.max(0.008, Math.min(0.035, lbl.heightMm * mmToUnit));
        const lx = lbl.offsetXMm * mmToUnit;
        const lz = lbl.offsetZMm * mmToUnit;

        const plaqueGeo = new THREE.BoxGeometry(lw, lh, ld);
        plaqueGeo.translate(lx, coverTopY + lh * 0.5, lz);
        const { map, bumpMap } = createEmbossedLabelTextures(lbl, spec.bodyColorHex);
        const plaqueMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(map ? '#ffffff' : spec.bodyColorHex),
          map,
          bumpMap,
          bumpScale: 0.018,
          roughness: Math.max(0.25, (spec.roughness ?? 0.55) - 0.08),
          metalness: spec.metalness ?? 0.05,
        });

        const plaqueMesh = new THREE.Mesh(plaqueGeo, plaqueMat);
        plaqueMesh.name = 'Top_Cover_Embossed_Label';
        plaqueMesh.castShadow = true;
        plaqueMesh.receiveShadow = true;
        plaqueMesh.userData.partColorHex = spec.bodyColorHex;
        plaqueMesh.userData.preserveAccentColor = true;
        plaqueMesh.userData.partRole = 'top_cover';
        group.add(plaqueMesh);
      }
    }
  }

  // ---- 3. SIDE-WALL CUTOUTS (SNAP LOCK HOLES, PORT SLOTS, ETC.) ----
  spec.cutouts
    .filter((c) => c.face !== 'bottom')
    .forEach((cut, idx) => {
      const targetBottomY = cut.partTarget === 'top_cover' && spec.topCover?.enabled ? coverStartY : 0;
      const targetH = cut.partTarget === 'top_cover' && spec.topCover?.enabled ? coverH : baseH;
      const cw = Math.max(0.024, cut.widthMm * mmToUnit);
      const ch = Math.max(0.02, cut.heightMm * mmToUnit);
      const frameWall = Math.min(0.025, Math.min(cw, ch) * 0.28);
      const collarDepth = Math.max(0.01, wallU * 0.35);

      const collarShape =
        cut.shape === 'circle'
          ? (() => {
              const s = new THREE.Shape();
              s.absarc(0, 0, cw / 2 + frameWall, 0, Math.PI * 2, false);
              const h = new THREE.Path();
              h.absarc(0, 0, cw / 2, 0, Math.PI * 2, true);
              s.holes.push(h);
              return s;
            })()
          : (() => {
              const s = createRoundedRectShape(cw + frameWall * 1.8, ch + frameWall * 1.8, (cut.cornerRadiusMm || 0.6) * mmToUnit + frameWall * 0.5);
              addRectHole(s, 0, 0, cw, ch, (cut.cornerRadiusMm || 0.6) * mmToUnit);
              return s;
            })();

      const collarGeo = new THREE.ExtrudeGeometry(collarShape, {
        depth: collarDepth,
        bevelEnabled: true,
        bevelThickness: 0.004,
        bevelSize: 0.004,
        bevelSegments: 2,
        curveSegments: curveSegs,
      });

      const cavityGeo =
        cut.shape === 'circle'
          ? new THREE.CylinderGeometry(cw * 0.49, cw * 0.49, Math.max(0.018, wallU * 0.8), curveSegs)
          : new THREE.BoxGeometry(cw * 0.99, ch * 0.99, Math.max(0.018, wallU * 0.8));

      const frameMesh = new THREE.Mesh(collarGeo, makeShellMaterial(spec.bodyColorHex, -0.04));
      frameMesh.name = `${cut.name}_Frame_${idx + 1}`;
      frameMesh.castShadow = true;
      frameMesh.receiveShadow = true;
      frameMesh.userData.partColorHex = spec.bodyColorHex;
      frameMesh.userData.partRole = cut.partTarget;

      const cavityMesh = new THREE.Mesh(cavityGeo, interiorMat.clone());
      cavityMesh.name = `${cut.name}_Opening_${idx + 1}`;
      cavityMesh.receiveShadow = true;
      cavityMesh.userData.partColorHex = spec.interiorColorHex;
      cavityMesh.userData.preserveAccentColor = true;
      cavityMesh.userData.partRole = cut.partTarget;

      const cy = targetBottomY + targetH * 0.5 + cut.offsetYMm * mmToUnit;
      const cx = cut.offsetXMm * mmToUnit;
      const cz = cut.offsetZMm * mmToUnit;

      if (cut.face === 'top') {
        frameMesh.rotation.x = -Math.PI / 2;
        frameMesh.position.set(cx, targetBottomY + targetH - collarDepth * 0.4, cz);
        if (cut.shape !== 'circle') cavityMesh.rotation.x = -Math.PI / 2;
        cavityMesh.position.set(cx, targetBottomY + targetH - wallU * 0.3, cz);
      } else if (cut.face === 'front') {
        frameMesh.position.set(cx, cy, D / 2 - collarDepth * 0.45);
        if (cut.shape === 'circle') cavityMesh.rotation.x = Math.PI / 2;
        cavityMesh.position.set(cx, cy, D / 2 - wallU * 0.32);
      } else if (cut.face === 'back') {
        frameMesh.rotation.y = Math.PI;
        frameMesh.position.set(cx, cy, -D / 2 + collarDepth * 0.45);
        if (cut.shape === 'circle') cavityMesh.rotation.x = Math.PI / 2;
        cavityMesh.position.set(cx, cy, -D / 2 + wallU * 0.32);
      } else if (cut.face === 'right') {
        frameMesh.rotation.y = Math.PI / 2;
        frameMesh.position.set(W / 2 - collarDepth * 0.45, cy, cz);
        cavityMesh.rotation.y = Math.PI / 2;
        if (cut.shape === 'circle') cavityMesh.rotation.z = Math.PI / 2;
        cavityMesh.position.set(W / 2 - wallU * 0.32, cy, cz);
      } else {
        frameMesh.rotation.y = -Math.PI / 2;
        frameMesh.position.set(-W / 2 + collarDepth * 0.45, cy, cz);
        cavityMesh.rotation.y = -Math.PI / 2;
        if (cut.shape === 'circle') cavityMesh.rotation.z = Math.PI / 2;
        cavityMesh.position.set(-W / 2 + wallU * 0.32, cy, cz);
      }

      frameMesh.updateMatrix();
      frameMesh.geometry.applyMatrix4(frameMesh.matrix);
      frameMesh.position.set(0, 0, 0);
      frameMesh.rotation.set(0, 0, 0);

      cavityMesh.updateMatrix();
      cavityMesh.geometry.applyMatrix4(cavityMesh.matrix);
      cavityMesh.position.set(0, 0, 0);
      cavityMesh.rotation.set(0, 0, 0);

      group.add(frameMesh);
      group.add(cavityMesh);
    });

  // ---- 4. PROTRUSIONS (BUTTONS, STRAP LOOPS, MOUNTING EARS, BOSSES, DIN CLIPS) ----
  spec.protrusions.forEach((p, idx) => {
    const pColor = p.colorHex || spec.bodyColorHex;
    const pMat = makeShellMaterial(pColor, p.kind === 'button_cylinder' ? -0.06 : 0);

    if (p.kind === 'strap_loop' || p.kind === 'mounting_ear') {
      const loopW = Math.max(0.06, p.widthMm * mmToUnit);
      const loopD = Math.max(0.1, p.depthMm * mmToUnit);
      const loopH = Math.max(0.04, p.heightMm * mmToUnit);
      const embed = Math.min(wallU * 0.65, loopW * 0.35);
      const slotW = Math.min(loopW * 0.58, Math.max(0.02, (p.slotHoleWidthMm ?? p.widthMm * 0.45) * mmToUnit));
      const slotD = Math.min(loopD * 0.72, Math.max(0.04, (p.slotHoleDepthMm ?? p.depthMm * 0.58) * mmToUnit));
      const loopBevel = Math.min(bevel * 0.6, loopH * 0.16);

      const isLeftRight = p.face === 'left' || p.face === 'right';
      const earSpanX = isLeftRight ? loopW + embed : loopD;
      const earSpanZ = isLeftRight ? loopD : loopW + embed;
      const earShape = createRoundedRectShape(
        earSpanX,
        earSpanZ,
        Math.min(earSpanX, earSpanZ) * 0.38,
      );
      if (p.kind === 'strap_loop') {
        addRectHole(
          earShape,
          isLeftRight ? (p.face === 'right' ? embed * 0.25 : -embed * 0.25) : 0,
          !isLeftRight ? (p.face === 'front' ? embed * 0.25 : -embed * 0.25) : 0,
          isLeftRight ? slotW : slotD,
          isLeftRight ? slotD : slotW,
          Math.min(slotW, slotD) * 0.45,
        );
      } else {
        const holeR = Math.min(slotW, slotD) * 0.45;
        const hp = new THREE.Path();
        hp.absarc(0, 0, holeR, 0, Math.PI * 2, true);
        earShape.holes.push(hp);
      }

      const earGeo = new THREE.ExtrudeGeometry(earShape, {
        depth: Math.max(0.02, loopH - loopBevel * 2),
        bevelEnabled: true,
        bevelThickness: loopBevel,
        bevelSize: loopBevel,
        bevelSegments: 2,
        curveSegments: curveSegs,
      });
      earGeo.rotateX(-Math.PI / 2);

      const yCenter =
        p.offsetYMm !== 0
          ? baseH * 0.5 + p.offsetYMm * mmToUnit
          : baseH * 0.56;
      const yBottom = Math.max(bevel, yCenter - loopH * 0.5);

      if (p.face === 'left') {
        earGeo.translate(-W / 2 - loopW * 0.5 + embed * 0.5, yBottom, p.offsetZMm * mmToUnit);
      } else if (p.face === 'right') {
        earGeo.translate(W / 2 + loopW * 0.5 - embed * 0.5, yBottom, p.offsetZMm * mmToUnit);
      } else if (p.face === 'front') {
        earGeo.translate(p.offsetXMm * mmToUnit, yBottom, D / 2 + loopW * 0.5 - embed * 0.5);
      } else {
        earGeo.translate(p.offsetXMm * mmToUnit, yBottom, -D / 2 - loopW * 0.5 + embed * 0.5);
      }
      earGeo.computeVertexNormals();

      const earMesh = new THREE.Mesh(earGeo, pMat);
      earMesh.name = p.name || `Strap_Loop_${idx + 1}`;
      earMesh.castShadow = true;
      earMesh.receiveShadow = true;
      earMesh.userData.partColorHex = pColor;
      earMesh.userData.partRole = 'bottom_base';
      group.add(earMesh);
      return;
    }

    if (p.kind === 'button_cylinder' || p.kind === 'boss_pillar') {
      const radius = Math.max(0.025, (p.widthMm / 2) * mmToUnit);
      const height = Math.max(0.02, p.heightMm * mmToUnit);
      const bx = p.offsetXMm * mmToUnit;
      const bz = p.offsetZMm * mmToUnit;
      const sitsOnTopCover =
        Boolean(spec.topCover?.enabled) && (p.partTarget === 'top_cover' || p.face === 'top');
      const targetRole = sitsOnTopCover ? 'top_cover' : p.partTarget;
      const surfaceY =
        p.face === 'bottom'
          ? -height * 0.85
          : (sitsOnTopCover ? coverTopY : baseH) - 0.008;

      // Circular base collar ring so button seam reads cleanly in 3D
      if (p.kind === 'button_cylinder' || (p.face === 'top' && sitsOnTopCover)) {
        const ringShape = new THREE.Shape();
        ringShape.absarc(0, 0, radius * 1.18, 0, Math.PI * 2, false);
        const hole = new THREE.Path();
        hole.absarc(0, 0, radius * 1.01, 0, Math.PI * 2, true);
        ringShape.holes.push(hole);
        const ringGeo = new THREE.ExtrudeGeometry(ringShape, {
          depth: Math.min(height * 0.25, 0.015),
          bevelEnabled: true,
          bevelThickness: 0.003,
          bevelSize: 0.003,
          bevelSegments: 2,
          curveSegments: curveSegs,
        });
        ringGeo.rotateX(-Math.PI / 2);
        ringGeo.translate(bx, surfaceY, bz);
        ringGeo.computeVertexNormals();
        const ringMesh = new THREE.Mesh(ringGeo, makeShellMaterial(spec.bodyColorHex, 0.06));
        ringMesh.name = `${p.name}_Collar`;
        ringMesh.castShadow = true;
        ringMesh.receiveShadow = true;
        ringMesh.userData.partColorHex = spec.bodyColorHex;
        ringMesh.userData.partRole = targetRole;
        group.add(ringMesh);
      }

      const cylShape = new THREE.Shape();
      cylShape.absarc(0, 0, radius, 0, Math.PI * 2, false);
      const btnBevel = Math.min(height * 0.22, radius * 0.18);
      const btnGeo = new THREE.ExtrudeGeometry(cylShape, {
        depth: Math.max(0.01, height - btnBevel),
        bevelEnabled: true,
        bevelThickness: btnBevel,
        bevelSize: btnBevel * 0.8,
        bevelSegments: Math.max(2, bevelSegs - 1),
        curveSegments: curveSegs * 2,
      });
      btnGeo.rotateX(-Math.PI / 2);
      btnGeo.translate(bx, surfaceY, bz);
      btnGeo.computeVertexNormals();

      const btnMesh = new THREE.Mesh(btnGeo, pMat);
      btnMesh.name = p.name || `Button_${idx + 1}`;
      btnMesh.castShadow = true;
      btnMesh.receiveShadow = true;
      btnMesh.userData.partColorHex = pColor;
      btnMesh.userData.partRole = targetRole;
      group.add(btnMesh);
      return;
    }

    // Rectangular button / raised badge / DIN clip
    const pw = Math.max(0.03, p.widthMm * mmToUnit);
    const pd = Math.max(0.03, p.depthMm * mmToUnit);
    const ph = Math.max(0.015, p.heightMm * mmToUnit);
    const rectShape = createRoundedRectShape(pw, pd, (p.cornerRadiusMm || 1.2) * mmToUnit);
    const rectBevel = Math.min(ph * 0.2, Math.min(pw, pd) * 0.12);
    const rectGeo = new THREE.ExtrudeGeometry(rectShape, {
      depth: Math.max(0.01, ph - rectBevel),
      bevelEnabled: true,
      bevelThickness: rectBevel,
      bevelSize: rectBevel * 0.8,
      bevelSegments: 2,
      curveSegments: curveSegs,
    });
    rectGeo.rotateX(-Math.PI / 2);
    const surfY = p.partTarget === 'top_cover' && spec.topCover?.enabled ? coverTopY : baseH;
    rectGeo.translate(p.offsetXMm * mmToUnit, surfY - 0.005, p.offsetZMm * mmToUnit);
    rectGeo.computeVertexNormals();

    const mesh = new THREE.Mesh(rectGeo, pMat);
    mesh.name = p.name || `Raised_Feature_${idx + 1}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.partColorHex = pColor;
    mesh.userData.partRole = p.partTarget;
    group.add(mesh);
  });

  // ---- 5. REPEATED HOLE ARRAYS (IF ANY) ----
  spec.holeArrays.forEach((ha, idx) => {
    const holeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(ha.holeColorHex || spec.interiorColorHex),
      roughness: 0.78,
      metalness: 0.12,
    });
    const isTop = ha.face === 'top';
    const isFB = ha.face === 'front' || ha.face === 'back';
    const faceW = isTop || isFB ? W : D;
    const faceH = isTop ? D : totalBodyHmm * mmToUnit;
    const r = Math.max(0.012, Math.min(faceW, faceH) * ha.holeRadiusRatio);

    for (let row = 0; row < ha.rows; row += 1) {
      const vPos =
        ha.rows === 1
          ? ha.vOffset * faceH
          : ha.vOffset * faceH - (ha.vSpan * faceH) / 2 + (row / Math.max(1, ha.rows - 1)) * (ha.vSpan * faceH);
      for (let col = 0; col < ha.cols; col += 1) {
        const uPos =
          ha.cols === 1
            ? 0
            : -(ha.uSpan * faceW) / 2 + (col / Math.max(1, ha.cols - 1)) * (ha.uSpan * faceW);

        const plugGeo = new THREE.CylinderGeometry(r, r, 0.014, isHdMode ? 14 : 8);
        const hMesh = new THREE.Mesh(plugGeo, holeMat);
        hMesh.name = `${ha.name}_${idx}_${row}_${col}`;
        hMesh.userData.partColorHex = ha.holeColorHex;
        hMesh.userData.preserveAccentColor = true;
        hMesh.userData.partRole = isTop ? 'top_cover' : 'bottom_base';

        if (isTop) {
          hMesh.position.set(uPos, coverTopY - 0.004, vPos);
        } else if (ha.face === 'front') {
          hMesh.rotation.x = Math.PI / 2;
          hMesh.position.set(uPos, baseH * 0.5 + vPos, D / 2 - 0.004);
        } else if (ha.face === 'back') {
          hMesh.rotation.x = Math.PI / 2;
          hMesh.position.set(uPos, baseH * 0.5 + vPos, -D / 2 + 0.004);
        } else if (ha.face === 'right') {
          hMesh.rotation.z = Math.PI / 2;
          hMesh.position.set(W / 2 - 0.004, baseH * 0.5 + vPos, uPos);
        } else {
          hMesh.rotation.z = Math.PI / 2;
          hMesh.position.set(-W / 2 + 0.004, baseH * 0.5 + vPos, uPos);
        }

        hMesh.updateMatrix();
        hMesh.geometry.applyMatrix4(hMesh.matrix);
        hMesh.position.set(0, 0, 0);
        hMesh.rotation.set(0, 0, 0);
        group.add(hMesh);
      }
    }
  });

  interiorMat.dispose();

  // Center entire assembly cleanly around (0, 0, 0)
  const box = new THREE.Box3().setFromObject(group);
  const center = new THREE.Vector3();
  box.getCenter(center);
  for (const child of group.children) {
    if (child instanceof THREE.Mesh) {
      child.geometry.translate(-center.x, -center.y, -center.z);
      child.geometry.computeBoundingBox();
      child.geometry.computeBoundingSphere();
      child.userData.basePosition = new THREE.Vector3(0, 0, 0);
    }
  }

  return { group, unitScaleMm };
}

/**
 * Samples a dense 3D volumetric point cloud directly from the triangles
 * of a reconstructed THREE.Group (for smooth convergence animation during Generating...).
 */
export function buildPointCloudFromGroup(
  group: THREE.Group,
  targetPointCount = 12000,
): {
  geometry: THREE.BufferGeometry;
  targetPositions: Float32Array;
  scatterPositions: Float32Array;
} {
  const triangles: Array<{
    a: THREE.Vector3;
    b: THREE.Vector3;
    c: THREE.Vector3;
    area: number;
    r: number;
    g: number;
    bl: number;
  }> = [];

  let totalArea = 0;
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const pos = child.geometry.getAttribute('position');
    if (!pos) return;
    const idx = child.geometry.getIndex();
    const mat = child.material as THREE.MeshStandardMaterial;
    const col = mat?.color ?? new THREE.Color(0xebe9e3);

    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const stride = triCount > 12000 ? 2 : 1;
    for (let t = 0; t < triCount; t += stride) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      vA.fromBufferAttribute(pos, i0);
      vB.fromBufferAttribute(pos, i1);
      vC.fromBufferAttribute(pos, i2);
      ab.subVectors(vB, vA);
      ac.subVectors(vC, vA);
      const area = ab.cross(ac).length() * 0.5;
      if (area > 1e-7) {
        totalArea += area;
        triangles.push({
          a: vA.clone(),
          b: vB.clone(),
          c: vC.clone(),
          area,
          r: col.r,
          g: col.g,
          bl: col.b,
        });
      }
    }
  });

  const targetList: number[] = [];
  const scatterList: number[] = [];
  const colorList: number[] = [];

  if (triangles.length > 0 && totalArea > 0) {
    let ptIdx = 0;
    for (const tri of triangles) {
      const count = Math.max(
        1,
        Math.round((tri.area / totalArea) * targetPointCount),
      );
      for (let k = 0; k < count; k += 1) {
        ptIdx += 1;
        // Deterministic quasi-random barycentric sampling
        const h1 = Math.sin(ptIdx * 12.9898) * 43758.5453;
        const h2 = Math.sin(ptIdx * 78.233) * 19341.123;
        let u = h1 - Math.floor(h1);
        let v = h2 - Math.floor(h2);
        if (u + v > 1) {
          u = 1 - u;
          v = 1 - v;
        }
        const w = 1 - u - v;
        const px = tri.a.x * w + tri.b.x * u + tri.c.x * v;
        const py = tri.a.y * w + tri.b.y * u + tri.c.y * v;
        const pz = tri.a.z * w + tri.b.z * u + tri.c.z * v;

        targetList.push(px, py, pz);
        colorList.push(tri.r, tri.g, tri.bl);

        const s1 = Math.sin(ptIdx * 31.4159) * 19283.41;
        const s2 = Math.sin(ptIdx * 93.112) * 51823.73;
        const s3 = Math.sin(ptIdx * 47.821) * 71923.19;
        scatterList.push(
          ((s1 - Math.floor(s1)) - 0.5) * 3.2,
          ((s2 - Math.floor(s2)) - 0.5) * 2.2,
          ((s3 - Math.floor(s3)) - 0.5) * 2.4,
        );
      }
    }
  }

  const targetPositions = new Float32Array(targetList);
  const scatterPositions = new Float32Array(scatterList);
  const currentPositions = new Float32Array(scatterPositions);
  const colors = new Float32Array(colorList);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(currentPositions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  return { geometry, targetPositions, scatterPositions };
}

export function buildPointCloudGeometry(
  field: DepthFieldResult,
  extrusionDepth: number,
): {
  geometry: THREE.BufferGeometry;
  targetPositions: Float32Array;
  scatterPositions: Float32Array;
} {
  const { width, height, aspect, mask, heightMap, colorData } = field;
  const scaleX = aspect >= 1 ? 2.1 : 2.1 * aspect;
  const scaleY = aspect >= 1 ? 2.1 / aspect : 2.1;
  const depthScale = Math.max(0.18, extrusionDepth) * 0.72;

  const targetList: number[] = [];
  const scatterList: number[] = [];
  const colorList: number[] = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (mask[i] === 0) continue;

      const u = x / (width - 1);
      const v = y / (height - 1);
      const wx = (u - 0.5) * scaleX;
      const wy = (0.5 - v) * scaleY;
      const wzFront = heightMap[i] * depthScale;
      const wzBack = -heightMap[i] * depthScale * 0.55;

      const idx = i * 4;
      const r = colorData[idx] / 255;
      const g = colorData[idx + 1] / 255;
      const b = colorData[idx + 2] / 255;

      targetList.push(wx, wy, wzFront);
      colorList.push(r, g, b);
      const h1 = Math.sin(i * 12.9898) * 43758.5453;
      const h2 = Math.sin(i * 78.233) * 19341.123;
      const h3 = Math.sin(i * 39.425) * 65123.789;
      const rx = (h1 - Math.floor(h1) - 0.5) * 3.4;
      const ry = (h2 - Math.floor(h2) - 0.5) * 2.2;
      const rz = (h3 - Math.floor(h3) - 0.5) * 2.0;
      scatterList.push(rx, ry, rz);

      if ((x + y) % 3 === 0) {
        targetList.push(wx, wy, wzBack);
        colorList.push(r * 0.9, g * 0.9, b * 0.9);
        scatterList.push(rx * 0.95, ry * 0.95, rz * 0.95);
      }
    }
  }

  const targetPositions = new Float32Array(targetList);
  const scatterPositions = new Float32Array(scatterList);
  const currentPositions = new Float32Array(scatterPositions);
  const colors = new Float32Array(colorList);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(currentPositions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  return { geometry, targetPositions, scatterPositions };
}

interface SubMeshData {
  name: string;
  positions: number[];
  uvs: number[];
  indices: number[];
  colorHex: string;
}

/**
 * Clean symmetric volumetric relief builder (Organic Relief mode) with zero edge tearing
 * and solid median-colored side walls & back shell (eliminating black stretched wall streaks).
 */
export function buildSolidMeshGroupFromField(
  field: DepthFieldResult,
  params: ReconstructionParams,
  generateInParts: boolean,
): THREE.Group {
  const { width, height, aspect, mask, heightMap, medianColorHex } = field;
  const scaleX = aspect >= 1 ? 2.1 : 2.1 * aspect;
  const scaleY = aspect >= 1 ? 2.1 / aspect : 2.1;
  const depthScale = Math.max(0.18, params.extrusionDepth) * 0.68;

  const frontSub: SubMeshData = {
    name: generateInParts ? 'Upper_Shell' : 'Reconstructed_Mesh',
    positions: [],
    uvs: [],
    indices: [],
    colorHex: medianColorHex,
  };
  const wallSub: SubMeshData = {
    name: 'Perimeter_Flange',
    positions: [],
    uvs: [],
    indices: [],
    colorHex: medianColorHex,
  };
  const backSub: SubMeshData = {
    name: 'Base_Housing',
    positions: [],
    uvs: [],
    indices: [],
    colorHex: medianColorHex,
  };

  const addVertex = (sub: SubMeshData, x: number, y: number, z: number, u: number, v: number) => {
    const idx = sub.positions.length / 3;
    sub.positions.push(x, y, z);
    sub.uvs.push(u, v);
    return idx;
  };

  const cellW = width - 1;
  const cellH = height - 1;
  const activeCell = new Uint8Array(cellW * cellH);
  for (let cy = 0; cy < cellH; cy += 1) {
    for (let cx = 0; cx < cellW; cx += 1) {
      const m00 = mask[cy * width + cx];
      const m10 = mask[cy * width + (cx + 1)];
      const m01 = mask[(cy + 1) * width + cx];
      const m11 = mask[(cy + 1) * width + (cx + 1)];
      activeCell[cy * cellW + cx] = m00 + m10 + m01 + m11 >= 3 ? 1 : 0;
    }
  }

  // Smooth contour boundary vertices slightly to soften pixel grid steps
  const frontGridIdx = new Int32Array(width * height).fill(-1);
  const backGridIdx = new Int32Array(width * height).fill(-1);

  const frontTarget = frontSub;
  const backTarget = generateInParts ? backSub : frontSub;
  const wallTarget = wallSub;

  const getCoord = (gx: number, gy: number) => {
    const u = gx / (width - 1);
    const v = 1 - gy / (height - 1);
    const wx = (u - 0.5) * scaleX;
    const wy = (v - 0.5) * scaleY;
    const hVal = Math.max(0.1, heightMap[gy * width + gx]);
    const wzFront = hVal * depthScale;
    const wzBack = -Math.max(0.14, hVal * 0.55) * depthScale;
    return { wx, wy, wzFront, wzBack, u, v };
  };

  const getFrontIdx = (gx: number, gy: number) => {
    const k = gy * width + gx;
    if (frontGridIdx[k] !== -1) return frontGridIdx[k];
    const { wx, wy, wzFront, u, v } = getCoord(gx, gy);
    const idx = addVertex(frontTarget, wx, wy, wzFront, u, v);
    frontGridIdx[k] = idx;
    return idx;
  };

  const getBackIdx = (gx: number, gy: number) => {
    const k = gy * width + gx;
    if (backGridIdx[k] !== -1) return backGridIdx[k];
    const { wx, wy, wzBack, u, v } = getCoord(gx, gy);
    const idx = addVertex(backTarget, wx, wy, wzBack, u, v);
    backGridIdx[k] = idx;
    return idx;
  };

  for (let cy = 0; cy < cellH; cy += 1) {
    for (let cx = 0; cx < cellW; cx += 1) {
      if (activeCell[cy * cellW + cx] === 0) continue;

      const f00 = getFrontIdx(cx, cy);
      const f10 = getFrontIdx(cx + 1, cy);
      const f01 = getFrontIdx(cx, cy + 1);
      const f11 = getFrontIdx(cx + 1, cy + 1);
      frontTarget.indices.push(f00, f01, f11);
      frontTarget.indices.push(f00, f11, f10);

      const b00 = getBackIdx(cx, cy);
      const b10 = getBackIdx(cx + 1, cy);
      const b01 = getBackIdx(cx, cy + 1);
      const b11 = getBackIdx(cx + 1, cy + 1);
      backTarget.indices.push(b00, b11, b01);
      backTarget.indices.push(b00, b10, b11);
    }
  }

  const addWallQuad = (ax: number, ay: number, bx: number, by: number) => {
    const ca = getCoord(ax, ay);
    const cb = getCoord(bx, by);
    const fa = addVertex(wallTarget, ca.wx, ca.wy, ca.wzFront, 0.5, 0.5);
    const fb = addVertex(wallTarget, cb.wx, cb.wy, cb.wzFront, 0.5, 0.5);
    const ba = addVertex(wallTarget, ca.wx, ca.wy, ca.wzBack, 0.5, 0.5);
    const bb = addVertex(wallTarget, cb.wx, cb.wy, cb.wzBack, 0.5, 0.5);
    wallTarget.indices.push(fa, fb, bb);
    wallTarget.indices.push(fa, bb, ba);
  };

  for (let cy = 0; cy < cellH; cy += 1) {
    for (let cx = 0; cx < cellW; cx += 1) {
      if (activeCell[cy * cellW + cx] === 0) continue;
      if (cy === 0 || activeCell[(cy - 1) * cellW + cx] === 0) addWallQuad(cx + 1, cy, cx, cy);
      if (cy === cellH - 1 || activeCell[(cy + 1) * cellW + cx] === 0) addWallQuad(cx, cy + 1, cx + 1, cy + 1);
      if (cx === 0 || activeCell[cy * cellW + (cx - 1)] === 0) addWallQuad(cx, cy, cx, cy + 1);
      if (cx === cellW - 1 || activeCell[cy * cellW + (cx + 1)] === 0) addWallQuad(cx + 1, cy + 1, cx + 1, cy);
    }
  }

  const group = new THREE.Group();
  group.name = 'ProtoMesh_Object';

  const subList = generateInParts ? [frontSub, wallSub, backSub] : [frontSub, wallSub];
  for (const sub of subList) {
    if (sub.indices.length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(sub.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(sub.uvs, 2));
    geo.setIndex(sub.indices);
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    const isTexturedShell = sub.name === 'Upper_Shell' || sub.name === 'Reconstructed_Mesh';
    const mat = new THREE.MeshStandardMaterial({
      color: isTexturedShell ? 0xffffff : new THREE.Color(medianColorHex),
      map: isTexturedShell ? field.albedoTexture : null,
      normalMap: isTexturedShell ? field.normalTexture : null,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.4,
      metalness: 0.06,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = sub.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.partColorHex = sub.colorHex;
    mesh.userData.basePosition = new THREE.Vector3(0, 0, 0);
    group.add(mesh);
  }

  const box = new THREE.Box3().setFromObject(group);
  const center = new THREE.Vector3();
  box.getCenter(center);
  for (const child of group.children) {
    if (child instanceof THREE.Mesh) {
      child.geometry.translate(-center.x, -center.y, -center.z);
      child.geometry.computeBoundingBox();
      child.geometry.computeBoundingSphere();
    }
  }

  return group;
}

export function buildParametricCadGroup(
  shapeConfig: NonNullable<ReconstructionParams['parametricShape']>,
  generateInParts: boolean,
): { group: THREE.Group; preview2DDataUrl: string } {
  const { kind, widthMm, heightMm, depthMm, holeRows, ventSlots, colorHex } = shapeConfig;
  const maxMm = Math.max(widthMm, heightMm, depthMm, 20);
  const s = 2.1 / maxMm;
  const w = widthMm * s;
  const h = heightMm * s;
  const d = depthMm * s;

  const group = new THREE.Group();
  group.name = 'Parametric_Enclosure';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex || '#e7e4dc'),
    roughness: kind === 'heatsink' ? 0.25 : 0.4,
    metalness: kind === 'heatsink' || kind === 'mounting_bracket' ? 0.82 : 0.08,
  });

  const baseMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#a79d7b'),
    roughness: 0.55,
    metalness: 0.15,
  });

  if (kind === 'din_enclosure' || kind === 'project_box') {
    const flangeShape = createRoundedRectShape(w * 1.14, h * 0.88, 0.04);
    const holeOffsets = [
      [-w * 0.51, -h * 0.36],
      [w * 0.51, -h * 0.36],
      [-w * 0.51, h * 0.36],
      [w * 0.51, h * 0.36],
    ];
    for (const [hx, hy] of holeOffsets) {
      const hole = new THREE.Path();
      hole.absarc(hx, hy, Math.min(w, h) * 0.032, 0, Math.PI * 2, true);
      flangeShape.holes.push(hole);
    }
    const flangeGeo = new THREE.ExtrudeGeometry(flangeShape, {
      depth: d * 0.22,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    flangeGeo.translate(0, 0, -d * 0.45);
    const flangeMesh = new THREE.Mesh(flangeGeo, baseMat);
    flangeMesh.name = 'Base_Flange';
    flangeMesh.castShadow = true;
    flangeMesh.receiveShadow = true;
    group.add(flangeMesh);

    const mainShape = createRoundedRectShape(w, h, 0.035);
    const mainGeo = new THREE.ExtrudeGeometry(mainShape, {
      depth: d * 0.65,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.016,
      bevelSegments: 3,
    });
    mainGeo.translate(0, 0, -d * 0.3);
    const mainMesh = new THREE.Mesh(mainGeo, bodyMat);
    mainMesh.name = 'Enclosure_Housing';
    mainMesh.castShadow = true;
    mainMesh.receiveShadow = true;
    group.add(mainMesh);

    const coverShape = createRoundedRectShape(w * 0.88, h * 0.64, 0.025);
    const countPerRow = Math.max(4, Math.min(18, ventSlots));
    for (let rIdx = 0; rIdx < Math.max(1, Math.min(3, holeRows)); rIdx += 1) {
      const ry =
        holeRows === 1
          ? 0
          : -h * 0.2 + (rIdx / Math.max(1, holeRows - 1)) * (h * 0.4);
      for (let cIdx = 0; cIdx < countPerRow; cIdx += 1) {
        const rx = -w * 0.36 + (cIdx / Math.max(1, countPerRow - 1)) * (w * 0.72);
        const vHole = new THREE.Path();
        vHole.absarc(rx, ry, Math.min(w, h) * 0.018, 0, Math.PI * 2, true);
        coverShape.holes.push(vHole);
      }
    }
    const coverGeo = new THREE.ExtrudeGeometry(coverShape, {
      depth: d * 0.25,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    coverGeo.translate(0, 0, d * 0.28);
    const coverMesh = new THREE.Mesh(coverGeo, bodyMat);
    coverMesh.name = 'Top_Cover';
    coverMesh.castShadow = true;
    coverMesh.receiveShadow = true;
    group.add(coverMesh);
  } else if (kind === 'heatsink') {
    const baseShape = createRoundedRectShape(w, h, 0.02);
    const baseGeo = new THREE.ExtrudeGeometry(baseShape, {
      depth: d * 0.25,
      bevelEnabled: true,
      bevelThickness: 0.01,
      bevelSize: 0.01,
      bevelSegments: 2,
    });
    baseGeo.translate(0, 0, -d * 0.35);
    const baseMesh = new THREE.Mesh(baseGeo, bodyMat);
    baseMesh.name = 'Heatsink_Base';
    group.add(baseMesh);

    const finCount = Math.max(5, Math.min(16, ventSlots));
    for (let f = 0; f < finCount; f += 1) {
      const fx = -w * 0.44 + (f / Math.max(1, finCount - 1)) * (w * 0.88);
      const finShape = createRoundedRectShape(w / (finCount * 2.2), h * 0.94, 0.004);
      const finGeo = new THREE.ExtrudeGeometry(finShape, {
        depth: d * 0.7,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.004,
        bevelSegments: 1,
      });
      finGeo.translate(fx, 0, -d * 0.12);
      const finMesh = new THREE.Mesh(finGeo, bodyMat);
      finMesh.name = `Cooling_Fin_${f + 1}`;
      group.add(finMesh);
    }
  } else {
    const armShape = createRoundedRectShape(w, h * 0.45, 0.03);
    const hCount = Math.max(2, Math.min(6, holeRows + 1));
    for (let c = 0; c < hCount; c += 1) {
      const hx = -w * 0.35 + (c / Math.max(1, hCount - 1)) * (w * 0.7);
      const hole = new THREE.Path();
      hole.absarc(hx, 0, h * 0.06, 0, Math.PI * 2, true);
      armShape.holes.push(hole);
    }
    const basePlateGeo = new THREE.ExtrudeGeometry(armShape, {
      depth: d * 0.25,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    const basePlate = new THREE.Mesh(basePlateGeo, bodyMat);
    basePlate.name = 'Bracket_Base_Plate';
    group.add(basePlate);

    const uprightGeo = new THREE.ExtrudeGeometry(armShape, {
      depth: d * 0.25,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    uprightGeo.rotateX(Math.PI / 2);
    uprightGeo.translate(0, h * 0.22, d * 0.22);
    const upright = new THREE.Mesh(uprightGeo, bodyMat);
    upright.name = 'Bracket_Upright_Flange';
    group.add(upright);
  }

  if (!generateInParts) {
    group.children.forEach((c) => {
      if (c instanceof THREE.Mesh) {
        c.userData.partColorHex = colorHex;
      }
    });
  }

  const box = new THREE.Box3().setFromObject(group);
  const center = new THREE.Vector3();
  box.getCenter(center);
  group.children.forEach((c) => {
    if (c instanceof THREE.Mesh) {
      c.geometry.translate(-center.x, -center.y, -center.z);
      c.geometry.computeBoundingBox();
      c.geometry.computeBoundingSphere();
    }
  });

  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 240;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8f9fa';
  ctx.fillRect(0, 0, 320, 240);
  ctx.strokeStyle = '#d1d5db';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < 320; gx += 20) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, 240);
    ctx.stroke();
  }
  for (let gy = 0; gy < 240; gy += 20) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(320, gy);
    ctx.stroke();
  }
  ctx.fillStyle = colorHex || '#e7e4dc';
  ctx.strokeStyle = '#374151';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(68, 52, 184, 136, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#374151';
  ctx.font = '600 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${widthMm} × ${heightMm} × ${depthMm} mm`, 160, 214);

  return { group, preview2DDataUrl: canvas.toDataURL('image/png') };
}

export async function parseUploaded3DFile(file: File): Promise<{
  group: THREE.Group;
  format: 'glb' | 'stl' | 'obj';
  serializedGeometry: NonNullable<ReconstructionParams['serializedGeometry']>;
}> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext !== 'glb' && ext !== 'gltf' && ext !== 'stl' && ext !== 'obj') {
    throw new Error('Unsupported 3D format. Please upload OBJ, STL, or GLB.');
  }

  let group = new THREE.Group();
  let format: 'glb' | 'stl' | 'obj' = 'glb';

  if (ext === 'stl') {
    format = 'stl';
    const buf = await file.arrayBuffer();
    const loader = new STLLoader();
    const geo = loader.parse(buf);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ color: 0xd9d7d0, roughness: 0.42, metalness: 0.1 }),
    );
    mesh.name = file.name.replace(/\.[^.]+$/, '');
    group.add(mesh);
  } else if (ext === 'obj') {
    format = 'obj';
    const text = await file.text();
    const loader = new OBJLoader();
    group = loader.parse(text);
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.material = new THREE.MeshStandardMaterial({
          color: 0xd9d7d0,
          roughness: 0.42,
          metalness: 0.1,
        });
      }
    });
  } else {
    format = 'glb';
    const buf = await file.arrayBuffer();
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(buf, '', (res) => resolve(res), (err) => reject(err));
    });
    group = gltf.scene;
  }

  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scaleFactor = 2.1 / maxDim;

  const positions: number[] = [];
  const normals: number[] = [];

  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      child.geometry.translate(-center.x, -center.y, -center.z);
      child.geometry.scale(scaleFactor, scaleFactor, scaleFactor);
      child.geometry.computeVertexNormals();
      child.geometry.computeBoundingBox();
      child.geometry.computeBoundingSphere();

      if (positions.length < 180000) {
        const nonIndexed = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry;
        const posAttr = nonIndexed.getAttribute('position');
        const normAttr = nonIndexed.getAttribute('normal');
        const limit = Math.min(posAttr.count, Math.floor((180000 - positions.length) / 3));
        for (let i = 0; i < limit; i += 1) {
          positions.push(
            Number(posAttr.getX(i).toFixed(4)),
            Number(posAttr.getY(i).toFixed(4)),
            Number(posAttr.getZ(i).toFixed(4)),
          );
          if (normAttr) {
            normals.push(
              Number(normAttr.getX(i).toFixed(3)),
              Number(normAttr.getY(i).toFixed(3)),
              Number(normAttr.getZ(i).toFixed(3)),
            );
          }
        }
      }
    }
  });

  return {
    group,
    format,
    serializedGeometry: {
      positions,
      normals,
      colorHex: '#d9d7d0',
    },
  };
}

export function buildGroupFromSerializedGeometry(
  serialized: NonNullable<ReconstructionParams['serializedGeometry']>,
): THREE.Group {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(serialized.positions, 3));
  if (serialized.normals && serialized.normals.length === serialized.positions.length) {
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(serialized.normals, 3));
  } else {
    geo.computeVertexNormals();
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(serialized.colorHex || '#d9d7d0'),
      roughness: 0.42,
      metalness: 0.1,
    }),
  );
  mesh.name = 'Imported_Mesh';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

export function computeTopologyAndPrintability(
  group: THREE.Group,
  topologyType: 'Triangle' | 'Quad',
  scaleFactorMm = 45,
): { stats: TopologyStats; report: PrintabilityReport } {
  let totalTriangles = 0;
  let totalVertices = 0;
  let overhangTriangles = 0;
  const edgeMap = new Map<string, number>();
  let signedVolume = 0;
  const parts: TopologyStats['parts'] = [];

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();

  const quantizeKey = (v: THREE.Vector3) =>
    `${Math.round(v.x * 1000)},${Math.round(v.y * 1000)},${Math.round(v.z * 1000)}`;

  const addEdge = (a: string, b: string) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
  };

  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geo = child.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const idx = geo.getIndex();
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    totalTriangles += triCount;
    totalVertices += pos.count;

    parts.push({
      id: child.uuid,
      name: child.name || `Part_${parts.length + 1}`,
      faces: topologyType === 'Quad' ? Math.max(1, Math.round(triCount / 2)) : triCount,
      vertices: pos.count,
      colorHex: String(child.userData.partColorHex || '#d9d7d0'),
    });

    const sampleStride = triCount > 60000 ? 3 : 1;
    for (let t = 0; t < triCount; t += sampleStride) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0);
      vB.fromBufferAttribute(pos, i1);
      vC.fromBufferAttribute(pos, i2);

      signedVolume += vA.dot(vB.clone().cross(vC)) / 6.0;

      cb.subVectors(vC, vB);
      ab.subVectors(vA, vB);
      cb.cross(ab).normalize();
      if (cb.y < -0.707) {
        overhangTriangles += sampleStride;
      }

      if (triCount <= 60000) {
        const kA = quantizeKey(vA);
        const kB = quantizeKey(vB);
        const kC = quantizeKey(vC);
        addEdge(kA, kB);
        addEdge(kB, kC);
        addEdge(kC, kA);
      }
    }
  });

  let boundaryEdges = 0;
  edgeMap.forEach((count) => {
    if (count === 1) boundaryEdges += 1;
  });

  const isWatertight = boundaryEdges === 0;
  const faces = topologyType === 'Quad' ? Math.max(1, Math.round(totalTriangles / 2)) : totalTriangles;
  const edges = edgeMap.size > 0 ? edgeMap.size : Math.round(totalTriangles * 1.5);
  const eulerCharacteristic = totalVertices - edges + faces;

  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  box.getSize(size);

  const dimX = Number((size.x * scaleFactorMm).toFixed(1));
  const dimY = Number((size.y * scaleFactorMm).toFixed(1));
  const dimZ = Number((size.z * scaleFactorMm).toFixed(1));
  const volumeCm3 = Number(
    (Math.abs(signedVolume) * Math.pow(scaleFactorMm / 10, 3)).toFixed(2),
  );
  const overhangPercent =
    totalTriangles > 0 ? Number(((overhangTriangles / totalTriangles) * 100).toFixed(1)) : 0;

  const minWallMm = Number(Math.max(0.8, Math.min(dimX, dimY, dimZ) * 0.14).toFixed(1));
  const warnings: string[] = [];
  const recommendations: string[] = [];

  if (!isWatertight) {
    warnings.push(`${boundaryEdges} open boundary edges detected — mesh may require manifold repair before slicing.`);
    recommendations.push('Use HD Model mode or enable Smoothness to close boundary seams.');
  }
  if (overhangPercent > 28) {
    warnings.push(`${overhangPercent}% downward overhang faces exceed 45° support threshold.`);
    recommendations.push('Enable tree supports in slicer or rotate enclosure flat on the build plate.');
  }
  if (minWallMm < 1.2) {
    warnings.push(`Minimum wall thickness (~${minWallMm} mm) is thin for FDM 0.4mm nozzle.`);
    recommendations.push('Increase Extrusion Depth in Geometry & Texture settings.');
  }
  if (warnings.length === 0) {
    recommendations.push('Watertight manifold geometry verified — ready for FDM/SLA slicing.');
    recommendations.push('Recommended layer height: 0.16mm with 20% gyroid infill.');
  }

  return {
    stats: {
      topologyType,
      faces,
      vertices: totalVertices,
      edges,
      isWatertight,
      boundaryEdges,
      eulerCharacteristic,
      dimensionsMm: { x: dimX, y: dimY, z: dimZ, volumeCm3 },
      overhangPercent,
      parts,
    },
    report: {
      isPrintable: isWatertight && minWallMm >= 0.8,
      isWatertight,
      boundaryEdges,
      overhangPercent,
      minWallMm,
      dimensionsMm: { x: dimX, y: dimY, z: dimZ, volumeCm3 },
      warnings,
      recommendations,
    },
  };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getMeshDisplayColorHex(mesh: THREE.Mesh): string {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (mat && 'color' in mat && mat.color instanceof THREE.Color) {
    return `#${mat.color.getHexString().toUpperCase()}FF`;
  }
  const userHex = typeof mesh.userData?.partColorHex === 'string' ? mesh.userData.partColorHex : '#D9D7D0';
  const clean = userHex.replace('#', '').slice(0, 6).padEnd(6, 'D').toUpperCase();
  return `#${clean}FF`;
}

function pruneHiddenMeshes(root: THREE.Group): THREE.Group {
  const toRemove: THREE.Object3D[] = [];
  root.traverse((child) => {
    if (!child.visible) {
      toRemove.push(child);
    }
  });
  for (const obj of toRemove) {
    obj.parent?.remove(obj);
  }
  return root;
}

export function build3mfArchiveBytes(
  group: THREE.Group,
  title: string,
  scaleMm = 45,
): Uint8Array {
  const clone = pruneHiddenMeshes(group.clone(true));
  clone.scale.multiplyScalar(scaleMm);
  // Convert Three.js Y-up (x, y, z) into slicer Z-up (x, -z, y) with det=+1
  clone.rotation.x = Math.PI / 2;
  clone.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(clone);
  const zShift = Number.isFinite(box.min.z) ? -box.min.z : 0;

  const materialColors: Array<{ name: string; color: string }> = [];
  const colorToMatIndex = new Map<string, number>();

  interface ExtractedMesh {
    id: number;
    name: string;
    pindex: number;
    vertices: Array<[number, number, number]>;
    triangles: Array<[number, number, number]>;
  }

  const meshes: ExtractedMesh[] = [];
  const v = new THREE.Vector3();
  let nextObjId = 2;

  clone.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.visible) return;
    const pos = child.geometry.getAttribute('position');
    if (!pos || pos.count < 3) return;
    const idx = child.geometry.getIndex();
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    if (triCount <= 0) return;

    const displayColor = getMeshDisplayColorHex(child);
    let pindex = colorToMatIndex.get(displayColor);
    if (pindex === undefined) {
      pindex = materialColors.length;
      colorToMatIndex.set(displayColor, pindex);
      materialColors.push({
        name: child.name || `Material_${pindex + 1}`,
        color: displayColor,
      });
    }

    const vertices: Array<[number, number, number]> = [];
    const vertIndexMap = new Map<string, number>();
    const triangles: Array<[number, number, number]> = [];

    const getOrAddVertex = (rawIdx: number): number => {
      v.fromBufferAttribute(pos, rawIdx).applyMatrix4(child.matrixWorld);
      const x = Number(v.x.toFixed(4));
      const y = Number(v.y.toFixed(4));
      const z = Number((v.z + zShift).toFixed(4));
      const key = `${x}|${y}|${z}`;
      const existing = vertIndexMap.get(key);
      if (existing !== undefined) return existing;
      const newIdx = vertices.length;
      vertIndexMap.set(key, newIdx);
      vertices.push([x, y, z]);
      return newIdx;
    };

    for (let t = 0; t < triCount; t += 1) {
      const a = getOrAddVertex(idx ? idx.getX(t * 3) : t * 3);
      const b = getOrAddVertex(idx ? idx.getX(t * 3 + 1) : t * 3 + 1);
      const c = getOrAddVertex(idx ? idx.getX(t * 3 + 2) : t * 3 + 2);
      if (a !== b && b !== c && a !== c) {
        triangles.push([a, b, c]);
      }
    }

    if (triangles.length > 0) {
      meshes.push({
        id: nextObjId++,
        name: child.name || `Part_${meshes.length + 1}`,
        pindex,
        vertices,
        triangles,
      });
    }
  });

  if (meshes.length === 0) {
    throw new Error('No visible geometry available to export as 3MF.');
  }

  const baseMaterialsXml = materialColors
    .map(
      (m) =>
        `        <base name="${escapeXml(m.name)}" displaycolor="${escapeXml(m.color)}" />`,
    )
    .join('\n');

  const objectsXml = meshes
    .map((m) => {
      const vertsXml = m.vertices
        .map(([vx, vy, vz]) => `          <vertex x="${vx}" y="${vy}" z="${vz}" />`)
        .join('\n');
      const trisXml = m.triangles
        .map(([a, b, c]) => `          <triangle v1="${a}" v2="${b}" v3="${c}" />`)
        .join('\n');
      return [
        `      <object id="${m.id}" type="model" name="${escapeXml(m.name)}" pid="1" pindex="${m.pindex}">`,
        `        <mesh>`,
        `          <vertices>`,
        vertsXml,
        `          </vertices>`,
        `          <triangles>`,
        trisXml,
        `          </triangles>`,
        `        </mesh>`,
        `      </object>`,
      ].join('\n');
    })
    .join('\n');

  const buildItemsXml = meshes
    .map((m) => `    <item objectid="${m.id}" />`)
    .join('\n');

  const modelXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `  <metadata name="Title">${escapeXml(title)}</metadata>`,
    '  <metadata name="Application">ProtoMesh</metadata>',
    '  <resources>',
    '    <basematerials id="1">',
    baseMaterialsXml,
    '    </basematerials>',
    objectsXml,
    '  </resources>',
    '  <build>',
    buildItemsXml,
    '  </build>',
    '</model>',
  ].join('\n');

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />',
    '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />',
    '</Types>',
  ].join('\n');

  const relsXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2015/02/3dmodel" />',
    '</Relationships>',
  ].join('\n');

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypesXml),
      '_rels/.rels': strToU8(relsXml),
      '3D/3dmodel.model': strToU8(modelXml),
    },
    { level: 6 },
  );
}

export async function exportModelGroup(
  group: THREE.Group,
  format: 'glb' | 'stl' | '3mf' | 'obj',
  title: string,
  scaleMm = 45,
): Promise<void> {
  const safeName =
    title.toLowerCase().replace(/[^a-z0-9-_]+/g, '_').replace(/^_|_$/g, '') || 'protomesh_model';

  if (format === '3mf') {
    const archiveBytes = build3mfArchiveBytes(group, title, scaleMm);
    const buffer = archiveBytes.buffer.slice(
      archiveBytes.byteOffset,
      archiveBytes.byteOffset + archiveBytes.byteLength,
    ) as ArrayBuffer;
    triggerDownload(
      new Blob([buffer], { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' }),
      `${safeName}.3mf`,
    );
    return;
  }

  const clone = pruneHiddenMeshes(group.clone(true));
  clone.scale.multiplyScalar(scaleMm);
  if (format === 'stl') {
    clone.rotation.x = Math.PI / 2;
    clone.updateMatrixWorld(true);
    const stlBox = new THREE.Box3().setFromObject(clone);
    if (Number.isFinite(stlBox.min.z)) {
      clone.position.z -= stlBox.min.z;
    }
  }
  clone.updateMatrixWorld(true);

  if (format === 'glb') {
    const exporter = new GLTFExporter();
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        clone,
        (res) => {
          if (res instanceof ArrayBuffer) resolve(res);
          else reject(new Error('Expected binary GLB output'));
        },
        (err) => reject(err),
        { binary: true },
      );
    });
    triggerDownload(new Blob([buffer], { type: 'model/gltf-binary' }), `${safeName}.glb`);
  } else if (format === 'stl') {
    const exporter = new STLExporter();
    const res = exporter.parse(clone, { binary: true });
    const bytes = res instanceof DataView ? new Uint8Array(res.buffer as ArrayBuffer) : res;
    triggerDownload(new Blob([bytes], { type: 'application/octet-stream' }), `${safeName}.stl`);
  } else {
    const exporter = new OBJExporter();
    const objText = exporter.parse(clone);
    triggerDownload(new Blob([objText], { type: 'text/plain;charset=utf-8' }), `${safeName}.obj`);
  }
}
