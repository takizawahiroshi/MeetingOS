const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const rateLimit = require('express-rate-limit');
const { splitIntoChunks, cleanupChunks, cleanupDir, getMediaInfo } = require('./chunker');
const { enhanceTranscripts } = require('./voiceos-enhancer');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const app = express();
const PORT = process.env.PORT || 3001;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 2000;
const MAX_PARALLEL_WHISPER = 8;
const WHISPER_RATE_DELAY_MS = 200; // delay between parallel batch starts to avoid burst
const SPEAKER_BATCH_SIZE = 80;
const SPEAKER_BATCH_OVERLAP = 10;
const MAX_CONCURRENT_SPEAKER_BATCHES = 3;
const MAX_TEXT_LENGTH = 1000000; // 100ä¸‡å­—
const UPLOAD_CLEANUP_HOURS = 24;

// --- Middleware ---
app.use(cors({ origin: ['http://localhost:3000', 'http://localhost:3001'] }));
app.use(express.json({ limit: '100mb' }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: { error: 'ãƒªã‚¯ã‚¨ã‚¹ãƒˆåˆ¶é™ã«é”ã—ã¾ã—ãŸã€‚ã—ã°ã‚‰ãå¾…ã£ã¦ã‹ã‚‰å†è©¦è¡Œã—ã¦ãã ã•ã„ã€‚' }
});
app.use('/api/', apiLimiter);

// File filter for upload validation (audio/video only)
const mediaFileFilter = (req, file, cb) => {
  const allowed = [
    'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/m4a', 'audio/mp4',
    'audio/ogg', 'audio/flac', 'audio/webm', 'audio/x-m4a',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/mpeg'
  ];
  if (allowed.includes(file.mimetype) ||
      /\.(mp3|wav|m4a|ogg|flac|webm|mp4|mpeg|mov)$/i.test(file.originalname)) {
    cb(null, true);
  } else {
    cb(new Error('å¯¾å¿œã—ã¦ã„ãªã„ãƒ•ã‚¡ã‚¤ãƒ«å½¢å¼ã§ã™'), false);
  }
};

const upload = multer({
  dest: path.join(__dirname, '..', 'data', 'uploads'),
  limits: { fileSize: 4 * 1024 * 1024 * 1024 }, // 4GB
  fileFilter: mediaFileFilter
});

// Unified upload that accepts any file type (for /api/process)
const uploadAny = multer({
  dest: path.join(__dirname, '..', 'data', 'uploads'),
  limits: { fileSize: 4 * 1024 * 1024 * 1024 }
});

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'results'), { recursive: true });

// --- Global tracking ---
let lastProcessedAt = null;

// --- Session Management (in-memory) ---
const sessions = new Map();

function createSession(id, fileName, totalChunks, inputType = 'audio') {
  const session = {
    id,
    fileName,
    inputType,
    status: 'processing',
    totalChunks,
    completedChunks: 0,
    currentPhase: inputType === 'text' ? 'speakers' : 'transcribing',
    chunks: Array.from({ length: totalChunks }, (_, i) => ({ index: i, status: 'pending' })),
    segments: [],
    rawTranscripts: null,
    minutes: null,
    error: null,
    createdAt: Date.now(),
    processingTimes: {
      inputType,
      pipelineStart: Date.now(),
      pipelineEnd: null,
      phases: {}
    }
  };
  sessions.set(id, session);
  return session;
}

function startPhaseTimer(session, phaseName) {
  session.processingTimes.phases[phaseName] = {
    startedAt: Date.now(),
    endedAt: null
  };
}

function endPhaseTimer(session, phaseName) {
  if (session.processingTimes.phases[phaseName]) {
    session.processingTimes.phases[phaseName].endedAt = Date.now();
  }
}

function finishPipeline(session) {
  session.processingTimes.pipelineEnd = Date.now();
  lastProcessedAt = new Date().toISOString();
}

// --- SSE Clients ---
const sseClients = new Map(); // sessionId -> Set of response objects

function sendSSE(sessionId, data) {
  const clients = sseClients.get(sessionId);
  if (clients) {
    const msg = `data: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
      try { res.write(msg); } catch (e) { /* client disconnected */ }
    }
  }
}

// --- Retry Helper ---
async function withRetry(fn, maxRetries = MAX_RETRIES) {
  let lastError;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const isRetryable = err.message.includes('429') ||
        err.message.includes('rate') ||
        err.message.includes('timeout') ||
        err.message.includes('aborted') ||
        err.name === 'TimeoutError' ||
        err.name === 'AbortError' ||
        err.message.includes('ETIMEDOUT') ||
        err.message.includes('500') ||
        err.message.includes('502') ||
        err.message.includes('503');
      if (!isRetryable || attempt === maxRetries - 1) throw err;
      const delay = RETRY_DELAY_MS * Math.pow(2, attempt);
      console.warn(`Retry ${attempt + 1}/${maxRetries} after ${delay}ms: ${err.message}`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

// --- Parallel Processing with rate limiting ---
async function processParallel(items, fn, maxConcurrent, rateDelayMs = 0) {
  const results = new Array(items.length);
  let index = 0;

  async function worker(workerId) {
    // Stagger worker starts to avoid burst requests
    if (rateDelayMs > 0 && workerId > 0) {
      await new Promise(resolve => setTimeout(resolve, rateDelayMs * workerId));
    }
    while (index < items.length) {
      const i = index++;
      results[i] = await fn(items[i], i);
      // Small delay between sequential requests within a worker
      if (rateDelayMs > 0 && index < items.length) {
        await new Promise(resolve => setTimeout(resolve, rateDelayMs));
      }
    }
  }

  const workers = Array(Math.min(maxConcurrent, items.length))
    .fill(0)
    .map((_, i) => worker(i));
  await Promise.all(workers);
  return results;
}

// --- Text Segmentation ---
function segmentText(text) {
  // Split text into segments by paragraphs, double newlines, or line breaks
  const lines = text
    .split(/\n{2,}|\r\n{2,}/)
    .flatMap(block => block.split(/\n|\r\n/))
    .map(line => line.trim())
    .filter(line => line.length > 0);

  // Create segments with synthetic timestamps (sequential, 5s each)
  return lines.map((line, i) => ({
    id: i,
    start: i * 5.0,
    end: (i + 1) * 5.0,
    text: line
  }));
}

// --- Whisper Transcription ---
async function transcribeChunk(chunk) {
  const apiKey = process.env.OPENAI_API_KEY;

  const fileBuffer = fs.readFileSync(chunk.path);
  const fileBlob = new Blob([fileBuffer], { type: 'audio/mpeg' });

  const formData = new FormData();
  formData.set('file', fileBlob, `chunk_${chunk.index}.mp3`);
  formData.set('model', 'whisper-1');
  formData.set('response_format', 'verbose_json');
  formData.set('language', 'ja');

  return await withRetry(async () => {
    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: formData
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Whisper API ${response.status}: ${errText}`);
    }

    return await response.json();
  });
}

// ============================================================
// 話者推定 v8.1: 並列バッチ + タイムアウト保護 + OpenAI fallback
// ============================================================

const AIZUCHI_RE = /^(はい|ええ|うん|そう|そうですね|なるほど|了解|分かりました|OK|ああ|確かに|ですよね|ですね|うーん|わかります|承知しました|ありがとうございます|よろしくお願いします|お願いします|了解です|かしこまりました)[\s。、]*$/;

// 近傍から別話者を推定
function findAltSpeaker(result, idx, cur) {
  const w = 8;
  const c = {};
  for (let j = Math.max(0, idx - w); j < Math.min(result.length, idx + w); j++) {
    if (j === idx) continue;
    const sp = result[j].speaker;
    if (sp && sp !== '?' && sp !== cur) c[sp] = (c[sp] || 0) + (w - Math.abs(j - idx));
  }
  const top = Object.entries(c).sort((a, b) => b[1] - a[1]);
  return top.length > 0 ? top[0][0] : null;
}

// 軽量後処理: 相槌のみ分離（1パス）
function postFixSpeakers(result) {
  let fixes = 0;
  for (let i = 1; i < result.length; i++) {
    const prev = result[i - 1], curr = result[i];
    if (curr.speaker !== prev.speaker) continue;
    const ct = (curr.text || '').trim();
    const pt = (prev.text || '').trim();
    if (pt.length >= 12 && AIZUCHI_RE.test(ct)) {
      const alt = findAltSpeaker(result, i, curr.speaker);
      if (alt) { curr.speaker = alt; fixes++; }
    }
  }
  if (fixes > 0) console.log(`[Speaker-PostFix] ${fixes} aizuchi corrections`);
  return result;
}

// 話者統計計算
function computeSpeakerStats(segments) {
  const speakers = {};
  let prevSpeaker = null;
  for (const seg of segments) {
    const sp = seg.speaker || '?';
    if (!speakers[sp]) {
      speakers[sp] = { speaker: sp, totalDuration: 0, segmentCount: 0, turns: 0, firstSeen: seg.start || 0 };
    }
    speakers[sp].totalDuration += (seg.end || 0) - (seg.start || 0);
    speakers[sp].segmentCount++;
    if (sp !== prevSpeaker) { speakers[sp].turns++; prevSpeaker = sp; }
  }
  const totalDuration = Object.values(speakers).reduce((sum, s) => sum + s.totalDuration, 0);
  const list = Object.values(speakers).map(s => ({
    ...s,
    totalDuration: Math.round(s.totalDuration * 10) / 10,
    percentage: totalDuration > 0 ? Math.round(s.totalDuration / totalDuration * 100) : 0,
    avgSegmentDuration: s.segmentCount > 0 ? Math.round(s.totalDuration / s.segmentCount * 10) / 10 : 0
  })).sort((a, b) => b.totalDuration - a.totalDuration);

  return {
    speakers: list,
    totalDuration: Math.round(totalDuration * 10) / 10,
    speakerCount: list.length,
    segmentCount: segments.length
  };
}

// バッチ分割 + 並列処理 + マージ
async function assignSpeakersBatch(segments, apiKey) {
  const t0 = Date.now();
  console.log(`[Speaker] ${segments.length} segments, batch=${SPEAKER_BATCH_SIZE}, parallel=${MAX_CONCURRENT_SPEAKER_BATCHES}`);

  let allResults;
  if (segments.length <= SPEAKER_BATCH_SIZE) {
    allResults = await assignSpeakersOneBatch(segments, apiKey);
  } else {
    const batches = [];
    for (let i = 0; i < segments.length; i += SPEAKER_BATCH_SIZE - SPEAKER_BATCH_OVERLAP) {
      batches.push({ segments: segments.slice(i, i + SPEAKER_BATCH_SIZE), index: batches.length });
    }
    console.log(`[Speaker] Split into ${batches.length} batches, running ${MAX_CONCURRENT_SPEAKER_BATCHES} in parallel`);

    // 並列バッチ処理
    const batchResults = await processParallel(
      batches,
      async (batch) => assignSpeakersOneBatch(batch.segments, apiKey),
      MAX_CONCURRENT_SPEAKER_BATCHES
    );

    // マージ: 重複領域で話者ラベルの一貫性を確保
    allResults = batchResults[0];
    const speakerMapping = {};

    for (let b = 1; b < batchResults.length; b++) {
      const overlapPrev = allResults.slice(-SPEAKER_BATCH_OVERLAP);
      const overlapCurr = batchResults[b].slice(0, SPEAKER_BATCH_OVERLAP);
      for (let o = 0; o < Math.min(overlapPrev.length, overlapCurr.length); o++) {
        if (overlapPrev[o] && overlapCurr[o]) {
          const ps = overlapPrev[o].speaker, cs = overlapCurr[o].speaker;
          if (ps !== cs && !speakerMapping[cs]) speakerMapping[cs] = ps;
        }
      }
      const newResults = batchResults[b].slice(SPEAKER_BATCH_OVERLAP);
      for (const r of newResults) {
        if (speakerMapping[r.speaker]) r.speaker = speakerMapping[r.speaker];
        allResults.push(r);
      }
    }
  }

  // 後処理
  postFixSpeakers(allResults);

  // ID振り直し
  const final = allResults.map((r, i) => ({ ...r, id: i }));
  const speakers = new Set(final.map(r => r.speaker).filter(s => s !== '?')).size;
  console.log(`[Speaker] Done: ${speakers} speakers, ${final.length} segs, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return final;
}

// Claude API 1バッチ分 (タイムアウト保護 + OpenAI fallback)
async function assignSpeakersOneBatch(segments, apiKey) {
  const lines = segments.map((s, i) =>
    `${i} ${formatTime(s.start)}: ${s.text}`
  ).join('\n');

  const prompt = `会議音声の話者推定。各セグメントに話者A,B,C...を割り当てよ。

ルール:
- 「はい」「そうですね」等の短い相槌は直前の話者とは別人
- 質問の直後の回答は質問者とは別人
- 「〇〇が入ると思う」→発言者は〇〇ではない。「〇〇です」→〇〇本人
- 同一話者の30セグ超連続は稀。相槌が挟まるはず

セグメント:
${lines}

出力: JSON配列のみ。説明不要。
[{"id":0,"s":"A"},{"id":1,"s":"A"},{"id":2,"s":"B"}]
全${segments.length}件必須。`;

  // --- Claude API (primary) ---
  let parsed = null;
  try {
    const data = await withRetry(async () => {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-5-20250929',
          max_tokens: 6000,
          temperature: 0,
          messages: [{ role: 'user', content: prompt }]
        }),
        signal: AbortSignal.timeout(60000)
      });
      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Claude API ${response.status}: ${errText}`);
      }
      return await response.json();
    }, 2); // max 2 retries for speaker batches

    const content = data.content[0].text;
    const jsonMatch = content.match(/\[[\s\S]*\]/);
    parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(content);
  } catch (e) {
    console.warn(`[Speaker] Claude failed: ${e.message}, trying OpenAI fallback...`);
  }

  // --- OpenAI fallback ---
  if (!parsed) {
    try {
      const openaiKey = process.env.OPENAI_API_KEY;
      if (openaiKey) {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${openaiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            temperature: 0,
            messages: [{ role: 'user', content: prompt }]
          }),
          signal: AbortSignal.timeout(60000)
        });
        if (response.ok) {
          const data = await response.json();
          const content = data.choices[0].message.content;
          const jsonMatch = content.match(/\[[\s\S]*\]/);
          parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(content);
          console.log('[Speaker] OpenAI fallback succeeded');
        }
      }
    } catch (e2) {
      console.error('[Speaker] OpenAI fallback also failed:', e2.message);
    }
  }

  // --- 最終フォールバック ---
  if (!parsed) {
    console.error('[Speaker] All APIs failed, assigning all to speaker A');
    return segments.map((s, i) => ({ id: i, speaker: 'A', start: s.start, end: s.end, text: s.text }));
  }

  // --- JSON検証 + セグメント数不一致時のリカバリ ---
  if (parsed.length !== segments.length) {
    console.warn(`[Speaker] Segment count mismatch: expected ${segments.length}, got ${parsed.length}`);
    // ID照合でリカバリ
    const idMap = new Map(parsed.map(p => [p.id ?? p.idx, p]));
    const recovered = segments.map((s, i) => {
      const match = idMap.get(i);
      return {
        id: i,
        speaker: match ? (match.s || match.speaker || 'A') : 'A',
        start: s.start, end: s.end, text: s.text
      };
    });
    return recovered;
  }

  // コンパクト形式 {"id","s"} → フル形式にマージ
  return parsed.map((p, i) => {
    const seg = segments[p.id ?? i] || segments[i];
    return {
      id: p.id ?? i,
      speaker: p.s || p.speaker || 'A',
      start: seg?.start ?? 0,
      end: seg?.end ?? 0,
      text: seg?.text ?? ''
    };
  });
}

// --- Text Processing Pipeline (speaker assignment + optional enhancement + minutes generation) ---
async function runTextPipeline(sessionId, segments, meetingMeta, enhanceOptions) {
  const session = sessions.get(sessionId);
  if (!session) return;

  try {
    // Phase: Speaker Assignment
    const anthropicKey = process.env.ANTHROPIC_API_KEY;
    if (!anthropicKey) throw new Error('ANTHROPIC_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“');

    session.currentPhase = 'speakers';
    startPhaseTimer(session, 'speakers');
    sendSSE(sessionId, { type: 'phase_start', phase: 'speakers' });

    const speakerSegments = await assignSpeakersBatch(segments, anthropicKey);

    session.rawTranscripts = speakerSegments;
    session.currentPhase = 'speakers_done';
    endPhaseTimer(session, 'speakers');
    sendSSE(sessionId, {
      type: 'phase_complete',
      phase: 'speakers',
      speakerCount: new Set(speakerSegments.map(s => s.speaker)).size
    });

    // Phase: VoiceOS Enhancement (optional, Step 3.5)
    let transcriptsForMinutes = speakerSegments;
    if (enhanceOptions && (enhanceOptions.removeFiller || enhanceOptions.fixGrammar || enhanceOptions.professionalFormat)) {
      session.currentPhase = 'enhancing';
      startPhaseTimer(session, 'enhancing');
      sendSSE(sessionId, { type: 'phase_start', phase: 'enhancing' });

      const enhanceResult = await enhanceTranscripts(
        speakerSegments,
        enhanceOptions,
        withRetry,
        (progress) => {
          sendSSE(sessionId, { type: 'enhance_progress', ...progress });
        }
      );

      session.enhancedTranscripts = enhanceResult.enhancedTranscripts;
      transcriptsForMinutes = enhanceResult.enhancedTranscripts;
      session.currentPhase = 'enhanced';
      endPhaseTimer(session, 'enhancing');
      sendSSE(sessionId, {
        type: 'phase_complete',
        phase: 'enhancing',
        changes: enhanceResult.changes
      });
    }

    // Phase: Minutes Generation
    const openaiKey = process.env.OPENAI_API_KEY;
    if (!openaiKey) throw new Error('OPENAI_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“');

    session.currentPhase = 'minutes';
    startPhaseTimer(session, 'minutes');
    sendSSE(sessionId, { type: 'phase_start', phase: 'minutes' });

    const transcriptText = transcriptsForMinutes.map(s =>
      `[${formatTime(s.start)}] ${s.speaker}: ${s.text}`
    ).join('\n');

    const prompt = `ã‚ãªãŸã¯è­°äº‹éŒ²ä½œæˆã®å°‚é–€å®¶ã§ã™ã€‚ä»¥ä¸‹ã®ä¼šè­°ã®ç™ºè¨€éŒ²ã‹ã‚‰ã€æ§‹é€ åŒ–ã•ã‚ŒãŸè­°äº‹éŒ²JSONã‚’ä½œæˆã—ã¦ãã ã•ã„ã€‚

ã€ç™ºè¨€éŒ²ã€‘
${transcriptText}

ã€å‡ºåŠ›å½¢å¼ã€‘
ä»¥ä¸‹ã®JSONå½¢å¼ã§å‡ºåŠ›ã—ã¦ãã ã•ã„ã€‚JSONã®ã¿ã‚’è¿”ã—ã€èª¬æ˜Žæ–‡ã¯ä¸è¦ã§ã™ã€‚

{
  "title": "ä¼šè­°ã‚¿ã‚¤ãƒˆãƒ«ï¼ˆå†…å®¹ã‹ã‚‰æŽ¨å®šï¼‰",
  "date": "${meetingMeta?.date || new Date().toISOString().split('T')[0]}",
  "duration_minutes": ${meetingMeta?.duration ? Math.ceil(meetingMeta.duration / 60) : '"ä¸æ˜Ž"'},
  "participants": ["A", "B"],
  "summary": "ä¼šè­°ã®æ¦‚è¦ï¼ˆ2-3æ–‡ï¼‰",
  "agenda_items": [
    {
      "topic": "è­°é¡Œå",
      "discussion": "è­°è«–ã®å†…å®¹è¦ç´„",
      "decisions": ["æ±ºå®šäº‹é …1"],
      "action_items": [
        {
          "task": "ã‚¿ã‚¹ã‚¯å†…å®¹",
          "assignee": "æ‹…å½“è€…",
          "deadline": "æœŸé™ï¼ˆè¨€åŠãŒã‚ã‚Œã°ï¼‰"
        }
      ]
    }
  ],
  "key_points": ["é‡è¦ãƒã‚¤ãƒ³ãƒˆ1", "é‡è¦ãƒã‚¤ãƒ³ãƒˆ2"],
  "next_steps": ["æ¬¡ã®ã‚¹ãƒ†ãƒƒãƒ—1"]
}`;

    const gptData = await withRetry(async () => {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${openaiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3
        })
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`GPT API ${response.status}: ${errText}`);
      }

      return await response.json();
    });

    const content = gptData.choices[0].message.content;
    let minutes;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      minutes = JSON.parse(jsonMatch[0]);
    } else {
      minutes = JSON.parse(content);
    }

    endPhaseTimer(session, 'minutes');

    // Save complete result
    const timestamp = Date.now();
    const resultPath = path.join(DATA_DIR, 'results', `minutes_${timestamp}.json`);
    const completeResult = {
      minutes,
      rawTranscripts: speakerSegments,
      segments,
      meetingMeta: meetingMeta || {},
      inputType: session.inputType,
      generatedAt: new Date().toISOString()
    };
    fs.writeFileSync(resultPath, JSON.stringify(completeResult, null, 2), 'utf-8');

    // Update session
    session.minutes = minutes;
    session.status = 'completed';
    session.currentPhase = 'done';
    finishPipeline(session);
    sendSSE(sessionId, { type: 'phase_complete', phase: 'minutes' });
    sendSSE(sessionId, { type: 'complete', minutes });

  } catch (err) {
    session.status = 'error';
    session.error = err.message;
    finishPipeline(session);
    sendSSE(sessionId, { type: 'error', error: err.message });
  }
}

// --- Upload File Auto-Cleanup (24h) ---
function cleanupOldUploads() {
  const uploadsDir = path.join(DATA_DIR, 'uploads');
  const cutoff = Date.now() - UPLOAD_CLEANUP_HOURS * 60 * 60 * 1000;

  try {
    const entries = fs.readdirSync(uploadsDir);
    for (const entry of entries) {
      const entryPath = path.join(uploadsDir, entry);
      try {
        const stat = fs.statSync(entryPath);
        if (stat.mtimeMs < cutoff) {
          if (stat.isDirectory()) {
            fs.rmSync(entryPath, { recursive: true, force: true });
          } else {
            fs.unlinkSync(entryPath);
          }
          console.log(`Cleaned up old upload: ${entry}`);
        }
      } catch (e) {
        // Skip entries that can't be stat'd
      }
    }
  } catch (e) {
    console.warn('Upload cleanup error:', e.message);
  }
}

// Run cleanup every hour
setInterval(cleanupOldUploads, 60 * 60 * 1000);
// Also run once on startup
cleanupOldUploads();

// ============================
//  API ENDPOINTS
// ============================

// Health check (enhanced)
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    openai: process.env.OPENAI_API_KEY ? 'configured' : 'missing',
    anthropic: process.env.ANTHROPIC_API_KEY ? 'configured' : 'missing',
    activeSessions: sessions.size,
    lastProcessedAt
  });
});

// SSE Progress Stream
app.get('/api/progress/:sessionId', (req, res) => {
  const { sessionId } = req.params;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });

  if (!sseClients.has(sessionId)) {
    sseClients.set(sessionId, new Set());
  }
  sseClients.get(sessionId).add(res);

  // Send current state immediately
  const session = sessions.get(sessionId);
  if (session) {
    res.write(`data: ${JSON.stringify({
      type: 'status',
      status: session.status,
      currentPhase: session.currentPhase,
      completedChunks: session.completedChunks,
      totalChunks: session.totalChunks
    })}\n\n`);
  }

  req.on('close', () => {
    const clients = sseClients.get(sessionId);
    if (clients) {
      clients.delete(res);
      if (clients.size === 0) sseClients.delete(sessionId);
    }
  });
});

// Get session status (enhanced with processingTimes)
app.get('/api/session/:sessionId', (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    return res.status(404).json({ error: 'ã‚»ãƒƒã‚·ãƒ§ãƒ³ãŒè¦‹ã¤ã‹ã‚Šã¾ã›ã‚“' });
  }
  res.json({
    id: session.id,
    fileName: session.fileName,
    inputType: session.inputType,
    status: session.status,
    currentPhase: session.currentPhase,
    completedChunks: session.completedChunks,
    totalChunks: session.totalChunks,
    segments: session.segments,
    rawTranscripts: session.rawTranscripts,
    minutes: session.minutes,
    error: session.error,
    processingTimes: session.processingTimes
  });
});

// POST /api/transcribe - Chunked Whisper transcription (supports up to 4GB)
app.post('/api/transcribe', upload.single('file'), async (req, res) => {
  const sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let chunks = [];
  let chunkDir = '';

  try {
    if (!req.file) {
      return res.status(400).json({ error: 'ãƒ•ã‚¡ã‚¤ãƒ«ãŒé¸æŠžã•ã‚Œã¦ã„ã¾ã›ã‚“' });
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'OPENAI_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“ã€‚.env ãƒ•ã‚¡ã‚¤ãƒ«ã‚’ç¢ºèªã—ã¦ãã ã•ã„ã€‚' });
    }

    const filePath = req.file.path;
    const originalName = req.file.originalname;

    // Get media info and split into chunks
    const mediaInfo = await getMediaInfo(filePath);
    chunkDir = path.join(DATA_DIR, 'uploads', `chunks_${sessionId}`);
    chunks = await splitIntoChunks(filePath, chunkDir);

    // Create session
    const session = createSession(sessionId, originalName, chunks.length, 'audio');
    startPhaseTimer(session, 'transcribing');

    // Return session ID immediately, process in background
    res.json({
      sessionId,
      status: 'processing',
      totalChunks: chunks.length,
      duration: mediaInfo.duration,
      fileName: originalName
    });

    // --- Background processing ---
    (async () => {
      try {
        // Transcribe chunks in parallel
        const chunkResults = await processParallel(chunks, async (chunk, i) => {
          try {
            session.chunks[i].status = 'processing';
            sendSSE(sessionId, { type: 'chunk_start', index: i });

            const result = await transcribeChunk(chunk);

            session.chunks[i].status = 'completed';
            session.completedChunks++;
            sendSSE(sessionId, {
              type: 'chunk_complete',
              index: i,
              completedChunks: session.completedChunks,
              totalChunks: session.totalChunks
            });

            return result;
          } catch (err) {
            session.chunks[i].status = 'failed';
            session.chunks[i].error = err.message;
            sendSSE(sessionId, { type: 'chunk_error', index: i, error: err.message });
            throw err;
          }
        }, MAX_PARALLEL_WHISPER, WHISPER_RATE_DELAY_MS);

        // Merge segments with timestamp offsets
        let globalId = 0;
        const allSegments = [];
        for (let i = 0; i < chunkResults.length; i++) {
          const offset = chunks[i].startTime;
          const segs = chunkResults[i].segments || [];
          for (const seg of segs) {
            allSegments.push({
              id: globalId++,
              start: seg.start + offset,
              end: seg.end + offset,
              text: seg.text.trim(),
              avg_logprob: seg.avg_logprob,
              no_speech_prob: seg.no_speech_prob
            });
          }
        }

        session.segments = allSegments;
        session.currentPhase = 'transcribed';
        endPhaseTimer(session, 'transcribing');
        sendSSE(sessionId, { type: 'phase_complete', phase: 'transcribing', segmentCount: allSegments.length });

        // Save raw result
        const timestamp = Date.now();
        const resultPath = path.join(DATA_DIR, 'results', `whisper_${timestamp}.json`);
        fs.writeFileSync(resultPath, JSON.stringify({
          text: allSegments.map(s => s.text).join(' '),
          language: 'ja',
          duration: mediaInfo.duration,
          segments: allSegments
        }, null, 2), 'utf-8');

        // Clean up files
        fs.unlink(filePath, () => {});
        cleanupChunks(chunks);
        cleanupDir(chunkDir);

      } catch (err) {
        session.status = 'error';
        session.error = err.message;
        finishPipeline(session);
        sendSSE(sessionId, { type: 'error', error: err.message });

        // Clean up on error
        if (req.file) fs.unlink(req.file.path, () => {});
        cleanupChunks(chunks);
        cleanupDir(chunkDir);
      }
    })();

  } catch (err) {
    console.error('Transcription setup error:', err);
    // Clean up on setup error
    if (req.file) fs.unlink(req.file.path, () => {});
    cleanupChunks(chunks);
    if (chunkDir) cleanupDir(chunkDir);
    res.status(500).json({ error: `æ–‡å­—èµ·ã“ã—ã‚¨ãƒ©ãƒ¼: ${err.message}` });
  }
});

// POST /api/process-text - Text input processing pipeline
app.post('/api/process-text', async (req, res) => {
  const sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    const { text, meetingMeta } = req.body;

    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      return res.status(400).json({ error: 'ãƒ†ã‚­ã‚¹ãƒˆãŒå…¥åŠ›ã•ã‚Œã¦ã„ã¾ã›ã‚“' });
    }

    if (text.length > MAX_TEXT_LENGTH) {
      return res.status(400).json({
        error: `ãƒ†ã‚­ã‚¹ãƒˆãŒé•·ã™ãŽã¾ã™ï¼ˆæœ€å¤§${MAX_TEXT_LENGTH.toLocaleString()}æ–‡å­—ï¼‰ã€‚ç¾åœ¨: ${text.length.toLocaleString()}æ–‡å­—`
      });
    }

    const anthropicKey = process.env.ANTHROPIC_API_KEY;
    if (!anthropicKey) {
      return res.status(500).json({ error: 'ANTHROPIC_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“' });
    }
    const openaiKey = process.env.OPENAI_API_KEY;
    if (!openaiKey) {
      return res.status(500).json({ error: 'OPENAI_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“' });
    }

    // Segment the text
    const segments = segmentText(text.trim());

    if (segments.length === 0) {
      return res.status(400).json({ error: 'æœ‰åŠ¹ãªãƒ†ã‚­ã‚¹ãƒˆã‚»ã‚°ãƒ¡ãƒ³ãƒˆãŒã‚ã‚Šã¾ã›ã‚“' });
    }

    // Create session (no chunks for text input)
    const session = createSession(sessionId, 'text_input', 0, 'text');
    session.segments = segments;

    // Return session ID immediately
    res.json({
      sessionId,
      status: 'processing',
      type: 'text',
      segmentCount: segments.length
    });

    // Run pipeline in background
    runTextPipeline(sessionId, segments, meetingMeta);

  } catch (err) {
    console.error('Text processing error:', err);
    res.status(500).json({ error: `ãƒ†ã‚­ã‚¹ãƒˆå‡¦ç†ã‚¨ãƒ©ãƒ¼: ${err.message}` });
  }
});

// POST /api/process - Unified processing endpoint (auto-detect input type)
app.post('/api/process', uploadAny.single('file'), async (req, res) => {
  const sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    // Case 1: JSON body with text field (no file uploaded)
    if (!req.file && req.body && req.body.text) {
      const { text, meetingMeta } = req.body;

      if (typeof text !== 'string' || text.trim().length === 0) {
        return res.status(400).json({ error: 'ãƒ†ã‚­ã‚¹ãƒˆãŒå…¥åŠ›ã•ã‚Œã¦ã„ã¾ã›ã‚“' });
      }
      if (text.length > MAX_TEXT_LENGTH) {
        return res.status(400).json({
          error: `ãƒ†ã‚­ã‚¹ãƒˆãŒé•·ã™ãŽã¾ã™ï¼ˆæœ€å¤§${MAX_TEXT_LENGTH.toLocaleString()}æ–‡å­—ï¼‰ã€‚ç¾åœ¨: ${text.length.toLocaleString()}æ–‡å­—`
        });
      }

      const segments = segmentText(text.trim());
      if (segments.length === 0) {
        return res.status(400).json({ error: 'æœ‰åŠ¹ãªãƒ†ã‚­ã‚¹ãƒˆã‚»ã‚°ãƒ¡ãƒ³ãƒˆãŒã‚ã‚Šã¾ã›ã‚“' });
      }

      const session = createSession(sessionId, 'text_input', 0, 'text');
      session.segments = segments;

      res.json({
        sessionId,
        status: 'processing',
        type: 'text',
        segmentCount: segments.length
      });

      runTextPipeline(sessionId, segments, meetingMeta);
      return;
    }

    // Case 2: File uploaded
    if (!req.file) {
      return res.status(400).json({ error: 'ãƒ•ã‚¡ã‚¤ãƒ«ã¾ãŸã¯ãƒ†ã‚­ã‚¹ãƒˆãŒå¿…è¦ã§ã™' });
    }

    const filePath = req.file.path;
    const originalName = req.file.originalname;
    const mimetype = req.file.mimetype;

    // Determine input type from MIME type or extension
    const isText = mimetype.startsWith('text/') ||
      /\.(txt|csv|log|md|text)$/i.test(originalName);
    const isMedia = mimetype.startsWith('audio/') ||
      mimetype.startsWith('video/') ||
      /\.(mp3|wav|m4a|ogg|flac|webm|mp4|mpeg|mov)$/i.test(originalName);

    if (isText) {
      // Text file pipeline
      const fileContent = fs.readFileSync(filePath, 'utf-8');
      fs.unlink(filePath, () => {}); // Clean up uploaded file

      if (fileContent.trim().length === 0) {
        return res.status(400).json({ error: 'ãƒ†ã‚­ã‚¹ãƒˆãƒ•ã‚¡ã‚¤ãƒ«ãŒç©ºã§ã™' });
      }
      if (fileContent.length > MAX_TEXT_LENGTH) {
        return res.status(400).json({
          error: `ãƒ†ã‚­ã‚¹ãƒˆãŒé•·ã™ãŽã¾ã™ï¼ˆæœ€å¤§${MAX_TEXT_LENGTH.toLocaleString()}æ–‡å­—ï¼‰ã€‚ç¾åœ¨: ${fileContent.length.toLocaleString()}æ–‡å­—`
        });
      }

      const segments = segmentText(fileContent.trim());
      if (segments.length === 0) {
        return res.status(400).json({ error: 'æœ‰åŠ¹ãªãƒ†ã‚­ã‚¹ãƒˆã‚»ã‚°ãƒ¡ãƒ³ãƒˆãŒã‚ã‚Šã¾ã›ã‚“' });
      }

      const session = createSession(sessionId, originalName, 0, 'text');
      session.segments = segments;

      res.json({
        sessionId,
        status: 'processing',
        type: 'text',
        fileName: originalName,
        segmentCount: segments.length
      });

      const meetingMeta = req.body ? tryParseJSON(req.body.meetingMeta) : undefined;
      runTextPipeline(sessionId, segments, meetingMeta);

    } else if (isMedia) {
      // Audio/video pipeline (same as /api/transcribe)
      const apiKey = process.env.OPENAI_API_KEY;
      if (!apiKey) {
        fs.unlink(filePath, () => {});
        return res.status(500).json({ error: 'OPENAI_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“' });
      }

      const mediaInfo = await getMediaInfo(filePath);
      const chunkDir = path.join(DATA_DIR, 'uploads', `chunks_${sessionId}`);
      const chunks = await splitIntoChunks(filePath, chunkDir);

      const session = createSession(sessionId, originalName, chunks.length, 'audio');
      startPhaseTimer(session, 'transcribing');

      res.json({
        sessionId,
        status: 'processing',
        type: 'audio',
        totalChunks: chunks.length,
        duration: mediaInfo.duration,
        fileName: originalName
      });

      // Background audio processing
      (async () => {
        try {
          const chunkResults = await processParallel(chunks, async (chunk, i) => {
            try {
              session.chunks[i].status = 'processing';
              sendSSE(sessionId, { type: 'chunk_start', index: i });

              const result = await transcribeChunk(chunk);

              session.chunks[i].status = 'completed';
              session.completedChunks++;
              sendSSE(sessionId, {
                type: 'chunk_complete',
                index: i,
                completedChunks: session.completedChunks,
                totalChunks: session.totalChunks
              });

              return result;
            } catch (err) {
              session.chunks[i].status = 'failed';
              session.chunks[i].error = err.message;
              sendSSE(sessionId, { type: 'chunk_error', index: i, error: err.message });
              throw err;
            }
          }, MAX_PARALLEL_WHISPER, WHISPER_RATE_DELAY_MS);

          let globalId = 0;
          const allSegments = [];
          for (let i = 0; i < chunkResults.length; i++) {
            const offset = chunks[i].startTime;
            const segs = chunkResults[i].segments || [];
            for (const seg of segs) {
              allSegments.push({
                id: globalId++,
                start: seg.start + offset,
                end: seg.end + offset,
                text: seg.text.trim(),
                avg_logprob: seg.avg_logprob,
                no_speech_prob: seg.no_speech_prob
              });
            }
          }

          session.segments = allSegments;
          session.currentPhase = 'transcribed';
          endPhaseTimer(session, 'transcribing');
          sendSSE(sessionId, { type: 'phase_complete', phase: 'transcribing', segmentCount: allSegments.length });

          const timestamp = Date.now();
          const resultPath = path.join(DATA_DIR, 'results', `whisper_${timestamp}.json`);
          fs.writeFileSync(resultPath, JSON.stringify({
            text: allSegments.map(s => s.text).join(' '),
            language: 'ja',
            duration: mediaInfo.duration,
            segments: allSegments
          }, null, 2), 'utf-8');

          fs.unlink(filePath, () => {});
          cleanupChunks(chunks);
          cleanupDir(chunkDir);

        } catch (err) {
          session.status = 'error';
          session.error = err.message;
          finishPipeline(session);
          sendSSE(sessionId, { type: 'error', error: err.message });

          fs.unlink(filePath, () => {});
          cleanupChunks(chunks);
          cleanupDir(chunkDir);
        }
      })();

    } else {
      fs.unlink(filePath, () => {});
      return res.status(400).json({ error: `å¯¾å¿œã—ã¦ã„ãªã„ãƒ•ã‚¡ã‚¤ãƒ«å½¢å¼ã§ã™: ${mimetype}` });
    }

  } catch (err) {
    console.error('Unified process error:', err);
    if (req.file) fs.unlink(req.file.path, () => {});
    res.status(500).json({ error: `å‡¦ç†ã‚¨ãƒ©ãƒ¼: ${err.message}` });
  }
});

// POST /api/assign-speakers - Batched speaker diarization via Claude
app.post('/api/assign-speakers', async (req, res) => {
  try {
    const { segments, sessionId } = req.body;
    if (!segments || !Array.isArray(segments)) {
      return res.status(400).json({ error: 'segments ãŒå¿…è¦ã§ã™' });
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'ANTHROPIC_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“ã€‚.env ãƒ•ã‚¡ã‚¤ãƒ«ã‚’ç¢ºèªã—ã¦ãã ã•ã„ã€‚' });
    }

    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        session.currentPhase = 'speakers';
        startPhaseTimer(session, 'speakers');
        sendSSE(sessionId, { type: 'phase_start', phase: 'speakers' });
      }
    }

    const speakerSegments = await assignSpeakersBatch(segments, apiKey);

    // Save result
    const timestamp = Date.now();
    const resultPath = path.join(DATA_DIR, 'results', `speakers_${timestamp}.json`);
    fs.writeFileSync(resultPath, JSON.stringify(speakerSegments, null, 2), 'utf-8');

    // Update session
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        session.rawTranscripts = speakerSegments;
        session.currentPhase = 'speakers_done';
        endPhaseTimer(session, 'speakers');
        sendSSE(sessionId, { type: 'phase_complete', phase: 'speakers', speakerCount: new Set(speakerSegments.map(s => s.speaker)).size });
      }
    }

    res.json({
      rawTranscripts: speakerSegments,
      speakerCount: new Set(speakerSegments.map(s => s.speaker)).size,
      savedTo: resultPath
    });
  } catch (err) {
    console.error('Speaker assignment error:', err);
    res.status(500).json({ error: `è©±è€…æŽ¨å®šã‚¨ãƒ©ãƒ¼: ${err.message}` });
  }
});

// POST /api/enhance-transcript - VoiceOS transcript enhancement via Claude
app.post('/api/enhance-transcript', async (req, res) => {
  try {
    const { rawTranscripts, options, sessionId } = req.body;
    if (!rawTranscripts || !Array.isArray(rawTranscripts)) {
      return res.status(400).json({ error: 'rawTranscripts ãŒå¿…è¦ã§ã™' });
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'ANTHROPIC_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“' });
    }

    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        session.currentPhase = 'enhancing';
        startPhaseTimer(session, 'enhancing');
        sendSSE(sessionId, { type: 'phase_start', phase: 'enhancing' });
      }
    }

    const enhanceOptions = {
      removeFiller: true,
      fixGrammar: true,
      professionalFormat: true,
      language: 'auto',
      level: 'standard',
      ...options
    };

    const result = await enhanceTranscripts(
      rawTranscripts,
      enhanceOptions,
      withRetry,
      (progress) => {
        if (sessionId) {
          sendSSE(sessionId, {
            type: 'enhance_progress',
            ...progress
          });
        }
      }
    );

    // Update session
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        session.enhancedTranscripts = result.enhancedTranscripts;
        session.currentPhase = 'enhanced';
        endPhaseTimer(session, 'enhancing');
        sendSSE(sessionId, {
          type: 'phase_complete',
          phase: 'enhancing',
          changes: result.changes
        });
      }
    }

    res.json(result);
  } catch (err) {
    console.error('Enhancement error:', err);
    if (req.body.sessionId) {
      const session = sessions.get(req.body.sessionId);
      if (session) {
        endPhaseTimer(session, 'enhancing');
        sendSSE(req.body.sessionId, { type: 'enhance_error', error: err.message });
      }
    }
    res.status(500).json({ error: `ç™ºè¨€éŒ²å¼·åŒ–ã‚¨ãƒ©ãƒ¼: ${err.message}` });
  }
});

// POST /api/generate-minutes - Minutes generation via GPT-4o-mini
app.post('/api/generate-minutes', async (req, res) => {
  try {
    const { rawTranscripts, segments: inputSegments, meetingMeta, sessionId } = req.body;
    if (!rawTranscripts || !Array.isArray(rawTranscripts)) {
      return res.status(400).json({ error: 'rawTranscripts ãŒå¿…è¦ã§ã™' });
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'OPENAI_API_KEY ãŒè¨­å®šã•ã‚Œã¦ã„ã¾ã›ã‚“' });
    }

    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        session.currentPhase = 'minutes';
        startPhaseTimer(session, 'minutes');
        sendSSE(sessionId, { type: 'phase_start', phase: 'minutes' });
      }
    }

    const transcriptText = rawTranscripts.map(s =>
      `[${formatTime(s.start)}] ${s.speaker}: ${s.text}`
    ).join('\n');

    const prompt = `ã‚ãªãŸã¯è­°äº‹éŒ²ä½œæˆã®å°‚é–€å®¶ã§ã™ã€‚ä»¥ä¸‹ã®ä¼šè­°ã®ç™ºè¨€éŒ²ã‹ã‚‰ã€æ§‹é€ åŒ–ã•ã‚ŒãŸè­°äº‹éŒ²JSONã‚’ä½œæˆã—ã¦ãã ã•ã„ã€‚

ã€ç™ºè¨€éŒ²ã€‘
${transcriptText}

ã€å‡ºåŠ›å½¢å¼ã€‘
ä»¥ä¸‹ã®JSONå½¢å¼ã§å‡ºåŠ›ã—ã¦ãã ã•ã„ã€‚JSONã®ã¿ã‚’è¿”ã—ã€èª¬æ˜Žæ–‡ã¯ä¸è¦ã§ã™ã€‚

{
  "title": "ä¼šè­°ã‚¿ã‚¤ãƒˆãƒ«ï¼ˆå†…å®¹ã‹ã‚‰æŽ¨å®šï¼‰",
  "date": "${meetingMeta?.date || new Date().toISOString().split('T')[0]}",
  "duration_minutes": ${meetingMeta?.duration ? Math.ceil(meetingMeta.duration / 60) : '"ä¸æ˜Ž"'},
  "participants": ["A", "B"],
  "summary": "ä¼šè­°ã®æ¦‚è¦ï¼ˆ2-3æ–‡ï¼‰",
  "agenda_items": [
    {
      "topic": "è­°é¡Œå",
      "discussion": "è­°è«–ã®å†…å®¹è¦ç´„",
      "decisions": ["æ±ºå®šäº‹é …1"],
      "action_items": [
        {
          "task": "ã‚¿ã‚¹ã‚¯å†…å®¹",
          "assignee": "æ‹…å½“è€…",
          "deadline": "æœŸé™ï¼ˆè¨€åŠãŒã‚ã‚Œã°ï¼‰"
        }
      ]
    }
  ],
  "key_points": ["é‡è¦ãƒã‚¤ãƒ³ãƒˆ1", "é‡è¦ãƒã‚¤ãƒ³ãƒˆ2"],
  "next_steps": ["æ¬¡ã®ã‚¹ãƒ†ãƒƒãƒ—1"]
}`;

    const gptData = await withRetry(async () => {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3
        })
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`GPT API ${response.status}: ${errText}`);
      }

      return await response.json();
    });

    const content = gptData.choices[0].message.content;
    let minutes;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      minutes = JSON.parse(jsonMatch[0]);
    } else {
      minutes = JSON.parse(content);
    }

    // Save complete result with all data
    const timestamp = Date.now();
    const resultPath = path.join(DATA_DIR, 'results', `minutes_${timestamp}.json`);

    // Resolve segments: from request body, session, or empty
    let resolvedSegments = inputSegments || [];
    if ((!resolvedSegments || resolvedSegments.length === 0) && sessionId) {
      const session = sessions.get(sessionId);
      if (session && session.segments) {
        resolvedSegments = session.segments;
      }
    }

    // Resolve inputType from session
    let inputType = 'audio';
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) inputType = session.inputType;
    }

    const completeResult = {
      minutes,
      rawTranscripts,
      segments: resolvedSegments,
      meetingMeta: meetingMeta || {},
      inputType,
      generatedAt: new Date().toISOString()
    };
    fs.writeFileSync(resultPath, JSON.stringify(completeResult, null, 2), 'utf-8');

    // Update session
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        session.minutes = minutes;
        session.status = 'completed';
        session.currentPhase = 'done';
        endPhaseTimer(session, 'minutes');
        finishPipeline(session);
        sendSSE(sessionId, { type: 'phase_complete', phase: 'minutes' });
        sendSSE(sessionId, { type: 'complete', minutes });
      }
    }

    res.json({ minutes, savedTo: resultPath });
  } catch (err) {
    console.error('Minutes generation error:', err);
    res.status(500).json({ error: `è­°äº‹éŒ²ç”Ÿæˆã‚¨ãƒ©ãƒ¼: ${err.message}` });
  }
});

// POST /api/analyze-minutes - フロントエンド用議事録生成 (text + members形式)
app.post('/api/analyze-minutes', async (req, res) => {
  try {
    const { text, members } = req.body;
    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      return res.status(400).json({ error: 'テキストが入力されていません' });
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'OPENAI_API_KEY が設定されていません' });
    }

    const participantList = Array.isArray(members) && members.length > 0
      ? members.filter(m => m && m.trim()).join('、')
      : '不明';

    const prompt = `あなたは議事録作成の専門家です。以下の会議の発言録から、構造化された議事録JSONを作成してください。

【参加者】
${participantList}

【発言録】
${text.slice(0, 80000)}

【出力形式】
以下のJSONのみを返してください。説明文は不要です。

{
  "title": "会議タイトル（内容から推定）",
  "date": "${new Date().toISOString().split('T')[0]}",
  "participants": ["参加者1", "参加者2"],
  "summary": "会議の概要（2-3文）",
  "agenda_items": [
    {
      "topic": "議題名",
      "discussion": "議論の内容要約",
      "decisions": ["決定事項1"],
      "action_items": [
        {
          "task": "タスク内容",
          "assignee": "担当者",
          "deadline": "期限（言及があれば）"
        }
      ]
    }
  ],
  "key_points": ["重要ポイント1", "重要ポイント2"],
  "next_steps": ["次のステップ1"]
}`;

    const gptData = await withRetry(async () => {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3
        }),
        signal: AbortSignal.timeout(60000)
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`GPT API ${response.status}: ${errText}`);
      }

      return await response.json();
    });

    const content = gptData.choices[0].message.content;
    let minutes;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      minutes = JSON.parse(jsonMatch[0]);
    } else {
      minutes = JSON.parse(content);
    }

    // Save result
    const timestamp = Date.now();
    const resultPath = path.join(DATA_DIR, 'results', `minutes_${timestamp}.json`);
    fs.writeFileSync(resultPath, JSON.stringify({
      minutes,
      generatedAt: new Date().toISOString(),
      source: 'analyze-minutes'
    }, null, 2), 'utf-8');

    res.json({ minutes, savedTo: resultPath });
  } catch (err) {
    console.error('Analyze-minutes error:', err);
    res.status(500).json({ error: `議事録生成エラー: ${err.message}` });
  }
});

// GET /api/speaker-stats/:sessionId - セッションの話者統計
app.get('/api/speaker-stats/:sessionId', (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  const segments = session.enhancedTranscripts || session.rawTranscripts || session.segments || [];
  if (segments.length === 0) return res.status(400).json({ error: 'No segments available' });
  res.json(computeSpeakerStats(segments));
});

// POST /api/speaker-stats - セグメントから話者統計計算
app.post('/api/speaker-stats', (req, res) => {
  const { segments } = req.body;
  if (!segments || !Array.isArray(segments)) return res.status(400).json({ error: 'segments required' });
  res.json(computeSpeakerStats(segments));
});

// Stub: /api/analytics (フロントエンドのトラッキング用、404を防止)
app.post('/api/analytics', (req, res) => {
  res.json({ ok: true });
});
app.get('/api/analytics', (req, res) => {
  res.json({ ok: true });
});

// GET /api/results - List saved results (with search, sort, pagination)
app.get('/api/results', (req, res) => {
  const resultsDir = path.join(DATA_DIR, 'results');
  const { search, sort, limit, offset } = req.query;

  let files = fs.readdirSync(resultsDir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      const filePath = path.join(resultsDir, f);
      const stat = fs.statSync(filePath);
      const entry = { name: f, size: stat.size, created: stat.birthtime };

      // Load summary data for search/sort by title
      if (search || sort === 'title') {
        try {
          const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
          entry.title = data.minutes?.title || null;
          entry.summary = data.minutes?.summary || null;
          entry.inputType = data.inputType || null;
        } catch (e) {
          // File could not be parsed, skip enrichment
        }
      }

      return entry;
    });

  // Search filter
  if (search) {
    const keyword = search.toLowerCase();
    files = files.filter(f => {
      const nameMatch = f.name.toLowerCase().includes(keyword);
      const titleMatch = f.title && f.title.toLowerCase().includes(keyword);
      const summaryMatch = f.summary && f.summary.toLowerCase().includes(keyword);
      return nameMatch || titleMatch || summaryMatch;
    });
  }

  // Sort
  if (sort === 'title') {
    files.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'ja'));
  } else {
    // Default: sort by date (newest first)
    files.sort((a, b) => new Date(b.created) - new Date(a.created));
  }

  // Pagination
  const total = files.length;
  const offsetNum = parseInt(offset, 10) || 0;
  const limitNum = parseInt(limit, 10) || 0;

  if (limitNum > 0) {
    files = files.slice(offsetNum, offsetNum + limitNum);
  } else if (offsetNum > 0) {
    files = files.slice(offsetNum);
  }

  res.json({
    total,
    offset: offsetNum,
    limit: limitNum || total,
    results: files
  });
});

// GET /api/results/:filename - Get specific result
app.get('/api/results/:filename', (req, res) => {
  const filePath = path.join(DATA_DIR, 'results', req.params.filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'ãƒ•ã‚¡ã‚¤ãƒ«ãŒè¦‹ã¤ã‹ã‚Šã¾ã›ã‚“' });
  }
  const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  res.json(data);
});

// --- Helpers ---

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function tryParseJSON(value) {
  if (!value) return undefined;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return undefined;
  }
}

// Serve React build in production
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '..', 'build')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'build', 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`MeetingOS Server running on http://localhost:${PORT}`);
  console.log(`OpenAI API Key: ${process.env.OPENAI_API_KEY ? 'SET' : 'NOT SET'}`);
  console.log(`Anthropic API Key: ${process.env.ANTHROPIC_API_KEY ? 'SET' : 'NOT SET'}`);
  console.log(`Max file size: 4GB | Chunk duration: 3min | Parallel workers: ${MAX_PARALLEL_WHISPER}`);
});
