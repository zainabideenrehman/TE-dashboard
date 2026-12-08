export type UserRole = "admin" | "bd" | "hr" | "social";
export type Permission = "overview" | "people" | "upwork" | "sources" | "integrations" | "chat" | "users" | "calendar";
export type PublicUser = {
  id: string; email: string; name: string; role: UserRole; active: boolean;
  requirePasswordChange: boolean; avatarVersion?: string;
  createdAt: string; updatedAt: string; version: number;
};
export type WorkspaceAccess = {
  user: PublicUser | null; role: UserRole; permissions: Permission[];
  home: string; localDevelopment: boolean;
};
export const roleDefinitions = [
  { id: "admin", label: "Admin", description: "All workspace sections and user management.", sections: ["Overview", "Employees", "Attendance", "Upwork BD", "Calendar", "Data Sources", "Integrations", "Local Chat", "Users"] },
  { id: "bd", label: "BD", description: "Upwork reports, applications, proposals and writing settings only.", sections: ["Upwork BD"] },
  { id: "hr", label: "HR", description: "Employee directory and attendance only.", sections: ["Employees", "Attendance"] },
  { id: "social", label: "Social media", description: "Read the shared content calendars and scheduled posts only.", sections: ["Calendar"] },
] as const;
const permissions: Record<UserRole, Permission[]> = {
  admin: ["overview", "people", "upwork", "sources", "integrations", "chat", "users", "calendar"],
  bd: ["upwork"], hr: ["people"], social: ["calendar"],
};
export function isUserRole(value: unknown): value is UserRole { return value === "admin" || value === "bd" || value === "hr" || value === "social"; }
export function rolePermissions(role: UserRole): Permission[] { return [...permissions[role]]; }
export function hasPermission(role: UserRole, permission: Permission) { return permissions[role].includes(permission); }
export function roleHome(role: UserRole) { return role === "bd" ? "/bd/upwork" : role === "hr" ? "/people/employees" : role === "social" ? "/calendar" : "/"; }

export function routeAllowed(role: UserRole, pathname: string, method: string) {
  if (pathname === "/account" || pathname === "/api/auth/session" || pathname === "/api/account" || pathname === "/api/account/password") return true;
  if (/^\/api\/users\/[a-zA-Z0-9-]+\/avatar$/.test(pathname)) return true; // Ownership enforced by its route.
  if (pathname === "/api/dashboard") return role !== "social"; // Source/operation scope enforced by its route.
  if (pathname === "/calendar" || pathname === "/api/calendar") return hasPermission(role, "calendar");
  if (pathname === "/api/calendar/sources") return role === "admin";
  if (pathname === "/") return hasPermission(role, "overview");
  if (pathname === "/people/employees" || pathname === "/people/attendance") return hasPermission(role, "people");
  if (pathname === "/api/people/media" || /^\/api\/people\/employees\/[^/]+\/media$/.test(pathname)) return hasPermission(role, "people");
  if (pathname === "/bd/upwork") return hasPermission(role, "upwork");
  if (pathname === "/data-sources") return hasPermission(role, "sources");
  if (pathname === "/integrations") return hasPermission(role, "integrations");
  if (pathname === "/chat" || pathname.startsWith("/api/chat/")) {
    if (pathname === "/api/chat/status" && method === "GET" && hasPermission(role, "upwork")) return true;
    return hasPermission(role, "chat");
  }
  if (pathname.startsWith("/api/integrations/") || pathname === "/api/project-catalog" || pathname === "/api/project-summaries") return hasPermission(role, "upwork");
  if (pathname === "/users" || pathname.startsWith("/api/users")) return hasPermission(role, "users");
  // Newly added sections/APIs must explicitly opt restricted roles in.
  return role === "admin";
}
export function passwordChangeRoute(pathname: string, method: string) {
  return pathname === "/account" || pathname === "/api/account" || pathname === "/api/account/password" || pathname === "/api/auth/session" || (method === "GET" && /^\/api\/users\/[a-zA-Z0-9-]+\/avatar$/.test(pathname));
}
