import * as fs from 'fs';
import * as path from 'path';
import { CompareTravelNode, CompareTravelNodeLink, CompareTravelNodeDataset, CompareDatasetInfo, CompareTravelPathSet } from './types/electron';

// Regex for node value tuples: (id, 'name', map_id, x, y, z, linked)
// Name field is single-quoted and may contain colons, spaces, etc.
const NODE_TUPLE_RE = /\((\d+),\s*'([^']*)',\s*(-?\d+),\s*([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?),\s*(\d+|NULL)\)/g;

// Regex for link value tuples: (node_id, to_node_id, type, object, distance, swim_distance, extra_cost, calculated, max_creature_0, max_creature_1, max_creature_2)
const LINK_TUPLE_RE = /\((\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?),\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\)/g;

export function parseTravelNodes(filePath: string): CompareTravelNode[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const nodes: CompareTravelNode[] = [];

  let match: RegExpExecArray | null;
  NODE_TUPLE_RE.lastIndex = 0;
  while ((match = NODE_TUPLE_RE.exec(content)) !== null) {
    nodes.push({
      id: parseInt(match[1], 10),
      name: match[2],
      map_id: parseInt(match[3], 10),
      x: parseFloat(match[4]),
      y: parseFloat(match[5]),
      z: parseFloat(match[6]),
      linked: match[7] === 'NULL' ? 0 : parseInt(match[7], 10),
    });
  }

  return nodes;
}

export function parseTravelNodeLinks(filePath: string): CompareTravelNodeLink[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const links: CompareTravelNodeLink[] = [];

  let match: RegExpExecArray | null;
  LINK_TUPLE_RE.lastIndex = 0;
  while ((match = LINK_TUPLE_RE.exec(content)) !== null) {
    links.push({
      node_id: parseInt(match[1], 10),
      to_node_id: parseInt(match[2], 10),
      type: parseInt(match[3], 10),
      object: parseInt(match[4], 10),
      distance: parseFloat(match[5]),
      swim_distance: parseFloat(match[6]),
      extra_cost: parseFloat(match[7]),
      calculated: parseInt(match[8], 10),
      max_creature_0: parseInt(match[9], 10),
      max_creature_1: parseInt(match[10], 10),
      max_creature_2: parseInt(match[11], 10),
    });
  }

  return links;
}

// Regex for path value tuples: (node_id, to_node_id, nr, map_id, x, y, z)
const PATH_TUPLE_RE = /\((\d+),\s*(\d+),\s*(\d+),\s*(-?\d+),\s*([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?)\)/g;

export function parseTravelNodePaths(filePath: string): CompareTravelPathSet {
  const content = fs.readFileSync(filePath, 'utf-8');
  const paths: CompareTravelPathSet = {};

  let match: RegExpExecArray | null;
  PATH_TUPLE_RE.lastIndex = 0;
  while ((match = PATH_TUPLE_RE.exec(content)) !== null) {
    const nodeId = parseInt(match[1], 10);
    const toNodeId = parseInt(match[2], 10);
    const key = `${nodeId}-${toNodeId}`;
    if (!paths[key]) paths[key] = [];
    paths[key].push({
      map_id: parseInt(match[4], 10),
      x: parseFloat(match[5]),
      y: parseFloat(match[6]),
      z: parseFloat(match[7]),
    });
  }

  return paths;
}

export function parsePathsFromDirectory(dirPath: string): CompareTravelPathSet {
  const pathFile = findPathFile(dirPath);
  return pathFile ? parseTravelNodePaths(pathFile) : {};
}

function findNodeFile(dirPath: string): string | null {
  const candidates = ['playerbots_travelnode.sql', 'table-playerbots_travelnode.sql'];
  for (const name of candidates) {
    const full = path.join(dirPath, name);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function findLinkFile(dirPath: string): string | null {
  const candidates = ['playerbots_travelnode_link.sql', 'table-playerbots_travelnode_link.sql'];
  for (const name of candidates) {
    const full = path.join(dirPath, name);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function findPathFile(dirPath: string): string | null {
  const candidates = ['playerbots_travelnode_path.sql', 'table-playerbots_travelnode_path.sql'];
  for (const name of candidates) {
    const full = path.join(dirPath, name);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

export function parseDatasetDirectory(dirPath: string): CompareTravelNodeDataset {
  const name = path.basename(dirPath);
  const nodeFile = findNodeFile(dirPath);
  const linkFile = findLinkFile(dirPath);

  return {
    name,
    nodes: nodeFile ? parseTravelNodes(nodeFile) : [],
    links: linkFile ? parseTravelNodeLinks(linkFile) : [],
  };
}

/** Inspect a single arbitrary directory and report which travel-node files it contains. */
export function inspectDatasetDirectory(dirPath: string): CompareDatasetInfo {
  return {
    name: path.basename(dirPath),
    path: dirPath,
    hasNodes: findNodeFile(dirPath) !== null,
    hasLinks: findLinkFile(dirPath) !== null,
    hasPaths: findPathFile(dirPath) !== null,
  };
}

export function discoverDatasets(baseDir: string): CompareDatasetInfo[] {
  if (!fs.existsSync(baseDir)) return [];

  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const datasets: CompareDatasetInfo[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dirPath = path.join(baseDir, entry.name);
    datasets.push({
      name: entry.name,
      path: dirPath,
      hasNodes: findNodeFile(dirPath) !== null,
      hasLinks: findLinkFile(dirPath) !== null,
      hasPaths: findPathFile(dirPath) !== null,
    });
  }

  return datasets;
}
