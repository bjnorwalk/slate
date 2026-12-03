export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;
export const MESSAGE_QUERY_AWARENESS = 3;

export const SYNC_STEP_1 = 0;
export const SYNC_STEP_2 = 1;
export const SYNC_UPDATE = 2;

export type DecodedProtocolMessage =
  | { kind: 'syncStep1'; stateVector: Uint8Array }
  | { kind: 'syncStep2'; update: Uint8Array }
  | { kind: 'syncUpdate'; update: Uint8Array }
  | { kind: 'awareness'; update: Uint8Array }
  | { kind: 'queryAwareness' };

function writeVarUint(target: number[], value: number): void {
  let num = value >>> 0;
  while (num > 0x7f) {
    target.push(0x80 | (num & 0x7f));
    num = Math.floor(num / 128);
  }
  target.push(num & 0x7f);
}

function concatFrame(prefix: number[], payload?: Uint8Array): Uint8Array {
  if (!payload) {
    return new Uint8Array(prefix);
  }
  const lengthBytes: number[] = [];
  writeVarUint(lengthBytes, payload.byteLength);
  const frame = new Uint8Array(
    prefix.length + lengthBytes.length + payload.byteLength,
  );
  frame.set(prefix, 0);
  frame.set(lengthBytes, prefix.length);
  frame.set(payload, prefix.length + lengthBytes.length);
  return frame;
}

class BinaryReader {
  private offset = 0;
  constructor(private readonly data: Uint8Array) {}

  readVarUint(): number {
    let result = 0;
    let multiplier = 1;
    while (this.offset < this.data.byteLength) {
      const byte = this.data[this.offset]!;
      this.offset += 1;
      result += (byte & 0x7f) * multiplier;
      multiplier *= 128;
      if (byte < 0x80) {
        return result;
      }
      if (multiplier > Number.MAX_SAFE_INTEGER) {
        throw new Error('VarUint overflow in Yjs protocol frame');
      }
    }
    throw new Error('Unexpected end of Yjs protocol frame');
  }

  readVarUint8Array(): Uint8Array {
    const length = this.readVarUint();
    if (this.offset + length > this.data.byteLength) {
      throw new Error('Truncated byte payload in Yjs protocol frame');
    }
    const slice = this.data.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }
}

export function encodeSyncStep1(stateVector: Uint8Array): Uint8Array {
  return concatFrame([MESSAGE_SYNC, SYNC_STEP_1], stateVector);
}

export function encodeSyncStep2(update: Uint8Array): Uint8Array {
  return concatFrame([MESSAGE_SYNC, SYNC_STEP_2], update);
}

export function encodeSyncUpdate(update: Uint8Array): Uint8Array {
  return concatFrame([MESSAGE_SYNC, SYNC_UPDATE], update);
}

export function encodeAwarenessMessage(update: Uint8Array): Uint8Array {
  return concatFrame([MESSAGE_AWARENESS], update);
}

export function encodeQueryAwareness(): Uint8Array {
  return new Uint8Array([MESSAGE_QUERY_AWARENESS]);
}

export function decodeProtocolMessage(
  data: Uint8Array,
): DecodedProtocolMessage | null {
  if (data.byteLength === 0) return null;
  const reader = new BinaryReader(data);
  const messageType = reader.readVarUint();

  if (messageType === MESSAGE_SYNC) {
    const syncType = reader.readVarUint();
    const payload = reader.readVarUint8Array();
    if (syncType === SYNC_STEP_1) {
      return { kind: 'syncStep1', stateVector: payload };
    }
    if (syncType === SYNC_STEP_2) {
      return { kind: 'syncStep2', update: payload };
    }
    if (syncType === SYNC_UPDATE) {
      return { kind: 'syncUpdate', update: payload };
    }
    return null;
  }

  if (messageType === MESSAGE_AWARENESS) {
    return { kind: 'awareness', update: reader.readVarUint8Array() };
  }

  if (messageType === MESSAGE_QUERY_AWARENESS) {
    return { kind: 'queryAwareness' };
  }

  return null;
}
