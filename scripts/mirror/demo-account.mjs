import { createHash } from "node:crypto";

export function createDemoAccountAdapters({
  now = Date.now,
  userEmail = "customer@example.test",
} = {}) {
  const sessions = new Map();
  const refreshByAccess = new Map();
  const pendingLinks = new Map();
  const rowsByUser = new Map();

  const auth = {
    mode: "demo",
    async requestMagicLink(email) {
      const tokenHash = demoToken(email);
      pendingLinks.set(tokenHash, email);
      return { mode: "demo", email, tokenHash };
    },
    async verifyMagicLink(tokenHash, type) {
      const email = pendingLinks.get(tokenHash);
      if (type !== "email" || !email) {
        throw accountError("invalid-link");
      }
      pendingLinks.delete(tokenHash);
      const accessToken = `demo-access-${demoToken(email)}`;
      const refreshToken = `demo-refresh-${demoToken(email)}`;
      const user = { id: demoUserId(email), email };
      sessions.set(accessToken, user);
      sessions.set(refreshToken, user);
      refreshByAccess.set(accessToken, refreshToken);
      return { accessToken, refreshToken, expiresIn: 3_600, user };
    },
    async getUser(accessToken) {
      const user = sessions.get(accessToken);
      if (!user) throw accountError("unauthenticated");
      return user;
    },
    async refresh(refreshToken) {
      const user = sessions.get(refreshToken);
      if (!user) throw accountError("unauthenticated");
      const accessToken = `demo-access-${demoToken(user.email)}`;
      sessions.set(accessToken, user);
      return { accessToken, refreshToken, expiresIn: 3_600, user };
    },
    async signOut(accessToken) {
      const refreshToken = refreshByAccess.get(accessToken);
      sessions.delete(accessToken);
      if (refreshToken) sessions.delete(refreshToken);
      refreshByAccess.delete(accessToken);
    },
  };

  const repository = {
    async list(userId) {
      return structuredClone(rowsByUser.get(userId) ?? []);
    },
    async upsert(userId, tracrId, snapshot) {
      const rows = rowsByUser.get(userId) ?? [];
      const existing = rows.find((row) => row.tracrId === tracrId);
      if (existing) return structuredClone(existing);
      const row = {
        id: demoToken(`${userId}:${tracrId}`),
        userId,
        tracrId,
        snapshot: structuredClone(snapshot.diamond),
        mode: snapshot.mode,
        snapshotStatus:
          snapshot.diamond.unlockStatus === "locked" ? "restricted" : "fresh",
        snapshotFetchedAt: snapshot.fetchedAt,
        createdAt: new Date(clockMs(now())).toISOString(),
      };
      rows.push(row);
      rowsByUser.set(userId, rows);
      return structuredClone(row);
    },
    async remove(userId, tracrId) {
      const rows = rowsByUser.get(userId) ?? [];
      const remaining = rows.filter((row) => row.tracrId !== tracrId);
      rowsByUser.set(userId, remaining);
      return remaining.length !== rows.length;
    },
  };

  return { auth, repository, demoToken: demoToken(userEmail) };
}

function demoToken(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function demoUserId(email) {
  const hash = createHash("sha256").update(email).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function accountError(code) {
  return Object.assign(new Error(code), { code });
}

function clockMs(now) {
  const value = now();
  return value instanceof Date ? value.getTime() : Number(value);
}
