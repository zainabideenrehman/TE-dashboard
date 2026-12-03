import type { WorkspaceAccess } from "./user-roles";

const sections = [
  { name: "Overview", href: "/", permission: "overview" },
  { name: "Employees", href: "/people/employees", permission: "people" },
  { name: "Attendance", href: "/people/attendance", permission: "people" },
  { name: "Upwork BD", href: "/bd/upwork", permission: "upwork" },
  { name: "Calendar", href: "/calendar", permission: "calendar" },
  { name: "Data Sources", href: "/data-sources", permission: "sources" },
  { name: "Integrations", href: "/integrations", permission: "integrations" },
  { name: "Local Chat", href: "/chat", permission: "chat" },
  { name: "Users", href: "/users", permission: "users" },
] as const;

export type DashboardPage = typeof sections[number]["name"] | "Account";

export function dashboardPageAllowed(access: WorkspaceAccess, page: DashboardPage) {
  const permission = sections.find(section => section.name === page)?.permission;
  return (!permission || access.permissions.includes(permission)) && (!access.user?.requirePasswordChange || page === "Account");
}

export function workspaceNavigation(access: WorkspaceAccess, reviewOnly = false) {
  // Assigned sections stay visible during first-login setup. Their links lead
  // to Account until setup is complete; page/API guards still protect data.
  return sections.filter(section => access.permissions.includes(section.permission)
    && (!reviewOnly || (section.name !== "Data Sources" && section.name !== "Upwork BD")))
    .map(section => ({ name: section.name, href: access.user?.requirePasswordChange ? "/account?required=1" : section.href }));
}
