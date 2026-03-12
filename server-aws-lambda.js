// server-aws-lambda.js
// AWS Lambda用サーバーサイド処理

const AWS = require('aws-sdk');
const axios = require('axios');
const { google } = require('googleapis');

// AWS設定
const s3 = new AWS.S3();
const ses = new AWS.SES({ region: 'us-east-1' });
const dynamodb = new AWS.DynamoDB.DocumentClient();

// 環境変数
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const CLAUDE_API_KEY = process.env.CLAUDE_API_KEY;
const GOOGLE_SERVICE_ACCOUNT = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT);
const DYNAMODB_TABLE = process.env.DYNAMODB_TABLE || 'MeetingOS_Jobs';
const MAX_CONCURRENT = 20; // 並列数20

/**
 * Lambda Handler - ジョブ作成
 */
exports.createJob = async (event) => {
  const body = JSON.parse(event.body);
  const { fileId, fileName, notificationEmail, driveOutputFolder } = body;
  
  const jobId = `job_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  // ジョブをDynamoDBに保存
  const job = {
    id: jobId,
    fileId,
    fileName,
    notificationEmail,
    driveOutputFolder,
    status: 'queued',
    progress: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  
  await dynamodb.put({
    TableName: DYNAMODB_TABLE,
    Item: job
  }).promise();
  
  // 非同期処理を開始（別Lambda呼び出し）
  const lambda = new AWS.Lambda();
  await lambda.invoke({
    FunctionName: 'MeetingOS-Processor',
    InvocationType: 'Event', // 非同期
    Payload: JSON.stringify({ jobId })
  }).promise();
  
  return {
    statusCode: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(job)
  };
};

/**
 * Lambda Handler - ジョブ処理
 */
exports.processJob = async (event) => {
  const { jobId } = event;
  
  try {
    // ジョブ情報取得
    const result = await dynamodb.get({
      TableName: DYNAMODB_TABLE,
      Key: { id: jobId }
    }).promise();
    
    const job = result.Item;
    if (!job) throw new Error('Job not found');
    
    // ステータス更新
    await updateJobStatus(jobId, 'processing', 0);
    
    // Google Driveからファイルダウンロード
    const fileBuffer = await downloadFromDrive(job.fileId);
    
    // メタデータ取得
    const metadata = await getVideoMetadata(fileBuffer);
    
    // チャンク分割（3分単位）
    const chunks = splitByDuration(metadata, job.fileName);
    
    // 並列20で処理
    const results = await processChunksParallel(fileBuffer, chunks, jobId, 20);
    
    // 結果統合
    const segments = mergeResults(results);
    await updateJobStatus(jobId, 'processing', 60);
    
    // 話者推定
    const rawTranscripts = await assignSpeakers(segments);
    await updateJobStatus(jobId, 'processing', 80);
    
    // 議事録生成
    const minutes = await generateMinutes(rawTranscripts);
    await updateJobStatus(jobId, 'processing', 90);
    
    // 結果をGoogle Driveに保存
    const outputUrls = await saveResultsToDrive(
      job.driveOutputFolder,
      job.fileName,
      { segments, rawTranscripts, minutes }
    );
    
    // 完了通知
    await sendNotification(job.notificationEmail, job.fileName, outputUrls);
    
    // ジョブ完了
    await updateJobStatus(jobId, 'completed', 100, outputUrls);
    
    return { success: true, jobId };
    
  } catch (err) {
    console.error('Processing error:', err);
    await updateJobStatus(jobId, 'failed', 0, null, err.message);
    throw err;
  }
};

/**
 * ジョブステータス更新
 */
async function updateJobStatus(jobId, status, progress, outputUrls = null, error = null) {
  const updateParams = {
    TableName: DYNAMODB_TABLE,
    Key: { id: jobId },
    UpdateExpression: 'SET #status = :status, progress = :progress, updatedAt = :updatedAt',
    ExpressionAttributeNames: {
      '#status': 'status'
    },
    ExpressionAttributeValues: {
      ':status': status,
      ':progress': progress,
      ':updatedAt': new Date().toISOString()
    }
  };
  
  if (outputUrls) {
    updateParams.UpdateExpression += ', outputUrls = :outputUrls';
    updateParams.ExpressionAttributeValues[':outputUrls'] = outputUrls;
  }
  
  if (error) {
    updateParams.UpdateExpression += ', error = :error';
    updateParams.ExpressionAttributeValues[':error'] = error;
  }
  
  await dynamodb.update(updateParams).promise();
}

/**
 * Google Driveからダウンロード
 */
async function downloadFromDrive(fileId) {
  const auth = new google.auth.GoogleAuth({
    credentials: GOOGLE_SERVICE_ACCOUNT,
    scopes: ['https://www.googleapis.com/auth/drive.readonly']
  });
  
  const drive = google.drive({ version: 'v3', auth });
  
  const response = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'arraybuffer' }
  );
  
  return Buffer.from(response.data);
}

/**
 * 並列チャンク処理
 */
async function processChunksParallel(fileBuffer, chunks, jobId, concurrency) {
  const results = new Array(chunks.length);
  const queue = [...chunks];
  
  async function processNext() {
    while (queue.length > 0) {
      const chunk = queue.shift();
      const index = chunk.index;
      
      try {
        // 音声抽出
        const audioBuffer = await extractAudioChunk(fileBuffer, chunk.startTime, chunk.endTime);
        
        // Whisper処理
        const segments = await transcribeWithWhisper(audioBuffer, index);
        
        results[index] = {
          segments,
          startTime: chunk.startTime,
          endTime: chunk.endTime
        };
        
        // 進捗更新
        const progress = Math.floor((results.filter(r => r).length / chunks.length) * 60);
        await updateJobStatus(jobId, 'processing', progress);
        
      } catch (err) {
        console.error(`Chunk ${index} error:`, err);
        results[index] = { error: err.message };
      }
    }
  }
  
  // 並列実行
  const workers = Array(Math.min(concurrency, chunks.length))
    .fill(null)
    .map(() => processNext());
  
  await Promise.all(workers);
  
  return results;
}

/**
 * 音声チャンク抽出
 */
async function extractAudioChunk(fileBuffer, startTime, endTime) {
  // FFmpeg使用（Lambda Layerで追加）
  const ffmpeg = require('fluent-ffmpeg');
  const ffmpegPath = '/opt/bin/ffmpeg';
  ffmpeg.setFfmpegPath(ffmpegPath);
  
  return new Promise((resolve, reject) => {
    const stream = require('stream');
    const bufferStream = new stream.PassThrough();
    bufferStream.end(fileBuffer);
    
    const chunks = [];
    
    ffmpeg(bufferStream)
      .setStartTime(startTime)
      .setDuration(endTime - startTime)
      .audioCodec('libmp3lame')
      .audioBitrate('96k')
      .audioFrequency(16000)
      .format('mp3')
      .on('error', reject)
      .on('end', () => resolve(Buffer.concat(chunks)))
      .pipe()
      .on('data', chunk => chunks.push(chunk));
  });
}

/**
 * Whisper文字起こし
 */
async function transcribeWithWhisper(audioBuffer, chunkIndex) {
  const FormData = require('form-data');
  const form = new FormData();
  
  form.append('file', audioBuffer, {
    filename: `chunk_${chunkIndex}.mp3`,
    contentType: 'audio/mp3'
  });
  form.append('model', 'whisper-1');
  form.append('response_format', 'verbose_json');
  
  const response = await axios.post(
    'https://api.openai.com/v1/audio/transcriptions',
    form,
    {
      headers: {
        ...form.getHeaders(),
        'Authorization': `Bearer ${OPENAI_API_KEY}`
      },
      maxContentLength: Infinity,
      maxBodyLength: Infinity
    }
  );
  
  return response.data.segments.map(s => ({
    timestamp: s.start.toFixed(2),
    text: s.text.trim()
  }));
}

/**
 * 話者推定
 */
async function assignSpeakers(segments) {
  const prompt = `話者推定してJSON出力:\n${JSON.stringify(segments.slice(0, 100))}`;
  
  const response = await axios.post(
    'https://api.anthropic.com/v1/messages',
    {
      model: 'claude-sonnet-4-20250514',
      max_tokens: 8000,
      messages: [{ role: 'user', content: prompt }]
    },
    {
      headers: {
        'x-api-key': CLAUDE_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      }
    }
  );
  
  let text = response.data.content[0].text.trim();
  if (text.includes('```json')) {
    text = text.split('```json')[1].split('```')[0].trim();
  }
  
  return JSON.parse(text);
}

/**
 * 議事録生成
 */
async function generateMinutes(rawTranscripts) {
  const prompt = `議事録JSON生成:\n${JSON.stringify(rawTranscripts.slice(0, 50))}`;
  
  const response = await axios.post(
    'https://api.openai.com/v1/chat/completions',
    {
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3
    },
    {
      headers: {
        'Authorization': `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      }
    }
  );
  
  let text = response.data.choices[0].message.content.trim();
  if (text.includes('```json')) {
    text = text.split('```json')[1].split('```')[0].trim();
  }
  
  return JSON.parse(text);
}

/**
 * 結果をGoogle Driveに保存
 */
async function saveResultsToDrive(folderName, fileName, results) {
  const auth = new google.auth.GoogleAuth({
    credentials: GOOGLE_SERVICE_ACCOUNT,
    scopes: ['https://www.googleapis.com/auth/drive.file']
  });
  
  const drive = google.drive({ version: 'v3', auth });
  
  // フォルダ検索/作成
  const foldersResponse = await drive.files.list({
    q: `name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fields: 'files(id)'
  });
  
  let folderId;
  if (foldersResponse.data.files.length > 0) {
    folderId = foldersResponse.data.files[0].id;
  } else {
    const folder = await drive.files.create({
      resource: {
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder'
      },
      fields: 'id'
    });
    folderId = folder.data.id;
  }
  
  // 結果ファイルをアップロード
  const urls = {};
  
  for (const [key, data] of Object.entries(results)) {
    const fileMetadata = {
      name: `${fileName.replace(/\.\w+$/, '')}_${key}.json`,
      parents: [folderId]
    };
    
    const media = {
      mimeType: 'application/json',
      body: JSON.stringify(data, null, 2)
    };
    
    const file = await drive.files.create({
      resource: fileMetadata,
      media: media,
      fields: 'id, webViewLink'
    });
    
    urls[key] = file.data.webViewLink;
  }
  
  return urls;
}

/**
 * メール通知
 */
async function sendNotification(email, fileName, outputUrls) {
  const params = {
    Source: 'noreply@your-domain.com',
    Destination: {
      ToAddresses: [email]
    },
    Message: {
      Subject: {
        Data: `議事録処理完了: ${fileName}`,
        Charset: 'UTF-8'
      },
      Body: {
        Html: {
          Data: `
            <h2>議事録処理が完了しました</h2>
            <p>ファイル: ${fileName}</p>
            <h3>結果:</h3>
            <ul>
              <li><a href="${outputUrls.rawTranscripts}">発言録</a></li>
              <li><a href="${outputUrls.minutes}">議事録</a></li>
              <li><a href="${outputUrls.segments}">完全データ</a></li>
            </ul>
          `,
          Charset: 'UTF-8'
        }
      }
    }
  };
  
  await ses.sendEmail(params).promise();
}

/**
 * ユーティリティ: チャンク分割
 */
function splitByDuration(metadata, fileName) {
  const CHUNK_DURATION = 180; // 3分
  const duration = metadata.duration;
  const numChunks = Math.ceil(duration / CHUNK_DURATION);
  const chunks = [];
  
  for (let i = 0; i < numChunks; i++) {
    chunks.push({
      index: i,
      startTime: i * CHUNK_DURATION,
      endTime: Math.min((i + 1) * CHUNK_DURATION, duration)
    });
  }
  
  return chunks;
}

/**
 * ユーティリティ: 結果マージ
 */
function mergeResults(results) {
  const merged = [];
  
  for (const result of results) {
    if (result.error) continue;
    
    const offset = result.startTime || 0;
    for (const segment of result.segments) {
      merged.push({
        timestamp: (parseFloat(segment.timestamp) + offset).toFixed(2),
        text: segment.text
      });
    }
  }
  
  return merged;
}

/**
 * Lambda Handler - ジョブ一覧取得
 */
exports.listJobs = async (event) => {
  const limit = event.queryStringParameters?.limit || 10;
  
  const result = await dynamodb.scan({
    TableName: DYNAMODB_TABLE,
    Limit: parseInt(limit)
  }).promise();
  
  return {
    statusCode: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      jobs: result.Items.sort((a, b) => 
        new Date(b.createdAt) - new Date(a.createdAt)
      )
    })
  };
};

/**
 * Lambda Handler - 結果ダウンロード
 */
exports.downloadResults = async (event) => {
  const jobId = event.pathParameters.jobId;
  
  const result = await dynamodb.get({
    TableName: DYNAMODB_TABLE,
    Key: { id: jobId }
  }).promise();
  
  const job = result.Item;
  if (!job || !job.outputUrls) {
    return {
      statusCode: 404,
      body: JSON.stringify({ error: 'Results not found' })
    };
  }
  
  return {
    statusCode: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(job.outputUrls)
  };
};
