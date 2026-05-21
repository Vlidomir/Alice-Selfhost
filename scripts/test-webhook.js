const payload = {
  meta: {
    locale: 'ru-RU',
    timezone: 'Asia/Yekaterinburg',
    client_id: 'local-test'
  },
  request: {
    command: 'привет, проверь голосовой ответ',
    original_utterance: 'привет, проверь голосовой ответ',
    type: 'SimpleUtterance',
    nlu: { tokens: ['привет', 'проверь', 'голосовой', 'ответ'] }
  },
  session: {
    new: false,
    message_id: 1,
    session_id: 'local-test-session',
    skill_id: 'local-test-skill',
    user_id: 'local-test-user'
  },
  version: '1.0'
};

const response = await fetch('http://127.0.0.1:3030/yandex-webhook', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload)
});

console.log(response.status, await response.text());
