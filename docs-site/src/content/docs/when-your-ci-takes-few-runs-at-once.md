---
title: When your CI takes few runs at once
description: Hold a project's check runs to what its runners can take, in its own CI files, and how Infinitary reads a run that waits in that queue.
---

Every crewmate who pushes a branch, and every batch of changes you approved, starts a run of your project's checks.
When your CI has few runners, those runs can pile up and slow each other down.
Infinitary does not hold a limit of its own: the limit lives in your project's CI files, where your CI enforces it for everyone, people included.
This page gives the lines for GitHub Actions, GitLab CI and Bitbucket Pipelines.

## How Infinitary reads a waiting run

A run that your CI holds back until another run finishes reads as waiting in its CI's queue, not as running.
The task's checks line, the merge card's Checks, the Batches panel and what the crew reads all say so, with how long it has waited, such as "waiting in its CI's queue for 40m".
A crewmate's change is watched for two hours while its checks run.
Time its run waits while another run of the same project is running does not count toward those two hours, so a long queue does not end the watch before the run starts.
When nothing else of the project is running, waiting counts as usual: a run that no machine ever picks up still ends the watch after two hours, and the crewmate is told it never started.
Every watch ends 24 hours after it began, however long its run waits.
When a watch ends before its checks finish, the crewmate is told how long its run waited in the queue apart from how long it ran.
Batches are unchanged: they form, run and merge as before, and a batch's run waits its turn in the same queue.

## GitHub Actions

Add a `concurrency` block to the workflow that runs your checks.
The first group stops a replaced version of the same branch: when a crewmate pushes again, the run at the older version is cancelled.
The second group, on the job, lets one heavy run go at a time and keeps the others waiting in order.
Batches use branches whose names start with `infinitary-batch/`, so a batch gets a place of its own and never waits behind a task's run.

```yaml
concurrency:
  # stop a replaced version of the same branch
  group: ci-${{ github.workflow }}-${{ github.event_name }}-${{ github.head_ref || github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  test:
    concurrency:
      # one heavy run at a time; the batch in its own place
      group: heavy-${{ startsWith(github.head_ref || github.ref_name, 'infinitary-batch/') && 'batch' || 'other' }}
      queue: max
```

Write your default branch's name in place of `main`, so a run on it is never cancelled.
With `queue: max`, up to 100 runs wait in a group and start in the order they arrived.
For one run at a time with no place kept for batches, give the job's group one fixed name, such as `heavy`.
A cancelled run leaves the queue, and the next one starts.
These lines were run as written on a test repository: runs in a group waited and then started in order, a batch's run started at once, and a newer push cancelled the older version.

### Keep queue: max on a shared group

Without `queue: max`, GitHub keeps only one run waiting in a group: a newer waiting run cancels the older one.
Infinitary reads a cancelled check as failed, so a batch's run cancelled this way holds that batch until it is run again.

## GitLab CI

Mark jobs interruptible and let a new commit cancel them, so a replaced version stops.
A `resource_group` lets one job of the group run at a time, and the others wait.
A rule on the workflow gives batches their own group.

```yaml
workflow:
  auto_cancel:
    on_new_commit: interruptible
  rules:
    - if: $CI_COMMIT_BRANCH =~ /^infinitary-batch\//
      variables:
        RUN_PLACE: batch
    - when: always
      variables:
        RUN_PLACE: other
default:
  interruptible: true
test:
  resource_group: heavy-$RUN_PLACE
```

A job waiting for its group reads as waiting in its CI's queue, as does a pipeline that is created or pending.
To start waiting jobs in the order they arrived, set the resource group's process mode to oldest first through GitLab's API.
These lines follow GitLab's documentation and have not been run on a test project.

## Bitbucket Pipelines

A `concurrency-group` on a step lets one step of the group run at a time across the repository, and the others wait.
Give the steps on `infinitary-batch/` branches a group of their own.

```yaml
pipelines:
  default:
    - step:
        name: Test
        concurrency-group: heavy-other
        script:
          - ./run-tests
  branches:
    "infinitary-batch/**":
      - step:
          name: Test
          concurrency-group: heavy-batch
          script:
            - ./run-tests
```

A pipeline whose steps have not started reads as waiting in its CI's queue.
Bitbucket's files have no key that stops a replaced version of a branch, so an older version's pipeline keeps its place until it ends or someone stops it.
These lines follow Bitbucket's documentation and have not been run on a test repository.

## Ask the first mate

The first mate can add these lines for you: ask it to hold your project's check runs to one at a time, or to what your runners can take, and it edits the CI file as a change you review and merge.
For judgment about the runs a crewmate starts itself, such as not running the whole suite for a small change, write it in your project's `AGENTS.md` or `CLAUDE.md`, which every crewmate reads.
Batches and the app's own pushes do not read those files; the CI file's limit covers them.

## Next

- [Projects](/projects/): add a project and choose how its changes are merged.
- [Project files](/project-files/): keep a project's settings beside its code.
