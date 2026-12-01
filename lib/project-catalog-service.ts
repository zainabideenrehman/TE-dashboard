import "server-only";
import { store as configuredStore } from "./store";
import { refresh, type Dependencies } from "./service";
import type { ProjectCatalogEntry } from "./project-catalog";

export async function readProjectCatalog(injected?: Dependencies) {
  const store = injected?.store || configuredStore();
  const registry = await store.read();
  const configured = registry.sources.filter(source => source.dataType === "project-catalog");
  for (const source of configured) if (source.version) await refresh(source.sourceId, false, injected);
  const sources = (await store.read()).sources.filter(source => source.dataType === "project-catalog");
  const projects: ProjectCatalogEntry[] = sources.filter(source => source.version > 0).flatMap(source => source.data?.projectCatalog || []);
  return { projects, sources: sources.map(source => ({ sourceId: source.sourceId, spreadsheetId: source.spreadsheetId, tabId: source.tabId, tabName: source.tabName, displayName: source.displayName, published: source.version > 0, lastRefresh: source.lastRefresh, error: source.error, count: source.data?.projectCatalog?.length || 0 })), warnings: sources.flatMap(source => source.error ? [`${source.displayName}: ${source.error}${source.data ? " Using last-good catalog data." : ""}`] : source.version ? [] : [`${source.displayName}: inspect, preview and publish before selecting projects.`]) };
}
