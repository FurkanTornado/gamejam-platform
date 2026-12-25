import type { PoolClient } from 'pg';
import type { GithubResult } from './github-adapter';
export async function saveGithubCheck(client: PoolClient, id: string, status: GithubResult['status']) {
  await client.query(`INSERT INTO github_review_checks(application_id,status) VALUES($1,$2)
    ON CONFLICT(application_id) DO UPDATE SET status=excluded.status,checked_at=clock_timestamp()`,[id,status]);
}
