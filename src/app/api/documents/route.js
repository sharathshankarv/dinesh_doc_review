import { NextResponse } from 'next/server';
import { readFile, mkdir } from 'fs/promises';
import path from 'path';
import { getDataDir } from '@/lib/fileStorage';

const DATA_DIR = getDataDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');

async function getDocuments() {
  try {
    await mkdir(DATA_DIR, { recursive: true });
    const data = await readFile(DOCUMENTS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

export async function GET() {
  try {
    const docs = await getDocuments();
    return NextResponse.json(docs);
  } catch (error) {
    console.error('Error fetching documents:', error);
    return NextResponse.json({ error: 'Failed to fetch documents' }, { status: 500 });
  }
}
