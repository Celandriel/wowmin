// Validate extracted instance bounds against real node coordinates.
// For each generated map, what fraction of its travel nodes land inside the
// stitched minimap tile rectangle? ~100% => correct georeferencing.
import fs from 'node:fs';
import path from 'node:path';

const U = 533.3333333333334;
const ORIGIN = 32;

const boundsTs = fs.readFileSync(path.resolve('renderer/scripts/utils/instance-bounds.generated.ts'), 'utf8');
const bounds = new Map();
const re = /(\d+):\s*\{[^}]*?tileProjection:\s*\{[^}]*?minTileX:\s*(\d+),\s*maxTileX:\s*(\d+),\s*minTileY:\s*(\d+),\s*maxTileY:\s*(\d+)/gs;
let m;
while ((m = re.exec(boundsTs))) {
  bounds.set(+m[1], { minTileX: +m[2], maxTileX: +m[3], minTileY: +m[4], maxTileY: +m[5] });
}

const sql = fs.readFileSync(path.resolve('sql export/Original/playerbots_travelnode.sql'), 'utf8');
// (id, 'name', mapid, x, y, z, linked)
const rowRe = /\(\s*\d+\s*,\s*'(?:[^'\\]|\\.)*'\s*,\s*(\d+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g;
const byMap = new Map();
let r;
while ((r = rowRe.exec(sql))) {
  const mapId = +r[1], x = +r[2], y = +r[3];
  if (!byMap.has(mapId)) byMap.set(mapId, []);
  byMap.get(mapId).push({ x, y });
}

console.log('mapId  nodes  inside%   (tileX range vs node range)');
const ids = [...bounds.keys()].sort((a, b) => a - b);
let worst = [];
for (const id of ids) {
  const b = bounds.get(id);
  const nodes = byMap.get(id) || [];
  if (!nodes.length) { console.log(`${String(id).padStart(5)}  (no nodes in export)`); continue; }
  let inside = 0;
  let nMinTX = Infinity, nMaxTX = -Infinity, nMinTY = Infinity, nMaxTY = -Infinity;
  for (const n of nodes) {
    const tx = ORIGIN - n.y / U;
    const ty = ORIGIN - n.x / U;
    nMinTX = Math.min(nMinTX, tx); nMaxTX = Math.max(nMaxTX, tx);
    nMinTY = Math.min(nMinTY, ty); nMaxTY = Math.max(nMaxTY, ty);
    if (tx >= b.minTileX && tx <= b.maxTileX + 1 && ty >= b.minTileY && ty <= b.maxTileY + 1) inside += 1;
  }
  const pct = Math.round((inside / nodes.length) * 100);
  const flag = pct < 90 ? '  <-- CHECK' : '';
  console.log(`${String(id).padStart(5)}  ${String(nodes.length).padStart(4)}   ${String(pct).padStart(4)}%   img[${b.minTileX}-${b.maxTileX},${b.minTileY}-${b.maxTileY}] node[${nMinTX.toFixed(0)}-${nMaxTX.toFixed(0)},${nMinTY.toFixed(0)}-${nMaxTY.toFixed(0)}]${flag}`);
  if (pct < 90) worst.push([id, pct]);
}
console.log(`\n${ids.length} maps checked, ${worst.length} below 90% inside.`);
