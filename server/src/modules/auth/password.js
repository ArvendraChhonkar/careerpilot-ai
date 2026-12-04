import argon2 from 'argon2';

// Argon2id deliberately kept at the library's maintained defaults (64 MiB,
// t=3, p=4). That is a sensible target for this app's modest single server;
// overriding without a measured reason would risk weakening the hash.
const HASH_OPTIONS = Object.freeze({ type: argon2.argon2id });

export function hashPassword(password) {
  return argon2.hash(password, HASH_OPTIONS);
}

export async function verifyPassword(passwordHash, password) {
  try {
    return await argon2.verify(passwordHash, password);
  } catch {
    // A malformed hash in storage must read as "wrong password", never a 500.
    return false;
  }
}

// Burn comparable CPU when the account does not exist so timing does not
// reveal which emails are registered. The value is a real hash of a fixed
// throwaway string, generated lazily and reused.
let dummyHashPromise;
function getDummyHash() {
  dummyHashPromise ??= hashPassword('careerpilot-timing-equalizer-not-a-password');
  return dummyHashPromise;
}

export async function simulatePasswordVerification(password) {
  const dummyHash = await getDummyHash();
  await verifyPassword(dummyHash, password);
}
