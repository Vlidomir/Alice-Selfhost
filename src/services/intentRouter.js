import { getSmartHomeCommandCatalog } from './smartHome.js';

const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_OLLAMA_MODEL = 'gemma4:e4b';
const DEFAULT_TIMEOUT_MS = 3500;

const DOMAIN_KEYWORDS = [
  'пульт',
  'пристав',
  'телевиз',
  'android tv',
  'ютуб',
  'youtube',
  'кинопоиск',
  'яндекс музык',
  'yandex music',
  'громк'
];

const ACTION_KEYWORDS = [
  'включи',
  'включить',
  'открой',
  'открыть',
  'запусти',
  'запустить',
  'найди',
  'найти',
  'нажми',
  'нажать',
  'поставь',
  'поставить',
  'переключи',
  'переключить',
  'выбери',
  'выбрать',
  'покажи',
  'показать',
  'сделай',
  'продолжи'
];

const NAVIGATION_KEYWORDS = [
  'домой',
  'назад',
  'вверх',
  'вниз',
  'влево',
  'вправо',
  'ок',
  'пауза',
  'плей',
  'тише',
  'громче'
];

const MEDIA_KEYWORDS = [
  'фильм',
  'сериал',
  'трейлер',
  'видео',
  'ролик',
  'трек',
  'песня',
  'песню',
  'альбом',
  'музык'
];

export async function maybeRouteSmartHomeIntent(text) {
  if (!isIntentRouterEnabled()) {
    return { used: false };
  }

  const gate = evaluateIntentGate(text);
  if (!gate.shouldRoute) {
    return { used: false, gate };
  }

  const startedAt = Date.now();
  const catalog = await getSmartHomeCommandCatalog();
  const decision = await askOllamaToRoute(text, catalog);

  return {
    ...decision,
    used: true,
    elapsedMs: Date.now() - startedAt,
    gate
  };
}

export function evaluateIntentGate(text) {
  const normalized = normalize(text);
  if (!normalized) {
    return { shouldRoute: false, reason: 'empty' };
  }

  if (containsAny(normalized, DOMAIN_KEYWORDS)) {
    return { shouldRoute: true, reason: 'domain-keyword' };
  }

  const hasAction = containsAny(normalized, ACTION_KEYWORDS);
  const hasNavigation = containsAny(normalized, NAVIGATION_KEYWORDS);
  const hasMedia = containsAny(normalized, MEDIA_KEYWORDS);

  if (hasAction && (hasNavigation || hasMedia)) {
    return { shouldRoute: true, reason: hasNavigation ? 'action+navigation' : 'action+media' };
  }

  return { shouldRoute: false, reason: 'no-command-signal' };
}

async function askOllamaToRoute(text, catalog) {
  const baseUrl = (process.env.INTENT_ROUTER_OLLAMA_BASE_URL || process.env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_URL)
    .replace(/\/$/, '');
  const model = process.env.INTENT_ROUTER_OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL;

  const requestBody = {
    model,
    stream: false,
    format: 'json',
    keep_alive: process.env.INTENT_ROUTER_KEEP_ALIVE || '10m',
    options: {
      temperature: 0,
      num_predict: Number(process.env.INTENT_ROUTER_MAX_TOKENS || 220)
    },
    messages: [
      { role: 'system', content: buildSystemPrompt(catalog) },
      { role: 'user', content: text }
    ]
  };

  const response = await fetchWithTimeout(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody)
  }, Number(process.env.INTENT_ROUTER_TIMEOUT_MS || DEFAULT_TIMEOUT_MS));

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Intent router Ollama API failed: ${response.status} ${body}`);
  }

  const data = await response.json();
  const raw = String(data?.message?.content || '').trim();
  const parsed = parseJsonObject(raw);

  const route = sanitizeRoute(parsed.route);
  const normalizedText = cleanText(parsed.normalized_text);
  const clarification = cleanText(parsed.clarification);

  return {
    route,
    normalizedText,
    clarification,
    raw
  };
}

export async function warmIntentRouter() {
  if (!isIntentRouterEnabled()) {
    return;
  }

  const baseUrl = (process.env.INTENT_ROUTER_OLLAMA_BASE_URL || process.env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_URL)
    .replace(/\/$/, '');
  const model = process.env.INTENT_ROUTER_OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL;

  const response = await fetchWithTimeout(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      keep_alive: process.env.INTENT_ROUTER_KEEP_ALIVE || '10m',
      options: {
        temperature: 0,
        num_predict: 8
      },
      prompt: 'Reply with OK.'
    })
  }, Number(process.env.INTENT_ROUTER_WARMUP_TIMEOUT_MS || 15000));

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Intent router warmup failed: ${response.status} ${body}`);
  }
}

function buildSystemPrompt(catalog) {
  const catalogLines = catalog.map(command => {
    const phrases = [
      `name: ${command.name}`,
      ...(command.patterns || []).map(pattern => `pattern: ${pattern}`)
    ];
    return `- ${command.id}\n  ${phrases.join('\n  ')}`;
  }).join('\n');

  return [
    'Ты маршрутизатор голосовых команд для умного дома и Android TV.',
    'Отвечай только JSON без markdown.',
    'JSON схема:',
    '{"route":"smart_home|chat|unclear","normalized_text":"...","clarification":"..."}',
    'Правила:',
    '1. route=smart_home только если пользователь хочет выполнить локальную команду или поиск медиа на телевизоре.',
    '2. Для route=smart_home normalized_text должен быть одной короткой канонической фразой, которую можно сопоставить с каталогом ниже.',
    '3. Если это обычный вопрос или разговор, верни route=chat и пустые normalized_text/clarification.',
    '4. Если это похоже на управление устройствами, но команда неоднозначна или не поддерживается, верни route=unclear и короткое уточнение по-русски.',
    '5. Не придумывай новых команд вне каталога.',
    'Каталог поддерживаемых команд:',
    catalogLines,
    'Примеры:',
    '{"route":"smart_home","normalized_text":"открой ютуб","clarification":""}',
    '{"route":"smart_home","normalized_text":"вправо","clarification":""}',
    '{"route":"smart_home","normalized_text":"найди на ютубе дюна трейлер","clarification":""}',
    '{"route":"chat","normalized_text":"","clarification":""}',
    '{"route":"unclear","normalized_text":"","clarification":"Уточни, где именно искать: на YouTube, Кинопоиске или в Яндекс Музыке."}'
  ].join('\n');
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Intent router timed out after ${timeoutMs}ms`);
    }

    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonObject(raw) {
  if (!raw) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) {
      return {};
    }

    try {
      return JSON.parse(match[0]);
    } catch {
      return {};
    }
  }
}

function sanitizeRoute(route) {
  const normalized = String(route || '').trim().toLowerCase();
  if (normalized === 'smart_home' || normalized === 'chat' || normalized === 'unclear') {
    return normalized;
  }

  return 'unclear';
}

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function containsAny(text, keywords) {
  return keywords.some(keyword => text.includes(keyword));
}

function isIntentRouterEnabled() {
  return process.env.INTENT_ROUTER_ENABLED === 'true';
}

function normalize(text) {
  return cleanText(String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' '));
}
