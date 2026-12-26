/** @type {import('next').NextConfig} */
const nextConfig = {
  // Produces a small self-contained server in .next/standalone for the Docker image.
  output: "standalone",
  // The dataset is read from disk at seed time, so it must be copied into the build output.
  outputFileTracingIncludes: { "/**": ["./data/*.json"] },
  serverExternalPackages: ["pg"],
};
export default nextConfig;
