// The single place that decides what a user record may expose. Any new
// endpoint returning an account must go through this mapper.
export function toSafeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt instanceof Date ? user.createdAt.toISOString() : user.createdAt,
    lastLoginAt: user.lastLoginAt instanceof Date ? user.lastLoginAt.toISOString() : (user.lastLoginAt ?? null),
  };
}
