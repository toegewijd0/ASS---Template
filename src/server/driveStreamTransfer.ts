import { Readable, Transform } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import {
  inferMimeTypeFromFilename,
  normalizeMimeType,
  resolveTargetFilename,
} from '../utils/fileMetadata.ts';
import { fetchWithSafeRedirects, type DnsLookupFn } from './urlSafety.ts';

export const DEFAULT_RAW_DRIVE_PATH = 'ai/ai_video_pipeline/raw';

export interface ServerTransferProgress {
  stage: 'fetching' | 'resolving_folder' | 'streaming';
  message: string;
  bytesTransferred: number;
  totalBytes: number | null;
  percent: number | null;
  filename?: string;
  mimeType?: string;
  folderName?: string;
}

export interface ServerTransferResult {
  fileId: string;
  filename: string;
  sizeBytes: number;
  mimeType: string;
  folderName: string;
  folderId: string | null;
  webViewLink: string;
}

function escapeDriveQuery(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Finds or creates a nested folder path in Google Drive (e.g. `ai/ai_video_pipeline/raw`).
 * Each segment is resolved strictly under its parent folder ID, creating missing segments.
 */
export async function findOrCreateFolderPathOnDrive(
  accessToken: string,
  folderPath: string,
  signal?: AbortSignal,
): Promise<{ id: string; path: string; createdCount: number } | null> {
  const segments = folderPath
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..');
  if (segments.length === 0) return null;

  let parentId = 'root';
  let createdCount = 0;

  for (const segment of segments) {
    const q = `name = '${escapeDriveQuery(segment)}' and mimeType = 'application/vnd.google-apps.folder' and '${escapeDriveQuery(parentId)}' in parents and trashed = false`;
    const listUrl = `https://www.googleapis.com/drive/v3/files?${new URLSearchParams({
      q,
      fields: 'files(id,name)',
      spaces: 'drive',
      pageSize: '1',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    }).toString()}`;

    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
    if (listRes.status === 401) {
      const err = new Error('Google Drive session expired. Please sign in with Google again.') as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    if (!listRes.ok) {
      throw new Error(`Google Drive folder lookup failed for "${segment}" (HTTP ${listRes.status}).`);
    }
    const listData = (await listRes.json()) as { files?: Array<{ id?: string; name?: string }> };
    const existingId = listData.files?.[0]?.id;
    if (existingId) {
      parentId = existingId;
      continue;
    }

    const createRes = await fetch(
      'https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: segment,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId],
        }),
        signal,
      },
    );
    if (!createRes.ok) {
      const txt = await createRes.text().catch(() => '');
      throw new Error(`Failed to create Drive folder "${segment}" (HTTP ${createRes.status}): ${txt.slice(0, 160)}`);
    }
    const created = (await createRes.json()) as { id?: string };
    if (!created.id) {
      throw new Error(`Google Drive did not return an ID when creating "${segment}".`);
    }
    parentId = created.id;
    createdCount += 1;
  }

  return { id: parentId, path: segments.join('/'), createdCount };
}

/**
 * Streams a remote URL directly to Google Drive using a resumable upload session
 * so large video files stream chunk-by-chunk with live byte progress and zero disk buffering.
 */
export async function streamRemoteUrlToDrive(params: {
  url: string;
  fileName?: string;
  folderPath?: string;
  accessToken: string;
  signal?: AbortSignal;
  onProgress?: (event: ServerTransferProgress) => void;
  fetchImpl?: typeof fetch;
  lookupFn?: DnsLookupFn;
}): Promise<ServerTransferResult> {
  const targetPath = (params.folderPath ?? DEFAULT_RAW_DRIVE_PATH).trim() || DEFAULT_RAW_DRIVE_PATH;

  params.onProgress?.({
    stage: 'fetching',
    message: 'Connecting to remote URL on server...',
    bytesTransferred: 0,
    totalBytes: null,
    percent: null,
    folderName: targetPath,
  });

  const { response, finalUrl } = await fetchWithSafeRedirects(params.url, {
    signal: params.signal,
    fetchImpl: params.fetchImpl,
    lookupFn: params.lookupFn,
  });

  if (!response.ok || !response.body) {
    throw new Error(`Remote server returned HTTP ${response.status} while fetching file.`);
  }

  const contentTypeHeader = response.headers.get('content-type');
  const contentDisposition = response.headers.get('content-disposition');
  const contentLengthRaw = response.headers.get('content-length');
  const parsedLen = contentLengthRaw ? Number.parseInt(contentLengthRaw, 10) : NaN;
  const totalBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null;

  const resolvedFilename = resolveTargetFilename({
    customFilename: params.fileName,
    contentDisposition,
    url: finalUrl,
    mimeType: contentTypeHeader,
  });
  const normalizedHeaderMime = normalizeMimeType(contentTypeHeader);
  const resolvedMime =
    normalizedHeaderMime !== 'application/octet-stream'
      ? normalizedHeaderMime
      : inferMimeTypeFromFilename(resolvedFilename);

  params.onProgress?.({
    stage: 'resolving_folder',
    message: `Ensuring Drive path "${targetPath}" exists...`,
    bytesTransferred: 0,
    totalBytes,
    percent: 0,
    filename: resolvedFilename,
    mimeType: resolvedMime,
    folderName: targetPath,
  });

  const folder = await findOrCreateFolderPathOnDrive(params.accessToken, targetPath, params.signal);
  const effectiveFolderName = folder?.path || 'My Drive';

  // Initiate Google Drive resumable upload session
  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': resolvedMime,
        ...(totalBytes !== null ? { 'X-Upload-Content-Length': String(totalBytes) } : {}),
      },
      body: JSON.stringify({
        name: resolvedFilename,
        ...(folder?.id ? { parents: [folder.id] } : {}),
      }),
      signal: params.signal,
    },
  );
  if (initRes.status === 401) {
    const err = new Error('Google Drive session expired. Please sign in with Google again.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  if (!initRes.ok) {
    const txt = await initRes.text().catch(() => '');
    throw new Error(`Could not start Drive upload session (HTTP ${initRes.status}): ${txt.slice(0, 180)}`);
  }
  const sessionUrl = initRes.headers.get('location');
  if (!sessionUrl) {
    throw new Error('Google Drive did not return a resumable upload session URL.');
  }

  let bytesTransferred = 0;
  let lastEmitAt = 0;
  let lastEmitBytes = 0;
  const emitProgress = (force: boolean) => {
    const now = Date.now();
    if (!force && now - lastEmitAt < 180 && bytesTransferred - lastEmitBytes < 262144) {
      return;
    }
    lastEmitAt = now;
    lastEmitBytes = bytesTransferred;
    const percent =
      totalBytes !== null ? Math.min(99, Math.round((bytesTransferred / totalBytes) * 100)) : null;
    params.onProgress?.({
      stage: 'streaming',
      message: `Streaming directly to ${effectiveFolderName}...`,
      bytesTransferred,
      totalBytes,
      percent,
      filename: resolvedFilename,
      mimeType: resolvedMime,
      folderName: effectiveFolderName,
    });
  };
  emitProgress(true);

  const sourceStream = Readable.fromWeb(response.body as unknown as WebReadableStream);
  const countingStream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytesTransferred += chunk.length;
      emitProgress(false);
      callback(null, chunk);
    },
  });

  if (params.signal) {
    const onAbort = () => {
      const abortErr = new Error('Transfer was cancelled.');
      abortErr.name = 'AbortError';
      sourceStream.destroy(abortErr);
      countingStream.destroy(abortErr);
    };
    if (params.signal.aborted) onAbort();
    else params.signal.addEventListener('abort', onAbort, { once: true });
  }

  const pipedStream = sourceStream.pipe(countingStream);
  const uploadWebStream = Readable.toWeb(pipedStream) as unknown as BodyInit;

  const uploadRes = await fetch(sessionUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': resolvedMime,
      ...(totalBytes !== null ? { 'Content-Length': String(totalBytes) } : {}),
    },
    body: uploadWebStream,
    // Node fetch requires duplex: 'half' when sending a ReadableStream body
    duplex: 'half',
    signal: params.signal,
  } as RequestInit);

  if (!uploadRes.ok) {
    const txt = await uploadRes.text().catch(() => '');
    throw new Error(`Drive streaming upload failed (HTTP ${uploadRes.status}): ${txt.slice(0, 200)}`);
  }

  const created = (await uploadRes.json()) as {
    id?: string;
    name?: string;
    size?: string;
    mimeType?: string;
    webViewLink?: string;
  };
  if (!created.id) {
    throw new Error('Google Drive did not return a file ID after streaming upload.');
  }
  const finalSize = Number.parseInt(created.size ?? String(bytesTransferred), 10) || bytesTransferred;
  const finalMime = created.mimeType || resolvedMime;
  const webViewLink = created.webViewLink || `https://drive.google.com/file/d/${created.id}/view`;

  params.onProgress?.({
    stage: 'streaming',
    message: 'Stream complete.',
    bytesTransferred: finalSize,
    totalBytes: totalBytes ?? finalSize,
    percent: 100,
    filename: created.name || resolvedFilename,
    mimeType: finalMime,
    folderName: effectiveFolderName,
  });

  return {
    fileId: created.id,
    filename: created.name || resolvedFilename,
    sizeBytes: finalSize,
    mimeType: finalMime,
    folderName: effectiveFolderName,
    folderId: folder?.id ?? null,
    webViewLink,
  };
}
