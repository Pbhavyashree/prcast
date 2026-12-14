import { parseUnifiedDiff } from "../src/core/diff";
import type { PullRequest } from "../src/core/types";
import { LOGIN_RATE_LIMIT_DIFF } from "./login-rate-limit";

/** A fictional sample pull request, generated with real `git diff`. Used by tests and the offline demo. */
export function samplePullRequest(): PullRequest {
  return {
    owner: "acme",
    repo: "api",
    number: 482,
    title: "Rate-limit login attempts and hash API keys",
    body: "Brute-force protection for /login (5 attempts per 15 minutes) and API keys are no longer stored in plain text.",
    author: "sample-dev",
    baseRef: "main",
    headRef: "security/login-hardening",
    headSha: "0000000000000000000000000000000000sample",
    url: "https://github.com/acme/api/pull/482",
    files: parseUnifiedDiff(LOGIN_RATE_LIMIT_DIFF),
  };
}
