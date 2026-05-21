import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_CONFIG_PATH = join(process.cwd(), 'smart-home.commands.json');

export async function handleSmartHomeIntent(text) {
  if (process.env.SMART_HOME_ENABLED !== 'true') {
    return { handled: false };
  }

  const command = await findCommand(text);
  if (!command) {
    return { handled: false };
  }

  await callHomeAssistant(command);
  return {
    handled: true,
    answer: command.successText || ru('%D0%93%D0%BE%D1%82%D0%BE%D0%B2%D0%BE.')
  };
}

export async function listSmartHomeCommands() {
  const commands = await loadCommands();
  return commands.map(command => ({
    id: command.id,
    name: command.name,
    aliases: command.aliases || [],
    service: command.service,
    target: command.target || {},
    data: command.data || {}
  }));
}

export async function runSmartHomeCommand(id) {
  const commands = await loadCommands();
  const command = commands.find(item => item.id === id);
  if (!command) {
    throw new Error(`Smart home command not found: ${id}`);
  }

  await callHomeAssistant(command);
  return command.successText || ru('%D0%93%D0%BE%D1%82%D0%BE%D0%B2%D0%BE.');
}

async function findCommand(text) {
  const normalizedText = normalize(text);
  if (!normalizedText) {
    return null;
  }

  const commands = await loadCommands();
  return commands.find(command => {
    const aliases = [command.name, ...(command.aliases || [])].filter(Boolean);
    return aliases.some(alias => normalizedText.includes(normalize(alias)));
  }) || null;
}

async function loadCommands() {
  const configPath = process.env.SMART_HOME_COMMANDS_PATH || DEFAULT_CONFIG_PATH;
  if (!existsSync(configPath)) {
    return [];
  }

  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (!Array.isArray(config.commands)) {
    throw new Error('smart-home.commands.json must contain a "commands" array');
  }

  return config.commands;
}

async function callHomeAssistant(command) {
  const baseUrl = (process.env.HOME_ASSISTANT_URL || '').replace(/\/$/, '');
  const token = process.env.HOME_ASSISTANT_TOKEN || '';

  if (!baseUrl || !token) {
    throw new Error('HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN are required');
  }

  const [domain, service] = String(command.service || '').split('.');
  if (!domain || !service) {
    throw new Error(`Invalid Home Assistant service: ${command.service}`);
  }

  const response = await fetch(`${baseUrl}/api/services/${domain}/${service}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      ...(command.target ? { target: command.target } : {}),
      ...(command.data || {})
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Home Assistant failed: ${response.status} ${body}`);
  }
}

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ru(encoded) {
  return decodeURIComponent(encoded);
}
