# NICO RELEASE-READY-005 運用手順

事業コードは [#831](https://github.com/Keikei-p/-/pull/831) の `243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72` に固定。Rulesは [#833](https://github.com/Keikei-p/-/pull/833) の既存実装・既存検証と同じ候補blob `9eca5c49957d370bbf092b9783dfa0e97f1a735a`。公開Workflow・ランナーの独立レビューは #834、認証・端末・業務・承認の受入は [#832](https://github.com/Keikei-p/-/issues/832) に集約する。

## 読み取り計画

認証済み職場PCのPowerShell 7.2以上、Node.js 22、Git・gh・gcloud ADCを使う。前回の現物照合済み `archive-evidence.json` を再利用できる。固定候補や現行構成・オブジェクトに変更がある場合は再審査する。認証情報、UID、会社・原票ID、個人情報や金額は証跡に含めない。

```powershell
git fetch --no-tags origin 243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72
pwsh -NoProfile -File .\tools\production\Invoke-NicoRelease003.ps1 `
  -Mode Plan -WorkDirectory .\nico-release-005-plan -ArchiveEvidence <照合済みJSON>
```

証跡の再取得が必要な場合だけ `-StagingObjects`（4 ZIP名をキー、既存GCSオブジェクト名を値とするJSON）、`-StagingPrefix`、または固定世代による既存バケット検索を使う。ランナーは各ソース更新・復旧の直前に該当する固定世代ZIPのSHA-256を照合する。4 ZIP/56エントリー、旧6 ZIP、24関数、Hosting 33→57パスは既存証跡を使用する。計画・ジャーナル・元ログは社内保管。

## 旧Rulesの互換性確認と独立Rulesゲート

1. 隔離環境で固定候補を確認する。旧Rulesの公式URLでは既に許可されている本来の業務だけを使い、安全な協力店件数の読込・正規保存・訂正、既存自社の通常動作、実iPhone・Android・旧PWAを確認する。保存・訂正は実際に必要な業務操作に限る。既存経路で安全性・互換性を実証できない場合は保留し、影響範囲をOwnerと独立査読者に提示する。この段階のランナーにFunctions・Hostingの書き込み経路はない。
2. バックアップ・隔離復元と元データ保全を確認し、Open中の #832 に匿名化した証拠と費用をまとめる。候補Rulesの準備・独立承認は #833 の固定計画 `78825425cc8faea1d05f6434332bb6498a1c8260b15da6a4d4f1e5feb46463ee` を使用する。24関数が未変更、正規業務と実機確認が合格、税込500円と復旧費、排他的な手動切替窓が確認できたら `-Mode RulesWindow -ApprovalCommentId <ID>` を実行する。GETのみで旧Rules blob・固定復旧先・24関数を照合する。
3. 条件成立後、承認済み運用者が #833 の手順を用い、Rulesを独立の手動ゲートで切り替える。#833の既存モードは読み取り・模擬検証まで。認証済み書き込みの実施方法には独立承認が要る。切替前後でRulesの識別子、実ユーザー認証、Ownerの許可と協力店の拒否、件数の通常動作、原票保全を照合する。候補を公開した実Ruleset名・blob・更新時刻以降の本人証跡が次のゲートとなる。既存目標や有効兼務者が実在しない場合は未実証の区分と独立審査結果を記録する。架空作成・停止者復活・証拠の真偽値の捏造は禁止。

### #832のOwner承認記録

Ownerが公開可能な匿名参照だけを含むJSONコメントで記録する。実操作ログ、認証情報、個人情報、請求詳細は社内に保管し、公開記録にはそのSHA-256と判定だけを記載する。

| キー | 内容 |
| --- | --- |
| `candidate`, `functionsPlanSha256`, `hostingPlanSha256` | 固定候補と各読み取り計画の `planHash` |
| `approvedForFunctionSources`, `approvedForFunctionFlags`, `approvedForCombinedUpdates`, `approvedForHosting` | 実際に承認した範囲だけ `true` |
| `recurringCostAdded` | `false` |
| `evidence` | `finance`, `fixedArchives`, `oldClients`, `backupRestore`, `independentReview`, `costReview`。Hostingでは `existingAccountsAndRealSaves`, `physicalDevicesAndOldPwa`, `backupRestoreAndOriginalData`, `fixedSourcesAndFunctionStages`, `authenticatedRankingAndTabs` も必要 |
| `costJpy` | `incurred`, `remainingWithRollback`, `approvedCeiling`（税込500円以下）、`usdJpy`, `taxRate`, `fxEvidenceSha256`, `taxEvidenceSha256`, `billingEvidenceSha256`, `asOf`（24時間以内）、`otherForward`, `otherRollback`、`stages` の各 `{stage,forward,rollback}`（1〜9）。無料枠を利用する場合のみ、対象方向に `forwardFreeMinutes` / `rollbackFreeMinutes` と、`freeTier` の `{pool:"e2-standard-2-default",confirmedAvailable,exclusiveBudgetWindow:true,evidenceSha256}` |
| `rulesCutover` 共通 | `rulesPlanHash`, `baselineRuleset`, `candidateRulesBlob`, `approvedForRules:true`, `exclusiveWindow:true`。`compatibility` に `mode:"authenticated-production"`, `officialOrigin:"https://nico-factory.web.app"`, `noNewPublicAccess:true`, `evidenceSha256` と `officialRegularSave`,`officialRegularCorrection`,`officialPartnerCountRoute`,`existingLogin`,`oldPwa`,`physicalDevices`,`backupRestore`,`independentReview` の `PASS` |
| `rulesCutover` の段階 | 切替前は `phase:"compatibility-verified"`。切替後は `phase:"rules-verified"`、実際の `appliedRuleset`、`authenticatedPostCutover` の `mode:"authenticated-production"`, `observedAt`, `evidenceSha256` と `ownerAccess`,`partnerDenial`,`independentUid`,`originalsPreserved`,`existingRevenueGoalGet`,`activeSecondary` の `PASS` |
| 対象なしの扱い | `existingRevenueGoalGet:"NO_EXISTING_DOCUMENT"`、`activeSecondary:"NO_ELIGIBLE_ACCOUNT"` を使う場合は、該当キーの `independentAbsenceDecision` に独立査読の `{accepted:true,evidenceSha256}` を記録。該当なしの判定は `PASS` と分ける |
| Hosting直前 | `finalFunctionsInventorySha256` に最終段階の `inventorySha256`。`finalBusiness` に最終段階の認証済み業務証跡 |

Cloud Build費は東京default poolの公開単価0.006 USD/分で各方向60分を予約する。確認済み無料枠だけを各方向に配分し、請求アカウントの他プロジェクトとの競合も含めて確認する。Registry、Storage、Hosting、実行、ログなどの増分は税込で別計上する。この予備費はGoogle Cloudの強制停止値ではない。 [東京のCloud Build料金](https://cloud.google.com/build/pricing-update)

## 候補Rules検証後の9段階とHosting

`-Mode FunctionStage -ApprovalCommentId <ID>` を1回ずつ実行する。先行する有効化が依存先となる順序を保持。6対象はソースと指定環境変数を同じCloud Functions更新で扱い、3対象はフラグだけ。同じ業務条件でCloud Build入力・Cloud Run digest/revision/100% traffic・24関数の指紋を照合する。

| 段階 | 関数と更新 | 業務証跡の追加キー |
| --- | --- | --- |
| 1 | `getPartnerPublishedTabs` フラグ | `tabPolicyRead` |
| 2 | `getOwnerPartnerTabPublication` フラグ | `ownerTabRead` |
| 3 | `setOwnerPartnerTabPublication` フラグ | `ownerTabAuthorization` |
| 4 | `getPartnerPublishedOptionalTab` 一括 | `optionalReportsDailyHistoryGoals` |
| 5 | `getVerifiedJointCountRanking` 一括 | `jointRankingProductPersonTeam` |
| 6 | `listHubPartnerCounts` 一括 | `ownerCountListParity` |
| 7 | `getPartnerWorkspace` 一括 | `sharedCountReadParity` |
| 8 | `submitPartnerWorkspaceCounts` 一括 | `regularSaveReadback` |
| 9 | `correctHubPartnerCounts` 一括 | `correctionReaggregation` |

2段階目以降は `-BusinessCommentId <ID>` で前段階証跡を指定する。`candidate`, `planHash`, `stage`, `revision`, `inventorySha256`, `observedAt`, `evidenceSha256`, `mode:"authenticated-production"`, `actorVerified:true`, `checks` を使う。`checks` は `existingLogin`, `selfRead`, `partnerCountRead`, `financeBoundary` と表のキーの `PASS`。合成・未確認・業務失敗は停止。

別の手動ゲートで `-Mode Hosting -ApprovalCommentId <ID>` を実行。承認済みmainの手動Workflowだけが公開する。版作成前とlive公開直前に9段階の最終業務証跡、候補Rulesの実名とblob、24関数、Hostingの既存33パスを再照合する。#833公開済み診断は保持。`/index.html` だけ置換し、24パスと正式ランキングrewriteを追加。公開後は既存資産、公式ルート匿名401と `no-store`、既存ログイン、正規業務と集計、原票保全を確認する。

## 停止・復旧

Hosting公開後の異常は `-Mode HostingRollback -ExpectedCurrentVersion <公開操作が記録した版>`。計画ラベルと現行版一致時だけ診断を含む `5bcb1cbd823f82c3` に復旧。Functionsは `-Mode FunctionRollback` を1回ずつ逆順に進め、各関数の旧固定世代と対象フラグを復旧する。追加機能が閉じた状態を確認してから、必要時に独立承認済みのRules復旧手順を実施する。Rulesを復旧するために他作業者のreleaseを上書きしない。

Functions操作応答の喪失や状態不明時は `-Mode FunctionReconcile` から再開する。CloudのGETだけで操作・全24関数・revision・ソース・フラグ・トラフィックを確認し、`PREVIOUS`、`APPLIED`、`UNKNOWN` を返す。`UNKNOWN` は状態を保持し再PATCHを止める。強制終了でローカル `.lock` が残った場合は同一PCのPID・時刻・オペレーターを照合し、残留ロックファイルだけを外す。ジャーナルの内容は編集しない。 [#833の固定切替・復旧証跡](https://github.com/Keikei-p/-/issues/832#issuecomment-7366234481)
