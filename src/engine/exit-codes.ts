const EXIT_CODE_LABELS: Record<number, string> = {
  0: 'OK',
  1: 'OK (alt)',
  2: 'Stack underflow',
  3: 'Stack overflow',
  4: 'Integer overflow',
  5: 'Integer out of range',
  6: 'Invalid opcode',
  7: 'Type check error',
  8: 'Cell overflow',
  9: 'Cell underflow',
  10: 'Dictionary error',
  11: 'Unknown error',
  12: 'Fatal error',
  13: 'Out of gas',
  [-14]: 'Out of gas',
  32: 'Action list invalid',
  33: 'Action list too long',
  34: 'Action invalid or unsupported',
  35: 'Invalid source address',
  36: 'Invalid destination address',
  37: 'Not enough TON',
  38: 'Not enough extra currencies',
  40: 'Not enough funds for action',
  43: 'Max cells/library limit',
  130: 'Invalid inbound message',
  131: 'Invalid seqno / signature',
  132: 'Access denied',
  134: 'Invalid arguments',
  401: 'Unauthorized',
  402: 'Supply cap reached / limit exceeded',
  403: 'Insufficient payment / forbidden',
  404: 'Not found',
  706: 'Invalid Jetton balance',
  707: 'Unauthorized Jetton sender',
  0xffff: 'Unknown opcode (0xffff)',
};

export function decodeExitCode(code: number): string {
  return EXIT_CODE_LABELS[code] ?? `Exit code ${code}`;
}

const OPCODE_LABELS: Record<number, string> = {
  0x00000000: 'Text Comment',
  0x2167da4b: 'Encrypted Comment',
  0x0f8a7ea5: 'Jetton Transfer',
  0x178d4519: 'Jetton Internal Transfer',
  0x7362d09c: 'Jetton Transfer Notification',
  0x595f07bc: 'Jetton Burn',
  0x7bdd97de: 'Jetton Burn Notification',
  0xd53276db: 'Excesses',
  0x5fcc3d14: 'NFT Transfer',
  0x05138d91: 'NFT Ownership Assigned',
  0x2fcb26a2: 'NFT Get Static Data',
  0x8b771735: 'NFT Report Static Data',
  0x693d3950: 'NFT Get Royalty Params',
  0x00000015: 'Jetton Mint',
  0x00000001: 'Deploy / Init',
};

export function decodeOpcodeLabel(opcode: string | number | undefined): string | undefined {
  if (opcode === undefined) return undefined;
  let num: number;
  if (typeof opcode === 'number') {
    if (!Number.isFinite(opcode)) return undefined;
    num = opcode >>> 0;
  } else {
    const s = opcode.trim().toLowerCase();
    if (!s) return undefined;
    if (s.startsWith('0x')) {
      const hex = s.slice(2);
      if (!/^[0-9a-f]+$/.test(hex)) return undefined;
      num = Number.parseInt(hex, 16) >>> 0;
    } else if (/^\d+$/.test(s)) {
      num = Number.parseInt(s, 10) >>> 0;
    } else if (/^[0-9a-f]+$/.test(s)) {
      num = Number.parseInt(s, 16) >>> 0;
    } else {
      return undefined;
    }
    if (Number.isNaN(num)) return undefined;
  }
  return OPCODE_LABELS[num];
}
