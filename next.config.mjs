/** @type {import('next').NextConfig} */
const nextConfig = {
  turbopack: {},
  webpack: (config) => {
    config.resolve.alias.canvas = false;
    return config;
  },
  // Serve uploads/reviewed via App Router so hosted envs (Render) can use a persisted disk (STORAGE_ROOT).
  async rewrites() {
    return [
      { source: '/uploads/:file', destination: '/api/uploads/:file' },
      { source: '/reviewed/:file', destination: '/api/reviewed/:file' },
    ];
  },
};

export default nextConfig;
