import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceProfileRepo } from '@/modules/workspace/persistence/workspace-profile-repo';
import { WorkspaceProfileNotFoundError, WorkspaceValidationError } from '@/modules/workspace/types';
import { workspaceProfiles } from '@/shared/persistence/database/schema';
import { getProfilesBaseDir } from '@/shared/platform/paths';
import legacyWorkspaceSchema from '../fixtures/workspace-profiles/v1-schema.sql?raw';

const fixturePaths = vi.hoisted(() => ({ root: '' }));
const legacyWorkspaceProfiles = sqliteTable('workspace_profiles', {
  id: text('id').notNull(),
  name: text('name').notNull(),
  accountId: text('account_id').notNull(),
  projectPath: text('project_path').notNull(),
  userDataDir: text('user_data_dir').notNull(),
  createdAt: integer('created_at').notNull(),
});

// Keep filesystem effects in this fixture while retaining production profile-ID validation.
vi.mock('@/shared/platform/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/platform/paths')>();
  return {
    ...actual,
    getProfilesBaseDir: () => path.join(fixturePaths.root, 'profiles'),
    getProfileUserDataDir: (profileId: string) =>
      path.join(
        fixturePaths.root,
        'profiles',
        path.basename(actual.getProfileUserDataDir(profileId, { isWsl: false })),
      ),
  };
});

// Un-mock better-sqlite3 for genuine SQLite persistence
vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});

describe('Workspace Profile Persistence (R1) - Genuine Repository Tests', () => {
  let tempDir: string;
  let testDbPath: string;
  let baseProfilesDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-repo-test-'));
    fixturePaths.root = tempDir;
    testDbPath = path.join(tempDir, 'cloud_accounts.db');
    baseProfilesDir = getProfilesBaseDir();

    WorkspaceProfileRepo.setDatabasePath(testDbPath);
  });

  afterEach(() => {
    WorkspaceProfileRepo.setDatabasePath(null);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
    vi.restoreAllMocks();
  });

  it('initializes Workspace in a fresh database without creating Cloud Account tables', async () => {
    const freshDbPath = path.join(tempDir, 'fresh', 'cloud_accounts.db');
    const options = { dbPath: freshDbPath };
    const profile = await WorkspaceProfileRepo.createProfile(
      { name: 'Fresh workspace', accountId: 'account-101', projectPath: tempDir },
      options,
    );

    expect(await WorkspaceProfileRepo.listProfiles(options)).toEqual([profile]);
    expect(await WorkspaceProfileRepo.listProfiles()).toEqual([]);

    const db = new Database(freshDbPath, { readonly: true, fileMustExist: true });
    try {
      expect(db.pragma('table_info(accounts)')).toEqual([]);
      expect(db.pragma('index_list(workspace_profiles)')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'idx_workspace_profiles_account_id' }),
          expect.objectContaining({ name: 'idx_workspace_profiles_created_at' }),
        ]),
      );
    } finally {
      db.close();
    }
  });

  it('opens a legacy profile and persists a launch timestamp in the same database', async () => {
    const legacyProfile = {
      id: crypto.randomUUID(),
      name: 'Saved workspace',
      accountId: 'account-101',
      projectPath: tempDir,
      userDataDir: path.join(baseProfilesDir, 'saved'),
      createdAt: 1_700_000_000_000,
    };
    const db = new Database(testDbPath);
    try {
      const orm = drizzle(db);
      orm.run(legacyWorkspaceSchema);
      orm.insert(legacyWorkspaceProfiles).values(legacyProfile).run();
    } finally {
      db.close();
    }

    expect(await WorkspaceProfileRepo.getProfile(legacyProfile.id)).toEqual({
      ...legacyProfile,
      lastLaunchedAt: null,
    });

    const launchedAt = 1_700_000_001_000;
    await WorkspaceProfileRepo.updateLastLaunched(legacyProfile.id, launchedAt);
    expect(await WorkspaceProfileRepo.getProfile(legacyProfile.id)).toEqual({
      ...legacyProfile,
      lastLaunchedAt: launchedAt,
    });
  });

  it('closes the database if SQLite connection configuration fails', async () => {
    const failure = new Error('Synthetic SQLite configuration failure');
    const opened: Database.Database[] = [];
    const pragma = vi.spyOn(Database.prototype, 'pragma').mockImplementationOnce(function (
      this: Database.Database,
    ) {
      opened.push(this);
      throw failure;
    });
    try {
      await expect(WorkspaceProfileRepo.listProfiles()).rejects.toBe(failure);
      expect(opened.map((database) => database.open)).toEqual([false]);
    } finally {
      pragma.mockRestore();
      for (const database of opened) {
        if (database.open) {
          database.close();
        }
      }
    }
  });

  // =========================================================================
  // 1. WorkspaceProfileRepo.createProfile
  // =========================================================================
  describe('WorkspaceProfileRepo.createProfile', () => {
    it('creates a workspace profile with generated UUID and bootstraps storage directory', async () => {
      const created = await WorkspaceProfileRepo.createProfile({
        name: 'Alpha Project',
        accountId: 'account-101',
        projectPath: '/projects/alpha',
      });

      expect(created).toBeDefined();
      expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(created.name).toBe('Alpha Project');
      expect(created.accountId).toBe('account-101');
      expect(created.projectPath).toBe('/projects/alpha');
      expect(created.createdAt).toBeGreaterThan(0);
      expect(created.lastLaunchedAt).toBeNull();

      // Verify directory structure on disk
      const globalStorage = path.join(created.userDataDir, 'User', 'globalStorage');
      expect(fs.existsSync(globalStorage)).toBe(true);

      const db = new Database(testDbPath, { readonly: true, fileMustExist: true });
      try {
        const row = drizzle(db)
          .select()
          .from(workspaceProfiles)
          .where(eq(workspaceProfiles.id, created.id))
          .get();
        expect(row).toMatchObject({ name: 'Alpha Project', accountId: 'account-101' });
      } finally {
        db.close();
      }
    });

    it('creates profile with custom valid UUID', async () => {
      const customId = crypto.randomUUID();
      const created = await WorkspaceProfileRepo.createProfile(
        {
          name: 'Custom ID Project',
          accountId: 'account-101',
          projectPath: '/projects/custom',
        },
        { id: customId },
      );

      expect(created.id).toBe(customId);
    });

    it('rejects relative projectPath with WorkspaceValidationError', async () => {
      await expect(
        WorkspaceProfileRepo.createProfile({
          name: 'Invalid Path Project',
          accountId: 'account-101',
          projectPath: './relative/path',
        }),
      ).rejects.toThrow(WorkspaceValidationError);
    });

    it('rejects custom userDataDir that escapes base profiles directory', async () => {
      await expect(
        WorkspaceProfileRepo.createProfile(
          {
            name: 'Escaping Dir Project',
            accountId: 'account-101',
            projectPath: '/projects/escape',
          },
          { userDataDir: '/etc/unsafe-path' },
        ),
      ).rejects.toThrow(WorkspaceValidationError);
    });

    it('enforces UNIQUE constraint on duplicate UUID creation', async () => {
      const duplicateId = crypto.randomUUID();

      await WorkspaceProfileRepo.createProfile(
        {
          name: 'First Instance',
          accountId: 'account-101',
          projectPath: '/projects/p1',
        },
        { id: duplicateId },
      );

      await expect(
        WorkspaceProfileRepo.createProfile(
          {
            name: 'Duplicate Instance',
            accountId: 'account-101',
            projectPath: '/projects/p2',
          },
          { id: duplicateId },
        ),
      ).rejects.toThrow(/UNIQUE constraint failed/i);
    });

    it('rolls back bootstrapped directory on disk if insertion fails', async () => {
      const existingId = crypto.randomUUID();
      await WorkspaceProfileRepo.createProfile(
        {
          name: 'Existing Instance',
          accountId: 'account-101',
          projectPath: '/projects/existing',
        },
        { id: existingId },
      );

      // Attempt second creation with same ID but different userDataDir
      const failingUserDataDir = path.join(baseProfilesDir, crypto.randomUUID());

      await expect(
        WorkspaceProfileRepo.createProfile(
          {
            name: 'Failing Instance',
            accountId: 'account-101',
            projectPath: '/projects/fail',
          },
          { id: existingId, userDataDir: failingUserDataDir },
        ),
      ).rejects.toThrow();

      // The failing directory should be rolled back and cleaned up
      expect(fs.existsSync(failingUserDataDir)).toBe(false);
    });
  });

  // =========================================================================
  // 2. WorkspaceProfileRepo.getProfile
  // =========================================================================
  describe('WorkspaceProfileRepo.getProfile', () => {
    it('retrieves profile by ID accurately', async () => {
      const created = await WorkspaceProfileRepo.createProfile({
        name: 'Target Profile',
        accountId: 'account-101',
        projectPath: '/projects/target',
      });

      const fetched = await WorkspaceProfileRepo.getProfile(created.id);
      expect(fetched).not.toBeNull();
      expect(fetched!.id).toBe(created.id);
      expect(fetched!.name).toBe('Target Profile');
      expect(fetched!.accountId).toBe('account-101');
      expect(fetched!.projectPath).toBe('/projects/target');
    });

    it('returns null when profile does not exist', async () => {
      const fetched = await WorkspaceProfileRepo.getProfile(crypto.randomUUID());
      expect(fetched).toBeNull();
    });
  });

  // =========================================================================
  // 3. WorkspaceProfileRepo.listProfiles
  // =========================================================================
  describe('WorkspaceProfileRepo.listProfiles', () => {
    it('returns profiles sorted by creation timestamp descending', async () => {
      const p1 = await WorkspaceProfileRepo.createProfile({
        name: 'Profile 1',
        accountId: 'account-101',
        projectPath: '/projects/p1',
      });

      // Small delay to ensure timestamp progression
      await new Promise((r) => setTimeout(r, 10));

      const p2 = await WorkspaceProfileRepo.createProfile({
        name: 'Profile 2',
        accountId: 'account-101',
        projectPath: '/projects/p2',
      });

      const list = await WorkspaceProfileRepo.listProfiles();
      expect(list.length).toBe(2);
      expect(list[0].id).toBe(p2.id); // Newest first
      expect(list[1].id).toBe(p1.id);
    });

    it('quarantines corrupt rows and returns all valid profiles without crashing', async () => {
      const valid = await WorkspaceProfileRepo.createProfile({
        name: 'Healthy Profile',
        accountId: 'account-101',
        projectPath: '/projects/healthy',
      });

      const db = new Database(testDbPath, { fileMustExist: true });
      try {
        drizzle(db)
          .insert(workspaceProfiles)
          .values({
            id: 'corrupt-row-id',
            name: '',
            accountId: 'account-101',
            projectPath: '/projects/bad',
            userDataDir: '/tmp/bad',
            createdAt: 1_700_000_000,
            lastLaunchedAt: null,
          })
          .run();
      } finally {
        db.close();
      }

      const list = await WorkspaceProfileRepo.listProfiles();
      // Must NOT throw, and must return the 1 healthy profile
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe(valid.id);
      expect(list[0].name).toBe('Healthy Profile');
    });
  });

  // =========================================================================
  // 4. WorkspaceProfileRepo.updateProfile
  // =========================================================================
  describe('WorkspaceProfileRepo.updateProfile', () => {
    it('updates mutable fields atomically', async () => {
      const created = await WorkspaceProfileRepo.createProfile({
        name: 'Initial Name',
        accountId: 'account-101',
        projectPath: '/projects/init',
      });

      const updated = await WorkspaceProfileRepo.updateProfile({
        id: created.id,
        name: 'Renamed Name',
        accountId: 'account-102',
        projectPath: '/projects/renamed',
      });

      expect(updated.name).toBe('Renamed Name');
      expect(updated.accountId).toBe('account-102');
      expect(updated.projectPath).toBe('/projects/renamed');

      const fetched = await WorkspaceProfileRepo.getProfile(created.id);
      expect(fetched!.name).toBe('Renamed Name');
    });

    it('rejects relative projectPath without corrupting the existing row in SQLite', async () => {
      const created = await WorkspaceProfileRepo.createProfile({
        name: 'Safe Profile',
        accountId: 'account-101',
        projectPath: '/projects/safe',
      });

      await expect(
        WorkspaceProfileRepo.updateProfile({
          id: created.id,
          projectPath: './relative/path',
        }),
      ).rejects.toThrow(WorkspaceValidationError);

      // Verify row in SQLite was NOT corrupted
      const fetched = await WorkspaceProfileRepo.getProfile(created.id);
      expect(fetched!.projectPath).toBe('/projects/safe');
    });

    it('rejects empty name without corrupting the existing row in SQLite', async () => {
      const created = await WorkspaceProfileRepo.createProfile({
        name: 'Valid Name',
        accountId: 'account-101',
        projectPath: '/projects/valid',
      });

      await expect(
        WorkspaceProfileRepo.updateProfile({
          id: created.id,
          name: '',
        }),
      ).rejects.toThrow();

      // Verify row in SQLite was preserved
      const fetched = await WorkspaceProfileRepo.getProfile(created.id);
      expect(fetched!.name).toBe('Valid Name');
    });

    it('throws WorkspaceProfileNotFoundError when updating non-existent ID', async () => {
      await expect(
        WorkspaceProfileRepo.updateProfile({
          id: crypto.randomUUID(),
          name: 'Non Existent',
        }),
      ).rejects.toThrow(WorkspaceProfileNotFoundError);
    });
  });

  // =========================================================================
  // 5. WorkspaceProfileRepo.updateLastLaunched
  // =========================================================================
  describe('WorkspaceProfileRepo.updateLastLaunched', () => {
    it('updates lastLaunchedAt timestamp in SQLite', async () => {
      const created = await WorkspaceProfileRepo.createProfile({
        name: 'Launch Tracker',
        accountId: 'account-101',
        projectPath: '/projects/tracker',
      });
      expect(created.lastLaunchedAt).toBeNull();

      const timestamp = 1709999999;
      const updated = await WorkspaceProfileRepo.updateLastLaunched(created.id, timestamp);
      expect(updated.lastLaunchedAt).toBe(timestamp);

      const fetched = await WorkspaceProfileRepo.getProfile(created.id);
      expect(fetched!.lastLaunchedAt).toBe(timestamp);
    });

    it('throws WorkspaceProfileNotFoundError for non-existent ID', async () => {
      await expect(WorkspaceProfileRepo.updateLastLaunched(crypto.randomUUID())).rejects.toThrow(
        WorkspaceProfileNotFoundError,
      );
    });
  });

  // =========================================================================
  // 6. WorkspaceProfileRepo.getProfilesByAccountId
  // =========================================================================
  describe('WorkspaceProfileRepo.getProfilesByAccountId', () => {
    it('finds profiles associated with a given account ID', async () => {
      await WorkspaceProfileRepo.createProfile({
        name: 'Acc 101 - A',
        accountId: 'account-101',
        projectPath: '/projects/a',
      });
      await WorkspaceProfileRepo.createProfile({
        name: 'Acc 101 - B',
        accountId: 'account-101',
        projectPath: '/projects/b',
      });
      await WorkspaceProfileRepo.createProfile({
        name: 'Acc 102 - C',
        accountId: 'account-102',
        projectPath: '/projects/c',
      });

      const acc101Profiles = await WorkspaceProfileRepo.getProfilesByAccountId('account-101');
      expect(acc101Profiles).toHaveLength(2);

      const acc102Profiles = await WorkspaceProfileRepo.getProfilesByAccountId('account-102');
      expect(acc102Profiles).toHaveLength(1);

      const empty = await WorkspaceProfileRepo.getProfilesByAccountId('account-unknown');
      expect(empty).toHaveLength(0);
    });
  });

  // =========================================================================
  // 7. WorkspaceProfileRepo.deleteProfile
  // =========================================================================
  describe('WorkspaceProfileRepo.deleteProfile', () => {
    it('deletes profile row from database and returns true', async () => {
      const created = await WorkspaceProfileRepo.createProfile({
        name: 'To Delete',
        accountId: 'account-101',
        projectPath: '/projects/delete',
      });

      const deleted = await WorkspaceProfileRepo.deleteProfile(created.id);
      expect(deleted).toBe(true);

      const fetched = await WorkspaceProfileRepo.getProfile(created.id);
      expect(fetched).toBeNull();
    });

    it('returns false when attempting to delete non-existent profile ID', async () => {
      const deleted = await WorkspaceProfileRepo.deleteProfile(crypto.randomUUID());
      expect(deleted).toBe(false);
    });
  });

  // =========================================================================
  // 8. Concurrency & Integrity
  // =========================================================================
  describe('WorkspaceProfileRepo Concurrency', () => {
    it('handles 10 concurrent createProfile operations without SQLITE_BUSY deadlocks', async () => {
      const tasks = Array.from({ length: 10 }, (_, i) =>
        WorkspaceProfileRepo.createProfile({
          name: `Concurrent Profile ${i}`,
          accountId: 'account-101',
          projectPath: `/projects/concurrent-${i}`,
        }),
      );

      const created = await Promise.all(tasks);
      expect(created).toHaveLength(10);

      const list = await WorkspaceProfileRepo.listProfiles();
      expect(list).toHaveLength(10);
    });
  });
});
