import { glob } from "astro/loaders";
import { defineCollection, type SchemaContext } from "astro:content";
import { z } from "astro/zod";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

// 言語コードを制限なく受け入れる汎用スキーマ
const localizedString = z
  .record(z.string(), z.string())
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "少なくとも1つの言語を指定してください",
  });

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
        const dirPath = path.join("src/contents/articles", path.dirname(id));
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
        mp3: z.string(),
        flac: z.string(),
      })
      .default({ mp3: "", flac: "" }),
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

        const outDir = path.join("public/audio", relDir);
        const mp3Out = path.join(outDir, "track.mp3");
        const flacOut = path.join(outDir, "track.flac");

        // <MusicData> を指定して parseData の戻り値に正しい型をつける
        const parsedData = (await context.parseData({
          id,
          data: {
            ...entry.data,
            ...(coverSrcPath ? { coverImage: `./${coverSrcPath}` } : {}),
            audio: {
              mp3: `/audio/${relDir}/track.mp3`,
              flac: `/audio/${relDir}/track.flac`,
            },
          },
        })) as unknown as MusicData;

        if (hasFfmpeg && audioMatch) {
          fs.mkdirSync(outDir, { recursive: true });
          const srcAudioPath = path.join(srcDir, audioMatch);

          const srcFile = Bun.file(srcAudioPath);
          const mp3File = Bun.file(mp3Out);
          const flacFile = Bun.file(flacOut);

          const srcMtime = srcFile.lastModified;
          const coverMtime = coverSrcPath ? Bun.file(coverSrcPath).lastModified : 0;
          const latestInputMtime = Math.max(srcMtime, coverMtime);

          const needConvert =
            !(await mp3File.exists()) ||
            !(await flacFile.exists()) ||
            mp3File.lastModified < latestInputMtime ||
            flacFile.lastModified < latestInputMtime;

          if (needConvert) {
            const titles = parsedData.title;
            const trackTitle = titles.en ?? Object.values(titles)[0] ?? path.basename(relDir);

            const metaArgs = [
              "-metadata",
              `title=${trackTitle}`,
              "-metadata",
              `TBPM=${parsedData.bpm}`,
              "-metadata",
              `TKEY=${parsedData.key}`,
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
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -i ${tempCoverPng} -map 0:a -map 1:v -c:a libmp3lame -b:a 320k -c:v mjpeg -id3v2_version 3 -metadata:s:v title="Album cover" -metadata:s:v comment="Cover (front)" ${metaArgs} ${mp3Out}`.quiet(),
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -i ${tempCoverPng} -map 0:a -map 1:v -c:a flac -c:v png -disposition:v attached_pic ${metaArgs} ${flacOut}`.quiet(),
                ]);
              } else {
                await Promise.all([
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -c:a libmp3lame -b:a 320k ${metaArgs} ${mp3Out}`.quiet(),
                  Bun.$`ffmpeg -y -i ${srcAudioPath} -c:a flac ${metaArgs} ${flacOut}`.quiet(),
                ]);
              }
            } finally {
              if (tempCoverPng && fs.existsSync(tempCoverPng)) {
                fs.unlinkSync(tempCoverPng);
              }
            }
          }
        }

        if (!(await Bun.file(mp3Out).exists()) || !(await Bun.file(flacOut).exists())) {
          throw new Error(
            `[music-loader] 必須の音源ファイルが見つかりません (${relDir}):\n` +
              `  - ${mp3Out}\n` +
              `  - ${flacOut}\n` +
              `元音源 (audio.wav 等) を配置して ffmpeg が使える環境でビルドするか、上記ファイルを直接配置してください。`,
          );
        }

        context.store.set({ ...entry, data: parsedData });
      }
    },
  },
  schema: createMusicSchema,
});

export const collections = { articles, musics };
