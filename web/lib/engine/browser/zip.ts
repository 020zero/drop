/* A ZIP without compression, because media is compressed already. The files stay on the disk and are only read once, for their checksums. */

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });

async function checksum(blob: Blob): Promise<number> {
  let crc = 0xffffffff;
  const reader = blob.stream().getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) for (const byte of next.value) crc = TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const record = (signature: number, fields: [size: 2 | 4, value: number][], tail: Uint8Array<ArrayBuffer>) => {
  const data = new Uint8Array(4 + fields.reduce((sum, [size]) => sum + size, 0) + tail.length);
  const view = new DataView(data.buffer);
  view.setUint32(0, signature, true);
  let at = 4;
  for (const [size, value] of fields) { if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += size; }
  data.set(tail, at);
  return data;
};

/** The plain format cannot hold more. */
export const MOST_IN_ZIP = 4e9;

export async function zip(files: { name: string; blob: Blob }[], date = new Date()): Promise<Blob> {
  if (files.reduce((sum, { blob }) => sum + blob.size, 0) > MOST_IN_ZIP) throw new RangeError("too large for a ZIP");
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts: BlobPart[] = [];
  const index: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  for (const { name, blob } of files) {
    const text = new TextEncoder().encode(name);
    // Bit 11 says that the name is UTF-8.
    const common: [2 | 4, number][] = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, day], [4, await checksum(blob)], [4, blob.size], [4, blob.size], [2, text.length], [2, 0]];
    const head = record(0x04034b50, common, text);
    index.push(record(0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]], text));
    parts.push(head, blob);
    at += head.length + blob.size;
  }
  const size = index.reduce((sum, part) => sum + part.length, 0);
  return new Blob([...parts, ...index, record(0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]], new Uint8Array(0))], { type: "application/zip" });
}
