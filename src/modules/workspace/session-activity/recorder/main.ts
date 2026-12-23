import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { decodeLiveCapture, liveSnapshotForCapture, recorderEvent } from './capture';
import {
  inputByteLimit,
  liveSnapshotByteLimit,
  liveSnapshotFilename,
  liveSnapshotSchema,
  type LiveSnapshot,
} from './snapshot';

async function readPayload(): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    length += bytes.byteLength;
    if (length <= inputByteLimit) {
      chunks.push(bytes);
    }
  }
  if (length === 0 || length > inputByteLimit) {
    return null;
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function readPreviousSnapshot(filename: string): LiveSnapshot | null {
  let fd: number | undefined;
  try {
    const diskEntry = lstatSync(filename);
    if (!diskEntry.isFile() || diskEntry.size > liveSnapshotByteLimit) {
      return null;
    }
    fd = openSync(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (
      opened.size > liveSnapshotByteLimit ||
      !opened.isFile() ||
      opened.ino !== diskEntry.ino ||
      opened.dev !== diskEntry.dev
    ) {
      return null;
    }
    const buffer = Buffer.alloc(opened.size + 1);
    const length = readSync(fd, buffer);
    if (length !== opened.size) {
      return null;
    }
    return liveSnapshotSchema.parse(JSON.parse(buffer.toString('utf8', 0, length)));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
}

function storeSnapshot(spool: string, filename: string, snapshot: LiveSnapshot): void {
  let document = JSON.stringify(snapshot);
  if (Buffer.byteLength(document) > liveSnapshotByteLimit) {
    document = JSON.stringify({ ...snapshot, subagents: null });
  }
  const temporary = join(spool, '.' + randomUUID() + '.tmp');
  const fd = openSync(temporary, 'wx', 0o600);
  let moved = false;
  try {
    try {
      writeFileSync(fd, document);
    } finally {
      closeSync(fd);
    }
    if ((readPreviousSnapshot(filename)?.updatedAt ?? 0) <= snapshot.updatedAt) {
      renameSync(temporary, filename);
      moved = true;
    }
  } finally {
    if (!moved) {
      unlinkSync(temporary);
    }
  }
}

async function record(event: string | undefined, spool: string | undefined): Promise<void> {
  const command = recorderEvent.safeParse(event);
  if (!command.success) {
    return;
  }
  const capture = decodeLiveCapture(command.data, await readPayload());
  if (!capture || !spool || !isAbsolute(spool) || !lstatSync(spool).isDirectory()) {
    return;
  }
  const now = Date.now();
  const filename = join(spool, liveSnapshotFilename(capture));
  const previous = readPreviousSnapshot(filename);
  storeSnapshot(spool, filename, liveSnapshotForCapture(capture, previous, now));
}

function acknowledge(event: string | undefined): void {
  switch (event) {
    case 'PreToolUse':
      process.stdout.write('{"decision":"allow"}\n');
      break;
    case 'Stop':
      process.stdout.write('{"decision":"stop"}\n');
      break;
    case 'statusLine':
      break;
    default:
      process.stdout.write('{}\n');
  }
}

const [, , event, spool] = process.argv;
try {
  await record(event, spool);
} catch {
  // A recorder failure must leave the client's hook lifecycle unaffected.
} finally {
  acknowledge(event);
}
