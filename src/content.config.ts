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

      // 手動の walk 関数を廃止し、glob で meta.yaml を一発取得
      const yamlFiles = fs.globSync("**/meta.yaml", { cwd: baseDir });
      context.store.clear();

      for (const relYaml of yamlFiles) {
        const yamlPath = path.join(baseDir, relYaml);
        const dir = path.dirname(yamlPath);
        const relDir = path.dirname(relYaml);
        const id = relDir === "." ? "root" : relDir.split(path.sep).join("/");

        const yamlText = fs.readFileSync(yamlPath, "utf-8");
        const meta = (parse(yamlText) ?? {}) as Record<string, unknown>;
        const folderFiles = fs.readdirSync(dir);

        const rawAudio = (meta.audio ?? {}) as Record<string, string | undefined>;
        const mp3File = rawAudio.mp3 ?? findAudioByExt(folderFiles, [".mp3"]);
        const flacFile = rawAudio.flac ?? findAudioByExt(folderFiles, [".flac"]);
        const wavFile = rawAudio.wav ?? findAudioByExt(folderFiles, [".wav"]);
        const srcFile =
          rawAudio.src ??
          mp3File ??
          flacFile ??
          wavFile ??
          findAudioByExt(folderFiles, [".ogg", ".m4a"]);

        const normalizeRel = (f?: string) => (f ? `./${f.replace(/^\.\//, "")}` : undefined);

        const audio = Object.fromEntries(
          Object.entries({
            src: normalizeRel(srcFile),
            mp3: normalizeRel(mp3File),
            flac: normalizeRel(flacFile),
            wav: normalizeRel(wavFile),
          }).filter(([, v]) => Boolean(v)),
        );

        const coverFile =
          typeof meta.coverImage === "string" ? meta.coverImage : findCoverFile(dir);

        const relativeYamlPath = path.relative(process.cwd(), yamlPath);

        const parsedData = await context.parseData({
          id,
          data: {
            ...meta,
            ...(coverFile ? { coverImage: normalizeRel(coverFile) } : {}),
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
