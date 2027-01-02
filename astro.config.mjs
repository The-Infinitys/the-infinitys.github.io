// @ts-check
import fs from "node:fs";
import path from "node:path";
import { defineConfig, fontProviders } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import mdx from "@astrojs/mdx";
import cloudflare from "@astrojs/cloudflare";

// 本番環境（ビルド時など）かどうかを判定
const isProduction = process.env.NODE_ENV === "production";

const AUDIO_CONTENT_TYPES = new Map([
  [".mp3", "audio/mpeg"],
  [".flac", "audio/flac"],
  [".ogg", "audio/ogg"],
  [".m4a", "audio/mp4"],
]);
/**
 * @param {string} srcRoot
 * @param {string} distRoot
 * @returns {void}
 */
function copyAudioFiles(srcRoot, distRoot) {
  if (!fs.existsSync(srcRoot)) return;
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (
        entry.isFile() &&
        AUDIO_CONTENT_TYPES.has(path.extname(entry.name).toLowerCase())
      ) {
        const rel = path.relative(srcRoot, fullPath);
        const destPath = path.join(distRoot, rel);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.copyFileSync(fullPath, destPath);
      }
    }
  };

  walk(srcRoot);
}

/** @returns {import("astro").AstroIntegration} */
function musicAudioIntegration() {
  const srcRoot = path.resolve("./src/contents/musics");

  return {
    name: "music-audio-sync",
    hooks: {
      "astro:server:setup": ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const urlPath = (req.url ?? "").split("?")[0];
          if (!urlPath.startsWith("/musics/")) return next();

          const relPath = decodeURIComponent(urlPath.slice("/musics/".length));
          const filePath = path.resolve(srcRoot, relPath);

          // パストラバーサル防止
          if (!filePath.startsWith(srcRoot + path.sep)) return next();
          if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
            return next();
          }

          const ext = path.extname(filePath).toLowerCase();
          const contentType = AUDIO_CONTENT_TYPES.get(ext);
          if (!contentType) return next();

          const stat = fs.statSync(filePath);
          const range = req.headers.range;

          if (range) {
            const match = /bytes=(\d*)-(\d*)/.exec(range);
            const start = match?.[1] ? Number(match[1]) : 0;
            const end = match?.[2] ? Number(match[2]) : stat.size - 1;
            if (start > end || end >= stat.size) {
              res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
              res.end();
              return;
            }
            res.writeHead(206, {
              "Content-Range": `bytes ${start}-${end}/${stat.size}`,
              "Accept-Ranges": "bytes",
              "Content-Length": end - start + 1,
              "Content-Type": contentType,
            });
            fs.createReadStream(filePath, { start, end }).pipe(res);
            return;
          }

          res.writeHead(200, {
            "Accept-Ranges": "bytes",
            "Content-Length": stat.size,
            "Content-Type": contentType,
          });
          fs.createReadStream(filePath).pipe(res);
        });
      },
      "astro:build:done": ({ dir }) => {
        const distRoot = path.join(path.resolve(dir.pathname), "musics");
        copyAudioFiles(srcRoot, distRoot);
      },
    },
  };
}

// https://astro.build/config
export default defineConfig({
  fonts: [
    {
      provider: fontProviders.google(),
      name: "Orbitron",
      cssVariable: "--font-orbitron",
    },
    {
      provider: fontProviders.google(),
      name: "Chakra Petch",
      cssVariable: "--font-chakrapetch",
    },
    {
      provider: fontProviders.google(),
      name: "IBM Plex Sans JP",
      cssVariable: "--font-ibm-plex-sans-jp",
    },
  ],

  i18n: {
    defaultLocale: "ja",
    locales: ["ja", "en"],
    routing: {
      prefixDefaultLocale: true,
    },
  },

  output: "static",

  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },

  integrations: [react(), mdx(), musicAudioIntegration()],

  vite: {
    plugins: [tailwindcss()],
  },
  site: isProduction ? "https://the-infinitys.f5.si" : "http://localhost:4321",
  adapter: isProduction
    ? cloudflare({
        prerenderEnvironment: "node",
        imageService: "compile",
      })
    : undefined,
});
