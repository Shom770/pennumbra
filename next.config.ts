import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Ships WebAssembly that must load from node_modules rather than a bundle.
  serverExternalPackages: ["h5wasm"],
};

export default nextConfig;
