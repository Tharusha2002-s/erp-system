import { randomBytes } from "node:crypto";
import { type Algorithm, hash, verify } from "@node-rs/argon2";

// `Algorithm` is an ambient const enum, which isolatedModules can't read at
// runtime; 2 is Algorithm.Argon2id.
const ARGON2ID = 2 as Algorithm;

// Argon2id (FR-AUTH-03) using the OWASP Password Storage Cheat Sheet
// configuration m=46 MiB, t=1, p=1. Parameters are encoded in each hash, so
// they can be raised later without breaking existing passwords.
const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 47104, // 46 MiB
  timeCost: 1,
  parallelism: 1,
} as const;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch (error) {
    // A malformed hash is a data problem, not a wrong password: surface it.
    console.error("[auth] password hash verification failed", error);
    return false;
  }
}

let dummyHashPromise: Promise<string> | undefined;

/**
 * Burns the same CPU time as a real check when the email doesn't exist, so
 * response timing doesn't reveal which emails have accounts. The dummy hash is
 * derived from random bytes at runtime (no hardcoded password).
 */
export async function verifyAgainstDummyHash(password: string): Promise<void> {
  dummyHashPromise ??= hashPassword(randomBytes(32).toString("base64url"));
  await verifyPassword(await dummyHashPromise, password);
}
