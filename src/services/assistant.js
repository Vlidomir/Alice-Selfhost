const VOICE_SYSTEM_PROMPT = ru('%D0%A2%D1%8B %D0%B3%D0%BE%D0%BB%D0%BE%D1%81%D0%BE%D0%B2%D0%BE%D0%B9 %D0%BF%D0%BE%D0%BC%D0%BE%D1%89%D0%BD%D0%B8%D0%BA. %D0%9E%D1%82%D0%B2%D0%B5%D1%87%D0%B0%D0%B9 %D0%BF%D0%BE-%D1%80%D1%83%D1%81%D1%81%D0%BA%D0%B8, %D0%B5%D1%81%D1%82%D0%B5%D1%81%D1%82%D0%B2%D0%B5%D0%BD%D0%BD%D0%BE, %D0%B1%D0%B5%D0%B7 markdown. %D0%9E%D1%82%D0%B2%D0%B5%D1%82 %D0%B4%D0%BE%D0%BB%D0%B6%D0%B5%D0%BD %D0%B1%D1%8B%D1%82%D1%8C %D0%BA%D0%BE%D1%80%D0%BE%D1%82%D0%BA%D0%B8%D0%BC: 1-2 %D0%BF%D1%80%D0%B5%D0%B4%D0%BB%D0%BE%D0%B6%D0%B5%D0%BD%D0%B8%D1%8F.');
const EMPTY_MODEL_RESPONSE = ru('%D0%AF %D0%BF%D0%BE%D0%BB%D1%83%D1%87%D0%B8%D0%BB%D0%B0 %D0%BF%D1%83%D1%81%D1%82%D0%BE%D0%B9 %D0%BE%D1%82%D0%B2%D0%B5%D1%82 %D0%BE%D1%82 %D0%BC%D0%BE%D0%B4%D0%B5%D0%BB%D0%B8.');

export async function askAssistant(userText) {
  const provider = (process.env.AI_PROVIDER || 'mock').toLowerCase();

  if (provider === 'openai') {
    return askOpenAI(userText);
  }

  if (provider === 'openrouter') {
    return askOpenRouter(userText);
  }

  if (provider === 'groq') {
    return askGroq(userText);
  }

  if (provider === 'ollama') {
    return askOllama(userText);
  }

  return [
    ru('%D0%A2%D0%B5%D1%81%D1%82%D0%BE%D0%B2%D1%8B%D0%B9 %D1%80%D0%B5%D0%B6%D0%B8%D0%BC %D1%80%D0%B0%D0%B1%D0%BE%D1%82%D0%B0%D0%B5%D1%82.'),
    ru('%D0%A2%D1%8B %D1%81%D0%BA%D0%B0%D0%B7%D0%B0%D0%BB:') + ` ${userText}`
  ].join(' ');
}

async function askOpenRouter(userText) {
  if (!process.env.OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY is not set');
  }

  const models = getOpenRouterModels();
  const errors = [];

  for (const model of models) {
    try {
      const answer = await askChatCompletions({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: process.env.OPENROUTER_API_KEY,
        model,
        serviceName: `OpenRouter ${model}`,
        extraHeaders: {
          'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://127.0.0.1:3030',
          'X-Title': process.env.OPENROUTER_APP_NAME || 'Open Claw Alice'
        }
      });

      if (answer && answer !== EMPTY_MODEL_RESPONSE) {
        return answer;
      }

      errors.push(`${model}: empty response`);
    } catch (error) {
      errors.push(`${model}: ${error.message || String(error)}`);
    }
  }

  throw new Error(`All OpenRouter models failed. ${errors.join(' | ')}`);

  async function askChatCompletions({ url, apiKey, model, serviceName, extraHeaders = {} }) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...extraHeaders
      },
      body: JSON.stringify({
        model,
        max_tokens: Number(process.env.AI_MAX_TOKENS || 120),
        temperature: Number(process.env.AI_TEMPERATURE || 0.4),
        messages: [
          { role: 'system', content: VOICE_SYSTEM_PROMPT },
          { role: 'user', content: userText }
        ]
      })
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`${serviceName} API failed: ${response.status} ${body}`);
    }

    const data = await response.json();
    return cleanAnswer(data?.choices?.[0]?.message?.content) || EMPTY_MODEL_RESPONSE;
  }
}

function getOpenRouterModels() {
  const primary = process.env.OPENROUTER_MODEL || 'openrouter/free';
  const fallback = (process.env.OPENROUTER_FALLBACK_MODELS || [
    'openrouter/free',
    'deepseek/deepseek-v4-flash:free',
    'qwen/qwen3-next-80b-a3b-instruct:free',
    'meta-llama/llama-3.3-70b-instruct:free',
    'google/gemma-4-26b-a4b-it:free'
  ].join(','))
    .split(',')
    .map(model => model.trim())
    .filter(Boolean);

  return [...new Set([primary, ...fallback])];
}

async function askGroq(userText) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not set');
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'qwen/qwen3-32b',
      max_tokens: Number(process.env.AI_MAX_TOKENS || 120),
      temperature: Number(process.env.AI_TEMPERATURE || 0.4),
      messages: [
        { role: 'system', content: VOICE_SYSTEM_PROMPT },
        { role: 'user', content: userText }
      ]
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Groq API failed: ${response.status} ${body}`);
  }

  const data = await response.json();
  return cleanAnswer(data?.choices?.[0]?.message?.content) || EMPTY_MODEL_RESPONSE;
}

async function askOpenAI(userText) {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      max_output_tokens: Number(process.env.AI_MAX_TOKENS || 120),
      instructions: VOICE_SYSTEM_PROMPT,
      input: userText
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI API failed: ${response.status} ${body}`);
  }

  const data = await response.json();
  return cleanAnswer(extractOpenAIText(data)) || EMPTY_MODEL_RESPONSE;
}

async function askOllama(userText) {
  const baseUrl = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || 'llama3.1',
      stream: false,
      options: {
        num_predict: Number(process.env.AI_MAX_TOKENS || 120),
        temperature: Number(process.env.AI_TEMPERATURE || 0.4)
      },
      messages: [
        { role: 'system', content: VOICE_SYSTEM_PROMPT },
        { role: 'user', content: userText }
      ]
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Ollama API failed: ${response.status} ${body}`);
  }

  const data = await response.json();
  return cleanAnswer(data?.message?.content) || EMPTY_MODEL_RESPONSE;
}

function extractOpenAIText(data) {
  if (typeof data?.output_text === 'string') {
    return data.output_text.trim();
  }

  const chunks = [];
  for (const item of data?.output || []) {
    for (const content of item?.content || []) {
      if (content?.type === 'output_text' && content?.text) {
        chunks.push(content.text);
      }
    }
  }

  return chunks.join('\n').trim();
}

function cleanAnswer(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function ru(encoded) {
  return decodeURIComponent(encoded);
}
