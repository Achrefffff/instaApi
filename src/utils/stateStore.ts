// Pas d'import local à corriger ici
import crypto from "crypto";

interface StateItem {
  createdAt: number;
  returnTo?: string;
}
const store = new Map<string, StateItem>();
const TTL = 10 * 60 * 1000; // 10 minutes

export function generateState(returnTo?: string): string {
  const token = crypto.randomBytes(24).toString("base64url");
  store.set(token, { createdAt: Date.now(), returnTo });
  return token;
}

export function consumeState(token: string): StateItem | null {
  cleanup();
  const item = store.get(token) || null;
  if (!item) return null;
  store.delete(token);
  return item;
}

function cleanup() {
  const now = Date.now();
  for (const [k, v] of store.entries()) {
    if (now - v.createdAt > TTL) store.delete(k);
  }
}
