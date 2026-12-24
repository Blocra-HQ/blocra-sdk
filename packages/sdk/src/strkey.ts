import * as impl from "./strkey-impl.js";

/** Raw 32-byte Ed25519 public key of a G... account id; throws if invalid. */
export const decodeAccountId: (strkey: string) => Uint8Array = impl.decodeAccountId;
