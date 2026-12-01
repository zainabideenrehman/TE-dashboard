import "server-only";
import { existsSync } from "node:fs";
import path from "node:path";

const state = globalThis as typeof globalThis & { teActiveCliProcesses?: Set<object> };
const processes = state.teActiveCliProcesses ??= new Set<object>();

export function deploymentDraining() {
  const lock = process.env.TE_DASHBOARD_DEPLOYMENT_LOCK;
  return process.env.VERCEL !== "1" && !!lock && path.isAbsolute(lock) && existsSync(lock);
}

export const deploymentMessage = "The dashboard is installing an update. Your saved work is safe. Please try again shortly.";

export function beginCliProcess() {
  if (deploymentDraining()) throw Error(deploymentMessage);
  const token = {};
  processes.add(token);
  return () => { processes.delete(token); };
}

export function activeCliProcesses() { return processes.size; }
