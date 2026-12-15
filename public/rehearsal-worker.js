import { parse } from './csv-sync.js';
import { previewText } from './preflight.js';

// Keep the full input and all matching evidence in this short-lived worker.
self.onmessage = async ({ data: file }) => {
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    const format = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'jsonl';
    self.postMessage(previewText(raw, format, parse));
  } catch {
    self.postMessage({ errors: ['无法检查，请确认文件可读并已另存为 UTF-8。'] });
  }
};
