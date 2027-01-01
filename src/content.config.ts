import { glob } from "astro/loaders";
import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import path from "node:path";
import fs from "node:fs";

const localizedString = z
  .record(z.string(), z.string())
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "少なくとも1つの言語を指定してください",
  });

const audioEntrySchema = z.string().trim().min(1).optional();

function findCoverFile(dirPath: string): string | undefined {
  if (!fs.existsSync(dirPath)) return undefined;
  const files = fs.readdirSync(dirPath);
  return files.find((f) => /^cover\.(png|jpe?g|webp|avif)$/i.test(f));
}

function findAudioByExt(files: string[], exts: string[]): string | undefined {
  for (const ext of exts) {
    const found = files.find((f) => f.toLowerCase().endsWith(ext));
    if (found) return found;
  }
  return undefined;
}

function parseSimpleYamlMeta(filePath: string): Record<string, unknown> {
  // 依存を増やさない最小パーサ。複雑なYAMLなら `yaml` パッケージの `parse()` に置換してください
  const raw = fs.readFileSync(filePath, "utf-8");
  // Astroのglobが内部でYAMLをパースできるなら、まずは自前ローダーでyamlを使うのが安全
  return { _raw: raw };
}

const articles = defineCollection({
  loader: glob({
    pattern: "**/[^_]*.mdx",
    base: "./src/contents/articles",
  }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      previewImage: image().optional(),
    }),
});

const musics = defineCollection({
  loader: {
    name: "music-loader",
    load: async (context) => {
      const { parse } = await import("yaml");
      const baseDir = path.resolve("./src/contents/musics");
      if (!fs.existsSync(baseDir)) return;

      const entries: { id: string; dir: string; yamlPath: string }[] = [];

      const walk = (dir: string) => {
        for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, name.name);
          if (name.isDirectory()) {
            walk(full);
          } else if (name.isFile() && name.name === "meta.yaml") {
            const relDir = path.relative(baseDir, dir);
            const id = relDir ? relDir.split(path.sep).join("/") : "root";
            entries.push({ id, dir, yamlPath: full });
          }
        }
      };

      walk(baseDir);
      context.store.clear();

      for (const { id, dir, yamlPath } of entries) {
        const yamlText = fs.readFileSync(yamlPath, "utf-8");
        const meta = (parse(yamlText) ?? {}) as Record<string, unknown>;
        const folderFiles = fs.readdirSync(dir);

        const rawAudio = (meta.audio ?? {}) as {
          src?: string;
          mp3?: string;
          flac?: string;
          wav?: string;
        };

        const mp3File = rawAudio.mp3 ?? findAudioByExt(folderFiles, [".mp3"]);
        const flacFile = rawAudio.flac ?? findAudioByExt(folderFiles, [".flac"]);
        const wavFile = rawAudio.wav ?? findAudioByExt(folderFiles, [".wav"]);
        const srcFile =
          rawAudio.src ??
          mp3File ??
          flacFile ??
          wavFile ??
          findAudioByExt(folderFiles, [".ogg", ".m4a"]);

        const audio = Object.fromEntries(
          Object.entries({
            src: srcFile ? `./${srcFile.replace(/^\.\//, "")}` : undefined,
            mp3: mp3File ? `./${mp3File.replace(/^\.\//, "")}` : undefined,
            flac: flacFile ? `./${flacFile.replace(/^\.\//, "")}` : undefined,
            wav: wavFile ? `./${wavFile.replace(/^\.\//, "")}` : undefined,
          }).filter(([, v]) => Boolean(v)),
        );

        const coverFile =
          typeof meta.coverImage === "string"
            ? meta.coverImage
            : findCoverFile(dir);

        // filePath を src/contents/musics/... に揃えることで image() の相対解決を通す
        const relativeYamlPath = path.relative(process.cwd(), yamlPath);

        const parsedData = await context.parseData({
          id,
          data: {
            ...meta,
            ...(coverFile
              ? { coverImage: `./${coverFile.replace(/^\.\//, "")}` }
              : {}),
            ...(Object.keys(audio).length > 0 ? { audio } : {}),
          },
          filePath: relativeYamlPath,
        });

        context.store.set({
          id,
          data: parsedData,
          filePath: relativeYamlPath,
        });
      }
    },
  },
  schema: ({ image }) =>
    z.object({
      title: localizedString,
      description: localizedString.optional(),
      bpm: z.number(),
      key: z.string(),
      coverImage: image().optional(),
      audio: z
        .object({
          src: audioEntrySchema,
          mp3: audioEntrySchema,
          flac: audioEntrySchema,
          wav: audioEntrySchema,
        })
        .optional(),
    }),
});

export const collections = { articles, musics };
