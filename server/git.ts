import { execCommand } from "@getpaseo/plugin/server";
import type { GitBackupStatus } from "../shared/boards";

export function normalizeGitRemote(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;

  // git@github.com:org/repo.git -> github.com/org/repo
  const scpMatch = trimmed.match(/^[^@]+@([^:]+):(.+)$/);
  if (scpMatch) {
    const host = scpMatch[1].toLowerCase();
    const repoPath = scpMatch[2].replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "").toLowerCase();
    return `${host}/${repoPath}`;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const repoPath = parsed.pathname.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "").toLowerCase();
    if (!host || !repoPath) return null;
    return `${host}/${repoPath}`;
  } catch {
    return trimmed.replace(/\.git$/i, "").toLowerCase();
  }
}

async function runGit(cwd: string, args: string[]): Promise<{ ok: true; stdout: string; stderr: string } | { ok: false; error: string }> {
  try {
    const result = await execCommand("git", args, { cwd, timeout: 15_000 });
    return { ok: true, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message };
  }
}

export async function getDirectoryGitRemote(directory: string): Promise<string | null> {
  const remote = await runGit(directory, ["remote", "get-url", "origin"]);
  if (remote.ok) {
    return normalizeGitRemote(remote.stdout);
  }
  const remotes = await runGit(directory, ["remote"]);
  if (!remotes.ok) return null;
  const first = remotes.stdout
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  if (!first) return null;
  const firstUrl = await runGit(directory, ["remote", "get-url", first]);
  return firstUrl.ok ? normalizeGitRemote(firstUrl.stdout) : null;
}

export async function getBoardsGitStatus(boardsDir: string): Promise<GitBackupStatus> {
  const inside = await runGit(boardsDir, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.stdout.trim() !== "true") {
    return {
      isGitRepo: false,
      hasRemote: false,
      branch: null,
      dirtyCount: 0,
      ahead: 0,
      behind: 0,
      lastError: null,
    };
  }

  const [statusRes, remotesRes] = await Promise.all([
    runGit(boardsDir, ["status", "--porcelain=v1", "-b"]),
    runGit(boardsDir, ["remote"]),
  ]);

  const hasRemote = remotesRes.ok && remotesRes.stdout.trim().length > 0;
  if (!statusRes.ok) {
    return {
      isGitRepo: true,
      hasRemote,
      branch: null,
      dirtyCount: 0,
      ahead: 0,
      behind: 0,
      lastError: statusRes.error,
    };
  }

  const lines = statusRes.stdout.split("\n").filter((line) => line.length > 0);
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  let dirtyCount = 0;

  for (const line of lines) {
    if (line.startsWith("## ")) {
      const header = line.slice(3).trim();
      const noCommitsMatch = header.match(/^No commits yet on (.+)$/);
      if (noCommitsMatch) {
        branch = noCommitsMatch[1].trim();
      } else {
        const branchPart = header.split("...")[0]?.split(" ")[0];
        branch = branchPart || null;
      }
      const aheadMatch = header.match(/ahead (\d+)/);
      const behindMatch = header.match(/behind (\d+)/);
      if (aheadMatch) ahead = Number(aheadMatch[1]);
      if (behindMatch) behind = Number(behindMatch[1]);
    } else {
      dirtyCount += 1;
    }
  }

  return {
    isGitRepo: true,
    hasRemote,
    branch,
    dirtyCount,
    ahead,
    behind,
    lastError: null,
  };
}

export async function initBoardsGitRepo(boardsDir: string): Promise<{ ok: boolean; summary: string; gitStatus: GitBackupStatus }> {
  const current = await getBoardsGitStatus(boardsDir);
  if (current.isGitRepo) {
    return { ok: true, summary: "Boards directory is already a Git repository.", gitStatus: current };
  }
  const initRes = await runGit(boardsDir, ["init"]);
  const nextStatus = await getBoardsGitStatus(boardsDir);
  if (!initRes.ok) {
    return { ok: false, summary: `git init failed: ${initRes.error}`, gitStatus: nextStatus };
  }
  return {
    ok: true,
    summary: "Initialized Git repository. Add a private remote to enable push backups.",
    gitStatus: nextStatus,
  };
}

export async function backupBoardsGitRepo(
  boardsDir: string,
  customMessage?: string,
): Promise<{ ok: boolean; summary: string; gitStatus: GitBackupStatus }> {
  const status = await getBoardsGitStatus(boardsDir);
  if (!status.isGitRepo) {
    return {
      ok: false,
      summary: "Not a Git repo yet. Initialize Git first.",
      gitStatus: status,
    };
  }

  let committed = false;
  if (status.dirtyCount > 0) {
    const addRes = await runGit(boardsDir, ["add", "-A"]);
    if (!addRes.ok) {
      return {
        ok: false,
        summary: `git add failed: ${addRes.error}`,
        gitStatus: await getBoardsGitStatus(boardsDir),
      };
    }

    const stamp = new Date().toISOString().replace("T", " ").slice(0, 16);
    const message = customMessage?.trim() || `boards: backup ${stamp} UTC`;
    const commitRes = await runGit(boardsDir, ["commit", "-m", message]);
    if (!commitRes.ok && !commitRes.error.includes("nothing to commit")) {
      return {
        ok: false,
        summary: `git commit failed: ${commitRes.error}`,
        gitStatus: await getBoardsGitStatus(boardsDir),
      };
    }
    committed = true;
  }

  let pushed = false;
  if (status.hasRemote) {
    const pushRes = await runGit(boardsDir, ["push"]);
    if (!pushRes.ok) {
      const retryUpstream = status.branch
        ? await runGit(boardsDir, ["push", "-u", "origin", status.branch])
        : pushRes;
      if (!retryUpstream.ok) {
        return {
          ok: false,
          summary: committed
            ? `Committed locally, but push failed: ${retryUpstream.error}`
            : `git push failed: ${retryUpstream.error}`,
          gitStatus: await getBoardsGitStatus(boardsDir),
        };
      }
    }
    pushed = true;
  }

  const nextStatus = await getBoardsGitStatus(boardsDir);
  if (committed && pushed) {
    return { ok: true, summary: "Committed and pushed backup to remote.", gitStatus: nextStatus };
  }
  if (committed) {
    return { ok: true, summary: "Committed local snapshot (no remote configured).", gitStatus: nextStatus };
  }
  if (pushed) {
    return { ok: true, summary: "Pushed local commits to remote.", gitStatus: nextStatus };
  }
  return { ok: true, summary: "Everything is already backed up.", gitStatus: nextStatus };
}

export async function pullBoardsGitRepo(boardsDir: string): Promise<{ ok: boolean; summary: string; gitStatus: GitBackupStatus }> {
  const status = await getBoardsGitStatus(boardsDir);
  if (!status.isGitRepo) {
    return { ok: false, summary: "Not a Git repository.", gitStatus: status };
  }
  if (!status.hasRemote) {
    return { ok: false, summary: "No Git remote configured.", gitStatus: status };
  }
  const pullRes = await runGit(boardsDir, ["pull", "--rebase", "--autostash"]);
  const nextStatus = await getBoardsGitStatus(boardsDir);
  if (!pullRes.ok) {
    return { ok: false, summary: `git pull failed: ${pullRes.error}`, gitStatus: nextStatus };
  }
  return { ok: true, summary: "Pulled latest boards from remote.", gitStatus: nextStatus };
}
