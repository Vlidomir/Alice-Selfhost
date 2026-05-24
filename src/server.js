import 'dotenv/config';
import express from 'express';
import { askAssistant } from './services/assistant.js';
import { maybeRouteSmartHomeIntent, warmIntentRouter } from './services/intentRouter.js';
import { speak } from './services/speaker.js';
import { handleSmartHomeIntent, listSmartHomeCommands, runSmartHomeCommand } from './services/smartHome.js';
import { extractYandexText, isNewSession, yandexImmediateResponse } from './services/yandex.js';

const app = express();
const port = Number(process.env.PORT || 3030);

app.use(express.json({ limit: '1mb' }));

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    provider: process.env.AI_PROVIDER || 'mock',
    speakEnabled: process.env.SPEAK_ENABLED !== 'false',
    yandexReplyMode: process.env.YANDEX_REPLY_MODE || 'background',
    smartHomeEnabled: process.env.SMART_HOME_ENABLED === 'true',
    intentRouterEnabled: process.env.INTENT_ROUTER_ENABLED === 'true',
    intentRouterModel: process.env.INTENT_ROUTER_OLLAMA_MODEL || 'gemma4:e4b'
  });
});

app.post('/yandex-webhook', async (req, res) => {
  if (process.env.WEBHOOK_TOKEN && req.query.token !== process.env.WEBHOOK_TOKEN) {
    return res.status(401).json({ error: 'Invalid webhook token' });
  }

  const text = extractYandexText(req.body);
  const sessionId = req.body?.session?.session_id || req.body?.session?.message_id || 'unknown-session';

  if (isNewSession(req.body) && !text) {
    console.log(`[alice:${sessionId}] new session`);
    return res.json(yandexImmediateResponse(phrases.ready));
  }

  if (!text) {
    return res.json(yandexImmediateResponse(phrases.notHeard));
  }

  console.log(`[alice:${sessionId}] ${text}`);
  const smartHome = await trySmartHome(text, sessionId);
  if (smartHome.handled) {
    return res.json(yandexImmediateResponse(trimForYandex(smartHome.answer)));
  }

  if ((process.env.YANDEX_REPLY_MODE || 'background') === 'inline') {
    const startedAt = Date.now();
    const timeoutMs = Number(process.env.YANDEX_INLINE_TIMEOUT_MS || 3800);
    const result = await askWithTimeout(text, timeoutMs);
    const elapsedMs = Date.now() - startedAt;

    if (result.ok) {
      console.log(`[assistant:${sessionId}] inline ${elapsedMs}ms ${result.answer}`);
      if (process.env.SPEAK_INLINE_RESPONSES === 'true') {
        void speak(result.answer);
      }
      return res.json(yandexImmediateResponse(trimForYandex(result.answer)));
    }

    console.warn(`[assistant:${sessionId}] inline fallback ${elapsedMs}ms ${result.reason}`);
    if (result.timedOut) {
      void handleInBackground(text, sessionId);
      return res.json(yandexImmediateResponse(`${phrases.thinking} (${elapsedMs} ms)`));
    }

    return res.json(yandexImmediateResponse(phrases.providerBusy));
  }

  res.json(yandexImmediateResponse(phrases.acceptedComputer));
  void handleInBackground(text, sessionId);
});

app.post('/api/ask', async (req, res) => {
  const text = String(req.body?.text || '').trim();

  if (!text) {
    return res.status(400).json({ error: 'Field "text" is required' });
  }

  try {
    const smartHome = await trySmartHome(text, 'api-ask');
    const answer = smartHome.handled ? smartHome.answer : await askAssistant(text);
    if (answer) {
      await speak(answer);
    }

    res.json({ answer });
  } catch (error) {
    console.error('[api:ask] failed', error);
    const fallback = phrases.modelError;
    await speak(fallback);
    res.status(502).json({ error: fallback });
  }
});

app.get('/api/home/commands', async (req, res) => {
  try {
    res.json({ commands: await listSmartHomeCommands() });
  } catch (error) {
    res.status(500).json({ error: error.message || String(error) });
  }
});

app.post('/api/home/run/:id', async (req, res) => {
  try {
    const answer = await runSmartHomeCommand(req.params.id);
    res.json({ answer });
  } catch (error) {
    res.status(500).json({ error: error.message || String(error) });
  }
});

app.listen(port, () => {
  console.log(`Open Claw Alice MVP is listening on http://127.0.0.1:${port}`);
  console.log(`Yandex webhook path: http://127.0.0.1:${port}/yandex-webhook`);
  if (process.env.INTENT_ROUTER_ENABLED === 'true') {
    void warmIntentRouter()
      .then(() => console.log('[intent] warmup ready'))
      .catch(error => console.warn('[intent] warmup failed', error.message || error));
  }
});

async function handleInBackground(text, sessionId) {
  try {
    const answer = await askAssistant(text);
    console.log(`[assistant:${sessionId}] background ${answer}`);
    await speak(answer);
  } catch (error) {
    console.error(`[assistant:${sessionId}] failed`, error);
    await speak(phrases.serviceError);
  }
}

async function trySmartHome(text, sessionId) {
  try {
    const directResult = await handleSmartHomeIntent(text);
    if (directResult.handled) {
      console.log(`[home:${sessionId}] direct ${directResult.answer || '(silent)'}`);
      return directResult;
    }
  } catch (error) {
    console.error(`[home:${sessionId}] failed`, error);
    return {
      handled: true,
      answer: phrases.homeError
    };
  }

  let intentDecision;
  try {
    intentDecision = await maybeRouteSmartHomeIntent(text);
  } catch (error) {
    console.warn(`[intent:${sessionId}] failed`, error.message || error);
    return {
      handled: true,
      answer: phrases.homeClarify
    };
  }

  if (!intentDecision.used) {
    return { handled: false };
  }

  console.log(
    `[intent:${sessionId}] ${intentDecision.route} gate=${intentDecision.gate?.reason || 'none'} ` +
    `${intentDecision.elapsedMs || 0}ms ${intentDecision.normalizedText || intentDecision.clarification || '(empty)'}`
  );

  if (intentDecision.route === 'chat') {
    return { handled: false };
  }

  if (intentDecision.route === 'unclear') {
    return {
      handled: true,
      answer: intentDecision.clarification || phrases.homeClarify
    };
  }

  if (!intentDecision.normalizedText) {
    return {
      handled: true,
      answer: phrases.homeClarify
    };
  }

  try {
    const routedResult = await handleSmartHomeIntent(intentDecision.normalizedText);
    if (routedResult.handled) {
      console.log(`[home:${sessionId}] routed ${routedResult.answer || '(silent)'}`);
      return routedResult;
    }
  } catch (error) {
    console.error(`[home:${sessionId}] routed failed`, error);
    return {
      handled: true,
      answer: phrases.homeError
    };
  }

  return {
    handled: true,
    answer: phrases.homeClarify
  };
}

async function askWithTimeout(text, timeoutMs) {
  let timeoutId;
  try {
    return await Promise.race([
      askAssistant(text).then(answer => ({ ok: true, answer })),
      new Promise(resolve => {
        timeoutId = setTimeout(() => {
          resolve({ ok: false, timedOut: true, reason: `timeout after ${timeoutMs}ms` });
        }, timeoutMs);
      })
    ]);
  } catch (error) {
    return { ok: false, timedOut: false, reason: error.message || String(error) };
  } finally {
    clearTimeout(timeoutId);
  }
}

function trimForYandex(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 900);
}

function ru(encoded) {
  return decodeURIComponent(encoded);
}

const phrases = {
  ready: ru('%D0%93%D0%BE%D1%82%D0%BE%D0%B2. %D0%A1%D0%BA%D0%B0%D0%B6%D0%B8 %D0%B2%D0%BE%D0%BF%D1%80%D0%BE%D1%81.'),
  notHeard: ru('%D0%9D%D0%B5 %D1%80%D0%B0%D1%81%D1%81%D0%BB%D1%8B%D1%88%D0%B0%D0%BB. %D0%9F%D0%BE%D0%B2%D1%82%D0%BE%D1%80%D0%B8, %D0%BF%D0%BE%D0%B6%D0%B0%D0%BB%D1%83%D0%B9%D1%81%D1%82%D0%B0.'),
  acceptedComputer: ru('%D0%9F%D1%80%D0%B8%D0%BD%D1%8F%D0%BB. %D0%9E%D1%82%D0%B2%D0%B5%D1%87%D1%83 %D1%81 %D0%BA%D0%BE%D0%BC%D0%BF%D1%8C%D1%8E%D1%82%D0%B5%D1%80%D0%B0.'),
  thinking: ru('%D0%94%D1%83%D0%BC%D0%B0%D1%8E. %D0%9E%D1%82%D0%B2%D0%B5%D1%82 %D0%BF%D1%80%D0%B8%D0%B4%D0%B5%D1%82 %D1%81 %D0%BA%D0%BE%D0%BC%D0%BF%D1%8C%D1%8E%D1%82%D0%B5%D1%80%D0%B0.'),
  providerBusy: ru('%D0%91%D0%B5%D1%81%D0%BF%D0%BB%D0%B0%D1%82%D0%BD%D0%B0%D1%8F %D0%BC%D0%BE%D0%B4%D0%B5%D0%BB%D1%8C %D1%81%D0%B5%D0%B9%D1%87%D0%B0%D1%81 %D0%BF%D0%B5%D1%80%D0%B5%D0%B3%D1%80%D1%83%D0%B6%D0%B5%D0%BD%D0%B0. %D0%9F%D0%BE%D0%B2%D1%82%D0%BE%D1%80%D0%B8 %D1%87%D0%B5%D1%80%D0%B5%D0%B7 %D0%BF%D0%BE%D0%BB%D0%BC%D0%B8%D0%BD%D1%83%D1%82%D1%8B.'),
  homeError: ru('%D0%9D%D0%B5 %D1%81%D0%BC%D0%BE%D0%B3%D0%BB%D0%B0 %D0%B2%D1%8B%D0%BF%D0%BE%D0%BB%D0%BD%D0%B8%D1%82%D1%8C %D0%BA%D0%BE%D0%BC%D0%B0%D0%BD%D0%B4%D1%83 %D1%83%D0%BC%D0%BD%D0%BE%D0%B3%D0%BE %D0%B4%D0%BE%D0%BC%D0%B0.'),
  homeClarify: ru('%D0%A3%D1%82%D0%BE%D1%87%D0%BD%D0%B8 %D0%BA%D0%BE%D0%BC%D0%B0%D0%BD%D0%B4%D1%83: %D1%87%D1%82%D0%BE %D0%BD%D1%83%D0%B6%D0%BD%D0%BE %D1%81%D0%B4%D0%B5%D0%BB%D0%B0%D1%82%D1%8C %D0%BD%D0%B0 %D1%82%D0%B5%D0%BB%D0%B5%D0%B2%D0%B8%D0%B7%D0%BE%D1%80%D0%B5 %D0%B8%D0%BB%D0%B8 %D0%B3%D0%B4%D0%B5 %D0%B8%D1%81%D0%BA%D0%B0%D1%82%D1%8C.'),
  modelError: ru('%D0%9D%D0%B5 %D1%81%D0%BC%D0%BE%D0%B3%D0%BB%D0%B0 %D0%BF%D0%BE%D0%BB%D1%83%D1%87%D0%B8%D1%82%D1%8C %D0%BE%D1%82%D0%B2%D0%B5%D1%82 %D0%BE%D1%82 %D0%BC%D0%BE%D0%B4%D0%B5%D0%BB%D0%B8. %D0%9F%D1%80%D0%BE%D0%B2%D0%B5%D1%80%D1%8C %D0%BA%D0%BB%D1%8E%D1%87, %D0%BA%D0%B2%D0%BE%D1%82%D1%83 %D0%B8%D0%BB%D0%B8 %D0%BF%D1%80%D0%BE%D0%B2%D0%B0%D0%B9%D0%B4%D0%B5%D1%80.'),
  serviceError: ru('%D0%AF %D0%BD%D0%B5 %D1%81%D0%BC%D0%BE%D0%B3%D0%BB%D0%B0 %D0%BF%D0%BE%D0%BB%D1%83%D1%87%D0%B8%D1%82%D1%8C %D0%BE%D1%82%D0%B2%D0%B5%D1%82. %D0%9F%D1%80%D0%BE%D0%B2%D0%B5%D1%80%D1%8C %D0%BD%D0%B0%D1%81%D1%82%D1%80%D0%BE%D0%B9%D0%BA%D0%B8 %D1%81%D0%B5%D1%80%D0%B2%D0%B8%D1%81%D0%B0.')
};
