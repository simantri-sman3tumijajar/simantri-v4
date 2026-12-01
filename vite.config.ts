import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';

/**
 * Zero-dependency build-time Brotli (.br) & Gzip (.gz) asset compressor.
 * Generates pre-compressed static files for Cloudflare/Express ultra-low bitrate delivery.
 */
function precompressAssetsPlugin(): Plugin {
  const compressibleExt = new Set(['.js', '.css', '.html', '.svg', '.json', '.txt', '.xml']);
  const minBytes = 1024;

  const walkAndCompress = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkAndCompress(fullPath);
      } else if (entry.isFile() && compressibleExt.has(path.extname(entry.name).toLowerCase())) {
        const raw = fs.readFileSync(fullPath);
        if (raw.byteLength < minBytes) continue;

        const gz = gzipSync(raw, { level: 9 });
        if (gz.byteLength < raw.byteLength) {
          fs.writeFileSync(`${fullPath}.gz`, gz);
        }

        const br = brotliCompressSync(raw, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
          },
        });
        if (br.byteLength < raw.byteLength) {
          fs.writeFileSync(`${fullPath}.br`, br);
        }
      }
    }
  };

  return {
    name: 'simantri-precompress-br-gz',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(process.cwd(), 'dist');
      walkAndCompress(outDir);
    },
  };
}

export default defineConfig(({ mode }) => {
  const isProd = mode === 'production';

  return {
    plugins: [react(), tailwindcss(), precompressAssetsPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(process.cwd(), '.'),
      },
    },
    esbuild: isProd
      ? {
          drop: ['console', 'debugger'],
          legalComments: 'none',
        }
      : undefined,
    server: {
      port: 3000,
      host: '0.0.0.0',
      // Disable Vite HMR WebSocket connection in iframe environments
      hmr: false,
      watch: null,
    },
    build: {
      target: 'es2020',
      cssCodeSplit: true,
      sourcemap: false,
      reportCompressedSize: true,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('react-router-dom') || id.includes('react-router')) {
              return 'vendor-router';
            }
            if (id.includes('react-dom') || /node_modules[\\/]react[\\/]/.test(id)) {
              return 'vendor-react';
            }
            if (id.includes('motion') || id.includes('framer-motion')) {
              return 'vendor-motion';
            }
            if (id.includes('recharts') || id.includes('d3')) {
              return 'vendor-charts';
            }
            if (id.includes('exceljs') || id.includes('xlsx')) {
              return 'vendor-excel';
            }
            if (id.includes('jspdf')) {
              return 'vendor-pdf';
            }
            if (id.includes('mammoth')) {
              return 'vendor-word';
            }
            if (id.includes('peerjs') || id.includes('jsqr') || id.includes('qrcode')) {
              return 'vendor-webrtc';
            }
            if (id.includes('@google/genai')) {
              return 'vendor-genai';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            return 'vendor-common';
          },
        },
      },
    },
  };
});

