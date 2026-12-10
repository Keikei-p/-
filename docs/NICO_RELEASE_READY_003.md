# NICO RELEASE-READY-005 運用手順

### rr006の切替直前照合（読み取り専用）

`node tools/production/nico-release-003-rules.mjs inspect-fresh-baseline <functions-plan.json> <hosting-plan.json> <rr006-journal.json>`

rr006の固定bindingを持つ未開始ジャーナルを使用する。稼働中の全Functions、Firestore Rules、Hostingリリース識別子、48時間以内かつ有効期限まで24時間超のREADYバックアップを照合する。出力は確認時刻付きの証跡で、`releaseAuthorized:false` のまま。既存の正式承認、独立監査、営業継続と原票保全の実証、実行者の排他は引き続き公開前に必要。ジャーナルと本番構成への書き込みは行わない。

実証跡が揃ったら、同じコマンドの末尾に `<Owner承認コメントID> <PREP-019監査原本> <請求根拠原本>` を渡して同時に照合できる。承認コメントは既存のIssue #832から取得する。承認の `releaseReadiness.freshAttemptReview` は `attemptBindingSha256`、`pr`、`reviewedHead`、`reportSha256`、`ownerAccepted` を持つ。監査原本は差分head、試行binding、候補・Rules blob・3計画、費用計画の正規化指紋を同一の審査対象として記録する。請求根拠と監査原本は実バイトを照合する。照合成功時も切替停止条件は引き続き適用される。

正式承認付きの読取では、固定バケットの作業用ジャーナルも世代を指定して取得し、未開始の受領原本と同じ内容で空き状態であることを確認する。共有ジャーナルは、試行と操作中の実行者を同じオブジェクトに記録する。初回作成は世代0、以降の更新は取得した世代との一致が条件。

rr006のRules・Functions・Hostingの公開と復旧の入口では、当該操作の実行権と、その実行権で取得した作業用ジャーナルを要求する。書込み意図の共有保存を完了してから本番APIへ進む。Hostingは、版の作成前、準備中、公開前、復旧前の状態を記録する。通信断や照合失敗では実行中の記録を保持する。時間経過による引継ぎは行わない。既存CLIからの本番書込みの起動と、中断した実行者からの引継ぎは、実権限・費用・照合手順を審査してから有効化する。

Hostingの中断照合は、旧実行者の停止と独立確認を明記した正式記録、試行binding、ジャーナル世代・実行権・ハッシュ、手動確認文字列を必要とする。予定した版または復旧版が現行であることを連続した読取で確認できた場合のみ、Hosting部分のジャーナルを世代一致条件付きで更新する。旧版のままなど結果不明の場合は実行権を維持し、再公開しない。公開URLの確認は別途必要。RulesとFunctionsの中断引継ぎおよび本番CLIからの起動にはこの差分を使用しない。

rr006の個別商材実績の書込みFunctionを更新する直前に、候補形式の書込みが可能になった可能性を共有ジャーナルへ記録する。その後は旧版の協力店画面取得・保存・Owner訂正への切り戻しを停止する。隔離環境で旧版アーカイブの取得・保存が候補形式の原票を拒否したため、候補形式と旧形式を扱える復旧先の独立審査が公開前に必要。原票の削除・書き換えで復旧しない。

事業コードは [#831](https://github.com/Keikei-p/-/pull/831) の `243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72` に固定。Rulesは [#833](https://github.com/Keikei-p/-/pull/833) の既存実装・既存検証と同じ候補blob `9eca5c49957d370bbf092b9783dfa0e97f1a735a`。公開Workflow・ランナーの独立レビューは #834、認証・端末・業務・承認の受入は [#832](https://github.com/Keikei-p/-/issues/832) に集約する。

### 固定11段階計画で通常入力を止めずに行うRules切替

既存の `compatible rules-apply` で自然に入力の少ない時間を選ぶ。通常入力を遮断する設定変更や停止指示は不要。Owner承認の `rulesCutover.preservationMode` とPREP-019監査原本の `rulesPreservationMode` に `natural-quiet-window-v1` を指定する。この経路では `exclusiveWindow` と `originals.exclusiveBusinessWriteWindow` は要求しない。作業ジャーナルの管理操作排他、固定計画、本人・旧端末の互換性、直近バックアップと隔離復元証跡、税込1,700円枠内の費用・復旧費用の照合は従来どおり。

共有ジャーナルに切替意図を保存する直前と、RulesのPATCH応答直後の二時点を取る。60秒以内の区間に、応答と現行リリースで一致したサーバーの更新時刻が含まれる場合だけ、両時点の全ドキュメントをFirestoreの `readTime` 固定で照合する。ID・内容・作成／更新時刻の全件指紋が一致した場合に保全証跡を保存する。754件・差分0の既存実測は自然な無入力時間が観測された事前証跡として再利用する。今回のPATCHとの照合は実際の切替時刻で行う。二時点間だけで完結した一時的な操作や変更主体は判定できない。

Rulesが伝播した後の本人確認は引き続き必須。既存の認証済み証跡項目に加え、`authenticatedPostCutover.preservationSha256` に切替結果の同名値を記録する。本人確認中に通常の保存や訂正が行われても、切替時の保全証跡は失効しない。FunctionsとHostingの各入口で、現行Rulesの更新時刻と確定済み保全証跡の結合を確認する。

切替を挟む全件差分、時刻の不一致、60秒超過、または保全記録前のPATCH応答喪失は公開継続不可。切替済みなら `RULES_PRESERVATION_FAILED` から、必要に応じて既存の `compatible rules-handoff` を経て、独立レビューと手動確認付きの設定ロールバックを使用する。Firestoreの業務データは戻さない。切替前に期限を超えた場合は旧Rulesが現行のままであることを確認して終了する。新試行や再適用を自動で行わない。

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
3. 条件成立後、#834 の現行版を独立査読・CI合格・管理者手動承認したうえでmainへ取り込む。追加した RulesApply/RulesVerify/RulesReconcile/RulesRollback は同じ PowerShell ランナーを使う。下記の手順でRulesを独立切替する。切替前後でRulesの識別子、実ユーザー認証、Ownerの許可と協力店の拒否、件数の通常動作、原票保全を照合する。候補を公開した実Ruleset名・blob・更新時刻以降の本人証跡が次のゲートとなる。既存目標や有効兼務者が実在しない場合は未実証の区分と独立審査結果を記録する。架空作成・停止者復活・証拠の真偽値の捏造は禁止。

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

## RELEASE-READY-006（ChatGPT引継ぎ / 未公開）

- `RulesApply -ApprovalCommentId <ID>` は現行Rules・固定候補blob・計画・24関数・Hosting版を照合し、READYバックアップ、隔離全ID/fields復元証拠、排他的業務書込停止窓、切替前後の全原票fingerprintを要求。手動確認文字列を表示する。Ownerの#832承認JSONに `rulesCutover.reviewedMainSha`（実main）、`reviewedPrHead`（#834の独立承認済み最終head）、`originals:{mode:"authenticated-readonly",restoreEvidenceSha256,isolatedFieldsAndIdsRestored:true,exclusiveBusinessWriteWindow:true,maxDocuments,reviewedAt}` を追加する。復元元ログが不明なら停止。読み取り回数の費用も承認済み予算に含める。maxDocumentsは実件数を覆う10000以下の承認値。GitHub上の#834独立人間APPROVEDレビュー、または下記の一人開発用独立監査を最終headで照合し、管理者によるmainへのレビュー済み手動マージとclean checkoutを要求する。実装者自身のコメントを独立承認に数えない。
- 変更するのはfirebaserulesのruleset作成とactive releaseの参照のみ。Firestore文書書込は0。切替直後の `AUTHENTICATED_PROOF_PENDING` は公開合格ではない。Owner/協力店実認証・独立UID・金額境界・原票保全を確認した別のOwner承認コメントで `RulesVerify` を実行。`RULES_VERIFIED` のジャーナル証跡と一致する場合だけFunctionStageに進む。
- 通信断は同じ計画の `RulesReconcile`。作成先不明、他作業者の更新、不明な実状態では停止し、盲目的に再POST/PATCHしない。`RulesRollback` は実適用先/元Rules/24関数とHostingの未変更を確認できる最初の段階のみ対応し、`approvedForRulesRollback:true` と `rollbackReviewSha256` を同一承認計画に要求する。Functions/Hosting変更後の復旧は既存逆順復旧で依存機能を閉じ、別途独立審査を要する。Rules APIに原子的CASがないため排他的運用窓は必須。実適用・復旧・本人証跡・請求は未確認。

## RELEASE-READY-007：一人開発者の手動承認経路（未公開）

既存 `docs/SALES_SAFE_CUTOVER.md` は一人開発時の管理者手動マージを認める。別のGitHub利用者の追加を必須としない。ただし独立監査・実環境証跡・費用・復旧・手動確認は省略不可。従来の適格な別人のGitHub APPROVEDも有効。最新headのCHANGES_REQUESTEDが残る場合はどちらも停止する。

一人開発時は実装に参加していないMuseが、最終head・固定候補・実証跡を独立監査する。匿名化した実監査報告JSONを既存rr005の `functions-plan.json` と同じディレクトリの `independent-review.json` として保存する。報告のschemaは `nico-independent-release-review-v1`、reviewerは `Muse`、repositoryは `Keikei-p/-`、prは数値834、reviewedHeadは実際に監査した最終head、candidate/ candidateRulesBlob/ functionsPlanSha256/ rulesPlanHashは固定の実計画と一致。独立実査結果に応じて result、independentOfImplementation、blockingFindings、reviewedAt、evidenceSha256、checks（rulesReleaseRecovery, functionStagesRecovery, compatibilityAndOldClients, financeBoundary, backupRestore, costEvidence, releaseGateIntegrity）を記録する。すべての必要証跡が成立したときだけPASS、blockingFindings空、independentOfImplementation=true。financeBoundaryは切替前の実証・候補検証・対象不存在の扱いと切替後必須ゲートを審査するもので、切替後の実証を前倒しでPASSにしない。未確認はUNVERIFIED、阻害事項があれば列挙し、実装者が自作した報告を代用しない。

Ownerが内容を確認し、#832の既存承認JSONに `rulesCutover.soloOwnerIndependentReview` として `{mode:"owner-accepted-independent-audit",ownerAccepted:true,reviewer:"Muse",reviewedHead:実監査SHA,reportSha256:実ファイルSHA256}` を追加する。これはOwnerが独立報告を確認したという証跡であり、Museの暗号学的な本人認証ではない。ローカルの報告ファイルとSHA、固定計画、チェック項目を照合する。実報告なし・自己レビュー・不一致・未解消指摘は停止。独立監査が成立してからOwnerが手動マージし、実mainを承認JSONに記録。既存の費用・バックアップ・実機・Rules本人確認と9段階のゲートは維持。
