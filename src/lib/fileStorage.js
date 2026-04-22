import path from 'path';

const cwd = process.cwd();

/**
 * Optional persisted storage root (e.g. Render disk mount).
 * When set, uploads, reviewed exports, and JSON data live under this tree:
 *   $STORAGE_ROOT/uploads
 *   $STORAGE_ROOT/reviewed
 *   $STORAGE_ROOT/data
 * When unset, defaults match local dev: public/uploads, public/reviewed, ./data
 */
export function getStorageRootResolved() {
  const raw = process.env.STORAGE_ROOT;
  if (raw && String(raw).trim()) return path.resolve(String(raw).trim());
  return null;
}

export function getUploadsDir() {
  const root = getStorageRootResolved();
  if (root) return path.join(root, 'uploads');
  return path.join(cwd, 'public', 'uploads');
}

export function getReviewedDir() {
  const root = getStorageRootResolved();
  if (root) return path.join(root, 'reviewed');
  return path.join(cwd, 'public', 'reviewed');
}

export function getDataDir() {
  const root = getStorageRootResolved();
  if (root) return path.join(root, 'data');
  return path.join(cwd, 'data');
}
