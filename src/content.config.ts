import { glob } from "astro/loaders";
import { defineCollection, type SchemaContext } from "astro:content";
import { z } from "astro/zod";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import crypto from "node:crypto";

// 言語コードを制限なく受け入れる汎用スキーマ
const localizedString = z
  .record(z.string(), z.string())
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "少なくとも1つの言語を指定してください",
  });

const AUDIO_CACHE_ROOT = path.join(".astro", "music-cache");

function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex").slice(0, 12);
}

// --------------------------------------------------
// 1. Articles コレクション
// --------------------------------------------------
const articles = defineCollection({
  loader: {
    name: "article-loader",
    load: async (context) => {
      await glob({
        pattern: "**/[^_]*.mdx",
        base: "./src/contents/articles",
      }).load(context);

      for (const [id, entry] of context.store.entries()) {
        const relDir = path.dirname(id);
        const dirPath = path.join("src/contents/articles", relDir);
        const folderFiles = fs.existsSync(dirPath) ? fs.readdirSync(dirPath) : [];
        const match = folderFiles.find((file) => file.startsWith("preview."));

        if (match) {
          const updatedData = await context.parseData({
            id,
            data: {
              ...entry.data,
              previewImage: `./${path.join(dirPath, match)}`,
            },
          });
          context.store.set({ ...entry, data: updatedData });
        }
      }
    },
  },
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      previewImage: image().optional(),
    }),
});

// --------------------------------------------------
// 2. Musics コレクション（スキーマと型を先に定義）
// --------------------------------------------------
const createMusicSchema = ({ image }: SchemaContext) =>
  z.object({
    title: localizedString,
    description: localizedString.optional(),
    bpm: z.number(),
    key: z.string(),
    coverImage: image().optional(),
    audio: z
      .object({
        src: z.string().optional(),
        mp3: z.string().optional(),
        flac: z.string().optional(),
      })
      .optional(),
  });

type MusicData = z.infer<ReturnType<typeof createMusicSchema>>;

const musics = defineCollection({
  loader: {
    name: "music-loader",
    load: async (context) => {
      await glob({
        pattern: "**/meta.yaml",
        base: "./src/contents/musics",
      }).load(context);

      const hasFfmpeg = Bun.which("ffmpeg") !== null;

      for (const [id, entry] of context.store.entries()) {
        const relDir = path.dirname(id);
        const srcDir = path.join("src/contents/musics", relDir);
        const folderFiles = fs.existsSync(srcDir) ? fs.readdirSync(srcDir) : [];

        const coverMatch = folderFiles.find((file) => file.startsWith("cover."));
        const coverSrcPath = coverMatch ? path.join(srcDir, coverMatch) : undefined;
        const audioMatch = folderFiles.find((file) => file.startsWith("audio."));

        const cacheDir = path.join(AUDIO_CACHE_ROOT, relDir);

        // まずは coverImage のみ解決（audio は存在確認後にセット）
        const initialParsed = (await context.parseData({
          id,
          data: {
            ...entry.data,
            ...(coverSrcPath ? { coverImage: `./${coverSrcPath}` } : {}),
            audio: undefined,
          },
        })) as unknown as MusicData;

        const titles = initialParsed.title;
        const trackTitle =
          titles.en ?? Object.values(titles)[0] ?? path.basename(relDir);

        let mp3CachePath: string | undefined;
        let flacCachePath: string | undefined;
        let hash: string | undefined;

        if (audioMatch) {
          const srcAudioPath = path.join(srcDir, audioMatch);
          const srcBuf = fs.readFileSync(srcAudioPath);
          const coverBuf = coverSrcPath ? fs.readFileSync(coverSrcPath) : Buffer.alloc(0);
          const metaSig = JSON.stringify({
            title: trackTitle,
            bpm: initialParsed.bpm,
            key: initialParsed.key,
          });

          hash = sha256(Buffer.concat([srcBuf, coverBuf, Buffer.from(metaSig)]));
          mp3CachePath = path.join(cacheDir, `track.${hash}.mp3`);
          flacCachePath = path.join(cacheDir, `track.${hash}.flac`);

          const needConvert =
            hasFfmpeg &&
            (!fs.existsSync(mp3CachePath) || !fs.existsSync(flacCachePath));

          if (needConvert) {
            fs.mkdirSync(cacheDir, { recursive: true });

            const metaArgs = [
              "-metadata",
              `title=${trackTitle}`,
              "-metadata",
              `TBPM=${initialParsed.bpm}`,
              "-metadata",
              `TKEY=${initialParsed.key}`,
            ];

            let tempCoverPng: string | undefined;
            if (coverSrcPath) {
              tempCoverPng = path.join(
                os.tmpdir(),
                `astro-cover-${Date.now()}-${Math.random().toString(36).slice(2)}.png`,
              );
              await Bun.$`ffmpeg -y -i ${coverSrcPath} ${tempCoverPng}`.quiet();
            }

            try {
              if (tempCoverPng) {
                await Promise.all([
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -i ${tempCoverPng} -map 0:a -map 1:v -c:a libmp3lame -b:a 320k -c:v mjpeg -id3v2_version 3 -metadata:s:v title="Album cover" -metadata:s:v comment="Cover (front)" ${metaArgs} ${mp3CachePath}`.quiet(),
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -i ${tempCoverPng} -map 0:a -map 1:v -c:a flac -c:v png -disposition:v attached_pic ${metaArgs} ${flacCachePath}`.quiet(),
                ]);
              } else {
                await Promise.all([
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -c:a libmp3lame -b:a 320k ${metaArgs} ${mp3CachePath}`.quiet(),
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -c:a flac ${metaArgs} ${flacCachePath}`.quiet(),
                ]);
              }
            } finally {
              if (tempCoverPng && fs.existsSync(tempCoverPng)) {
                fs.unlinkSync(tempCoverPng);
              }
            }
          }
        }

        const mp3Exists = Boolean(mp3CachePath && fs.existsSync(mp3CachePath));
        const flacExists = Boolean(flacCachePath && fs.existsSync(flacCachePath));

        const mp3Url =
          mp3Exists && hash ? `/audio/${relDir}/track.${hash}.mp3` : undefined;
        const flacUrl =
          flacExists && hash ? `/audio/${relDir}/track.${hash}.flac` : undefined;
        const preferredSrc = mp3Url ?? flacUrl;

        const finalData: MusicData = {
          ...initialParsed,
          audio:
            preferredSrc || mp3Url || flacUrl
              ? {
                  src: preferredSrc,
                  mp3: mp3Url,
                  flac: flacUrl,
                }
              : undefined,
        };

        context.store.set({ ...entry, data: finalData });
      }
    },
  },
  schema: createMusicSchema,
});

export const collections = { articles, musics };
