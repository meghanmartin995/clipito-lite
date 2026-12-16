/* Bytes as a binary string (one character per byte, as node-forge takes them), a slice at a time: forge's binary.raw.encode
   spreads every byte into one call and overflows the stack on a PDF of a few megabytes, such as a photo or a scan. */
export const CHUNK = 0x8000;

export function binaryString(bytes) {
  let out = '';
  for (let at = 0; at < bytes.length; at += CHUNK) out += String.fromCharCode.apply(null, bytes.subarray(at, at + CHUNK));
  return out;
}
