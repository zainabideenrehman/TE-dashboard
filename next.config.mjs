/** @type {import("next").NextConfig} */
const config = {
  // Build on a shared VPS without spawning a worker per detected CPU.
  experimental: { cpus: 1 },
};
export default config;
