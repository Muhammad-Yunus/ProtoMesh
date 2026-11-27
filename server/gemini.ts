import { GoogleGenAI, Type } from '@google/genai';
import type { CasingBlueprint, TechnicalDrawingSpec } from '../src/db/schema.ts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.trim().length === 0) {
    return null;
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isGeminiConfigured(): boolean {
  return getGeminiClient() !== null;
}

export interface ComponentAnalysisResult {
  objectClass: string;
  estimatedMaterial: string;
  suggestedDepthRatio: number;
  hasCutouts: boolean;
  summary: string;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeHex(v: unknown, fallback: string): string {
  const s = String(v ?? '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : fallback;
}

async function generateWithFallback(
  ai: GoogleGenAI,
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'],
  config: Parameters<GoogleGenAI['models']['generateContent']>[0]['config'],
) {
  const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-4-neon'];
  let lastErr: unknown = null;

  for (const model of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout calling ${model}`)), 14000),
        );
        const res = await Promise.race([
          ai.models.generateContent({ model, contents, config }),
          timeoutPromise,
        ]);
        return res;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === 0 && /429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        break;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Gemini model call failed');
}

export async function analyzeComponentImage(
  base64Data: string,
  mimeType: string,
): Promise<ComponentAnalysisResult> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const response = await generateWithFallback(
    ai,
    {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        {
          text: 'Analyze this 2D component or enclosure image for 3D mesh reconstruction. Classify the object type, likely physical material, recommended depth-to-width ratio (0.15 to 1.0), whether it has mounting holes/cutouts, and a concise 1-sentence engineering summary.',
        },
      ],
    },
    {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          objectClass: { type: Type.STRING },
          estimatedMaterial: { type: Type.STRING },
          suggestedDepthRatio: { type: Type.NUMBER },
          hasCutouts: { type: Type.BOOLEAN },
          summary: { type: Type.STRING },
        },
        required: [
          'objectClass',
          'estimatedMaterial',
          'suggestedDepthRatio',
          'hasCutouts',
          'summary',
        ],
      },
    },
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as ComponentAnalysisResult;
  return {
    objectClass: parsed.objectClass || 'Electronic Enclosure',
    estimatedMaterial: parsed.estimatedMaterial || 'ABS Polymer',
    suggestedDepthRatio: clampNum(parsed.suggestedDepthRatio, 0.15, 1, 0.45),
    hasCutouts: Boolean(parsed.hasCutouts),
    summary: parsed.summary || 'Reconstructed industrial component.',
  };
}

export async function reconstructCasingBlueprint(
  base64Data: string,
  mimeType: string,
): Promise<CasingBlueprint> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const prompt = `You are a precision 3D industrial CAD reverse-engineering engine.
Examine this 2D image of an electronic or mechanical casing/enclosure and infer its TRUE 3D SOLID GEOMETRY (not a flat 2D projection, and do NOT force a DIN-rail shape unless the image actually shows a stepped DIN-rail housing!).

Classify accurately into one of these 5 categories:
1. "flanged_box": Rectangular PCB/terminal box with flat bottom mounting ears/flanges protruding at the ends/sides (often with screw holes), OR 4 vertical corner screw-boss pillars, OR parallel rows of circular terminal/LED holes on the top deck, OR wide open lower terminal bays along the long sides.
   - Set "hasDinRailChannel": false.
   - Set "hasCornerPillars": true if vertical corner screw posts or open side bays are visible.
   - Usually 1 main tier (tiers length = 1) with topRecess: true. Include "mounting_flange" in accentParts and exact "holeArrays" (e.g. 2 rows of terminal holes + any center indicator holes).
2. "din_enclosure": ONLY when the housing clearly steps inward in 2-3 narrower terraced shoulders from bottom to top AND/OR has a protruding colored DIN rail release clip on the bottom end.
   - Set "hasDinRailChannel": true, "hasCornerPillars": false.
   - Use 3 stacked tiers (bottom full width ~1.0, middle step ~0.72, top crown ~0.52 with topRecess: true), end cutouts, and a "din_clip" accentPart ONLY if a colored release clip is actually visible.
3. "stepped_enclosure": Multi-tier stepped housing WITHOUT DIN rail groove ("hasDinRailChannel": false, "hasCornerPillars": false).
4. "device_housing": Sleek 1-tier or 2-part rounded router/hub/sensor enclosure ("hasDinRailChannel": false, "hasCornerPillars": false).
5. "general_casing": Any other enclosure/bracket matching the observed silhouette ("hasDinRailChannel": false).

General rules:
- "overallProportions": Relative 3D { width (long horizontal X axis, e.g. 1.0..1.3), height (vertical Y axis, e.g. 0.35..0.85), depth (front-to-back Z axis, e.g. 0.45..0.9) }.
- Exact hex colors (#RRGGBB) observed for "bodyColorHex", recessed cavity "interiorColorHex", and clip/latch "accentColorHex" (if no colored clip exists, set "accentColorHex" equal to "bodyColorHex").
- "tiers": Ordered BOTTOM (0) to TOP. Sum of heightRatio values ~ 1.0.
- "cutouts": Recessed terminal bays or port slots on faces ("front", "back", "left", "right", "top").
- "holeArrays": Rows of circular terminal, vent, or LED holes (specify exact visible rows & cols, or [] if none).
- "accentParts": Only parts ACTUALLY visible in the image ("mounting_flange", "din_clip", "side_latch", "rubber_foot").`;

  const response = await generateWithFallback(
    ai,
    {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        { text: prompt },
      ],
    },
    {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          category: { type: Type.STRING },
          overallProportions: {
            type: Type.OBJECT,
            properties: {
              width: { type: Type.NUMBER },
              height: { type: Type.NUMBER },
              depth: { type: Type.NUMBER },
            },
            required: ['width', 'height', 'depth'],
          },
          bodyColorHex: { type: Type.STRING },
          interiorColorHex: { type: Type.STRING },
          accentColorHex: { type: Type.STRING },
          roughness: { type: Type.NUMBER },
          metalness: { type: Type.NUMBER },
          hasDinRailChannel: { type: Type.BOOLEAN },
          hasCornerPillars: { type: Type.BOOLEAN },
          tiers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                widthRatio: { type: Type.NUMBER },
                depthRatio: { type: Type.NUMBER },
                heightRatio: { type: Type.NUMBER },
                offsetX: { type: Type.NUMBER },
                offsetZ: { type: Type.NUMBER },
                cornerRadius: { type: Type.NUMBER },
                bevelSize: { type: Type.NUMBER },
                topRecess: { type: Type.BOOLEAN },
                topRecessDepth: { type: Type.NUMBER },
                colorHex: { type: Type.STRING },
              },
              required: [
                'name',
                'widthRatio',
                'depthRatio',
                'heightRatio',
                'offsetX',
                'offsetZ',
                'cornerRadius',
                'bevelSize',
              ],
            },
          },
          cutouts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                face: { type: Type.STRING },
                tierIndex: { type: Type.INTEGER },
                u: { type: Type.NUMBER },
                v: { type: Type.NUMBER },
                widthRatio: { type: Type.NUMBER },
                heightRatio: { type: Type.NUMBER },
                depthRatio: { type: Type.NUMBER },
                innerColorHex: { type: Type.STRING },
                hasRim: { type: Type.BOOLEAN },
              },
              required: [
                'name',
                'face',
                'tierIndex',
                'u',
                'v',
                'widthRatio',
                'heightRatio',
                'depthRatio',
                'innerColorHex',
              ],
            },
          },
          holeArrays: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                face: { type: Type.STRING },
                tierIndex: { type: Type.INTEGER },
                rows: { type: Type.INTEGER },
                cols: { type: Type.INTEGER },
                uSpan: { type: Type.NUMBER },
                vSpan: { type: Type.NUMBER },
                vOffset: { type: Type.NUMBER },
                holeRadiusRatio: { type: Type.NUMBER },
                holeColorHex: { type: Type.STRING },
              },
              required: [
                'name',
                'face',
                'tierIndex',
                'rows',
                'cols',
                'uSpan',
                'vSpan',
                'vOffset',
                'holeRadiusRatio',
                'holeColorHex',
              ],
            },
          },
          accentParts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                kind: { type: Type.STRING },
                face: { type: Type.STRING },
                colorHex: { type: Type.STRING },
                u: { type: Type.NUMBER },
                v: { type: Type.NUMBER },
                sizeRatio: { type: Type.NUMBER },
              },
              required: ['name', 'kind', 'face', 'colorHex', 'u', 'v', 'sizeRatio'],
            },
          },
        },
        required: [
          'title',
          'category',
          'overallProportions',
          'bodyColorHex',
          'interiorColorHex',
          'accentColorHex',
          'roughness',
          'metalness',
          'hasDinRailChannel',
          'tiers',
          'cutouts',
          'holeArrays',
          'accentParts',
        ],
      },
    },
  );

  const raw = JSON.parse((response.text ?? '{}').trim()) as Partial<CasingBlueprint>;
  const validCategories = new Set([
    'din_enclosure',
    'stepped_enclosure',
    'flanged_box',
    'device_housing',
    'general_casing',
  ]);
  const category = validCategories.has(String(raw.category))
    ? (raw.category as CasingBlueprint['category'])
    : 'stepped_enclosure';

  const bodyColorHex = sanitizeHex(raw.bodyColorHex, '#efede8');
  const interiorColorHex = sanitizeHex(raw.interiorColorHex, '#b59a68');
  const accentColorHex = sanitizeHex(raw.accentColorHex, '#dc3c1e');

  const rawTiers = Array.isArray(raw.tiers) && raw.tiers.length > 0
    ? raw.tiers.slice(0, 5)
    : [
        {
          name: 'Base_Body',
          widthRatio: 1.0,
          depthRatio: 1.0,
          heightRatio: 0.45,
          offsetX: 0,
          offsetZ: 0,
          cornerRadius: 0.03,
          bevelSize: 0.012,
        },
        {
          name: 'Upper_Shell',
          widthRatio: 0.72,
          depthRatio: 0.96,
          heightRatio: 0.55,
          offsetX: 0,
          offsetZ: 0,
          cornerRadius: 0.025,
          bevelSize: 0.012,
          topRecess: true,
          topRecessDepth: 0.025,
        },
      ];

  const tiers = rawTiers.map((t, idx) => ({
    name: String(t.name || `Tier_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
    widthRatio: clampNum(t.widthRatio, 0.2, 1.15, 1.0),
    depthRatio: clampNum(t.depthRatio, 0.2, 1.15, 1.0),
    heightRatio: clampNum(t.heightRatio, 0.08, 0.9, 0.35),
    offsetX: clampNum(t.offsetX, -0.35, 0.35, 0),
    offsetZ: clampNum(t.offsetZ, -0.35, 0.35, 0),
    cornerRadius: clampNum(t.cornerRadius, 0.005, 0.22, 0.03),
    bevelSize: clampNum(t.bevelSize, 0.004, 0.04, 0.012),
    topRecess: Boolean(t.topRecess),
    topRecessDepth: clampNum(t.topRecessDepth, 0.01, 0.12, 0.03),
    colorHex: sanitizeHex(t.colorHex, bodyColorHex),
  }));

  // Normalize tier heights so total = 1.0
  const sumH = tiers.reduce((acc, t) => acc + t.heightRatio, 0) || 1;
  for (const t of tiers) {
    t.heightRatio = Number((t.heightRatio / sumH).toFixed(4));
  }

  const validFaces = new Set(['front', 'back', 'left', 'right', 'top']);
  const cutouts = (Array.isArray(raw.cutouts) ? raw.cutouts.slice(0, 10) : []).map((c, idx) => ({
    name: String(c.name || `Cutout_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
    face: (validFaces.has(String(c.face)) ? c.face : 'front') as CasingBlueprint['cutouts'][number]['face'],
    tierIndex: Math.min(tiers.length - 1, Math.max(0, Math.round(Number(c.tierIndex) || 0))),
    u: clampNum(c.u, -0.45, 0.45, 0),
    v: clampNum(c.v, -0.45, 0.45, 0),
    widthRatio: clampNum(c.widthRatio, 0.06, 0.85, 0.45),
    heightRatio: clampNum(c.heightRatio, 0.08, 0.82, 0.45),
    depthRatio: clampNum(c.depthRatio, 0.03, 0.3, 0.1),
    innerColorHex: sanitizeHex(c.innerColorHex, interiorColorHex),
    hasRim: Boolean(c.hasRim),
  }));

  const holeArrays = (Array.isArray(raw.holeArrays) ? raw.holeArrays.slice(0, 6) : []).map(
    (h, idx) => ({
      name: String(h.name || `Hole_Array_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
      face: (validFaces.has(String(h.face)) ? h.face : 'top') as CasingBlueprint['holeArrays'][number]['face'],
      tierIndex: Math.min(tiers.length - 1, Math.max(0, Math.round(Number(h.tierIndex) || tiers.length - 1))),
      rows: Math.min(4, Math.max(1, Math.round(Number(h.rows) || 1))),
      cols: Math.min(18, Math.max(1, Math.round(Number(h.cols) || 6))),
      uSpan: clampNum(h.uSpan, 0.15, 0.88, 0.72),
      vSpan: clampNum(h.vSpan, 0.08, 0.88, 0.55),
      vOffset: clampNum(h.vOffset, -0.35, 0.35, 0),
      holeRadiusRatio: clampNum(h.holeRadiusRatio, 0.008, 0.07, 0.018),
      holeColorHex: sanitizeHex(h.holeColorHex, '#2b2d35'),
    }),
  );

  const validKinds = new Set(['din_clip', 'side_latch', 'mounting_flange', 'rubber_foot']);
  const validAccentFaces = new Set(['front', 'back', 'left', 'right', 'bottom']);
  const accentParts = (Array.isArray(raw.accentParts) ? raw.accentParts.slice(0, 8) : []).map(
    (p, idx) => ({
      name: String(p.name || `Accent_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
      kind: (validKinds.has(String(p.kind)) ? p.kind : 'side_latch') as CasingBlueprint['accentParts'][number]['kind'],
      face: (validAccentFaces.has(String(p.face)) ? p.face : 'bottom') as CasingBlueprint['accentParts'][number]['face'],
      colorHex: sanitizeHex(p.colorHex, accentColorHex),
      u: clampNum(p.u, -0.45, 0.45, 0),
      v: clampNum(p.v, -0.45, 0.45, 0),
      sizeRatio: clampNum(p.sizeRatio, 0.06, 0.45, 0.18),
    }),
  );

  return {
    title: String(raw.title || '3D Electronic Casing').slice(0, 100),
    category,
    overallProportions: {
      width: clampNum(raw.overallProportions?.width, 0.4, 2.0, 1.0),
      height: clampNum(raw.overallProportions?.height, 0.25, 1.5, 0.68),
      depth: clampNum(raw.overallProportions?.depth, 0.25, 1.5, 0.54),
    },
    bodyColorHex,
    interiorColorHex,
    accentColorHex,
    roughness: clampNum(raw.roughness, 0.12, 0.85, 0.34),
    metalness: clampNum(raw.metalness, 0.0, 0.9, 0.04),
    hasDinRailChannel: category === 'din_enclosure' && Boolean(raw.hasDinRailChannel),
    hasCornerPillars: Boolean(raw.hasCornerPillars),
    tiers,
    cutouts,
    holeArrays,
    accentParts,
  };
}

export async function reconstructTechnicalDrawingSpec(
  base64Data: string,
  mimeType: string,
): Promise<TechnicalDrawingSpec> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const prompt = `You are a strict 2D Engineering Technical Drawing CAD-to-3D Parser specialized in electronic product casings and enclosures.

STEP 1 — STRICT VALIDATION ("isTechnicalDrawing"):
Determine whether this image is genuinely a 2D ENGINEERING / TECHNICAL CAD DRAWING of an electronic product casing, housing, enclosure, or mechanical shell.
Valid technical drawings MUST exhibit engineering drawing characteristics such as:
- Orthographic / multi-view projections (e.g., TOP COVER, BOTTOM BASE, FRONT/SIDE/SECTION views) OR CAD linework / blueprint schematics
- Dimension lines, arrows, callout leaders, or millimeter/inch measurements, and/or an engineering Title Block.
REJECT ("isTechnicalDrawing": false) if the image is:
- A casual 3D product photograph, studio photo, camera snapshot, selfie, landscape, UI screenshot, meme, or non-technical illustration without CAD orthographic views/dimensions.
If rejecting, set "isTechnicalDrawing": false and explain concisely in "rejectionReason" (e.g., "Gambar bukan gambar teknik CAD 2D. Unggah lembar gambar teknik casing elektronik dengan tampak proyeksi dan ukuran (mm).").

STEP 2 — GENERALIZED MILLIMETER EXTRACTION (for ANY valid electronic casing technical drawing):
Read every view, dimension arrow, leader annotation, and Title Block carefully. All spatial numbers MUST be in MILLIMETERS (if UNIT is inch, multiply by 25.4).

Coordinate system (body centered at X=0, Y=0, Z=0 — VERY IMPORTANT FOR FEATURE POSITIONS!):
- width (X axis): main outer horizontal casing length (exclude protruding ears/strap loops from core "dimensionsMm.width" if side ears are listed separately, e.g. if body is 50 and total with two 4mm strap loops is 58, dimensionsMm.width = 50 and the strap loops are protrusions of widthMm = 4 on left & right!).
- depth (Z axis): front-to-back dimension (e.g. 25 mm).
- height (Y axis): total main casing height (bottomBase.heightMm + topCover.heightMm, e.g. 10 + 5 = 15 mm, excluding small protruding buttons).
- wallThicknessMm: read wall thickness callout (e.g. 2 mm; default 2.0 if hollow and unspecified).
- cornerRadiusMm: corner rounding radius in mm (measure visibly: ~15-28% of depth if smoothly rounded ends, e.g. 5-7 mm on a 25 mm deep oval/rounded-rect shell, or 1.5-3 mm for sharper boxes).
- bodyShape:
  * "stadium" if top/bottom view has subtly arched/curved long edges or deeply rounded ends.
  * "rounded_rect" for parallel straight edges with rounded corners.
  * "chamfer_rect" for straight 45-degree chamfered corners.

Material & Color Inference from Title Block / Annotations:
- Read MATERIAL text (e.g., "BLACK RUBBER/ELASTOMER" -> bodyColorHex="#26282e", roughness=0.74, metalness=0.04; "ALUMINUM" -> "#c8cdd6", roughness=0.28, metalness=0.82; "WHITE ABS" -> "#eceae4", roughness=0.38, metalness=0.05; "DARK GRAY PC" -> "#3a3e48", roughness=0.45, metalness=0.08).
- Never copy white paper background as the casing color unless the material explicitly says white!

Assembly Structure:
- assemblyMode:
  * "two_piece_shell" if TOP COVER / LID and BOTTOM BASE are drawn.
  * "stepped_din" if stepped DIN rail profile with DIN rail slot.
  * "flanged_box" if single enclosure with flanged mounting ears + rows of holes/pillars.
  * "single_enclosure" for a single-part casing.
- topCover (if a top cover/lid exists):
  * enabled: true, heightMm (e.g. 5), lipHeightMm (~1.2).
  * recessedPanel: if the top view shows an inner framed rectangle/window, measure its actual size AND its horizontal center offset "offsetXMm" (negative = left side of cover, positive = right side of cover, 0 = centered!). Never default offsetXMm to 0 if the pocket sits on the left half or right half!
  * embossedLabel: if ANY embossed text, serial code, logo, or flag graphic is drawn on the top cover, you MUST populate "embossedLabel" with the exact "lines" array (top-to-bottom), widthMm, depthMm, heightMm (0.6), exact "offsetXMm" (matching the label zone, e.g. -10 if on the left half) and "offsetZMm", plus "hasFlagOrEmblem: true" with emblemTopColorHex & emblemBottomColorHex if a colored emblem/flag is shown.
- bottomBase:
  * heightMm (e.g. 10), isHollow (true if cavity/wall thickness is drawn), floorThicknessMm (~wallThicknessMm).

Protrusions & Features — MEASURE EXACT POSITIONS (offsetXMm, offsetZMm) FROM CENTER (0,0):
- Never leave offsetXMm=0 if a button, hole, or pocket is clearly shifted to the left (-X) or right (+X) half of the view!
- For example, on a 50 mm wide cover (-25 to +25), a Ø8 mm circular button sitting on the right half is around offsetXMm = +11 to +14 mm (NOT 0), and a left-half framed label pocket (~24 mm wide) sits around offsetXMm = -10 to -11 mm!
- For side "strap_loop" / "mounting_ear" tabs on left/right walls: measure their actual vertical tab thickness in the side/front elevation view (typically 3–4 mm thick vertically, NOT the full 10 mm base wall height!) and slot opening dimensions (slotHoleWidthMm, slotHoleDepthMm).

Cutouts (snap lock slots, USB/DC ports, drain/mounting holes):
- Specify exact { name, shape ("circle" | "rounded_rect" | "slot"), face ("front" | "back" | "left" | "right" | "top" | "bottom"), partTarget, widthMm, heightMm, depthMm, offsetXMm, offsetYMm, offsetZMm, cornerRadiusMm, isThroughHole }.
- Include exact offsetXMm for off-center holes (e.g. if a drain/mounting hole is in the right half of the bottom base, set offsetXMm > 0!). If a snap-lock slot is shown in front/back side views on a symmetric casing, include both front & back if both side walls have them.

holeArrays: any repeated rows/grids of terminal, LED, or ventilation holes (or [] if none).`;

  const response = await generateWithFallback(
    ai,
    {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        { text: prompt },
      ],
    },
    {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isTechnicalDrawing: { type: Type.BOOLEAN },
          rejectionReason: { type: Type.STRING },
          title: { type: Type.STRING },
          materialSpec: { type: Type.STRING },
          assemblyMode: { type: Type.STRING },
          bodyShape: { type: Type.STRING },
          dimensionsMm: {
            type: Type.OBJECT,
            properties: {
              width: { type: Type.NUMBER },
              depth: { type: Type.NUMBER },
              height: { type: Type.NUMBER },
            },
            required: ['width', 'depth', 'height'],
          },
          wallThicknessMm: { type: Type.NUMBER },
          cornerRadiusMm: { type: Type.NUMBER },
          edgeBevelMm: { type: Type.NUMBER },
          bodyColorHex: { type: Type.STRING },
          interiorColorHex: { type: Type.STRING },
          accentColorHex: { type: Type.STRING },
          roughness: { type: Type.NUMBER },
          metalness: { type: Type.NUMBER },
          hasDinRailChannel: { type: Type.BOOLEAN },
          topCover: {
            type: Type.OBJECT,
            description: 'Include whenever a top cover, lid, or upper casing half is drawn.',
            properties: {
              enabled: { type: Type.BOOLEAN },
              heightMm: { type: Type.NUMBER },
              lipHeightMm: { type: Type.NUMBER },
              recessedPanel: {
                type: Type.OBJECT,
                description: 'Populate whenever the top view shows an inner framed rectangle, label recess, or depressed window pocket on the top cover.',
                properties: {
                  widthMm: { type: Type.NUMBER },
                  depthMm: { type: Type.NUMBER },
                  depthOffsetMm: { type: Type.NUMBER },
                  offsetXMm: { type: Type.NUMBER, description: 'Horizontal center X in mm relative to body center (negative=left, positive=right).' },
                  offsetZMm: { type: Type.NUMBER },
                  cornerRadiusMm: { type: Type.NUMBER },
                },
                required: ['widthMm', 'depthMm', 'depthOffsetMm', 'offsetXMm', 'offsetZMm'],
              },
              embossedLabel: {
                type: Type.OBJECT,
                description: 'Populate whenever embossed/engraved text, serial codes, brand logo, or flag emblem appears on the top cover.',
                properties: {
                  lines: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Exact text lines top-to-bottom as drawn on the cover. Do NOT duplicate or invent text for a flag/emblem graphic.' },
                  widthMm: { type: Type.NUMBER },
                  depthMm: { type: Type.NUMBER },
                  heightMm: { type: Type.NUMBER },
                  offsetXMm: { type: Type.NUMBER, description: 'Horizontal center X in mm relative to body center (negative=left, positive=right).' },
                  offsetZMm: { type: Type.NUMBER },
                  hasFlagOrEmblem: { type: Type.BOOLEAN },
                  emblemTopColorHex: { type: Type.STRING },
                  emblemBottomColorHex: { type: Type.STRING },
                },
                required: ['lines', 'widthMm', 'depthMm', 'heightMm', 'offsetXMm', 'offsetZMm', 'hasFlagOrEmblem'],
              },
            },
            required: ['enabled', 'heightMm', 'lipHeightMm'],
          },
          bottomBase: {
            type: Type.OBJECT,
            properties: {
              heightMm: { type: Type.NUMBER },
              isHollow: { type: Type.BOOLEAN },
              floorThicknessMm: { type: Type.NUMBER },
            },
            required: ['heightMm', 'isHollow', 'floorThicknessMm'],
          },
          protrusions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                kind: {
                  type: Type.STRING,
                  description:
                    'Use "strap_loop" for side slotted strap/lanyard loops, "mounting_ear" for flanged screw-hole mounting tabs, "button_cylinder" for round protruding buttons/actuators, "button_rect" for rectangular keys, "boss_pillar" for vertical cylindrical standoffs, "din_clip" for DIN rail clips.',
                },
                face: { type: Type.STRING },
                partTarget: { type: Type.STRING },
                widthMm: { type: Type.NUMBER },
                depthMm: { type: Type.NUMBER },
                heightMm: { type: Type.NUMBER },
                offsetXMm: { type: Type.NUMBER },
                offsetYMm: { type: Type.NUMBER },
                offsetZMm: { type: Type.NUMBER },
                slotHoleWidthMm: { type: Type.NUMBER },
                slotHoleDepthMm: { type: Type.NUMBER },
                cornerRadiusMm: { type: Type.NUMBER },
                colorHex: { type: Type.STRING },
              },
              required: ['name', 'kind', 'face', 'widthMm', 'depthMm', 'heightMm', 'offsetXMm', 'offsetZMm'],
            },
          },
          cutouts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                shape: { type: Type.STRING },
                face: { type: Type.STRING },
                partTarget: { type: Type.STRING },
                widthMm: { type: Type.NUMBER },
                heightMm: { type: Type.NUMBER },
                depthMm: { type: Type.NUMBER },
                offsetXMm: { type: Type.NUMBER },
                offsetYMm: { type: Type.NUMBER },
                offsetZMm: { type: Type.NUMBER },
                cornerRadiusMm: { type: Type.NUMBER },
                isThroughHole: { type: Type.BOOLEAN },
              },
              required: ['name', 'shape', 'face', 'widthMm', 'heightMm', 'offsetXMm', 'offsetZMm'],
            },
          },
          holeArrays: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                face: { type: Type.STRING },
                tierIndex: { type: Type.INTEGER },
                rows: { type: Type.INTEGER },
                cols: { type: Type.INTEGER },
                uSpan: { type: Type.NUMBER },
                vSpan: { type: Type.NUMBER },
                vOffset: { type: Type.NUMBER },
                holeRadiusRatio: { type: Type.NUMBER },
                holeColorHex: { type: Type.STRING },
              },
            },
          },
          summary: { type: Type.STRING },
        },
        required: [
          'isTechnicalDrawing',
          'title',
          'materialSpec',
          'assemblyMode',
          'bodyShape',
          'dimensionsMm',
          'wallThicknessMm',
          'cornerRadiusMm',
          'bodyColorHex',
          'bottomBase',
          'protrusions',
          'cutouts',
          'summary',
        ],
      },
    },
  );

  const raw = JSON.parse((response.text ?? '{}').trim()) as Partial<TechnicalDrawingSpec>;

  if (!raw.isTechnicalDrawing) {
    return {
      isTechnicalDrawing: false,
      rejectionReason:
        raw.rejectionReason ||
        'Gambar bukan gambar teknik CAD 2D. Unggah gambar teknik casing elektronik yang memiliki tampak proyeksi dan ukuran dimensi (mm).',
      title: 'Invalid Technical Drawing',
      materialSpec: '',
      assemblyMode: 'single_enclosure',
      bodyShape: 'rounded_rect',
      dimensionsMm: { width: 50, depth: 25, height: 15 },
      wallThicknessMm: 2,
      cornerRadiusMm: 3,
      edgeBevelMm: 0.6,
      bodyColorHex: '#2e3138',
      interiorColorHex: '#1b1d22',
      accentColorHex: '#dc3c1e',
      roughness: 0.5,
      metalness: 0.05,
      bottomBase: { heightMm: 15, isHollow: true, floorThicknessMm: 2 },
      protrusions: [],
      cutouts: [],
      holeArrays: [],
      summary: raw.rejectionReason || 'Not a valid 2D technical drawing.',
    };
  }

  const width = clampNum(raw.dimensionsMm?.width, 10, 500, 50);
  const depth = clampNum(raw.dimensionsMm?.depth, 10, 500, 25);
  const height = clampNum(raw.dimensionsMm?.height, 4, 300, 15);
  const wallThicknessMm = clampNum(raw.wallThicknessMm, 0.8, Math.min(width, depth) * 0.25, 2.0);
  const cornerRadiusMm = clampNum(raw.cornerRadiusMm, 0.5, Math.min(width, depth) * 0.45, 4.0);
  const edgeBevelMm = clampNum(raw.edgeBevelMm, 0.2, 3.0, 0.7);

  const matLower = String(raw.materialSpec || '').toLowerCase();
  const isElastomer = /rubber|elastomer|tpu|silicone|black/i.test(matLower);
  const isMetal = /alum|steel|brass|copper|metal/i.test(matLower);
  const defaultBodyHex = isElastomer ? '#272930' : isMetal ? '#c2c8d2' : '#e6e4de';
  let bodyColorHex = sanitizeHex(raw.bodyColorHex, defaultBodyHex);
  // Avoid accidentally sampling white paper as dark elastomer material
  if (/black|dark|charcoal/i.test(matLower) && /^#[d-f][0-9a-f][d-f][0-9a-f][d-f][0-9a-f]$/i.test(bodyColorHex)) {
    bodyColorHex = '#272930';
  }
  const interiorColorHex = sanitizeHex(raw.interiorColorHex, '#181a1f');
  const accentColorHex = sanitizeHex(raw.accentColorHex, bodyColorHex);

  const validAssemblies = new Set([
    'two_piece_shell',
    'single_enclosure',
    'stepped_din',
    'flanged_box',
  ]);
  const assemblyMode = validAssemblies.has(String(raw.assemblyMode))
    ? (raw.assemblyMode as TechnicalDrawingSpec['assemblyMode'])
    : raw.topCover?.enabled
      ? 'two_piece_shell'
      : 'single_enclosure';

  const validBodyShapes = new Set(['rounded_rect', 'stadium', 'chamfer_rect']);
  const bodyShape = validBodyShapes.has(String(raw.bodyShape))
    ? (raw.bodyShape as TechnicalDrawingSpec['bodyShape'])
    : 'rounded_rect';

  const topCoverEnabled =
    assemblyMode === 'two_piece_shell' || Boolean(raw.topCover?.enabled);
  const rawCoverH = clampNum(raw.topCover?.heightMm, 1.5, height * 0.8, height * 0.35);
  const rawBaseH = clampNum(
    raw.bottomBase?.heightMm,
    2.0,
    height,
    topCoverEnabled ? Math.max(3, height - rawCoverH) : height,
  );

  const topCover = topCoverEnabled
    ? {
        enabled: true,
        heightMm: rawCoverH,
        lipHeightMm: clampNum(raw.topCover?.lipHeightMm, 0.5, rawCoverH * 0.45, 1.2),
        recessedPanel:
          raw.topCover?.recessedPanel && Number(raw.topCover.recessedPanel.widthMm) > 2
            ? {
                widthMm: clampNum(raw.topCover.recessedPanel.widthMm, 4, width * 0.92, width * 0.45),
                depthMm: clampNum(raw.topCover.recessedPanel.depthMm, 4, depth * 0.9, depth * 0.72),
                depthOffsetMm: clampNum(raw.topCover.recessedPanel.depthOffsetMm, 0.2, 2.5, 0.7),
                offsetXMm: clampNum(raw.topCover.recessedPanel.offsetXMm, -width * 0.4, width * 0.4, 0),
                offsetZMm: clampNum(raw.topCover.recessedPanel.offsetZMm, -depth * 0.4, depth * 0.4, 0),
                cornerRadiusMm: clampNum(raw.topCover.recessedPanel.cornerRadiusMm, 0.4, 12, 2.2),
              }
            : undefined,
        embossedLabel:
          raw.topCover?.embossedLabel &&
          Array.isArray(raw.topCover.embossedLabel.lines) &&
          raw.topCover.embossedLabel.lines.length > 0
            ? (() => {
                const cleanedLines = raw.topCover.embossedLabel.lines
                  .slice(0, 6)
                  .map((s) => String(s).trim().slice(0, 32))
                  .filter(Boolean);
                const hasFlag = Boolean(raw.topCover.embossedLabel.hasFlagOrEmblem);
                const dedupedLines =
                  hasFlag &&
                  cleanedLines.length >= 3 &&
                  cleanedLines.slice(1).some((l) => l.toLowerCase() === cleanedLines[0].toLowerCase())
                    ? cleanedLines.slice(1)
                    : cleanedLines;
                return {
                  lines: dedupedLines.slice(0, 5),
                  widthMm: clampNum(raw.topCover.embossedLabel.widthMm, 4, width * 0.85, width * 0.4),
                  depthMm: clampNum(raw.topCover.embossedLabel.depthMm, 4, depth * 0.85, depth * 0.65),
                  heightMm: clampNum(raw.topCover.embossedLabel.heightMm, 0.2, 2.0, 0.55),
                  offsetXMm: clampNum(raw.topCover.embossedLabel.offsetXMm, -width * 0.4, width * 0.4, 0),
                  offsetZMm: clampNum(raw.topCover.embossedLabel.offsetZMm, -depth * 0.4, depth * 0.4, 0),
                  hasFlagOrEmblem: hasFlag,
                  emblemTopColorHex: sanitizeHex(raw.topCover.embossedLabel.emblemTopColorHex, '#e11d1d'),
                  emblemBottomColorHex: sanitizeHex(raw.topCover.embossedLabel.emblemBottomColorHex, '#f8fafc'),
                };
              })()
            : undefined,
      }
    : undefined;

  const validProtoKinds = new Set([
    'button_cylinder',
    'button_rect',
    'strap_loop',
    'mounting_ear',
    'boss_pillar',
    'embossed_badge',
    'din_clip',
  ]);
  const validAllFaces = new Set(['top', 'bottom', 'left', 'right', 'front', 'back']);

  const protrusions = (Array.isArray(raw.protrusions) ? raw.protrusions.slice(0, 20) : []).map(
    (p, idx) => {
      const cleanName = String(p.name || `Feature_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      const face = (validAllFaces.has(String(p.face))
        ? p.face
        : 'top') as TechnicalDrawingSpec['protrusions'][number]['face'];
      let kind = (validProtoKinds.has(String(p.kind))
        ? p.kind
        : 'boss_pillar') as TechnicalDrawingSpec['protrusions'][number]['kind'];

      const isSideWall = face === 'left' || face === 'right' || face === 'front' || face === 'back';
      if (isSideWall && /strap|loop|lanyard|slot/i.test(cleanName)) {
        kind = 'strap_loop';
      } else if (isSideWall && /ear|flange|lug|mount/i.test(cleanName)) {
        kind = 'mounting_ear';
      } else if (face === 'top' && kind === 'boss_pillar' && /button|btn|knob|switch|cap/i.test(cleanName)) {
        kind = 'button_cylinder';
      }

      return {
        name: cleanName,
        kind,
        face,
        partTarget: (p.partTarget === 'top_cover' || (topCoverEnabled && face === 'top')
          ? 'top_cover'
          : 'bottom_base') as 'top_cover' | 'bottom_base',
        widthMm: clampNum(p.widthMm, 1.0, width * 0.9, 6),
        depthMm: clampNum(p.depthMm, 1.0, depth * 0.95, 6),
        heightMm: clampNum(p.heightMm, 0.5, height * 1.5, 3),
        offsetXMm: clampNum(p.offsetXMm, -width, width, 0),
        offsetYMm: clampNum(p.offsetYMm, -height, height, 0),
        offsetZMm: clampNum(p.offsetZMm, -depth, depth, 0),
        slotHoleWidthMm:
          p.slotHoleWidthMm !== undefined ? clampNum(p.slotHoleWidthMm, 0.5, width * 0.5, 2.0) : undefined,
        slotHoleDepthMm:
          p.slotHoleDepthMm !== undefined ? clampNum(p.slotHoleDepthMm, 0.5, depth * 0.85, 8.0) : undefined,
        cornerRadiusMm:
          p.cornerRadiusMm !== undefined ? clampNum(p.cornerRadiusMm, 0.3, 12, 1.5) : undefined,
        colorHex: p.colorHex ? sanitizeHex(p.colorHex, bodyColorHex) : undefined,
      };
    },
  );

  const validCutShapes = new Set(['circle', 'rounded_rect', 'slot']);
  const cutouts = (Array.isArray(raw.cutouts) ? raw.cutouts.slice(0, 24) : []).map((c, idx) => ({
    name: String(c.name || `Cutout_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
    shape: (validCutShapes.has(String(c.shape))
      ? c.shape
      : 'rounded_rect') as TechnicalDrawingSpec['cutouts'][number]['shape'],
    face: (validAllFaces.has(String(c.face))
      ? c.face
      : 'front') as TechnicalDrawingSpec['cutouts'][number]['face'],
    partTarget: (c.partTarget === 'top_cover' ? 'top_cover' : 'bottom_base') as
      | 'top_cover'
      | 'bottom_base',
    widthMm: clampNum(c.widthMm, 1.0, Math.max(width, depth) * 0.85, 4.5),
    heightMm: clampNum(c.heightMm, 1.0, Math.max(height, depth) * 0.85, 3.0),
    depthMm: clampNum(c.depthMm, 0.5, wallThicknessMm * 3, wallThicknessMm),
    offsetXMm: clampNum(c.offsetXMm, -width * 0.45, width * 0.45, 0),
    offsetYMm: clampNum(c.offsetYMm, -height * 0.45, height * 0.45, 0),
    offsetZMm: clampNum(c.offsetZMm, -depth * 0.45, depth * 0.45, 0),
    cornerRadiusMm: c.cornerRadiusMm !== undefined ? clampNum(c.cornerRadiusMm, 0.2, 6, 0.6) : 0.6,
    isThroughHole: c.isThroughHole !== false,
  }));

  const validHoleFaces = new Set(['top', 'front', 'back', 'left', 'right']);
  const holeArrays = (Array.isArray(raw.holeArrays) ? raw.holeArrays.slice(0, 6) : []).map(
    (h, idx) => ({
      name: String(h.name || `Hole_Array_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
      face: (validHoleFaces.has(String(h.face)) ? h.face : 'top') as CasingBlueprint['holeArrays'][number]['face'],
      tierIndex: Math.max(0, Math.round(Number(h.tierIndex) || 0)),
      rows: Math.min(4, Math.max(1, Math.round(Number(h.rows) || 1))),
      cols: Math.min(20, Math.max(1, Math.round(Number(h.cols) || 4))),
      uSpan: clampNum(h.uSpan, 0.12, 0.9, 0.7),
      vSpan: clampNum(h.vSpan, 0.08, 0.9, 0.55),
      vOffset: clampNum(h.vOffset, -0.35, 0.35, 0),
      holeRadiusRatio: clampNum(h.holeRadiusRatio, 0.008, 0.08, 0.02),
      holeColorHex: sanitizeHex(h.holeColorHex, interiorColorHex),
    }),
  );

  return {
    isTechnicalDrawing: true,
    title: String(raw.title || 'Electronic Product Casing').slice(0, 100),
    materialSpec: String(raw.materialSpec || 'Industrial Polymer').slice(0, 100),
    assemblyMode,
    bodyShape,
    dimensionsMm: { width, depth, height },
    wallThicknessMm,
    cornerRadiusMm,
    edgeBevelMm,
    bodyColorHex,
    interiorColorHex,
    accentColorHex,
    roughness: clampNum(raw.roughness, 0.14, 0.88, isElastomer ? 0.72 : isMetal ? 0.28 : 0.42),
    metalness: clampNum(raw.metalness, 0.0, 0.92, isMetal ? 0.8 : 0.05),
    hasDinRailChannel: assemblyMode === 'stepped_din' && Boolean(raw.hasDinRailChannel),
    topCover,
    bottomBase: {
      heightMm: rawBaseH,
      isHollow: raw.bottomBase?.isHollow !== false,
      floorThicknessMm: clampNum(raw.bottomBase?.floorThicknessMm, 0.8, rawBaseH * 0.5, wallThicknessMm),
    },
    protrusions,
    cutouts,
    holeArrays,
    summary: String(
      raw.summary ||
        `${width}×${depth}×${height} mm ${String(raw.materialSpec || 'electronic casing')}`,
    ).slice(0, 220),
  };
}
