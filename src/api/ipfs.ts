import { createHash } from 'node:crypto';

export const IPFS_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const IPFS_MAX_TOTAL_BYTES = 50 * 1024 * 1024;

const MEDIA_TYPE_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;
const CONTROL_CHAR_RE = /[\r\n\x00-\x1f\x7f]/;

const ACTIVE_DOCUMENT_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
  'text/xml',
]);

export function sanitizeContentType(raw?: string): string {
  if (!raw || CONTROL_CHAR_RE.test(raw)) {
    return 'application/octet-stream';
  }
  const mediaType = raw.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!MEDIA_TYPE_RE.test(mediaType)) {
    return 'application/octet-stream';
  }
  return mediaType;
}

export function isActiveDocumentMimeType(contentType: string): boolean {
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return ACTIVE_DOCUMENT_MIME_TYPES.has(mediaType);
}

export interface StoredIpfsObject {
  cid: string;
  data: Buffer;
  size: number;
  contentType: string;
  sha256: string;
}

const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

function encodeBase32Lower(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

// CIDv1 (0x01) + raw codec (0x55) + sha2-256 multihash (0x12, 0x20) + 32-byte digest.
export function computeRawCidV1(digest: Buffer): string {
  const cidBytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  return 'b' + encodeBase32Lower(cidBytes);
}

export class IpfsPayloadTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IpfsPayloadTooLargeError';
  }
}

function hasBoundarySuffix(body: Buffer, after: number): boolean {
  if (after === body.length) return true;
  if (body[after] === 0x2d && body[after + 1] === 0x2d) return true;
  if (body[after] === 0x0d && body[after + 1] === 0x0a) return true;
  if (body[after] === 0x0a) return true;
  return false;
}

function findNextBoundary(body: Buffer, delimiter: Buffer, fromIndex: number): number {
  let pos = fromIndex;
  while (pos <= body.length - delimiter.length) {
    const idx = body.indexOf(delimiter, pos);
    if (idx === -1) return -1;
    const atLineStart =
      idx === 0 ||
      (idx >= 2 && body[idx - 2] === 0x0d && body[idx - 1] === 0x0a) ||
      (idx >= 1 && body[idx - 1] === 0x0a);
    if (atLineStart && hasBoundarySuffix(body, idx + delimiter.length)) {
      return idx;
    }
    pos = idx + 1;
  }
  return -1;
}

export function parseMultipartFile(
  body: Buffer,
  contentTypeHeader: string,
): { data: Buffer; contentType: string } | null {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeHeader);
  if (!match) return null;
  const boundary = match[1] ?? match[2];
  const delimiter = Buffer.from(`--${boundary}`);
  const crlfHeaderSep = Buffer.from('\r\n\r\n');
  const lfHeaderSep = Buffer.from('\n\n');

  const parts: Array<{ name: string | null; contentType: string; data: Buffer }> = [];
  let cursor = findNextBoundary(body, delimiter, 0);

  while (cursor !== -1) {
    cursor += delimiter.length;
    if (body[cursor] === 0x2d && body[cursor + 1] === 0x2d) {
      break;
    }
    if (body[cursor] === 0x0d && body[cursor + 1] === 0x0a) {
      cursor += 2;
    } else if (body[cursor] === 0x0a) {
      cursor += 1;
    }

    const nextDelim = findNextBoundary(body, delimiter, cursor);
    if (nextDelim === -1) break;

    const crlfIdx = body.indexOf(crlfHeaderSep, cursor);
    const lfIdx = body.indexOf(lfHeaderSep, cursor);
    let sepIdx = -1;
    let sepLen = 0;
    if (crlfIdx !== -1 && crlfIdx < nextDelim && (lfIdx === -1 || crlfIdx <= lfIdx)) {
      sepIdx = crlfIdx;
      sepLen = 4;
    } else if (lfIdx !== -1 && lfIdx < nextDelim) {
      sepIdx = lfIdx;
      sepLen = 2;
    }
    if (sepIdx === -1) {
      cursor = nextDelim;
      continue;
    }

    const headerText = body.subarray(cursor, sepIdx).toString('utf8');
    let dataEnd = nextDelim;
    if (dataEnd >= 2 && body[dataEnd - 2] === 0x0d && body[dataEnd - 1] === 0x0a) {
      dataEnd -= 2;
    } else if (dataEnd >= 1 && body[dataEnd - 1] === 0x0a) {
      dataEnd -= 1;
    }
    const data = Buffer.from(body.subarray(sepIdx + sepLen, dataEnd));

    let name: string | null = null;
    let partContentType = 'application/octet-stream';
    for (const line of headerText.split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon === -1) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      const val = line.slice(colon + 1).trim();
      if (key === 'content-disposition') {
        const nameMatch = /\bname=(?:"([^"]+)"|([^;\s]+))/i.exec(val);
        if (nameMatch) name = nameMatch[1] ?? nameMatch[2];
      } else if (key === 'content-type') {
        partContentType = sanitizeContentType(val);
      }
    }

    parts.push({ name, contentType: partContentType, data });
    cursor = nextDelim;
  }

  if (parts.length === 0) return null;
  const preferred = parts.find((p) => p.name === 'file') ?? parts[0];
  return { data: preferred.data, contentType: preferred.contentType };
}

export class LocalIpfsStore {
  private readonly maxFileBytes: number;
  private readonly maxTotalBytes: number;
  private objects = new Map<string, StoredIpfsObject>();
  private totalBytes = 0;

  constructor(opts?: { maxFileBytes?: number; maxTotalBytes?: number }) {
    this.maxFileBytes = opts?.maxFileBytes ?? IPFS_MAX_FILE_BYTES;
    this.maxTotalBytes = opts?.maxTotalBytes ?? IPFS_MAX_TOTAL_BYTES;
  }

  add(data: Buffer, contentType: string): StoredIpfsObject {
    if (data.length > this.maxFileBytes) {
      throw new IpfsPayloadTooLargeError(
        `IPFS payload exceeds max file size of ${this.maxFileBytes} bytes`,
      );
    }

    const safeContentType = sanitizeContentType(contentType);
    const digest = createHash('sha256').update(data).digest();
    const sha256 = digest.toString('hex');
    const cid = computeRawCidV1(digest);

    const existing = this.objects.get(cid);
    if (existing) {
      return this.touchEntry(cid, existing);
    }

    while (this.totalBytes + data.length > this.maxTotalBytes && this.objects.size > 0) {
      const oldestKey = this.objects.keys().next().value as string;
      const oldest = this.objects.get(oldestKey);
      this.objects.delete(oldestKey);
      if (oldest) {
        this.totalBytes -= oldest.size;
      }
    }

    const entry: StoredIpfsObject = {
      cid,
      data,
      size: data.length,
      contentType: safeContentType,
      sha256,
    };
    this.objects.set(cid, entry);
    this.totalBytes += entry.size;
    return entry;
  }

  get(cid: string): StoredIpfsObject | null {
    return this.objects.get(cid) ?? null;
  }

  getStats(): { count: number; totalBytes: number } {
    return { count: this.objects.size, totalBytes: this.totalBytes };
  }

  private touchEntry(cid: string, entry: StoredIpfsObject): StoredIpfsObject {
    this.objects.delete(cid);
    this.objects.set(cid, entry);
    return entry;
  }
}
