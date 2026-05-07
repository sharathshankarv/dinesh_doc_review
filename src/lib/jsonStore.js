import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { getDataDir } from '@/lib/fileStorage';

const DATA_DIR = getDataDir();

export function dataFile(name) {
  return path.join(DATA_DIR, name);
}

export async function ensureDataDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

export async function readJson(filePath, fallbackValue) {
  try {
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return fallbackValue;
  }
}

export async function writeJson(filePath, value) {
  await ensureDataDir();
  await writeFile(filePath, JSON.stringify(value, null, 2));
}
