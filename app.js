'use strict';

(() => {
  /* ========================================================================
     1. 定数・アプリ専用 localStorage キー（他アプリとの衝突防止）
     ======================================================================== */
  const STORAGE_PREFIX = 'en_speech_app_';
  const STORAGE_KEYS = {
    API_KEY: `${STORAGE_PREFIX}api_key`,
    MODEL: `${STORAGE_PREFIX}model`,
    DATA: `${STORAGE_PREFIX}data`,
    FEED: `${STORAGE_PREFIX}feed`,
    SETTINGS: `${STORAGE_PREFIX}settings`
  };
  const FEED_CACHE_VERSION = 3;

  const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

  const PRIORITY_MODELS = [
    'gemini-flash-latest',
    'gemini-2.5-flash-lite',
    'gemini-3-flash-preview'
  ];

  const RSS_SOURCES = [
    { name: 'CSIS', rss: 'https://www.csis.org/analysis/feed' },
    { name: 'War on the Rocks', rss: 'https://warontherocks.com/feed/' },
    { name: 'Defense News', rss: 'https://www.defensenews.com/arc/outboundfeeds/rss/?outputType=xml' }
  ];

  const CURATED_FALLBACK_FEED = [
    {
      source: 'CSIS Analysis',
      title: 'Strengthening Integrated Deterrence in the First Island Chain',
      topic: 'Integrated deterrence, allied missile defense, and maritime domain awareness in the First Island Chain',
      url: 'https://www.csis.org/',
      imageUrl: '',
      pubDate: ''
    },
    {
      source: 'RAND Research',
      title: 'Resilient Logistics Under Contested Air and Maritime Environments',
      topic: 'Contested logistics, dispersed basing, and sustainment challenges in Indo-Pacific contingencies',
      url: 'https://www.rand.org/',
      imageUrl: '',
      pubDate: ''
    },
    {
      source: 'War on the Rocks',
      title: 'Counter-UAS Tactics and Electronic Warfare Lessons from Modern Conflicts',
      topic: 'Counter-drone defense, electronic warfare jamming, and low-cost autonomous systems',
      url: 'https://warontherocks.com/',
      imageUrl: '',
      pubDate: ''
    },
    {
      source: 'IISS Strategic Dossier',
      title: 'Subsea Cable Protection and Grey-Zone Maritime Security',
      topic: 'Undersea infrastructure protection, seabed warfare, and grey-zone maritime coercion',
      url: 'https://www.iiss.org/',
      imageUrl: '',
      pubDate: ''
    },
    {
      source: 'Defense News',
      title: 'Scaling Munitions Production Across Allied Defense Industrial Bases',
      topic: 'Allied defense industrial base cooperation, co-production of munitions, and supply chain resilience',
      url: 'https://www.defensenews.com/',
      imageUrl: '',
      pubDate: ''
    }
  ];

  const LENGTH_LABELS = {
    short: '短め (2〜3文)',
    medium: '普通 (4〜5文)',
    long: '長め (6〜8文)',
    full: '全文翻訳'
  };

  /* ========================================================================
     2. アプリ状態
     ======================================================================== */
  const state = {
    activeSourceTab: 'theme',
    activeStudyTab: 'sentences',
    currentLesson: null,
    library: [],
    isBusy: false,
    settings: {
      autoSave: true,
      ttsRate: 1.0,
      ttsVoiceName: ''
    },
    pdf: {
      file: null,
      doc: null,
      totalPages: 0
    },
    recording: {
      isRecording: false,
      isCancelled: false,
      stream: null,
      mediaRecorder: null,
      audioContext: null,
      analyser: null,
      animFrameId: null,
      chunks: [],
      mimeType: '',
      startTime: 0,
      timerId: null,
      peakRms: 0,
      lastBlobUrl: null
    }
  };

  /* ========================================================================
     3. DOM 参照・ローディング表示ヘルパー
     ======================================================================== */
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function setInlineError(elId, message) {
    const el = $(elId);
    if (!el) return;
    if (!message) {
      el.textContent = '';
      el.classList.add('hidden');
    } else {
      el.textContent = message;
      el.classList.remove('hidden');
    }
  }

  function showLoadingOverlay(title, detail) {
    $('loading-title').textContent = title || '作成中...';
    $('loading-detail').textContent = detail || 'しばらくお待ちください。';
    $('loading-overlay').classList.remove('hidden');
  }

  function updateLoadingOverlay(title, detail) {
    if (title) $('loading-title').textContent = title;
    if (detail) $('loading-detail').textContent = detail;
  }

  function hideLoadingOverlay() {
    $('loading-overlay').classList.add('hidden');
  }

  /* ========================================================================
     4. localStorage 管理（en_speech_app_ プレフィックス専用）
     ======================================================================== */
  function getApiKey() {
    try {
      return (localStorage.getItem(STORAGE_KEYS.API_KEY) || '').trim();
    } catch {
      return '';
    }
  }

  function setApiKey(rawKey) {
    const trimmed = String(rawKey || '').trim();
    if (trimmed) {
      localStorage.setItem(STORAGE_KEYS.API_KEY, trimmed);
    } else {
      localStorage.removeItem(STORAGE_KEYS.API_KEY);
    }
    clearCachedModel();
    updateApiStatusUI();
  }

  function getCachedModel() {
    try {
      const m = (localStorage.getItem(STORAGE_KEYS.MODEL) || '').trim();
      return isAllowedModelId(m) ? m : '';
    } catch {
      return '';
    }
  }

  function setCachedModel(modelId) {
    if (!modelId) return;
    try {
      localStorage.setItem(STORAGE_KEYS.MODEL, modelId);
    } catch {
      // ignore quota errors
    }
    updateModelDisplayUI(modelId);
  }

  function clearCachedModel() {
    try {
      localStorage.removeItem(STORAGE_KEYS.MODEL);
    } catch {
      // ignore
    }
    updateModelDisplayUI('');
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        state.settings = { ...state.settings, ...parsed };
      }
    } catch {
      // ignore malformed settings
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
    } catch {
      // ignore
    }
  }

  function loadLibrary() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DATA);
      const parsed = raw ? JSON.parse(raw) : [];
      state.library = Array.isArray(parsed) ? parsed : [];
    } catch {
      state.library = [];
    }
    updateLibraryCountUI();
  }

  function saveLibrary() {
    try {
      localStorage.setItem(STORAGE_KEYS.DATA, JSON.stringify(state.library));
    } catch {
      showToast('保存容量が不足しているため、古い教材を削除してください。');
    }
    updateLibraryCountUI();
  }

  function clearAllAppStorage() {
    const keysToDelete = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
    state.library = [];
    state.currentLesson = null;
    updateApiStatusUI();
    updateModelDisplayUI('');
    updateLibraryCountUI();
    $('workspace-section').classList.add('hidden');
  }

  /* ========================================================================
     5. Gemini API 通信・モデル自動フォールバック・思考パート除外・JSON抽出
     ======================================================================== */
  function isAllowedModelId(modelId) {
    if (!modelId) return false;
    const id = modelId.replace(/^models\//, '').toLowerCase();

    if (PRIORITY_MODELS.includes(id)) return true;
    if (!id.includes('flash')) return false;
    if (/(^|[-_/.])pro([-_/.]|$)/.test(id)) return false;
    if (/(1\.0|1\.5|2\.0)/.test(id)) return false;
    if (/2\.5-flash(?!-lite)/.test(id)) return false;
    if (/(tts|image|embedding|aqa|imagen|veo|lyria|robotics|computer-use|live)/.test(id)) {
      return false;
    }

    return true;
  }

  async function discoverFlashModels(apiKey) {
    const url = `${GEMINI_API_BASE}/models?pageSize=100&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { method: 'GET' });
    if (!res.ok) {
      const err = new Error(`Model list error: ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const models = Array.isArray(data.models) ? data.models : [];

    return models
      .filter((m) => {
        const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        if (!methods.includes('generateContent')) return false;
        return isAllowedModelId(m.name);
      })
      .map((m) => String(m.name).replace(/^models\//, ''));
  }

  function extractResponseText(apiJson) {
    const candidates = Array.isArray(apiJson?.candidates) ? apiJson.candidates : [];
    if (candidates.length === 0) {
      if (apiJson?.promptFeedback?.blockReason) {
        const err = new Error('SAFETY_BLOCK');
        err.userMessage = 'コンテンツの安全フィルタにより応答を生成できませんでした。表現や範囲を変えてお試しください。';
        throw err;
      }
      throw new Error('EMPTY_RESPONSE');
    }

    const parts = Array.isArray(candidates[0]?.content?.parts) ? candidates[0].content.parts : [];
    const textParts = parts
      .filter((part) => part && part.thought !== true && typeof part.text === 'string')
      .map((part) => part.text);

    const combined = textParts.join('\n').trim();
    if (!combined) {
      throw new Error('EMPTY_TEXT');
    }
    return combined;
  }

  function parseJsonSafely(rawText) {
    if (!rawText || typeof rawText !== 'string') {
      throw new Error('JSON_PARSE_ERROR');
    }

    try {
      return JSON.parse(rawText.trim());
    } catch {
      // continue
    }

    const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch {
        // continue
      }
    }

    const extracted = extractBalancedJsonBlock(rawText);
    if (extracted) {
      try {
        return JSON.parse(extracted);
      } catch {
        const cleaned = extracted
          .replace(/,\s*([}\]])/g, '$1')
          .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
        return JSON.parse(cleaned);
      }
    }

    throw new Error('JSON_PARSE_ERROR');
  }

  function extractBalancedJsonBlock(text) {
    const startObj = text.indexOf('{');
    const startArr = text.indexOf('[');
    let start = -1;
    let openChar = '';
    let closeChar = '';

    if (startObj !== -1 && (startArr === -1 || startObj < startArr)) {
      start = startObj;
      openChar = '{';
      closeChar = '}';
    } else if (startArr !== -1) {
      start = startArr;
      openChar = '[';
      closeChar = ']';
    } else {
      return null;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === openChar) {
        depth += 1;
      } else if (ch === closeChar) {
        depth -= 1;
        if (depth === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
    return null;
  }

  function formatJapaneseError(err) {
    if (err?.userMessage) return err.userMessage;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'インターネットに接続されていません。通信環境を確認してから再試行してください。';
    }

    const status = err?.status;
    if (status === 401 || status === 403) {
      return 'APIキーの認証に失敗しました（401/403）。設定画面でキーを再確認し、Google Cloud で HTTP リファラー制限を設定している場合はこのサイトのURLが許可されているか確認してください。';
    }
    if (status === 429) {
      return 'Gemini API の無料枠上限（429）に達しました。1分ほど待ってから再試行してください。（連続実行や長時間の録音を控えると安定します）';
    }
    if (status === 404) {
      return '利用可能な AI モデルが見つかりませんでした（404）。モデルキャッシュをリセットしましたので、もう一度お試しください。';
    }
    if (status === 400) {
      return 'リクエストの送信形式または添付データに問題が発生しました（400）。録音時間やテキスト量を少し短くして再試行してください。';
    }
    if (status >= 500) {
      return 'Google の AI サーバーが一時的に混雑しています。少し時間をおいてから再試行してください。';
    }
    if (err?.message === 'JSON_PARSE_ERROR') {
      return 'AI の応答形式を正しく読み取れませんでした。「全文翻訳」で長すぎる資料を指定した場合は、PDFのページ範囲や本文を短めに区切ってお試しください。';
    }
    if (err?.name === 'TypeError') {
      return '通信エラーが発生しました。ネットワーク接続またはブラウザの制限設定を確認してください。';
    }
    return '処理中にエラーが発生しました。少し時間をおいてから再度お試しください。';
  }

  async function callSingleGeminiModel(apiKey, modelId, body) {
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const err = new Error(`HTTP_${res.status}`);
      err.status = res.status;
      throw err;
    }

    const json = await res.json();
    const text = extractResponseText(json);
    return { text, modelId };
  }

  async function callGemini({ contents, systemInstruction, expectJson = false, maxOutputTokens = null }) {
    const apiKey = getApiKey();
    if (!apiKey) {
      const err = new Error('NO_API_KEY');
      err.userMessage = '設定画面から Gemini API キーを登録してください。';
      throw err;
    }

    const body = { contents };
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }
    if (expectJson || maxOutputTokens) {
      body.generationConfig = {};
      if (expectJson) {
        body.generationConfig.responseMimeType = 'application/json';
        body.generationConfig.temperature = 0.35;
      }
      if (maxOutputTokens) {
        body.generationConfig.maxOutputTokens = maxOutputTokens;
      }
    }

    const cached = getCachedModel();
    const tried = new Set();
    const initialQueue = [];

    if (cached) initialQueue.push(cached);
    for (const m of PRIORITY_MODELS) {
      if (!initialQueue.includes(m)) initialQueue.push(m);
    }

    let lastError = null;

    const tryModels = async (queue) => {
      for (const modelId of queue) {
        if (tried.has(modelId)) continue;
        tried.add(modelId);
        try {
          const result = await callSingleGeminiModel(apiKey, modelId, body);
          setCachedModel(modelId);
          return result;
        } catch (err) {
          lastError = err;
          if (err.status === 401 || err.status === 403) {
            throw err;
          }
          if (err.status === 404 || err.status === 400 || err.status === 429) {
            clearCachedModel();
          }
        }
      }
      return null;
    };

    const firstResult = await tryModels(initialQueue);
    if (firstResult) return firstResult;

    try {
      const discovered = await discoverFlashModels(apiKey);
      const remaining = discovered.filter((m) => !tried.has(m));
      if (remaining.length > 0) {
        const secondResult = await tryModels(remaining);
        if (secondResult) return secondResult;
      }
    } catch (discoverErr) {
      if (discoverErr.status === 401 || discoverErr.status === 403) {
        throw discoverErr;
      }
      if (!lastError) lastError = discoverErr;
    }

    throw lastError || new Error('ALL_MODELS_FAILED');
  }

  /* ========================================================================
     6. デモモード用フォールバックデータ（APIキー未設定時）
     ======================================================================== */
  function buildDemoLesson(topicLabel, lengthMode = 'medium', imageUrl = '') {
    const title = topicLabel
      ? `【デモ教材】${topicLabel}`
      : '【デモ教材】インド太平洋における統合抑止と海上連携';
    return {
      id: `demo_${Date.now()}`,
      createdAt: new Date().toISOString(),
      sourceType: 'DEMO',
      lengthMode,
      sourceUrl: '',
      imageUrl,
      modelUsed: 'デモモード（APIキー未設定）',
      title,
      summaryJa:
        'APIキー未設定のためデモ教材を表示しています。設定画面からご自身のGemini APIキーを登録すると、任意のテーマ・記事・PDFからリアルタイムで専用教材と全文翻訳を作成できます。',
      keyInsightsJa: [
        '同盟国間の情報共有（MDA：海洋状況把握）がグレーゾーン事態への抑止力を高める。',
        '分散配置と補給線の強靭化が、紛争時の作戦継続能力を左右する。',
        '英語ブリーフィングでは deterrence や interoperability などの強勢位置を明瞭に発音することが重要。'
      ],
      practiceEnglish:
        'Credible deterrence in the Indo-Pacific increasingly depends on resilient logistics and real-time maritime domain awareness. Allied forces must maintain high interoperability so they can respond rapidly to grey-zone coercion. By dispersing critical assets and strengthening supply chains, partner nations reduce vulnerabilities and preserve regional stability.',
      fullTranslationJa:
        'インド太平洋における信頼性のある抑止力は、強靭な兵站とリアルタイムの海洋状況把握にますます依存している。同盟軍はグレーゾーンの威圧に迅速に対応できるよう、高い相互運用性を維持しなければならない。重要アセットを分散しサプライチェーンを強化することで、パートナー諸国は脆弱性を低減し地域の安定を維持する。',
      sentences: [
        {
          en: 'Credible deterrence in the Indo-Pacific increasingly depends on resilient logistics and real-time maritime domain awareness.',
          ja: 'インド太平洋における信頼性のある抑止力は、強靭な兵站とリアルタイムの海洋状況把握にますます依存している。',
          note: 'deterrence（抑止力）は第2音節 -TER- を強く発音します。'
        },
        {
          en: 'Allied forces must maintain high interoperability so they can respond rapidly to grey-zone coercion.',
          ja: '同盟軍はグレーゾーンの威圧に迅速に対応できるよう、高い相互運用性を維持しなければならない。',
          note: 'interoperability（相互運用性）は音節が多いため、in-ter-op-er-a-BIL-i-ty と区切って練習すると安定します。'
        },
        {
          en: 'By dispersing critical assets and strengthening supply chains, partner nations reduce vulnerabilities and preserve regional stability.',
          ja: '重要アセットを分散しサプライチェーンを強化することで、パートナー諸国は脆弱性を低減し地域の安定を維持する。',
          note: 'By + 動名詞 で「〜することによって」と手段を簡潔に述べるレポート定番構文です。'
        }
      ],
      vocabulary: [
        {
          term: 'credible deterrence',
          ipa: '/ˈkrɛdəbəl dɪˈtɜːrəns/',
          meaning: '信頼性のある抑止力',
          usage: '軍事・安全保障レポートで最も頻出する表現のひとつ。'
        },
        {
          term: 'interoperability',
          ipa: '/ˌɪntərˌɑːpərəˈbɪləti/',
          meaning: '相互運用性（共同作戦で機器や手順を連携できる能力）',
          usage: 'Allied forces must maintain high interoperability.'
        },
        {
          term: 'grey-zone coercion',
          ipa: '/ɡreɪ zoʊn koʊˈɜːrʒən/',
          meaning: 'グレーゾーンの威圧（武力紛争未満の現状変更圧力）',
          usage: 'coercion は「コゥアージョン」と -ER- に強勢を置きます。'
        },
        {
          term: 'resilient logistics',
          ipa: '/rɪˈzɪljənt ləˈdʒɪstɪks/',
          meaning: '強靭な兵站・補給体制',
          usage: '攻撃や妨害を受けても継続できる補給網を指します。'
        }
      ],
      grammar: [
        {
          pattern: 'depend on A and B',
          explanation: '「AとBに依存する／左右される」。戦略分析で因果関係を示す基本表現です。'
        },
        {
          pattern: 'so (that) S can V',
          explanation: '「SがVできるように」。目的を明快につなぐ接続詞で、口頭ブリーフィングでも聞き手に伝わりやすい構文です。'
        }
      ],
      bestScore: null,
      qaHistory: []
    };
  }

  function buildDemoEvaluation() {
    return {
      overallScore: 82,
      subscores: {
        accuracy: 84,
        intonation: 80,
        fluency: 81,
        terminology: 83
      },
      transcript: '（デモ評価：APIキーを設定すると、あなたの録音音声をAIが実際に聞き取って文字起こしと詳細採点を行います）',
      strengths: [
        '録音が正常に完了し、自分の音声プレイヤーで聴き比べできる状態です。',
        '設定画面から Gemini API キーを登録すると、単語ごとの発音評価や音のつながりの指摘が表示されます。'
      ],
      improvements: [
        {
          word: 'deterrence / interoperability',
          issue: '専門用語の強勢位置を意識するとさらにネイティブに近づきます（デモ表示）。',
          tip: 'お手本音声を 0.9x 速度で再生し、強勢のある音節を少し長め・高めに発音してみましょう。'
        }
      ],
      nextTip: '右上の「設定」ボタンから Gemini API キーを登録して、実際のAI音声評価をお試しください。'
    };
  }

  /* ========================================================================
     7. 教材生成（テーマ / Daily 5 / URL・本文 / PDF）
     ======================================================================== */
  function getSelectedLengthValue() {
    return document.querySelector('input[name="passage-length"]:checked')?.value || 'medium';
  }

  function getSelectedLengthInstruction(lengthMode, hasReferenceSource) {
    if (lengthMode === 'short') return '2〜3文程度（約45〜65語）の簡潔な長さ';
    if (lengthMode === 'long') return '6〜8文程度（約130〜180語）のまとまった長さ';
    if (lengthMode === 'full') {
      if (hasReferenceSource) {
        return '【全文翻訳モード】参照テキスト（記事・PDF指定ページ範囲）の英語本文を省略・要約せず、可能な限り全文そのまま practiceEnglish に収録し、その省略なしの完全な日本語訳を fullTranslationJa に出力すること。段落ごとに改行を入れて読みやすく整形し、sentences にも全文を文単位（または自然なまとまり単位）で漏れなく対訳収録すること';
      }
      return '【全文モード】本格的な分析レポート形式のまとまった長文（10〜14文・約220〜320語程度）を書き下ろし、その省略なしの完全な日本語訳を fullTranslationJa に出力すること';
    }
    return '4〜5文程度（約80〜115語）の標準的な長さ';
  }

  function getSelectedStyleInstruction(lengthMode, hasReferenceSource) {
    if (lengthMode === 'full' && hasReferenceSource) {
      return '参照原文の文体・構造を忠実に保持した全文テキスト（改変や要約をせず、ナビゲーションや広告などの不要ノイズのみ除去）';
    }
    const val = document.querySelector('input[name="passage-style"]:checked')?.value || 'briefing';
    if (val === 'dialogue') {
      return '2名の専門家による自然な議論・対話形式（話者ラベルA:/B:は最小限または自然な語り口で音読しやすい英語）';
    }
    return '国際安全保障アナリストによる明快なブリーフィング・スピーチ形式';
  }

  function buildLessonPrompt(sourceDescription, rawText, lengthMode, hasInlineSource) {
    const hasReferenceSource = Boolean((rawText && rawText.trim().length > 0) || hasInlineSource);
    const lengthInst = getSelectedLengthInstruction(lengthMode, hasReferenceSource);
    const styleInst = getSelectedStyleInstruction(lengthMode, hasReferenceSource);
    const textLimit = lengthMode === 'full' ? 20000 : 12000;

    return `あなたは英語発音コーチ兼、安全保障・国際関係・ビジネス英語の専門アナリストです。
以下の入力内容をもとに、日本人学習者が「内容の知見を得ながら、実践的な英語発音・単語・文法・全文和訳を学べる教材」をJSON形式で作成してください。

【出力条件】
- 練習用英文（practiceEnglish）の長さ: ${lengthInst}
- 練習用英文のスタイル: ${styleInst}
- fullTranslationJa には、practiceEnglish に対応する自然な全文日本語訳を省略せず記載すること（段落の改行も合わせる）。
- 英文は声に出して読みやすく、自然な英語にすること。
- 専門用語や重要表現は IPA 発音記号と日本語解説を付けること。
- 必ず以下のJSONスキーマのみを出力し、余計な前置きや後書きは書かないこと。

{
  "title": "日本語の教材タイトル",
  "summaryJa": "全体のエグゼクティブ要約（日本語で2〜4文）",
  "keyInsightsJa": ["重要な知見1", "重要な知見2", "重要な知見3"],
  "practiceEnglish": "音読練習用の英語本文（段落改行可）",
  "fullTranslationJa": "practiceEnglish に対応する省略なしの全文日本語訳（段落改行可）",
  "sentences": [
    {
      "en": "1文ごとの英語",
      "ja": "自然な日本語訳",
      "note": "発音や表現ニュアンスのワンポイント解説（日本語）"
    }
  ],
  "vocabulary": [
    {
      "term": "重要単語・軍事/専門用語",
      "ipa": "/IPA発音記号/",
      "meaning": "日本語での意味",
      "usage": "文脈上の使い方・発音の注意点"
    }
  ],
  "grammar": [
    {
      "pattern": "構文・文法ポイント",
      "explanation": "レポートや会話でなぜこの表現が使われるかの日本語解説"
    }
  ]
}

【入力ソース情報】
${sourceDescription}

${rawText ? `【参照テキスト】\n${rawText.slice(0, textLimit)}` : ''}`;
  }

  async function extractPdfContent() {
    if (!state.pdf.file) {
      throw Object.assign(new Error('NO_PDF'), { userMessage: 'PDFファイルを選択してください。' });
    }

    const startPage = Math.max(1, parseInt($('pdf-start-page').value, 10) || 1);
    const endPage = Math.max(startPage, parseInt($('pdf-end-page').value, 10) || startPage);

    if (state.pdf.doc) {
      const clampedEnd = Math.min(state.pdf.totalPages, endPage);
      let extracted = '';
      for (let p = startPage; p <= clampedEnd; p += 1) {
        const page = await state.pdf.doc.getPage(p);
        const content = await page.getTextContent();
        const pageText = content.items.map((item) => item.str).join(' ');
        extracted += `\n--- Page ${p} ---\n${pageText}`;
      }
      if (extracted.replace(/\s+/g, '').length >= 80) {
        return {
          mode: 'text',
          text: extracted.trim(),
          meta: `PDF「${state.pdf.file.name}」（${startPage}〜${clampedEnd}ページ）`
        };
      }
    }

    if (state.pdf.file.size > 4.5 * 1024 * 1024) {
      throw Object.assign(new Error('PDF_TOO_LARGE'), {
        userMessage: 'スキャンPDFのファイルサイズが大きすぎます（4.5MB以下にしてお試しください）。'
      });
    }
    const base64 = await blobToBase64(state.pdf.file);
    return {
      mode: 'inlineData',
      base64,
      mimeType: 'application/pdf',
      meta: `スキャンPDF「${state.pdf.file.name}」`
    };
  }

  async function handleGenerateLesson(overrideOptions = null) {
    if (state.isBusy) return;
    state.isBusy = true;

    setInlineError('generate-error', '');
    const btn = $('btn-generate');
    const originalBtnText = btn.textContent;
    const triggerBtn = overrideOptions?.triggerBtn || null;
    const originalTriggerHtml = triggerBtn ? triggerBtn.innerHTML : '';
    const lengthMode = getSelectedLengthValue();

    btn.disabled = true;
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${lengthMode === 'full' ? '全文翻訳・教材を作成中...' : '教材を作成中...'}</span>`;

    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>作成中...</span>';
    }

    showLoadingOverlay(
      lengthMode === 'full' ? '全文翻訳・教材を作成中...' : '学習教材を作成中...',
      overrideOptions?.title
        ? `「${overrideOptions.title}」を読み込んでいます...`
        : '入力内容を解析しています...'
    );

    try {
      let sourceType = overrideOptions?.sourceType || state.activeSourceTab.toUpperCase();
      let sourceUrl = overrideOptions?.sourceUrl || '';
      let imageUrl = overrideOptions?.imageUrl || '';
      let sourceDesc = '';
      let rawText = '';
      let inlinePart = null;

      if (overrideOptions?.topic) {
        sourceDesc = `トピック: ${overrideOptions.topic}`;
        rawText = overrideOptions.rawText || '';
        if (!rawText && sourceUrl) {
          updateLoadingOverlay('記事本文を取得中...', '元記事から本文テキストを取得しています...');
          try {
            rawText = await fetchUrlArticleText(sourceUrl);
          } catch {
            rawText = '';
          }
        }
      } else if (state.activeSourceTab === 'theme') {
        const theme = $('theme-input').value.trim();
        if (!theme) {
          throw Object.assign(new Error('EMPTY_THEME'), {
            userMessage: '学習テーマを入力するか、おすすめテーマのチップを選択してください。'
          });
        }
        sourceDesc = `ユーザー指定テーマ: ${theme}`;
      } else if (state.activeSourceTab === 'url') {
        const urlVal = $('url-input').value.trim();
        let pasted = $('article-paste-input').value.trim();
        sourceUrl = urlVal;
        if (!pasted && urlVal) {
          updateLoadingOverlay('記事本文を取得中...', 'URLから本文を読み込んでいます...');
          pasted = await fetchUrlArticleText(urlVal);
          $('article-paste-input').value = pasted;
        }
        if (!pasted) {
          throw Object.assign(new Error('EMPTY_URL'), {
            userMessage: '記事のURLを入力して「本文取得」を押すか、本文欄に英語記事を貼り付けてください。'
          });
        }
        sourceDesc = urlVal ? `英語記事URL: ${urlVal}` : '貼り付けられた英語記事本文';
        rawText = pasted;
      } else if (state.activeSourceTab === 'pdf') {
        updateLoadingOverlay('PDFを解析中...', '指定ページのテキストを抽出しています...');
        const pdfResult = await extractPdfContent();
        sourceDesc = pdfResult.meta;
        if (pdfResult.mode === 'text') {
          rawText = pdfResult.text;
        } else {
          inlinePart = {
            inlineData: {
              mimeType: pdfResult.mimeType,
              data: pdfResult.base64
            }
          };
        }
      } else if (state.activeSourceTab === 'daily') {
        throw Object.assign(new Error('SELECT_DAILY'), {
          userMessage: 'ブリーフィング一覧から読みたい記事の「この内容で学習」を押してください。'
        });
      }

      if (!getApiKey()) {
        const demo = buildDemoLesson(
          overrideOptions?.title || sourceDesc.replace(/^ユーザー指定テーマ:\s*/, ''),
          lengthMode,
          imageUrl
        );
        renderLesson(demo);
        showToast('APIキー未設定のためデモ教材を表示しました');
        return;
      }

      updateLoadingOverlay(
        lengthMode === 'full' ? 'AIが全文翻訳・教材を作成中...' : 'AIが英文と解説を作成中...',
        '発音練習用英文・全文和訳・軍事単語帳・文法解説をまとめて生成しています...'
      );

      const prompt = buildLessonPrompt(sourceDesc, rawText, lengthMode, Boolean(inlinePart));
      const parts = [{ text: prompt }];
      if (inlinePart) parts.push(inlinePart);

      const { text, modelId } = await callGemini({
        contents: [{ role: 'user', parts }],
        expectJson: true,
        maxOutputTokens: lengthMode === 'full' ? 8192 : null
      });

      const parsed = parseJsonSafely(text);
      const sentences = Array.isArray(parsed.sentences) ? parsed.sentences : [];
      const fallbackFullJa = sentences.map((s) => s.ja).filter(Boolean).join('\n');

      const lesson = {
        id: `lesson_${Date.now()}`,
        createdAt: new Date().toISOString(),
        sourceType,
        lengthMode,
        sourceUrl,
        imageUrl,
        modelUsed: modelId,
        title: parsed.title || '英語学習教材',
        summaryJa: parsed.summaryJa || '',
        keyInsightsJa: Array.isArray(parsed.keyInsightsJa) ? parsed.keyInsightsJa : [],
        practiceEnglish: parsed.practiceEnglish || '',
        fullTranslationJa: (parsed.fullTranslationJa || fallbackFullJa || '').trim(),
        sentences,
        vocabulary: Array.isArray(parsed.vocabulary) ? parsed.vocabulary : [],
        grammar: Array.isArray(parsed.grammar) ? parsed.grammar : [],
        bestScore: null,
        qaHistory: []
      };

      if (!lesson.practiceEnglish) {
        throw new Error('JSON_PARSE_ERROR');
      }

      renderLesson(lesson);

      if (state.settings.autoSave) {
        upsertLessonInLibrary(lesson);
        showToast(`教材を作成し自動保存しました（${modelId}）`);
      } else {
        showToast(`教材を作成しました（${modelId}）`);
      }
    } catch (err) {
      setInlineError('generate-error', formatJapaneseError(err));
      showToast('教材の作成に失敗しました');
    } finally {
      state.isBusy = false;
      hideLoadingOverlay();
      btn.disabled = false;
      btn.textContent = originalBtnText;
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.innerHTML = originalTriggerHtml;
      }
    }
  }

  /* ========================================================================
     8. URL 記事本文取得（Jina Reader / google_search 不使用）
     ======================================================================== */
  async function fetchUrlArticleText(url) {
    let normalized = url.trim();
    if (!/^https?:\/\//i.test(normalized)) {
      normalized = `https://${normalized}`;
    }

    try {
      const readerUrl = `https://r.jina.ai/${normalized}`;
      const res = await fetch(readerUrl, {
        headers: { Accept: 'text/plain' }
      });
      if (!res.ok) throw new Error(`READER_${res.status}`);
      const text = (await res.text()).trim();
      if (text.length < 120) throw new Error('READER_TOO_SHORT');
      return text.slice(0, 22000);
    } catch {
      throw Object.assign(new Error('URL_FETCH_FAILED'), {
        userMessage:
          'URLから本文を自動取得できませんでした（有料記事やアクセス制限の可能性があります）。記事の本文をコピーして下の欄へ直接貼り付けてください。'
      });
    }
  }

  /* ========================================================================
     9. 本日の厳選ブリーフィング（RSS取得 ＋ 記事サムネイル写真抽出・補完）
     ======================================================================== */
  function sanitizeImageUrl(url) {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return '';
    // トラッキング用1pxピクセルやアイコン系を除外
    if (/(gravatar|pixel|feedburner|doubleclick|scorecardresearch|\.svg(\?|$))/i.test(u)) {
      return '';
    }
    return u.replace(/^http:\/\//i, 'https://');
  }

  function extractImageFromRssItem(item) {
    const candidates = [
      item?.thumbnail,
      item?.enclosure?.link,
      item?.enclosure?.thumbnail
    ];

    for (const c of candidates) {
      const valid = sanitizeImageUrl(c);
      if (valid) return valid;
    }

    const htmlBlob = `${item?.content || ''} ${item?.description || ''}`;
    const imgMatch = htmlBlob.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (imgMatch && imgMatch[1]) {
      const valid = sanitizeImageUrl(imgMatch[1]);
      if (valid) return valid;
    }
    return '';
  }

  async function fetchOgImage(articleUrl) {
    if (!articleUrl || !/^https?:\/\//i.test(articleUrl)) return '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const api = `https://api.microlink.io/?url=${encodeURIComponent(articleUrl)}&filter=image`;
      const res = await fetch(api, { signal: controller.signal });
      if (!res.ok) return '';
      const json = await res.json();
      return sanitizeImageUrl(json?.data?.image?.url || '');
    } catch {
      return '';
    } finally {
      clearTimeout(timer);
    }
  }

  function formatShortDate(rawDate) {
    if (!rawDate) return '';
    const d = new Date(rawDate);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  }

  async function loadDailyFeed(forceRefresh = false) {
    const container = $('daily-feed-list');
    const todayKey = new Date().toISOString().slice(0, 10);

    if (!forceRefresh) {
      try {
        const cachedRaw = localStorage.getItem(STORAGE_KEYS.FEED);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          if (
            cached.version === FEED_CACHE_VERSION &&
            cached.date === todayKey &&
            Array.isArray(cached.items) &&
            cached.items.length > 0
          ) {
            renderDailyFeed(cached.items);
            return;
          }
        }
      } catch {
        // ignore cache error
      }
    }

    container.innerHTML = '<div class="empty-state">最新の分析ブリーフィングと記事写真を取得中...</div>';

    const collected = [];
    for (const src of RSS_SOURCES) {
      try {
        const apiUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(src.rss)}`;
        const res = await fetch(apiUrl);
        if (!res.ok) continue;
        const data = await res.json();
        const items = Array.isArray(data.items) ? data.items.slice(0, 2) : [];
        for (const item of items) {
          const plainDesc = String(item.description || '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 450);
          collected.push({
            source: src.name,
            title: item.title || 'Untitled Briefing',
            topic: `${item.title}. ${plainDesc}`,
            url: item.link || '',
            imageUrl: extractImageFromRssItem(item),
            pubDate: formatShortDate(item.pubDate)
          });
        }
      } catch {
        // 他のソースまたはフォールバックへ継続
      }
    }

    const finalItems = (collected.length >= 3 ? collected : CURATED_FALLBACK_FEED).slice(0, 5);

    // まずテキスト一覧を即座に表示し、画像が無い記事だけバックグラウンドでOGP写真を補完
    renderDailyFeed(finalItems);

    const missingImgItems = finalItems.filter((it) => !it.imageUrl && it.url);
    if (missingImgItems.length > 0) {
      await Promise.all(
        missingImgItems.map(async (it) => {
          const ogImg = await fetchOgImage(it.url);
          if (ogImg) it.imageUrl = ogImg;
        })
      );
      renderDailyFeed(finalItems);
    }

    try {
      localStorage.setItem(
        STORAGE_KEYS.FEED,
        JSON.stringify({ version: FEED_CACHE_VERSION, date: todayKey, items: finalItems })
      );
    } catch {
      // ignore
    }
  }

  function renderDailyFeed(items) {
    const container = $('daily-feed-list');
    container.innerHTML = '';

    items.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'feed-item';

      const thumbHtml = item.imageUrl
        ? `<div class="feed-thumb-wrap"><img class="feed-thumb" src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" referrerpolicy="no-referrer"></div>`
        : '';

      card.innerHTML = `
        ${thumbHtml}
        <div class="feed-body">
          <div class="feed-meta">
            <span>${escapeHtml(item.source)}</span>
            ${item.pubDate ? `<span class="feed-date">${escapeHtml(item.pubDate)}</span>` : ''}
          </div>
          <h4 class="feed-title">${escapeHtml(item.title)}</h4>
          <div class="feed-actions">
            <button type="button" class="btn btn-primary btn-sm btn-study-feed">この内容で学習</button>
            ${item.url ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">元記事</a>` : ''}
          </div>
        </div>
      `;

      // 画像読み込みエラー時は破損アイコンを出さずにサムネイル枠ごと隠す
      const imgEl = card.querySelector('.feed-thumb');
      if (imgEl) {
        imgEl.addEventListener('error', () => {
          const wrap = imgEl.closest('.feed-thumb-wrap');
          if (wrap) wrap.remove();
        });
      }

      const studyBtn = card.querySelector('.btn-study-feed');
      studyBtn.addEventListener('click', () => {
        handleGenerateLesson({
          sourceType: item.source,
          sourceUrl: item.url || '',
          imageUrl: item.imageUrl || '',
          title: item.title || '',
          topic: item.topic || item.title,
          triggerBtn: studyBtn
        });
      });

      container.appendChild(card);
    });
  }

  /* ========================================================================
     10. ワークスペース描画 ＆ Web Speech API（iPhone Safari 最適化）
     ======================================================================== */
  function getFullTranslationText(lesson) {
    if (!lesson) return '';
    if (lesson.fullTranslationJa && lesson.fullTranslationJa.trim()) {
      return lesson.fullTranslationJa.trim();
    }
    return (lesson.sentences || []).map((s) => s.ja).filter(Boolean).join('\n');
  }

  function setInlineFullTranslationOpen(isOpen) {
    const box = $('practice-japanese-full');
    const btn = $('btn-toggle-full-ja');
    box.classList.toggle('hidden', !isOpen);
    btn.setAttribute('aria-expanded', String(isOpen));
    btn.textContent = isOpen ? '全文訳を隠す' : '全文訳を表示';
  }

  function renderLesson(lesson) {
    state.currentLesson = lesson;
    $('workspace-section').classList.remove('hidden');
    $('eval-card').classList.add('hidden');
    setInlineError('studio-error', '');
    setInlineError('qa-error', '');

    // 記事アイキャッチ画像
    const heroWrap = $('lesson-hero-wrap');
    const heroImg = $('lesson-hero-img');
    if (lesson.imageUrl && /^https?:\/\//i.test(lesson.imageUrl)) {
      heroImg.src = lesson.imageUrl;
      heroWrap.classList.remove('hidden');
      heroImg.onerror = () => heroWrap.classList.add('hidden');
    } else {
      heroImg.removeAttribute('src');
      heroWrap.classList.add('hidden');
    }

    $('lesson-source-badge').textContent = lesson.sourceType || 'STUDY';

    const lengthBadge = $('lesson-length-badge');
    if (lesson.lengthMode && LENGTH_LABELS[lesson.lengthMode]) {
      lengthBadge.textContent = LENGTH_LABELS[lesson.lengthMode];
      lengthBadge.classList.remove('hidden');
    } else {
      lengthBadge.classList.add('hidden');
    }

    $('active-model-badge').textContent = lesson.modelUsed || getCachedModel() || '自動選択';
    $('lesson-title').textContent = lesson.title;
    $('lesson-summary-ja').textContent = lesson.summaryJa;
    $('practice-english-text').textContent = lesson.practiceEnglish;

    const fullJa = getFullTranslationText(lesson);
    $('practice-japanese-full').textContent = fullJa || '（全文訳データがありません）';
    $('full-translation-text').textContent = fullJa;
    $('full-translation-box').classList.toggle('hidden', !fullJa);
    $('btn-toggle-full-ja').classList.toggle('hidden', !fullJa);
    setInlineFullTranslationOpen(lesson.lengthMode === 'full' && Boolean(fullJa));

    const sourceLink = $('lesson-source-link');
    if (lesson.sourceUrl && /^https?:\/\//i.test(lesson.sourceUrl)) {
      sourceLink.href = lesson.sourceUrl;
      sourceLink.classList.remove('hidden');
    } else {
      sourceLink.classList.add('hidden');
    }

    const insightsBox = $('key-insights-list');
    if (lesson.keyInsightsJa && lesson.keyInsightsJa.length > 0) {
      insightsBox.innerHTML = `
        <strong>主要ポイント（知見）</strong>
        <ul class="bullet-list">
          ${lesson.keyInsightsJa.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
        </ul>
      `;
      insightsBox.classList.remove('hidden');
    } else {
      insightsBox.classList.add('hidden');
    }

    const sentList = $('sentence-breakdown-list');
    sentList.innerHTML = '';
    (lesson.sentences || []).forEach((s) => {
      const el = document.createElement('div');
      el.className = 'sentence-card';
      el.innerHTML = `
        <div class="sentence-en-row">
          <p class="sentence-en">${escapeHtml(s.en)}</p>
          <button type="button" class="btn btn-ghost btn-sm btn-nowrap btn-speak-one" aria-label="この文を再生">再生</button>
        </div>
        <p class="sentence-ja">${escapeHtml(s.ja)}</p>
        ${s.note ? `<p class="sentence-note">${escapeHtml(s.note)}</p>` : ''}
      `;
      el.querySelector('.btn-speak-one').addEventListener('click', () => speakEnglish(s.en));
      sentList.appendChild(el);
    });

    const vocabList = $('vocab-list');
    vocabList.innerHTML = '';
    (lesson.vocabulary || []).forEach((v) => {
      const el = document.createElement('div');
      el.className = 'vocab-card';
      el.innerHTML = `
        <div class="vocab-head">
          <span class="vocab-term">${escapeHtml(v.term)}</span>
          <button type="button" class="btn btn-ghost btn-sm btn-nowrap btn-speak-word" aria-label="発音を再生">発音</button>
        </div>
        ${v.ipa ? `<div class="vocab-ipa">${escapeHtml(v.ipa)}</div>` : ''}
        <p class="vocab-meaning">${escapeHtml(v.meaning)}</p>
        ${v.usage ? `<p class="vocab-usage">${escapeHtml(v.usage)}</p>` : ''}
      `;
      el.querySelector('.btn-speak-word').addEventListener('click', () => speakEnglish(v.term));
      vocabList.appendChild(el);
    });

    const grammarList = $('grammar-list');
    grammarList.innerHTML = '';
    (lesson.grammar || []).forEach((g) => {
      const el = document.createElement('div');
      el.className = 'grammar-card';
      el.innerHTML = `
        <strong style="color: var(--accent); display:block; margin-bottom:4px;">${escapeHtml(g.pattern)}</strong>
        <p class="sentence-ja" style="color: var(--text);">${escapeHtml(g.explanation)}</p>
      `;
      grammarList.appendChild(el);
    });

    renderQaHistory();
    $('workspace-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function populateVoices() {
    if (!('speechSynthesis' in window)) return;
    const select = $('tts-voice-select');
    const voices = window.speechSynthesis.getVoices() || [];
    const englishVoices = voices.filter((v) => /^en[-_]/i.test(v.lang));

    if (englishVoices.length === 0) return;

    select.innerHTML = '';
    englishVoices.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      select.appendChild(opt);
    });

    const preferred =
      englishVoices.find((v) => v.name === state.settings.ttsVoiceName) ||
      englishVoices.find((v) => /Samantha|Daniel|Karen|Alex|Google US English/i.test(v.name)) ||
      englishVoices[0];

    if (preferred) {
      select.value = preferred.name;
    }
  }

  function speakEnglish(text) {
    if (!text) return;
    if (!('speechSynthesis' in window)) {
      showToast('このブラウザは音声読み上げに対応していません。');
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = parseFloat($('tts-rate-select').value) || 1.0;

    const selectedName = $('tts-voice-select').value;
    const voices = window.speechSynthesis.getVoices() || [];
    const matched = voices.find((v) => v.name === selectedName);
    if (matched) {
      utterance.voice = matched;
      utterance.lang = matched.lang;
    }

    window.speechSynthesis.speak(utterance);
  }

  function stopSpeaking() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  /* ========================================================================
     11. マイク録音・iPhone Safari 対応・波形描画・無音/短時間検知
     ======================================================================== */
  function selectSupportedAudioMimeType() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4;codecs=mp4a.40.2',
      'audio/mp4',
      'audio/aac',
      'audio/ogg;codecs=opus'
    ];
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  }

  function normalizeMimeTypeForApi(rawMime) {
    const base = String(rawMime || '').split(';')[0].trim().toLowerCase();
    if (base && base.startsWith('audio/')) return base;
    return 'audio/mp4';
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        if (commaIdx === -1) {
          reject(new Error('BASE64_ENCODE_ERROR'));
          return;
        }
        resolve(result.slice(commaIdx + 1));
      };
      reader.onerror = () => reject(new Error('FILE_READ_ERROR'));
      reader.readAsDataURL(blob);
    });
  }

  async function ensureMicrophoneStream() {
    if (!window.isSecureContext) {
      throw Object.assign(new Error('INSECURE_CONTEXT'), {
        userMessage: 'マイク録音には HTTPS 環境（GitHub Pages 等）が必要です。HTTPS の URL から開いてください。'
      });
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw Object.assign(new Error('UNSUPPORTED_MIC'), {
        userMessage: 'このブラウザはマイク録音に対応していません。iPhone の場合は Safari で開いてお試しください。'
      });
    }

    const existing = state.recording.stream;
    if (existing && existing.active && existing.getAudioTracks().every((t) => t.readyState === 'live')) {
      return existing;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      state.recording.stream = stream;
      return stream;
    } catch (err) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        throw Object.assign(err, {
          userMessage:
            'マイクの使用が許可されていません。iPhone Safari の場合は「設定 ＞ Safari ＞ マイク」またはアドレスバーのサイト設定からマイクを許可して再試行してください。'
        });
      }
      if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        throw Object.assign(err, {
          userMessage: '利用可能なマイクが見つかりませんでした。端末のマイク接続を確認してください。'
        });
      }
      throw Object.assign(err, {
        userMessage: 'マイクの起動に失敗しました。他の通話・録音アプリを閉じてからもう一度お試しください。'
      });
    }
  }

  function startWaveformVisualizer(stream) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    if (!state.recording.audioContext || state.recording.audioContext.state === 'closed') {
      state.recording.audioContext = new AudioCtx();
    }
    const ctx = state.recording.audioContext;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    state.recording.analyser = analyser;

    const canvas = $('waveform-canvas');
    const c2d = canvas.getContext('2d');
    const buffer = new Uint8Array(analyser.fftSize);

    const draw = () => {
      if (!state.recording.isRecording) return;
      state.recording.animFrameId = requestAnimationFrame(draw);

      analyser.getByteTimeDomainData(buffer);

      let sumSq = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const v = (buffer[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / buffer.length);
      if (rms > state.recording.peakRms) {
        state.recording.peakRms = rms;
      }

      c2d.fillStyle = '#0d1526';
      c2d.fillRect(0, 0, canvas.width, canvas.height);

      c2d.lineWidth = 2.5;
      c2d.strokeStyle = '#38bdf8';
      c2d.beginPath();

      const sliceWidth = canvas.width / buffer.length;
      let x = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const y = (buffer[i] / 128.0) * (canvas.height / 2);
        if (i === 0) c2d.moveTo(x, y);
        else c2d.lineTo(x, y);
        x += sliceWidth;
      }
      c2d.lineTo(canvas.width, canvas.height / 2);
      c2d.stroke();
    };

    draw();
  }

  function stopWaveformVisualizer() {
    if (state.recording.animFrameId) {
      cancelAnimationFrame(state.recording.animFrameId);
      state.recording.animFrameId = null;
    }
    const canvas = $('waveform-canvas');
    if (canvas) {
      const c2d = canvas.getContext('2d');
      c2d.fillStyle = '#0d1526';
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      c2d.strokeStyle = '#253453';
      c2d.beginPath();
      c2d.moveTo(0, canvas.height / 2);
      c2d.lineTo(canvas.width, canvas.height / 2);
      c2d.stroke();
    }
  }

  function updateRecordingTimer() {
    const elapsedSec = Math.floor((Date.now() - state.recording.startTime) / 1000);
    const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
    const ss = String(elapsedSec % 60).padStart(2, '0');
    $('rec-timer').textContent = `${mm}:${ss}`;
  }

  async function startRecording() {
    if (!state.currentLesson) {
      setInlineError('studio-error', '先に教材を作成してください。');
      return;
    }
    stopSpeaking();
    setInlineError('studio-error', '');

    try {
      const stream = await ensureMicrophoneStream();
      const supportedMime = selectSupportedAudioMimeType();
      const options = supportedMime ? { mimeType: supportedMime } : undefined;

      const recorder = options ? new MediaRecorder(stream, options) : new MediaRecorder(stream);
      state.recording.mediaRecorder = recorder;
      state.recording.chunks = [];
      state.recording.isCancelled = false;
      state.recording.isRecording = true;
      state.recording.peakRms = 0;
      state.recording.startTime = Date.now();
      state.recording.mimeType = recorder.mimeType || supportedMime || 'audio/mp4';

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          state.recording.chunks.push(ev.data);
        }
      };

      recorder.onstop = () => {
        clearInterval(state.recording.timerId);
        stopWaveformVisualizer();
        state.recording.isRecording = false;
        resetRecordButtonsUI();

        if (state.recording.isCancelled) {
          $('studio-status').textContent = '録音をキャンセルしました。もう一度お試しください。';
          $('rec-timer').textContent = '00:00';
          return;
        }

        const durationMs = Date.now() - state.recording.startTime;
        const actualMime =
          recorder.mimeType ||
          state.recording.chunks[0]?.type ||
          state.recording.mimeType ||
          'audio/mp4';
        const blob = new Blob(state.recording.chunks, { type: actualMime });

        if (durationMs < 1000 || blob.size < 1200) {
          setInlineError('studio-error', '録音時間が短すぎます。1秒以上はっきりと英語を読み上げてから停止してください。');
          $('studio-status').textContent = 'もう一度録音してください。';
          return;
        }
        if (state.recording.analyser && state.recording.peakRms < 0.008) {
          setInlineError(
            'studio-error',
            '音声がほとんど検出されませんでした（無音）。端末のマイク位置やミュート設定を確認して、もう少し大きな声で再録音してください。'
          );
          $('studio-status').textContent = '音声が検出されませんでした。';
          return;
        }

        evaluatePronunciation(blob, actualMime);
      };

      recorder.start();
      startWaveformVisualizer(stream);

      $('btn-record-toggle').textContent = '録音を停止して評価';
      $('btn-record-toggle').classList.add('recording');
      $('btn-record-cancel').classList.remove('hidden');
      $('studio-status').textContent = '録音中... 上の英文を読み上げたら「録音を停止して評価」を押してください。';

      updateRecordingTimer();
      state.recording.timerId = setInterval(updateRecordingTimer, 250);
    } catch (err) {
      state.recording.isRecording = false;
      resetRecordButtonsUI();
      setInlineError('studio-error', formatJapaneseError(err));
    }
  }

  function stopRecording(cancelled = false) {
    if (!state.recording.isRecording || !state.recording.mediaRecorder) return;
    state.recording.isCancelled = cancelled;
    try {
      if (state.recording.mediaRecorder.state !== 'inactive') {
        state.recording.mediaRecorder.stop();
      }
    } catch {
      state.recording.isRecording = false;
      resetRecordButtonsUI();
    }
  }

  function resetRecordButtonsUI() {
    $('btn-record-toggle').textContent = '録音を開始';
    $('btn-record-toggle').classList.remove('recording');
    $('btn-record-cancel').classList.add('hidden');
  }

  /* ========================================================================
     12. マルチモーダル発音評価（録音音声を Gemini へ送信）
     ======================================================================== */
  async function evaluatePronunciation(audioBlob, rawMimeType) {
    const btn = $('btn-record-toggle');
    btn.disabled = true;
    $('studio-status').textContent = 'AIがあなたの発音を分析しています...';
    setInlineError('studio-error', '');
    showLoadingOverlay('発音を評価中...', '録音音声をAIが聞き取り、スコアと改善点を分析しています...');

    if (state.recording.lastBlobUrl) {
      URL.revokeObjectURL(state.recording.lastBlobUrl);
    }
    state.recording.lastBlobUrl = URL.createObjectURL(audioBlob);
    const audioPlayer = $('user-audio-player');
    audioPlayer.src = state.recording.lastBlobUrl;
    audioPlayer.load();

    try {
      if (!getApiKey()) {
        renderEvaluation(buildDemoEvaluation());
        $('studio-status').textContent = 'デモ評価を表示しました（APIキー設定で実音声分析が可能です）。';
        return;
      }

      const base64Audio = await blobToBase64(audioBlob);
      const apiMimeType = normalizeMimeTypeForApi(rawMimeType);

      const prompt = `あなたは日本人学習者向けの厳密かつ励ましのある英語発音コーチです。
添付された音声は、学習者が以下のターゲット英文を音読した録音です。
音声を直接聞き取り、発音精度・イントネーション・流暢さ・専門用語の発音を評価して、必ず以下のJSON形式のみで返答してください。

【ターゲット英文】
${state.currentLesson.practiceEnglish}

【出力JSONスキーマ】
{
  "overallScore": 0から100の整数,
  "subscores": {
    "accuracy": 0から100の整数,
    "intonation": 0から100の整数,
    "fluency": 0から100の整数,
    "terminology": 0から100の整数
  },
  "transcript": "実際に聞こえた英語の書き起こし",
  "strengths": ["良かった点1（日本語）", "良かった点2（日本語）"],
  "improvements": [
    {
      "word": "改善すべき単語やフレーズ",
      "issue": "どう聞こえたか・何が課題か（日本語）",
      "tip": "口の形・舌の位置・強勢など具体的な改善コツ（日本語）"
    }
  ],
  "nextTip": "次の1回の音読で意識すると最も伸びるワンポイント（日本語）"
}`;

      const { text, modelId } = await callGemini({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: apiMimeType,
                  data: base64Audio
                }
              }
            ]
          }
        ],
        expectJson: true
      });

      const parsed = parseJsonSafely(text);
      renderEvaluation(parsed);
      $('studio-status').textContent = `発音評価が完了しました（使用モデル: ${modelId}）。`;

      const score = Number(parsed.overallScore);
      if (Number.isFinite(score) && state.currentLesson) {
        if (state.currentLesson.bestScore === null || score > state.currentLesson.bestScore) {
          state.currentLesson.bestScore = score;
          const idx = state.library.findIndex((item) => item.id === state.currentLesson.id);
          if (idx !== -1) {
            state.library[idx].bestScore = score;
            saveLibrary();
          }
        }
      }
    } catch (err) {
      setInlineError('studio-error', formatJapaneseError(err));
      $('studio-status').textContent = '評価に失敗しました。エラー内容を確認して再度お試しください。';
    } finally {
      hideLoadingOverlay();
      btn.disabled = false;
    }
  }

  function renderEvaluation(result) {
    $('eval-card').classList.remove('hidden');
    $('eval-overall-score').textContent = Number.isFinite(Number(result.overallScore))
      ? String(Math.round(Number(result.overallScore)))
      : '--';

    const sub = result.subscores || {};
    const subItems = [
      { label: '発音の正確性', val: sub.accuracy },
      { label: '抑揚・強勢', val: sub.intonation },
      { label: '流暢さ', val: sub.fluency },
      { label: '専門用語', val: sub.terminology }
    ];

    $('eval-subscores').innerHTML = subItems
      .map(
        (s) => `
      <div class="subscore-box">
        <span class="subscore-label">${escapeHtml(s.label)}</span>
        <span class="subscore-val">${Number.isFinite(Number(s.val)) ? Math.round(Number(s.val)) : '--'}</span>
      </div>`
      )
      .join('');

    $('eval-transcript').textContent = result.transcript || '（書き起こしなし）';

    const strengthsEl = $('eval-strengths');
    const strengths = Array.isArray(result.strengths) ? result.strengths : [];
    strengthsEl.innerHTML =
      strengths.length > 0
        ? strengths.map((s) => `<li>${escapeHtml(s)}</li>`).join('')
        : '<li>最後までしっかり声に出して読み切りました。</li>';

    const impEl = $('eval-improvements');
    const improvements = Array.isArray(result.improvements) ? result.improvements : [];
    impEl.innerHTML =
      improvements.length > 0
        ? improvements
            .map(
              (item) => `
          <div class="improvement-item">
            <div class="improvement-word">${escapeHtml(item.word || '発音ポイント')}</div>
            <div>${escapeHtml(item.issue || '')}</div>
            <div style="color: var(--accent); margin-top:4px;">コツ：${escapeHtml(item.tip || '')}</div>
          </div>`
            )
            .join('')
        : '<div class="improvement-item">大きな誤りは見つかりませんでした。速度や抑揚をさらに磨きましょう。</div>';

    $('eval-next-tip').textContent = result.nextTip || 'お手本音声を聞きながらシャドーイングを1回行ってみましょう。';
    $('eval-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ========================================================================
     13. AI 質問コーナー
     ======================================================================== */
  async function handleAskQuestion() {
    if (!state.currentLesson) return;
    const input = $('qa-input');
    const question = input.value.trim();
    if (!question) return;

    setInlineError('qa-error', '');
    const btn = $('btn-qa-ask');
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>回答中...</span>';

    try {
      if (!getApiKey()) {
        state.currentLesson.qaHistory.unshift({
          q: question,
          a: '【デモモード】設定画面から Gemini API キーを登録すると、この教材の内容を踏まえた詳しい解説をAIが回答します。'
        });
        input.value = '';
        renderQaHistory();
        return;
      }

      const prompt = `以下の学習教材に関する質問に、専門知識を交えて分かりやすい日本語で簡潔に回答してください。

【教材タイトル】${state.currentLesson.title}
【英文】${state.currentLesson.practiceEnglish}
【要約】${state.currentLesson.summaryJa}

【ユーザーの質問】
${question}`;

      const { text } = await callGemini({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        expectJson: false
      });

      state.currentLesson.qaHistory = state.currentLesson.qaHistory || [];
      state.currentLesson.qaHistory.unshift({ q: question, a: text });
      input.value = '';
      renderQaHistory();

      const idx = state.library.findIndex((item) => item.id === state.currentLesson.id);
      if (idx !== -1) {
        state.library[idx].qaHistory = state.currentLesson.qaHistory;
        saveLibrary();
      }
    } catch (err) {
      setInlineError('qa-error', formatJapaneseError(err));
    } finally {
      btn.disabled = false;
      btn.textContent = '質問する';
    }
  }

  function renderQaHistory() {
    const box = $('qa-history');
    const list = state.currentLesson?.qaHistory || [];
    if (list.length === 0) {
      box.innerHTML = '<div class="empty-state">まだ質問はありません。</div>';
      return;
    }
    box.innerHTML = list
      .map(
        (item) => `
      <div class="qa-card">
        <p class="qa-q">Q. ${escapeHtml(item.q)}</p>
        <p class="qa-a">${escapeHtml(item.a)}</p>
      </div>`
      )
      .join('');
  }

  /* ========================================================================
     14. ライブラリ保存・検索・Markdown出力・JSONバックアップ
     ======================================================================== */
  function upsertLessonInLibrary(lesson) {
    const idx = state.library.findIndex((item) => item.id === lesson.id);
    if (idx >= 0) {
      state.library[idx] = lesson;
    } else {
      state.library.unshift(lesson);
    }
    saveLibrary();
  }

  function lessonToMarkdown(lesson) {
    const fullJa = getFullTranslationText(lesson);
    const lines = [
      `# ${lesson.title}`,
      '',
      `- Date: ${lesson.createdAt ? lesson.createdAt.slice(0, 10) : ''}`,
      `- Source: ${lesson.sourceType || ''}${lesson.sourceUrl ? ` (${lesson.sourceUrl})` : ''}`,
      lesson.lengthMode && LENGTH_LABELS[lesson.lengthMode] ? `- Length: ${LENGTH_LABELS[lesson.lengthMode]}` : '',
      lesson.bestScore !== null ? `- Best Pronunciation Score: ${lesson.bestScore}/100` : '',
      '',
      '## 要約',
      lesson.summaryJa || '',
      '',
      '## Practice English',
      lesson.practiceEnglish || '',
      '',
      '## 全文の日本語訳',
      fullJa || '',
      '',
      '## 重要単語帳',
      ...(lesson.vocabulary || []).map((v) => `- **${v.term}** ${v.ipa || ''}: ${v.meaning} — ${v.usage || ''}`),
      '',
      '## 文法・構文',
      ...(lesson.grammar || []).map((g) => `- **${g.pattern}**: ${g.explanation}`)
    ];
    return lines.filter((l) => l !== null && l !== undefined).join('\n');
  }

  function renderLibraryList() {
    const query = ($('library-search-input').value || '').trim().toLowerCase();
    const container = $('library-list');

    const filtered = state.library.filter((item) => {
      if (!query) return true;
      const haystack = `${item.title} ${item.summaryJa} ${item.practiceEnglish} ${item.fullTranslationJa || ''}`.toLowerCase();
      return haystack.includes(query);
    });

    if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state">保存済みの教材はありません。</div>';
      return;
    }

    container.innerHTML = '';
    filtered.forEach((item) => {
      const el = document.createElement('div');
      el.className = 'library-item';
      const dateLabel = item.createdAt ? item.createdAt.slice(0, 10) : '';
      const scoreLabel = item.bestScore !== null && item.bestScore !== undefined ? ` / 最高スコア ${item.bestScore}点` : '';

      el.innerHTML = `
        <div class="library-item-head">
          <h4 class="library-item-title">${escapeHtml(item.title)}</h4>
          <span class="tag tag-subtle">${escapeHtml(item.sourceType || 'STUDY')}</span>
        </div>
        <div class="library-item-meta">${escapeHtml(dateLabel)}${escapeHtml(scoreLabel)}</div>
        <div class="library-item-actions">
          <button type="button" class="btn btn-primary btn-sm btn-open-item">開いて復習</button>
          <button type="button" class="btn btn-ghost btn-sm btn-md-item">MDコピー</button>
          <button type="button" class="btn btn-danger-outline btn-sm btn-del-item">削除</button>
        </div>
      `;

      el.querySelector('.btn-open-item').addEventListener('click', () => {
        renderLesson(item);
        closeModal('library-modal');
      });

      el.querySelector('.btn-md-item').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(lessonToMarkdown(item));
          showToast('Markdownをコピーしました');
        } catch {
          showToast('クリップボードへのコピーに失敗しました');
        }
      });

      el.querySelector('.btn-del-item').addEventListener('click', () => {
        state.library = state.library.filter((x) => x.id !== item.id);
        saveLibrary();
        renderLibraryList();
        showToast('教材を削除しました');
      });

      container.appendChild(el);
    });
  }

  /* ========================================================================
     15. UI 状態更新・モーダル管理・イベント登録
     ======================================================================== */
  function updateApiStatusUI() {
    const hasKey = Boolean(getApiKey());
    const dot = $('api-status-dot');
    const banner = $('api-banner');
    dot.classList.toggle('status-ready', hasKey);
    dot.classList.toggle('status-demo', !hasKey);
    banner.classList.toggle('hidden', hasKey);
  }

  function updateModelDisplayUI(modelId) {
    const label = modelId || getCachedModel() || '未キャッシュ（自動選択）';
    $('cached-model-display').textContent = label;
    if (state.currentLesson) {
      $('active-model-badge').textContent = modelId || state.currentLesson.modelUsed || '自動選択';
    }
  }

  function updateLibraryCountUI() {
    $('library-count-badge').textContent = String(state.library.length);
  }

  function updateLengthHintUI() {
    const isFull = getSelectedLengthValue() === 'full';
    $('length-hint').classList.toggle('hidden', !isFull);
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  function setSettingsFeedback(message, isOk) {
    const el = $('settings-feedback');
    if (!message) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = message;
    el.className = `settings-feedback ${isOk ? 'ok' : 'err'}`;
  }

  async function handlePdfFileSelected(file) {
    state.pdf.file = file;
    state.pdf.doc = null;
    state.pdf.totalPages = 0;

    if (!file) return;
    $('pdf-file-status').textContent = `選択中: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`;

    if (typeof window.pdfjsLib === 'undefined') {
      $('pdf-range-controls').classList.add('hidden');
      return;
    }

    try {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const arrayBuffer = await file.arrayBuffer();
      const doc = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      state.pdf.doc = doc;
      state.pdf.totalPages = doc.numPages;

      $('pdf-start-page').value = '1';
      $('pdf-start-page').max = String(doc.numPages);
      $('pdf-end-page').value = String(Math.min(5, doc.numPages));
      $('pdf-end-page').max = String(doc.numPages);
      $('pdf-total-pages').textContent = `全 ${doc.numPages} ページ`;
      $('pdf-range-controls').classList.remove('hidden');
    } catch {
      $('pdf-range-controls').classList.add('hidden');
      $('pdf-file-status').textContent = `選択中: ${file.name}（スキャンPDFとして直接分析します）`;
    }
  }

  function bindEvents() {
    document.querySelectorAll('[data-source-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.sourceTab;
        state.activeSourceTab = target;
        document.querySelectorAll('[data-source-tab]').forEach((b) => {
          const active = b.dataset.sourceTab === target;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.source-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `source-panel-${target}`);
        });
        if (target === 'daily') {
          loadDailyFeed(false);
        }
      });
    });

    document.querySelectorAll('[data-study-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.studyTab;
        state.activeStudyTab = target;
        document.querySelectorAll('[data-study-tab]').forEach((b) => {
          const active = b.dataset.studyTab === target;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.study-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `study-panel-${target}`);
        });
      });
    });

    document.querySelectorAll('input[name="passage-length"]').forEach((radio) => {
      radio.addEventListener('change', updateLengthHintUI);
    });

    document.querySelectorAll('.chip[data-preset]').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('theme-input').value = chip.dataset.preset;
      });
    });

    $('btn-refresh-daily').addEventListener('click', () => loadDailyFeed(true));

    $('btn-fetch-url').addEventListener('click', async () => {
      const urlVal = $('url-input').value.trim();
      if (!urlVal) {
        setInlineError('generate-error', 'URLを入力してください。');
        return;
      }
      setInlineError('generate-error', '');
      const btn = $('btn-fetch-url');
      btn.disabled = true;
      btn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>取得中...</span>';
      try {
        const text = await fetchUrlArticleText(urlVal);
        $('article-paste-input').value = text;
        showToast('記事本文を取得しました');
      } catch (err) {
        setInlineError('generate-error', formatJapaneseError(err));
      } finally {
        btn.disabled = false;
        btn.textContent = '本文取得';
      }
    });

    $('pdf-file-input').addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (file) handlePdfFileSelected(file);
    });

    $('btn-generate').addEventListener('click', () => handleGenerateLesson());

    $('btn-toggle-full-ja').addEventListener('click', () => {
      const isHidden = $('practice-japanese-full').classList.contains('hidden');
      setInlineFullTranslationOpen(isHidden);
    });

    $('btn-copy-full-ja').addEventListener('click', async () => {
      const text = getFullTranslationText(state.currentLesson);
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        showToast('全文の日本語訳をコピーしました');
      } catch {
        showToast('コピーに失敗しました');
      }
    });

    $('btn-tts-play').addEventListener('click', () => {
      if (state.currentLesson?.practiceEnglish) {
        speakEnglish(state.currentLesson.practiceEnglish);
      }
    });
    $('btn-tts-stop').addEventListener('click', stopSpeaking);
    $('btn-compare-tts').addEventListener('click', () => {
      if (state.currentLesson?.practiceEnglish) {
        speakEnglish(state.currentLesson.practiceEnglish);
      }
    });
    $('tts-rate-select').addEventListener('change', (ev) => {
      state.settings.ttsRate = parseFloat(ev.target.value) || 1.0;
      saveSettings();
    });
    $('tts-voice-select').addEventListener('change', (ev) => {
      state.settings.ttsVoiceName = ev.target.value;
      saveSettings();
    });

    $('btn-record-toggle').addEventListener('click', () => {
      if (state.recording.isRecording) {
        stopRecording(false);
      } else {
        startRecording();
      }
    });
    $('btn-record-cancel').addEventListener('click', () => stopRecording(true));

    $('btn-qa-ask').addEventListener('click', handleAskQuestion);
    $('qa-input').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') handleAskQuestion();
    });

    $('btn-save-lesson').addEventListener('click', () => {
      if (!state.currentLesson) return;
      upsertLessonInLibrary(state.currentLesson);
      showToast('ライブラリに保存しました');
    });

    $('btn-copy-md').addEventListener('click', async () => {
      if (!state.currentLesson) return;
      try {
        await navigator.clipboard.writeText(lessonToMarkdown(state.currentLesson));
        showToast('Markdownをコピーしました');
      } catch {
        showToast('コピーに失敗しました');
      }
    });

    $('btn-open-settings').addEventListener('click', () => {
      $('api-key-input').value = getApiKey();
      $('api-key-input').type = 'password';
      $('btn-toggle-key-vis').textContent = '表示';
      $('autosave-checkbox').checked = Boolean(state.settings.autoSave);
      setSettingsFeedback('', true);
      updateModelDisplayUI();
      openModal('settings-modal');
    });

    $('btn-banner-settings').addEventListener('click', () => $('btn-open-settings').click());

    $('btn-open-library').addEventListener('click', () => {
      renderLibraryList();
      openModal('library-modal');
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeModal(backdrop.id);
      });
    });

    $('btn-toggle-key-vis').addEventListener('click', () => {
      const inp = $('api-key-input');
      const isHidden = inp.type === 'password';
      inp.type = isHidden ? 'text' : 'password';
      $('btn-toggle-key-vis').textContent = isHidden ? '隠す' : '表示';
    });

    $('btn-save-key').addEventListener('click', () => {
      const key = $('api-key-input').value.trim();
      if (!key) {
        setSettingsFeedback('APIキーを入力してください（削除する場合は「キーを削除」を押してください）。', false);
        return;
      }
      setApiKey(key);
      setSettingsFeedback('APIキーをこの端末の localStorage に保存しました。', true);
      showToast('APIキーを保存しました');
    });

    $('btn-clear-key').addEventListener('click', () => {
      setApiKey('');
      $('api-key-input').value = '';
      setSettingsFeedback('APIキーを削除しました（デモモードへ切り替わりました）。', true);
      showToast('APIキーを削除しました');
    });

    $('btn-test-key').addEventListener('click', async () => {
      const inputKey = $('api-key-input').value.trim();
      if (inputKey && inputKey !== getApiKey()) {
        setApiKey(inputKey);
      }
      if (!getApiKey()) {
        setSettingsFeedback('先に API キーを入力してください。', false);
        return;
      }
      const btn = $('btn-test-key');
      btn.disabled = true;
      btn.textContent = 'テスト中...';
      try {
        const { modelId } = await callGemini({
          contents: [{ role: 'user', parts: [{ text: 'Reply with OK only.' }] }],
          expectJson: false
        });
        setSettingsFeedback(`接続成功！使用モデル: ${modelId}`, true);
      } catch (err) {
        setSettingsFeedback(formatJapaneseError(err), false);
      } finally {
        btn.disabled = false;
        btn.textContent = '接続テスト';
      }
    });

    $('btn-reset-model-cache').addEventListener('click', () => {
      clearCachedModel();
      setSettingsFeedback('モデルキャッシュをリセットしました。次回通信時に最適なFlashモデルを再探索します。', true);
    });

    $('autosave-checkbox').addEventListener('change', (ev) => {
      state.settings.autoSave = ev.target.checked;
      saveSettings();
    });

    $('btn-clear-all-app-data').addEventListener('click', () => {
      if (!window.confirm('このアプリのAPIキーと保存済み教材をすべて削除しますか？')) return;
      clearAllAppStorage();
      $('api-key-input').value = '';
      setSettingsFeedback('このアプリ専用のデータ（en_speech_app_*）を初期化しました。', true);
    });

    $('library-search-input').addEventListener('input', renderLibraryList);

    $('btn-export-json').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state.library, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stratintel-library-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    $('import-json-input').addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) throw new Error('INVALID_FORMAT');
        const existingIds = new Set(state.library.map((x) => x.id));
        const merged = [...parsed.filter((x) => x && x.id && !existingIds.has(x.id)), ...state.library];
        state.library = merged;
        saveLibrary();
        renderLibraryList();
        showToast('ライブラリを復元しました');
      } catch {
        showToast('JSONファイルの読み込みに失敗しました');
      } finally {
        ev.target.value = '';
      }
    });
  }

  /* ========================================================================
     16. 初期化
     ======================================================================== */
  function init() {
    loadSettings();
    loadLibrary();
    updateApiStatusUI();
    updateModelDisplayUI();
    updateLengthHintUI();

    $('tts-rate-select').value = String(state.settings.ttsRate || 1.0);
    populateVoices();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = populateVoices;
    }

    stopWaveformVisualizer();
    bindEvents();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
