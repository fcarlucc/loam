# Releasing Loam

For the owner of the project. Nothing is published by itself: a release is started by hand, and approved by hand.
The [Release workflow](../.github/workflows/release.yml) checks, builds and tests one file, and publishes exactly that
file. The versions below are examples.

**State: `loam-ai` has never been published.** The workflow can't publish it either, whatever is typed in its form,
until npm has been told to trust it (step 4 below), and that is possible only once a first version exists.

## The first publication, in order

The details of each step are in the sections below.

- [ ] `npm view loam-ai` answers 404: the name is still free.
- [ ] The npm account exists, with two-factor authentication ([1](#once-before-the-first-release)).
- [ ] The `npm-release` environment exists on GitHub, with you as required reviewer and only `main` allowed (2).
- [ ] The version is chosen: **0.2.0 or later**. The tag `v0.1.0` belongs to the version before the package.
- [ ] A pull request with the version in `package.json` and `package-lock.json`, its section in `CHANGELOG.md`, and
      without the "not on npm yet" notes in the README and in INSTALL.md ([Prepare](#prepare)). CI green, merged.
- [ ] A [rehearsal](#rehearse) from `main`, with `publish` off: green all through, `publish` skipped.
- [ ] Its `npm-package` artifact downloaded, its checksum right, and tried with a throwaway data folder: a chat, Ctrl+C,
      Ollama stopped.
- [ ] `npm publish ./loam-ai-<version>.tgz --dry-run` lists what you expect, for the public registry.
- [ ] The same file published by hand, without `--dry-run` (3), then `npm logout`.
- [ ] [Verified](#verify) from an empty folder, tag pushed on the rehearsal's commit, GitHub release made.
- [ ] Publishing access set to disallow tokens (5). The trusted publisher (4) when the second release is ready.

## Once, before the first release

**1. The npm account.** Create it at [npmjs.com](https://www.npmjs.com) with two-factor authentication on, and keep the
recovery codes away from the computer. Check that the name is still free: `npm view loam-ai` must answer 404.

**2. The GitHub environment.** Do this before the workflow is ever run with `publish` on: GitHub creates a missing
environment by itself, **with no protection**. In the repository's Settings, Environments, New environment:

- the name is `npm-release`, exactly;
- Required reviewers: yourself. Leave "Prevent self-review" off if you are the only one, or nobody could approve;
- don't let administrators bypass the protection rules;
- Deployment branches and tags: selected ones, with only `main`.

**3. The first version, by hand.** npm accepts a trusted publisher only for a package that exists, so the workflow
can't publish the first one. [Prepare](#prepare) it, do a [rehearsal](#rehearse), download its `npm-package` artifact,
and then:

```bash
shasum -a 256 -c loam-ai-0.2.0.tgz.sha256
npm login
npm publish ./loam-ai-0.2.0.tgz --access public --ignore-scripts    # asks for the second factor
npm logout
```

This version has no provenance (npm's proof of which commit and workflow a package comes from): only the workflow can
give it. Then [verify](#verify) it.

**4. The trusted publisher.** On npmjs.com, in the package's settings, Trusted publisher, GitHub Actions:

| Field | Value |
| --- | --- |
| Organization or user | `fcarlucc` |
| Repository | `loam` |
| Workflow filename | `release.yml` |
| Environment name | `npm-release` |
| Allowed actions | `npm publish` must be on: by default only `npm stage publish` is |

A new configuration expires if nothing is published with it within two days: set it up when the second release is
ready, and again if it has expired. These rules change: see [npm's guide](https://docs.npmjs.com/trusted-publishers).

**5. No tokens.** In the package's settings, Publishing access, choose "Require two-factor authentication and disallow
tokens". The workflow uses none, and no npm token belongs in the repository's secrets.

## Every release

### Prepare

In a pull request:

- [ ] The new version in `package.json` and `package-lock.json`: `npm version 0.2.0 --no-git-tag-version`. The tag
      `v0.1.0` exists already, so the first version on npm has to be a later one.
- [ ] A section `## [0.2.0] - <date>`, with some text, in `CHANGELOG.md`.
- [ ] For the first release: the "not on npm yet" notes in the README and in [INSTALL.md](INSTALL.md) are gone. Merge
      this shortly before publishing.

CI is green, and it is merged into `main`.

### Rehearse

Actions, Release, Run workflow: branch `main`, the version, `publish` **off**. It must be green all through; the
`publish` job is skipped. It stops at once if the branch isn't `main`, the version isn't the one in `package.json`, the
changelog has no section for it, or the tag or the npm version exists.

Download the `npm-package` artifact and try it. Both variables keep it away from your real chats:

```bash
shasum -a 256 -c loam-ai-0.2.0.tgz.sha256
npm install --prefix /tmp/loam-try ./loam-ai-0.2.0.tgz
LOAM_DATA_DIR=/tmp/loam-try/data OLLAMA_WRAP_DATA_DIR=/tmp/loam-try/data /tmp/loam-try/node_modules/.bin/loam
```

- [ ] A chat works, and Ctrl+C ends Loam, and Ollama if Loam started it.
- [ ] `THIRD_PARTY_LICENSES.md` is in the package, and the "accepted by name" line in the log of `npm run pack` has
      nothing new.

### Publish

The same form with `publish` **on**. Everything is checked and built again, then the `publish` job waits. Before you
approve, check that the run is the one you started, from the commit you expect, and that the earlier jobs are green. It
publishes the file whose SHA-256 the `build` job printed, and refuses any other.

A published version can't be replaced, only followed by another.

### Verify

- [ ] `npm view loam-ai version` gives the new version. From the second release on, its page on npmjs.com shows the
      provenance, with the right commit.
- [ ] From an empty folder, `npx loam-ai@0.2.0 --version`. Then start it, with the two variables above.
- [ ] In an empty folder, `npm init -y && npm install loam-ai@0.2.0 && npm audit signatures`.
- [ ] Tag the commit the run was made from, not whatever `main` is by now:
      `git tag -a v0.2.0 <commit> -m "Loam 0.2.0" && git push origin v0.2.0`. Then make the GitHub release from it, with
      the changelog's section as its text.

## When a release is bad

**Deprecate it, don't unpublish it.** Unpublishing breaks whoever already uses it, npm allows it only in some cases, and
the version number can't be used again anyway.

```bash
npm login
npm dist-tag add loam-ai@<last good version> latest     # new installs get the good one again
npm deprecate loam-ai@0.2.0 "Please use 0.2.1: <what is wrong, in a few words>"
npm logout
```

Then fix it and release the next version. If the bad version changed the database, going back isn't enough: an older Loam
refuses a newer database. Say so in the message and in the changelog. For the very first release there is no good version
to go back to: deprecate it and publish the next.

If a version appears that you didn't publish: remove the trusted publisher, change the npm password and the recovery
codes, deprecate the version, and write to [npm support](https://www.npmjs.com/support) to have it taken down. Say what
happened in a security advisory.
