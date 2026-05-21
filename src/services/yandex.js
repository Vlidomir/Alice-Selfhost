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
  return {
    version: '1.0',
    response: {
      text,
      tts: text,
      end_session: false
    }
  };
}
