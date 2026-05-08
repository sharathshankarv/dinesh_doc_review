import { NextResponse } from 'next/server';
import { readFile, writeFile, mkdir } from 'fs/promises';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { getDataDir } from '@/lib/fileStorage';

const DATA_DIR = getDataDir();
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');

async function ensureDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

async function getComments() {
  try {
    const data = await readFile(COMMENTS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function saveComments(comments) {
  await ensureDir();
  await writeFile(COMMENTS_FILE, JSON.stringify(comments, null, 2));
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const annotationId = searchParams.get('annotationId');
    const documentId = searchParams.get('documentId');

    let comments = await getComments();

    if (annotationId) {
      comments = comments.filter((c) => c.annotationId === annotationId);
    }

    if (documentId) {
      comments = comments.filter((c) => c.documentId === documentId);
    }

    return NextResponse.json(comments);
  } catch (error) {
    console.error('Error fetching comments:', error);
    return NextResponse.json({ error: 'Failed to fetch comments' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const { annotationId, documentId, author, text, authorColor } = body;

    if (!annotationId || !text || !author) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const comment = {
      id: uuidv4(),
      annotationId,
      documentId: documentId || '',
      author,
      authorColor: authorColor || '#6366f1',
      text,
      createdAt: new Date().toISOString(),
    };

    const comments = await getComments();
    comments.push(comment);
    await saveComments(comments);

    return NextResponse.json(comment, { status: 201 });
  } catch (error) {
    console.error('Error creating comment:', error);
    return NextResponse.json({ error: 'Failed to create comment' }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();
    const { id, text } = body;
    if (!id || !text?.trim()) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const comments = await getComments();
    const index = comments.findIndex((c) => c.id === id);
    if (index === -1) {
      return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
    }

    comments[index] = {
      ...comments[index],
      text: text.trim(),
      updatedAt: new Date().toISOString(),
    };
    console.log('[comments.patch] Updated comment', {
      id: comments[index].id,
      annotationId: comments[index].annotationId,
      documentId: comments[index].documentId,
      author: comments[index].author,
      textPreview: String(comments[index].text || '').slice(0, 160),
      source: comments[index].source || 'system',
    });
    await saveComments(comments);
    return NextResponse.json(comments[index]);
  } catch (error) {
    console.error('Error updating comment:', error);
    return NextResponse.json({ error: 'Failed to update comment' }, { status: 500 });
  }
}
