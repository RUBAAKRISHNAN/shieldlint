import { jwtVerify } from "jose";
import crypto from "node:crypto";
import argon2 from "argon2";

export const a = (t: string, k: Uint8Array) => jwtVerify(t, k);
export const b = (d: Buffer, k: string, s: Buffer) => crypto.verify("sha256", d, k, s);
export const c = (h: string, p: string) => argon2.verify(h, p);
