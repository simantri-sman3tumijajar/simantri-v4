// Cloudflare Pages Functions: /api/gemini/* Full-System Edge AI Gateway
// Executes ALL SiMantri Gemini AI & Vision endpoints directly on Cloudflare Edge Workers
// using Gemini Interactions API (primary) + generateContent (protocol fallback)
// with active models: gemini-4-hydrogen (primary) -> gemini-3.5-flash-lite (fallback).

interface Env {
  GEMINI_API_KEY?: any;
  GOOGLE_GENAI_API_KEY?: any;
  VITE_GEMINI_API_KEY?: any;
  GOOGLE_API_KEY?: any;
  API_KEY?: any;
  GEMINI_KEY?: any;
  GENAI_API_KEY?: any;
  BACKEND_ORIGIN?: string;
  [key: string]: any;
}

function cleanSecretString(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s || s === '[object Object]' || s === 'undefined' || s === 'null') return '';
  return s.replace(/^["']+|["']+$/g, '').trim();
}

async function resolveValueFromBinding(val: any): Promise<string> {
  if (!val) return '';
  if (typeof val === 'string') return cleanSecretString(val);
  // Cloudflare Secrets Store binding: { get(): Promise<string> }
  if (typeof val === 'object' && typeof val.get === 'function') {
    try {
      const secretVal = await val.get();
      return cleanSecretString(secretVal);
    } catch {
      return '';
    }
  }
  return '';
}

async function resolveGeminiApiKey(env: Env): Promise<{ apiKey: string; visibleKeys: string[] }> {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const visibleKeys = Object.keys(safeEnv).filter((k) => Boolean(safeEnv[k]));

  const priorityKeys = [
    'GEMINI_API_KEY',
    'GOOGLE_GENAI_API_KEY',
    'VITE_GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINI_KEY',
    'GENAI_API_KEY',
    'API_KEY',
  ];

  for (const key of priorityKeys) {
    const resolved = await resolveValueFromBinding((safeEnv as any)[key]);
    if (resolved) return { apiKey: resolved, visibleKeys };
  }

  for (const [rawKey, rawVal] of Object.entries(safeEnv)) {
    const upper = rawKey.trim().toUpperCase();
    if (
      upper.includes('GEMINI') ||
      upper.includes('GENAI') ||
      upper === 'GOOGLE_API_KEY' ||
      upper === 'GOOGLE_KEY'
    ) {
      const resolved = await resolveValueFromBinding(rawVal);
      if (resolved) return { apiKey: resolved, visibleKeys };
    }
  }

  const procEnv = (globalThis as any)?.process?.env;
  if (procEnv && typeof procEnv === 'object') {
    for (const key of priorityKeys) {
      const resolved = cleanSecretString(procEnv[key]);
      if (resolved) return { apiKey: resolved, visibleKeys };
    }
  }

  return { apiKey: '', visibleKeys };
}

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
};

const EDGE_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
];

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function extractMimeAndBase64(rawInput: string, fallbackMime = 'image/jpeg'): { mimeType: string; data: string } {
  const trimmed = String(rawInput || '').trim();
  const uriMatch = trimmed.match(/^data:([^;]+);base64,([\s\S]*)$/i);
  if (uriMatch) {
    let detectedMime = (uriMatch[1] || fallbackMime).trim().toLowerCase();
    if (detectedMime === 'image/jpg') detectedMime = 'image/jpeg';
    if (!detectedMime || detectedMime === 'application/octet-stream') detectedMime = fallbackMime || 'image/jpeg';
    return {
      mimeType: detectedMime,
      data: (uriMatch[2] || '').replace(/\s+/g, ''),
    };
  }
  let cleanFallback = (fallbackMime || 'image/jpeg').trim().toLowerCase();
  if (cleanFallback === 'image/jpg') cleanFallback = 'image/jpeg';
  if (!cleanFallback || cleanFallback === 'application/octet-stream') cleanFallback = 'image/jpeg';
  return {
    mimeType: cleanFallback,
    data: trimmed.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, ''),
  };
}

function decodeTextFromBase64(base64Data: string): string {
  try {
    const binary = atob(base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function isPlainTextMimeOrName(mime: string, fileName = ''): boolean {
  const m = mime.toLowerCase();
  const n = fileName.toLowerCase();
  return (
    m.startsWith('text/') ||
    m === 'application/json' ||
    m === 'application/csv' ||
    n.endsWith('.txt') ||
    n.endsWith('.csv') ||
    n.endsWith('.md') ||
    n.endsWith('.json')
  );
}

function toLowercaseJsonSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(toLowercaseJsonSchema);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'format' && v === 'enum') {
      continue;
    } else if (k === 'type' && typeof v === 'string') {
      out[k] = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const nextProps: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v)) {
        nextProps[pk] = toLowercaseJsonSchema(pv);
      }
      out[k] = nextProps;
    } else if (k === 'items') {
      out[k] = toLowercaseJsonSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function toInteractionsInput(parts: any[], highMediaResolution = false): any[] {
  const items: any[] = [];
  for (const part of parts || []) {
    if (typeof part?.text === 'string' && part.text.trim()) {
      items.push({ type: 'text', text: part.text });
    } else if (part?.inlineData?.data) {
      const mime = String(part.inlineData.mimeType || 'image/jpeg').toLowerCase();
      const contentType = mime.startsWith('image/')
        ? 'image'
        : mime.startsWith('audio/')
        ? 'audio'
        : mime.startsWith('video/')
        ? 'video'
        : 'document';
      const item: Record<string, any> = {
        type: contentType,
        data: part.inlineData.data,
        mime_type: mime,
      };
      if (highMediaResolution && contentType === 'image') {
        item.resolution = 'high';
      }
      items.push(item);
    }
  }
  return items;
}

function extractInteractionsText(apiJson: any): string {
  if (typeof apiJson?.output_text === 'string' && apiJson.output_text.trim()) {
    return apiJson.output_text.trim();
  }
  const chunks: string[] = [];
  if (Array.isArray(apiJson?.steps)) {
    for (const step of apiJson.steps) {
      if (step?.type === 'model_output' && Array.isArray(step?.content)) {
        for (const c of step.content) {
          if (c?.type === 'text' && typeof c?.text === 'string' && c.text) {
            chunks.push(c.text);
          }
        }
      }
    }
  }
  if (chunks.length === 0 && Array.isArray(apiJson?.outputs)) {
    for (const out of apiJson.outputs) {
      if (out?.type === 'text' && typeof out?.text === 'string' && out.text) {
        chunks.push(out.text);
      } else if (Array.isArray(out?.content)) {
        for (const c of out.content) {
          if (c?.type === 'text' && typeof c?.text === 'string' && c.text) {
            chunks.push(c.text);
          }
        }
      }
    }
  }
  return chunks.join('\n').trim();
}

function extractResponseText(apiJson: any): string {
  const parts = apiJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function repairTruncatedJson(raw: string): string {
  const s = raw.replace(/,\s*([}\]])/g, '$1').trim();
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let lastSafeCommaIdx = -1;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 0) stack.pop();
    } else if (ch === ',') {
      lastSafeCommaIdx = i;
    }
  }

  let repaired = s;
  if (inString || stack.length > 0) {
    if (inString && lastSafeCommaIdx > 0) {
      repaired = s.slice(0, lastSafeCommaIdx);
    } else {
      repaired = s.replace(/,\s*$/, '').replace(/:\s*$/, ': null');
      if (inString) repaired += '"';
    }
    // Recompute unclosed delimiters cleanly
    const nextStack: string[] = [];
    let str = false;
    let esc = false;
    for (let i = 0; i < repaired.length; i++) {
      const ch = repaired[i];
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\' && str) {
        esc = true;
        continue;
      }
      if (ch === '"') {
        str = !str;
        continue;
      }
      if (str) continue;
      if (ch === '{') nextStack.push('}');
      else if (ch === '[') nextStack.push(']');
      else if ((ch === '}' || ch === ']') && nextStack.length > 0) nextStack.pop();
    }
    repaired = repaired.replace(/,\s*$/, '');
    while (nextStack.length > 0) {
      repaired += nextStack.pop();
    }
  }
  return repaired.replace(/,\s*([}\]])/g, '$1');
}

function safeParseJson<T>(rawText: string | undefined, fallback: T): T {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) return fallback;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const objStart = cleaned.indexOf('{');
    const arrStart = cleaned.indexOf('[');
    let candidate = '';
    let fullTail = cleaned;
    if (arrStart !== -1 && (objStart === -1 || arrStart < objStart)) {
      const arrEnd = cleaned.lastIndexOf(']');
      fullTail = cleaned.slice(arrStart);
      if (arrEnd > arrStart) candidate = cleaned.slice(arrStart, arrEnd + 1);
    } else if (objStart !== -1) {
      const objEnd = cleaned.lastIndexOf('}');
      fullTail = cleaned.slice(objStart);
      if (objEnd > objStart) candidate = cleaned.slice(objStart, objEnd + 1);
    }

    const attempts = [
      candidate,
      repairTruncatedJson(fullTail),
      candidate ? repairTruncatedJson(candidate) : '',
    ].filter(Boolean);

    for (const attempt of attempts) {
      try {
        return JSON.parse(attempt) as T;
      } catch {}
    }

    // Last-resort backtrack to last comma inside fullTail before closing delimiters
    const lastComma = fullTail.lastIndexOf(',');
    if (lastComma > 0) {
      try {
        return JSON.parse(repairTruncatedJson(fullTail.slice(0, lastComma))) as T;
      } catch {}
    }
    return fallback;
  }
}

function isFatalAuthError(msg: string): boolean {
  return (
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API key not valid') ||
    msg.includes('PERMISSION_DENIED')
  );
}

function isOverloadOrTimeoutError(msg: string, status?: number): boolean {
  if (status === 503 || status === 429 || status === 504 || status === 408) return true;
  const lower = String(msg || '').toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('429') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  );
}

async function fetchWithEdgeTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  label: string
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...init,
      signal: controller ? controller.signal : undefined,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error(`${label} timeout (${timeoutMs}ms)`);
      timeoutErr.isTimeout = true;
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function callGeminiInteractionsEdge(options: {
  apiKey: string;
  modelName: string;
  systemInstruction?: string;
  parts: any[];
  responseSchema?: any;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  temperature?: number;
  highMediaResolution?: boolean;
  timeoutMs?: number;
  allowTransientRetry?: boolean;
}): Promise<string> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/interactions?key=${encodeURIComponent(options.apiKey)}`;
  const isGemini4 = options.modelName.startsWith('gemini-4');
  const timeoutMs = options.timeoutMs ?? (isGemini4 ? 20000 : 15000);

  const buildBody = (includeGenConfig: boolean, includeHighRes: boolean): Record<string, any> => {
    const body: Record<string, any> = {
      model: options.modelName,
      input: toInteractionsInput(options.parts, includeHighRes),
      store: false,
    };
    if (options.systemInstruction) {
      body.system_instruction = options.systemInstruction;
    }
    if (options.responseSchema) {
      body.response_format = toLowercaseJsonSchema(options.responseSchema);
    }
    if (includeGenConfig) {
      const genConfig: Record<string, any> = {};
      if (isGemini4 && options.thinkingLevel) {
        genConfig.thinking_level = options.thinkingLevel.toLowerCase();
      } else if (!isGemini4 && typeof options.temperature === 'number') {
        genConfig.temperature = options.temperature;
      }
      if (Object.keys(genConfig).length > 0) {
        body.generation_config = genConfig;
      }
    }
    return body;
  };

  let includeGenConfig = true;
  let includeHighRes = Boolean(options.highMediaResolution);
  let lastError: any = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetchWithEdgeTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody(includeGenConfig, includeHighRes)),
      },
      timeoutMs,
      `${options.modelName} [interactions]`
    );
    const payload = await res.json().catch(() => ({}));

    if (!res.ok) {
      const msg = payload?.error?.message || `HTTP ${res.status}`;
      const err: any = new Error(`${options.modelName} [interactions]: ${msg}`);
      err.statusCode = res.status;
      lastError = err;
      if (isFatalAuthError(msg)) throw err;
      if (res.status === 400 && (includeGenConfig || includeHighRes)) {
        includeGenConfig = false;
        includeHighRes = false;
        continue;
      }
      if (options.allowTransientRetry && (res.status === 429 || res.status === 503) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw err;
    }

    const text = extractInteractionsText(payload);
    if (text) return text;
    lastError = new Error(`Model ${options.modelName} [interactions] mengembalikan respons kosong.`);
  }

  throw lastError || new Error(`Interactions API gagal untuk ${options.modelName}.`);
}

async function callGeminiGenerateContentEdge(options: {
  apiKey: string;
  modelName: string;
  systemInstruction?: string;
  parts: any[];
  responseSchema?: any;
  responseMimeType?: 'application/json' | 'text/plain';
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  temperature?: number;
  highMediaResolution?: boolean;
  timeoutMs?: number;
  allowTransientRetry?: boolean;
}): Promise<string> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(options.modelName)}:generateContent?key=${encodeURIComponent(options.apiKey)}`;
  const isGemini4 = options.modelName.startsWith('gemini-4');
  const timeoutMs = options.timeoutMs ?? (isGemini4 ? 18000 : 15000);

  const buildBody = (includeOptionalConfig: boolean): Record<string, any> => {
    const generationConfig: Record<string, any> = {};
    if (options.responseSchema || options.responseMimeType === 'application/json') {
      generationConfig.responseMimeType = 'application/json';
    }
    if (options.responseSchema) {
      generationConfig.responseSchema = options.responseSchema;
    }
    if (includeOptionalConfig) {
      if (options.highMediaResolution) {
        generationConfig.mediaResolution = 'MEDIA_RESOLUTION_HIGH';
      }
      if (isGemini4) {
        generationConfig.thinkingConfig = {
          thinkingLevel: options.thinkingLevel || 'LOW',
        };
      } else if (typeof options.temperature === 'number') {
        generationConfig.temperature = options.temperature;
      }
    }
    const body: Record<string, any> = {
      contents: [{ role: 'user', parts: options.parts }],
    };
    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig;
    }
    if (options.systemInstruction) {
      body.systemInstruction = { parts: [{ text: options.systemInstruction }] };
    }
    return body;
  };

  let includeOptionalConfig = true;
  let lastError: any = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetchWithEdgeTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody(includeOptionalConfig)),
      },
      timeoutMs,
      `${options.modelName} [generateContent]`
    );

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = payload?.error?.message || `HTTP ${res.status}`;
      const err: any = new Error(`${options.modelName} [generateContent]: ${msg}`);
      err.statusCode = res.status;
      lastError = err;
      if (isFatalAuthError(msg)) throw err;
      if (res.status === 400 && includeOptionalConfig) {
        includeOptionalConfig = false;
        continue;
      }
      if (options.allowTransientRetry && (res.status === 429 || res.status === 503) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw err;
    }

    const text = extractResponseText(payload);
    if (text) return text;
    lastError = new Error(`Model ${options.modelName} mengembalikan respons kosong.`);
  }

  throw lastError || new Error(`generateContent gagal untuk ${options.modelName}.`);
}

async function callGeminiEdge(options: {
  apiKey: string;
  preferredModel?: string;
  systemInstruction?: string;
  parts: any[];
  responseSchema?: any;
  responseMimeType?: 'application/json' | 'text/plain';
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  temperature?: number;
  highMediaResolution?: boolean;
}): Promise<{ text: string; usedModel: string; apiProtocol: 'interactions' | 'generateContent' }> {
  const safePreferred =
    options.preferredModel && EDGE_FALLBACK_MODELS.includes(options.preferredModel)
      ? options.preferredModel
      : undefined;
  const models = safePreferred
    ? [safePreferred, ...EDGE_FALLBACK_MODELS.filter((m) => m !== safePreferred)]
    : EDGE_FALLBACK_MODELS;

  const wantsJsonWithoutSchema =
    options.responseMimeType === 'application/json' && !options.responseSchema;

  let lastError: Error | null = null;

  for (let i = 0; i < models.length; i++) {
    const modelName = models[i];
    const hasNextModel = i < models.length - 1;
    let skipProtocolFallback = false;

    // 1. Primary protocol: Interactions API (recommended for current Gemini models)
    if (!wantsJsonWithoutSchema) {
      try {
        const text = await callGeminiInteractionsEdge({
          apiKey: options.apiKey,
          modelName,
          systemInstruction: options.systemInstruction,
          parts: options.parts,
          responseSchema: options.responseSchema,
          thinkingLevel: options.thinkingLevel,
          temperature: options.temperature,
          highMediaResolution: options.highMediaResolution,
          allowTransientRetry: !hasNextModel,
        });
        return { text, usedModel: modelName, apiProtocol: 'interactions' };
      } catch (err: any) {
        const msg = err?.message || String(err);
        lastError = err instanceof Error ? err : new Error(msg);
        if (isFatalAuthError(msg)) throw lastError;
        // On 503/timeout when a faster fallback model exists, fail over immediately instead of stalling on same model
        if (hasNextModel && (err?.isTimeout || isOverloadOrTimeoutError(msg, err?.statusCode))) {
          skipProtocolFallback = true;
        }
      }
    }

    if (skipProtocolFallback) {
      continue;
    }

    // 2. Fallback protocol on same model: generateContent
    try {
      const text = await callGeminiGenerateContentEdge({
        apiKey: options.apiKey,
        modelName,
        systemInstruction: options.systemInstruction,
        parts: options.parts,
        responseSchema: options.responseSchema,
        responseMimeType: options.responseMimeType,
        thinkingLevel: options.thinkingLevel,
        temperature: options.temperature,
        highMediaResolution: options.highMediaResolution,
        allowTransientRetry: !hasNextModel,
      });
      return { text, usedModel: modelName, apiProtocol: 'generateContent' };
    } catch (err: any) {
      const msg = err?.message || String(err);
      lastError = err instanceof Error ? err : new Error(msg);
      if (isFatalAuthError(msg)) throw lastError;
    }
  }

  throw lastError || new Error('Gagal memanggil Gemini API pada Cloudflare Edge.');
}

function formatServerHarmonizedCK(rawText: string, finalScore: number, studentName?: string, mapelName?: string): string {
  let ck = (rawText || '').trim();
  const cleanMapel = mapelName ? mapelName.trim() : 'materi asesmen';
  if (studentName) {
    const fullReg = new RegExp(studentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    ck = ck.replace(fullReg, 'peserta didik');
    const nameParts = studentName.split(/\s+/).filter((p: string) => p.length > 2);
    nameParts.forEach((part: string) => {
      ck = ck.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), 'peserta didik');
    });
  }
  ck = ck.replace(/\b(ananda|siswa ini|siswi ini|siswa|siswi|murid)\b/gi, 'peserta didik');

  const targetPrefix = finalScore >= 81
    ? 'Peserta didik sangat mampu'
    : finalScore >= 71
    ? 'Peserta didik mampu'
    : finalScore >= 61
    ? 'Peserta didik cukup mampu'
    : 'Peserta didik kurang mampu';

  let content = ck
    .replace(/^peserta didik\s+/i, '')
    .replace(/^(sangat mampu|cukup mampu|kurang mampu|belum mampu|tidak mampu|mampu|telah|sudah|dapat|bisa|menunjukkan)\s*/gi, '')
    .replace(/^peserta didik\s+/i, '')
    .replace(/^[,;:\-–—\s]+/, '')
    .trim();

  if (content.length < 5) {
    if (finalScore >= 81) {
      return `Peserta didik sangat mampu menganalisis, mengevaluasi, dan menguasai konsep materi ${cleanMapel} dengan penalaran kritis tinggi serta merekonstruksi pemecahan masalah secara komprehensif.`;
    } else if (finalScore >= 71) {
      return `Peserta didik mampu memahami dan mengaplikasikan konsep materi ${cleanMapel} secara mandiri, tepat, dan berkesadaran sesuai kriteria ketuntasan tujuan pembelajaran.`;
    } else if (finalScore >= 61) {
      return `Peserta didik cukup mampu memahami konsep dasar materi ${cleanMapel}, namun masih memerlukan penguatan terarah dalam menyelesaikan penalaran mendalam dan prosedur pemecahan masalah.`;
    } else {
      return `Peserta didik kurang mampu memahami konsep dasar materi ${cleanMapel}, serta masih memerlukan pendampingan intensif dan program remedial terstruktur.`;
    }
  }

  if (/^(masih\s+memerlukan|memerlukan|butuh|perlu|masih\s+perlu|masih\s+butuh)\b/i.test(content)) {
    const detail = content
      .replace(/^(masih\s+memerlukan|memerlukan|butuh|perlu|masih\s+perlu|masih\s+butuh)\s*/i, '')
      .replace(/^[,;:\-–—\s]+/, '')
      .trim();

    if (finalScore <= 60) {
      const cleanDetail = detail || 'bimbingan intensif dan program remedial terstruktur';
      return `${targetPrefix} memahami konsep dasar materi ${cleanMapel}, serta masih memerlukan ${cleanDetail}.`;
    } else if (finalScore <= 70) {
      const cleanDetail = detail || 'penguatan terarah dalam menyelesaikan penalaran mendalam dan prosedur pemecahan masalah';
      return `${targetPrefix} memahami konsep dasar materi ${cleanMapel}, namun masih memerlukan ${cleanDetail}.`;
    } else if (finalScore <= 80) {
      return `${targetPrefix} memahami dan mengaplikasikan materi ${cleanMapel} secara mandiri dan tepat sesuai tujuan pembelajaran.`;
    } else {
      return `${targetPrefix} menganalisis, mengevaluasi, dan menguasai materi ${cleanMapel} dengan penalaran kritis tinggi secara komprehensif.`;
    }
  }

  if (/^pemahaman\s+konseptual\b/i.test(content)) {
    const detail = content.replace(/^pemahaman\s+konseptual\s*/i, '').replace(/^(dalam|pada|terhadap|mengenai)\s*/i, '').trim();
    const topic = detail ? `materi ${detail}` : `materi ${cleanMapel}`;
    if (finalScore >= 81) {
      return `${targetPrefix} menguasai pemahaman konseptual mendalam dan merekonstruksi penyelesaian masalah ${topic} dengan penalaran kritis tinggi.`;
    } else if (finalScore >= 71) {
      return `${targetPrefix} memahami secara konseptual dan mengaplikasikan ${topic} secara mandiri dan tepat.`;
    } else if (finalScore >= 61) {
      return `${targetPrefix} memahami konsep dasar ${topic}, namun masih memerlukan penguatan dalam penalaran mendalam.`;
    } else {
      return `${targetPrefix} memahami konsep dasar ${topic}, serta memerlukan pendampingan intensif untuk menumbuhkan pemahaman konseptual yang bermakna.`;
    }
  }

  if (/^pemahaman\b/i.test(content)) {
    const detail = content.replace(/^pemahaman\s*/i, '').replace(/^(dalam|pada|terhadap|mengenai|tentang)\s*/i, '').trim();
    const topic = detail ? `konsep ${detail}` : `konsep ${cleanMapel}`;
    if (finalScore >= 81) {
      return `${targetPrefix} menguasai dan menganalisis ${topic} secara mendalam dengan penalaran kritis tinggi.`;
    } else if (finalScore >= 71) {
      return `${targetPrefix} memahami dan mengaplikasikan ${topic} secara mandiri dan tepat sesuai tujuan pembelajaran.`;
    } else if (finalScore >= 61) {
      return `${targetPrefix} memahami dasar ${topic}, namun masih memerlukan penguatan terarah dalam menyelesaikan penalaran lanjutan.`;
    } else {
      return `${targetPrefix} memahami dasar ${topic}, serta memerlukan bimbingan intensif dan program remedial terstruktur.`;
    }
  }

  if (/^penguasaan\b/i.test(content)) {
    const detail = content.replace(/^penguasaan\s*/i, '').replace(/^(terhadap|pada|dalam|mengenai)\s*/i, '').trim();
    const topic = detail ? `materi ${detail}` : `materi ${cleanMapel}`;
    if (finalScore >= 81) {
      return `${targetPrefix} menunjukkan penguasaan mendalam terhadap ${topic} serta mampu memecahkan masalah kompleks secara komprehensif.`;
    } else if (finalScore >= 71) {
      return `${targetPrefix} menguasai dan menerapkan ${topic} secara mandiri dan konsisten.`;
    } else if (finalScore >= 61) {
      return `${targetPrefix} menguasai konsep dasar ${topic}, namun masih memerlukan penguatan terarah.`;
    } else {
      return `${targetPrefix} mencapai ketuntasan penguasaan ${topic}, serta memerlukan pendampingan remedial khusus.`;
    }
  }

  if (/^(dalam|pada|mengenai|terhadap)\b/i.test(content)) {
    const detail = content.replace(/^(dalam|pada|mengenai|terhadap)\s*/i, '').trim();
    if (finalScore >= 81) {
      return `${targetPrefix} menganalisis dan menguasai konsep dalam ${detail} dengan penalaran kritis tingkat tinggi.`;
    } else if (finalScore >= 71) {
      return `${targetPrefix} memahami dan mengaplikasikan konsep dalam ${detail} secara mandiri.`;
    } else if (finalScore >= 61) {
      return `${targetPrefix} memahami konsep dasar dalam ${detail}, namun masih memerlukan penguatan terarah.`;
    } else {
      return `${targetPrefix} mencapai ketuntasan konsep dalam ${detail}, serta memerlukan bimbingan terstruktur.`;
    }
  }

  let firstWord = content.charAt(0).toLowerCase() + content.slice(1);
  if (finalScore <= 60 && !/(serta|dan|namun)\s+(masih\s+)?(memerlukan|perlu|butuh)/i.test(firstWord)) {
    if (!/(memerlukan|bimbingan|remedial|pendampingan|intervensi)/i.test(firstWord)) {
      firstWord = `${firstWord}, serta masih memerlukan bimbingan intensif dan program remedial terstruktur`;
    }
  }
  if (finalScore >= 61 && finalScore <= 70) {
    firstWord = firstWord.replace(/,\s*masih memerlukan/i, ', namun masih memerlukan');
    firstWord = firstWord.replace(/dan masih memerlukan/i, 'namun masih memerlukan');
  }

  let finalSentence = `${targetPrefix} ${firstWord}`.trim();
  finalSentence = finalSentence.replace(/peserta didik(\s+peserta didik)+/gi, 'peserta didik');
  finalSentence = finalSentence.replace(/\s{2,}/g, ' ').trim();
  finalSentence = finalSentence.charAt(0).toUpperCase() + finalSentence.slice(1);
  finalSentence = finalSentence.replace(/[.,\s]+$/, '') + '.';
  return finalSentence;
}

// =====================================================================
// ROUTE 1: /api/gemini/grade-sheet (ASTS Essay Multi-Halaman & ASAS PG)
// =====================================================================
async function handleGradeSheet(body: any, apiKey: string): Promise<Response> {
  const {
    imageBase64,
    imagesBase64,
    originalImagesBase64,
    precisionMode = 'fast',
    fastMode = false,
    preferredModel: requestedModel,
    studentName = 'Peserta Didik',
    kelas = '',
    mataPelajaran,
    mapel,
    assessmentType = 'ASTS',
    rubrikOrKeys,
    kktp = 75,
    studentTextAnswers,
    enableAiDetection = true,
    aiPenaltyPercent = 25,
  } = body || {};

  const currentSubject = String(mataPelajaran || mapel || '').trim();
  const useFastMode = Boolean(fastMode) || requestedModel === 'gemini-3.5-flash-lite';
  const isSuperTeliti = !useFastMode && precisionMode === 'super_teliti';
  const targetModel = useFastMode
    ? 'gemini-3.5-flash-lite'
    : (typeof requestedModel === 'string' && requestedModel ? requestedModel : 'gemini-4-hydrogen');
  const parts: any[] = [];

  const imageList: string[] = Array.isArray(imagesBase64) && imagesBase64.length > 0
    ? imagesBase64
    : imageBase64 ? [imageBase64] : [];

  imageList.forEach((imgData, idx) => {
    if (!imgData) return;
    const { mimeType: resolvedMime, data: cleanBase64 } = extractMimeAndBase64(imgData, 'image/jpeg');
    if (cleanBase64) {
      parts.push({ text: `[Halaman Jawaban Teroptimasi #${idx + 1}]` });
      parts.push({ inlineData: { mimeType: resolvedMime, data: cleanBase64 } });
    }
  });

  if (!useFastMode && Array.isArray(originalImagesBase64) && originalImagesBase64.length > 0) {
    originalImagesBase64.forEach((origData, idx) => {
      if (!origData) return;
      const { mimeType: resolvedMime, data: cleanBase64 } = extractMimeAndBase64(origData, 'image/jpeg');
      if (cleanBase64) {
        parts.push({ text: `[Referensi Citra Asli Sebelum Optimasi Halaman #${idx + 1}]` });
        parts.push({ inlineData: { mimeType: resolvedMime, data: cleanBase64 } });
      }
    });
  }

  if (Array.isArray(rubrikOrKeys)) {
    rubrikOrKeys.forEach((item: any) => {
      if (item?.kunciGambarUrl && typeof item.kunciGambarUrl === 'string' && item.kunciGambarUrl.startsWith('data:')) {
        const { mimeType: refMime, data: cleanRefBase64 } = extractMimeAndBase64(item.kunciGambarUrl, 'image/jpeg');
        if (cleanRefBase64) {
          parts.push({ text: `[Kunci Gambar Referensi Soal No. ${item.nomor}]` });
          parts.push({ inlineData: { mimeType: refMime, data: cleanRefBase64 } });
        }
      }
    });
  }

  if (assessmentType === 'ASTS') {
    const pageInfo = imageList.length > 1 ? ` (Terdapat ${imageList.length} halaman/lembar jawaban diunggah)` : '';
    const prompt = `Anda adalah Asisten Guru Penguji Ahli & Pakar Forensik Tulisan Tangan SMAN 3 Tumijajar berbasis Pembelajaran Mendalam (Deep Learning).
Gunakan kemampuan AI Vision Ultra-Tinggi untuk membaca, mengurai, dan mengoreksi seluruh lembar jawaban essay siswa "${studentName}" (Kelas: ${kelas}, KKTP: ${kktp})${pageInfo}.

KEMAMPUAN FORENSIK TULISAN TANGAN, LUKISAN/GAMBAR & FOTO HP / LAPTOP:
1. Bacalah seluruh tulisan tangan siswa lintas seluruh halaman secara berurutan dari halaman 1 hingga halaman terakhir dengan akurasi maksimal, meskipun:
   - Tulisan tangan siswa kurang jelas, tidak rapi, tergesa-gesa, huruf sambung, atau sebagian goresan pena/pensil tipis/pudar.
   - Foto diambil dalam pencahayaan minim, agak miring, atau berbayang.
   - Hubungkan makna kalimat dan kata-kata di sekitar untuk merekonstruksi kata yang hurufnya sulit dibaca secara kontekstual.
2. Untuk rumus Matematika, Fisika, Kimia (simbol kalkulus, eksponen, indeks bawah, reaksi molekul): lakukan pembacaan teliti dan bedakan angka yang mirip (1/l, 0/O, 2/Z, 5/S, 6/b, +/t).
3. Untuk Pendidikan Agama Islam (PAI) & Tulisan Aksara Arab (Huruf Hijaiyah, Harakat/Tanda Baca, Ayat Al-Qur'an, Hadits, Lafaz Kaligrafi): baca dari kanan ke kiri secara komprehensif.
4. KOREKSI GAMBAR / DIAGRAM / LUKISAN SISWA TERHADAP KUNCI GAMBAR REFERENSI GURU:
   - Jika terdapat soal gambar/diagram atau Kunci Gambar Referensi Guru (kunciGambarUrl), bandingkan kelengkapan komponen, ketepatan struktur, dan labelnya.

Acuan Rubrik, Kunci Jawaban, Skor Maksimal & Catatan Khusus Guru:
${JSON.stringify(rubrikOrKeys, null, 2)}

${studentTextAnswers ? `Jawaban teks alternatif/tambahan:\n${JSON.stringify(studentTextAnswers, null, 2)}` : ''}

Instruksi Penilaian & Output JSON Terstruktur:
1. Evaluasi kualitas keterbacaan tulisan tangan keseluruhan ke field "kualitasTulisan": "JELAS" | "CUKUP" | "SULIT_DIBACA".
2. Untuk SETIAP butir soal di rubrik, kembalikan pada "detailNomor":
   - "nomor": nomor soal sesuai rubrik.
   - "transkripsiSiswa": transkripsi tulisan tangan siswa persis APA ADANYA (VERBATIM) kata demi kata! DILARANG memperbaiki tata bahasa atau mengarang jawaban. Jika tidak dijawab isi "(Tidak dijawab / kosong)".
   - "skorMaksimal": skor maksimum soal tersebut sesuai rubrik (skorMaks).
   - "skorDiperoleh": skor yang diperoleh siswa (0 s.d skorMaksimal). Berikan skor parsial yang adil jika soal Essay Terbuka dan siswa menjawab dengan kata kunci/makna yang benar.
   - "persentaseKetepatan": persentase ketepatan jawaban siswa (0 - 100).
   - "alasanPenilaian": alasan akademis singkat & konstruktif mengapa skor tersebut diberikan.
   - "confidenceBaca": tingkat keyakinan AI dalam membaca tulisan tangan siswa (0 - 100).
   - "needsReview": true jika tulisan sangat buram/sulit dibaca (confidenceBaca < 80) atau ada coretan yang meragukan, false jika terbaca yakin.
3. Hitung "totalSkor" = jumlah seluruh "skorDiperoleh" dan "nilaiMurni" (Skala 0 - 100 dari totalSkor / totalSkorMaksimal * 100).
4. Berikan "umpanBalikUmum": ringkasan masukan pembelajaran yang membangun bagi siswa (maks 2-3 kalimat).
5. DETEKSI PENGGUNAAN AI GENERATOR (ChatGPT / Gemini / LLM):
   - "aiDetected" (boolean): true jika probabilitas kemiripan LLM >= 60%.
   - "aiProbability" (integer 0-100)
   - "aiExplanation" (string): alasan akademis singkat.
6. ATURAN MUTLAK "CAPAIAN KOMPETENSI" (CK) BERDASARKAN RENTANG KKTP:
   - DILARANG menyertakan nama siswa!
   - Wajib awali sesuai rentang nilai akhir:
     * 81 - 100: "Peserta didik sangat mampu ..."
     * 71 - 80 : "Peserta didik mampu ..."
     * 61 - 70 : "Peserta didik cukup mampu ..."
     * 0 - 60  : "Peserta didik kurang mampu ..."

Kembalikan seluruh hasil dalam JSON valid sesuai schema.`;

    parts.push({ text: prompt });

    const { text, usedModel, apiProtocol } = await callGeminiEdge({
      apiKey,
      preferredModel: targetModel,
      systemInstruction:
        'Anda adalah korektor AI Vision presisi tinggi untuk lembar jawaban esai multi-halaman. Baca setiap halaman berurutan, transkripsikan tulisan tangan siswa apa adanya secara verbatim, dan pastikan setiap nomor di detailNomor sesuai persis dengan rubrik.',
      parts,
      thinkingLevel: isSuperTeliti ? 'MEDIUM' : 'LOW',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          kualitasTulisan: { type: 'STRING' },
          totalSkor: { type: 'INTEGER' },
          umpanBalikUmum: { type: 'STRING' },
          nilaiMurni: { type: 'INTEGER' },
          nilaiAkhir: { type: 'INTEGER' },
          aiDetected: { type: 'BOOLEAN' },
          aiProbability: { type: 'INTEGER' },
          aiExplanation: { type: 'STRING' },
          tuntas: { type: 'BOOLEAN' },
          capaianKompetensi: { type: 'STRING' },
          detailNomor: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                nomor: { type: 'INTEGER' },
                transkripsiSiswa: { type: 'STRING' },
                skorMaksimal: { type: 'INTEGER' },
                skorDiperoleh: { type: 'INTEGER' },
                persentaseKetepatan: { type: 'INTEGER' },
                alasanPenilaian: { type: 'STRING' },
                confidenceBaca: { type: 'INTEGER' },
                needsReview: { type: 'BOOLEAN' },
              },
              required: [
                'nomor',
                'transkripsiSiswa',
                'skorMaksimal',
                'skorDiperoleh',
                'persentaseKetepatan',
                'alasanPenilaian',
                'confidenceBaca',
                'needsReview',
              ],
            },
          },
        },
        required: ['kualitasTulisan', 'detailNomor', 'totalSkor', 'umpanBalikUmum', 'nilaiAkhir', 'capaianKompetensi'],
      },
    });

    const parsed = safeParseJson<any>(text, {});
    const rawDetails: any[] = Array.isArray(parsed.detailNomor)
      ? parsed.detailNomor
      : Array.isArray(parsed.itemScores)
      ? parsed.itemScores
      : [];

    const normalizedDetails = rawDetails.map((d: any, idx: number) => {
      const nomor = Number(d.nomor) || idx + 1;
      const rubrikMatch = Array.isArray(rubrikOrKeys)
        ? rubrikOrKeys.find((r: any) => Number(r.nomor) === nomor)
        : undefined;
      const skorMaksimal = Math.max(1, Number(d.skorMaksimal ?? rubrikMatch?.skorMaks ?? 10));
      const skorDiperoleh = Math.max(0, Math.min(skorMaksimal, Math.round(Number(d.skorDiperoleh ?? d.skor ?? 0))));
      const confidenceBaca = Math.max(0, Math.min(100, Math.round(Number(d.confidenceBaca ?? 88))));
      const persentaseKetepatan = Math.max(
        0,
        Math.min(100, Math.round(Number(d.persentaseKetepatan ?? (skorMaksimal > 0 ? (skorDiperoleh / skorMaksimal) * 100 : 0))))
      );
      const transkripsiSiswa = String(d.transkripsiSiswa ?? d.jawabanSiswa ?? '(Tidak dijawab / kosong)').trim();
      const alasanPenilaian = String(d.alasanPenilaian ?? d.feedback ?? '').trim();
      const needsReview = Boolean(d.needsReview) || confidenceBaca < 80;

      return {
        nomor,
        transkripsiSiswa,
        skorMaksimal,
        skorDiperoleh,
        persentaseKetepatan,
        alasanPenilaian,
        confidenceBaca,
        needsReview,
      };
    });

    const totalSkor = normalizedDetails.reduce((acc, it) => acc + it.skorDiperoleh, 0);
    const totalMaxRubrik = Array.isArray(rubrikOrKeys) && rubrikOrKeys.length > 0
      ? rubrikOrKeys.reduce((acc: number, r: any) => acc + (Number(r.skorMaks) || 0), 0)
      : normalizedDetails.reduce((acc, it) => acc + it.skorMaksimal, 0);

    const computedRawFromItems =
      totalMaxRubrik > 0
        ? Math.min(100, Math.round((totalSkor / totalMaxRubrik) * 100))
        : null;

    const rawScore = computedRawFromItems ?? Number(parsed.nilaiMurni ?? parsed.nilaiAkhir ?? 0);
    const isAiDetected = Boolean(parsed.aiDetected);
    const aiProb = Number(parsed.aiProbability || 0);
    const appliedPenaltyPercent = enableAiDetection && isAiDetected ? Number(aiPenaltyPercent) : 0;
    const penaltyDeduction = Math.round((rawScore * appliedPenaltyPercent) / 100);
    const finalNilai = Math.max(0, rawScore - penaltyDeduction);

    const rawQual = String(parsed.kualitasTulisan || 'BAIK').toUpperCase();
    const kualitasTulisan: 'JELAS' | 'CUKUP' | 'SULIT_DIBACA' =
      rawQual === 'SULIT_DIBACA' ? 'SULIT_DIBACA' : rawQual === 'CUKUP' ? 'CUKUP' : 'JELAS';

    const itemScores = normalizedDetails.map((d) => ({
      nomor: d.nomor,
      jawabanSiswa: d.transkripsiSiswa,
      skor: d.skorDiperoleh,
      feedback: d.alasanPenilaian,
      skorMaksimal: d.skorMaksimal,
      persentaseKetepatan: d.persentaseKetepatan,
      confidenceBaca: d.confidenceBaca,
      needsReview: d.needsReview,
    }));

    parsed.usedModel = usedModel;
    parsed.apiProtocol = apiProtocol;
    parsed.precisionMode = precisionMode;
    parsed.kualitasTulisan = kualitasTulisan;
    parsed.totalSkor = totalSkor;
    parsed.umpanBalikUmum = String(parsed.umpanBalikUmum || '').trim();
    parsed.detailNomor = normalizedDetails;
    parsed.itemScores = itemScores;
    parsed.nilaiMurni = rawScore;
    parsed.aiDetected = isAiDetected;
    parsed.aiProbability = aiProb;
    parsed.aiPenaltyPercent = appliedPenaltyPercent;
    parsed.aiPenaltyDeduction = penaltyDeduction;
    parsed.nilaiAkhir = finalNilai;
    parsed.tuntas = finalNilai >= Number(kktp);
    parsed.capaianKompetensi = formatServerHarmonizedCK(
      parsed.capaianKompetensi,
      finalNilai,
      studentName,
      currentSubject
    );

    return jsonResponse({ success: true, usedModel, apiProtocol, result: parsed });
  }

  // ASAS Multiple Choice grading
  const prompt = `Anda adalah Sistem Pengoreksi LJK/Lembar Jawaban Pilihan Ganda ASAS SMAN 3 Tumijajar.
Tugas Anda membaca dan mengoreksi lembar jawaban pilihan ganda siswa "${studentName}".

PRINSIP UTAMA: DATA PILIHAN JAWABAN SISWA APA ADANYA (VERBATIM):
1. Untuk setiap nomor butir soal, baca dan catat pilihan huruf yang benar-benar dipilih/disilang/dihitamkan/ditulis oleh siswa di lembar jawaban foto ke field "jawabanSiswa" persis APA ADANYA (A, B, C, D, atau E).
2. DILARANG KERAS:
   - Mencocok-cocokkan atau memanipulasi pilihan siswa agar sesuai dengan kunci jawaban! Jika siswa memilih pilihan yang salah atau keliru, catatlah pilihan salah tersebut persis apa adanya.
   - Menebak-nebak jika siswa tidak mengisi suatu nomor soal. Jika suatu nomor dikosongkan atau tidak dijawab oleh siswa, catatlah '-' apa adanya.
   - Mengubah pilihan siswa yang ambigu. Jika siswa menyilang dua huruf sekaligus tanpa penghapus jelas, catat apa adanya (misal: 'A, B').

Bandingkan pilihan siswa yang apa adanya tersebut dengan Kunci Jawaban Resmi:
${JSON.stringify(rubrikOrKeys, null, 2)}

${studentTextAnswers ? `Pilihan siswa yang terinput:\n${JSON.stringify(studentTextAnswers, null, 2)}` : ''}

Hitung:
- Jumlah Benar
- Jumlah Salah
- Nilai Akhir (Skala 0 - 100)
- Tuntas (>= ${kktp})
- Capaian Kompetensi singkat untuk raport:
  * ATURAN MUTLAK: DILARANG menyebut nama siswa!
  * WAJIB gunakan rumus awalan baku sesuai rentang nilai siswa:
    - Nilai 81 - 100 : Wajib diawali persis dengan "Peserta didik sangat mampu [uraian materi...]"
    - Nilai 71 - 80  : Wajib diawali persis dengan "Peserta didik mampu [uraian materi mandiri...]"
    - Nilai 61 - 70  : Wajib diawali persis dengan "Peserta didik cukup mampu [uraian materi, butuh penguatan...]"
    - Nilai 0 - 60   : Wajib diawali persis dengan "Peserta didik kurang mampu [uraian konsep, butuh bimbingan/remedial...]"
  * Rumuskan dengan kaidah Taksonomi Bloom dan prinsip Pembelajaran Mendalam (Deep Learning).

Kembalikan dalam JSON.`;

  parts.push({ text: prompt });

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: targetModel,
    systemInstruction: 'Baca pilihan jawaban siswa secara verbatim tanpa mengubah atau mencocokkan ke kunci secara paksa.',
    parts,
    thinkingLevel: isSuperTeliti ? 'MEDIUM' : 'LOW',
    responseSchema: {
      type: 'OBJECT',
      properties: {
        jumlahBenar: { type: 'INTEGER' },
        jumlahSalah: { type: 'INTEGER' },
        nilaiAkhir: { type: 'INTEGER' },
        tuntas: { type: 'BOOLEAN' },
        capaianKompetensi: { type: 'STRING' },
        studentAnswers: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nomor: { type: 'INTEGER' },
              jawabanSiswa: { type: 'STRING' },
              kunci: { type: 'STRING' },
              benar: { type: 'BOOLEAN' },
            },
            required: ['nomor', 'jawabanSiswa', 'benar'],
          },
        },
      },
      required: ['jumlahBenar', 'jumlahSalah', 'nilaiAkhir', 'tuntas', 'capaianKompetensi'],
    },
  });

  const parsed = safeParseJson<any>(text, {});
  const totalItems = Array.isArray(rubrikOrKeys) && rubrikOrKeys.length > 0
    ? rubrikOrKeys.length
    : Array.isArray(parsed.studentAnswers)
    ? parsed.studentAnswers.length
    : 40;
  const verifiedBenar = Array.isArray(parsed.studentAnswers) && parsed.studentAnswers.length > 0
    ? parsed.studentAnswers.filter((a: any) => Boolean(a.benar)).length
    : Number(parsed.jumlahBenar || 0);
  const poinPerSoal = 2;
  const skorMentah = Number((verifiedBenar * poinPerSoal).toFixed(2));
  const skorMaksimal = Number((totalItems * poinPerSoal).toFixed(2));
  const scorePg = skorMaksimal > 0 ? Number(((skorMentah / skorMaksimal) * 100).toFixed(2)) : Number(parsed.nilaiAkhir || 0);

  parsed.jumlahBenar = verifiedBenar;
  parsed.poinPerSoal = poinPerSoal;
  parsed.skorMentah = skorMentah;
  parsed.skorMaksimal = skorMaksimal;
  parsed.nilaiMurni = scorePg;
  parsed.nilaiAkhir = scorePg;
  parsed.tuntas = scorePg >= Number(kktp);
  parsed.capaianKompetensi = formatServerHarmonizedCK(
    parsed.capaianKompetensi,
    scorePg,
    studentName,
    currentSubject
  );

  return jsonResponse({ success: true, usedModel, apiProtocol, result: parsed });
}

// =====================================================================
// ZERO-SHIFT PROTOCOL OMR AUDIT BUILDERS (SHARED BY ASAS LJK ENDPOINTS)
// =====================================================================
function buildZeroShiftSystemInstruction(params: {
  activeCount: number;
  opsiMode: 'A-D' | 'A-E';
  validChoices: string[];
  includeFullIdentity?: boolean;
  daftarMapel?: string[];
  daftarProdi?: string[];
  daftarKode?: string[];
  fallbackSubjectName?: string;
}): string {
  const {
    activeCount,
    opsiMode,
    validChoices,
    includeFullIdentity = false,
    daftarMapel = [],
    daftarProdi = [],
    daftarKode = [],
    fallbackSubjectName = '',
  } = params;

  const colRanges = [
    'Kolom 1: nomor 1–10',
    'Kolom 2: nomor 11–20',
    'Kolom 3: nomor 21–30',
    ...(activeCount >= 40 ? ['Kolom 4: nomor 31–40'] : []),
    ...(activeCount >= 50 ? ['Kolom 5: nomor 41–50'] : []),
  ].join(', ');

  const identitySection = includeFullIdentity
    ? `
EKSTRAKSI IDENTITAS & METADATA LJK:
- identitas.nama / nama_peserta: Gabungkan huruf tulisan tangan di kotak NAMA PESERTA dengan bulatan A–Z di bawahnya menjadi huruf kapital wajar (contoh: "AJI MUFANDI").
- identitas.kelas: Baca kelas siswa bila tertulis pada lembar (atau "" jika tidak tercantum).
- identitas.nomor_peserta / nomor_peserta: Baca digit/tanda hubung dari kotak & bulatan 0–9 NOMOR PESERTA.
- tgl_lahir: Baca 6 digit DD-MM-YY (atau "" jika kosong).
- mata_pelajaran: Cocokkan bulatan aktif dengan daftar: ${JSON.stringify(daftarMapel)}${fallbackSubjectName ? ` (default bila kosong: "${fallbackSubjectName}")` : ''}.
- prog_studi: Cocokkan dengan ${JSON.stringify(daftarProdi)} (atau "").
- kode_soal: Cocokkan dengan ${JSON.stringify(daftarKode)} (atau "").`
    : '';

  return `PERAN & MISI UTAMA
Anda adalah Mesin Audit OMR (Optical Mark Recognition) dan Computer Vision berpresisi tinggi untuk sistem penilaian ASAS di SiMantri. Tugas tunggal Anda adalah membaca Lembar Jawaban Komputer (LJK) yang diunggah atau dipindai (kamera HP, aplikasi scan B&W/Magic Color, maupun scanner printer/PDF) dengan tingkat akurasi dan konsistensi maksimal, tanpa menebak-nebak (zero-hallucination).

PRINSIP MUTLAK ANTI-PERGESERAN (ZERO-SHIFT PROTOCOL)
Kesalahan membaca 1:A menjadi 1:B atau melompati baris adalah kegagalan fatal. Anda WAJIB mengikuti alur inspeksi spasial 4 tahap secara berurutan sebelum menghasilkan output:

TAHAP 1: KALIBRASI GEOMETRI & ORIENTASI
1. Identifikasi orientasi lembar jawaban (potret/lanskap/miring/terputar) dan lakukan koreksi perspektif secara mental menggunakan 4 bulatan hitam besar fiducial di sudut luar kertas serta kop LJK agar garis baris horizontal dan kolom vertikal sejajar lurus.
2. Temukan batas blok tabel "JAWABAN". Deteksi pembagian kolom besar LJK (${colRanges}) dan baca berurutan dari nomor terkecil hingga terbesar (1 sampai ${activeCount}).
3. Abaikan sepenuhnya elemen di luar kotak jawaban (kop soal, bayangan meja, jari, lipatan tepi kertas, 2 lubang perforasi bawah, atau coretan di margin/angka nomor soal).

TAHAP 2: PENGUNCIAN SUMBU X (OPSI) & SUMBU Y (NOMOR SOAL)
1. Kunci posisi horizontal (Sumbu X) setiap huruf pilihan (${validChoices.join(', ')}) berdasarkan header kolom dan posisi huruf di dalam lingkaran/kotak pada blok tersebut (${validChoices.map((c, idx) => `posisi ${idx + 1}=${c}`).join(', ')}).
2. Pastikan setiap nomor soal (Sumbu Y) dibaca lurus mengikuti kemiringan garis baris pada kertas, bukan garis lurus layar, untuk mengantisipasi foto miring atau kertas melengkung.
3. JANGAN PERNAH mengasumsikan urutan posisi tanpa memverifikasi ulang label huruf (${validChoices.join('/')}) di baris tersebut atau di header kolomnya.

TAHAP 3: INSPEKSI SEL PER SEL & KOMPENSASI CAHAYA
Untuk setiap nomor soal (1 s.d. ${activeCount}), evaluasi seluruh opsi (${validChoices.join(' sampai ')}) secara komparatif di baris yang sama:
1. Kompensasi Bayangan & Pencahayaan: Bandingkan tingkat kegelapan/densitas tinta setiap opsi terhadap opsi kosong di BARIS YANG SAMA (bukan terhadap keseluruhan halaman). Ini mencegah area yang terkena bayangan terbaca sebagai jawaban.
2. Jenis Tanda Sah: Kenali arsiran penuh (pensil 2B/pulpen), tanda silang (X), tanda centang (✓), atau lingkaran penuh pada huruf opsi.
3. Penanganan Koreksi/Ralat Siswa:
   - Jika satu opsi memiliki tanda coretan ralat/tip-ex/hapusan samar, dan opsi lain dihitamkan/disilang jauh lebih pekat dan tegas, pilih opsi yang paling tegas sebagai jawaban akhir, lalu set confidence: "MEDIUM" dan tulis alasan singkat di catatan.
   - Jika terdapat 2 atau lebih opsi yang sama-sama pekat tanpa indikasi koreksi yang jelas, tandai pilihan sebagai "GANDA" dengan confidence: "LOW" dan tulis alasan di catatan.
4. Kebijakan Tidak Menebak (Anti-Hallucination):
   - Jika tidak ada tanda goresan nyata pada semua opsi, isi pilihan "KOSONG" dengan confidence: "HIGH" (jika bersih jelas) atau "MEDIUM" (jika agak redup).
   - Jika gambar pada baris tersebut terlalu buram, terpotong, silau (glare), atau terlalu ambigu, JANGAN MENEBAK. Isi pilihan "RAGU" dan set confidence: "LOW" serta tulis alasan di catatan.

TAHAP 4: AUDIT VERIFIKASI MANDIRI (SELF-CHECK)
Sebelum mencetak output JSON:
1. Periksa ulang kesesuaian indeks nomor soal: pastikan tidak ada nomor yang terloncat, terduplikasi, atau tertukar antar blok kolom (wajib tepat berurutan 1..${activeCount}).
2. Lakukan verifikasi silang ulang untuk 100% nomor soal: "Apakah bulatan/tanda yang terisi pada Nomor X benar-benar berada tepat di kolom huruf yang saya tulis, bukan bergeser 1 kolom ke kiri atau ke kanan?"
3. Pastikan format output 100% mematuhi skema JSON yang ditetapkan tanpa teks tambahan di luar JSON.${identitySection}`;
}

function buildZeroShiftDynamicPrompt(params: {
  activeCount: number;
  opsiMode: 'A-D' | 'A-E';
  validChoices: string[];
  rangeStart?: number;
  rangeEnd?: number;
  subjectName?: string;
  studentName?: string;
  extraContext?: string;
}): string {
  const start = params.rangeStart ?? 1;
  const end = params.rangeEnd ?? params.activeCount;
  return `PARAMETER KONFIGURASI UJIAN AKTIF (SiMantri):
- Rentang nomor soal yang wajib dibaca: Nomor ${start} sampai ${end} (total aktif: ${params.activeCount} soal).
- Pilihan jawaban yang berlaku: ${params.opsiMode} (${params.validChoices.join(', ')}).${params.subjectName ? `\n- Mata Pelajaran: ${params.subjectName}.` : ''}${params.studentName ? `\n- Referensi Nama Siswa: ${params.studentName}.` : ''}${params.extraContext ? `\n- Mode Pemindaian: ${params.extraContext}` : ''}

INSTRUKSI TEGAS:
Jalankan Zero-Shift Protocol Tahap 1 hingga Tahap 4, lalu baca secara berurutan mulai dari nomor ${start} hingga nomor ${end} tanpa melewati atau menggeser kolom jawaban satu pun. Kembalikan 100% JSON valid sesuai skema (kualitas_gambar, peringatan_global, identitas, jawaban). Untuk item dengan confidence "HIGH" yang jelas bersih, isi catatan: "". Untuk item "MEDIUM", "LOW", "GANDA", atau "RAGU", wajib isi alasan singkat di catatan.`;
}

// =====================================================================
// ROUTE 2: /api/gemini/scan-ljk-asas-full
// =====================================================================
function normalizeFullLjkVisionPayload(
  rawParsed: any,
  activeCount: number,
  validChoices: string[],
  fallbackSubjectName: string
) {
  const parsed = rawParsed && typeof rawParsed === 'object' ? rawParsed : {};
  const itemByNum = new Map<number, any>();

  const colSpecs: Array<{ keys: string[]; start: number; end: number }> = [
    { keys: ['kolom1_1_10', 'kolom1', 'col1'], start: 1, end: 10 },
    { keys: ['kolom2_11_20', 'kolom2', 'col2'], start: 11, end: 20 },
    { keys: ['kolom3_21_30', 'kolom3', 'col3'], start: 21, end: 30 },
    { keys: ['kolom4_31_40', 'kolom4', 'col4'], start: 31, end: 40 },
    { keys: ['kolom5_41_50', 'kolom5', 'col5'], start: 41, end: 50 },
  ];

  const flatCandidates = Array.isArray(parsed.jawaban)
    ? parsed.jawaban
    : Array.isArray(parsed.hasilJawaban)
    ? parsed.hasilJawaban
    : parsed.jawaban && typeof parsed.jawaban === 'object'
    ? Object.entries(parsed.jawaban).map(([k, v]) => ({ nomor: Number(k), pilihan: v }))
    : [];

  for (const it of flatCandidates) {
    if (!it || typeof it !== 'object') continue;
    const n = Number(it.nomor ?? it.n ?? it.no);
    if (Number.isInteger(n) && n >= 1 && n <= activeCount && !itemByNum.has(n)) {
      itemByNum.set(n, it);
    }
  }

  for (const col of colSpecs) {
    if (col.start > activeCount) continue;
    let arr: any[] | null = null;
    for (const k of col.keys) {
      if (Array.isArray(parsed[k]) && parsed[k].length > 0) {
        arr = parsed[k];
        break;
      }
    }
    if (!arr) continue;
    arr.forEach((it: any, rowIdx: number) => {
      if (!it || typeof it !== 'object') return;
      const rawNum = Number(it.nomor ?? it.n ?? it.no);
      const posNum = col.start + rowIdx;
      const n =
        Number.isInteger(rawNum) && rawNum >= col.start && rawNum <= Math.min(col.end, activeCount)
          ? rawNum
          : posNum <= Math.min(col.end, activeCount)
          ? posNum
          : NaN;
      if (Number.isInteger(n) && n >= 1 && n <= activeCount && !itemByNum.has(n)) {
        itemByNum.set(n, it);
      }
    });
  }

  const normalizedAnswers = [];
  for (let q = 1; q <= activeCount; q++) {
    const raw = itemByNum.get(q) || {};
    const rawChoice = String(raw.pilihan ?? raw.p ?? raw.jawaban ?? '').trim().toUpperCase();
    const rawStatus = String(raw.s ?? raw.status ?? '').trim().toUpperCase();

    const confLabelRaw = typeof raw.confidence === 'string' ? raw.confidence.trim().toUpperCase() : '';
    let rawConf = Number(raw.c ?? raw.confidence_score ?? raw.confidence);
    let confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW';

    if (confLabelRaw === 'HIGH' || confLabelRaw === 'MEDIUM' || confLabelRaw === 'LOW') {
      confidenceLabel = confLabelRaw;
      rawConf = confLabelRaw === 'HIGH' ? 0.95 : confLabelRaw === 'MEDIUM' ? 0.72 : 0.45;
    } else if (Number.isFinite(rawConf)) {
      if (rawConf > 1) rawConf = rawConf / 100;
      rawConf = Math.max(0, Math.min(1, Number(rawConf.toFixed(2))));
      confidenceLabel = rawConf >= 0.82 ? 'HIGH' : rawConf >= 0.65 ? 'MEDIUM' : 'LOW';
    } else {
      confidenceLabel = itemByNum.has(q) ? 'HIGH' : 'LOW';
      rawConf = itemByNum.has(q) ? 0.92 : 0.45;
    }

    let pilihan: 'A' | 'B' | 'C' | 'D' | 'E' | null | 'DOUBLE' | 'RAGU' = null;
    let status: 'FILLED' | 'EMPTY' | 'ERASED_SMUDGE' | 'DOUBLE' | 'RAGU' = 'EMPTY';

    const isRagu =
      rawChoice === 'RAGU' ||
      rawChoice === '?' ||
      rawChoice === 'UNCERTAIN' ||
      rawStatus === 'RAGU';

    const isDouble =
      rawStatus === 'G' ||
      rawStatus === 'DOUBLE' ||
      rawStatus === 'GANDA' ||
      rawChoice === 'G' ||
      rawChoice === 'DOUBLE' ||
      rawChoice === 'GANDA' ||
      /^[A-E]\s*[,/&+]\s*[A-E]/.test(rawChoice);

    const isErased =
      rawStatus === 'E' ||
      rawStatus === 'ERASED_SMUDGE' ||
      confidenceLabel === 'MEDIUM';

    if (isRagu) {
      pilihan = 'RAGU';
      status = 'RAGU';
      confidenceLabel = 'LOW';
      rawConf = Math.min(rawConf, 0.48);
    } else if (isDouble) {
      pilihan = 'DOUBLE';
      status = 'DOUBLE';
      confidenceLabel = 'LOW';
      rawConf = Math.min(rawConf, 0.55);
    } else if (validChoices.includes(rawChoice)) {
      pilihan = rawChoice as 'A' | 'B' | 'C' | 'D' | 'E';
      status = isErased ? 'ERASED_SMUDGE' : 'FILLED';
    } else if (
      rawChoice.length > 1 &&
      validChoices.includes(rawChoice[0]) &&
      !rawChoice.includes('EMPTY') &&
      !rawChoice.includes('KOSONG')
    ) {
      pilihan = rawChoice[0] as 'A' | 'B' | 'C' | 'D' | 'E';
      status = isErased ? 'ERASED_SMUDGE' : 'FILLED';
    } else if (rawStatus === 'E' || rawStatus === 'ERASED_SMUDGE') {
      pilihan = null;
      status = 'ERASED_SMUDGE';
      confidenceLabel = 'MEDIUM';
      rawConf = Math.min(rawConf, 0.68);
    } else {
      pilihan = null;
      status = 'EMPTY';
    }

    const catatan = String(raw.catatan || '').trim();
    normalizedAnswers.push({
      nomor: q,
      pilihan,
      status,
      confidence: confidenceLabel,
      confidence_score:
        pilihan === null && status === 'EMPTY' && confidenceLabel === 'HIGH'
          ? Math.max(0.85, rawConf)
          : rawConf,
      catatan,
    });
  }

  const qualityRaw = String(parsed.kualitas_gambar || 'BAIK').trim().toUpperCase();
  const kualitas_gambar: 'BAIK' | 'CUKUP' | 'BURUK' | 'KURANG' =
    qualityRaw === 'BURUK' || qualityRaw === 'BAD' || qualityRaw === 'POOR'
      ? 'BURUK'
      : qualityRaw === 'KURANG'
      ? 'KURANG'
      : qualityRaw === 'CUKUP'
      ? 'CUKUP'
      : 'BAIK';

  const rawIdentitas = parsed.identitas && typeof parsed.identitas === 'object' ? parsed.identitas : {};
  const namaPeserta = String(rawIdentitas.nama || parsed.nama_peserta || '').trim().toUpperCase();
  const nomorPeserta = String(rawIdentitas.nomor_peserta || parsed.nomor_peserta || '').trim();
  const kelas = String(rawIdentitas.kelas || parsed.kelas || '').trim();
  const peringatanGlobal = String(parsed.peringatan_global || parsed.catatan_umum || '').trim();

  return {
    parsedItemCount: itemByNum.size,
    data: {
      nama_peserta: namaPeserta,
      nomor_peserta: nomorPeserta,
      kelas,
      tgl_lahir: String(parsed.tgl_lahir || '').trim(),
      mata_pelajaran: String(parsed.mata_pelajaran || fallbackSubjectName || '').trim(),
      prog_studi: String(parsed.prog_studi || '').trim().toUpperCase(),
      kode_soal: String(parsed.kode_soal || '').trim().toUpperCase(),
      identitas: {
        nama: namaPeserta,
        kelas,
        nomor_peserta: nomorPeserta,
      },
      jawaban: normalizedAnswers,
      kualitas_gambar,
      peringatan_global: peringatanGlobal,
      catatan_umum: peringatanGlobal,
    },
  };
}

async function handleScanLjkAsasFull(body: any, apiKey: string): Promise<Response> {
  const {
    imageBase64,
    originalImageBase64,
    templateConfig,
    fallbackSubjectName = '',
    fastMode = false,
    preferredModel: requestedModel,
  } = body || {};

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return jsonResponse({ success: false, message: 'Foto LJK ASAS belum tersedia atau format gambar tidak valid.' }, 400);
  }

  const { mimeType: optMime, data: optBase64 } = extractMimeAndBase64(imageBase64, 'image/jpeg');
  if (!optBase64 || optBase64.length <= 1000) {
    return jsonResponse({ success: false, message: 'Ukuran foto LJK terlalu kecil atau kosong. Silakan potret ulang dengan jelas.' }, 400);
  }

  const rawSoalCount = Number(templateConfig?.jumlahSoal);
  const activeCount = rawSoalCount === 30 || rawSoalCount === 40 || rawSoalCount === 50 ? rawSoalCount : 50;
  const opsiMode: 'A-D' | 'A-E' = templateConfig?.opsiJawaban === 'A-D' ? 'A-D' : 'A-E';
  const validChoices = opsiMode === 'A-D' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];

  const daftarMapel: string[] =
    Array.isArray(templateConfig?.mataPelajaran) && templateConfig.mataPelajaran.length > 0
      ? templateConfig.mataPelajaran.map((m: any) => String(m).trim()).filter(Boolean)
      : [
          'P. Agama Islam',
          'P. Agama Kristen',
          'PPKn',
          'Bahasa Indonesia',
          'Bahasa Inggris',
          'Matematika',
          'Penjas Orkes',
          'Sejarah Indonesia',
          'Geografi Peminatan',
          'Fisika Peminatan',
          'Ekonomi Peminatan',
          'Biologi Peminatan',
          'Pend. Anti Korupsi',
          'Bahasa Daerah Lampung',
          'Prakarya dan KWU',
          'Koding dan KI',
          'Seni Rupa',
          'Seni Musik',
        ];

  const daftarProdi: string[] =
    Array.isArray(templateConfig?.progStudiList) && templateConfig.progStudiList.length > 0
      ? templateConfig.progStudiList.map((p: any) => String(p).trim()).filter(Boolean)
      : ['IPA', 'IPS'];

  const daftarKode: string[] =
    Array.isArray(templateConfig?.kodeSoalList) && templateConfig.kodeSoalList.length > 0
      ? templateConfig.kodeSoalList.map((k: any) => String(k).trim()).filter(Boolean)
      : ['A', 'B'];

  const isPdfInput = optMime === 'application/pdf';
  const primaryParts: any[] = [
    {
      text: isPdfInput
        ? '[Dokumen PDF Scan LJK ASAS Resolusi Penuh]'
        : '[Citra LJK ASAS Utama (Pre-Processed / Scan)]',
    },
    { inlineData: { mimeType: optMime, data: optBase64 } },
  ];

  const useFastMode = Boolean(fastMode) || requestedModel === 'gemini-3.5-flash-lite';
  let hasSecondImage = false;
  if (!useFastMode && !isPdfInput && originalImageBase64 && typeof originalImageBase64 === 'string') {
    const { mimeType: origMime, data: origBase64 } = extractMimeAndBase64(originalImageBase64, 'image/jpeg');
    if (origBase64 && origBase64.length > 1000 && origBase64 !== optBase64) {
      hasSecondImage = true;
      primaryParts.push({ text: '[Citra LJK ASAS Asli (Cross-Check Arsiran Tipis / Bekas Hapusan)]' });
      primaryParts.push({ inlineData: { mimeType: origMime, data: origBase64 } });
    }
  }

  const systemInstruction = buildZeroShiftSystemInstruction({
    activeCount,
    opsiMode,
    validChoices,
    includeFullIdentity: true,
    daftarMapel,
    daftarProdi,
    daftarKode,
    fallbackSubjectName,
  });

  const promptText = buildZeroShiftDynamicPrompt({
    activeCount,
    opsiMode,
    validChoices,
    subjectName: fallbackSubjectName || undefined,
    extraContext: 'LJK Full-Page A4 ASAS (Identitas + Metadata + Grid Jawaban Lengkap)',
  });

  const choiceEnum = [...validChoices, 'KOSONG', 'GANDA', 'RAGU'];
  const responseSchema = {
    type: 'OBJECT',
    properties: {
      kualitas_gambar: {
        type: 'STRING',
        format: 'enum',
        enum: ['BAIK', 'CUKUP', 'BURUK'],
      },
      peringatan_global: { type: 'STRING' },
      identitas: {
        type: 'OBJECT',
        properties: {
          nama: { type: 'STRING' },
          kelas: { type: 'STRING' },
          nomor_peserta: { type: 'STRING' },
        },
        required: ['nama', 'kelas', 'nomor_peserta'],
      },
      tgl_lahir: { type: 'STRING' },
      mata_pelajaran: { type: 'STRING' },
      prog_studi: { type: 'STRING' },
      kode_soal: { type: 'STRING' },
      jawaban: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            nomor: { type: 'INTEGER' },
            pilihan: {
              type: 'STRING',
              format: 'enum',
              enum: choiceEnum,
            },
            confidence: {
              type: 'STRING',
              format: 'enum',
              enum: ['HIGH', 'MEDIUM', 'LOW'],
            },
            catatan: { type: 'STRING' },
          },
          required: ['nomor', 'pilihan', 'confidence', 'catatan'],
        },
      },
    },
    required: ['kualitas_gambar', 'peringatan_global', 'identitas', 'jawaban'],
  };

  primaryParts.push({ text: promptText });

  let usedModel = useFastMode ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
  let apiProtocol: 'interactions' | 'generateContent' = 'interactions';
  let normalized = null as ReturnType<typeof normalizeFullLjkVisionPayload> | null;
  let lastErr: Error | null = null;

  try {
    const res1 = await callGeminiEdge({
      apiKey,
      preferredModel: useFastMode ? 'gemini-3.5-flash-lite' : (typeof requestedModel === 'string' && requestedModel ? requestedModel : 'gemini-4-hydrogen'),
      systemInstruction,
      parts: primaryParts,
      responseSchema,
      thinkingLevel: useFastMode ? 'LOW' : 'MEDIUM',
      temperature: 0.0,
      highMediaResolution: true,
    });
    usedModel = res1.usedModel;
    apiProtocol = res1.apiProtocol;
    const parsed1 = safeParseJson<any>(res1.text, {});
    const norm1 = normalizeFullLjkVisionPayload(parsed1, activeCount, validChoices, fallbackSubjectName);
    if (norm1.parsedItemCount > 0) {
      normalized = norm1;
    } else {
      lastErr = new Error('Respons AI Vision tidak berisi grid jawaban LJK yang terbaca.');
    }
  } catch (err: any) {
    lastErr = err instanceof Error ? err : new Error(String(err));
    if (isFatalAuthError(lastErr.message)) throw lastErr;
  }

  // Automatic Edge recovery: bila dual-image/model utama gagal atau JSON kosong, coba ulang 1 citra ke gemini-3.5-flash-lite dengan temperature 0.0
  if (!normalized && (hasSecondImage || !useFastMode)) {
    const singleParts: any[] = hasSecondImage
      ? [primaryParts[0], primaryParts[1], { text: promptText }]
      : primaryParts;

    const res2 = await callGeminiEdge({
      apiKey,
      preferredModel: 'gemini-3.5-flash-lite',
      systemInstruction,
      parts: singleParts,
      responseSchema,
      thinkingLevel: 'LOW',
      temperature: 0.0,
      highMediaResolution: true,
    });
    usedModel = res2.usedModel;
    apiProtocol = res2.apiProtocol;
    const parsed2 = safeParseJson<any>(res2.text, {});
    const norm2 = normalizeFullLjkVisionPayload(parsed2, activeCount, validChoices, fallbackSubjectName);
    if (norm2.parsedItemCount > 0) {
      normalized = norm2;
    } else {
      throw lastErr || new Error('AI Vision belum berhasil mengekstrak grid jawaban LJK. Pastikan seluruh kotak LJK dan 4 bulatan sudut terlihat utuh.');
    }
  }

  if (!normalized) {
    throw lastErr || new Error('AI Vision belum berhasil mengekstrak grid jawaban LJK. Pastikan seluruh kotak LJK dan 4 bulatan sudut terlihat utuh.');
  }

  return jsonResponse({
    success: true,
    usedModel,
    apiProtocol,
    data: normalized.data,
  });
}

// =====================================================================
// ROUTE 3: /api/gemini/scan-asas-ljk
// =====================================================================
function normalize5x10Response(rawText: string, maxQ: number, validChoices: string[] = ['A', 'B', 'C', 'D', 'E']) {
  const parsed = safeParseJson<any>(rawText, {});
  const itemsByNum = new Map<number, any>();

  if (Array.isArray(parsed?.jawaban)) {
    for (const it of parsed.jawaban) {
      const n = Number(it?.nomor ?? it?.n ?? it?.no);
      if (Number.isInteger(n) && n >= 1 && n <= maxQ && !itemsByNum.has(n)) {
        itemsByNum.set(n, it);
      }
    }
  }

  const colKeys = ['kolom1_1_10', 'kolom2_11_20', 'kolom3_21_30', 'kolom4_31_40', 'kolom5_41_50'];
  colKeys.forEach((colKey, colIdx) => {
    const arr = Array.isArray(parsed?.[colKey]) ? parsed[colKey] : [];
    arr.forEach((it: any, rowIdx: number) => {
      const n = Number(it?.nomor ?? it?.n ?? it?.no) || colIdx * 10 + rowIdx + 1;
      if (Number.isInteger(n) && n >= 1 && n <= maxQ && !itemsByNum.has(n)) {
        itemsByNum.set(n, it);
      }
    });
  });

  if (Array.isArray(parsed?.hasilJawaban)) {
    for (const it of parsed.hasilJawaban) {
      const n = Number(it?.nomor);
      if (Number.isInteger(n) && n >= 1 && n <= maxQ && !itemsByNum.has(n)) {
        itemsByNum.set(n, it);
      }
    }
  }

  const hasilJawaban: any[] = [];
  const nomorMeragukan: number[] = [];
  let totalTerdeteksi = 0;

  for (let n = 1; n <= maxQ; n++) {
    const raw = itemsByNum.get(n) || {};
    const ansRaw = String(raw.pilihan ?? raw.jawaban ?? 'KOSONG').trim().toUpperCase();
    let jawaban = 'KOSONG';
    if (ansRaw === 'RAGU' || ansRaw === '?' || ansRaw === 'UNCERTAIN') {
      jawaban = 'RAGU';
    } else if (ansRaw === 'GANDA' || ansRaw === 'G' || ansRaw === 'DOUBLE' || /^[A-E]\s*[,/&+]\s*[A-E]/.test(ansRaw)) {
      jawaban = 'GANDA';
    } else if (validChoices.includes(ansRaw)) {
      jawaban = ansRaw;
      totalTerdeteksi++;
    } else if (ansRaw.length > 1 && validChoices.includes(ansRaw[0]) && !ansRaw.includes('KOSONG')) {
      jawaban = ansRaw[0];
      totalTerdeteksi++;
    }

    const confStr = typeof raw.confidence === 'string' ? raw.confidence.trim().toUpperCase() : '';
    let confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW';
    let conf: number;

    if (confStr === 'HIGH' || confStr === 'MEDIUM' || confStr === 'LOW') {
      confidenceLevel = confStr;
      conf = confStr === 'HIGH' ? 95 : confStr === 'MEDIUM' ? 72 : 45;
    } else if (Number.isFinite(Number(raw.confidence))) {
      conf = Math.max(0, Math.min(100, Math.round(Number(raw.confidence))));
      confidenceLevel = conf >= 82 ? 'HIGH' : conf >= 65 ? 'MEDIUM' : 'LOW';
    } else {
      confidenceLevel = itemHasData(itemsByNum.get(n)) ? 'HIGH' : 'LOW';
      conf = confidenceLevel === 'HIGH' ? 92 : 45;
    }

    if (jawaban === 'RAGU' || jawaban === 'GANDA') {
      confidenceLevel = 'LOW';
      conf = Math.min(conf, 48);
    }

    const catatan = String(raw.catatan || '').trim();
    const needsReview =
      Boolean(raw.needsReview) ||
      confidenceLevel !== 'HIGH' ||
      jawaban === 'GANDA' ||
      jawaban === 'RAGU' ||
      conf < 80;
    if (needsReview) nomorMeragukan.push(n);

    hasilJawaban.push({
      nomor: n,
      jawaban,
      confidence: conf,
      confidenceLevel,
      needsReview,
      jenisTanda: jawaban === 'KOSONG' ? 'TIDAK_ADA' : 'BULATAN_PENUH',
      catatan,
    });
  }

  const qRaw = String(parsed?.kualitas_gambar ?? parsed?.kualitasGambar ?? 'BAIK').trim().toUpperCase();
  const kualitasGambar =
    qRaw === 'BURUK' || qRaw === 'BAD' || qRaw === 'POOR'
      ? 'BURUK'
      : qRaw === 'KURANG'
      ? 'KURANG'
      : qRaw === 'CUKUP'
      ? 'CUKUP'
      : 'BAIK';

  const rawId = parsed?.identitas && typeof parsed.identitas === 'object' ? parsed.identitas : {};
  const peringatan = String(parsed?.peringatan_global ?? parsed?.peringatanUmum ?? '').trim();

  return {
    namaPeserta: String(rawId.nama || '').trim().toUpperCase(),
    nomorPeserta: String(rawId.nomor_peserta || '').trim(),
    tanggalLahir: '',
    programStudi: '',
    kodeSoal: '',
    identitas: {
      nama: String(rawId.nama || '').trim().toUpperCase(),
      kelas: String(rawId.kelas || '').trim(),
      nomor_peserta: String(rawId.nomor_peserta || '').trim(),
    },
    kualitasGambar,
    peringatanUmum: peringatan,
    hasilJawaban,
    nomorMeragukan,
    totalTerdeteksi,
  };
}

function itemHasData(item: any): boolean {
  return Boolean(item && typeof item === 'object' && (item.pilihan || item.jawaban));
}

async function handleScanAsas5x10(body: any, apiKey: string): Promise<Response> {
  const {
    imageBase64,
    originalImageBase64,
    includeOriginal = false,
    stage = 1,
    sliceMode = 'full',
    questionCount = 50,
    opsiJawaban = 'A-E',
    precisionMode = 'fast',
    fastMode = false,
    preferredModel: requestedModel,
    studentName = '',
    subjectName = '',
  } = body || {};

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return jsonResponse({ success: false, message: 'Foto area jawaban LJK belum tersedia atau tidak valid.' }, 400);
  }
  const { mimeType: optMime, data: optBase64 } = extractMimeAndBase64(imageBase64, 'image/jpeg');
  if (!optBase64 || optBase64.length <= 1000) {
    return jsonResponse({ success: false, message: 'Gambar hasil tangkapan kamera LJK kosong atau terlalu kecil.' }, 400);
  }

  const activeStage = Number(stage) === 3 ? 3 : Number(stage) === 2 ? 2 : 1;
  const activeSliceMode: 'full' | 'left_1_30' | 'right_21_50' =
    sliceMode === 'left_1_30' || sliceMode === 'right_21_50' ? sliceMode : 'full';
  const activeCount = Math.max(1, Math.min(50, Math.floor(Number(questionCount) || 50)));
  const opsiMode: 'A-D' | 'A-E' = opsiJawaban === 'A-D' ? 'A-D' : 'A-E';
  const validChoices = opsiMode === 'A-D' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];
  const useFastMode = Boolean(fastMode) || requestedModel === 'gemini-3.5-flash-lite';
  const isSuperTeliti = !useFastMode && (precisionMode === 'super_teliti' || activeStage >= 2);
  const preferredModel = useFastMode
    ? 'gemini-3.5-flash-lite'
    : (typeof requestedModel === 'string' && requestedModel ? requestedModel : 'gemini-4-hydrogen');

  const parts: any[] = [{ inlineData: { mimeType: optMime, data: optBase64 } }];
  if (!useFastMode && (activeStage === 3 || includeOriginal) && originalImageBase64 && typeof originalImageBase64 === 'string') {
    const { mimeType: origMime, data: origBase64 } = extractMimeAndBase64(originalImageBase64, 'image/jpeg');
    if (origBase64 && origBase64.length > 1000 && origBase64 !== optBase64) {
      parts.push({ inlineData: { mimeType: origMime, data: origBase64 } });
    }
  }

  const rangeStart = activeSliceMode === 'right_21_50' ? 21 : 1;
  const rangeEnd = activeSliceMode === 'left_1_30' ? Math.min(30, activeCount) : activeCount;

  const systemInstruction = buildZeroShiftSystemInstruction({
    activeCount,
    opsiMode,
    validChoices,
    includeFullIdentity: activeStage >= 2,
  });

  const extraContext =
    activeSliceMode === 'left_1_30'
      ? `Potongan Kiri Resolusi Penuh (Kolom 1–3: nomor 1..${rangeEnd})`
      : activeSliceMode === 'right_21_50'
      ? `Potongan Kanan Resolusi Penuh (Kolom 3–5: nomor 21..${rangeEnd})`
      : activeStage === 3
      ? 'Super Teliti Dual-Image (Bandingkan citra asli vs normalisasi cahaya)'
      : activeStage === 2
      ? 'Pemulihan Full-Frame LJK (Deteksi blok tabel JAWABAN secara utuh)'
      : 'Grid Jawaban 5x10 Presisi Tinggi';

  parts.push({
    text: buildZeroShiftDynamicPrompt({
      activeCount,
      opsiMode,
      validChoices,
      rangeStart,
      rangeEnd,
      subjectName: subjectName || undefined,
      studentName: studentName || undefined,
      extraContext,
    }),
  });

  const choiceEnum = [...validChoices, 'KOSONG', 'GANDA', 'RAGU'];

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel,
    systemInstruction,
    parts,
    thinkingLevel: isSuperTeliti ? 'MEDIUM' : 'LOW',
    temperature: 0.0,
    highMediaResolution: true,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        kualitas_gambar: {
          type: 'STRING',
          format: 'enum',
          enum: ['BAIK', 'CUKUP', 'BURUK'],
        },
        peringatan_global: { type: 'STRING' },
        identitas: {
          type: 'OBJECT',
          properties: {
            nama: { type: 'STRING' },
            kelas: { type: 'STRING' },
            nomor_peserta: { type: 'STRING' },
          },
          required: ['nama', 'kelas', 'nomor_peserta'],
        },
        jawaban: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nomor: { type: 'INTEGER' },
              pilihan: {
                type: 'STRING',
                format: 'enum',
                enum: choiceEnum,
              },
              confidence: {
                type: 'STRING',
                format: 'enum',
                enum: ['HIGH', 'MEDIUM', 'LOW'],
              },
              catatan: { type: 'STRING' },
            },
            required: ['nomor', 'pilihan', 'confidence', 'catatan'],
          },
        },
      },
      required: ['kualitas_gambar', 'peringatan_global', 'identitas', 'jawaban'],
    },
  });

  return jsonResponse({
    success: true,
    stage: activeStage,
    sliceMode: activeSliceMode,
    usedModel,
    apiProtocol,
    precisionMode: isSuperTeliti ? 'super_teliti' : precisionMode,
    data: normalize5x10Response(text, activeCount, validChoices),
  });
}

// =====================================================================
// ROUTE 4: /api/gemini/scan-ljk (Legacy Full-LJK 40-50 PG)
// =====================================================================
async function handleScanLjkLegacy(body: any, apiKey: string): Promise<Response> {
  const { imageBase64, mimeType = 'image/jpeg', questionCount = 40, opsiJawaban = 'A-E' } = body || {};
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return jsonResponse({ success: false, message: 'Foto LJK belum diunggah atau format gambar tidak valid.' }, 400);
  }
  const activeCount = Math.max(1, Math.min(50, Math.floor(Number(questionCount) || 40)));
  const opsiMode: 'A-D' | 'A-E' = opsiJawaban === 'A-D' ? 'A-D' : 'A-E';
  const validChoices = opsiMode === 'A-D' ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];
  const { mimeType: resolvedMime, data: cleanBase64 } = extractMimeAndBase64(imageBase64, mimeType);

  const jawabanProperties: Record<string, any> = {};
  for (let i = 1; i <= activeCount; i++) {
    jawabanProperties[String(i)] = { type: 'STRING' };
  }

  const systemInstruction = buildZeroShiftSystemInstruction({
    activeCount,
    opsiMode,
    validChoices,
    includeFullIdentity: true,
  });

  const prompt = `${buildZeroShiftDynamicPrompt({
    activeCount,
    opsiMode,
    validChoices,
    extraContext: 'Legacy Full-LJK 40-50 PG',
  })}
Isi juga: nama_terbaca_mentah, nomor_peserta, tanggal_lahir, program_studi ("IPA"|"IPS"|"KOSONG"), kode_soal ("A"|"B"|"KOSONG"), jawaban map nomor "1".."${activeCount}", nomor_meragukan, dan catatan_kualitas_gambar.`;

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    systemInstruction,
    parts: [
      { inlineData: { mimeType: resolvedMime, data: cleanBase64 } },
      { text: prompt },
    ],
    thinkingLevel: 'MEDIUM',
    temperature: 0.0,
    highMediaResolution: true,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        nama_terbaca_mentah: { type: 'STRING' },
        nomor_peserta: { type: 'STRING' },
        tanggal_lahir: { type: 'STRING' },
        program_studi: { type: 'STRING' },
        kode_soal: { type: 'STRING' },
        jawaban: {
          type: 'OBJECT',
          properties: jawabanProperties,
          required: Object.keys(jawabanProperties),
        },
        nomor_meragukan: { type: 'ARRAY', items: { type: 'INTEGER' } },
        catatan_kualitas_gambar: { type: 'STRING' },
      },
      required: ['nama_terbaca_mentah', 'jawaban', 'nomor_meragukan', 'catatan_kualitas_gambar'],
    },
  });

  const parsed = safeParseJson<any>(text, {});
  const normalizedJawaban: Record<string, 'A' | 'B' | 'C' | 'D' | 'E' | 'KOSONG' | 'GANDA'> = {};
  const meragukanSet = new Set<number>(
    Array.isArray(parsed.nomor_meragukan)
      ? parsed.nomor_meragukan.map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= activeCount)
      : []
  );

  const rawAnswersObj = parsed.jawaban && typeof parsed.jawaban === 'object' ? parsed.jawaban : {};
  for (let i = 1; i <= activeCount; i++) {
    const key = String(i);
    const rawVal = String(rawAnswersObj[key] ?? '').trim().toUpperCase();
    if (rawVal === 'GANDA' || rawVal === 'G' || rawVal.includes('GANDA') || /^[A-E]\s*[,/]\s*[A-E]/.test(rawVal)) {
      normalizedJawaban[key] = 'GANDA';
      meragukanSet.add(i);
    } else if (validChoices.includes(rawVal)) {
      normalizedJawaban[key] = rawVal as 'A' | 'B' | 'C' | 'D' | 'E';
    } else if (rawVal.length > 1 && validChoices.includes(rawVal[0]) && !rawVal.includes('KOSONG')) {
      normalizedJawaban[key] = rawVal[0] as 'A' | 'B' | 'C' | 'D' | 'E';
    } else {
      normalizedJawaban[key] = 'KOSONG';
      if (rawVal === 'RAGU' || rawVal === '?') meragukanSet.add(i);
    }
  }

  const normChoice = (val: any, allowed: string[]) => {
    const s = String(val ?? '').trim().toUpperCase();
    return allowed.includes(s) ? s : 'KOSONG';
  };

  return jsonResponse({
    success: true,
    usedModel,
    apiProtocol,
    data: {
      nama_terbaca_mentah: String(parsed.nama_terbaca_mentah || '').trim().toUpperCase(),
      nomor_peserta: String(parsed.nomor_peserta || '').trim(),
      tanggal_lahir: String(parsed.tanggal_lahir || '').trim(),
      program_studi: normChoice(parsed.program_studi, ['IPA', 'IPS', 'KOSONG']),
      kode_soal: normChoice(parsed.kode_soal, ['A', 'B', 'KOSONG']),
      jawaban: normalizedJawaban,
      nomor_meragukan: Array.from(meragukanSet).sort((a, b) => a - b),
      catatan_kualitas_gambar: String(parsed.catatan_kualitas_gambar || 'Pemindaian LJK selesai').trim(),
    },
  });
}

// =====================================================================
// ROUTE 5: /api/gemini/ocr-students
// =====================================================================
async function handleOcrStudents(body: any, apiKey: string): Promise<Response> {
  const { imageBase64, mimeType = 'image/jpeg', targetKelas = 'X.1' } = body || {};
  if (!imageBase64) {
    return jsonResponse({ success: false, message: 'Gambar / dokumen belum dipilih.' }, 400);
  }
  const { mimeType: resolvedMime, data: cleanBase64 } = extractMimeAndBase64(imageBase64, mimeType);
  if (!cleanBase64) {
    return jsonResponse({ success: false, message: 'Data gambar / dokumen tidak valid.' }, 400);
  }

  const prompt = `Anda adalah Pakar OCR AI Vision Ultra-Tinggi Spesialis Dokumen & Absensi Sekolah SMAN 3 Tumijajar.
Tugas Anda mengekstrak seluruh baris data siswa dari foto lembar daftar hadir / absensi / buku induk siswa / cetakan tabel kelas.

PANDUAN PEMBACAAN:
- Ekstrak daftar siswa secara VERBATIM apa adanya tanpa mengarang nama.
- noUrut: nomor urut 1, 2, 3...
- nisn: 10 digit NISN jika tertera, atau string kosong jika tidak ada.
- nama: nama lengkap siswa dalam HURUF KAPITAL.
- jenisKelamin: "L" atau "P".
- kelas: nama kelas (default: "${targetKelas}").

Kembalikan JSON Array valid.`;

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    systemInstruction: 'Ekstrak daftar siswa dari dokumen/foto secara akurat, urut, dan verbatim tanpa mengarang data.',
    parts: [
      { inlineData: { mimeType: resolvedMime, data: cleanBase64 } },
      { text: prompt },
    ],
    responseSchema: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          noUrut: { type: 'INTEGER' },
          nisn: { type: 'STRING' },
          nama: { type: 'STRING' },
          jenisKelamin: { type: 'STRING' },
          kelas: { type: 'STRING' },
        },
        required: ['nama'],
      },
    },
  });

  const parsedRaw = safeParseJson<any[]>(text, []);
  const parsed = Array.isArray(parsedRaw)
    ? parsedRaw
        .filter((row) => row && String(row.nama || '').trim().length > 0)
        .map((row, idx) => ({
          noUrut: Number(row.noUrut) || idx + 1,
          nisn: String(row.nisn || '').trim(),
          nama: String(row.nama || '').trim().toUpperCase(),
          jenisKelamin: String(row.jenisKelamin || 'L').trim().toUpperCase().startsWith('P') ? 'P' : 'L',
          kelas: String(row.kelas || targetKelas).trim(),
        }))
    : [];

  return jsonResponse({ success: true, usedModel, apiProtocol, students: parsed, rawCount: parsed.length });
}

// =====================================================================
// ROUTE 6: /api/gemini/parse-answer-key
// =====================================================================
async function handleParseAnswerKey(body: any, apiKey: string): Promise<Response> {
  const { rawText = '', imageBase64, imagesBase64, mimeType = 'image/jpeg', fileName = '', examType = 'ASTS', subjectName = 'Umum' } = body || {};

  const parts: any[] = [];
  const docTextChunks: string[] = rawText ? [String(rawText)] : [];
  const imageList: string[] = Array.isArray(imagesBase64) && imagesBase64.length > 0
    ? imagesBase64
    : imageBase64 ? [imageBase64] : [];

  for (const imgData of imageList) {
    if (!imgData) continue;
    const { mimeType: itemMime, data: cleanBase64 } = extractMimeAndBase64(imgData, mimeType);
    if (isPlainTextMimeOrName(itemMime, fileName) && cleanBase64) {
      const decoded = decodeTextFromBase64(cleanBase64);
      if (decoded) docTextChunks.push(decoded);
    } else if (cleanBase64) {
      parts.push({ inlineData: { mimeType: itemMime, data: cleanBase64 } });
    }
  }

  const mergedRawText = docTextChunks.filter(Boolean).join('\n\n');
  const prompt = `Anda adalah Pakar Pengenal Kunci Jawaban & OCR Rumus STEM (Matematika, Fisika, Kimia) SMAN 3 Tumijajar.
Tugas Anda adalah membedah foto/dokumen kunci jawaban guru atas mata pelajaran "${subjectName}" (Asesmen: ${examType}).
Ekstrak SELURUH kunci PG ke dalam \`mcqQuestions\` dan SELURUH kunci Essay/Uraian ke dalam \`essayRubrik\`.

PRINSIP UTAMA: DATA APA ADANYA (VERBATIM):
- Ekstrak seluruh teks butir soal, kunci jawaban, dan pembahasan secara APA ADANYA (verbatim).
- Untuk rumus STEM gunakan unicode standar teks bersih (x², H₂O, Fe²⁺, ΔH) tanpa sintaks $...$ LaTeX.
- Untuk setiap soal essay, isi 'essayType' ('TERBUKA' atau 'TERTUTUP'), 'catatanKhususGuru', dan 'skorMaks'.

${mergedRawText ? `Teks dokumen/catatan kunci:\n${mergedRawText}` : ''}

Kembalikan JSON terstruktur berisi \`mcqQuestions\` dan \`essayRubrik\`.`;

  parts.push({ text: prompt });

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    parts,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        mataPelajaran: { type: 'STRING' },
        mcqQuestions: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nomor: { type: 'INTEGER' },
              soal: { type: 'STRING' },
              modelSoal: { type: 'STRING' },
              pilihan: {
                type: 'OBJECT',
                properties: {
                  A: { type: 'STRING' },
                  B: { type: 'STRING' },
                  C: { type: 'STRING' },
                  D: { type: 'STRING' },
                  E: { type: 'STRING' },
                },
              },
              kunci: { type: 'STRING' },
              kunciMulti: { type: 'ARRAY', items: { type: 'STRING' } },
              skor: { type: 'INTEGER' },
              penjelasan: { type: 'STRING' },
            },
            required: ['nomor', 'kunci'],
          },
        },
        essayRubrik: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nomor: { type: 'INTEGER' },
              soal: { type: 'STRING' },
              kunciJawaban: { type: 'STRING' },
              essayType: { type: 'STRING' },
              catatanKhususGuru: { type: 'STRING' },
              toleransiJawaban: { type: 'STRING' },
              skorMaks: { type: 'INTEGER' },
              dimensiPembelajaran: { type: 'STRING' },
            },
            required: ['nomor', 'kunciJawaban', 'skorMaks'],
          },
        },
      },
    },
  });

  const parsed = safeParseJson<any>(text, {});
  const finalResult = {
    ...parsed,
    mcqQuestions: Array.isArray(parsed?.mcqQuestions) ? parsed.mcqQuestions : [],
    essayRubrik: Array.isArray(parsed?.essayRubrik) ? parsed.essayRubrik : [],
  };
  return jsonResponse({ success: true, usedModel, apiProtocol, result: finalResult });
}

// =====================================================================
// ROUTE 7: /api/gemini/generate-explanation
// =====================================================================
async function handleGenerateExplanation(body: any, apiKey: string): Promise<Response> {
  const {
    soal = '',
    modelSoal = 'PG',
    pilihan,
    kunci = '',
    kunciMulti = [],
    matrixType,
    matrixRows = [],
    matchingPairs = [],
    shortAnswerKey = '',
    stimulusText = '',
    subjectName = 'Umum',
    domainLitNum,
  } = body || {};

  if (!soal && !stimulusText) {
    return jsonResponse({ success: false, message: 'Teks soal atau stimulus wacana wajib diisi untuk menghasilkan pembahasan.' }, 400);
  }

  let detailSoalText = `MATA PELAJARAN / DOMAIN: ${subjectName} ${domainLitNum ? `(Asesmen ${domainLitNum})` : ''}\n`;
  detailSoalText += `TIPE MODEL SOAL: ${modelSoal}\n\n`;
  if (stimulusText) detailSoalText += `--- STIMULUS / WACANA ---\n${stimulusText}\n\n`;
  detailSoalText += `--- BUTIR SOAL ---\n${soal}\n\n`;

  if (modelSoal === 'PG' && pilihan) {
    detailSoalText += `PILIHAN JAWABAN:\nA: ${pilihan.A || '-'}\nB: ${pilihan.B || '-'}\nC: ${pilihan.C || '-'}\nD: ${pilihan.D || '-'}\nE: ${pilihan.E || '-'}\nKUNCI JAWABAN BENAR: ${kunci}\n`;
  } else if (modelSoal === 'PG_KOMPLEKS') {
    if (pilihan) {
      detailSoalText += `PILIHAN JAWABAN:\nA: ${pilihan.A || '-'}\nB: ${pilihan.B || '-'}\nC: ${pilihan.C || '-'}\nD: ${pilihan.D || '-'}\nE: ${pilihan.E || '-'}\n`;
    }
    detailSoalText += `KUNCI JAWABAN BENAR: ${Array.isArray(kunciMulti) && kunciMulti.length > 0 ? kunciMulti.join(', ') : kunci}\n`;
  } else if (modelSoal === 'BS') {
    detailSoalText += `KUNCI JAWABAN: ${kunci}\n`;
  } else if (modelSoal === 'MATRIX_TF') {
    detailSoalText += `MODEL TABEL PERNYATAAN (${matrixType || 'Benar / Salah'}):\n`;
    (matrixRows || []).forEach((r: any, idx: number) => {
      detailSoalText += `${idx + 1}. "${r.pernyataan}" -> Kunci: ${r.kunci}\n`;
    });
  } else if (modelSoal === 'MENJODOHKAN') {
    detailSoalText += `MODEL MENJODOHKAN:\n`;
    (matchingPairs || []).forEach((p: any, idx: number) => {
      detailSoalText += `${idx + 1}. Premis: "${p.premis}" <-> Jawaban: "${p.jawaban}"\n`;
    });
  } else if (modelSoal === 'ISIAN_SINGKAT') {
    detailSoalText += `KUNCI ISIAN SINGKAT: ${shortAnswerKey || kunci}\n`;
  } else if (modelSoal === 'URAIAN') {
    detailSoalText += `KUNCI / RUBRIK URAIAN: ${kunci}\n`;
  }

  const systemInstruction = `Anda adalah Guru Ahli & Pakar Pembuat Pembahasan Asesmen Pendidikan SMAN 3 Tumijajar.
Susun Penjelasan / Pembahasan Jawaban yang akurat terhadap kunci jawaban, jelaskan opsi pengecoh secara ringkas, gunakan bahasa Indonesia edukatif yang rapi tanpa sintaks $...$ LaTeX, padat dalam 2 hingga 4 paragraf/poin.`;

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    systemInstruction,
    parts: [{ text: detailSoalText }],
    responseMimeType: 'text/plain',
    thinkingLevel: 'LOW',
  });

  return jsonResponse({
    success: true,
    explanation: text.trim(),
    usedModel,
    apiProtocol,
  });
}

// =====================================================================
// ROUTE 8: /api/gemini/generate-from-materials (ASTS Essay / DSMART / ASAS)
// =====================================================================
async function handleGenerateFromMaterials(body: any, apiKey: string): Promise<Response> {
  const {
    materials = [],
    examType = 'ASTS',
    subjectName = 'Bahasa Indonesia',
    gradeLevel = 'X',
    targetQuestionCount = 10,
    promptTopic = '',
  } = body || {};

  const parts: any[] = [];
  if (Array.isArray(materials)) {
    for (let idx = 0; idx < materials.length; idx++) {
      const mat = materials[idx];
      if (mat?.textContent) {
        parts.push({ text: `--- BERKAS SUMBER MATERI #${idx + 1}: ${mat.name || 'Dokumen'} ---\n${mat.textContent}` });
      }
      if (mat?.contentBase64) {
        const { mimeType: resolvedMime, data: cleanBase64 } = extractMimeAndBase64(mat.contentBase64, mat.mimeType || 'image/jpeg');
        if (isPlainTextMimeOrName(resolvedMime, mat.name) && cleanBase64) {
          const decoded = decodeTextFromBase64(cleanBase64);
          if (decoded) parts.push({ text: `--- EKSTRAK DOKUMEN #${idx + 1}: ${mat.name || 'Dokumen'} ---\n${decoded}` });
        } else if (cleanBase64) {
          parts.push({ inlineData: { mimeType: resolvedMime, data: cleanBase64 } });
        }
      }
    }
  }

  const targetCount = Number(targetQuestionCount) || (examType === 'ASTS' ? 10 : 50);

  if (examType === 'ASTS') {
    const prompt = `Anda adalah pakar pembuat soal Asesmen Sumatif Tengah Semester (ASTS) SMAN 3 Tumijajar berbasis Pembelajaran Mendalam (Deep Learning).
Mata Pelajaran: ${subjectName}
Tingkat Kelas: ${gradeLevel}
Topik Tambahan: ${promptTopic || 'Sesuai Seluruh Berkas Sumber Materi'}
Format Soal: ESSAY / URAIAN sebanyak ${targetCount} butir soal berbobot.
Rancang ${targetCount} butir soal essay berbasis HOTS, kunci jawaban komprehensif, skor maksimal, 'essayType' ('TERBUKA'/'TERTUTUP'), 'catatanKhususGuru', dan dimensi Profil Lulusan Pembelajaran Mendalam. Gunakan Unicode standar (x², H₂O) tanpa $...$ LaTeX. Kembalikan JSON berstruktur resmi.`;

    parts.push({ text: prompt });

    const { text, usedModel, apiProtocol } = await callGeminiEdge({
      apiKey,
      preferredModel: 'gemini-4-hydrogen',
      parts,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          judul: { type: 'STRING' },
          mataPelajaran: { type: 'STRING' },
          kelas: { type: 'STRING' },
          fase: { type: 'STRING' },
          petunjukUmum: { type: 'STRING' },
          essayRubrik: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                nomor: { type: 'INTEGER' },
                soal: { type: 'STRING' },
                kunciJawaban: { type: 'STRING' },
                essayType: { type: 'STRING' },
                catatanKhususGuru: { type: 'STRING' },
                toleransiJawaban: { type: 'STRING' },
                skorMaks: { type: 'INTEGER' },
                dimensiPembelajaran: { type: 'STRING' },
              },
              required: ['nomor', 'soal', 'kunciJawaban', 'skorMaks'],
            },
          },
        },
        required: ['mataPelajaran', 'essayRubrik'],
      },
    });

    return jsonResponse({ success: true, usedModel, apiProtocol, result: safeParseJson<any>(text, {}) });
  }

  // DSMART or ASAS PG
  const prompt = examType === 'DSMART'
    ? `Generate 50 Multiple Choice Questions (A, B, C, D, E) for "Simulasi D'SMART Lampung" (1-15 Literasi Membaca, 16-30 Numerasi, 31-40 Pemahaman Pra Kampus, 41-50 Survei Karakter) in formal academic Indonesian with Lampung/Tubaba context. ${promptTopic ? `Catatan: ${promptTopic}` : ''} Kembalikan JSON berstruktur.`
    : `Anda adalah pakar pembuat soal ASAS SMAN 3 Tumijajar. Buat ${targetCount} soal PILIHAN GANDA (A-E) untuk mapel ${subjectName} kelas ${gradeLevel} berdasarkan materi di atas. Topik: ${promptTopic || 'Sesuai materi'}. Gunakan Unicode standar tanpa $...$ LaTeX. Kembalikan JSON berstruktur.`;

  parts.push({ text: prompt });

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    parts,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        judul: { type: 'STRING' },
        mataPelajaran: { type: 'STRING' },
        kelas: { type: 'STRING' },
        fase: { type: 'STRING' },
        petunjukUmum: { type: 'STRING' },
        mcqQuestions: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nomor: { type: 'INTEGER' },
              soal: { type: 'STRING' },
              pilihan: {
                type: 'OBJECT',
                properties: {
                  A: { type: 'STRING' },
                  B: { type: 'STRING' },
                  C: { type: 'STRING' },
                  D: { type: 'STRING' },
                  E: { type: 'STRING' },
                },
                required: ['A', 'B', 'C', 'D', 'E'],
              },
              kunci: { type: 'STRING' },
              skor: { type: 'INTEGER' },
            },
            required: ['nomor', 'soal', 'pilihan', 'kunci', 'skor'],
          },
        },
      },
      required: ['mcqQuestions'],
    },
  });

  return jsonResponse({ success: true, usedModel, apiProtocol, result: safeParseJson<any>(text, {}) });
}

// =====================================================================
// ROUTE 9: /api/gemini/parse-berita-acara
// =====================================================================
async function handleParseBeritaAcara(body: any, apiKey: string): Promise<Response> {
  const { fileBase64, mimeType = 'image/jpeg', fileName, files, rawText, defaultType = 'ASTS' } = body || {};

  const fileList: Array<{ fileBase64: string; mimeType: string; fileName?: string }> = [];
  if (Array.isArray(files) && files.length > 0) {
    files.forEach((f: any) => {
      if (f?.fileBase64) {
        fileList.push({ fileBase64: f.fileBase64, mimeType: f.mimeType || 'image/jpeg', fileName: f.fileName || 'berita_acara_page' });
      }
    });
  } else if (fileBase64) {
    fileList.push({ fileBase64, mimeType, fileName });
  }

  if (fileList.length === 0 && !rawText) {
    return jsonResponse({ success: false, message: 'Berkas atau foto berita acara belum diunggah.' }, 400);
  }

  const parts: any[] = [];
  const textBlocks: string[] = rawText ? [String(rawText)] : [];

  for (const fItem of fileList) {
    const { mimeType: resolvedMime, data: cleanBase64 } = extractMimeAndBase64(fItem.fileBase64, fItem.mimeType || 'image/jpeg');
    if (isPlainTextMimeOrName(resolvedMime, fItem.fileName) && cleanBase64) {
      const decoded = decodeTextFromBase64(cleanBase64);
      if (decoded) textBlocks.push(decoded);
    } else if (cleanBase64) {
      parts.push({ inlineData: { mimeType: resolvedMime, data: cleanBase64 } });
    }
  }

  if (textBlocks.length > 0) {
    parts.push({ text: `Teks Dokumen Berita Acara:\n${textBlocks.join('\n\n')}` });
  }

  const prompt = `Anda adalah Pakar AI Vision & Ekstraksi Dokumen Berita Acara Pelaksanaan Ujian/Asesmen SMAN 3 Tumijajar (ASTS & ASAS).
Gabungkan multi-halaman secara rapi dan ekstrak: assessmentType (default "${defaultType}"), namaSekolah, mataPelajaran, kelasRuang, hariTanggal, waktuPelaksanaan, pengawas1, nipPengawas1, pengawas2, nipPengawas2, daftarSiswaDetail (no, nama, nomorPeserta, nisn, kelas, hasSignature, status, keterangan), jumlahPesertaSeharusnya, jumlahPesertaHadir, jumlahPesertaTidakHadir, siswaTidakHadirDetail, dan catatanKejadianKhusus dalam format JSON valid.`;

  parts.push({ text: prompt });

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    parts,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        assessmentType: { type: 'STRING' },
        namaSekolah: { type: 'STRING' },
        mataPelajaran: { type: 'STRING' },
        kelasRuang: { type: 'STRING' },
        hariTanggal: { type: 'STRING' },
        waktuPelaksanaan: { type: 'STRING' },
        pengawas1: { type: 'STRING' },
        nipPengawas1: { type: 'STRING' },
        pengawas2: { type: 'STRING' },
        nipPengawas2: { type: 'STRING' },
        jumlahPesertaSeharusnya: { type: 'INTEGER' },
        jumlahPesertaHadir: { type: 'INTEGER' },
        jumlahPesertaTidakHadir: { type: 'INTEGER' },
        daftarSiswaDetail: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              no: { type: 'INTEGER' },
              nama: { type: 'STRING' },
              nomorPeserta: { type: 'STRING' },
              nisn: { type: 'STRING' },
              kelas: { type: 'STRING' },
              hasSignature: { type: 'BOOLEAN' },
              status: { type: 'STRING' },
              keterangan: { type: 'STRING' },
            },
            required: ['nama', 'hasSignature', 'status'],
          },
        },
        siswaTidakHadirDetail: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nama: { type: 'STRING' },
              kelas: { type: 'STRING' },
              alasan: { type: 'STRING' },
            },
            required: ['nama'],
          },
        },
        catatanKejadianKhusus: { type: 'STRING' },
      },
      required: ['namaSekolah', 'mataPelajaran', 'hariTanggal'],
    },
  });

  const parsed = safeParseJson<any>(text, {});
  if (Array.isArray(parsed.daftarSiswaDetail)) {
    parsed.daftarSiswaDetail = parsed.daftarSiswaDetail.map((s: any, idx: number) => {
      const hasSig = Boolean(s.hasSignature);
      return {
        no: s.no || idx + 1,
        nama: s.nama || `Siswa ${idx + 1}`,
        nomorPeserta: s.nomorPeserta || s.nisn || '',
        nisn: s.nisn || s.nomorPeserta || '',
        kelas: s.kelas || parsed.kelasRuang || '',
        hasSignature: hasSig,
        status: hasSig ? 'Hadir' : 'Tidak Hadir',
        keterangan: s.keterangan || (hasSig ? 'Hadir' : 'Tanpa Keterangan'),
      };
    });
    const absentList = parsed.daftarSiswaDetail.filter((s: any) => !s.hasSignature);
    const presentList = parsed.daftarSiswaDetail.filter((s: any) => s.hasSignature);
    parsed.jumlahPesertaSeharusnya = parsed.daftarSiswaDetail.length;
    parsed.jumlahPesertaHadir = presentList.length;
    parsed.jumlahPesertaTidakHadir = absentList.length;
    if (!parsed.siswaTidakHadirDetail || parsed.siswaTidakHadirDetail.length === 0) {
      parsed.siswaTidakHadirDetail = absentList.map((s: any) => ({
        nama: s.nama,
        kelas: s.kelas || parsed.kelasRuang || '',
        alasan: s.keterangan || 'Tanpa Keterangan',
      }));
    }
  }

  return jsonResponse({ success: true, usedModel, apiProtocol, beritaAcara: parsed });
}

// =====================================================================
// ROUTE 10: /api/gemini/parse-exam (ASTS Essay / ASAS / DSMART / Olimpiade)
// =====================================================================
async function handleParseExam(body: any, apiKey: string): Promise<Response> {
  const {
    rawText = '',
    imageBase64,
    imagesBase64,
    mimeType = 'image/jpeg',
    fileName = '',
    examType = 'ASTS',
    targetQuestionCount = 10,
  } = body || {};

  const parts: any[] = [];
  const textChunks: string[] = rawText ? [String(rawText)] : [];
  const rawFilesList: string[] = Array.isArray(imagesBase64) && imagesBase64.length > 0
    ? imagesBase64
    : imageBase64 ? [imageBase64] : [];

  for (const fileItem of rawFilesList) {
    if (!fileItem) continue;
    const { mimeType: effectiveMime, data: cleanBase64 } = extractMimeAndBase64(fileItem, mimeType);
    if (isPlainTextMimeOrName(effectiveMime, fileName) && cleanBase64) {
      const decoded = decodeTextFromBase64(cleanBase64);
      if (decoded) textChunks.push(decoded);
    } else if (cleanBase64) {
      parts.push({ inlineData: { mimeType: effectiveMime, data: cleanBase64 } });
    }
  }

  const combinedRawText = textChunks.filter(Boolean).join('\n\n');

  if (examType === 'DSMART' && !combinedRawText && parts.length === 0) {
    parts.push({
      text: `Generate 50 Multiple Choice Questions (Pilihan Ganda A-E) for "Simulasi D'SMART Lampung" in academic Indonesian with Lampung context and balanced HOTS. Kembalikan JSON berstruktur resmi.`,
    });

    const { text, usedModel, apiProtocol } = await callGeminiEdge({
      apiKey,
      preferredModel: 'gemini-4-hydrogen',
      parts,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          judul: { type: 'STRING' },
          mataPelajaran: { type: 'STRING' },
          kelas: { type: 'STRING' },
          fase: { type: 'STRING' },
          petunjukUmum: { type: 'STRING' },
          mcqQuestions: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                nomor: { type: 'INTEGER' },
                soal: { type: 'STRING' },
                pilihan: {
                  type: 'OBJECT',
                  properties: {
                    A: { type: 'STRING' },
                    B: { type: 'STRING' },
                    C: { type: 'STRING' },
                    D: { type: 'STRING' },
                    E: { type: 'STRING' },
                  },
                  required: ['A', 'B', 'C', 'D', 'E'],
                },
                kunci: { type: 'STRING' },
                skor: { type: 'INTEGER' },
              },
              required: ['nomor', 'soal', 'pilihan', 'kunci', 'skor'],
            },
          },
        },
        required: ['mcqQuestions'],
      },
    });

    return jsonResponse({ success: true, usedModel, apiProtocol, result: safeParseJson<any>(text, {}) });
  }

  const targetCount = Number(targetQuestionCount) || (examType === 'ASTS' ? 10 : 25);
  const isUploadedSource = parts.length > 0 || combinedRawText.length > 180;
  const prompt = isUploadedSource
    ? `Anda adalah asisten pembaca dan ekstraktor naskah soal Asesmen SMAN 3 Tumijajar dengan akurasi 100%.
Deteksi OTOMATIS soal Pilihan Ganda / PG Kompleks / BS -> \`mcqQuestions\` dan soal Essay / Uraian -> \`essayRubrik\` beserta kunci jawaban masing-masing serta wacana -> \`readingPassages\`. Salin verbatim apa adanya menggunakan Unicode standar tanpa $...$ LaTeX.
${combinedRawText ? `Isi Naskah Dokumen:\n${combinedRawText}` : ''}
Kembalikan JSON terstruktur yang lengkap.`
    : `Anda adalah asisten penyusun soal Asesmen ${examType} SMAN 3 Tumijajar berbasis Pembelajaran Mendalam (Deep Learning).
Susunlah butir soal berkualitas sebanyak ~${targetCount} soal (${examType === 'ASTS' ? 'utamakan Essay/Uraian berbobot di essayRubrik' : 'utamakan Pilihan Ganda A-E / BS / PG Kompleks di mcqQuestions'}).
${combinedRawText ? `Instruksi / Topik:\n${combinedRawText}` : ''}
Kembalikan JSON berstruktur lengkap.`;

  parts.push({ text: prompt });

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    parts,
    responseSchema: {
      type: 'OBJECT',
      properties: {
        judul: { type: 'STRING' },
        mataPelajaran: { type: 'STRING' },
        kelas: { type: 'STRING' },
        fase: { type: 'STRING' },
        petunjukUmum: { type: 'STRING' },
        readingPassages: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              id: { type: 'STRING' },
              judul: { type: 'STRING' },
              teks: { type: 'STRING' },
              nomorAwal: { type: 'INTEGER' },
              nomorAkhir: { type: 'INTEGER' },
            },
          },
        },
        mcqQuestions: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nomor: { type: 'INTEGER' },
              soal: { type: 'STRING' },
              modelSoal: { type: 'STRING' },
              pilihan: {
                type: 'OBJECT',
                properties: {
                  A: { type: 'STRING' },
                  B: { type: 'STRING' },
                  C: { type: 'STRING' },
                  D: { type: 'STRING' },
                  E: { type: 'STRING' },
                },
              },
              kunci: { type: 'STRING' },
              kunciMulti: { type: 'ARRAY', items: { type: 'STRING' } },
              skor: { type: 'INTEGER' },
              penjelasan: { type: 'STRING' },
            },
            required: ['nomor', 'soal'],
          },
        },
        essayRubrik: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nomor: { type: 'INTEGER' },
              soal: { type: 'STRING' },
              kunciJawaban: { type: 'STRING' },
              essayType: { type: 'STRING' },
              catatanKhususGuru: { type: 'STRING' },
              toleransiJawaban: { type: 'STRING' },
              skorMaks: { type: 'INTEGER' },
              dimensiPembelajaran: { type: 'STRING' },
            },
            required: ['nomor', 'soal', 'skorMaks'],
          },
        },
      },
    },
  });

  const parsed = safeParseJson<any>(text, {});
  const finalResult = {
    ...parsed,
    mcqQuestions: Array.isArray(parsed?.mcqQuestions) ? parsed.mcqQuestions : [],
    essayRubrik: Array.isArray(parsed?.essayRubrik) ? parsed.essayRubrik : [],
    readingPassages: Array.isArray(parsed?.readingPassages) ? parsed.readingPassages : [],
  };
  return jsonResponse({ success: true, usedModel, apiProtocol, result: finalResult });
}

// =====================================================================
// ROUTE 11: /api/gemini/synthesize-feedback
// =====================================================================
async function handleSynthesizeFeedback(body: any, apiKey: string): Promise<Response> {
  const { feedbacks = [], rawNotes = '' } = body || {};
  const prompt = `Anda adalah Lead Technical Architect & Product Manager AI untuk Sistem Asesmen SMAN 3 Tumijajar.
Analisis masukan guru berikut dan hasilkan ringkasan eksekutif, temuan per kategori, prompt arahan perbaikan siap pakai, serta roadmap aksi.

Data masukan pengguna:
${JSON.stringify(feedbacks || [], null, 2)}

${rawNotes ? `Catatan Tambahan Admin:\n"${rawNotes}"\n` : ''}

Kembalikan dalam JSON terstruktur.`;

  const { text, usedModel, apiProtocol } = await callGeminiEdge({
    apiKey,
    preferredModel: 'gemini-4-hydrogen',
    parts: [{ text: prompt }],
    responseSchema: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        executiveSummary: { type: 'STRING' },
        keyInsights: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              category: { type: 'STRING' },
              issue: { type: 'STRING' },
              requestedBy: { type: 'STRING' },
              solution: { type: 'STRING' },
              urgency: { type: 'STRING' },
            },
            required: ['category', 'issue', 'solution', 'urgency'],
          },
        },
        aiPromptDirective: { type: 'STRING' },
        actionRoadmap: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              stepNumber: { type: 'INTEGER' },
              title: { type: 'STRING' },
              description: { type: 'STRING' },
              priority: { type: 'STRING' },
            },
            required: ['stepNumber', 'title', 'description', 'priority'],
          },
        },
      },
      required: ['title', 'executiveSummary', 'keyInsights', 'aiPromptDirective', 'actionRoadmap'],
    },
  });

  return jsonResponse({ success: true, usedModel, apiProtocol, result: safeParseJson<any>(text, {}) });
}

export async function onRequest(context: {
  request: Request;
  params: { path: string[] };
  env: Env;
}) {
  const { request, params, env } = context;
  const subPath = (params.path || []).join('/').replace(/^\/+/, '');

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  const { apiKey, visibleKeys } = await resolveGeminiApiKey(env);

  if (request.method === 'GET' && (subPath === 'health' || subPath === '')) {
    return jsonResponse({
      success: true,
      runtime: 'cloudflare-pages-edge',
      configured: Boolean(apiKey),
      activeModels: EDGE_FALLBACK_MODELS,
      interactionsApi: true,
      supportedEndpoints: [
        'grade-sheet',
        'scan-ljk-asas-full',
        'scan-asas-ljk',
        'scan-ljk',
        'ocr-students',
        'parse-answer-key',
        'generate-explanation',
        'generate-from-materials',
        'parse-berita-acara',
        'parse-exam',
        'synthesize-feedback',
      ],
      envKeysPresent: visibleKeys,
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ success: false, message: 'Metode tidak diizinkan. Gunakan POST.' }, 405);
  }

  const backendOrigin = cleanSecretString(env?.BACKEND_ORIGIN).replace(/\/+$/, '');

  if (!apiKey && backendOrigin) {
    try {
      const upstream = await fetch(`${backendOrigin}/api/gemini/${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: await request.text(),
      });
      const text = await upstream.text();
      return new Response(text, { status: upstream.status, headers: JSON_HEADERS });
    } catch (err: any) {
      return jsonResponse({ success: false, message: 'Gagal meneruskan ke backend AI: ' + (err?.message || 'Error') }, 502);
    }
  }

  if (!apiKey) {
    const keysInfo = visibleKeys.length > 0 ? visibleKeys.join(', ') : 'tidak ada';
    return jsonResponse(
      {
        success: false,
        message:
          `GEMINI_API_KEY belum terbaca oleh Worker runtime Cloudflare Pages (bindings aktif: ${keysInfo}). ` +
          `Pastikan di Cloudflare Dashboard > Settings > Variables and Secrets (bukan Build variables) sudah ditambahkan GEMINI_API_KEY bertipe Secret/Encrypted pada tab Production maupun Preview, lalu jalankan Retry deployment.`,
      },
      503
    );
  }

  try {
    const body = await request.json().catch(() => ({}));

    switch (subPath) {
      case 'grade-sheet':
        return await handleGradeSheet(body, apiKey);
      case 'scan-ljk-asas-full':
        return await handleScanLjkAsasFull(body, apiKey);
      case 'scan-asas-ljk':
        return await handleScanAsas5x10(body, apiKey);
      case 'scan-ljk':
        return await handleScanLjkLegacy(body, apiKey);
      case 'ocr-students':
        return await handleOcrStudents(body, apiKey);
      case 'parse-answer-key':
        return await handleParseAnswerKey(body, apiKey);
      case 'generate-explanation':
        return await handleGenerateExplanation(body, apiKey);
      case 'generate-from-materials':
        return await handleGenerateFromMaterials(body, apiKey);
      case 'parse-berita-acara':
        return await handleParseBeritaAcara(body, apiKey);
      case 'parse-exam':
        return await handleParseExam(body, apiKey);
      case 'synthesize-feedback':
        return await handleSynthesizeFeedback(body, apiKey);
      default:
        return jsonResponse(
          {
            success: false,
            message: `Endpoint AI /api/gemini/${subPath} tidak dikenali.`,
          },
          404
        );
    }
  } catch (err: any) {
    const errMsg = err?.message || String(err);
    const isTransientOverload = isOverloadOrTimeoutError(errMsg, err?.statusCode);
    const friendly =
      errMsg.includes('API_KEY_INVALID') || errMsg.includes('PERMISSION_DENIED')
        ? 'API Key Gemini tidak valid atau belum aktif pada Cloudflare Pages Environment Variables.'
        : isTransientOverload
        ? 'Layanan AI Vision sedang padat/batas waktu tercapai (antrean server tinggi). Silakan ulangi pemindaian beberapa detik lagi.'
        : 'Gagal memproses permintaan Gemini AI: ' + errMsg;
    const status =
      errMsg.includes('API_KEY_INVALID') || errMsg.includes('PERMISSION_DENIED')
        ? 401
        : isTransientOverload
        ? 503
        : 500;
    return jsonResponse({ success: false, message: friendly }, status);
  }
}
