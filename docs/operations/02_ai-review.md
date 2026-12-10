# AI Review on Pull Requests

CodeRabbit reviews pull requests through its GitHub app on the free open-source plan. The repository is public, so that plan needs no subscription or payment method. Keep it that way: choosing a paid plan or turning on usage-based reviews switches reviews to usage-based billing.

## Turn it on

The file in this repository does nothing until the GitHub App is installed on `omaribrahim6/hayzen`.

1. Sign in at [app.coderabbit.ai/login](https://app.coderabbit.ai/login) with the GitHub account that owns the repository.
2. Install CodeRabbit on this repository only. Leave every other repository out.
3. Stay on the free open-source plan. Do not add a payment method, and do not turn on usage-based reviews.

After that, CodeRabbit reviews new pull requests on its own. The steps are the [GitHub setup guide](https://docs.coderabbit.ai/platforms/github-com).

## What is configured

Everything lives in [`.coderabbit.yaml`](../../.coderabbit.yaml):

- **Every PR that targets `main` is reviewed, except drafts and Dependabot's PRs.** A draft is reviewed when it is marked ready for review. Later pushes are reviewed too, and automatic reviews pause after five reviewed commits. Comment `@coderabbitai resume` to continue.
- **The reviewer never approves a PR.** Only the maintainer's review counts (see [`.github/CODEOWNERS`](../../.github/CODEOWNERS)), so `reviews.auto_approvals.enabled` is `false`.
- **The `CodeRabbit` check stays out of required checks.** A skipped or rate-limited review passes it, and a review that never starts never posts it, which would block every merge.
- **The review rules come from `AGENTS.md`.** CodeRabbit reads every `AGENTS.md` in the repository as a code guideline, with no extra configuration.

## Free-plan limits (2026-12-10)

- Each developer gets 1 to 10 reviews an hour, and each review covers 100 to 300 files. The exact numbers depend on the repository's stars and popularity.
- With fewer than 10 stars, a review can wait for a manual trigger. To start it, select **Trigger review** in CodeRabbit's status comment, or comment `@coderabbitai review` on the PR.
- When the hourly allowance is used up, the PR gets a `Review rate limited` check and no review. Comment `@coderabbitai reviews remaining?` to see when the next review is available.

## Useful commands

Comment these on a PR:

- `@coderabbitai review`: review the commits pushed since the last review.
- `@coderabbitai full review`: review the whole PR. It also overrides the draft and Dependabot skips.
- `@coderabbitai configuration`: show the settings the review used and where each one came from.

## Changing the configuration

The first line of `.coderabbit.yaml` links the file to CodeRabbit's schema for editors. Check an edit against that schema before pushing it: an invalid file does not stop a review. The review runs with CodeRabbit's defaults instead and only warns in its summary.

The plan limits above come from [CodeRabbit's plans page](https://docs.coderabbit.ai/management/plans), which is also where to re-check them.
