#!/usr/bin/env node
// Extract per-map minimaps for instance/dungeon/raid/BG maps that use the
// standard ADT tile grid (same projection as the 4 continents), stitch them to
// <mapId>.jpg, and emit a generated bounds file the renderer merges in.
//
// Maps whose minimaps are WMO-local (WMO\Dungeon\...) are intentionally skipped
// — they can't be georeferenced against in-world node coordinates. Those stay
// on the renderer's auto-fit fallback.
//
//   node scripts/extract-instance-maps.mjs --source "<Data dir>"

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import jpeg from 'jpeg-js';
import BLPFile from 'js-blp';
import { PNG } from 'pngjs';

const require = createRequire(import.meta.url);
const { MpqArchive } = require('stormlib-js');

const GRID = 64;
const ORIGIN_TILE = GRID / 2;                  // 32
const WORLD_UNITS_PER_TILE = 533.3333333333334;
const MIN_TILES = 4;                           // below this a stitch is meaningless
const QUALITY = 90;

// Continents already shipped as hand-tuned assets — don't overwrite them.
const SKIP_MAP_IDS = new Set([0, 1, 530, 571]);

const NODE_MAP_IDS = [
  30, 33, 34, 36, 43, 47, 48, 70, 90, 109, 129, 189, 209, 229, 230, 249, 269,
  289, 309, 329, 349, 369, 389, 409, 429, 449, 450, 469, 489, 509, 529, 531,
  532, 533, 534, 540, 542, 543, 544, 545, 546, 547, 548, 550, 552, 553, 554,
  555, 556, 557, 558, 559, 560, 562, 564, 565, 566, 568, 572, 574, 575, 576,
  578, 580, 585, 595, 599, 600, 601, 602, 603, 604, 607, 608, 609, 615, 616,
  617, 618, 619, 622, 623, 624, 628, 631, 632, 649, 650, 658, 668, 672, 673,
  718, 724,
];

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const DATA_DIR = arg('--source', process.argv[2]);
const OUT_DIR = path.resolve(arg('--output', path.resolve(process.cwd(), 'assets/maps')));
const BOUNDS_OUT = path.resolve(arg('--bounds', path.resolve(process.cwd(), 'renderer/scripts/utils/instance-bounds.generated.ts')));

if (!DATA_DIR) { console.error('Missing --source <Data dir>'); process.exit(1); }
fs.mkdirSync(OUT_DIR, { recursive: true });

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.mpq$/i.test(e.name)) out.push(p);
  }
  return out;
}
function extract(archive, names) {
  for (const n of names) { try { const b = archive.extractFile(n); if (b) return b; } catch {} }
  return null;
}
const TRS = ['textures\\Minimap\\md5translate.trs', 'textures/minimap/md5translate.trs'];
const MAPDBC = ['DBFilesClient\\Map.dbc', 'DBFilesClient/Map.dbc'];

function parseTrs(buf, into) {
  let dir = null;
  for (const raw of buf.toString('utf8').split(/\r?\n/)) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    if (line.trim().startsWith('dir: ')) { dir = line.trim().slice(5).trim(); if (!into.has(dir)) into.set(dir, new Map()); continue; }
    if (!dir) continue;
    // md5translate.trs is TAB-delimited: "<logical path>\t<md5 filename>".
    // The logical path can contain spaces (e.g. "Stratholme Raid\map37_24.blp"),
    // so we must NOT split on generic whitespace.
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const logicalPath = line.slice(0, tab).trim();
    const hashed = line.slice(tab + 1).trim();
    if (!logicalPath || !hashed) continue;
    const logical = logicalPath.replace(/\\/g, '/').split('/').pop();
    if (logical) into.get(dir).set(logical.toLowerCase(), hashed.toLowerCase());
  }
}
function parseMapDbc(buf) {
  if (buf.toString('ascii', 0, 4) !== 'WDBC') throw new Error('not a DBC');
  const recordCount = buf.readUInt32LE(4);
  const recordSize = buf.readUInt32LE(12);
  const stringSize = buf.readUInt32LE(16);
  const dataStart = 20;
  const stringStart = dataStart + recordCount * recordSize;
  const readStr = (off) => {
    let end = stringStart + off;
    while (end < stringStart + stringSize && buf[end] !== 0) end += 1;
    return buf.toString('utf8', stringStart + off, end);
  };
  const map = new Map();
  for (let i = 0; i < recordCount; i += 1) {
    const base = dataStart + i * recordSize;
    map.set(buf.readUInt32LE(base), readStr(buf.readUInt32LE(base + 4)));
  }
  return map;
}
const norm = (s) => s.replace(/[^a-z0-9]/gi, '').toLowerCase();
const tileCoords = (logical) => {
  const m = /^map(\d{1,3})_(\d{1,3})\.blp$/i.exec(logical);
  return m ? { tileX: +m[1], tileY: +m[2] } : null;
};
function decodeBlp(buf) {
  const blp = new BLPFile(buf);
  const px = blp.getPixels(0);
  return { width: blp.width, height: blp.height, data: Buffer.from(px.raw) };
}

// ── Load archives ──
console.log('Opening archives…');
const archives = walk(DATA_DIR);
const trsByDir = new Map();
let mapDbc = null;
const blpIndex = new Map();          // hashed name (lc) -> {archive, fileName}
const opened = [];
for (const ap of archives) {
  let a; try { a = MpqArchive.open(ap); } catch { continue; }
  opened.push(a);
  const trs = extract(a, TRS); if (trs) parseTrs(trs, trsByDir);
  const dbc = extract(a, MAPDBC);
  if (dbc) { try { const p = parseMapDbc(dbc); if (!mapDbc || p.size > mapDbc.size) mapDbc = p; } catch {} }
  let names; try { names = a.getFileList(); } catch { names = []; }
  for (const name of names) {
    if (/^textures[\\/]minimap[\\/][0-9a-f]{32}\.blp$/i.test(name)) {
      const key = name.split(/[\\/]/).pop().toLowerCase();
      if (!blpIndex.has(key)) blpIndex.set(key, { archive: a, fileName: name });
    }
  }
}
console.log(`  ${opened.length} archives, ${trsByDir.size} trs dirs, ${blpIndex.size} hashed tiles, Map.dbc ${mapDbc?.size ?? 0} rows`);

const trsNorm = new Map([...trsByDir.keys()].map((d) => [norm(d), d]));

function resolveDir(mapId) {
  const dir = mapDbc?.get(mapId);
  if (!dir) return null;
  if (trsByDir.has(dir)) return dir;
  return trsNorm.get(norm(dir)) ?? null;
}

// ── Stitch one map ──
function buildMap(mapId, dirName) {
  const tiles = trsByDir.get(dirName);
  const decoded = [];
  let minTileX = Infinity, minTileY = Infinity, maxTileX = -Infinity, maxTileY = -Infinity;
  for (const [logical, hashed] of tiles) {
    const co = tileCoords(logical);
    if (!co) continue;
    const ref = blpIndex.get(`${hashed}.blp`) || blpIndex.get(hashed);
    if (!ref) continue;
    let data; try { data = ref.archive.extractFile(ref.fileName); } catch { continue; }
    if (!data) continue;
    let img; try { img = decodeBlp(data); } catch { continue; }
    decoded.push({ ...co, ...img });
    minTileX = Math.min(minTileX, co.tileX); maxTileX = Math.max(maxTileX, co.tileX);
    minTileY = Math.min(minTileY, co.tileY); maxTileY = Math.max(maxTileY, co.tileY);
  }
  if (decoded.length < MIN_TILES) return { skipped: `only ${decoded.length} usable tiles` };

  const tw = decoded[0].width, th = decoded[0].height;
  if (decoded.some((t) => t.width !== tw || t.height !== th)) return { skipped: 'mixed tile sizes' };

  const W = (maxTileX - minTileX + 1) * tw;
  const H = (maxTileY - minTileY + 1) * th;
  const rgba = Buffer.alloc(W * H * 4, 0);
  for (const t of decoded) {
    const ox = (t.tileX - minTileX) * tw, oy = (t.tileY - minTileY) * th;
    for (let y = 0; y < th; y += 1) {
      const dy = oy + y; if (dy < 0 || dy >= H) continue;
      for (let x = 0; x < tw; x += 1) {
        const dx = ox + x; if (dx < 0 || dx >= W) continue;
        const si = (y * tw + x) * 4, di = (dy * W + dx) * 4;
        rgba[di] = t.data[si]; rgba[di + 1] = t.data[si + 1]; rgba[di + 2] = t.data[si + 2]; rgba[di + 3] = t.data[si + 3];
      }
    }
  }
  const enc = jpeg.encode({ data: rgba, width: W, height: H }, QUALITY);
  fs.writeFileSync(path.join(OUT_DIR, `${mapId}.jpg`), enc.data);

  const u = WORLD_UNITS_PER_TILE;
  return {
    width: W, height: H, tileCount: decoded.length,
    bounds: {
      locLeft:   (ORIGIN_TILE - minTileX) * u,
      locRight:  (ORIGIN_TILE - (maxTileX + 1)) * u,
      locTop:    (ORIGIN_TILE - minTileY) * u,
      locBottom: (ORIGIN_TILE - (maxTileY + 1)) * u,
      tileProjection: { gridSize: GRID, worldUnitsPerTile: u, minTileX, maxTileX, minTileY, maxTileY },
    },
  };
}

// ── Run ──
const generated = {};
const skipped = [];
for (const mapId of NODE_MAP_IDS) {
  if (SKIP_MAP_IDS.has(mapId)) continue;
  const dir = resolveDir(mapId);
  if (!dir) { skipped.push([mapId, 'no map dir']); continue; }
  if (/^wmo[\\/]/i.test(dir)) { skipped.push([mapId, `WMO-local (${dir})`]); continue; }
  const r = buildMap(mapId, dir);
  if (r.skipped) { skipped.push([mapId, `${dir}: ${r.skipped}`]); continue; }
  generated[mapId] = { dir, ...r };
  console.log(`  ✓ ${String(mapId).padStart(4)}  ${r.tileCount} tiles  ${r.width}x${r.height}  ${dir}`);
}
for (const a of opened) { try { a.close(); } catch {} }

// ── Emit bounds TS ──
const lines = [];
lines.push('// AUTO-GENERATED by scripts/extract-instance-maps.mjs — do not edit by hand.');
lines.push("import type { MapBounds } from './map-coords';");
lines.push('');
lines.push('export const INSTANCE_BOUNDS: Record<number, MapBounds> = {');
for (const id of Object.keys(generated).map(Number).sort((a, b) => a - b)) {
  const g = generated[id];
  const b = g.bounds;
  const p = b.tileProjection;
  lines.push(`  ${id}: {`);
  lines.push(`    label: ${JSON.stringify(g.dir)},`);
  lines.push(`    locLeft: ${b.locLeft.toFixed(1)}, locRight: ${b.locRight.toFixed(1)},`);
  lines.push(`    locTop: ${b.locTop.toFixed(1)}, locBottom: ${b.locBottom.toFixed(1)},`);
  lines.push(`    bgColor: '#11151d',`);
  lines.push(`    tileProjection: { gridSize: ${p.gridSize}, worldUnitsPerTile: ${p.worldUnitsPerTile}, minTileX: ${p.minTileX}, maxTileX: ${p.maxTileX}, minTileY: ${p.minTileY}, maxTileY: ${p.maxTileY} },`);
  lines.push(`  },`);
}
lines.push('};');
lines.push('');
fs.mkdirSync(path.dirname(BOUNDS_OUT), { recursive: true });
fs.writeFileSync(BOUNDS_OUT, lines.join('\n'));

console.log(`\nGenerated ${Object.keys(generated).length} maps → ${OUT_DIR}`);
console.log(`Bounds → ${BOUNDS_OUT}`);
console.log(`Skipped ${skipped.length}:`);
for (const [id, why] of skipped) console.log(`  ${String(id).padStart(4)}  ${why}`);
