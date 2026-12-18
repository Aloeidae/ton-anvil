export function formatTvmHex(v: bigint): string {
  return v < 0n ? `-0x${(-v).toString(16)}` : `0x${v.toString(16)}`;
}

export function parseTvmInt(raw: string): bigint {
  const s = raw.trim();
  if (!s) {
    throw new Error('Invalid TVM integer: empty string');
  }
  if (s.startsWith('-0x') || s.startsWith('-0X')) {
    return -BigInt(`0x${s.slice(3)}`);
  }
  if (s.startsWith('+0x') || s.startsWith('+0X')) {
    return BigInt(`0x${s.slice(3)}`);
  }
  return BigInt(s);
}
