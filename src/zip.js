// Minimal ZIP reading for GitHub Actions artifacts.
// GitHub hands artifacts back as a ZIP; we only need the one .mp4 inside it, so
// this walks the central directory and inflates that single entry with the
// runtime's own DecompressionStream. No dependency, no temp files.

function u16(view, off) {
  return view.getUint16(off, true);
}

function u32(view, off) {
  return view.getUint32(off, true);
}

export function listZipEntries(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // find the end-of-central-directory record
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 66000; i -= 1) {
    if (u32(view, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = u16(view, eocd + 10);
  let off = u32(view, eocd + 16);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    if (u32(view, off) !== 0x02014b50) break;
    const method = u16(view, off + 10);
    const compressedSize = u32(view, off + 20);
    const size = u32(view, off + 24);
    const nameLen = u16(view, off + 28);
    const extraLen = u16(view, off + 30);
    const commentLen = u16(view, off + 32);
    const localOff = u32(view, off + 42);
    const name = new TextDecoder().decode(bytes.subarray(off + 46, off + 46 + nameLen));
    out.push({ name, method, compressedSize, size, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export async function extractZipEntry(buffer, match) {
  const entries = listZipEntries(buffer);
  const entry = entries.find((e) => match.test(e.name));
  if (!entry) return null;
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (u32(view, entry.localOff) !== 0x04034b50) return null;
  const nameLen = u16(view, entry.localOff + 26);
  const extraLen = u16(view, entry.localOff + 28);
  const start = entry.localOff + 30 + nameLen + extraLen;
  const raw = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return { name: entry.name, bytes: raw };
  if (entry.method !== 8) return null;
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const inflated = new Uint8Array(await new Response(stream).arrayBuffer());
  return { name: entry.name, bytes: inflated };
}
