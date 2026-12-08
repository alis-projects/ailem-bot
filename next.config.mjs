/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // The pull-request workflow runs lint independently of deployment builds.
  eslint: { ignoreDuringBuilds: true },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'jbdzhwenzedlwbdpguyt.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production',
  },
};

export default nextConfig;
