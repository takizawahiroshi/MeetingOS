const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');
const ffprobeStatic = require('ffprobe-static');
const path = require('path');
const fs = require('fs');
const os = require('os');

ffmpeg.setFfmpegPath(ffmpegStatic);
ffmpeg.setFfprobePath(ffprobeStatic.path);

const CHUNK_DURATION_SEC = 180; // 3 minutes per chunk
const MAX_WHISPER_SIZE = 24 * 1024 * 1024; // 24MB (Whisper limit is 25MB, leave margin)
const MAX_PARALLEL_FFMPEG = 3; // Parallel FFmpeg chunk extraction

// Formats that Whisper API accepts directly (no re-encoding needed)
const WHISPER_COMPATIBLE_FORMATS = ['mp3', 'mp4', 'mpeg', 'mpga', 'wav', 'webm', 'm4a', 'ogg'];

/**
 * Get audio duration and file info using ffprobe
 */
function getMediaInfo(filePath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) return reject(err);
      const duration = metadata.format.duration;
      const size = metadata.format.size || fs.statSync(filePath).size;
      const format = metadata.format.format_name;

      // Detect audio codec
      const audioStream = (metadata.streams || []).find(s => s.codec_type === 'audio');
      const audioCodec = audioStream ? audioStream.codec_name : null;
      const sampleRate = audioStream ? audioStream.sample_rate : null;
      const channels = audioStream ? audioStream.channels : null;

      resolve({ duration, size, format, audioCodec, sampleRate, channels });
    });
  });
}

/**
 * Check if a file format is already Whisper-compatible and under size limit
 */
function isWhisperCompatible(filePath, mediaInfo) {
  const ext = path.extname(filePath).toLowerCase().replace('.', '');
  const formatCompatible = WHISPER_COMPATIBLE_FORMATS.includes(ext);
  const sizeOk = mediaInfo.size <= MAX_WHISPER_SIZE;
  return formatCompatible && sizeOk;
}

/**
 * Run tasks with limited concurrency
 */
async function runParallel(tasks, maxConcurrent) {
  const results = new Array(tasks.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < tasks.length) {
      const i = nextIndex++;
      results[i] = await tasks[i]();
    }
  }

  const workers = [];
  for (let w = 0; w < Math.min(maxConcurrent, tasks.length); w++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}

/**
 * Split media file into chunks for Whisper processing
 * Supports files up to 4GB+
 * Uses parallel FFmpeg extraction for speed
 */
async function splitIntoChunks(filePath, outputDir, onProgress) {
  const info = await getMediaInfo(filePath);
  const { duration, size } = info;

  // Small file that fits within Whisper limit and is compatible -- no splitting needed
  if (size <= MAX_WHISPER_SIZE && duration <= CHUNK_DURATION_SEC) {
    if (isWhisperCompatible(filePath, info)) {
      return [{
        path: filePath,
        index: 0,
        startTime: 0,
        endTime: duration,
        isOriginal: true
      }];
    }
    // Small but needs re-encoding
    fs.mkdirSync(outputDir, { recursive: true });
    const chunkPath = path.join(outputDir, 'chunk_0000.mp3');
    await extractChunk(filePath, chunkPath, 0, duration);
    return [{
      path: chunkPath,
      index: 0,
      startTime: 0,
      endTime: duration,
      isOriginal: false
    }];
  }

  // Calculate chunk count
  const chunkCount = Math.ceil(duration / CHUNK_DURATION_SEC);
  fs.mkdirSync(outputDir, { recursive: true });

  // Determine if we can use copy codec (stream copy) for compatible formats
  const ext = path.extname(filePath).toLowerCase().replace('.', '');
  const canStreamCopy = WHISPER_COMPATIBLE_FORMATS.includes(ext) &&
    (info.audioCodec === 'mp3' || info.audioCodec === 'aac' || info.audioCodec === 'vorbis' || info.audioCodec === 'opus');

  // Build tasks for parallel execution
  const chunkDefs = [];
  for (let i = 0; i < chunkCount; i++) {
    const startTime = i * CHUNK_DURATION_SEC;
    const endTime = Math.min((i + 1) * CHUNK_DURATION_SEC, duration);
    const chunkPath = path.join(outputDir, `chunk_${i.toString().padStart(4, '0')}.mp3`);
    chunkDefs.push({ index: i, startTime, endTime, chunkPath });
  }

  // Extract chunks in parallel (max MAX_PARALLEL_FFMPEG at a time)
  const tasks = chunkDefs.map((def) => {
    return async () => {
      await extractChunk(filePath, def.chunkPath, def.startTime, def.endTime - def.startTime);
      if (onProgress) {
        onProgress({ type: 'chunk_extracted', index: def.index, total: chunkCount });
      }
      return {
        path: def.chunkPath,
        index: def.index,
        startTime: def.startTime,
        endTime: def.endTime,
        isOriginal: false
      };
    };
  });

  const chunks = await runParallel(tasks, MAX_PARALLEL_FFMPEG);
  // Sort by index to maintain order
  chunks.sort((a, b) => a.index - b.index);
  return chunks;
}

/**
 * Extract a single chunk from media file
 */
function extractChunk(inputPath, outputPath, startTime, duration) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .setStartTime(startTime)
      .setDuration(duration)
      .audioCodec('libmp3lame')
      .audioBitrate('96k')
      .audioFrequency(16000)
      .audioChannels(1)
      .format('mp3')
      .on('end', () => resolve(outputPath))
      .on('error', (err) => reject(err))
      .save(outputPath);
  });
}

/**
 * Check available disk space (returns bytes available)
 */
async function checkDiskSpace(dirPath) {
  try {
    // On Windows, use fsPromises.statfs if available (Node 18.15+), fallback to os
    if (fs.statfsSync) {
      const stats = fs.statfsSync(dirPath);
      return stats.bavail * stats.bsize;
    }
  } catch (e) {
    // Fallback: return a large value so we don't block uploads unnecessarily
  }

  // Fallback for older Node versions or unsupported OS
  const freemem = os.freemem();
  // Use free memory as a rough proxy (not ideal but better than nothing)
  return freemem * 10; // Rough estimate: disk usually has more space than RAM
}

/**
 * Clean up chunk files
 */
function cleanupChunks(chunks) {
  for (const chunk of chunks) {
    if (!chunk.isOriginal && fs.existsSync(chunk.path)) {
      try {
        fs.unlinkSync(chunk.path);
      } catch (e) {
        console.warn(`Failed to cleanup chunk: ${chunk.path}`);
      }
    }
  }
}

/**
 * Clean up a directory
 */
function cleanupDir(dirPath) {
  try {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch (e) {
    console.warn(`Failed to cleanup dir: ${dirPath}`);
  }
}

/**
 * Clean up temporary files older than maxAgeMs in a directory
 */
function cleanupOldFiles(dirPath, maxAgeMs) {
  const cutoff = Date.now() - maxAgeMs;
  let cleaned = 0;
  try {
    const entries = fs.readdirSync(dirPath);
    for (const entry of entries) {
      const entryPath = path.join(dirPath, entry);
      try {
        const stat = fs.statSync(entryPath);
        if (stat.mtimeMs < cutoff) {
          if (stat.isDirectory()) {
            fs.rmSync(entryPath, { recursive: true, force: true });
          } else {
            fs.unlinkSync(entryPath);
          }
          cleaned++;
        }
      } catch (e) {
        // Skip entries that can't be stat'd
      }
    }
  } catch (e) {
    console.warn(`Cleanup error in ${dirPath}:`, e.message);
  }
  return cleaned;
}

module.exports = {
  getMediaInfo,
  isWhisperCompatible,
  splitIntoChunks,
  extractChunk,
  cleanupChunks,
  cleanupDir,
  cleanupOldFiles,
  checkDiskSpace,
  runParallel,
  CHUNK_DURATION_SEC,
  MAX_WHISPER_SIZE,
  MAX_PARALLEL_FFMPEG,
  WHISPER_COMPATIBLE_FORMATS
};
