const KEY_PHONE = "mm_session_phone";
const KEY_NAME = "mm_session_name";
const KEY_ROLE = "mm_session_role";
const KEY_TOKEN = "mm_session_token";
const KEY_COMMUNITY = "mm_session_community";

export type UserRole = "user" | "admin";

export function getPhone(): string | null {
  if (typeof window === "undefined") return null;
  const val = localStorage.getItem(KEY_PHONE);
  return val ? val.trim() : null;
}

export function getName(): string | null {
  if (typeof window === "undefined") return null;
  const val = localStorage.getItem(KEY_NAME);
  return val ? val.trim() : null;
}

/** Community picked at login (list pick or typed "Others" name). */
export function getCommunity(): string | null {
  if (typeof window === "undefined") return null;
  const val = localStorage.getItem(KEY_COMMUNITY);
  return val ? val.trim() : null;
}

export function getRole(): UserRole | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(KEY_ROLE) as UserRole | null;
}

export function setSession(
  name: string,
  phone: string,
  role: UserRole,
  token?: string,
  community?: string | null,
) {
  const cleanPhone = phone.trim();
  const cleanName = name.trim();
  localStorage.setItem(KEY_PHONE, cleanPhone);
  localStorage.setItem(KEY_NAME, cleanName);
  localStorage.setItem(KEY_ROLE, role);
  if (community && community.trim()) {
    localStorage.setItem(KEY_COMMUNITY, community.trim());
  } else {
    localStorage.removeItem(KEY_COMMUNITY);
  }
  // The token itself is deliberately NOT stored (httpOnly cookie from
  // the login response carries it). Sweep any legacy stored token.
  void token;
  localStorage.removeItem(KEY_TOKEN);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("session-updated"));
    window.dispatchEvent(new Event("cart-updated"));
  }
}

export function clearSession() {
  localStorage.removeItem(KEY_PHONE);
  localStorage.removeItem(KEY_NAME);
  localStorage.removeItem(KEY_ROLE);
  localStorage.removeItem(KEY_TOKEN);
  localStorage.removeItem(KEY_COMMUNITY);
  if (typeof window !== "undefined") {
    // Clear the httpOnly session cookie server-side too (fire-and-forget).
    fetch("/api/auth/logout", { method: "POST", keepalive: true }).catch(() => {});
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("session-updated"));
    window.dispatchEvent(new Event("cart-updated"));
  }
}
