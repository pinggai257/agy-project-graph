import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';

export type StatusPreset = 'default' | 'root' | 'urgent' | 'active' | 'done' | 'frozen';
export type NodeStatus = StatusPreset | 'custom';
export type RgbaTuple = [number, number, number, number];

export const COLOR_PRESETS: Record<StatusPreset, RgbaTuple> = {
  default: [0, 0, 0, 0],
  root: [74, 48, 118, 1],
  urgent: [145, 36, 44, 1],
  active: [140, 88, 22, 1],
  done: [28, 102, 68, 1],
  frozen: [48, 60, 86, 1],
};

const ROW_STEP = 96;
const NODE_H = 76;
const COL_GAP = 140;
const GROUP_GAP = 36;

export interface GraphNode {
  id: string;
  stageIndex: number;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: RgbaTuple;
  status: NodeStatus;
  detailsText: string;
  hasDetails: boolean;
  parentId: string | null;
  childrenIds: string[];
  path: string[];
}

export interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  text: string;
  lineType: string;
  color: RgbaTuple;
}

export interface GraphDocument {
  filePath: string;
  fileName: string;
  mtimeMs: number;
  version: string;
  nodeCount: number;
  edgeCount: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface PrgArchive {
  entries: Record<string, unknown>;
  rawEntries: Record<string, Uint8Array>;
}

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

class MsgPackExt {
  readonly type: number;
  readonly data: Uint8Array;
  constructor(type: number, data: Uint8Array) {
    this.type = type;
    this.data = data;
  }
}

class MsgPackDecoder {
  private pos = 0;
  private readonly view: DataView;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get offset(): number {
    return this.pos;
  }

  private ensure(n: number): void {
    if (this.pos + n > this.data.byteLength) {
      throw new Error(`Unexpected MsgPack EOF at ${this.pos}/${this.data.byteLength}`);
    }
  }

  private readByte(): number {
    this.ensure(1);
    return this.data[this.pos++];
  }

  private readBytes(n: number): Uint8Array {
    this.ensure(n);
    const slice = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return slice;
  }

  private readUint16(): number {
    this.ensure(2);
    const v = this.view.getUint16(this.pos, false);
    this.pos += 2;
    return v;
  }

  private readUint32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.pos, false);
    this.pos += 4;
    return v;
  }

  private readUint64(): number {
    this.ensure(8);
    const hi = this.view.getUint32(this.pos, false);
    const lo = this.view.getUint32(this.pos + 4, false);
    this.pos += 8;
    return hi * 4294967296 + lo;
  }

  private readInt8(): number {
    this.ensure(1);
    const v = this.view.getInt8(this.pos);
    this.pos += 1;
    return v;
  }

  private readInt16(): number {
    this.ensure(2);
    const v = this.view.getInt16(this.pos, false);
    this.pos += 2;
    return v;
  }

  private readInt32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.pos, false);
    this.pos += 4;
    return v;
  }

  private readInt64(): number {
    this.ensure(8);
    const hi = this.view.getInt32(this.pos, false);
    const lo = this.view.getUint32(this.pos + 4, false);
    this.pos += 8;
    return hi * 4294967296 + lo;
  }

  private readFloat32(): number {
    this.ensure(4);
    const v = this.view.getFloat32(this.pos, false);
    this.pos += 4;
    return v;
  }

  private readFloat64(): number {
    this.ensure(8);
    const v = this.view.getFloat64(this.pos, false);
    this.pos += 8;
    return v;
  }

  private readStr(len: number): string {
    return textDecoder.decode(this.readBytes(len));
  }

  private readArray(len: number): unknown[] {
    const out: unknown[] = new Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = this.unpack();
    }
    return out;
  }

  private readMap(len: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (let i = 0; i < len; i++) {
      const k = this.unpack();
      const v = this.unpack();
      out[String(k)] = v;
    }
    return out;
  }

  unpack(): unknown {
    const b = this.readByte();
    if (b <= 0x7f) return b;
    if (b >= 0x80 && b <= 0x8f) return this.readMap(b & 0x0f);
    if (b >= 0x90 && b <= 0x9f) return this.readArray(b & 0x0f);
    if (b >= 0xa0 && b <= 0xbf) return this.readStr(b & 0x1f);
    if (b >= 0xe0) return b - 256;

    switch (b) {
      case 0xc0:
        return null;
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4:
        return new Uint8Array(this.readBytes(this.readByte()));
      case 0xc5:
        return new Uint8Array(this.readBytes(this.readUint16()));
      case 0xc6:
        return new Uint8Array(this.readBytes(this.readUint32()));
      case 0xc7: {
        const len = this.readByte();
        const type = this.readInt8();
        return new MsgPackExt(type, new Uint8Array(this.readBytes(len)));
      }
      case 0xc8: {
        const len = this.readUint16();
        const type = this.readInt8();
        return new MsgPackExt(type, new Uint8Array(this.readBytes(len)));
      }
      case 0xc9: {
        const len = this.readUint32();
        const type = this.readInt8();
        return new MsgPackExt(type, new Uint8Array(this.readBytes(len)));
      }
      case 0xca:
        return this.readFloat32();
      case 0xcb:
        return this.readFloat64();
      case 0xcc:
        return this.readByte();
      case 0xcd:
        return this.readUint16();
      case 0xce:
        return this.readUint32();
      case 0xcf:
        return this.readUint64();
      case 0xd0:
        return this.readInt8();
      case 0xd1:
        return this.readInt16();
      case 0xd2:
        return this.readInt32();
      case 0xd3:
        return this.readInt64();
      case 0xd4:
        return new MsgPackExt(this.readInt8(), new Uint8Array(this.readBytes(1)));
      case 0xd5:
        return new MsgPackExt(this.readInt8(), new Uint8Array(this.readBytes(2)));
      case 0xd6:
        return new MsgPackExt(this.readInt8(), new Uint8Array(this.readBytes(4)));
      case 0xd7:
        return new MsgPackExt(this.readInt8(), new Uint8Array(this.readBytes(8)));
      case 0xd8:
        return new MsgPackExt(this.readInt8(), new Uint8Array(this.readBytes(16)));
      case 0xd9:
        return this.readStr(this.readByte());
      case 0xda:
        return this.readStr(this.readUint16());
      case 0xdb:
        return this.readStr(this.readUint32());
      case 0xdc:
        return this.readArray(this.readUint16());
      case 0xdd:
        return this.readArray(this.readUint32());
      case 0xde:
        return this.readMap(this.readUint16());
      case 0xdf:
        return this.readMap(this.readUint32());
      default:
        throw new Error(`Unsupported MsgPack tag 0x${b.toString(16)} at pos ${this.pos - 1}`);
    }
  }
}

export function decodeMsgPack(data: Uint8Array): unknown {
  const decoder = new MsgPackDecoder(data);
  const value = decoder.unpack();
  if (decoder.offset !== data.byteLength) {
    throw new Error(`Trailing MsgPack bytes: ${decoder.offset}/${data.byteLength}`);
  }
  return value;
}

function encodeValue(val: unknown, chunks: Uint8Array[]): void {
  if (val === null || val === undefined) {
    chunks.push(Uint8Array.of(0xc0));
    return;
  }
  if (typeof val === 'boolean') {
    chunks.push(Uint8Array.of(val ? 0xc3 : 0xc2));
    return;
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val) && Number.isSafeInteger(val)) {
      if (val >= 0 && val <= 0x7f) {
        chunks.push(Uint8Array.of(val));
        return;
      }
      if (val >= -32 && val < 0) {
        chunks.push(Uint8Array.of(val & 0xff));
        return;
      }
      if (val >= 0 && val <= 0xff) {
        chunks.push(Uint8Array.of(0xcc, val));
        return;
      }
      if (val >= 0 && val <= 0xffff) {
        const buf = new Uint8Array(3);
        buf[0] = 0xcd;
        new DataView(buf.buffer).setUint16(1, val, false);
        chunks.push(buf);
        return;
      }
      if (val >= 0 && val <= 0xffffffff) {
        const buf = new Uint8Array(5);
        buf[0] = 0xce;
        new DataView(buf.buffer).setUint32(1, val, false);
        chunks.push(buf);
        return;
      }
      if (val >= -128 && val <= 127) {
        const buf = new Uint8Array(2);
        buf[0] = 0xd0;
        new DataView(buf.buffer).setInt8(1, val);
        chunks.push(buf);
        return;
      }
      if (val >= -32768 && val <= 32767) {
        const buf = new Uint8Array(3);
        buf[0] = 0xd1;
        new DataView(buf.buffer).setInt16(1, val, false);
        chunks.push(buf);
        return;
      }
      if (val >= -2147483648 && val <= 2147483647) {
        const buf = new Uint8Array(5);
        buf[0] = 0xd2;
        new DataView(buf.buffer).setInt32(1, val, false);
        chunks.push(buf);
        return;
      }
    }
    const buf = new Uint8Array(9);
    buf[0] = 0xcb;
    new DataView(buf.buffer).setFloat64(1, val, false);
    chunks.push(buf);
    return;
  }
  if (typeof val === 'string') {
    const bytes = textEncoder.encode(val);
    const n = bytes.byteLength;
    if (n <= 31) {
      chunks.push(Uint8Array.of(0xa0 | n), bytes);
    } else if (n <= 0xff) {
      chunks.push(Uint8Array.of(0xd9, n), bytes);
    } else if (n <= 0xffff) {
      const hdr = new Uint8Array(3);
      hdr[0] = 0xda;
      new DataView(hdr.buffer).setUint16(1, n, false);
      chunks.push(hdr, bytes);
    } else {
      const hdr = new Uint8Array(5);
      hdr[0] = 0xdb;
      new DataView(hdr.buffer).setUint32(1, n, false);
      chunks.push(hdr, bytes);
    }
    return;
  }
  if (val instanceof Uint8Array) {
    const n = val.byteLength;
    if (n <= 0xff) {
      chunks.push(Uint8Array.of(0xc4, n), val);
    } else if (n <= 0xffff) {
      const hdr = new Uint8Array(3);
      hdr[0] = 0xc5;
      new DataView(hdr.buffer).setUint16(1, n, false);
      chunks.push(hdr, val);
    } else {
      const hdr = new Uint8Array(5);
      hdr[0] = 0xc6;
      new DataView(hdr.buffer).setUint32(1, n, false);
      chunks.push(hdr, val);
    }
    return;
  }
  if (val instanceof MsgPackExt) {
    const n = val.data.byteLength;
    const typeByte = val.type & 0xff;
    if (n === 1) chunks.push(Uint8Array.of(0xd4, typeByte), val.data);
    else if (n === 2) chunks.push(Uint8Array.of(0xd5, typeByte), val.data);
    else if (n === 4) chunks.push(Uint8Array.of(0xd6, typeByte), val.data);
    else if (n === 8) chunks.push(Uint8Array.of(0xd7, typeByte), val.data);
    else if (n === 16) chunks.push(Uint8Array.of(0xd8, typeByte), val.data);
    else if (n <= 0xff) chunks.push(Uint8Array.of(0xc7, n, typeByte), val.data);
    else if (n <= 0xffff) {
      const hdr = new Uint8Array(4);
      hdr[0] = 0xc8;
      new DataView(hdr.buffer).setUint16(1, n, false);
      hdr[3] = typeByte;
      chunks.push(hdr, val.data);
    } else {
      const hdr = new Uint8Array(6);
      hdr[0] = 0xc9;
      new DataView(hdr.buffer).setUint32(1, n, false);
      hdr[5] = typeByte;
      chunks.push(hdr, val.data);
    }
    return;
  }
  if (Array.isArray(val)) {
    const n = val.length;
    if (n <= 15) {
      chunks.push(Uint8Array.of(0x90 | n));
    } else if (n <= 0xffff) {
      const hdr = new Uint8Array(3);
      hdr[0] = 0xdc;
      new DataView(hdr.buffer).setUint16(1, n, false);
      chunks.push(hdr);
    } else {
      const hdr = new Uint8Array(5);
      hdr[0] = 0xdd;
      new DataView(hdr.buffer).setUint32(1, n, false);
      chunks.push(hdr);
    }
    for (const item of val) {
      encodeValue(item, chunks);
    }
    return;
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    const n = entries.length;
    if (n <= 15) {
      chunks.push(Uint8Array.of(0x80 | n));
    } else if (n <= 0xffff) {
      const hdr = new Uint8Array(3);
      hdr[0] = 0xde;
      new DataView(hdr.buffer).setUint16(1, n, false);
      chunks.push(hdr);
    } else {
      const hdr = new Uint8Array(5);
      hdr[0] = 0xdf;
      new DataView(hdr.buffer).setUint32(1, n, false);
      chunks.push(hdr);
    }
    for (const [k, v] of entries) {
      encodeValue(k, chunks);
      encodeValue(v, chunks);
    }
    return;
  }
  throw new TypeError(`Unsupported MsgPack type: ${typeof val}`);
}

export function encodeMsgPack(val: unknown): Uint8Array {
  const chunks: Uint8Array[] = [];
  encodeValue(val, chunks);
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export function readPrgArchive(filePath: string): PrgArchive {
  const raw = fs.readFileSync(filePath);
  const rawEntries = unzipSync(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
  const entries: Record<string, unknown> = {};
  for (const [name, bytes] of Object.entries(rawEntries)) {
    if (name.endsWith('.msgpack')) {
      entries[name] = decodeMsgPack(bytes);
    }
  }
  return { entries, rawEntries };
}

export function writePrgArchive(
  filePath: string,
  stage: unknown[],
  archive?: PrgArchive,
  backup = true,
): void {
  const stageBytes = encodeMsgPack(stage);
  // Verify MsgPack round-trip before touching disk
  const verified = decodeMsgPack(stageBytes);
  if (!Array.isArray(verified) || verified.length !== stage.length) {
    throw new Error('MsgPack round-trip verification failed for stage.msgpack');
  }

  const zipPayload: Record<string, Uint8Array> = {};
  if (archive) {
    for (const [name, bytes] of Object.entries(archive.rawEntries)) {
      zipPayload[name] = bytes;
    }
  }
  zipPayload['stage.msgpack'] = stageBytes;
  if (!zipPayload['tags.msgpack']) {
    zipPayload['tags.msgpack'] = encodeMsgPack([]);
  }
  if (!zipPayload['reference.msgpack']) {
    zipPayload['reference.msgpack'] = encodeMsgPack({ sections: {}, files: [] });
  }
  if (!zipPayload['metadata.msgpack']) {
    zipPayload['metadata.msgpack'] = encodeMsgPack({ version: '2.2.0' });
  }

  const zipped = zipSync(zipPayload, { level: 6 });

  if (backup && fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, `${filePath}.bak`);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, zipped);
}

export function detectStatus(color: RgbaTuple): NodeStatus {
  const [r, g, b, a] = color;
  if (a === 0) return 'default';
  for (const [preset, [pr, pg, pb, pa]] of Object.entries(COLOR_PRESETS) as [
    StatusPreset,
    RgbaTuple,
  ][]) {
    if (pa > 0 && Math.abs(r - pr) <= 4 && Math.abs(g - pg) <= 4 && Math.abs(b - pb) <= 4) {
      return preset;
    }
  }
  return 'custom';
}

function extractColor(raw: unknown): RgbaTuple {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return [
      Number(obj.r ?? 0),
      Number(obj.g ?? 0),
      Number(obj.b ?? 0),
      Number(obj.a ?? 0),
    ];
  }
  return [0, 0, 0, 0];
}

export function extractDetailsText(details: unknown): string {
  if (!details) return '';
  if (typeof details === 'string') return details.trim();
  if (!Array.isArray(details)) return '';

  const walkInline = (node: unknown): string => {
    if (typeof node === 'string') return node;
    if (!node || typeof node !== 'object') return '';
    const obj = node as Record<string, unknown>;
    if (typeof obj.text === 'string') {
      let t = obj.text;
      if (obj.code && t) t = `\`${t}\``;
      if (obj.bold && t) t = `**${t}**`;
      if (obj.italic && t) t = `*${t}*`;
      if (obj.strikethrough && t) t = `~~${t}~~`;
      return t;
    }
    if (Array.isArray(obj.children)) {
      return obj.children.map(walkInline).join('');
    }
    return '';
  };

  const lines: string[] = [];
  for (const block of details) {
    if (typeof block === 'string') {
      lines.push(block);
      continue;
    }
    if (!block || typeof block !== 'object') continue;
    const obj = block as Record<string, unknown>;
    const bType = typeof obj.type === 'string' ? obj.type.toLowerCase() : 'p';
    const text = walkInline(obj);
    if (bType === 'h1' && text) lines.push(`# ${text}`);
    else if (bType === 'h2' && text) lines.push(`## ${text}`);
    else if (bType === 'h3' && text) lines.push(`### ${text}`);
    else if (bType === 'blockquote' && text) lines.push(`> ${text}`);
    else if ((bType === 'code_block' || bType === 'code') && text) {
      lines.push('```', text, '```');
    } else if ((bType === 'li' || bType === 'list_item') && text) {
      lines.push(`- ${text}`);
    } else {
      lines.push(text);
    }
  }
  return lines.join('\n').trim();
}

export function textToSlateDetails(text: string): unknown[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(/\r?\n/).map((line) => ({
    type: 'p',
    children: [{ text: line }],
  }));
}

export function estimateNodeSize(text: string): { width: number; height: number } {
  const lines = (text || '').split(/\r?\n/);
  let maxW = 100;
  for (const line of lines) {
    let w = 28;
    for (const ch of line) {
      w += ch.charCodeAt(0) > 127 ? 32 : 18;
    }
    if (w > maxW) maxW = w;
  }
  const height = Math.max(NODE_H, lines.length * 36 + 40);
  return { width: Math.round(maxW * 100) / 100, height };
}

function parseStageRefIndex(ref: unknown): number | null {
  if (!ref || typeof ref !== 'object') return null;
  const raw = (ref as Record<string, unknown>)['$'];
  if (typeof raw !== 'string') return null;
  const parsed = Number.parseInt(raw.replace(/^\/+/, ''), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function loadGraphDocument(filePath: string): GraphDocument {
  const resolved = path.resolve(filePath);
  const stat = fs.statSync(resolved);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];
  const meta = (archive.entries['metadata.msgpack'] as Record<string, unknown>) ?? {};
  const version = typeof meta.version === 'string' ? meta.version : '2.2.0';

  const nodeByStageIdx = new Map<number, GraphNode>();
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  for (let idx = 0; idx < stage.length; idx++) {
    const item = stage[idx];
    if (!item || typeof item !== 'object' || item._ !== 'TextNode') continue;
    const text = typeof item.text === 'string' ? item.text : '';
    const est = estimateNodeSize(text);

    let x = 0;
    let y = idx * ROW_STEP;
    let width = est.width;
    let height = est.height;

    const box = item.collisionBox as Record<string, unknown> | undefined;
    const shapes = Array.isArray(box?.shapes) ? (box.shapes as Record<string, unknown>[]) : [];
    const rect = shapes[0];
    if (rect && typeof rect === 'object') {
      const loc = rect.location as Record<string, unknown> | undefined;
      const size = rect.size as Record<string, unknown> | undefined;
      if (loc && typeof loc.x === 'number' && typeof loc.y === 'number') {
        x = loc.x;
        y = loc.y;
      }
      if (size && typeof size.x === 'number' && typeof size.y === 'number') {
        width = Math.max(60, size.x);
        height = Math.max(44, size.y);
      }
    }

    const color = extractColor(item.color);
    const detailsText = extractDetailsText(item.details);
    const id = typeof item.uuid === 'string' && item.uuid ? item.uuid : `stage-${idx}`;

    const node: GraphNode = {
      id,
      stageIndex: idx,
      text,
      x,
      y,
      width,
      height,
      color,
      status: detectStatus(color),
      detailsText,
      hasDetails: detailsText.length > 0,
      parentId: null,
      childrenIds: [],
      path: [text],
    };
    nodeByStageIdx.set(idx, node);
    nodes.push(node);
  }

  for (let idx = 0; idx < stage.length; idx++) {
    const item = stage[idx];
    if (!item || typeof item !== 'object') continue;
    if (item._ !== 'LineEdge' && item._ !== 'CubicCatmullRomSplineEdge') continue;
    const assoc = Array.isArray(item.associationList) ? item.associationList : [];
    if (assoc.length < 2) continue;
    const srcIdx = parseStageRefIndex(assoc[0]);
    const dstIdx = parseStageRefIndex(assoc[1]);
    if (srcIdx === null || dstIdx === null) continue;
    const src = nodeByStageIdx.get(srcIdx);
    const dst = nodeByStageIdx.get(dstIdx);
    if (!src || !dst) continue;

    if (!dst.parentId && src.id !== dst.id) {
      dst.parentId = src.id;
    }
    if (!src.childrenIds.includes(dst.id)) {
      src.childrenIds.push(dst.id);
    }

    edges.push({
      id: typeof item.uuid === 'string' && item.uuid ? item.uuid : `edge-${idx}`,
      sourceId: src.id,
      targetId: dst.id,
      text: typeof item.text === 'string' ? item.text : '',
      lineType: typeof item.lineType === 'string' ? item.lineType : 'solid',
      color: extractColor(item.color),
    });
  }

  // Compute ancestor paths safely (guarding against cycles)
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  for (const node of nodes) {
    const chain: string[] = [];
    const seen = new Set<string>();
    let cur: GraphNode | undefined = node;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.push(cur.text);
      cur = cur.parentId ? nodeById.get(cur.parentId) : undefined;
    }
    node.path = chain.reverse();
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }
  if (!Number.isFinite(minX)) {
    minX = -200;
    minY = -150;
    maxX = 200;
    maxY = 150;
  }

  return {
    filePath: resolved,
    fileName: path.basename(resolved),
    mtimeMs: stat.mtimeMs,
    version,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes,
    edges,
    bounds: { minX, minY, maxX, maxY },
  };
}

function findTargetNodeIndex(stage: Record<string, unknown>[], query: string): number {
  const q = query.trim();
  const textNodes: { idx: number; uuid: string; text: string }[] = [];
  for (let i = 0; i < stage.length; i++) {
    const item = stage[i];
    if (item && typeof item === 'object' && item._ === 'TextNode') {
      textNodes.push({
        idx: i,
        uuid: typeof item.uuid === 'string' ? item.uuid : `stage-${i}`,
        text: typeof item.text === 'string' ? item.text : '',
      });
    }
  }

  const byUuid = textNodes.find((n) => n.uuid === q || `stage-${n.idx}` === q);
  if (byUuid) return byUuid.idx;

  const exact = textNodes.find((n) => n.text.trim() === q);
  if (exact) return exact.idx;

  const qLower = q.toLowerCase();
  const ciExact = textNodes.find((n) => n.text.trim().toLowerCase() === qLower);
  if (ciExact) return ciExact.idx;

  const partials = textNodes.filter((n) => n.text.toLowerCase().includes(qLower));
  if (partials.length === 1) return partials[0].idx;
  if (partials.length > 1) {
    const preview = partials
      .slice(0, 6)
      .map((p) => `"${p.text}" (${p.uuid})`)
      .join(', ');
    throw new Error(`Ambiguous node match for "${query}". Matches: ${preview}`);
  }
  throw new Error(`Node not found for "${query}".`);
}

interface LayoutNode {
  stageIdx: number;
  width: number;
  height: number;
  x: number;
  y: number;
  subtreeH: number;
  children: LayoutNode[];
}

function layoutStageInPlace(stage: Record<string, unknown>[]): void {
  const textIndices: number[] = [];
  const childrenMap = new Map<number, number[]>();
  const hasParent = new Set<number>();

  for (let i = 0; i < stage.length; i++) {
    const item = stage[i];
    if (item && typeof item === 'object' && item._ === 'TextNode') {
      textIndices.push(i);
      childrenMap.set(i, []);
    }
  }

  for (const item of stage) {
    if (!item || typeof item !== 'object') continue;
    if (item._ !== 'LineEdge' && item._ !== 'CubicCatmullRomSplineEdge') continue;
    const assoc = Array.isArray(item.associationList) ? item.associationList : [];
    if (assoc.length < 2) continue;
    const src = parseStageRefIndex(assoc[0]);
    const dst = parseStageRefIndex(assoc[1]);
    if (src === null || dst === null || src === dst) continue;
    if (childrenMap.has(src) && childrenMap.has(dst) && !hasParent.has(dst)) {
      childrenMap.get(src)!.push(dst);
      hasParent.add(dst);
    }
  }

  const visited = new Set<number>();
  const buildTree = (idx: number): LayoutNode => {
    visited.add(idx);
    const item = stage[idx];
    const text = typeof item.text === 'string' ? item.text : '';
    const est = estimateNodeSize(text);
    const children: LayoutNode[] = [];
    for (const c of childrenMap.get(idx) ?? []) {
      if (!visited.has(c)) children.push(buildTree(c));
    }
    return {
      stageIdx: idx,
      width: est.width,
      height: est.height,
      x: 0,
      y: 0,
      subtreeH: ROW_STEP,
      children,
    };
  };

  const roots: LayoutNode[] = [];
  for (const idx of textIndices) {
    if (!hasParent.has(idx) && !visited.has(idx)) {
      roots.push(buildTree(idx));
    }
  }
  for (const idx of textIndices) {
    if (!visited.has(idx)) {
      roots.push(buildTree(idx));
    }
  }

  const measure = (n: LayoutNode): number => {
    const ownStep = Math.max(ROW_STEP, n.height + 20);
    if (n.children.length === 0) {
      n.subtreeH = ownStep;
      return n.subtreeH;
    }
    let total = 0;
    for (let i = 0; i < n.children.length; i++) {
      const c = n.children[i];
      total += measure(c);
      if (i < n.children.length - 1 && c.children.length > 0) {
        total += GROUP_GAP;
      }
    }
    n.subtreeH = Math.max(ownStep, total);
    return n.subtreeH;
  };

  const place = (n: LayoutNode, x: number, yTop: number): void => {
    n.x = x;
    if (n.children.length === 0) {
      n.y = yTop + (n.subtreeH - n.height) / 2;
      return;
    }
    let curY = yTop;
    const childCenters: number[] = [];
    for (let i = 0; i < n.children.length; i++) {
      const c = n.children[i];
      place(c, x + n.width + COL_GAP, curY);
      childCenters.push(c.y + c.height / 2);
      curY += c.subtreeH;
      if (i < n.children.length - 1 && c.children.length > 0) {
        curY += GROUP_GAP;
      }
    }
    const mid = (childCenters[0] + childCenters[childCenters.length - 1]) / 2;
    n.y = mid - n.height / 2;
  };

  const applyCoords = (n: LayoutNode): void => {
    const item = stage[n.stageIdx];
    item.collisionBox = {
      _: 'CollisionBox',
      shapes: [
        {
          _: 'Rectangle',
          location: { _: 'Vector', x: Math.round(n.x * 100) / 100, y: Math.round(n.y * 100) / 100 },
          size: { _: 'Vector', x: n.width, y: n.height },
        },
      ],
    };
    for (const c of n.children) applyCoords(c);
  };

  const heights = roots.map(measure);
  let curY = -heights.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < roots.length; i++) {
    place(roots[i], -100, curY);
    applyCoords(roots[i]);
    curY += heights[i] + GROUP_GAP * 2;
  }
}

export function updateNodeInPrg(
  filePath: string,
  nodeTextOrId: string,
  updates: {
    status?: StatusPreset;
    text?: string;
    detailsText?: string;
    autoLayout?: boolean;
  },
): { doc: GraphDocument; updatedNode: GraphNode } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const targetIdx = findTargetNodeIndex(stage, nodeTextOrId);
  const nodeObj = stage[targetIdx];

  if (updates.status !== undefined) {
    const [r, g, b, a] = COLOR_PRESETS[updates.status] ?? COLOR_PRESETS.default;
    nodeObj.color = { _: 'Color', r, g, b, a };
  }
  if (updates.text !== undefined && updates.text.trim()) {
    nodeObj.text = updates.text.trim();
  }
  if (updates.detailsText !== undefined) {
    nodeObj.details = textToSlateDetails(updates.detailsText);
  }

  if (updates.autoLayout) {
    layoutStageInPlace(stage);
  }

  writePrgArchive(resolved, stage, archive, true);
  const doc = loadGraphDocument(resolved);
  const targetUuid = typeof nodeObj.uuid === 'string' ? nodeObj.uuid : `stage-${targetIdx}`;
  const updatedNode =
    doc.nodes.find((n) => n.id === targetUuid) ??
    doc.nodes.find((n) => n.stageIndex === targetIdx)!;
  return { doc, updatedNode };
}

export function batchUpdateNodeStatusesInPrg(
  filePath: string,
  items: { nodeTextOrId: string; status: StatusPreset }[],
  autoLayout = false,
): { doc: GraphDocument; updatedNodes: GraphNode[] } {
  if (items.length === 0) {
    throw new Error('At least one node update item is required.');
  }
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const targetUuids: string[] = [];
  for (const item of items) {
    const targetIdx = findTargetNodeIndex(stage, item.nodeTextOrId);
    const nodeObj = stage[targetIdx];
    const [r, g, b, a] = COLOR_PRESETS[item.status] ?? COLOR_PRESETS.default;
    nodeObj.color = { _: 'Color', r, g, b, a };
    const uid = typeof nodeObj.uuid === 'string' && nodeObj.uuid ? nodeObj.uuid : `stage-${targetIdx}`;
    targetUuids.push(uid);
  }

  if (autoLayout) {
    layoutStageInPlace(stage);
  }

  writePrgArchive(resolved, stage, archive, true);
  const doc = loadGraphDocument(resolved);
  const idSet = new Set(targetUuids);
  const updatedNodes = doc.nodes.filter((n) => idSet.has(n.id));
  return { doc, updatedNodes };
}

export function batchAddChildNodesInPrg(
  filePath: string,
  items: {
    parent: string;
    text: string;
    status?: StatusPreset;
    detailsText?: string;
    edgeText?: string;
  }[],
): { doc: GraphDocument; createdNodes: GraphNode[] } {
  if (items.length === 0) {
    throw new Error('At least one child node item is required.');
  }
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const createdUuids: string[] = [];
  for (const item of items) {
    const parentIdx = findTargetNodeIndex(stage, item.parent);
    const cleanText = item.text.trim();
    if (!cleanText) throw new Error('Child node text must not be empty.');
    const status = item.status ?? 'default';
    const [r, g, b, a] = COLOR_PRESETS[status] ?? COLOR_PRESETS.default;
    const est = estimateNodeSize(cleanText);
    const newUuid = crypto.randomUUID();
    const newIdx = stage.length;

    stage.push({
      _: 'TextNode',
      details: item.detailsText ? textToSlateDetails(item.detailsText) : [],
      uuid: newUuid,
      text: cleanText,
      collisionBox: {
        _: 'CollisionBox',
        shapes: [
          {
            _: 'Rectangle',
            location: { _: 'Vector', x: 0, y: 0 },
            size: { _: 'Vector', x: est.width, y: est.height },
          },
        ],
      },
      color: { _: 'Color', r, g, b, a },
      fontScaleLevel: 0,
      sizeAdjust: 'auto',
    });

    stage.push({
      _: 'LineEdge',
      associationList: [{ $: `/${parentIdx}` }, { $: `/${newIdx}` }],
      color: { _: 'Color', r: 0, g: 0, b: 0, a: 0 },
      targetRectangleRate: { _: 'Vector', x: 0.01, y: 0.5 },
      sourceRectangleRate: { _: 'Vector', x: 0.99, y: 0.5 },
      uuid: crypto.randomUUID(),
      text: item.edgeText ?? '',
      lineType: 'solid',
    });

    createdUuids.push(newUuid);
  }

  layoutStageInPlace(stage);
  writePrgArchive(resolved, stage, archive, true);
  const doc = loadGraphDocument(resolved);
  const idSet = new Set(createdUuids);
  const createdNodes = doc.nodes.filter((n) => idSet.has(n.id));
  return { doc, createdNodes };
}

export function addChildNodeInPrg(
  filePath: string,
  parentTextOrId: string,
  text: string,
  status: StatusPreset = 'default',
  detailsText?: string,
  edgeText = '',
): { doc: GraphDocument; createdNode: GraphNode; parentNode: GraphNode } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const parentIdx = findTargetNodeIndex(stage, parentTextOrId);
  const cleanText = text.trim();
  if (!cleanText) {
    throw new Error('Child node text must not be empty.');
  }

  const [r, g, b, a] = COLOR_PRESETS[status] ?? COLOR_PRESETS.default;
  const est = estimateNodeSize(cleanText);
  const newUuid = crypto.randomUUID();
  const newIdx = stage.length;

  stage.push({
    _: 'TextNode',
    details: detailsText ? textToSlateDetails(detailsText) : [],
    uuid: newUuid,
    text: cleanText,
    collisionBox: {
      _: 'CollisionBox',
      shapes: [
        {
          _: 'Rectangle',
          location: { _: 'Vector', x: 0, y: 0 },
          size: { _: 'Vector', x: est.width, y: est.height },
        },
      ],
    },
    color: { _: 'Color', r, g, b, a },
    fontScaleLevel: 0,
    sizeAdjust: 'auto',
  });

  stage.push({
    _: 'LineEdge',
    associationList: [{ $: `/${parentIdx}` }, { $: `/${newIdx}` }],
    color: { _: 'Color', r: 0, g: 0, b: 0, a: 0 },
    targetRectangleRate: { _: 'Vector', x: 0.01, y: 0.5 },
    sourceRectangleRate: { _: 'Vector', x: 0.99, y: 0.5 },
    uuid: crypto.randomUUID(),
    text: edgeText,
    lineType: 'solid',
  });

  layoutStageInPlace(stage);
  writePrgArchive(resolved, stage, archive, true);

  const doc = loadGraphDocument(resolved);
  const createdNode = doc.nodes.find((n) => n.id === newUuid)!;
  const parentUuid =
    typeof stage[parentIdx].uuid === 'string'
      ? (stage[parentIdx].uuid as string)
      : `stage-${parentIdx}`;
  const parentNode = doc.nodes.find((n) => n.id === parentUuid)!;
  return { doc, createdNode, parentNode };
}

export function autoLayoutPrg(filePath: string): GraphDocument {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];
  layoutStageInPlace(stage);
  writePrgArchive(resolved, stage, archive, true);
  return loadGraphDocument(resolved);
}

export function createNewPrg(
  filePath: string,
  rootText = '新项目规划',
  initialChildren: string[] = ['阶段 1：目标与调研', '阶段 2：核心实现', '阶段 3：验证与发布'],
): GraphDocument {
  const resolved = path.resolve(filePath);
  const stage: Record<string, unknown>[] = [];
  const rootEst = estimateNodeSize(rootText);
  const [rr, rg, rb, ra] = COLOR_PRESETS.root;

  stage.push({
    _: 'TextNode',
    details: [],
    uuid: crypto.randomUUID(),
    text: rootText.trim() || '新项目规划',
    collisionBox: {
      _: 'CollisionBox',
      shapes: [
        {
          _: 'Rectangle',
          location: { _: 'Vector', x: -100, y: 0 },
          size: { _: 'Vector', x: rootEst.width, y: rootEst.height },
        },
      ],
    },
    color: { _: 'Color', r: rr, g: rg, b: rb, a: ra },
    fontScaleLevel: 0,
    sizeAdjust: 'auto',
  });

  const childStatuses: StatusPreset[] = ['urgent', 'active', 'default'];
  initialChildren.forEach((childText, idx) => {
    const clean = childText.trim();
    if (!clean) return;
    const est = estimateNodeSize(clean);
    const [r, g, b, a] = COLOR_PRESETS[childStatuses[idx % childStatuses.length]];
    const childIdx = stage.length;
    stage.push({
      _: 'TextNode',
      details: [],
      uuid: crypto.randomUUID(),
      text: clean,
      collisionBox: {
        _: 'CollisionBox',
        shapes: [
          {
            _: 'Rectangle',
            location: { _: 'Vector', x: 180, y: idx * ROW_STEP },
            size: { _: 'Vector', x: est.width, y: est.height },
          },
        ],
      },
      color: { _: 'Color', r, g, b, a },
      fontScaleLevel: 0,
      sizeAdjust: 'auto',
    });
    stage.push({
      _: 'LineEdge',
      associationList: [{ $: '/0' }, { $: `/${childIdx}` }],
      color: { _: 'Color', r: 0, g: 0, b: 0, a: 0 },
      targetRectangleRate: { _: 'Vector', x: 0.01, y: 0.5 },
      sourceRectangleRate: { _: 'Vector', x: 0.99, y: 0.5 },
      uuid: crypto.randomUUID(),
      text: '',
      lineType: 'solid',
    });
  });

  layoutStageInPlace(stage);
  writePrgArchive(resolved, stage, undefined, false);
  return loadGraphDocument(resolved);
}

export function moveNodeInPrg(
  filePath: string,
  nodeTextOrId: string,
  x: number,
  y: number,
): { doc: GraphDocument; movedNode: GraphNode } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const targetIdx = findTargetNodeIndex(stage, nodeTextOrId);
  const nodeObj = stage[targetIdx];
  const text = typeof nodeObj.text === 'string' ? nodeObj.text : '';
  const est = estimateNodeSize(text);

  let width = est.width;
  let height = est.height;
  const box = nodeObj.collisionBox as Record<string, unknown> | undefined;
  const shapes = Array.isArray(box?.shapes) ? (box.shapes as Record<string, unknown>[]) : [];
  const rect = shapes[0];
  if (rect && typeof rect === 'object') {
    const size = rect.size as Record<string, unknown> | undefined;
    if (size && typeof size.x === 'number' && typeof size.y === 'number') {
      width = size.x;
      height = size.y;
    }
  }

  nodeObj.collisionBox = {
    _: 'CollisionBox',
    shapes: [
      {
        _: 'Rectangle',
        location: { _: 'Vector', x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 },
        size: { _: 'Vector', x: width, y: height },
      },
    ],
  };

  writePrgArchive(resolved, stage, archive, true);
  const doc = loadGraphDocument(resolved);
  const targetUuid = typeof nodeObj.uuid === 'string' ? nodeObj.uuid : `stage-${targetIdx}`;
  const movedNode =
    doc.nodes.find((n) => n.id === targetUuid) ??
    doc.nodes.find((n) => n.stageIndex === targetIdx)!;
  return { doc, movedNode };
}

export function deleteNodeInPrg(
  filePath: string,
  nodeTextOrId: string,
  deleteSubtree = false,
): { doc: GraphDocument; deletedCount: number; deletedText: string } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const textNodeIndices: number[] = [];
  for (let i = 0; i < stage.length; i++) {
    if (stage[i] && typeof stage[i] === 'object' && stage[i]._ === 'TextNode') {
      textNodeIndices.push(i);
    }
  }

  const targetIdx = findTargetNodeIndex(stage, nodeTextOrId);
  const deletedText = typeof stage[targetIdx].text === 'string' ? (stage[targetIdx].text as string) : '';

  // Build adjacency to find descendants if deleting subtree
  const childrenMap = new Map<number, number[]>();
  for (const item of stage) {
    if (!item || typeof item !== 'object') continue;
    if (item._ !== 'LineEdge' && item._ !== 'CubicCatmullRomSplineEdge') continue;
    const assoc = Array.isArray(item.associationList) ? item.associationList : [];
    if (assoc.length < 2) continue;
    const src = parseStageRefIndex(assoc[0]);
    const dst = parseStageRefIndex(assoc[1]);
    if (src !== null && dst !== null) {
      const list = childrenMap.get(src) ?? [];
      list.push(dst);
      childrenMap.set(src, list);
    }
  }

  const toRemove = new Set<number>([targetIdx]);
  if (deleteSubtree) {
    const queue = [targetIdx];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const c of childrenMap.get(cur) ?? []) {
        if (!toRemove.has(c)) {
          toRemove.add(c);
          queue.push(c);
        }
      }
    }
  }

  // Guard: never allow emptying the entire graph (triggers Project Graph boundary shake!)
  const remainingNodes = textNodeIndices.filter((i) => !toRemove.has(i));
  if (remainingNodes.length === 0) {
    throw new Error('PROTECTED_LAST_NODE: 不能删除最后一个节点，图谱至少需要保留 1 个节点。');
  }

  // Filter out removed nodes and any edges referencing removed nodes, then remap stage indices!
  const keptOldIndices: number[] = [];
  const oldToNew = new Map<number, number>();

  for (let i = 0; i < stage.length; i++) {
    if (toRemove.has(i)) continue;
    const item = stage[i];
    if (
      item &&
      typeof item === 'object' &&
      (item._ === 'LineEdge' || item._ === 'CubicCatmullRomSplineEdge')
    ) {
      const assoc = Array.isArray(item.associationList) ? item.associationList : [];
      const referencesRemoved = assoc.some((ref) => {
        const idx = parseStageRefIndex(ref);
        return idx !== null && toRemove.has(idx);
      });
      if (referencesRemoved) continue;
    }
    oldToNew.set(i, keptOldIndices.length);
    keptOldIndices.push(i);
  }

  const remapRef = (val: unknown): unknown => {
    if (!val || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(remapRef);
    const obj = val as Record<string, unknown>;
    if (typeof obj.$ === 'string' && /^\/\d+$/.test(obj.$)) {
      const oldIdx = Number.parseInt(obj.$.slice(1), 10);
      const newIdx = oldToNew.get(oldIdx);
      if (newIdx !== undefined) return { $: `/${newIdx}` };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = remapRef(v);
    }
    return out;
  };

  const newStage = keptOldIndices.map((oldIdx) => remapRef(stage[oldIdx]) as Record<string, unknown>);
  writePrgArchive(resolved, newStage, archive, true);
  return {
    doc: loadGraphDocument(resolved),
    deletedCount: toRemove.size,
    deletedText,
  };
}

export function undoPrgFromBackup(filePath: string): GraphDocument {
  const resolved = path.resolve(filePath);
  const bakPath = `${resolved}.bak`;
  if (!fs.existsSync(bakPath)) {
    throw new Error('NO_BACKUP: 当前文件没有可撤销的 .bak 备份记录。');
  }
  const currentBytes = fs.readFileSync(resolved);
  const bakBytes = fs.readFileSync(bakPath);
  // Swap .prg and .prg.bak so pressing undo again cleanly toggles (redo!)
  fs.writeFileSync(resolved, bakBytes);
  fs.writeFileSync(bakPath, currentBytes);
  return loadGraphDocument(resolved);
}

function remapStageAfterRemoval(
  stage: Record<string, unknown>[],
  removedIndices: Set<number>,
): Record<string, unknown>[] {
  const keptOldIndices: number[] = [];
  const oldToNew = new Map<number, number>();

  for (let i = 0; i < stage.length; i++) {
    if (removedIndices.has(i)) continue;
    const item = stage[i];
    if (
      item &&
      typeof item === 'object' &&
      (item._ === 'LineEdge' || item._ === 'CubicCatmullRomSplineEdge')
    ) {
      const assoc = Array.isArray(item.associationList) ? item.associationList : [];
      const referencesRemoved = assoc.some((ref) => {
        const idx = parseStageRefIndex(ref);
        return idx !== null && removedIndices.has(idx);
      });
      if (referencesRemoved) continue;
    }
    oldToNew.set(i, keptOldIndices.length);
    keptOldIndices.push(i);
  }

  const remapRef = (val: unknown): unknown => {
    if (!val || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(remapRef);
    const obj = val as Record<string, unknown>;
    if (typeof obj.$ === 'string' && /^\/\d+$/.test(obj.$)) {
      const oldIdx = Number.parseInt(obj.$.slice(1), 10);
      const newIdx = oldToNew.get(oldIdx);
      if (newIdx !== undefined) return { $: `/${newIdx}` };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = remapRef(v);
    }
    return out;
  };

  return keptOldIndices.map((oldIdx) => remapRef(stage[oldIdx]) as Record<string, unknown>);
}

export function batchUpdateNodesInPrg(
  filePath: string,
  updates: {
    nodeIds?: string[];
    status?: StatusPreset;
    positions?: { id: string; x: number; y: number }[];
  },
): { doc: GraphDocument; updatedCount: number } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  let updatedCount = 0;

  if (updates.status !== undefined && Array.isArray(updates.nodeIds) && updates.nodeIds.length > 0) {
    const [r, g, b, a] = COLOR_PRESETS[updates.status] ?? COLOR_PRESETS.default;
    const idSet = new Set(updates.nodeIds);
    for (let i = 0; i < stage.length; i++) {
      const item = stage[i];
      if (!item || typeof item !== 'object' || item._ !== 'TextNode') continue;
      const uid = typeof item.uuid === 'string' && item.uuid ? item.uuid : `stage-${i}`;
      if (idSet.has(uid)) {
        item.color = { _: 'Color', r, g, b, a };
        updatedCount++;
      }
    }
  }

  if (Array.isArray(updates.positions) && updates.positions.length > 0) {
    const posMap = new Map(updates.positions.map((p) => [p.id, p]));
    for (let i = 0; i < stage.length; i++) {
      const item = stage[i];
      if (!item || typeof item !== 'object' || item._ !== 'TextNode') continue;
      const uid = typeof item.uuid === 'string' && item.uuid ? item.uuid : `stage-${i}`;
      const pos = posMap.get(uid);
      if (!pos) continue;
      const text = typeof item.text === 'string' ? item.text : '';
      const est = estimateNodeSize(text);
      let width = est.width;
      let height = est.height;
      const box = item.collisionBox as Record<string, unknown> | undefined;
      const shapes = Array.isArray(box?.shapes) ? (box.shapes as Record<string, unknown>[]) : [];
      const rect = shapes[0];
      if (rect && typeof rect === 'object') {
        const size = rect.size as Record<string, unknown> | undefined;
        if (size && typeof size.x === 'number' && typeof size.y === 'number') {
          width = size.x;
          height = size.y;
        }
      }
      item.collisionBox = {
        _: 'CollisionBox',
        shapes: [
          {
            _: 'Rectangle',
            location: {
              _: 'Vector',
              x: Math.round(pos.x * 100) / 100,
              y: Math.round(pos.y * 100) / 100,
            },
            size: { _: 'Vector', x: width, y: height },
          },
        ],
      };
      updatedCount++;
    }
  }

  if (updatedCount > 0) {
    writePrgArchive(resolved, stage, archive, true);
  }
  return { doc: loadGraphDocument(resolved), updatedCount };
}

export function batchDeleteNodesInPrg(
  filePath: string,
  nodeIds: string[],
): { doc: GraphDocument; deletedCount: number } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const idSet = new Set(nodeIds);
  const toRemove = new Set<number>();
  let totalTextNodes = 0;

  for (let i = 0; i < stage.length; i++) {
    const item = stage[i];
    if (!item || typeof item !== 'object' || item._ !== 'TextNode') continue;
    totalTextNodes++;
    const uid = typeof item.uuid === 'string' && item.uuid ? item.uuid : `stage-${i}`;
    if (idSet.has(uid)) toRemove.add(i);
  }

  if (toRemove.size === 0) {
    return { doc: loadGraphDocument(resolved), deletedCount: 0 };
  }
  if (totalTextNodes - toRemove.size <= 0) {
    throw new Error('PROTECTED_LAST_NODE: 不能删光所有节点，图谱至少需要保留 1 个节点。');
  }

  const newStage = remapStageAfterRemoval(stage, toRemove);
  writePrgArchive(resolved, newStage, archive, true);
  return { doc: loadGraphDocument(resolved), deletedCount: toRemove.size };
}

export function addEdgeInPrg(
  filePath: string,
  sourceId: string,
  targetId: string,
  edgeText = '',
): { doc: GraphDocument; edgeId: string } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const srcIdx = findTargetNodeIndex(stage, sourceId);
  const dstIdx = findTargetNodeIndex(stage, targetId);
  if (srcIdx === dstIdx) {
    throw new Error('Cannot connect a node to itself.');
  }

  // Prevent duplicate edge in same direction
  for (const item of stage) {
    if (!item || typeof item !== 'object') continue;
    if (item._ !== 'LineEdge' && item._ !== 'CubicCatmullRomSplineEdge') continue;
    const assoc = Array.isArray(item.associationList) ? item.associationList : [];
    if (assoc.length < 2) continue;
    if (parseStageRefIndex(assoc[0]) === srcIdx && parseStageRefIndex(assoc[1]) === dstIdx) {
      throw new Error('EDGE_EXISTS: 这两个节点之间已经存在连线了。');
    }
  }

  const edgeId = crypto.randomUUID();
  stage.push({
    _: 'LineEdge',
    associationList: [{ $: `/${srcIdx}` }, { $: `/${dstIdx}` }],
    color: { _: 'Color', r: 0, g: 0, b: 0, a: 0 },
    targetRectangleRate: { _: 'Vector', x: 0.01, y: 0.5 },
    sourceRectangleRate: { _: 'Vector', x: 0.99, y: 0.5 },
    uuid: edgeId,
    text: edgeText,
    lineType: 'solid',
  });

  writePrgArchive(resolved, stage, archive, true);
  return { doc: loadGraphDocument(resolved), edgeId };
}

export function deleteEdgesInPrg(
  filePath: string,
  edgeIds: string[],
): { doc: GraphDocument; deletedCount: number } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const idSet = new Set(edgeIds);
  const toRemove = new Set<number>();
  for (let i = 0; i < stage.length; i++) {
    const item = stage[i];
    if (!item || typeof item !== 'object') continue;
    if (item._ !== 'LineEdge' && item._ !== 'CubicCatmullRomSplineEdge') continue;
    const uid = typeof item.uuid === 'string' && item.uuid ? item.uuid : `edge-${i}`;
    if (idSet.has(uid)) toRemove.add(i);
  }

  if (toRemove.size === 0) {
    return { doc: loadGraphDocument(resolved), deletedCount: 0 };
  }

  const newStage = remapStageAfterRemoval(stage, toRemove);
  writePrgArchive(resolved, newStage, archive, true);
  return { doc: loadGraphDocument(resolved), deletedCount: toRemove.size };
}

export function bladeCutInPrg(
  filePath: string,
  nodeIds: string[],
  edgeIds: string[],
): { doc: GraphDocument; deletedNodes: number; deletedEdges: number } {
  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const nodeIdSet = new Set(nodeIds);
  const edgeIdSet = new Set(edgeIds);
  const toRemove = new Set<number>();

  let totalTextNodes = 0;
  let removedTextNodes = 0;
  let removedExplicitEdges = 0;

  for (let i = 0; i < stage.length; i++) {
    const item = stage[i];
    if (!item || typeof item !== 'object') continue;
    if (item._ === 'TextNode') {
      totalTextNodes++;
      const uid = typeof item.uuid === 'string' && item.uuid ? item.uuid : `stage-${i}`;
      if (nodeIdSet.has(uid)) {
        toRemove.add(i);
        removedTextNodes++;
      }
    } else if (item._ === 'LineEdge' || item._ === 'CubicCatmullRomSplineEdge') {
      const uid = typeof item.uuid === 'string' && item.uuid ? item.uuid : `edge-${i}`;
      if (edgeIdSet.has(uid)) {
        toRemove.add(i);
        removedExplicitEdges++;
      }
    }
  }

  if (removedTextNodes > 0 && totalTextNodes - removedTextNodes <= 0) {
    throw new Error('PROTECTED_LAST_NODE: 不能把最后一个节点也切掉，图谱至少保留 1 个节点！');
  }

  if (toRemove.size === 0) {
    return { doc: loadGraphDocument(resolved), deletedNodes: 0, deletedEdges: 0 };
  }

  const newStage = remapStageAfterRemoval(stage, toRemove);
  writePrgArchive(resolved, newStage, archive, true);
  return {
    doc: loadGraphDocument(resolved),
    deletedNodes: removedTextNodes,
    deletedEdges: removedExplicitEdges,
  };
}

export function exportGraphToMarkdown(doc: GraphDocument): string {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const roots = doc.nodes.filter((n) => !n.parentId);
  const visited = new Set<string>();
  const lines: string[] = [];

  const statusEmoji: Record<NodeStatus, string> = {
    root: '',
    urgent: '🔴 ',
    active: '🟠 ',
    done: '✅ ',
    frozen: '❄️ ',
    default: '',
    custom: '',
  };

  const walk = (node: GraphNode, depth: number): void => {
    if (visited.has(node.id)) return;
    visited.add(node.id);

    const prefix = statusEmoji[node.status] ?? '';
    const cleanTitle = node.text.replace(/\r?\n/g, ' ');
    if (depth === 0) {
      if (lines.length > 0) lines.push('');
      lines.push(`# ${prefix}${cleanTitle}`);
    } else {
      const indent = '  '.repeat(depth - 1);
      const check = node.status === 'done' ? '[x] ' : '';
      lines.push(`${indent}- ${check}${prefix}${cleanTitle}`);
    }

    if (node.detailsText) {
      const noteIndent = depth === 0 ? '> ' : `${'  '.repeat(depth)}> `;
      for (const noteLine of node.detailsText.split(/\r?\n/)) {
        lines.push(`${noteIndent}${noteLine}`);
      }
    }

    for (const cid of node.childrenIds) {
      const child = byId.get(cid);
      if (child) walk(child, depth + 1);
    }
  };

  for (const r of roots) walk(r, 0);
  for (const n of doc.nodes) {
    if (!visited.has(n.id)) walk(n, 0);
  }
  return lines.join('\n').trim() + '\n';
}

interface ParsedMdNode {
  text: string;
  status: StatusPreset;
  detailsLines: string[];
  children: ParsedMdNode[];
  level: number;
}

function parseMarkdownOutline(markdown: string): ParsedMdNode[] {
  const roots: ParsedMdNode[] = [];
  const stack: ParsedMdNode[] = [];
  let lastNode: ParsedMdNode | null = null;
  let inFence = false;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      if (lastNode) lastNode.detailsLines.push(rawLine);
      continue;
    }
    if (inFence) {
      if (lastNode) lastNode.detailsLines.push(rawLine);
      continue;
    }
    if (!trimmed) continue;

    // Blockquote lines attach as notes to the preceding node
    if (trimmed.startsWith('>') && lastNode) {
      lastNode.detailsLines.push(trimmed.replace(/^>\s?/, ''));
      continue;
    }

    let level = -1;
    let text = '';
    let status: StatusPreset = 'default';

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    const bulletMatch = rawLine.match(/^(\s*)(?:[-*+]|\d+\.)\s+(.+)$/);

    if (headingMatch) {
      level = headingMatch[1].length - 1; // # -> 0, ## -> 1, ...
      text = headingMatch[2].trim();
      if (level === 0) status = 'root';
    } else if (bulletMatch) {
      const indentSpaces = bulletMatch[1].replace(/\t/g, '  ').length;
      let baseHeadingLevel: number | undefined;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].level < 100) {
          baseHeadingLevel = stack[i].level;
          break;
        }
      }
      const headingOffset = baseHeadingLevel !== undefined ? baseHeadingLevel + 1 : 0;
      level = 100 + Math.floor(indentSpaces / 2) + headingOffset;
      text = bulletMatch[2].trim();
    } else if (lastNode) {
      lastNode.detailsLines.push(trimmed);
      continue;
    } else {
      level = 0;
      text = trimmed;
    }

    // Parse optional task checkbox / semantic status markers
    const doneBox = text.match(/^\[[xX]\]\s+(.+)$/);
    const todoBox = text.match(/^\[\s\]\s+(.+)$/);
    if (doneBox) {
      status = 'done';
      text = doneBox[1].trim();
    } else if (todoBox) {
      status = 'active';
      text = todoBox[1].trim();
    }

    if (text.startsWith('🔴 ')) {
      status = 'urgent';
      text = text.slice(2).trim();
    } else if (text.startsWith('🟠 ')) {
      status = 'active';
      text = text.slice(2).trim();
    } else if (text.startsWith('✅ ')) {
      status = 'done';
      text = text.slice(2).trim();
    } else if (text.startsWith('❄️ ')) {
      status = 'frozen';
      text = text.slice(2).trim();
    }

    const node: ParsedMdNode = { text, status, detailsLines: [], children: [], level };
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
    lastNode = node;
  }

  return roots;
}

export function importMarkdownIntoPrg(
  filePath: string,
  markdown: string,
  parentTextOrId?: string,
): { doc: GraphDocument; createdNodes: GraphNode[] } {
  const forest = parseMarkdownOutline(markdown);
  if (forest.length === 0) {
    throw new Error('Markdown content did not contain any valid headings or list items.');
  }

  const resolved = path.resolve(filePath);
  const archive = readPrgArchive(resolved);
  const stage = Array.isArray(archive.entries['stage.msgpack'])
    ? (archive.entries['stage.msgpack'] as Record<string, unknown>[])
    : [];

  const rootParentIdx =
    parentTextOrId && parentTextOrId.trim()
      ? findTargetNodeIndex(stage, parentTextOrId.trim())
      : null;

  const createdUuids: string[] = [];

  const emitNode = (n: ParsedMdNode, parentIdx: number | null): void => {
    const idx = stage.length;
    const uid = crypto.randomUUID();
    const [r, g, b, a] = COLOR_PRESETS[n.status] ?? COLOR_PRESETS.default;
    const est = estimateNodeSize(n.text);
    const detailsText = n.detailsLines.join('\n').trim();

    stage.push({
      _: 'TextNode',
      details: detailsText ? textToSlateDetails(detailsText) : [],
      uuid: uid,
      text: n.text,
      collisionBox: {
        _: 'CollisionBox',
        shapes: [
          {
            _: 'Rectangle',
            location: { _: 'Vector', x: 0, y: 0 },
            size: { _: 'Vector', x: est.width, y: est.height },
          },
        ],
      },
      color: { _: 'Color', r, g, b, a },
      fontScaleLevel: 0,
      sizeAdjust: 'auto',
    });

    if (parentIdx !== null) {
      stage.push({
        _: 'LineEdge',
        associationList: [{ $: `/${parentIdx}` }, { $: `/${idx}` }],
        color: { _: 'Color', r: 0, g: 0, b: 0, a: 0 },
        targetRectangleRate: { _: 'Vector', x: 0.01, y: 0.5 },
        sourceRectangleRate: { _: 'Vector', x: 0.99, y: 0.5 },
        uuid: crypto.randomUUID(),
        text: '',
        lineType: 'solid',
      });
    }

    createdUuids.push(uid);
    for (const c of n.children) {
      emitNode(c, idx);
    }
  };

  for (const r of forest) {
    emitNode(r, rootParentIdx);
  }

  layoutStageInPlace(stage);
  writePrgArchive(resolved, stage, archive, true);
  const doc = loadGraphDocument(resolved);
  const idSet = new Set(createdUuids);
  return { doc, createdNodes: doc.nodes.filter((n) => idSet.has(n.id)) };
}

export function summarizeGraphForModel(doc: GraphDocument, maxNodes = 80): string {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const roots = doc.nodes.filter((n) => !n.parentId);
  const lines: string[] = [
    `Project Graph: ${doc.fileName} (${doc.filePath})`,
    `Version: ${doc.version} | Nodes: ${doc.nodeCount} | Edges: ${doc.edgeCount}`,
    '',
  ];

  let emitted = 0;
  const visited = new Set<string>();
  const walk = (node: GraphNode, depth: number): void => {
    if (visited.has(node.id) || emitted >= maxNodes) return;
    visited.add(node.id);
    emitted++;
    const indent = '  '.repeat(depth);
    const bullet = depth > 0 ? '- ' : '';
    const statusTag = node.status !== 'default' ? ` [${node.status}]` : '';
    const noteTag = node.hasDetails ? ' (has notes)' : '';
    lines.push(`${indent}${bullet}${node.text}${statusTag}${noteTag}`);
    for (const cid of node.childrenIds) {
      const child = byId.get(cid);
      if (child) walk(child, depth + 1);
    }
  };

  for (const r of roots) walk(r, 0);
  for (const n of doc.nodes) {
    if (!visited.has(n.id)) walk(n, 0);
  }
  if (emitted < doc.nodeCount) {
    lines.push(`... (${doc.nodeCount - emitted} more nodes visible in the interactive canvas)`);
  }
  return lines.join('\n');
}
