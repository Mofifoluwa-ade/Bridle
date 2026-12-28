import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

/** Compute 4-byte Solidity function selector, e.g. "createMandate(address,address,address[],uint256,uint256,uint256,uint64,uint64)". */
export function selector(signature: string): string {
  const hash = keccak_256(utf8ToBytes(signature));
  return bytesToHex(hash.slice(0, 4));
}

export function padWord(hexNoPrefix: string): string {
  return hexNoPrefix.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

export function encUint(v: bigint | number): string {
  return BigInt(v).toString(16).padStart(64, "0");
}

export function encAddress(addr: string): string {
  const clean = addr.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error(`Invalid EVM address: ${addr}`);
  return clean.padStart(64, "0");
}

export function encAddressArray(addrs: string[]): string[] {
  return [encUint(addrs.length), ...addrs.map(encAddress)];
}

/** Encode a Solidity call from static words + optional trailing dynamic address[] at a given arg index. */
export function encodeCall(sig: string, words: string[]): `0x${string}` {
  return `0x${selector(sig)}${words.join("")}`;
}

export function readWord(hexData: string, index: number): string {
  const clean = hexData.replace(/^0x/, "");
  const start = index * 64;
  return clean.slice(start, start + 64);
}

export function decUint(hexData: string, index = 0): bigint {
  const w = readWord(hexData, index);
  return w ? BigInt(`0x${w}`) : 0n;
}

export function decBool(hexData: string, index = 0): boolean {
  return decUint(hexData, index) !== 0n;
}

export function decAddress(hexData: string, index = 0): `0x${string}` {
  const w = readWord(hexData, index);
  return `0x${w.slice(24).toLowerCase()}`;
}

export function decAddressArray(hexData: string): `0x${string}`[] {
  const clean = hexData.replace(/^0x/, "");
  if (clean.length < 128) return [];
  const offsetBytes = Number(decUint(clean, 0));
  const startWord = offsetBytes / 32;
  const len = Number(decUint(clean, startWord));
  const out: `0x${string}`[] = [];
  for (let i = 0; i < len; i++) {
    out.push(decAddress(clean, startWord + 1 + i));
  }
  return out;
}
