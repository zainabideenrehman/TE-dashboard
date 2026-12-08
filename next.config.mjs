/** @type {import("next").NextConfig} */
const config = {
  // Build on a shared VPS without spawning a worker per detected CPU.
  experimental: { cpus: 1 },
  images: {
    localPatterns: [
      { pathname: "/brand/**" },
      { pathname: "/api/users/*/avatar" },
      { pathname: "/api/people/employees/*/media" },
    ],
  },
};
export default config;
