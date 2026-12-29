---
title: CI가 한 번에 적은 실행만 받을 때
description: 프로젝트 자체의 CI 파일에서 프로젝트의 검사 실행을 실행기가 감당할 수 있는 만큼으로 제한하는 방법과, 그 대기열에서 기다리는 실행을 Infinitary가 어떻게 읽는지 알아봐요.
---

선원이 분기를 푸시할 때마다, 그리고 승인한 변경의 일괄 끌어오기 요청마다 프로젝트의 검사 실행이 시작돼요.
CI의 실행기가 적으면 이런 실행이 쌓여서 서로를 느리게 만들 수 있어요.
Infinitary는 자체 제한을 두지 않아요. 제한은 프로젝트의 CI 파일에 있고, CI가 사람을 포함한 모두에게 적용해요.
이 페이지에서는 GitHub Actions, GitLab CI, Bitbucket Pipelines용 줄을 알려 드려요.

## Infinitary가 기다리는 실행을 읽는 방식 {#how-infinitary-reads-a-waiting-run}

다른 실행이 끝날 때까지 CI가 붙잡아 둔 실행은 실행 중이 아니라 CI 대기열에서 대기 중으로 읽혀요.
작업의 검사 줄, 병합 카드의 검사, 일괄 끌어오기 요청 패널, 선원들이 읽는 내용 모두 "CI 대기열에서 40분째 대기 중"처럼 기다린 시간과 함께 그렇게 알려 줘요.
검사가 실행되는 동안 선원의 변경을 2시간 동안 지켜봐요.
같은 프로젝트의 다른 실행이 돌아가는 동안 그 실행이 기다린 시간은 이 2시간에 포함되지 않아서, 대기열이 길어도 실행이 시작되기 전에 지켜보기가 끝나지 않아요.
프로젝트의 다른 실행이 하나도 돌아가지 않을 때는 기다린 시간이 평소처럼 포함돼요.
어떤 머신도 가져가지 않는 실행이라도 2시간이 지나면 지켜보기가 끝나고, 선원은 실행이 한 번도 시작되지 않았다는 말을 들어요.
지켜보기는 실행이 얼마나 기다리든 시작하고 24시간이 지나면 끝나요.
검사가 끝나기 전에 지켜보기가 끝나면, 선원은 실행이 대기열에서 기다린 시간을 실행된 시간과 따로 전달받아요.
일괄 끌어오기 요청은 그대로예요. 전처럼 만들어지고 실행되고 병합되며, 일괄 끌어오기 요청의 실행은 같은 대기열에서 차례를 기다려요.

## GitHub Actions {#github-actions}

검사를 실행하는 워크플로에 `concurrency` 블록을 추가하세요.
첫 번째 그룹은 같은 분기의 대체된 버전을 멈춰요. 선원이 다시 푸시하면 이전 버전의 실행이 취소돼요.
job에 두는 두 번째 그룹은 무거운 실행을 한 번에 하나씩만 보내고 나머지는 순서대로 기다리게 해요.
일괄 끌어오기 요청은 이름이 `infinitary-batch/`로 시작하는 분기를 쓰므로, 일괄 끌어오기 요청은 따로 자기 자리를 얻고 작업의 실행 뒤에서 기다리지 않아요.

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

`main` 자리에 기본 분기의 이름을 쓰면 그 분기의 실행은 취소되지 않아요.
`queue: max`를 쓰면 한 그룹에서 최대 100개의 실행이 기다리고 도착한 순서대로 시작해요.
일괄 끌어오기 요청을 위한 자리 없이 한 번에 하나씩 실행하려면 job의 그룹에 `heavy` 같은 고정된 이름 하나를 주세요.
취소된 실행은 대기열을 떠나고 다음 실행이 시작돼요.
이 줄들은 테스트 저장소에서 적힌 그대로 실행해 봤어요. 그룹 안의 실행은 기다렸다가 순서대로 시작했고, 일괄 끌어오기 요청의 실행은 바로 시작했고, 더 새로운 푸시가 이전 버전을 취소했어요.

### 공유 그룹에서는 queue: max 유지하기 {#keep-queue-max-on-a-shared-group}

`queue: max`가 없으면 GitHub는 한 그룹에 기다리는 실행을 하나만 둬요. 새로 기다리기 시작한 실행이 이전 실행을 취소해요.
Infinitary는 취소된 검사를 실패로 읽으므로, 이렇게 취소된 일괄 끌어오기 요청의 실행은 다시 실행될 때까지 그 일괄 끌어오기 요청을 보류해요.

## GitLab CI {#gitlab-ci}

job을 중단 가능으로 표시하고 새 커밋이 job을 취소하게 하면 대체된 버전이 멈춰요.
`resource_group`은 그룹의 job을 한 번에 하나만 실행하고 나머지는 기다리게 해요.
워크플로의 규칙 하나가 일괄 끌어오기 요청에 자기 그룹을 줘요.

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

그룹을 기다리는 job은 생성되었거나 대기 상태인 파이프라인과 마찬가지로 CI 대기열에서 대기 중으로 읽혀요.
기다리는 job을 도착한 순서대로 시작하려면 GitLab API로 리소스 그룹의 처리 모드를 가장 오래된 것부터로 설정하세요.
이 줄들은 GitLab 문서를 따른 것이고 테스트 프로젝트에서 실행해 보지는 않았어요.

## Bitbucket Pipelines {#bitbucket-pipelines}

step에 `concurrency-group`을 두면 저장소 전체에서 그룹의 step이 한 번에 하나만 실행되고 나머지는 기다려요.
`infinitary-batch/` 분기의 step에는 따로 그룹을 주세요.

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

step이 아직 시작하지 않은 파이프라인은 CI 대기열에서 대기 중으로 읽혀요.
Bitbucket 파일에는 분기의 대체된 버전을 멈추는 설정이 없어서, 이전 버전의 파이프라인은 끝나거나 누군가 멈출 때까지 자리를 지켜요.
이 줄들은 Bitbucket 문서를 따른 것이고 테스트 저장소에서 실행해 보지는 않았어요.

## 일등항해사에게 부탁하기 {#ask-the-first-mate}

일등항해사가 이 줄들을 대신 추가해 줄 수 있어요. 프로젝트의 검사 실행을 한 번에 하나로, 또는 실행기가 감당할 수 있는 만큼으로 제한해 달라고 부탁하면, 검토하고 병합할 변경으로 CI 파일을 고쳐요.
선원이 스스로 시작하는 실행에 대한 판단, 예를 들어 작은 변경에 모든 테스트를 돌리지 않는 것은 모든 선원이 읽는 프로젝트의 `AGENTS.md`나 `CLAUDE.md`에 적으세요.
일괄 끌어오기 요청과 앱 자체의 푸시는 이 파일들을 읽지 않지만, CI 파일의 제한은 이들에게도 적용돼요.

## 다음 {#next}

- [프로젝트](/ko/projects/): 프로젝트를 추가하고 변경이 병합되는 방식을 골라요.
- [프로젝트 파일](/ko/project-files/): 프로젝트의 설정을 코드 옆에 둬요.
