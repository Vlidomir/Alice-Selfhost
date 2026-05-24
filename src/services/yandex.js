export function extractYandexText(payload) {
  const request = payload?.request || {};

  return String(
    request.command ||
    request.original_utterance ||
    request.nlu?.tokens?.join(' ') ||
    ''
  ).trim();
}

export function isNewSession(payload) {
  return Boolean(payload?.session?.new);
}

export function yandexImmediateResponse(text) {
  const safeText = text === '' ? ' ' : text;
  return {
    version: '1.0',
    response: {
      text: safeText,
      tts: safeText,
      end_session: false
    }
  };
}
