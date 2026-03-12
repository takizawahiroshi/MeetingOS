const ENHANCE_BATCH_SIZE = 50;
const MAX_PARALLEL_ENHANCE = 3;
const ENHANCE_RATE_DELAY_MS = 500;

// Filler words to detect/count (removal is done by Claude for context-awareness)
const JAPANESE_FILLERS = [
  'えーと', 'あのー', 'まあ', 'なんか', 'ちょっと', 'そのー',
  'えー', 'うーん', 'ええと', 'あの', 'えっと', 'まぁ', 'んー'
];

const ENGLISH_FILLERS = [
  'um', 'uh', 'like', 'you know', 'i mean', 'basically',
  'actually', 'literally', 'kind of', 'sort of', 'right',
  'you see', 'well um', 'so basically'
];

// Common speech-to-text misrecognitions for technical terms
const TECH_CORRECTIONS = {
  'えーぴーあい': 'API',
  'ジェーソン': 'JSON',
  'エーアイ': 'AI',
  'ユーアイ': 'UI',
  'ユーエックス': 'UX',
  'エスエスエイチ': 'SSH',
  'エイチティーティーピー': 'HTTP',
  'エスキューエル': 'SQL',
  'シーエスエス': 'CSS',
  'エイチティーエムエル': 'HTML',
  'ジャバスクリプト': 'JavaScript',
  'タイプスクリプト': 'TypeScript',
  'パイソン': 'Python',
  'ギットハブ': 'GitHub',
  'ギット': 'Git',
  'ドッカー': 'Docker',
  'クーバネティス': 'Kubernetes',
  'エーダブリューエス': 'AWS',
  'アジュール': 'Azure',
};

function detectLanguage(segments) {
  const allText = segments.map(s => s.text).join('');
  const jpChars = (allText.match(/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/g) || []).length;
  const enChars = (allText.match(/[a-zA-Z]/g) || []).length;
  const total = jpChars + enChars;
  if (total === 0) return 'ja';
  const jpRatio = jpChars / total;
  if (jpRatio > 0.3) return 'ja';
  if (jpRatio < 0.1) return 'en';
  return 'mixed';
}

function detectMeetingType(segments) {
  const allText = segments.map(s => s.text).join(' ').toLowerCase();

  const patterns = {
    standup: ['進捗', '昨日', '今日やること', 'ブロッカー', 'blocker', 'yesterday', 'today', 'standup', '朝会'],
    review: ['レビュー', 'review', 'フィードバック', 'feedback', '修正', '改善', 'PR', 'プルリク'],
    brainstorm: ['アイデア', 'idea', 'ブレスト', 'brainstorm', 'どう思う', '提案', 'proposal'],
    planning: ['スプリント', 'sprint', '計画', 'plan', 'マイルストーン', 'milestone', 'スケジュール', 'schedule', '見積もり', 'estimate'],
    retrospective: ['振り返り', 'retro', 'KPT', 'keep', 'problem', 'try', '良かった', '改善点'],
  };

  let bestType = 'general';
  let bestScore = 0;

  for (const [type, keywords] of Object.entries(patterns)) {
    const score = keywords.reduce((sum, kw) => {
      const regex = new RegExp(kw, 'gi');
      const matches = allText.match(regex);
      return sum + (matches ? matches.length : 0);
    }, 0);
    if (score > bestScore) {
      bestScore = score;
      bestType = type;
    }
  }

  return bestScore >= 2 ? bestType : 'general';
}

function countFillers(text, language) {
  let count = 0;
  const fillers = language === 'en' ? ENGLISH_FILLERS :
    language === 'mixed' ? [...JAPANESE_FILLERS, ...ENGLISH_FILLERS] :
    JAPANESE_FILLERS;

  for (const filler of fillers) {
    const regex = new RegExp(`(^|[\\s、,])${filler}([\\s、,。.]|$)`, 'gi');
    const matches = text.match(regex);
    if (matches) count += matches.length;
  }
  return count;
}

function applyTechCorrections(text) {
  let corrected = text;
  let corrections = 0;
  for (const [wrong, right] of Object.entries(TECH_CORRECTIONS)) {
    const regex = new RegExp(wrong, 'g');
    const matches = corrected.match(regex);
    if (matches) {
      corrections += matches.length;
      corrected = corrected.replace(regex, right);
    }
  }
  return { text: corrected, corrections };
}

function buildEnhancePrompt(segments, options, language, meetingType, level) {
  const segmentList = segments.map((s, i) =>
    `[${i}] ${s.speaker || '-'}: ${s.text}`
  ).join('\n');

  const levelDescriptions = {
    light: '最小限の修正のみ。明らかなフィラーワードの除去と基本的な句読点の追加のみ行う。話者の自然な話し方をできるだけ保持する。',
    standard: '標準的な修正。フィラーワードの除去、文法の修正、適切な句読点の追加を行う。話者の意図を保持しつつ読みやすくする。',
    aggressive: '積極的な修正。フィラーワードの完全除去、文法の全面的な修正、文体の統一、冗長な表現の簡潔化を行う。議事録として最適な形式にする。'
  };

  const langInstruction = language === 'ja'
    ? '主に日本語のテキストです。日本語の文法規則と句読点（。、！？）を使用してください。'
    : language === 'en'
    ? 'Primarily English text. Use English grammar rules and punctuation.'
    : '日本語と英語が混在しています。各セグメントの言語に合わせて適切な文法と句読点を使用してください。';

  const meetingContext = meetingType !== 'general'
    ? `この会議は「${meetingType}」タイプです。このコンテキストに合わせてフォーマリティレベルを調整してください。`
    : '';

  const tasks = [];
  if (options.removeFiller) {
    tasks.push(`- フィラーワード除去: ${language === 'en' ? 'um, uh, like, you know, I mean, basically, actually, literally, kind of, sort of' : 'えーと, あのー, まあ, なんか, ちょっと, そのー, えー, うーん, ええと'} などを意味を変えずに除去`);
  }
  if (options.fixGrammar) {
    tasks.push('- 文法修正: 音声認識の誤りを修正。助詞の誤り（は/が、に/で等）、主語動詞の一致、時制の一貫性を修正');
  }
  if (options.professionalFormat) {
    tasks.push('- プロフェッショナルフォーマット: 適切な句読点の追加、長い文の分割、数字・日付・技術用語の統一表記');
  }

  return `あなたは会議の発言録を整形・校正する専門家です。

【修正レベル】
${levelDescriptions[level] || levelDescriptions.standard}

【言語】
${langInstruction}

${meetingContext}

【実行タスク】
${tasks.join('\n')}

【重要な注意事項】
- 話者の意図や意味を絶対に変えないこと
- 技術的な議論ではコード構文を「修正」しないこと
- 「考えさせてください」「えーと...」のような思考プロセスを示す表現は、文脈上重要な場合は保持する
- 各セグメントのIDと話者ラベルはそのまま維持する

【入力セグメント】
${segmentList}

【出力形式】
以下のJSON配列のみを返してください。説明文やマークダウン記法は不要です。
各セグメントに "enhanced" フィールドを追加し、修正後のテキストを入れてください。
変更がない場合は元のテキストをそのまま "enhanced" に入れてください。

[{"id":0,"speaker":"A","original":"元テキスト","enhanced":"修正後テキスト"},...]

全${segments.length}セグメント分を必ず含めてください。`;
}

async function enhanceBatch(segments, options, language, meetingType, level, _apiKeyUnused, withRetry) {
  const prompt = buildEnhancePrompt(segments, options, language, meetingType, level);

  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  let responseContent;

  // Try Anthropic Claude first
  if (anthropicKey) {
    try {
      const data = await withRetry(async () => {
        const response = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': anthropicKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            model: 'claude-sonnet-4-5-20250929',
            max_tokens: 8000,
            messages: [{ role: 'user', content: prompt }]
          })
        });

        if (!response.ok) {
          const errText = await response.text();
          throw new Error(`Claude API ${response.status}: ${errText}`);
        }

        return await response.json();
      });
      responseContent = data.content[0].text;
    } catch (claudeErr) {
      console.warn(`[Enhance] Claude failed: ${claudeErr.message}`);
    }
  }

  // Fallback to OpenAI GPT
  if (!responseContent && openaiKey) {
    try {
      const data = await withRetry(async () => {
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
          throw new Error(`OpenAI API ${response.status}: ${errText}`);
        }

        return await response.json();
      });
      responseContent = data.choices[0].message.content;
    } catch (openaiErr) {
      console.error(`[Enhance] OpenAI also failed: ${openaiErr.message}`);
    }
  }

  // Both failed - return unchanged
  if (!responseContent) {
    console.error('[Enhance] Both APIs failed. Returning segments unchanged.');
    return segments.map((s, i) => ({
      id: s.id ?? i,
      speaker: s.speaker,
      original: s.text,
      enhanced: s.text
    }));
  }

  const jsonMatch = responseContent.match(/\[[\s\S]*\]/);
  try {
    return jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(responseContent);
  } catch (parseErr) {
    console.error('VoiceOS enhance parse error:', parseErr.message);
    return segments.map((s, i) => ({
      id: s.id ?? i,
      speaker: s.speaker,
      original: s.text,
      enhanced: s.text
    }));
  }
}

async function enhanceTranscripts(rawTranscripts, options, withRetry, onProgress) {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!anthropicKey && !openaiKey) throw new Error('ANTHROPIC_API_KEY または OPENAI_API_KEY のいずれかが必要です');
  const apiKey = anthropicKey || openaiKey;

  const language = options.language === 'auto'
    ? detectLanguage(rawTranscripts)
    : options.language || 'ja';
  const meetingType = detectMeetingType(rawTranscripts);
  const level = options.level || 'standard';

  // Pre-process: apply tech corrections
  const preprocessed = rawTranscripts.map(s => {
    const { text: corrected, corrections } = applyTechCorrections(s.text);
    return { ...s, text: corrected, techCorrections: corrections };
  });

  // Count fillers before enhancement
  const totalFillersBefore = preprocessed.reduce(
    (sum, s) => sum + countFillers(s.text, language), 0
  );

  // Split into batches
  const batches = [];
  for (let i = 0; i < preprocessed.length; i += ENHANCE_BATCH_SIZE) {
    batches.push(preprocessed.slice(i, i + ENHANCE_BATCH_SIZE));
  }

  let allResults = [];
  let completedBatches = 0;

  // Process batches with limited parallelism
  const batchProcessor = async (batch, batchIndex) => {
    const result = await enhanceBatch(batch, options, language, meetingType, level, apiKey, withRetry);
    completedBatches++;
    if (onProgress) {
      onProgress({
        completedBatches,
        totalBatches: batches.length,
        completedSegments: Math.min((batchIndex + 1) * ENHANCE_BATCH_SIZE, preprocessed.length),
        totalSegments: preprocessed.length,
        percentage: Math.round((completedBatches / batches.length) * 100)
      });
    }
    return result;
  };

  // Process batches with rate limiting
  const results = new Array(batches.length);
  let index = 0;

  async function worker() {
    while (index < batches.length) {
      const i = index++;
      results[i] = await batchProcessor(batches[i], i);
      if (ENHANCE_RATE_DELAY_MS > 0 && index < batches.length) {
        await new Promise(resolve => setTimeout(resolve, ENHANCE_RATE_DELAY_MS));
      }
    }
  }

  const workers = Array(Math.min(MAX_PARALLEL_ENHANCE, batches.length))
    .fill(0)
    .map(() => worker());
  await Promise.all(workers);

  for (const batchResult of results) {
    allResults = allResults.concat(batchResult);
  }

  // Build enhanced transcripts, preserving original segment structure
  const enhancedTranscripts = rawTranscripts.map((original, i) => {
    const enhanced = allResults[i];
    return {
      ...original,
      originalText: original.text,
      text: enhanced ? enhanced.enhanced : original.text
    };
  });

  // Calculate statistics
  const totalFillersAfter = enhancedTranscripts.reduce(
    (sum, s) => sum + countFillers(s.text, language), 0
  );
  const techCorrections = preprocessed.reduce(
    (sum, s) => sum + (s.techCorrections || 0), 0
  );

  let grammarFixed = 0;
  let formatted = 0;
  for (let i = 0; i < enhancedTranscripts.length; i++) {
    const orig = rawTranscripts[i].text;
    const enh = enhancedTranscripts[i].text;
    if (orig !== enh) {
      // Count meaningful changes (not just filler removal)
      const origWords = orig.split(/[\s、。,.\u3000]+/).filter(Boolean);
      const enhWords = enh.split(/[\s、。,.\u3000]+/).filter(Boolean);
      const wordChanges = Math.abs(origWords.length - enhWords.length);
      if (wordChanges > 0 || orig.replace(/[\s、。,.\u3000]/g, '') !== enh.replace(/[\s、。,.\u3000]/g, '')) {
        grammarFixed++;
      }
      // Punctuation / formatting changes
      const origPunct = (orig.match(/[。、！？.,!?]/g) || []).length;
      const enhPunct = (enh.match(/[。、！？.,!?]/g) || []).length;
      if (enhPunct > origPunct) {
        formatted += (enhPunct - origPunct);
      }
    }
  }

  // Per-speaker metrics
  const speakerMetrics = {};
  for (const seg of enhancedTranscripts) {
    const speaker = seg.speaker || 'Unknown';
    if (!speakerMetrics[speaker]) {
      speakerMetrics[speaker] = { totalSegments: 0, modified: 0, fillersBefore: 0, fillersAfter: 0 };
    }
    speakerMetrics[speaker].totalSegments++;
    if (seg.originalText !== seg.text) {
      speakerMetrics[speaker].modified++;
    }
    speakerMetrics[speaker].fillersBefore += countFillers(seg.originalText, language);
    speakerMetrics[speaker].fillersAfter += countFillers(seg.text, language);
  }

  return {
    enhancedTranscripts,
    changes: {
      fillerRemoved: Math.max(0, totalFillersBefore - totalFillersAfter),
      grammarFixed,
      formatted,
      techCorrected: techCorrections,
      totalSegments: enhancedTranscripts.length,
      modifiedSegments: enhancedTranscripts.filter(s => s.originalText !== s.text).length
    },
    metadata: {
      language,
      meetingType,
      level,
      speakerMetrics
    }
  };
}

module.exports = {
  enhanceTranscripts,
  detectLanguage,
  detectMeetingType,
  countFillers,
  applyTechCorrections,
  ENHANCE_BATCH_SIZE
};
