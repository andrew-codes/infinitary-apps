---
title: 当你的 CI 一次只能承受少量运行时
description: 在项目自己的 CI 文件中，把项目的检查运行限制在它的运行器能承受的数量，以及 Infinitary 如何看待在那个队列中等待的运行。
---

每位船员推送一个分支，以及你批准的每批改动，都会启动一次项目检查的运行。
当你的 CI 只有少量运行器时，这些运行可能会堆积起来，互相拖慢。
Infinitary 自己不设限制：限制写在项目的 CI 文件中，由你的 CI 对所有人执行，人也包括在内。
本页给出 GitHub Actions、GitLab CI 和 Bitbucket Pipelines 的配置行。

## Infinitary 如何看待等待中的运行 {#how-infinitary-reads-a-waiting-run}

被你的 CI 扣住、要等另一次运行结束的运行，会显示为在 CI 队列中等待，而不是正在运行。
任务的检查一行、合并卡片的“检查”、批量拉取请求面板以及船员们读到的内容都会这样说明，并附上已等待的时长，例如“已在 CI 队列中等待 40 分钟”。
船员的改动在检查运行期间会被关注两个小时。
同一项目的另一次运行正在进行时，它的运行所等待的时间不计入这两个小时，因此长队列不会在运行开始前就结束关注。
当项目没有其他运行在进行时，等待照常计时：一次始终没有机器接手的运行，仍会在两个小时后结束关注，船员会得知它从未开始。
每次关注都会在开始 24 小时后结束，无论它的运行等了多久。
如果关注在检查完成前结束，船员会分别得知它的运行在队列中等了多久、运行了多久。
批量拉取请求的方式不变：它们照常组成、运行和合并，每批改动的运行也在同一个队列中排队等候。

## GitHub Actions {#github-actions}

在运行检查的工作流中添加一个 `concurrency` 块。
第一个组会停止同一分支被替换的版本：船员再次推送时，旧版本上的运行会被取消。
第二个组设在 job 上，一次只放行一个繁重的运行，让其他运行按顺序等待。
批量拉取请求使用名称以 `infinitary-batch/` 开头的分支，因此每批改动都有自己的位置，从不排在任务的运行后面。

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

把你的默认分支名称写在 `main` 的位置，这样它上面的运行永远不会被取消。
使用 `queue: max` 时，一个组中最多有 100 次运行等待，并按到达顺序开始。
如果要一次只运行一个，且不为批量拉取请求保留位置，就给 job 的组一个固定名称，例如 `heavy`。
被取消的运行会离开队列，下一次运行随即开始。
这些配置行已在一个测试仓库中原样运行过：组中的运行先等待再按顺序开始，批量拉取请求的运行立即开始，较新的推送取消了旧版本。

### 在共享组上保留 queue: max {#keep-queue-max-on-a-shared-group}

没有 `queue: max` 时，GitHub 在一个组中只保留一次等待中的运行：较新的等待运行会取消较旧的那个。
Infinitary 把被取消的检查视为未通过，因此以这种方式被取消的批量运行会让这批改动暂缓，直到它再次运行。

## GitLab CI {#gitlab-ci}

把 job 标记为可中断，并让新的提交取消它们，这样被替换的版本就会停止。
`resource_group` 让组中的 job 一次只运行一个，其他的则等待。
工作流上的一条规则让批量拉取请求拥有自己的组。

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

等待其组的 job 会显示为在 CI 队列中等待，已创建或待处理的流水线也是如此。
要让等待中的 job 按到达顺序开始，请通过 GitLab 的 API 把资源组的处理模式设为最早优先。
这些配置行依照 GitLab 的文档编写，尚未在测试项目中运行过。

## Bitbucket Pipelines {#bitbucket-pipelines}

在 step 上设置 `concurrency-group`，可以让组中的 step 在整个仓库中一次只运行一个，其他的则等待。
给 `infinitary-batch/` 分支上的 step 一个单独的组。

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

step 尚未开始的流水线会显示为在 CI 队列中等待。
Bitbucket 的文件中没有能停止分支被替换版本的配置项，因此旧版本的流水线会一直占着位置，直到它结束或有人停止它。
这些配置行依照 Bitbucket 的文档编写，尚未在测试仓库中运行过。

## 请大副来做 {#ask-the-first-mate}

大副可以替你加上这些配置行：请它把项目的检查运行限制为一次一个，或限制在你的运行器能承受的数量，它会把对 CI 文件的修改作为一项改动交给你审查并合并。
对于船员自己启动的运行的判断，例如小改动不必运行全部测试，请写进项目的 `AGENTS.md` 或 `CLAUDE.md`，每位船员都会读这些文件。
批量拉取请求和应用自己的推送不读这些文件；CI 文件中的限制同样管着它们。

## 下一步 {#next}

- [项目](/zh-hans/projects/)：添加项目并选择它的改动如何合并。
- [项目文件](/zh-hans/project-files/)：把项目的设置放在它的代码旁边。
