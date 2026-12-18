#!/usr/bin/env node
/*
 * One GitX tool from the command line, for an agent whose MCP connection is
 * missing (t-bb78da7724). The server is a stdio process that needs nothing
 * already running, so this starts it, makes one call and stops it. Recording
 * through here keeps every check and stamp of gitx_thought_record; a thought
 * file written by hand has none (t-b6dac8849d).
 *
 *   node mcp/call.js                                  the tools, one line each
 *   node mcp/call.js gitx_search                      what a tool takes
 *   node mcp/call.js gitx_search query="backup view" lens=why,where
 *   node mcp/call.js gitx_thought_record args.json    arguments from a file
 *   node mcp/call.js gitx_thought_record -            arguments from stdin
 *
 * cwd is the folder it is run in unless given. Each run is its own session:
 * add and drop, which refine the question before, have nothing to refine.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js');
const TIMEOUT = 120000;

function fail(message) { console.error(message); process.exit(2); }

/* key=value becomes what the tool's schema says it takes, so a list is
 * lens=why,where and no shell has to carry JSON quotes. */
function coerce(tool, key, value) {
  const schema = (tool.inputSchema.properties || {})[key];
  if (!schema) fail(tool.name + ' does not take "' + key + '". It takes: ' + Object.keys(tool.inputSchema.properties || {}).join(', '));
  if (/^\s*[[{]/.test(value)) { try { return JSON.parse(value); } catch (err) { fail(key + ' is not valid JSON: ' + err.message); } }
  if (schema.type === 'array') return value.split(',').map((x) => x.trim()).filter(Boolean);
  if (schema.type === 'number') return Number(value);
  if (schema.type === 'boolean') return value === 'true';
  return value;
}

function argumentsFor(tool, rest) {
  let args = {};
  for (const item of rest) {
    const eq = item.match(/^([a-z_]+)=([\s\S]*)$/);
    if (eq) { args[eq[1]] = coerce(tool, eq[1], eq[2]); continue; }
    let text;
    try { text = fs.readFileSync(item === '-' ? 0 : item, 'utf8').replace(/^\uFEFF/, ''); } catch (err) { fail('Expected key=value, a JSON file or -: ' + err.message); }
    try { args = { ...args, ...JSON.parse(text) }; } catch (err) { fail((item === '-' ? 'stdin' : item) + ' is not valid JSON: ' + err.message); }
  }
  if (!args.cwd && (tool.inputSchema.properties || {}).cwd) args.cwd = process.cwd();
  return args;
}

const [name, ...rest] = process.argv.slice(2);
const server = spawn(process.execPath, [SERVER], {
  cwd: process.cwd(), windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
  env: { GITX_LENS: '1', GITX_V31: '1', GITX_AGENT_NAME: 'command line', GITX_BROKER_AUTOSTART: '0', ...process.env },
});
const timer = setTimeout(() => { server.kill(); fail('GitX did not answer in ' + TIMEOUT / 1000 + ' s.'); }, TIMEOUT);
const send = (id, method, params) => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
function done(text, code = 0) {
  clearTimeout(timer);
  process.exitCode = code;
  process.stdout.write(text + '\n', () => server.kill());
}

let buffer = '';
server.stdout.setEncoding('utf8');
server.stdout.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
    let message;
    try { message = JSON.parse(line); } catch (_) { continue; }
    if (message.id === 1) send(2, 'tools/list', {});
    else if (message.id === 2) {
      const tools = message.result.tools;
      if (!name) { done(tools.map((t) => t.name + ' - ' + t.description.split(/[.:] /)[0]).join('\n')); continue; }
      const tool = tools.find((t) => t.name === name);
      if (!tool) { server.kill(); fail('No tool "' + name + '". Run with no arguments for the list.'); }
      if (!rest.length && (tool.inputSchema.required || []).length + (name === 'gitx_search' ? 1 : 0)) {
        done(tool.description + '\n\n' + JSON.stringify(tool.inputSchema, null, 2)); continue;
      }
      send(3, 'tools/call', { name, arguments: argumentsFor(tool, rest) });
    } else if (message.id === 3) {
      const result = message.result || {};
      const text = message.error ? message.error.message : (result.content || []).map((c) => c.text || '').join('\n');
      done(text, message.error || result.isError ? 1 : 0);
    }
  }
});
send(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'gitx-call', version: '1' } });
