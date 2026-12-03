import { appendFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { z } from 'zod';
import { buildAssetManifest, reconcileRelease, releaseAssets } from './deliver-release-assets.mjs';
import {
  findReleaseByTag,
  readReleaseById,
  updateReleaseById,
  uploadReleaseAssets,
} from './github-release-api.mjs';
import { gh, Release, releaseStatus, ReleaseTag, repository } from './release-candidate.mjs';
import { git, HashSchema } from './release-source.mjs';

const candidateTrailerPrefix = /^AGM-Release-Candidate:\s/mu;
const generatedNotesSchema = z.object({ body: z.string().nullable().optional() });

export function planTagRelease({ tag, sourceSha, commitMessage }) {
  const validTag = ReleaseTag.parse(tag);
  const validSha = HashSchema.parse(sourceSha);
  const prerelease = Boolean(semver.prerelease(validTag));
  const shouldRelease = !candidateTrailerPrefix.test(commitMessage);

  return {
    shouldRelease,
    tag: validTag,
    version: validTag.slice(1),
    source: validSha,
    prerelease,
  };
}

export function ensureTagDraftRelease(
  { tag, prerelease, notesPath },
  client = {
    find: findReleaseByTag,
    readById: readReleaseById,
    request: gh,
  },
) {
  const existing = client.find(tag);
  if (existing) {
    if (releaseStatus(existing) === 'abandoned') {
      throw new Error(`Release ${tag} has been abandoned`);
    }
    if (existing.prerelease !== prerelease) {
      throw new Error(
        `GitHub Release ID ${existing.id} for ${tag} has the wrong prerelease status`,
      );
    }
    return existing;
  }

  let notes = `Release ${tag}`;
  try {
    const generated = generatedNotesSchema.parse(
      JSON.parse(
        client.request([
          'api',
          '--method',
          'POST',
          `repos/${repository()}/releases/generate-notes`,
          '-f',
          `tag_name=${tag}`,
        ]),
      ),
    );
    if (generated.body?.trim()) {
      notes = generated.body.trimEnd();
    }
  } catch {
    // Fall back to a minimal title when automated note generation is unavailable.
  }

  writeFileSync(notesPath, notes);
  const created = Release.parse(
    JSON.parse(
      client.request([
        'api',
        '--method',
        'POST',
        `repos/${repository()}/releases`,
        '-f',
        `tag_name=${tag}`,
        '-f',
        `name=${tag}`,
        '-F',
        `body=@${notesPath}`,
        '-F',
        'draft=true',
        '-F',
        `prerelease=${prerelease}`,
      ]),
    ),
  );
  if (!created.draft) {
    throw new Error(`New GitHub Release ID ${created.id} for ${tag} is not a draft`);
  }

  const release = client.readById(created.id);
  if (release.tag_name !== tag) {
    throw new Error(`GitHub Release ID ${release.id} has tag ${release.tag_name}, expected ${tag}`);
  }
  if (releaseStatus(release) === 'abandoned') {
    throw new Error(`Release ${tag} has been abandoned`);
  }
  if (release.prerelease !== prerelease) {
    throw new Error(`GitHub Release ID ${release.id} for ${tag} has the wrong prerelease status`);
  }
  if (!release.draft) {
    throw new Error(`New GitHub Release ID ${release.id} for ${tag} is not a draft`);
  }

  return release;
}

export async function publishTagRelease({ sourceDir, tag, sourceSha }) {
  const validTag = ReleaseTag.parse(tag);
  HashSchema.parse(sourceSha);
  const prerelease = Boolean(semver.prerelease(validTag));
  const temp = await mkdtemp(path.join(tmpdir(), 'agm-tag-release-'));

  try {
    const notesPath = path.join(temp, 'release-notes.md');
    const release = ensureTagDraftRelease({ tag: validTag, prerelease, notesPath });
    const expected = await buildAssetManifest({ sourceDir, release, candidate: null, temp });
    reconcileRelease(
      { release, expected, mode: 'publish' },
      {
        release: () => readReleaseById(release.id),
        assets: () => releaseAssets(release.id),
        upload: (pending, allowReplace, remote) =>
          uploadReleaseAssets(release, pending, allowReplace, remote),
        publish: () =>
          updateReleaseById(release.id, ['-F', 'draft=false', '-f', `make_latest=${!prerelease}`]),
      },
    );
    console.log(`Verified and published ${expected.length} GitHub Release assets for ${validTag}`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

function writePlanOutput(plan) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    throw new Error('GITHUB_OUTPUT is required');
  }
  appendFileSync(
    outputPath,
    [
      `should_release=${plan.shouldRelease}`,
      `source=${plan.source}`,
      `version=${plan.version}`,
      `tag=${plan.tag}`,
      `prerelease=${plan.prerelease}`,
      '',
    ].join('\n'),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'plan') {
    const cwd = process.cwd();
    const tag = ReleaseTag.parse(process.env.RELEASE_TAG?.trim() ?? '');
    const sourceSha = git(cwd, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`]);
    const commitMessage = git(cwd, ['log', '-1', '--format=%B', sourceSha]);
    writePlanOutput(planTagRelease({ tag, sourceSha, commitMessage }));
  } else if (command === 'publish') {
    const [sourceDir, tag, sourceSha] = args;
    if (!sourceDir || !tag || !sourceSha) {
      throw new Error(
        'Usage: publish-tag-release.mjs publish <sourceDir> <releaseTag> <sourceSha>',
      );
    }
    await publishTagRelease({ sourceDir, tag, sourceSha });
  } else {
    throw new Error('Expected plan or publish');
  }
}
