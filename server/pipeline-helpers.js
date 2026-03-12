const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');

/**
 * Format seconds to MM:SS string
 */
function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/**
 * Build the speaker assignment prompt from segments
 */
function buildSpeakerPrompt(segments) {
  const segmentList = segments.map((s, i) =>
    `[${i}] ${formatTime(s.start)} - ${formatTime(s.end)}: ${s.text}`
  ).join('\n');

  return `あなたは会議音声の話者推定（Speaker Diarization）の専門家です。
以下のセグメント一覧を分析し、各セグメントに話者ラベルを割り当ててください。

【最重要ルール: 同一話者の連続について】
- 同一話者が5〜20セグメント以上連続するのは非常に自然な現象です（プレゼンテーション、報告、説明など）
- 話者交代の根拠がない限り、前のセグメントと同じ話者を割り当ててください
- 「話者が偏っている」と感じても、根拠なく均等に分配しないでください

【話者交代を判定する基準】
以下のいずれかが明確に見られる場合のみ話者を切り替えてください:
1. 呼びかけ・応答パターン: 「〇〇さん」「はい」のような明示的なやり取り
2. 質問→回答: 疑問文の直後に回答が来る場合（ただし独り言の疑問は除く）
3. 視点・立場の変化: 「私の部署では」→「うちのチームでは」のように異なる立場からの発言
4. 割り込み・相槌からの展開: 短い相槌「そうですね」「なるほど」の後に新しい話題を展開する場合
5. 敬語レベルの変化: 同一発言内で敬語の使い方が明らかに変わる場合

【話者交代でないもの（同一話者の継続）】
- 同じ話題を続けて説明している
- 文が途中で切れて次のセグメントに続いている
- 接続詞（「それで」「あと」「次に」）で始まる連続
- 言い直し・補足をしている

【ラベルルール】
- 話者は A, B, C... のようにラベル付け
- 話者数は内容から自然に判断（通常2〜6名）
- 最初に長く話す人物をAとする

【セグメント一覧】
${segmentList}

【出力形式】
以下のJSON配列のみを返してください。説明文やマークダウン記法は不要です。
[{"id":0,"speaker":"A","start":0.0,"end":5.2,"text":"..."},{"id":1,"speaker":"A","start":5.5,"end":10.1,"text":"..."}]

全${segments.length}セグメント分を必ず含めてください。idは元のセグメント番号をそのまま使用してください。`;
}

/**
 * Build the minutes generation prompt from transcripts and metadata
 */
function buildMinutesPrompt(transcriptText, meetingMeta) {
  return `あなたは議事録作成の専門家です。以下の会議の発言録から、構造化された議事録JSONを作成してください。

【発言録】
${transcriptText}

【出力形式】
以下のJSON形式で出力してください。JSONのみを返し、説明文は不要です。

{
  "title": "会議タイトル（内容から推定）",
  "date": "${meetingMeta?.date || new Date().toISOString().split('T')[0]}",
  "duration_minutes": ${meetingMeta?.duration ? Math.ceil(meetingMeta.duration / 60) : '"不明"'},
  "participants": ["A", "B"],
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
}

/**
 * Format transcripts into a text block for minutes generation
 */
function formatTranscriptText(speakerSegments) {
  return speakerSegments.map(s =>
    `[${formatTime(s.start)}] ${s.speaker}: ${s.text}`
  ).join('\n');
}

/**
 * Parse JSON from an AI response that may contain surrounding text/markdown
 */
function parseJsonFromAIResponse(content, type = 'object') {
  const pattern = type === 'array' ? /\[[\s\S]*\]/ : /\{[\s\S]*\}/;
  const match = content.match(pattern);
  if (match) {
    return JSON.parse(match[0]);
  }
  return JSON.parse(content);
}

/**
 * Merge chunk results into a single ordered segment list
 */
function mergeChunkSegments(chunkResults, chunks) {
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
  return allSegments;
}

/**
 * Save a JSON result to data/results/
 */
function saveResult(prefix, data) {
  const timestamp = Date.now();
  const resultPath = path.join(DATA_DIR, 'results', `${prefix}_${timestamp}.json`);
  fs.writeFileSync(resultPath, JSON.stringify(data, null, 2), 'utf-8');
  return resultPath;
}

/**
 * Try parsing a value as JSON; return the object as-is if already an object
 */
function tryParseJSON(value) {
  if (!value) return undefined;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return undefined;
  }
}

module.exports = {
  formatTime,
  buildSpeakerPrompt,
  buildMinutesPrompt,
  formatTranscriptText,
  parseJsonFromAIResponse,
  mergeChunkSegments,
  saveResult,
  tryParseJSON,
  DATA_DIR
};
