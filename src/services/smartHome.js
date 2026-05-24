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
    answer: getCommandSuccessText(command)
  };
}

export async function listSmartHomeCommands() {
  const commands = await loadCommands();
  return commands.map(command => ({
    id: command.id,
    name: command.name,
    aliases: command.aliases || [],
    patterns: command.patterns || [],
    service: command.service,
    target: command.target || {},
    data: command.data || {}
  }));
}

export async function getSmartHomeCommandCatalog() {
  const commands = await loadCommands();
  return commands.map(command => ({
    id: command.id,
    name: command.name,
    aliases: command.aliases || [],
    patterns: command.patterns || []
  }));
}

export async function runSmartHomeCommand(id) {
  const commands = await loadCommands();
  const command = commands.find(item => item.id === id);
  if (!command) {
    throw new Error(`Smart home command not found: ${id}`);
  }

  await callHomeAssistant(command);
  return getCommandSuccessText(command);
}

async function findCommand(text) {
  const normalizedText = normalize(text);
  if (!normalizedText) {
    return null;
  }

  const commands = await loadCommands();
  for (const command of commands) {
    const rendered = tryMatchPattern(command, text);
    if (rendered) {
      return rendered;
    }

    const aliases = [command.name, ...(command.aliases || [])].filter(Boolean);
    if (aliases.some(alias => normalizedText.includes(normalize(alias)))) {
      return command;
    }
  }

  return null;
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

  const targetEntityId = command.target?.entity_id;
  const body = {
    ...(command.target && !shouldFlattenEntityId(domain) ? { target: command.target } : {}),
    ...(targetEntityId && shouldFlattenEntityId(domain) ? { entity_id: targetEntityId } : {}),
    ...(command.data || {})
  };

  const response = await fetch(`${baseUrl}/api/services/${domain}/${service}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Home Assistant failed: ${response.status} ${body}`);
  }
}

function shouldFlattenEntityId(domain) {
  return domain === 'androidtv' || domain === 'media_player';
}

function getCommandSuccessText(command) {
  return Object.hasOwn(command, 'successText')
    ? String(command.successText ?? '')
    : ru('%D0%93%D0%BE%D1%82%D0%BE%D0%B2%D0%BE.');
}

function tryMatchPattern(command, text) {
  for (const pattern of command.patterns || []) {
    const variables = extractPatternVariables(pattern, text);
    if (variables) {
      return renderValue(command, variables);
    }
  }

  return null;
}

function extractPatternVariables(pattern, text) {
  const compactText = compactSpaces(text);
  const source = escapeRegExp(compactSpaces(pattern))
    .replace(/\\\{([a-zA-Z0-9_]+)\\\}/g, (_, name) => `(?<${name}>.+?)`)
    .replace(/\s+/g, '\\s+');
  const match = compactText.match(new RegExp(`^${source}$`, 'iu'));
  if (!match?.groups) {
    return null;
  }

  const variables = {};
  for (const [name, value] of Object.entries(match.groups)) {
    variables[name] = compactSpaces(value);
  }

  return variables;
}

function renderValue(value, variables) {
  if (typeof value === 'string') {
    return value.replace(/\{([a-zA-Z0-9_]+)(?:\|([a-zA-Z0-9_]+))?\}/g, (_, name, filter) => {
      const raw = variables[name] ?? '';
      return applyFilter(raw, filter);
    });
  }

  if (Array.isArray(value)) {
    return value.map(item => renderValue(item, variables));
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, renderValue(nestedValue, variables)])
    );
  }

  return value;
}

function applyFilter(value, filter) {
  switch (filter) {
    case 'urlencode':
      return encodeURIComponent(value);
    case 'lower':
      return value.toLowerCase();
    default:
      return value;
  }
}

function normalize(text) {
  return compactSpaces(String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' '));
}

function compactSpaces(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ru(encoded) {
  return decodeURIComponent(encoded);
}
